"use server";

import { eq, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { db, users } from "@/db";
import { logAdmin } from "@/lib/admin";
import { isTestUser } from "@/lib/auth";
import {
  deleteCustomRole,
  getPolicySnapshot,
  installMissingPresetRoles,
  removeFeatureUserOverride,
  requireCapability,
  resetFeaturePolicy,
  saveFeaturePolicy,
  setFeatureUserOverride,
  setUserRoles,
  upsertRole,
} from "@/lib/policy";
import { clearJudgeAuthCache, syncJudgeAccessBestEffort, syncJudgeAccessToCloudflare } from "@/lib/judge-access";
import { ROLE_COLOR_CHOICES } from "@/lib/policy-catalog";
import { pushPolicyToReviewsBestEffort } from "@/lib/policy-sync";
import {
  CROSS_APP_FEATURES,
  isCrossAppFeatureKey,
  isFeatureMode,
  isReviewsFeatureKey,
  type AudienceRule,
  type OverrideEffect,
} from "@pxl/policy";

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const VALID_COLORS = new Set<string>(ROLE_COLOR_CHOICES.map((c) => c.value));

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function parseDate(raw: string): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Create or update a role and its capability bundle. */
export async function saveRoleAction(form: FormData) {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const slug = str(form, "slug").toLowerCase();
  const name = str(form, "name").slice(0, 48);
  const description = str(form, "description").slice(0, 200) || null;
  const colorRaw = str(form, "color");
  const color = VALID_COLORS.has(colorRaw) ? colorRaw : "bg-panel text-ink";
  const priority = Math.max(0, Math.min(999, Number.parseInt(str(form, "priority") || "10", 10) || 10));
  const capabilities = form.getAll("capabilities").filter((v): v is string => typeof v === "string");

  if (!SLUG_RE.test(slug) || !name) return;

  await upsertRole({ slug, name, description, color, priority, capabilities });
  clearJudgeAuthCache();
  await logAdmin(admin, "policy.role.save", slug, `${name} (${capabilities.length} caps)`);
  after(() => {
    void syncJudgeAccessBestEffort();
    void pushPolicyToReviewsBestEffort();
  });
  revalidatePath("/admin");
  revalidatePath("/", "layout");
}

/** Install any missing built-in chapter role presets without overwriting existing roles. */
export async function installPresetRolesAction() {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const added = await installMissingPresetRoles();
  if (added.length > 0) {
    clearJudgeAuthCache();
    await logAdmin(admin, "policy.role.presets", null, `installed: ${added.join(", ")}`);
    after(() => {
      void syncJudgeAccessBestEffort();
      void pushPolicyToReviewsBestEffort();
    });
    revalidatePath("/admin");
    revalidatePath("/", "layout");
  }
}

/** Delete a custom (non-system) role. */
export async function deleteRoleAction(form: FormData) {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const slug = str(form, "slug");
  if (!slug) return;
  const res = await deleteCustomRole(slug);
  if (res.ok) {
    clearJudgeAuthCache();
    await logAdmin(admin, "policy.role.delete", slug);
    after(() => {
      void syncJudgeAccessBestEffort();
      void pushPolicyToReviewsBestEffort();
    });
    revalidatePath("/admin");
    revalidatePath("/", "layout");
  }
}

/** Replace a member's assigned roles (keeps legacy flags synced). */
export async function updateMemberRolesAction(form: FormData) {
  const { user: admin, policy } = await requireCapability("admin.members.roles");
  if (isTestUser(admin)) return;
  const targetUserId = str(form, "userId");
  if (!targetUserId) return;
  const nextSlugs = form.getAll("roles").filter((v): v is string => typeof v === "string");

  const [target] = await db.select({ id: users.id, email: users.email, cfHandle: users.cfHandle }).from(users).where(eq(users.id, targetUserId));
  if (!target) return;

  const res = await setUserRoles(admin.id, target.id, nextSlugs, policy.isSuper);
  if (res.ok && (res.added.length || res.removed.length)) {
    clearJudgeAuthCache();
    const parts = [
      res.added.length ? `+${res.added.join(", +")}` : "",
      res.removed.length ? `-${res.removed.join(", -")}` : "",
    ].filter(Boolean);
    await logAdmin(admin, "member.roles", target.cfHandle ?? target.email, parts.join(" · "));
    after(() => {
      void syncJudgeAccessBestEffort();
      void pushPolicyToReviewsBestEffort();
    });
    revalidatePath("/admin");
    revalidatePath("/", "layout");
  }
}

/** Save mode, audience targeting, schedule window, and experience copy for a feature. */
export async function saveFeaturePolicyAction(form: FormData) {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const key = str(form, "key");
  const modeRaw = str(form, "mode");
  if (!isCrossAppFeatureKey(key) || !isFeatureMode(modeRaw)) return;

  const rolesList = form.getAll("roles").filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const kindsList = form.getAll("memberKinds").filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const batchesRaw = str(form, "batches");
  const batches = batchesRaw
    .split(/[,\s]+/)
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isInteger(n) && n >= 2000 && n <= 2100);

  const audience: AudienceRule =
    key === "reviews.submissions"
      ? {}
      : {
          ...(form.get("requiresAuth") === "on" ? { requiresAuth: true } : {}),
          ...(form.get("requiresHandle") === "on" ? { requiresHandle: true } : {}),
          ...(rolesList.length ? { roles: rolesList } : {}),
          ...(kindsList.length ? { memberKinds: kindsList } : {}),
          ...(batches.length ? { batches } : {}),
        };

  const startsAt = parseDate(str(form, "startsAt"));
  const endsAt = parseDate(str(form, "endsAt"));
  const message = str(form, "message").slice(0, 280) || null;
  const navVisible = form.get("navVisible") === "on";

  await saveFeaturePolicy({
    key,
    mode: modeRaw,
    audience,
    startsAt,
    endsAt,
    message,
    navVisible,
    updatedBy: admin.id,
  });

  await logAdmin(admin, "policy.feature.save", key, `mode=${modeRaw}${navVisible ? "" : " · nav=hidden"}`);
  if (isReviewsFeatureKey(key)) {
    after(() => {
      void pushPolicyToReviewsBestEffort();
    });
  }
  revalidatePath("/admin");
  revalidatePath("/", "layout");
}

