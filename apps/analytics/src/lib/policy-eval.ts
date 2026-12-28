import {
  ANALYTICS_CAPABILITY_KEYS,
  ANALYTICS_FEATURES,
  evaluatePolicy,
  type AnalyticsCapability,
  type AnalyticsFeatureKey,
  type PolicyPrincipalRecord,
  type PolicySnapshot,
} from "@pxl/policy";

export type ResolvedAnalyticsAccess = {
  allowed: boolean;
  isSuper: boolean;
  roles: string[];
  capabilities: Set<AnalyticsCapability>;
  featuresEnabled: Record<AnalyticsFeatureKey, boolean>;
  policyVersion: number | null;
};

/**
 * Pure evaluator for an Analytics staff user's capabilities & feature flags against a synced
 * Arena PolicySnapshot. Fails closed if central policy is synced and the user was revoked.
 */
export function evaluateAnalyticsAccessFromSnapshot(
  email: string,
  ssoIsSuper: boolean,
  synced: { version: number; snapshot: PolicySnapshot } | null,
): ResolvedAnalyticsAccess {
  const normalizedEmail = email.trim().toLowerCase();
  const defaultFeatures: Record<AnalyticsFeatureKey, boolean> = {
    "analytics.sql_lab": true,
    "analytics.digests": true,
  };

  if (!synced) {
    if (ssoIsSuper) {
      return {
        allowed: true,
        isSuper: true,
        roles: ["admin"],
        capabilities: new Set(ANALYTICS_CAPABILITY_KEYS),
        featuresEnabled: defaultFeatures,
        policyVersion: null,
      };
    }
    return {
      allowed: false,
      isSuper: false,
      roles: [],
      capabilities: new Set(),
      featuresEnabled: defaultFeatures,
      policyVersion: null,
    };
  }

  const principal: PolicyPrincipalRecord | undefined = synced.snapshot.principals?.find(
    (p) => p.email.trim().toLowerCase() === normalizedEmail,
  );
  if (!principal) {
    return {
      allowed: false,
      isSuper: false,
      roles: [],
      capabilities: new Set(),
      featuresEnabled: defaultFeatures,
      policyVersion: synced.version,
    };
  }

  const evaluator = evaluatePolicy(synced.snapshot, ANALYTICS_FEATURES, {
    signedIn: true,
    isBootstrapSuper: Boolean(principal.isSuper),
    roles: principal.roles,
    featureOverrides: principal.featureOverrides ?? {},
  });

  const capabilities = new Set<AnalyticsCapability>();
  for (const cap of ANALYTICS_CAPABILITY_KEYS) {
    if (evaluator.can(cap)) capabilities.add(cap);
  }

  const featuresEnabled: Record<AnalyticsFeatureKey, boolean> = {
    "analytics.sql_lab": evaluator.feature("analytics.sql_lab").access === "full",
    "analytics.digests": evaluator.feature("analytics.digests").access === "full",
  };

  return {
    allowed: evaluator.isSuper || capabilities.has("analytics.view"),
    isSuper: evaluator.isSuper,
    roles: principal.roles,
    capabilities,
    featuresEnabled,
    policyVersion: synced.version,
  };
}
