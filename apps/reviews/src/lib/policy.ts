import "server-only";
import { cache } from "react";
import { and, asc, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { adminRoles, admins, db, featureActorOverrides, featurePolicies, roles, trainers, type Admin, type Trainer } from "@/db";
import { currentAdmin, currentTrainer, isTestAccount, requireAdmin } from "./auth";
import { bustTag, cached } from "./cache";
import {
  DEFAULT_REVIEWS_ROLES,
  REVIEWS_CAPABILITIES,
  REVIEWS_CAPABILITY_KEYS,
  REVIEWS_FEATURES,
  REVIEWS_FEATURE_KEYS,
  isReviewsCapability,
  isReviewsFeatureKey,
  type ReviewsCapability,
  type ReviewsFeatureKey,
} from "./policy-catalog";
import { getSyncedPolicySnapshot } from "./policy-sync";
import {
  evaluatePolicy,
  isFeatureMode,
  normalizeAudienceRule,
  type AudienceRule,
  type FeatureDecision,
  type FeatureMode,
  type FeaturePolicyRecord,
  type OverrideEffect,
  type PolicyEvaluator,
  type PolicyPrincipalRecord,
  type PolicySnapshot,
  type RoleRecord,
} from "@pxl/policy";

export type ReviewsPolicy = PolicyEvaluator<ReviewsCapability, ReviewsFeatureKey>;

const POLICY_TAG = "policy";

const loadLocalPolicySnapshot = cached(
  async (): Promise<PolicySnapshot> => {
    const [roleRows, featureRows] = await Promise.all([
      db.select().from(roles).where(isNull(roles.deletedAt)).orderBy(desc(roles.priority), asc(roles.name)),
      db.select().from(featurePolicies),
    ]);

    const roleList: RoleRecord[] = roleRows.length
      ? roleRows.map((r) => ({
          slug: r.slug,
          name: r.name,
          description: r.description,
          color: r.color,
          isSystem: r.isSystem,
          isSuper: r.isSuper,
          capabilities: r.capabilities ?? [],
          priority: r.priority,
        }))
      : [...DEFAULT_REVIEWS_ROLES];

    const features: Record<string, FeaturePolicyRecord> = {};
    for (const f of featureRows) {
      features[f.key] = {
        key: f.key,
        mode: isFeatureMode(f.mode) ? f.mode : "enabled",
        audience: normalizeAudienceRule(f.audience),
        startsAt: f.startsAt ? f.startsAt.toISOString() : null,
        endsAt: f.endsAt ? f.endsAt.toISOString() : null,
        message: f.message ?? null,
        navVisible: f.navVisible,
      };
    }

    return { roles: roleList, features };
  },
  ["reviews:policy-snapshot"],
  { revalidate: 300, tags: [POLICY_TAG] },
);

export async function getPolicySnapshot(): Promise<PolicySnapshot> {
  const synced = await getSyncedPolicySnapshot();
  if (synced) return synced;
  return loadLocalPolicySnapshot();
}

export async function findSyncedReviewsPrincipal(email: string): Promise<PolicyPrincipalRecord | null> {
  const synced = await getSyncedPolicySnapshot();
  if (!synced?.principals) return null;
  const target = email.trim().toLowerCase();
  return synced.principals.find((p) => p.email === target) ?? null;
}

export async function isCentralPolicyActive(): Promise<boolean> {
  const synced = await getSyncedPolicySnapshot();
  return Boolean(synced?.principals);
}

export function invalidatePolicyCache() {
  bustTag(POLICY_TAG);
}

/**
 * Strictly anonymous public policy evaluator (for /r/[code] and review intake).
 * Never reads cookies, student identity, IPs, principals, or per-actor overrides.
 */
export const publicPolicy = cache(async function publicPolicy(): Promise<ReviewsPolicy> {
  const snapshot = await getPolicySnapshot();
  return evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(
    { roles: [], features: snapshot.features },
    REVIEWS_FEATURES,
    { signedIn: false, roles: [] },
    Date.now(),
  );
});

export async function policyForAdmin(
  admin: Pick<Admin, "id" | "email" | "testExpiresAt"> | null,
  nowMs = Date.now(),
): Promise<ReviewsPolicy> {
  const snapshot = await getPolicySnapshot();
  if (!admin) {
    return evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(snapshot, REVIEWS_FEATURES, { signedIn: false, roles: [] }, nowMs);
  }

  // Real admins use Arena's centrally synced principals whenever central sync is active
  // (fail-closed: revoking a role in Arena revokes Reviews access immediately).
  // Ephemeral sandbox test accounts continue using local Reviews roles.
  if (snapshot.principals && !isTestAccount(admin)) {
    const email = admin.email.trim().toLowerCase();
    const principal = snapshot.principals.find((p) => p.email === email);
    return evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(
      snapshot,
      REVIEWS_FEATURES,
      {
        signedIn: true,
        id: admin.id,
        roles: principal?.roles ?? [],
        isBootstrapSuper: Boolean(principal?.isSuper),
        featureOverrides: principal?.featureOverrides,
      },
      nowMs,
    );
  }

  const [assigned, overrides] = await Promise.all([
    db.select({ slug: adminRoles.roleSlug }).from(adminRoles).where(eq(adminRoles.adminId, admin.id)),
    db
      .select({ key: featureActorOverrides.featureKey, effect: featureActorOverrides.effect })
      .from(featureActorOverrides)
      .where(and(eq(featureActorOverrides.actorType, "admin"), eq(featureActorOverrides.actorId, admin.id))),
  ]);
  const featureOverrides: Record<string, OverrideEffect> = {};
  for (const o of overrides) {
    if (o.effect === "allow" || o.effect === "deny") featureOverrides[o.key] = o.effect;
  }
  return evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(
    snapshot,
    REVIEWS_FEATURES,
    {
      signedIn: true,
      id: admin.id,
      roles: assigned.map((r) => r.slug),
      featureOverrides,
    },
    nowMs,
  );
}

export async function policyForTrainer(
  trainer: Pick<Trainer, "id" | "email" | "testExpiresAt"> | null,
  nowMs = Date.now(),
): Promise<ReviewsPolicy> {
  const snapshot = await getPolicySnapshot();
  if (!trainer) {
    return evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(snapshot, REVIEWS_FEATURES, { signedIn: false, roles: [] }, nowMs);
  }
  if (snapshot.principals && !isTestAccount(trainer)) {
    const email = trainer.email?.trim().toLowerCase();
    const principal = email ? snapshot.principals.find((p) => p.email === email) : undefined;
    return evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(
      snapshot,
      REVIEWS_FEATURES,
      {
        signedIn: true,
        id: trainer.id,
        roles: [],
        featureOverrides: principal?.featureOverrides,
      },
      nowMs,
    );
  }
  const overrides = await db
    .select({ key: featureActorOverrides.featureKey, effect: featureActorOverrides.effect })
    .from(featureActorOverrides)
    .where(and(eq(featureActorOverrides.actorType, "trainer"), eq(featureActorOverrides.actorId, trainer.id)));
  const featureOverrides: Record<string, OverrideEffect> = {};
  for (const o of overrides) {
    if (o.effect === "allow" || o.effect === "deny") featureOverrides[o.key] = o.effect;
  }
  return evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(
    snapshot,
    REVIEWS_FEATURES,
    {
      signedIn: true,
      id: trainer.id,
      roles: [],
      featureOverrides,
    },
    nowMs,
  );
}

export const currentAdminPolicy = cache(async function currentAdminPolicy(): Promise<ReviewsPolicy> {
  const admin = await currentAdmin();
  return policyForAdmin(admin);
});

export const currentTrainerPolicy = cache(async function currentTrainerPolicy(): Promise<ReviewsPolicy> {
  const trainer = await currentTrainer();
  return policyForTrainer(trainer);
});

export async function simulatePolicy(params: { signedIn: boolean; roles: string[]; nowMs?: number }): Promise<ReviewsPolicy> {
  const snapshot = await getPolicySnapshot();
  return evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(
    snapshot,
    REVIEWS_FEATURES,
    { signedIn: params.signedIn, roles: params.roles },
    params.nowMs ?? Date.now(),
  );
}

/** Require a signed-in admin with a specific capability; redirects to /admin if missing. */
export async function requireCapability(cap: ReviewsCapability): Promise<{ admin: Admin; policy: ReviewsPolicy }> {
  const admin = await requireAdmin();
  const policy = await currentAdminPolicy();
  if (!policy.can(cap)) redirect("/admin");
  return { admin, policy };
}

export async function checkPublicFeature(key: ReviewsFeatureKey): Promise<FeatureDecision> {
  const policy = await publicPolicy();
  return policy.feature(key);
}

// ---------------------------------------------------------------------------
// Admin data loaders & mutations
// ---------------------------------------------------------------------------

export async function rolesWithUsage() {
  const [roleRows, counts] = await Promise.all([
    db.select().from(roles).where(isNull(roles.deletedAt)).orderBy(desc(roles.priority), asc(roles.name)),
    db.select({ slug: adminRoles.roleSlug, n: count() }).from(adminRoles).groupBy(adminRoles.roleSlug),
  ]);
  const countMap = new Map(counts.map((c) => [c.slug, c.n]));
  return roleRows.map((r) => ({
    ...r,
    adminCount: countMap.get(r.slug) ?? 0,
  }));
}

export async function rolesForAdmins(adminIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!adminIds.length) return out;
  const rows = await db
    .select({ adminId: adminRoles.adminId, roleSlug: adminRoles.roleSlug })
    .from(adminRoles)
    .where(inArray(adminRoles.adminId, adminIds));
  for (const r of rows) {
    const list = out.get(r.adminId) ?? [];
    list.push(r.roleSlug);
    out.set(r.adminId, list);
  }
  return out;
}

