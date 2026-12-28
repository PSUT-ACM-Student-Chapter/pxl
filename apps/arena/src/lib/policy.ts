import "server-only";
import { cache } from "react";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, featurePolicies, featureUserOverrides, kv, roles, userRoles, users } from "@/db";
import { currentUser, requireUser, type User } from "./auth";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { bustTag, cached } from "./cache";
import {
  ARENA_CAPABILITIES,
  ARENA_CAPABILITY_KEYS,
  ARENA_FEATURES,
  ARENA_FEATURE_KEYS,
  DEFAULT_ARENA_ROLES,
  validateRoleChange,
  type ArenaCapability,
  type ArenaFeatureKey,
} from "./policy-catalog";
import {
  CROSS_APP_CAPABILITIES,
  CROSS_APP_CAPABILITY_KEYS,
  CROSS_APP_FEATURES,
  CROSS_APP_FEATURE_KEYS,
  evaluatePolicy,
  isCrossAppCapability,
  isCrossAppFeatureKey,
  isFeatureMode,
  normalizeAudienceRule,
  type AudienceRule,
  type CrossAppCapability,
  type CrossAppFeatureKey,
  type FeatureDecision,
  type FeatureMode,
  type FeaturePolicyRecord,
  type OverrideEffect,
  type PolicyEvaluator,
  type PolicySnapshot,
  type RoleRecord,
} from "@pxl/policy";
import { resolveQuickFeatureMode } from "./policy-ui";
import { isCurrentHead } from "./semesters";

export type ArenaPolicy = PolicyEvaluator<ArenaCapability, ArenaFeatureKey>;

const POLICY_TAG = "policy";
export const POLICY_VERSION_KV_KEY = "policy:version";

type DbInsertable = Pick<typeof db, "insert">;

export async function getPolicyVersion(): Promise<number> {
  const [row] = await db.select({ value: kv.value }).from(kv).where(eq(kv.key, POLICY_VERSION_KV_KEY)).limit(1);
  const parsed = row ? Number.parseInt(row.value, 10) : 1;
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export async function bumpPolicyVersion(tx: DbInsertable = db): Promise<number> {
  const [row] = await tx
    .insert(kv)
    .values({ key: POLICY_VERSION_KV_KEY, value: "2", updatedAt: new Date() })
    .onConflictDoUpdate({
      target: kv.key,
      set: {
        value: sql`((CASE WHEN ${kv.value} ~ '^[0-9]+$' THEN ${kv.value}::bigint ELSE 1 END) + 1)::text`,
        updatedAt: new Date(),
      },
    })
    .returning({ value: kv.value });
  const parsed = row ? Number.parseInt(row.value, 10) : 2;
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 2;
}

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
  getGlobalTtlCache("policy:ide-user-facts", 2_000).clear();
  const g = globalThis as {
    arenaReviewsSnapshotCache?: unknown;
    arenaAnalyticsSnapshotCache?: unknown;
    arenaIdeSnapshotCache?: unknown;
    arenaReviewsSnapshotEpoch?: number;
  };
  g.arenaReviewsSnapshotEpoch = (g.arenaReviewsSnapshotEpoch ?? 0) + 1;
  delete g.arenaReviewsSnapshotCache;
  delete g.arenaAnalyticsSnapshotCache;
  delete g.arenaIdeSnapshotCache;
}

/** Request-scoped user policy facts (memoized per render/request; not cleared by invalidatePolicyCache). */
const userPolicyFacts = cache(async function userPolicyFacts(userId: string) {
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
});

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

/** Check whether any of `caps` is granted for a userId in a single policy lookup (honors roles, legacy booleans, bootstrap admins, and semester head). */
export async function hasAnyCapabilityByUserId(
  user: { id: string; isAdmin?: boolean; isDeveloper?: boolean; isCommittee?: boolean; email?: string },
  caps: readonly ArenaCapability[],
): Promise<boolean> {
  if (caps.length === 0) return false;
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
  return caps.some((cap) => policy.can(cap));
}

