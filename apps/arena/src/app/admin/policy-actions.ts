"use server";

import { asc, eq, ilike, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { db, users } from "@/db";
import { logAdmin } from "@/lib/admin";
import { isTestUser } from "@/lib/auth";
import { findMemberByHandleAlias } from "@/lib/cf-handles";
import {
  deleteCustomRole,
  installMissingPresetRoles,
  removeFeatureUserOverride,
  requireCapability,
  resetFeaturePolicy,
  saveFeaturePolicy,
  setFeaturePolicyMode,
  setFeatureUserOverride,
  setUserRoles,
  upsertRole,
} from "@/lib/policy";
import { clearJudgeAuthCache, syncJudgeAccessBestEffort, syncJudgeAccessToCloudflare } from "@/lib/judge-access";
import { ROLE_COLOR_CHOICES } from "@/lib/policy-catalog";
import {
  pushPolicyToAnalyticsBestEffort,
  pushPolicyToReviewsBestEffort,
  pushPolicyToSubscribersBestEffort,
} from "@/lib/policy-sync";
import {
  CROSS_APP_FEATURES,
  isAnalyticsFeatureKey,
  isCrossAppFeatureKey,
  isFeatureMode,
  isReviewsFeatureKey,
  parseAmmanDatetimeLocal,
  type AudienceRule,
  type OverrideEffect,
} from "@pxl/policy";

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_COLORS = new Set<string>(ROLE_COLOR_CHOICES.map((c) => c.value));

export type PolicyActionResult = { ok: true; message: string } | { ok: false; error: string };

export type PolicyMemberHit = {
  id: string;
  name: string;
  handle: string | null;
  batch: number | null;
  /** Safe lookup key for Inspector/Overrides (handle if present, otherwise UUID — never leaks email into URLs). */
  lookupKey: string;
};

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Search members by handle, name, or email for Policy Inspector and per-user feature exceptions. */
export async function searchPolicyMembersAction(rawQuery: string): Promise<PolicyMemberHit[]> {
  await requireCapability("policy.manage");
  if (typeof rawQuery !== "string") return [];
  const q = rawQuery.trim().replace(/^@/, "").toLowerCase().slice(0, 64);
  if (q.length < 2) return [];
  // Prefer prefix matching for 2-char queries so indexes can be used; substring match for 3+.
  const escaped = escapeLike(q);
  const pattern = q.length >= 3 ? `%${escaped}%` : `${escaped}%`;
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      handle: users.cfHandle,
      batch: users.batch,
    })
    .from(users)
    .where(or(ilike(users.cfHandleLower, pattern), ilike(users.email, pattern), ilike(users.name, pattern)))
    .orderBy(asc(users.name))
    .limit(8);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    handle: r.handle,
    batch: r.batch,
    lookupKey: r.handle ?? r.id,
  }));
}

/** Create or update a role and its capability bundle. */
export async function saveRoleAction(form: FormData): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify roles." };
  const slug = str(form, "slug").toLowerCase();
  const name = str(form, "name").slice(0, 48);
  const description = str(form, "description").slice(0, 200) || null;
  const colorRaw = str(form, "color") === "bg-sky text-console" ? "bg-sky text-title" : str(form, "color");
  const color = VALID_COLORS.has(colorRaw) ? colorRaw : "bg-panel text-ink";
  const parsedPriority = Number.parseInt(str(form, "priority"), 10);
  const priority = Number.isFinite(parsedPriority) ? Math.max(0, Math.min(999, parsedPriority)) : 20;
  const capabilities = form.getAll("capabilities").filter((v): v is string => typeof v === "string");

  if (!name) return { ok: false, error: "Role name is required." };
  if (!SLUG_RE.test(slug)) {
    return { ok: false, error: "Slug must be 2–32 lowercase letters, numbers, hyphens, or underscores." };
  }

  await upsertRole({ slug, name, description, color, priority, capabilities });
  clearJudgeAuthCache();
  await logAdmin(admin, "policy.role.save", slug, `${name} (${capabilities.length} caps)`);
  after(() => {
    void syncJudgeAccessBestEffort();
    void pushPolicyToSubscribersBestEffort();
  });
  revalidatePath("/", "layout");
  return { ok: true, message: `Saved role “${name}”.` };
}