export async function actorOverridesList() {
  const [rows, adminList, trainerList] = await Promise.all([
    db.select().from(featureActorOverrides).orderBy(asc(featureActorOverrides.featureKey)),
    db.select({ id: admins.id, name: admins.name, email: admins.email }).from(admins),
    db.select({ id: trainers.id, name: trainers.name, email: trainers.email }).from(trainers).where(isNull(trainers.deletedAt)),
  ]);
  const adminMap = new Map(adminList.map((a) => [a.id, a]));
  const trainerMap = new Map(trainerList.map((t) => [t.id, t]));
  return rows.map((r) => {
    const person = r.actorType === "admin" ? adminMap.get(r.actorId) : trainerMap.get(r.actorId);
    return {
      ...r,
      actorName: person?.name ?? "(deleted)",
      actorEmail: person?.email ?? null,
    };
  });
}

export function sanitizeCapabilities(raw: string[], isSuper: boolean): string[] {
  if (isSuper) return ["*"];
  return [...new Set(raw.filter((c) => isReviewsCapability(c)))];
}

export async function upsertRole(input: {
  slug: string;
  name: string;
  description: string | null;
  color: string;
  priority: number;
  capabilities: string[];
}) {
  const [existing] = await db.select().from(roles).where(eq(roles.slug, input.slug));
  const isSuper = existing?.isSuper ?? false;
  const caps = sanitizeCapabilities(input.capabilities, isSuper);

  if (existing) {
    await db
      .update(roles)
      .set({
        name: input.name,
        description: input.description,
        color: input.color,
        priority: input.priority,
        capabilities: caps,
        deletedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(roles.slug, input.slug));
  } else {
    await db.insert(roles).values({
      slug: input.slug,
      name: input.name,
      description: input.description,
      color: input.color,
      isSystem: false,
      isSuper: false,
      priority: input.priority,
      capabilities: caps,
    });
  }
  invalidatePolicyCache();
}

export async function deleteCustomRole(slug: string): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  const [existing] = await db.select().from(roles).where(and(eq(roles.slug, slug), isNull(roles.deletedAt)));
  if (!existing) return { ok: false, error: "Role not found." };
  if (existing.isSystem || existing.isSuper) return { ok: false, error: "Built-in roles cannot be deleted." };
  await db.update(roles).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(roles.slug, slug));
  invalidatePolicyCache();
  return { ok: true, name: existing.name };
}

