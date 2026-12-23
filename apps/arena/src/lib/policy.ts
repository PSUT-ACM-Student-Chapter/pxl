import "server-only";
import { cache } from "react";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, featurePolicies, featureUserOverrides, roles, userRoles, users } from "@/db";
import { currentUser, requireUser, type User } from "./auth";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { bustTag, cached } from "./cache";
import {
  ARENA_CAPABILITIES,
  ARENA_CAPABILITY_KEYS,
  ARENA_FEATURES,
  ARENA_FEATURE_KEYS,
  DEFAULT_ARENA_ROLES,
  isArenaCapability,
  isArenaFeatureKey,
  validateRoleChange,
  type ArenaCapability,
  type ArenaFeatureKey,
} from "./policy-catalog";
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
  type PolicySnapshot,
  type RoleRecord,
} from "./policy-engine";
import { isCurrentHead } from "./semesters";

export type ArenaPolicy = PolicyEvaluator<ArenaCapability, ArenaFeatureKey>;

const POLICY_TAG = "policy";

export function bootstrapAdminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Load all roles and feature policies in one cached snapshot.
 * Stored as JSON-safe primitives (ISO date strings) so Next.js data cache
 * serializes and restores it cleanly with zero DB hits on steady-state requests.
 */
const loadGlobalPolicySnapshot = cached(
  async (): Promise<PolicySnapshot> => {
    const [roleRows, featureRows] = await Promise.all([
      db.select().from(roles).orderBy(desc(roles.priority), asc(roles.name)),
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
      : [...DEFAULT_ARENA_ROLES];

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
  ["arena:policy-snapshot"],
  { revalidate: 300, tags: [POLICY_TAG] },
);

export async function getPolicySnapshot(): Promise<PolicySnapshot> {
  return loadGlobalPolicySnapshot();
}

export function invalidatePolicyCache() {
  bustTag(POLICY_TAG);
  getGlobalTtlCache("icpc:sub-details-override", 2_000).clear();
  getGlobalTtlCache("icpc:actor-user", 2_000).clear();
}

async function userPolicyFacts(userId: string) {
  const [assigned, overrides, head] = await Promise.all([
    db.select({ slug: userRoles.roleSlug }).from(userRoles).where(eq(userRoles.userId, userId)),
    db.select({ key: featureUserOverrides.featureKey, effect: featureUserOverrides.effect }).from(featureUserOverrides).where(eq(featureUserOverrides.userId, userId)),
    isCurrentHead(userId),
  ]);
  const featureOverrides: Record<string, OverrideEffect> = {};
  for (const o of overrides) {
    if (o.effect === "allow" || o.effect === "deny") featureOverrides[o.key] = o.effect;
  }
  return {
    roleSlugs: assigned.map((r) => r.slug),
    featureOverrides,
    isCurrentHead: head,
  };
}

/**
 * Evaluate the full policy for any user (or null for an anonymous visitor).
 * Used by currentPolicy() and by the Admin Policy Inspector.
 */
export async function policyForUser(
  user: Pick<User, "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee"> | null,
  nowMs = Date.now(),
): Promise<ArenaPolicy> {
  const snapshot = await getPolicySnapshot();
  if (!user) {
    return evaluatePolicy<ArenaCapability, ArenaFeatureKey>(
      snapshot,
      ARENA_FEATURES,
      { signedIn: false, roles: [] },
      nowMs,
    );
  }

  const facts = await userPolicyFacts(user.id);
  const roleSlugs = new Set(facts.roleSlugs);
  // Keep full parity with legacy boolean flags during phased transition.
  if (user.isAdmin) roleSlugs.add("admin");
  if (user.isDeveloper) roleSlugs.add("developer");
  if (user.isCommittee) roleSlugs.add("committee");

  const extraCapabilities: Record<string, string> = {};
  if (facts.isCurrentHead) {
    extraCapabilities["training.manage_all"] = "semester_head";
    extraCapabilities["coaching.manage"] = "semester_head";
    extraCapabilities["forms.manage"] = "semester_head";
    extraCapabilities["hiit.manage"] = "semester_head";
    extraCapabilities["club.announcements"] = "semester_head";
  }

  const isBootstrapSuper = bootstrapAdminEmails().includes(user.email.trim().toLowerCase());

  return evaluatePolicy<ArenaCapability, ArenaFeatureKey>(
    snapshot,
    ARENA_FEATURES,
    {
      signedIn: true,
      id: user.id,
      hasHandle: Boolean(user.cfHandle),
      kind: user.kind,
      batch: user.batch,
      roles: [...roleSlugs],
      extraCapabilities,
      isBootstrapSuper,
      featureOverrides: facts.featureOverrides,
    },
    nowMs,
  );
}

/** Request-scoped resolved PolicyEvaluator for the current viewer. */
export const currentPolicy = cache(async function currentPolicy(): Promise<ArenaPolicy> {
  const user = await currentUser();
  return policyForUser(user);
});

/** Check a capability for any userId (honors roles, legacy booleans, bootstrap admins, and semester head). */
export async function hasCapabilityByUserId(
  user: { id: string; isAdmin?: boolean; isDeveloper?: boolean; isCommittee?: boolean; email?: string },
  cap: ArenaCapability,
): Promise<boolean> {
  if (user.isAdmin) return true;
  const needDbFlags =
    user.isAdmin === undefined ||
    user.isDeveloper === undefined ||
    user.isCommittee === undefined ||
    user.email === undefined;
  const [snapshot, facts, dbRow] = await Promise.all([
    getPolicySnapshot(),
    userPolicyFacts(user.id),
    needDbFlags
      ? db
          .select({ isAdmin: users.isAdmin, isDeveloper: users.isDeveloper, isCommittee: users.isCommittee, email: users.email })
          .from(users)
          .where(eq(users.id, user.id))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
  ]);
  const isAdmin = Boolean(user.isAdmin || dbRow?.isAdmin);
  if (isAdmin) return true;
  const email = (user.email ?? dbRow?.email ?? "").trim().toLowerCase();
  const isBootstrapSuper = Boolean(email && bootstrapAdminEmails().includes(email));
  const roleSlugs = new Set(facts.roleSlugs);
  if (user.isDeveloper ?? dbRow?.isDeveloper) roleSlugs.add("developer");
  if (user.isCommittee ?? dbRow?.isCommittee) roleSlugs.add("committee");

  const extraCapabilities: Record<string, string> = {};
  if (facts.isCurrentHead) {
    extraCapabilities["training.manage_all"] = "semester_head";
    extraCapabilities["coaching.manage"] = "semester_head";
    extraCapabilities["forms.manage"] = "semester_head";
    extraCapabilities["hiit.manage"] = "semester_head";
    extraCapabilities["club.announcements"] = "semester_head";
  }
  const policy = evaluatePolicy<ArenaCapability, ArenaFeatureKey>(snapshot, ARENA_FEATURES, {
    signedIn: true,
    id: user.id,
    roles: [...roleSlugs],
    extraCapabilities,
    isBootstrapSuper,
    featureOverrides: facts.featureOverrides,
  });
  return policy.can(cap);
}

/** Check whether a target user holds super-admin status via legacy flag, bootstrap email, or super role. */
export async function isTargetUserSuper(targetUserId: string): Promise<boolean> {
  const [snapshot, [target], assigned] = await Promise.all([
    getPolicySnapshot(),
    db.select({ isAdmin: users.isAdmin, email: users.email }).from(users).where(eq(users.id, targetUserId)).limit(1),
    db.select({ slug: userRoles.roleSlug }).from(userRoles).where(eq(userRoles.userId, targetUserId)),
  ]);
  if (!target) return false;
  if (target.isAdmin) return true;
  if (bootstrapAdminEmails().includes(target.email.trim().toLowerCase())) return true;
  const superSlugs = new Set(snapshot.roles.filter((r) => r.isSuper || r.capabilities.includes("*")).map((r) => r.slug));
  return assigned.some((r) => superSlugs.has(r.slug));
}

/** Simulate policy for a synthetic actor (used by the Admin Policy Inspector). */
export async function simulatePolicy(params: {
  signedIn: boolean;
  hasHandle?: boolean;
  kind?: string | null;
  batch?: number | null;
  roles: string[];
  nowMs?: number;
}): Promise<ArenaPolicy> {
  const snapshot = await getPolicySnapshot();
  return evaluatePolicy<ArenaCapability, ArenaFeatureKey>(
    snapshot,
    ARENA_FEATURES,
    {
      signedIn: params.signedIn,
      hasHandle: params.hasHandle,
      kind: params.kind ?? null,
      batch: params.batch ?? null,
      roles: params.roles,
    },
    params.nowMs ?? Date.now(),
  );
}

export { adminPanelLabel, allowedAdminSections, allowedAdminTabMap, allowedAdminTabs } from "./policy-catalog";

/** Require a signed-in super-admin (bootstrap admin or super role); otherwise redirect home. */
export async function requireSuperAdmin(): Promise<{ user: User; policy: ArenaPolicy }> {
  const user = await requireUser();
  const policy = await currentPolicy();
  if (!policy.isSuper) redirect("/");
  return { user, policy };
}

/** Require a signed-in user with a specific capability; otherwise redirect home. */
export async function requireCapability(cap: ArenaCapability): Promise<{ user: User; policy: ArenaPolicy }> {
  const user = await requireUser();
  const policy = await currentPolicy();
  if (!policy.can(cap)) redirect("/");
  return { user, policy };
}

/** Require a signed-in user with at least one of the listed capabilities. */
export async function requireAnyCapability(caps: readonly ArenaCapability[]): Promise<{ user: User; policy: ArenaPolicy }> {
  const user = await requireUser();
  const policy = await currentPolicy();
  if (!policy.canAny(caps)) redirect("/");
  return { user, policy };
}

/** Check if the current viewer may access a feature (returns the full decision for graceful UI). */
export async function checkFeature(key: ArenaFeatureKey): Promise<FeatureDecision> {
  const policy = await currentPolicy();
  return policy.feature(key);
}

/** Guard for server actions that mutate a feature: blocks disabled/hidden AND read_only modes. */
export async function guardFeatureWrite(key: ArenaFeatureKey): Promise<{ ok: true; decision: FeatureDecision } | { ok: false; error: string; decision: FeatureDecision }> {
  const decision = await checkFeature(key);
  if (decision.writable) return { ok: true, decision };
  const label = ARENA_FEATURES.find((f) => f.key === key)?.label ?? key;
  if (decision.access === "read_only") {
    return { ok: false, error: decision.message || `${label} is currently in read-only mode.`, decision };
  }
  return { ok: false, error: decision.message || `${label} is currently unavailable.`, decision };
}

// ---------------------------------------------------------------------------
// Admin data loaders & mutations for Roles, Feature Policies & Overrides
// ---------------------------------------------------------------------------

export async function rolesWithUsage() {
  const [roleRows, counts] = await Promise.all([
    db.select().from(roles).orderBy(desc(roles.priority), asc(roles.name)),
    db.select({ slug: userRoles.roleSlug, n: count() }).from(userRoles).groupBy(userRoles.roleSlug),
  ]);
  const countMap = new Map(counts.map((c) => [c.slug, c.n]));
  return roleRows.map((r) => ({
    ...r,
    memberCount: countMap.get(r.slug) ?? 0,
  }));
}

export async function rolesForUsers(userIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!userIds.length) return out;
  const rows = await db
    .select({ userId: userRoles.userId, roleSlug: userRoles.roleSlug })
    .from(userRoles)
    .where(inArray(userRoles.userId, userIds));
  for (const r of rows) {
    const list = out.get(r.userId) ?? [];
    list.push(r.roleSlug);
    out.set(r.userId, list);
  }
  return out;
}

export async function featureOverridesWithUsers() {
  return db
    .select({
      userId: featureUserOverrides.userId,
      featureKey: featureUserOverrides.featureKey,
      effect: featureUserOverrides.effect,
      note: featureUserOverrides.note,
      updatedAt: featureUserOverrides.updatedAt,
      handle: users.cfHandle,
      email: users.email,
      name: users.name,
    })
    .from(featureUserOverrides)
    .innerJoin(users, eq(users.id, featureUserOverrides.userId))
    .orderBy(asc(featureUserOverrides.featureKey), asc(users.email));
}

export function sanitizeCapabilities(raw: string[], isSuper: boolean): string[] {
  if (isSuper) return ["*"];
  return [...new Set(raw.filter((c) => isArenaCapability(c)))];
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

export async function deleteCustomRole(slug: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [existing] = await db.select().from(roles).where(eq(roles.slug, slug));
  if (!existing) return { ok: false, error: "Role not found." };
  if (existing.isSystem || existing.isSuper) return { ok: false, error: "Built-in roles cannot be deleted." };
  await db.delete(roles).where(eq(roles.slug, slug));
  invalidatePolicyCache();
  return { ok: true };
}

/** Insert any built-in chapter role presets that are not yet present in `roles` (never overwrites existing roles). */
export async function installMissingPresetRoles(): Promise<string[]> {
  const existing = await db.select({ slug: roles.slug }).from(roles);
  const existingSet = new Set(existing.map((r) => r.slug));
  const missing = DEFAULT_ARENA_ROLES.filter((r) => !existingSet.has(r.slug));
  if (missing.length === 0) return [];

  const inserted = await db
    .insert(roles)
    .values(
      missing.map((r) => ({
        slug: r.slug,
        name: r.name,
        description: r.description,
        color: r.color,
        isSystem: r.isSystem,
        isSuper: r.isSuper,
        priority: r.priority,
        capabilities: r.capabilities,
      })),
    )
    .onConflictDoNothing()
    .returning({ slug: roles.slug });

  if (inserted.length > 0) invalidatePolicyCache();
  return inserted.map((r) => r.slug);
}

/**
 * Set a user's exact role list transactionally, keeping legacy boolean columns in sync
 * and preventing an admin from removing their own super-admin access or a non-super
 * role manager from modifying or assigning super-admin roles (including legacy/bootstrap admins).
 */
export async function setUserRoles(
  actorId: string,
  targetUserId: string,
  nextSlugs: string[],
  actorIsSuper = true,
): Promise<{ ok: true; added: string[]; removed: string[] } | { ok: false; error: string }> {
  const [validRoles, currentRows, [targetRow]] = await Promise.all([
    db.select({ slug: roles.slug, isSuper: roles.isSuper, capabilities: roles.capabilities }).from(roles),
    db.select({ slug: userRoles.roleSlug }).from(userRoles).where(eq(userRoles.userId, targetUserId)),
    db.select({ isAdmin: users.isAdmin, email: users.email }).from(users).where(eq(users.id, targetUserId)).limit(1),
  ]);
  if (!targetRow) return { ok: false, error: "Member not found." };

  const validSet = new Set(validRoles.map((r) => r.slug));
  const superSet = new Set(validRoles.filter((r) => r.isSuper || r.capabilities.includes("*")).map((r) => r.slug));

  const cleanNext = [...new Set(nextSlugs.filter((s) => validSet.has(s)))];
  const currentSet = new Set(currentRows.map((r) => r.slug));

  const isBootstrapSuper = bootstrapAdminEmails().includes(targetRow.email.trim().toLowerCase());
  const targetHadSuper = targetRow.isAdmin || isBootstrapSuper || [...currentSet].some((s) => superSet.has(s));
  const targetWillHaveSuper = cleanNext.some((s) => superSet.has(s));

  const check = validateRoleChange({
    actorId,
    actorIsSuper,
    targetUserId,
    targetHadSuper,
    targetWillHaveSuper,
  });
  if (!check.ok) return check;

  const nextSet = new Set(cleanNext);
  const added = cleanNext.filter((s) => !currentSet.has(s));
  const removed = [...currentSet].filter((s) => !nextSet.has(s));

  await db.transaction(async (tx) => {
    if (removed.length) {
      await tx.delete(userRoles).where(and(eq(userRoles.userId, targetUserId), inArray(userRoles.roleSlug, removed)));
    }
    if (added.length) {
      await tx
        .insert(userRoles)
        .values(added.map((roleSlug) => ({ userId: targetUserId, roleSlug, assignedBy: actorId })))
        .onConflictDoNothing();
    }

    // Keep legacy boolean flags in sync during transition.
    await tx
      .update(users)
      .set({
        isAdmin: targetWillHaveSuper,
        isDeveloper: nextSet.has("developer"),
        isCommittee: nextSet.has("committee"),
      })
      .where(eq(users.id, targetUserId));
  });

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
  if (!isArenaFeatureKey(input.key)) return { ok: false, error: "Unknown feature key." };
  const audience = normalizeAudienceRule(input.audience);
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

export async function setFeatureUserOverride(input: {
  userId: string;
  featureKey: string;
  effect: OverrideEffect;
  note: string | null;
  updatedBy: string;
}) {
  await db
    .insert(featureUserOverrides)
    .values({
      userId: input.userId,
      featureKey: input.featureKey,
      effect: input.effect,
      note: input.note,
      updatedBy: input.updatedBy,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [featureUserOverrides.userId, featureUserOverrides.featureKey],
      set: {
        effect: input.effect,
        note: input.note,
        updatedBy: input.updatedBy,
        updatedAt: new Date(),
      },
    });
  invalidatePolicyCache();
}

export async function removeFeatureUserOverride(userId: string, featureKey: string) {
  await db
    .delete(featureUserOverrides)
    .where(and(eq(featureUserOverrides.userId, userId), eq(featureUserOverrides.featureKey, featureKey)));
  invalidatePolicyCache();
}

export { ARENA_CAPABILITIES, ARENA_CAPABILITY_KEYS, ARENA_FEATURES, ARENA_FEATURE_KEYS };
