import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import {
  IDE_CAPABILITY_KEYS,
  IDE_FEATURES,
  IDE_FEATURE_KEYS,
  evaluatePolicy,
  type FeatureAccess,
  type FeatureMode,
  type IdeCapability,
  type IdeFeatureKey,
  type OverrideEffect,
  type PolicyEvaluator,
} from "@pxl/policy";
import { db, featureUserOverrides, userRoles } from "@/db";
import type { User } from "./auth";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { bootstrapAdminEmails, getPolicySnapshot } from "./policy";

export type IdePolicyUser = Pick<
  User,
  "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee"
>;

export type IdeFeatureDecision = {
  access: FeatureAccess;
  mode: FeatureMode;
  visible: boolean;
  canWrite: boolean;
  readOnly: boolean;
  message: string | null;
};

export type EvaluatedIdePolicy = {
  features: Record<IdeFeatureKey, IdeFeatureDecision>;
  caps: IdeCapability[];
  roles: string[];
  isSuper: boolean;
  feature: (key: IdeFeatureKey) => IdeFeatureDecision;
  can: (cap: IdeCapability) => boolean;
};

type CachedIdeUserFacts = {
  roleSlugs: string[];
  featureOverrides: Record<string, OverrideEffect>;
};

const IDE_USER_FACTS_TTL_MS = 15_000;
const ideUserFactsCache = getGlobalTtlCache<CachedIdeUserFacts>("policy:ide-user-facts", 2_000);

async function loadIdeUserFacts(userId: string): Promise<CachedIdeUserFacts> {
  return ideUserFactsCache.getOrLoad(userId, IDE_USER_FACTS_TTL_MS, async () => {
    const [assigned, overrides] = await Promise.all([
      db.select({ slug: userRoles.roleSlug }).from(userRoles).where(eq(userRoles.userId, userId)),
      db
        .select({ key: featureUserOverrides.featureKey, effect: featureUserOverrides.effect })
        .from(featureUserOverrides)
        .where(
          and(
            eq(featureUserOverrides.userId, userId),
            inArray(featureUserOverrides.featureKey, [...IDE_FEATURE_KEYS]),
          ),
        ),
    ]);
    const featureOverrides: Record<string, OverrideEffect> = {};
    for (const o of overrides) {
      if (o.effect === "allow" || o.effect === "deny") featureOverrides[o.key] = o.effect;
    }
    return {
      roleSlugs: assigned.map((r) => r.slug),
      featureOverrides,
    };
  });
}

function buildEvaluatedIdePolicy(pol: PolicyEvaluator<IdeCapability, IdeFeatureKey>): EvaluatedIdePolicy {
  const features = {} as Record<IdeFeatureKey, IdeFeatureDecision>;
  for (const key of IDE_FEATURE_KEYS) {
    const res = pol.feature(key);
    features[key] = {
      access: res.access,
      mode: res.mode,
      visible: res.visible,
      canWrite: res.writable,
      readOnly: res.access === "read_only",
      message: res.message,
    };
  }

  const caps = IDE_CAPABILITY_KEYS.filter((c) => pol.can(c));
  const capSet = new Set<IdeCapability>(caps);

  return {
    features,
    caps,
    roles: pol.roles.map((r) => r.slug),
    isSuper: pol.isSuper,
    feature: (key) => features[key],
    can: (cap) => pol.isSuper || capSet.has(cap),
  };
}

/**
 * Evaluate all PXL IDE feature policies and capabilities for a verified Arena user
 * (or anonymous visitor when `user === null`), using Arena's cached central policy
 * snapshot and a lightweight 15s IDE-scoped user-facts cache (omitting unrelated
 * semester-head queries).
 */
export async function evaluateIdePolicyForUser(
  user: IdePolicyUser | null,
  nowMs = Date.now(),
): Promise<EvaluatedIdePolicy> {
  const snapshot = await getPolicySnapshot();
  if (!user) {
    const pol = evaluatePolicy<IdeCapability, IdeFeatureKey>(
      snapshot,
      IDE_FEATURES,
      { signedIn: false, roles: [] },
      nowMs,
    );
    return buildEvaluatedIdePolicy(pol);
  }

  const facts = await loadIdeUserFacts(user.id);
  const roleSlugs = new Set(facts.roleSlugs);
  if (user.isAdmin) roleSlugs.add("admin");
  if (user.isDeveloper) roleSlugs.add("developer");
  if (user.isCommittee) roleSlugs.add("committee");

  const isBootstrapSuper = Boolean(user.email && bootstrapAdminEmails().includes(user.email.trim().toLowerCase()));
  const pol = evaluatePolicy<IdeCapability, IdeFeatureKey>(
    snapshot,
    IDE_FEATURES,
    {
      signedIn: true,
      id: user.id,
      hasHandle: Boolean(user.cfHandle),
      kind: user.kind,
      batch: user.batch,
      roles: [...roleSlugs],
      isBootstrapSuper: Boolean(user.isAdmin || isBootstrapSuper),
      featureOverrides: facts.featureOverrides,
    },
    nowMs,
  );
  return buildEvaluatedIdePolicy(pol);
}

/**
 * Evaluate PXL IDE feature policies for a verified standalone lab-PC ICPC team
 * (authenticated via team session token, zero Arena Google OAuth required).
 * Treats the lab team as `signedIn: true` so `requiresAuth` targeting does not lock out
 * lab PCs, while still enforcing global `disabled`, closed schedule windows, and `read_only`.
 */
export async function evaluateIdePolicyForLabTeam(nowMs = Date.now()): Promise<EvaluatedIdePolicy> {
  const snapshot = await getPolicySnapshot();
  const pol = evaluatePolicy<IdeCapability, IdeFeatureKey>(
    snapshot,
    IDE_FEATURES,
    { signedIn: true, roles: [] },
    nowMs,
  );
  return buildEvaluatedIdePolicy(pol);
}

export function idePolicyMessage(decision: Pick<IdeFeatureDecision, "message">, fallback: string): string {
  const custom = decision.message?.trim();
  return custom ? custom : fallback;
}
