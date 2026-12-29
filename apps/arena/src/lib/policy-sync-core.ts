import {
  ANALYTICS_FEATURES,
  IDE_FEATURES,
  REVIEWS_FEATURES,
  isAnalyticsFeatureKey,
  isIdeFeatureKey,
  isReviewsFeatureKey,
  projectCapabilitiesForApp,
  resolvePolicySyncUrl,
  type FeaturePolicyRecord,
  type OverrideEffect,
  type PolicyPrincipalRecord,
  type PolicySnapshot,
  type PxlApp,
  type RoleRecord,
} from "@pxl/policy";

// Pure, DB-free projection & SSRF-safe URL validation helpers for Arena's cross-app policy control plane.

export type ArenaStaffCandidate = {
  email: string;
  name: string | null;
  isAdmin: boolean;
  isDeveloper: boolean;
  isCommittee: boolean;
  banned?: boolean;
  testExpiresAt?: Date | null;
  roleSlugs: string[];
  featureOverrides: Record<string, OverrideEffect>;
};

/**
 * Project Arena's full policy snapshot + candidate staff list into a minimal,
 * least-privilege snapshot for a subscriber app ("reviews", "analytics", or "ide").
 *
 * Security & privacy invariants:
 * - For "reviews" & "analytics": includes ONLY staff principals holding a super role/flag/bootstrap
 *   email, a target-app-scoped role, or a target-app feature override — NEVER regular students
 *   and NEVER banned/ephemeral test accounts (even if listed in `ADMIN_EMAILS`).
 *   Strips audience rules on `reviews.submissions`.
 * - For "ide": includes ONLY `ide.*` feature policies — NEVER `principals` (safe for public fetch).
 */
export function projectSnapshotForApp(params: {
  app: Exclude<PxlApp, "arena">;
  roles: readonly RoleRecord[];
  features: Readonly<Record<string, FeaturePolicyRecord>>;
  staffCandidates?: readonly ArenaStaffCandidate[];
  bootstrapAdminEmails?: readonly string[];
}): PolicySnapshot {
  const { app, roles, features } = params;

  if (app === "ide") {
    const ideFeatures: Record<string, FeaturePolicyRecord> = {};
    for (const def of IDE_FEATURES) {
      if (Object.hasOwn(features, def.key)) {
        ideFeatures[def.key] = features[def.key];
      }
    }
    return { roles: [], features: ideFeatures };
  }

  const targetFeatures = app === "analytics" ? ANALYTICS_FEATURES : REVIEWS_FEATURES;
  const isTargetFeature = app === "analytics" ? isAnalyticsFeatureKey : isReviewsFeatureKey;

  // Staff-app projection ("reviews" or "analytics"): keep super roles and roles granting at least one target capability.
  const projectedRoles: RoleRecord[] = [];
  const relevantRoleSlugs = new Set<string>();
  const superRoleSlugs = new Set<string>();

  for (const r of roles) {
    const isSuper = r.isSuper || r.capabilities.includes("*");
    const projectedCaps = projectCapabilitiesForApp(r.capabilities, app);
    if (!isSuper && projectedCaps.length === 0) continue;
    projectedRoles.push({
      ...r,
      isSuper,
      capabilities: isSuper ? ["*"] : projectedCaps,
    });
    relevantRoleSlugs.add(r.slug);
    if (isSuper) superRoleSlugs.add(r.slug);
  }

  // Project only target app features; enforce anonymity invariant on reviews.submissions.
  const projectedFeatures: Record<string, FeaturePolicyRecord> = {};
  for (const def of targetFeatures) {
    if (!Object.hasOwn(features, def.key)) continue;
    const row = features[def.key];
    projectedFeatures[def.key] = def.key === "reviews.submissions" ? { ...row, audience: {} } : row;
  }

  // Project only active, non-banned, non-test staff principals relevant to the target app.
  const bootstrapSet = new Set((params.bootstrapAdminEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean));
  const excludedEmails = new Set<string>();
  const principalsByEmail = new Map<string, PolicyPrincipalRecord>();

  for (const candidate of params.staffCandidates ?? []) {
    const email = candidate.email.trim().toLowerCase();
    if (!email.includes("@")) continue;
    if (candidate.banned || candidate.testExpiresAt) {
      // Never resurrect a banned or ephemeral test account via bootstrapAdminEmails.
      excludedEmails.add(email);
      continue;
    }

    const allSlugs = new Set(candidate.roleSlugs);
    if (candidate.isAdmin) allSlugs.add("admin");
    if (candidate.isDeveloper) allSlugs.add("developer");
    if (candidate.isCommittee) allSlugs.add("committee");

    const matchedRoles = [...allSlugs].filter((slug) => relevantRoleSlugs.has(slug));
    const isSuper = candidate.isAdmin || bootstrapSet.has(email) || matchedRoles.some((slug) => superRoleSlugs.has(slug));

    const appOverrides: Record<string, OverrideEffect> = {};
    for (const [key, effect] of Object.entries(candidate.featureOverrides)) {
      if (isTargetFeature(key) && key !== "reviews.submissions") {
        appOverrides[key] = effect;
      }
    }

    if (!isSuper && matchedRoles.length === 0 && Object.keys(appOverrides).length === 0) {
      continue;
    }

    principalsByEmail.set(email, {
      email,
      name: candidate.name ? candidate.name.trim().slice(0, 80) : null,
      roles: matchedRoles.sort(),
      isSuper,
      ...(Object.keys(appOverrides).length > 0 ? { featureOverrides: appOverrides } : {}),
    });
  }

  // Ensure bootstrap super-admins without an Arena DB row yet still retain super access,
  // unless their Arena account is explicitly banned or ephemeral.
  for (const email of bootstrapSet) {
    if (!email.includes("@") || principalsByEmail.has(email) || excludedEmails.has(email)) continue;
    principalsByEmail.set(email, {
      email,
      name: null,
      roles: [],
      isSuper: true,
    });
  }

  const principals = [...principalsByEmail.values()].sort((a, b) => a.email.localeCompare(b.email));

  return {
    roles: projectedRoles,
    features: projectedFeatures,
    principals,
  };
}