/** Check a capability for any userId (honors roles, legacy booleans, bootstrap admins, and semester head). */
export async function hasCapabilityByUserId(
  user: { id: string; isAdmin?: boolean; isDeveloper?: boolean; isCommittee?: boolean; email?: string },
  cap: ArenaCapability,
): Promise<boolean> {
  return hasAnyCapabilityByUserId(user, [cap]);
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

export type CrossAppPolicy = PolicyEvaluator<CrossAppCapability, CrossAppFeatureKey>;

/** Evaluate cross-app policy (Arena + Reviews + IDE) for any user in the Admin Policy Inspector. */
export async function crossAppPolicyForUser(
  user: Pick<User, "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee"> | null,
  nowMs = Date.now(),
): Promise<CrossAppPolicy> {
  const snapshot = await getPolicySnapshot();
  if (!user) {
    return evaluatePolicy<CrossAppCapability, CrossAppFeatureKey>(
      snapshot,
      CROSS_APP_FEATURES,
      { signedIn: false, roles: [] },
      nowMs,
    );
  }

  const facts = await userPolicyFacts(user.id);
  const roleSlugs = new Set(facts.roleSlugs);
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
  return evaluatePolicy<CrossAppCapability, CrossAppFeatureKey>(
    snapshot,
    CROSS_APP_FEATURES,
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

/** Simulate cross-app policy (Arena + Reviews + IDE) for a synthetic actor in the Admin Policy Inspector. */
export async function simulateCrossAppPolicy(params: {
  signedIn: boolean;
  hasHandle?: boolean;
  kind?: string | null;
  batch?: number | null;
  roles: string[];
  nowMs?: number;
}): Promise<CrossAppPolicy> {
  const snapshot = await getPolicySnapshot();
  return evaluatePolicy<CrossAppCapability, CrossAppFeatureKey>(
    snapshot,
    CROSS_APP_FEATURES,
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

export {
  adminPanelLabel,
  allowedAdminSections,
  allowedAdminTabMap,
  allowedAdminTabs,
} from "./policy-catalog";
export { CROSS_APP_CAPABILITIES, CROSS_APP_CAPABILITY_KEYS, CROSS_APP_FEATURE_KEYS };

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
  const [roleRows, previewRows] = await Promise.all([
    db.select().from(roles).orderBy(desc(roles.priority), asc(roles.name)),
    db.execute<{
      slug: string;
      member_count: number;
      name: string;
      handle: string | null;
    }>(sql`
      with ranked as (
        select
          ${userRoles.roleSlug} as slug,
          ${users.name} as name,
          ${users.cfHandle} as handle,
          count(*) over (partition by ${userRoles.roleSlug})::int as member_count,
          row_number() over (partition by ${userRoles.roleSlug} order by ${users.name} asc, ${users.id} asc) as rn
        from ${userRoles}
        inner join ${users} on ${users.id} = ${userRoles.userId}
      )
      select slug, member_count, name, handle
      from ranked
      where rn <= 6
      order by slug asc, rn asc
    `),
  ]);

  const countMap = new Map<string, number>();
  const previewMap = new Map<string, string[]>();
  for (const row of previewRows) {
    countMap.set(row.slug, Number(row.member_count) || 0);
    const list = previewMap.get(row.slug) ?? [];
    list.push(row.handle ?? row.name);
    previewMap.set(row.slug, list);
  }
  return roleRows.map((r) => ({
    ...r,
    memberCount: countMap.get(r.slug) ?? 0,
    memberPreviews: previewMap.get(r.slug) ?? [],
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
  return [...new Set(raw.filter((c) => isCrossAppCapability(c)))];
}

export async function upsertRole(input: {
  slug: string;
  name: string;
  description: string | null;
  color: string;
  priority: number;
  capabilities: string[];
}) {
  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(roles).where(eq(roles.slug, input.slug));
    const isSuper = existing?.isSuper ?? false;
    const caps = sanitizeCapabilities(input.capabilities, isSuper);

    if (existing) {
      await tx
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
      await tx.insert(roles).values({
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
    await bumpPolicyVersion(tx);
  });
  invalidatePolicyCache();
}

export async function deleteCustomRole(slug: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(roles).where(eq(roles.slug, slug));
    if (!existing) return { ok: false as const, error: "Role not found." };
    if (existing.isSystem || existing.isSuper) return { ok: false as const, error: "Built-in roles cannot be deleted." };
    await tx.delete(roles).where(eq(roles.slug, slug));
    await bumpPolicyVersion(tx);
    return { ok: true as const };
  });
  if (res.ok) invalidatePolicyCache();
  return res;
}

/** Insert any built-in chapter role presets that are not yet present in `roles` (never overwrites existing roles). */
export async function installMissingPresetRoles(): Promise<string[]> {
  const inserted = await db.transaction(async (tx) => {
    const existing = await tx.select({ slug: roles.slug }).from(roles);
    const existingSet = new Set(existing.map((r) => r.slug));
    const missing = DEFAULT_ARENA_ROLES.filter((r) => !existingSet.has(r.slug));
    if (missing.length === 0) return [];

    const rows = await tx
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

    if (rows.length > 0) await bumpPolicyVersion(tx);
    return rows;
  });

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

    if (added.length || removed.length) {
      await bumpPolicyVersion(tx);
    }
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
  if (!isCrossAppFeatureKey(input.key)) return { ok: false, error: "Unknown feature key." };
  // Enforce Reviews anonymity invariant: public review submissions only support enabled/disabled and never use audience targeting.
  if (input.key === "reviews.submissions" && input.mode !== "enabled" && input.mode !== "disabled") {
    return { ok: false, error: "Review submissions only support enabled or disabled modes." };
  }
  const audience = input.key === "reviews.submissions" ? {} : normalizeAudienceRule(input.audience);
  await db.transaction(async (tx) => {
    await tx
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
    await bumpPolicyVersion(tx);
  });
  invalidatePolicyCache();
  return { ok: true };
}

/**
 * Transactionally flip a feature's mode (`FOR UPDATE`) without clobbering concurrent edits
 * to its audience, schedule, banner message, or nav visibility.
 */
export async function setFeaturePolicyMode(input: {
  key: string;
  mode: FeatureMode;
  updatedBy: string;
}): Promise<{ ok: true; resolvedMode: FeatureMode } | { ok: false; error: string }> {
  if (!isCrossAppFeatureKey(input.key)) return { ok: false, error: "Unknown feature key." };
  if (input.key === "reviews.submissions" && input.mode !== "enabled" && input.mode !== "disabled") {
    return { ok: false, error: "Review submissions only support enabled or disabled modes." };
  }
  const def = CROSS_APP_FEATURES.find((f) => f.key === input.key);
  const defaultAudience: AudienceRule =
    input.key === "reviews.submissions"
      ? {}
      : def && "defaultAudience" in def && def.defaultAudience
        ? normalizeAudienceRule(def.defaultAudience)
        : {};
  const defaultNav = def && "navVisible" in def ? def.navVisible !== false : true;

  let resolvedMode: FeatureMode = input.mode;
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(featurePolicies)
      .where(eq(featurePolicies.key, input.key))
      .for("update");

    const audience =
      input.key === "reviews.submissions"
        ? {}
        : existing
          ? normalizeAudienceRule(existing.audience)
          : defaultAudience;
    resolvedMode = resolveQuickFeatureMode(input.mode, existing?.mode as FeatureMode | undefined, audience);

    if (existing) {
      await tx
        .update(featurePolicies)
        .set({
          mode: resolvedMode,
          updatedBy: input.updatedBy,
          updatedAt: new Date(),
        })
        .where(eq(featurePolicies.key, input.key));
    } else {
      await tx.insert(featurePolicies).values({
        key: input.key,
        mode: resolvedMode,
        audience,
        startsAt: null,
        endsAt: null,
        message: null,
        navVisible: defaultNav,
        updatedBy: input.updatedBy,
        updatedAt: new Date(),
      });
    }
    await bumpPolicyVersion(tx);
  });
  invalidatePolicyCache();
  return { ok: true, resolvedMode };
}

export async function resetFeaturePolicy(key: string) {
  await db.transaction(async (tx) => {
    await tx.delete(featurePolicies).where(eq(featurePolicies.key, key));
    await bumpPolicyVersion(tx);
  });
  invalidatePolicyCache();
}

export async function setFeatureUserOverride(input: {
  userId: string;
  featureKey: string;
  effect: OverrideEffect;
  note: string | null;
  updatedBy: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isCrossAppFeatureKey(input.featureKey)) {
    return { ok: false, error: "Unknown feature key." };
  }
  if (input.featureKey === "reviews.submissions") {
    return { ok: false, error: "Per-user overrides are disabled for anonymous review submissions." };
  }
  await db.transaction(async (tx) => {
    await tx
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
    await bumpPolicyVersion(tx);
  });
  invalidatePolicyCache();
  return { ok: true };
}

export async function removeFeatureUserOverride(userId: string, featureKey: string) {
  await db.transaction(async (tx) => {
    await tx
      .delete(featureUserOverrides)
      .where(and(eq(featureUserOverrides.userId, userId), eq(featureUserOverrides.featureKey, featureKey)));
    await bumpPolicyVersion(tx);
  });
  invalidatePolicyCache();
}

export { ARENA_CAPABILITIES, ARENA_CAPABILITY_KEYS, ARENA_FEATURES, ARENA_FEATURE_KEYS, CROSS_APP_FEATURES };
