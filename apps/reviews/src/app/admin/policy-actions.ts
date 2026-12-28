"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { admins, db, trainers } from "@/db";
import { asActor, audit } from "@/lib/audit";
import {
  deleteCustomRole,
  isCentralPolicyActive,
  removeActorFeatureOverride,
  requireCapability,
  resetFeaturePolicy,
  saveFeaturePolicy,
  setActorFeatureOverride,
  setAdminRoles,
  upsertRole,
} from "@/lib/policy";
import { isReviewsFeatureKey, ROLE_COLOR_CHOICES } from "@/lib/policy-catalog";
import { forceSyncPolicyFromArena } from "@/lib/policy-sync";
import { isFeatureMode, parseAmmanDatetimeLocal, type AudienceRule, type OverrideEffect } from "@pxl/policy";
import { setUndoToast } from "@/lib/undo-toast";

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const VALID_COLORS = new Set<string>(ROLE_COLOR_CHOICES.map((c) => c.value));

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export async function saveRoleAction(form: FormData) {
  const { admin } = await requireCapability("policy.manage");
  if (await isCentralPolicyActive()) return;
  const slug = str(form, "slug").toLowerCase();
  const name = str(form, "name").slice(0, 48);
  const description = str(form, "description").slice(0, 200) || null;
  const colorRaw = str(form, "color");
  const color = VALID_COLORS.has(colorRaw) ? colorRaw : "bg-panel text-ink";
  const parsedPriority = Number.parseInt(str(form, "priority") || "10", 10);
  const priority = Number.isNaN(parsedPriority) ? 10 : Math.max(0, Math.min(999, parsedPriority));
  const capabilities = form.getAll("capabilities").filter((v): v is string => typeof v === "string");

  if (!SLUG_RE.test(slug) || !name) return;

  await upsertRole({ slug, name, description, color, priority, capabilities });
  await audit(asActor("admin", admin), "policy.role.save", { type: "role", id: slug, label: name }, { capabilities });
  revalidatePath("/admin", "layout");
}

export async function deleteRoleAction(form: FormData) {
  const { admin } = await requireCapability("policy.manage");
  if (await isCentralPolicyActive()) return;
  const slug = str(form, "slug");
  if (!slug) return;
  const res = await deleteCustomRole(slug);
  if (res.ok) {
    await audit(asActor("admin", admin), "policy.role.trash", { type: "role", id: slug, label: res.name });
    await setUndoToast({
      message: `Moved role "${res.name}" to Trash (kept for 30 days).`,
      kind: "role",
      id: slug,
    });
    revalidatePath("/admin", "layout");
  }
}

export async function updateAdminRolesAction(form: FormData) {
  const { admin } = await requireCapability("admins.manage");
  if (await isCentralPolicyActive()) return;
  const targetAdminId = str(form, "adminId");
  if (!targetAdminId) return;
  const nextSlugs = form.getAll("roles").filter((v): v is string => typeof v === "string");

  const [target] = await db.select({ id: admins.id, name: admins.name, email: admins.email }).from(admins).where(eq(admins.id, targetAdminId));
  if (!target) return;

  const res = await setAdminRoles(admin.id, target.id, nextSlugs);
  if (res.ok && (res.added.length || res.removed.length)) {
    await audit(
      asActor("admin", admin),
      "admin.roles.update",
      { type: "admin", id: target.id, label: target.name },
      { added: res.added, removed: res.removed },
    );
    revalidatePath("/admin", "layout");
  }
}

export async function saveFeaturePolicyAction(form: FormData) {
  const { admin } = await requireCapability("policy.manage");
  if (await isCentralPolicyActive()) return;
  const key = str(form, "key");
  const modeRaw = str(form, "mode");
  if (!isReviewsFeatureKey(key) || !isFeatureMode(modeRaw)) return;

  const rolesList = form.getAll("roles").filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const audience: AudienceRule =
    key === "reviews.submissions"
      ? {}
      : {
          ...(form.get("requiresAuth") === "on" ? { requiresAuth: true } : {}),
          ...(rolesList.length ? { roles: rolesList } : {}),
        };

  const startsAtRaw = str(form, "startsAt");
  const endsAtRaw = str(form, "endsAt");
  const startsAt = parseAmmanDatetimeLocal(startsAtRaw);
  const endsAt = parseAmmanDatetimeLocal(endsAtRaw);
  if ((startsAtRaw && !startsAt) || (endsAtRaw && !endsAt)) return;
  if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) return;
  const message = str(form, "message").slice(0, 280) || null;

  await saveFeaturePolicy({
    key,
    mode: modeRaw,
    audience,
    startsAt,
    endsAt,
    message,
    navVisible: true,
    updatedBy: admin.id,
  });

  await audit(asActor("admin", admin), "policy.feature.save", { type: "feature", id: key, label: key }, { mode: modeRaw });
  revalidatePath("/admin", "layout");
  revalidatePath("/trainer", "layout");
}