/** One-click mode toggle (LIVE / READ-ONLY / OFF) preserving existing audience, schedule, and message. */
export async function quickSetFeatureModeAction(form: FormData) {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const key = str(form, "key");
  const modeRaw = str(form, "mode");
  if (!isCrossAppFeatureKey(key) || !isFeatureMode(modeRaw)) return;

  const snapshot = await getPolicySnapshot();
  const saved = Object.hasOwn(snapshot.features, key) ? snapshot.features[key] : undefined;
  const def = CROSS_APP_FEATURES.find((f) => f.key === key);
  const defaultAudience = def && "defaultAudience" in def ? def.defaultAudience : {};

  await saveFeaturePolicy({
    key,
    mode: modeRaw,
    audience: key === "reviews.submissions" ? {} : (saved?.audience ?? defaultAudience ?? {}),
    startsAt: saved?.startsAt ? new Date(saved.startsAt) : null,
    endsAt: saved?.endsAt ? new Date(saved.endsAt) : null,
    message: saved?.message ?? null,
    navVisible: saved?.navVisible ?? true,
    updatedBy: admin.id,
  });

  await logAdmin(admin, "policy.feature.mode", key, `mode=${modeRaw}`);
  if (isReviewsFeatureKey(key)) {
    after(() => {
      void pushPolicyToReviewsBestEffort();
    });
  }
  revalidatePath("/admin");
  revalidatePath("/", "layout");
}

/** Reset a feature policy back to its code-defined default. */
export async function resetFeaturePolicyAction(form: FormData) {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const key = str(form, "key");
  if (!isCrossAppFeatureKey(key)) return;
  await resetFeaturePolicy(key);
  await logAdmin(admin, "policy.feature.reset", key);
  if (isReviewsFeatureKey(key)) {
    after(() => {
      void pushPolicyToReviewsBestEffort();
    });
  }
  revalidatePath("/admin");
  revalidatePath("/", "layout");
}

/** Add or update a per-user feature allow/deny override (lookup by CF handle or email). */
export async function setFeatureOverrideAction(form: FormData) {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const featureKey = str(form, "featureKey");
  const query = str(form, "who").toLowerCase();
  const effectRaw = str(form, "effect");
  const note = str(form, "note").slice(0, 140) || null;
  if (!isCrossAppFeatureKey(featureKey) || featureKey === "reviews.submissions" || !query || (effectRaw !== "allow" && effectRaw !== "deny")) {
    return;
  }

  const [target] = await db
    .select({ id: users.id, email: users.email, cfHandle: users.cfHandle })
    .from(users)
    .where(or(eq(users.email, query), eq(users.cfHandleLower, query)));
  if (!target) return;

  await setFeatureUserOverride({
    userId: target.id,
    featureKey,
    effect: effectRaw as OverrideEffect,
    note,
    updatedBy: admin.id,
  });

  await logAdmin(admin, "policy.override.set", `${featureKey}:${target.cfHandle ?? target.email}`, effectRaw);
  if (isReviewsFeatureKey(featureKey)) {
    after(() => {
      void pushPolicyToReviewsBestEffort();
    });
  }
  revalidatePath("/admin");
  revalidatePath("/", "layout");
}

/** Remove a per-user feature override. */
export async function removeFeatureOverrideAction(form: FormData) {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const userId = str(form, "userId");
  const featureKey = str(form, "featureKey");
  if (!userId || !featureKey) return;
  await removeFeatureUserOverride(userId, featureKey);
  await logAdmin(admin, "policy.override.remove", `${featureKey}:${userId}`);
  if (isReviewsFeatureKey(featureKey)) {
    after(() => {
      void pushPolicyToReviewsBestEffort();
    });
  }
  revalidatePath("/admin");
  revalidatePath("/", "layout");
}

/** Manually push the latest signed policy snapshot to PXL Reviews. */
export async function pushReviewsPolicyAction() {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  const res = await pushPolicyToReviewsBestEffort();
  await logAdmin(
    admin,
    "policy.reviews.push",
    "reviews",
    res.ok ? `pushed v${res.version}` : `failed: ${res.error}`,
  );
  revalidatePath("/admin");
}

/** Manually sync all `judge.access` emails to the configured Cloudflare Access Group. */
export async function syncJudgeCloudflareAction() {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return;
  clearJudgeAuthCache();
  const res = await syncJudgeAccessToCloudflare({ force: true });
  await logAdmin(
    admin,
    "judge.cf-sync",
    "cloudflare-access",
    res.ok ? `synced ${res.count} email${res.count === 1 ? "" : "s"}` : `failed: ${res.error}`,
  );
  revalidatePath("/admin");
  revalidatePath("/icpc");
}