/**
 * Set an admin's assigned roles, protecting against removing the last active super-admin.
 */
export async function setAdminRoles(
  actorId: string,
  targetAdminId: string,
  nextSlugs: string[],
): Promise<{ ok: true; added: string[]; removed: string[] } | { ok: false; error: string }> {
  const validRoles = await db.select({ slug: roles.slug, isSuper: roles.isSuper }).from(roles).where(isNull(roles.deletedAt));
  const validSet = new Set(validRoles.map((r) => r.slug));
  const superSlugs = validRoles.filter((r) => r.isSuper).map((r) => r.slug);
  const superSet = new Set(superSlugs);

  const cleanNext = [...new Set(nextSlugs.filter((s) => validSet.has(s)))];
  const currentRows = await db.select({ slug: adminRoles.roleSlug }).from(adminRoles).where(eq(adminRoles.adminId, targetAdminId));
  const currentSet = new Set(currentRows.map((r) => r.slug));

  const hadSuper = [...currentSet].some((s) => superSet.has(s));
  const hasSuper = cleanNext.some((s) => superSet.has(s));

  if (hadSuper && !hasSuper) {
    if (actorId === targetAdminId) {
      return { ok: false, error: "You cannot remove your own super-admin role." };
    }
    const otherSupers = await db
      .select({ adminId: adminRoles.adminId })
      .from(adminRoles)
      .innerJoin(admins, eq(admins.id, adminRoles.adminId))
      .where(and(inArray(adminRoles.roleSlug, superSlugs), eq(admins.active, true), isNull(admins.testExpiresAt)));
    const distinctOther = new Set(otherSupers.map((r) => r.adminId).filter((id) => id !== targetAdminId));
    if (distinctOther.size === 0) {
      return { ok: false, error: "At least one active super-admin must remain." };
    }
  }

  const nextSet = new Set(cleanNext);
  const added = cleanNext.filter((s) => !currentSet.has(s));
  const removed = [...currentSet].filter((s) => !nextSet.has(s));

  if (removed.length) {
    await db.delete(adminRoles).where(and(eq(adminRoles.adminId, targetAdminId), inArray(adminRoles.roleSlug, removed)));
  }
  if (added.length) {
    await db
      .insert(adminRoles)
      .values(added.map((roleSlug) => ({ adminId: targetAdminId, roleSlug, assignedBy: actorId })))
      .onConflictDoNothing();
  }

  invalidatePolicyCache();
  return { ok: true, added, removed };
}