export async function resetFeaturePolicyAction(form: FormData) {
  const { admin } = await requireCapability("policy.manage");
  if (await isCentralPolicyActive()) return;
  const key = str(form, "key");
  if (!isReviewsFeatureKey(key)) return;
  await resetFeaturePolicy(key);
  await audit(asActor("admin", admin), "policy.feature.reset", { type: "feature", id: key, label: key });
  revalidatePath("/admin", "layout");
  revalidatePath("/trainer", "layout");
}

export async function setActorOverrideAction(form: FormData) {
  const { admin } = await requireCapability("policy.manage");
  if (await isCentralPolicyActive()) return;
  const featureKey = str(form, "featureKey");
  const mergedActor = str(form, "actor");
  let actorTypeRaw = str(form, "actorType");
  let actorId = str(form, "actorId");
  if (mergedActor.includes(":")) {
    const idx = mergedActor.indexOf(":");
    actorTypeRaw = mergedActor.slice(0, idx);
    actorId = mergedActor.slice(idx + 1);
  }
  const effectRaw = str(form, "effect");
  const note = str(form, "note").slice(0, 140) || null;

  // Anonymity guard: never allow actor overrides on public review submissions.
  if (
    !isReviewsFeatureKey(featureKey) ||
    featureKey === "reviews.submissions" ||
    (actorTypeRaw !== "admin" && actorTypeRaw !== "trainer") ||
    !actorId ||
    (effectRaw !== "allow" && effectRaw !== "deny")
  ) {
    return;
  }

  const label =
    actorTypeRaw === "admin"
      ? (await db.select({ name: admins.name }).from(admins).where(eq(admins.id, actorId)))[0]?.name
      : (await db.select({ name: trainers.name }).from(trainers).where(eq(trainers.id, actorId)))[0]?.name;
  if (!label) return;

  await setActorFeatureOverride({
    actorType: actorTypeRaw,
    actorId,
    featureKey,
    effect: effectRaw as OverrideEffect,
    note,
    updatedBy: admin.id,
  });

  await audit(
    asActor("admin", admin),
    "policy.override.set",
    { type: actorTypeRaw, id: actorId, label: `${featureKey} → ${label}` },
    { effect: effectRaw },
  );
  revalidatePath("/admin", "layout");
  revalidatePath("/trainer", "layout");
}

export async function removeActorOverrideAction(form: FormData) {
  const { admin } = await requireCapability("policy.manage");
  if (await isCentralPolicyActive()) return;
  const actorTypeRaw = str(form, "actorType");
  const actorId = str(form, "actorId");
  const featureKey = str(form, "featureKey");
  if ((actorTypeRaw !== "admin" && actorTypeRaw !== "trainer") || !actorId || !featureKey) return;

  await removeActorFeatureOverride(actorTypeRaw, actorId, featureKey);
  await audit(asActor("admin", admin), "policy.override.remove", { type: actorTypeRaw, id: actorId, label: featureKey });
  revalidatePath("/admin", "layout");
  revalidatePath("/trainer", "layout");
}

export async function syncPolicyNowAction() {
  const { admin } = await requireCapability("policy.manage");
  const res = await forceSyncPolicyFromArena();
  await audit(
    asActor("admin", admin),
    "policy.sync.manual",
    { type: "policy", id: "reviews", label: "Arena Policy Sync" },
    res.ok ? { ok: true, version: res.version } : { ok: false, error: res.error },
  );
  revalidatePath("/admin", "layout");
  revalidatePath("/trainer", "layout");
}