/** Install any missing built-in chapter role presets without overwriting existing roles. */
export async function installPresetRolesAction(): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify roles." };
  const added = await installMissingPresetRoles();
  if (added.length > 0) {
    clearJudgeAuthCache();
    await logAdmin(admin, "policy.role.presets", null, `installed: ${added.join(", ")}`);
    after(() => {
      void syncJudgeAccessBestEffort();
      void pushPolicyToSubscribersBestEffort();
    });
    revalidatePath("/", "layout");
    return { ok: true, message: `Installed ${added.length} preset role${added.length === 1 ? "" : "s"}.` };
  }
  return { ok: true, message: "All built-in role presets are already installed." };
}

/** Delete a custom (non-system) role. */
export async function deleteRoleAction(form: FormData): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot delete roles." };
  const slug = str(form, "slug");
  if (!slug) return { ok: false, error: "Missing role slug." };
  const res = await deleteCustomRole(slug);
  if (!res.ok) return { ok: false, error: res.error };
  clearJudgeAuthCache();
  await logAdmin(admin, "policy.role.delete", slug);
  after(() => {
    void syncJudgeAccessBestEffort();
    void pushPolicyToSubscribersBestEffort();
  });
  revalidatePath("/", "layout");
  return { ok: true, message: `Deleted role “${slug}”.` };
}

/** Replace a member's assigned roles (keeps legacy flags synced). Kept void for <form action> callers. */
export async function updateMemberRolesAction(form: FormData) {
  const { user: admin, policy } = await requireCapability("admin.members.roles");
  if (isTestUser(admin)) return;
  const targetUserId = str(form, "userId");
  if (!targetUserId || !UUID_RE.test(targetUserId)) return;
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
      void pushPolicyToSubscribersBestEffort();
    });
    revalidatePath("/", "layout");
  }
}

function scheduleFeaturePolicyPush(featureKey: string): void {
  if (isReviewsFeatureKey(featureKey)) {
    after(() => {
      void pushPolicyToReviewsBestEffort();
    });
  } else if (isAnalyticsFeatureKey(featureKey)) {
    after(() => {
      void pushPolicyToAnalyticsBestEffort();
    });
  }
}

/** Save mode, audience targeting, schedule window (Amman time), and experience copy for a feature. */
export async function saveFeaturePolicyAction(form: FormData): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify feature policies." };
  const key = str(form, "key");
  const modeRaw = str(form, "mode");
  if (!isCrossAppFeatureKey(key) || !isFeatureMode(modeRaw)) {
    return { ok: false, error: "Invalid feature or mode." };
  }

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

  const startsRaw = str(form, "startsAt");
  const endsRaw = str(form, "endsAt");
  const startsAt = parseAmmanDatetimeLocal(startsRaw);
  const endsAt = parseAmmanDatetimeLocal(endsRaw);
  if (startsRaw && !startsAt) {
    return { ok: false, error: "Open time is not a valid date." };
  }
  if (endsRaw && !endsAt) {
    return { ok: false, error: "Close time is not a valid date." };
  }
  if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) {
    return { ok: false, error: "Close time must be after open time." };
  }
  const message = str(form, "message").slice(0, 280) || null;
  const navVisible = form.get("navVisible") === "on";

  const saved = await saveFeaturePolicy({
    key,
    mode: modeRaw,
    audience,
    startsAt,
    endsAt,
    message,
    navVisible,
    updatedBy: admin.id,
  });
  if (!saved.ok) return { ok: false, error: saved.error };

  const label = CROSS_APP_FEATURES.find((f) => f.key === key)?.label ?? key;
  await logAdmin(admin, "policy.feature.save", key, `mode=${modeRaw}${navVisible ? "" : " · nav=hidden"}`);
  scheduleFeaturePolicyPush(key);
  revalidatePath("/", "layout");
  return { ok: true, message: `Saved ${label}.` };
}

/** One-click mode toggle preserving existing audience, schedule, and message transactionally. */
export async function quickSetFeatureModeAction(form: FormData): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify feature policies." };
  const key = str(form, "key");
  const modeRaw = str(form, "mode");
  if (!isCrossAppFeatureKey(key) || !isFeatureMode(modeRaw)) {
    return { ok: false, error: "Invalid feature or mode." };
  }

  const res = await setFeaturePolicyMode({
    key,
    mode: modeRaw,
    updatedBy: admin.id,
  });
  if (!res.ok) return { ok: false, error: res.error };

  const resolvedMode = res.resolvedMode;
  const def = CROSS_APP_FEATURES.find((f) => f.key === key);
  await logAdmin(admin, "policy.feature.mode", key, `mode=${resolvedMode}`);
  scheduleFeaturePolicyPush(key);
  revalidatePath("/", "layout");
  const label = def?.label ?? key;
  const modeWord =
    resolvedMode === "disabled"
      ? "turned off"
      : resolvedMode === "read_only"
        ? "set to read-only"
        : resolvedMode === "targeted"
          ? "enabled for targeted audience"
          : "turned on";
  return { ok: true, message: `${label} ${modeWord}.` };
}

