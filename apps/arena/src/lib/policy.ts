import "server-only";
import { cache } from "react";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, featurePolicies, featureUserOverrides, roles, userRoles, users } from "@/db";
import { currentUser, requireUser, type User } from "./auth";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { bustTag, cached } from "./cache";
import {
  ADMIN_SECTION_CAPABILITY,
  ARENA_CAPABILITIES,
  ARENA_CAPABILITY_KEYS,
  ARENA_FEATURES,
  ARENA_FEATURE_KEYS,
  DEFAULT_ARENA_ROLES,
  isArenaCapability,
  isArenaFeatureKey,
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

/** Check a capability for any userId (for callers that only hold `{ id, isAdmin }`). */
export async function hasCapabilityByUserId(
  user: { id: string; isAdmin?: boolean },
  cap: ArenaCapability,
): Promise<boolean> {
  if (user.isAdmin) return true;
  const [snapshot, facts] = await Promise.all([getPolicySnapshot(), userPolicyFacts(user.id)]);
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
    roles: facts.roleSlugs,
    extraCapabilities,
    featureOverrides: facts.featureOverrides,
  });
  return policy.can(cap);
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

/** Every /admin?section=<id> this policy grants access to. */
export function allowedAdminSections(policy: ArenaPolicy): string[] {
  return Object.entries(ADMIN_SECTION_CAPABILITY)
    .filter(([, cap]) => policy.can(cap))
    .map(([section]) => section);
}

/** Human-readable subtitle for the account menu's Admin Panel link, or null if no admin sections. */
export function adminPanelLabel(policy: ArenaPolicy): string | null {
  const sections = allowedAdminSections(policy);
  if (sections.length === 0) return null;
  if (policy.isSuper) return "committee tools";
  const top = policy.roles[0];
  return top ? `${top.name.toLowerCase()} tools` : "admin tools";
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

/**
 * Set a user's exact role list, keeping legacy boolean columns in sync
 * and preventing an admin from removing their own super-admin access.
 */
export async function setUserRoles(
  actorId: string,
  targetUserId: string,
  nextSlugs: string[],
): Promise<{ ok: true; added: string[]; removed: string[] } | { ok: false; error: string }> {
  const validRoles = await db.select({ slug: roles.slug, isSuper: roles.isSuper }).from(roles);
  const validSet = new Set(validRoles.map((r) => r.slug));
  const superSet = new Set(validRoles.filter((r) => r.isSuper).map((r) => r.slug));

  const cleanNext = [...new Set(nextSlugs.filter((s) => validSet.has(s)))];
  const currentRows = await db.select({ slug: userRoles.roleSlug }).from(userRoles).where(eq(userRoles.userId, targetUserId));
  const currentSet = new Set(currentRows.map((r) => r.slug));

  const hadSuper = [...currentSet].some((s) => superSet.has(s));
  const hasSuper = cleanNext.some((s) => superSet.has(s));
  if (actorId === targetUserId && hadSuper && !hasSuper) {
    return { ok: false, error: "You cannot remove your own admin role." };
  }

  const nextSet = new Set(cleanNext);
  const added = cleanNext.filter((s) => !currentSet.has(s));
  const removed = [...currentSet].filter((s) => !nextSet.has(s));

  if (removed.length) {
    await db.delete(userRoles).where(and(eq(userRoles.userId, targetUserId), inArray(userRoles.roleSlug, removed)));
  }
  if (added.length) {
    await db
      .insert(userRoles)
      .values(added.map((roleSlug) => ({ userId: targetUserId, roleSlug, assignedBy: actorId })))
      .onConflictDoNothing();
  }

  // Keep legacy boolean flags in sync during transition.
  await db
    .update(users)
    .set({
      isAdmin: hasSuper,
      isDeveloper: nextSet.has("developer"),
      isCommittee: nextSet.has("committee"),
    })
    .where(eq(users.id, targetUserId));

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