export async function saveFeaturePolicy(input: {
  key: string;
  mode: FeatureMode;
  audience: AudienceRule;
  startsAt: Date | null;
  endsAt: Date | null;
  message: string | null;
  navVisible: boolean;
  updatedBy: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isReviewsFeatureKey(input.key)) return { ok: false, error: "Unknown feature key." };
  // Enforce anonymity invariant: public review submissions never use per-user/role targeting.
  const audience = input.key === "reviews.submissions" ? {} : normalizeAudienceRule(input.audience);
  await db
    .insert(featurePolicies)
    .values({
      key: input.key,
      mode: input.mode,
      audience,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      message: input.message,
      navVisible: input.navVisible,
      updatedBy: input.updatedBy,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: featurePolicies.key,
      set: {
        mode: input.mode,
        audience,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        message: input.message,
        navVisible: input.navVisible,
        updatedBy: input.updatedBy,
        updatedAt: new Date(),
      },
    });
  invalidatePolicyCache();
  return { ok: true };
}

export async function resetFeaturePolicy(key: string) {
  await db.delete(featurePolicies).where(eq(featurePolicies.key, key));
  invalidatePolicyCache();
}

export async function setActorFeatureOverride(input: {
  actorType: "admin" | "trainer";
  actorId: string;
  featureKey: string;
  effect: OverrideEffect;
  note: string | null;
  updatedBy: string;
}) {
  await db
    .insert(featureActorOverrides)
    .values({
      actorType: input.actorType,
      actorId: input.actorId,
      featureKey: input.featureKey,
      effect: input.effect,
      note: input.note,
      updatedBy: input.updatedBy,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [featureActorOverrides.actorType, featureActorOverrides.actorId, featureActorOverrides.featureKey],
      set: {
        effect: input.effect,
        note: input.note,
        updatedBy: input.updatedBy,
        updatedAt: new Date(),
      },
    });
  invalidatePolicyCache();
}

export async function removeActorFeatureOverride(actorType: "admin" | "trainer", actorId: string, featureKey: string) {
  await db
    .delete(featureActorOverrides)
    .where(
      and(
        eq(featureActorOverrides.actorType, actorType),
        eq(featureActorOverrides.actorId, actorId),
        eq(featureActorOverrides.featureKey, featureKey),
      ),
    );
  invalidatePolicyCache();
}

export { REVIEWS_CAPABILITIES, REVIEWS_CAPABILITY_KEYS, REVIEWS_FEATURES, REVIEWS_FEATURE_KEYS };