/** Reset a feature policy back to its code-defined default. */
export async function resetFeaturePolicyAction(form: FormData): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot reset feature policies." };
  const key = str(form, "key");
  if (!isCrossAppFeatureKey(key)) return { ok: false, error: "Unknown feature." };
  await resetFeaturePolicy(key);
  await logAdmin(admin, "policy.feature.reset", key);
  scheduleFeaturePolicyPush(key);
  revalidatePath("/", "layout");
  const label = CROSS_APP_FEATURES.find((f) => f.key === key)?.label ?? key;
  return { ok: true, message: `Reset ${label} to default.` };
}

/** Add or update a per-user feature allow/deny override (lookup by CF handle, UUID, or email). */
export async function setFeatureOverrideAction(form: FormData): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify overrides." };
  const featureKey = str(form, "featureKey");
  const rawWho = str(form, "who");
  const query = rawWho.replace(/^@+/, "").trim().toLowerCase();
  const effectRaw = str(form, "effect");
  const note = str(form, "note").slice(0, 140) || null;
  if (!isCrossAppFeatureKey(featureKey) || featureKey === "reviews.submissions") {
    return { ok: false, error: "Overrides are not supported for this feature." };
  }
  if (!query) return { ok: false, error: "Enter a member handle or email." };
  if (effectRaw !== "allow" && effectRaw !== "deny") return { ok: false, error: "Choose Allow or Deny." };

  const lookupCond = UUID_RE.test(query)
    ? eq(users.id, query)
    : or(eq(users.cfHandleLower, query), sql`lower(${users.email}) = ${query}`);

  let [target] = await db
    .select({ id: users.id, email: users.email, cfHandle: users.cfHandle, name: users.name })
    .from(users)
    .where(lookupCond)
    .limit(1);
  if (!target && !UUID_RE.test(query) && !query.includes("@")) {
    const aliased = await findMemberByHandleAlias(query);
    if (aliased) {
      target = { id: aliased.id, email: aliased.email, cfHandle: aliased.cfHandle, name: aliased.name };
    }
  }
  if (!target) {
    return { ok: false, error: `No member matched “${rawWho}”.` };
  }

  const saved = await setFeatureUserOverride({
    userId: target.id,
    featureKey,
    effect: effectRaw as OverrideEffect,
    note,
    updatedBy: admin.id,
  });
  if (!saved.ok) return { ok: false, error: saved.error };

  await logAdmin(admin, "policy.override.set", `${featureKey}:${target.cfHandle ?? target.id}`, effectRaw);
  scheduleFeaturePolicyPush(featureKey);
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: `${effectRaw === "allow" ? "Allowed" : "Blocked"} ${target.cfHandle ?? target.name}.`,
  };
}

/** Remove a per-user feature override. */
export async function removeFeatureOverrideAction(form: FormData): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify overrides." };
  const userId = str(form, "userId");
  const featureKey = str(form, "featureKey");
  if (!userId || !UUID_RE.test(userId) || !isCrossAppFeatureKey(featureKey)) {
    return { ok: false, error: "Invalid override details." };
  }
  await removeFeatureUserOverride(userId, featureKey);
  await logAdmin(admin, "policy.override.remove", `${featureKey}:${userId}`);
  scheduleFeaturePolicyPush(featureKey);
  revalidatePath("/", "layout");
  return { ok: true, message: "Removed user exception." };
}

/** Manually push the latest signed policy snapshot to PXL Reviews. */
export async function pushReviewsPolicyAction(): Promise<PolicyActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot push sync." };
  const res = await pushPolicyToReviewsBestEffort();
  await logAdmin(
    admin,
    "policy.reviews.push",
    "reviews",
    res.ok ? `pushed v${res.version}` : `failed: ${res.error}`,
  );
  revalidatePath("/admin");
  return res.ok
    ? { ok: true, message: `Synced policy v${res.version} to Reviews.` }
    : { ok: false, error: res.error || "Could not reach Reviews." };
}

/** Manually sync all `judge.access` emails to the configured Cloudflare Access Group. Kept void for <form action>. */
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