/** Validate and resolve the Reviews policy push webhook URL (SSRF-safe). */
export function resolveReviewsPolicySyncUrl(opts?: {
  explicitUrl?: string;
  reviewsBaseUrl?: string;
  nodeEnv?: string;
}): string | null {
  return resolvePolicySyncUrl({
    explicitUrl: opts?.explicitUrl ?? process.env.REVIEWS_POLICY_SYNC_URL,
    baseUrl: opts?.reviewsBaseUrl ?? process.env.NEXT_PUBLIC_REVIEWS_URL,
    expectedPath: "/api/policy/sync",
    nodeEnv: opts?.nodeEnv ?? process.env.NODE_ENV,
  });
}

/** Validate and resolve the Analytics policy push webhook URL (SSRF-safe). */
export function resolveAnalyticsPolicySyncUrl(opts?: {
  explicitUrl?: string;
  analyticsBaseUrl?: string;
  nodeEnv?: string;
}): string | null {
  return resolvePolicySyncUrl({
    explicitUrl: opts?.explicitUrl ?? process.env.ANALYTICS_POLICY_SYNC_URL,
    baseUrl: opts?.analyticsBaseUrl ?? process.env.NEXT_PUBLIC_ANALYTICS_URL,
    expectedPath: "/api/policy/sync",
    nodeEnv: opts?.nodeEnv ?? process.env.NODE_ENV,
  });
}

export function isAppFeatureKeyFor(app: PxlApp, key: string): boolean {
  if (app === "reviews") return isReviewsFeatureKey(key);
  if (app === "ide") return isIdeFeatureKey(key);
  if (app === "analytics") return isAnalyticsFeatureKey(key);
  return !isReviewsFeatureKey(key) && !isIdeFeatureKey(key) && !isAnalyticsFeatureKey(key);
}
