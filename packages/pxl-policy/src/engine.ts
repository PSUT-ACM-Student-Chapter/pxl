// Pure, zero-dependency Policy Engine core shared across PSUT ACM PXL apps
// (Arena, Reviews, IDE, and future apps).
// Evaluates capabilities (RBAC + contextual grants + bootstrap super-admin) and
// feature/experience policies (modes, audience rules, schedule windows, user overrides)
// with full explainability for the Admin Policy Inspector.

export const PXL_APPS = ["arena", "reviews", "ide"] as const;
export type PxlApp = (typeof PXL_APPS)[number];

export const FEATURE_MODES = ["enabled", "targeted", "read_only", "disabled"] as const;
export type FeatureMode = (typeof FEATURE_MODES)[number];

export type FeatureAccess = "full" | "read_only" | "hidden";
export type OverrideEffect = "allow" | "deny";

export type AudienceRule = {
  requiresAuth?: boolean;
  requiresHandle?: boolean;
  roles?: string[];
  memberKinds?: string[];
  batches?: number[];
};

export type RoleRecord = {
  slug: string;
  name: string;
  description: string | null;
  color: string;
  isSystem: boolean;
  isSuper: boolean;
  capabilities: string[];
  priority: number;
};

export type FeaturePolicyRecord = {
  key: string;
  mode: FeatureMode;
  audience: AudienceRule;
  /** ISO-8601 timestamp string (JSON-safe for Next.js data cache). */
  startsAt: string | null;
  endsAt: string | null;
  message: string | null;
  navVisible: boolean;
};

export type FeatureDefinition<Feat extends string = string> = {
  key: Feat;
  label: string;
  group: string;
  description: string;
  defaultMode: FeatureMode;
  defaultAudience?: AudienceRule;
  supportsReadOnly?: boolean;
  navVisible?: boolean;
  app?: PxlApp;
};

export type CapabilityDefinition<Cap extends string = string> = {
  key: Cap;
  label: string;
  group: string;
  description: string;
  app?: PxlApp;
};

export type PolicyPrincipalRecord = {
  email: string;
  name?: string | null;
  roles: string[];
  isSuper?: boolean;
  featureOverrides?: Record<string, OverrideEffect>;
};

export type PolicySnapshot = {
  roles: RoleRecord[];
  features: Record<string, FeaturePolicyRecord>;
  /** Optional app-scoped staff principal assignments (never anonymous users). */
  principals?: PolicyPrincipalRecord[];
};

export type PolicyActor = {
  signedIn: boolean;
  id?: string | null;
  hasHandle?: boolean;
  kind?: string | null;
  batch?: number | null;
  roles: string[];
  /** Contextual capabilities granted outside roles (e.g. semester head, track trainer). */
  extraCapabilities?: Record<string, string>;
  /** Emergency bootstrap super-admin (cannot be locked out). */
  isBootstrapSuper?: boolean;
  /** Per-actor feature overrides (featureKey -> "allow" | "deny"). */
  featureOverrides?: Record<string, OverrideEffect>;
};

export type CapabilityDecision = {
  allowed: boolean;
  reason: string;
};

export type FeatureDecision = {
  key: string;
  access: FeatureAccess;
  visible: boolean;
  writable: boolean;
  navVisible: boolean;
  mode: FeatureMode;
  message: string | null;
  startsAt: string | null;
  endsAt: string | null;
  reason: string;
};

export type PolicyEvaluator<Cap extends string, Feat extends string> = {
  actor: PolicyActor;
  roles: RoleRecord[];
  isSuper: boolean;
  can: (cap: Cap) => boolean;
  canAny: (caps: readonly Cap[]) => boolean;
  explainCapability: (cap: Cap) => CapabilityDecision;
  feature: (key: Feat) => FeatureDecision;
  canViewFeature: (key: Feat) => boolean;
  canWriteFeature: (key: Feat) => boolean;
  canNavFeature: (key: Feat) => boolean;
  capabilities: (allCaps: readonly Cap[]) => Set<Cap>;
  explainAll: (
    allCaps: readonly Cap[],
    allFeatures: readonly Feat[],
  ) => {
    capabilities: Record<Cap, CapabilityDecision>;
    features: Record<Feat, FeatureDecision>;
  };
};

export function normalizeAudienceRule(raw: unknown): AudienceRule {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const out: AudienceRule = {};
  if (obj.requiresAuth === true) out.requiresAuth = true;
  if (obj.requiresHandle === true) out.requiresHandle = true;
  if (Array.isArray(obj.roles)) {
    const roles = [...new Set(obj.roles.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim()))];
    if (roles.length) out.roles = roles;
  }
  if (Array.isArray(obj.memberKinds)) {
    const kinds = [...new Set(obj.memberKinds.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim()))];
    if (kinds.length) out.memberKinds = kinds;
  }
  if (Array.isArray(obj.batches)) {
    const batches = [...new Set(obj.batches.map(Number).filter((n) => Number.isInteger(n) && n >= 2000 && n <= 2100))];
    if (batches.length) out.batches = batches;
  }
  return out;
}

export function isFeatureMode(value: unknown): value is FeatureMode {
  return typeof value === "string" && (FEATURE_MODES as readonly string[]).includes(value);
}

export function isPxlApp(value: unknown): value is PxlApp {
  return typeof value === "string" && (PXL_APPS as readonly string[]).includes(value);
}

function isAllowedInternalHttpHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1") return true;
  if (h.startsWith("169.254.")) return false;
  // Single-label internal Docker Compose / Coolify service hostnames (e.g. "pxl-arena", "pxl-reviews").
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(h);
}

/**
 * Shared SSRF-safe policy sync URL resolver for both push and pull endpoints.
 * Enforces exact pathname, required query parameters, no embedded credentials,
 * HTTPS for public hosts, and loopback or single-label Docker service hosts for HTTP.
 */
export function resolvePolicySyncUrl(opts: {
  explicitUrl?: string | null;
  baseUrl?: string | null;
  expectedPath: string;
  requiredQuery?: Readonly<Record<string, string>>;
  nodeEnv?: string;
}): string | null {
  const applyQuery = (parsed: URL) => {
    if (opts.requiredQuery) {
      for (const [k, v] of Object.entries(opts.requiredQuery)) {
        parsed.searchParams.set(k, v);
      }
    }
    return parsed.toString();
  };

  const explicit = opts.explicitUrl?.trim();
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      if (parsed.username || parsed.password) return null;
      if (parsed.pathname !== opts.expectedPath) return null;
      if (parsed.protocol === "https:") return applyQuery(parsed);
      if (parsed.protocol === "http:" && isAllowedInternalHttpHost(parsed.hostname)) {
        return applyQuery(parsed);
      }
      return null;
    } catch {
      return null;
    }
  }

  const base = opts.baseUrl?.trim();
  if (!base) return null;
  try {
    const parsed = new URL(base);
    if (parsed.username || parsed.password) return null;
    const target = new URL(opts.expectedPath, parsed.origin);
    if (parsed.protocol === "https:") return applyQuery(target);
    if (opts.nodeEnv !== "production" && parsed.protocol === "http:" && isAllowedInternalHttpHost(parsed.hostname)) {
      return applyQuery(target);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Build a pure, request-scoped PolicyEvaluator from a cached PolicySnapshot,
 * static feature defaults, and the resolved actor.
 */
export function evaluatePolicy<Cap extends string, Feat extends string>(
  snapshot: PolicySnapshot,
  featureDefs: readonly FeatureDefinition<Feat>[],
  actor: PolicyActor,
  nowMs = Date.now(),
): PolicyEvaluator<Cap, Feat> {
  const roleBySlug = new Map<string, RoleRecord>();
  for (const r of snapshot.roles) roleBySlug.set(r.slug, r);

  const assignedRoles = [...new Set(actor.roles)]
    .map((slug) => roleBySlug.get(slug))
    .filter((r): r is RoleRecord => Boolean(r))
    .sort((a, b) => b.priority - a.priority || a.slug.localeCompare(b.slug));

  const assignedRoleSlugs = new Set(assignedRoles.map((r) => r.slug));
  const superRole = assignedRoles.find((r) => r.isSuper || r.capabilities.includes("*"));
  const isSuper = Boolean(actor.isBootstrapSuper || superRole);

  // Pre-index capability -> winning reason for O(1) lookups.
  const capReason = new Map<string, string>();
  for (const r of assignedRoles) {
    for (const c of r.capabilities) {
      if (!capReason.has(c)) capReason.set(c, `role:${r.slug}`);
    }
  }
  if (actor.extraCapabilities) {
    for (const [c, src] of Object.entries(actor.extraCapabilities)) {
      if (!capReason.has(c)) capReason.set(c, src);
    }
  }

  const defByKey = new Map<Feat, FeatureDefinition<Feat>>();
  for (const d of featureDefs) defByKey.set(d.key, d);

  function explainCapability(cap: Cap): CapabilityDecision {
    if (actor.isBootstrapSuper) return { allowed: true, reason: "bootstrap_admin" };
    if (superRole) return { allowed: true, reason: `role:${superRole.slug}:super` };
    const found = capReason.get(cap);
    if (found) return { allowed: true, reason: found };
    return { allowed: false, reason: "missing_capability" };
  }

  function can(cap: Cap): boolean {
    return explainCapability(cap).allowed;
  }

  function canAny(caps: readonly Cap[]): boolean {
    return caps.some((c) => can(c));
  }

  function matchAudience(audience: AudienceRule, mode: FeatureMode): { ok: boolean; reason: string } {
    if (audience.requiresAuth && !actor.signedIn) {
      return { ok: false, reason: "audience:requires_auth" };
    }
    if (audience.requiresHandle && !actor.hasHandle) {
      return { ok: false, reason: "audience:requires_handle" };
    }

    const hasRoleFilter = Boolean(audience.roles?.length);
    const hasKindFilter = Boolean(audience.memberKinds?.length);
    const hasBatchFilter = Boolean(audience.batches?.length);
    const hasAnyGroupFilter = hasRoleFilter || hasKindFilter || hasBatchFilter;

    if (mode === "targeted" && !hasAnyGroupFilter && !audience.requiresAuth && !audience.requiresHandle) {
      return { ok: false, reason: "targeted:empty_audience" };
    }

    if (!hasAnyGroupFilter) {
      return { ok: true, reason: mode === "targeted" ? "targeted:matched" : `mode:${mode}` };
    }

    if (hasRoleFilter && audience.roles!.some((slug) => assignedRoleSlugs.has(slug))) {
      const matched = audience.roles!.find((slug) => assignedRoleSlugs.has(slug))!;
      return { ok: true, reason: `audience:role:${matched}` };
    }
    if (hasKindFilter && actor.kind && audience.memberKinds!.includes(actor.kind)) {
      return { ok: true, reason: `audience:kind:${actor.kind}` };
    }
    if (hasBatchFilter && actor.batch != null && audience.batches!.includes(actor.batch)) {
      return { ok: true, reason: `audience:batch:${actor.batch}` };
    }

    return { ok: false, reason: "audience:not_matched" };
  }

  const featureCache = new Map<Feat, FeatureDecision>();

  function feature(key: Feat): FeatureDecision {
    const cachedDecision = featureCache.get(key);
    if (cachedDecision) return cachedDecision;

    const def = defByKey.get(key);
    const row = Object.hasOwn(snapshot.features, key) ? snapshot.features[key] : undefined;
    const mode: FeatureMode = row?.mode ?? def?.defaultMode ?? "enabled";
    const audience: AudienceRule = row ? normalizeAudienceRule(row.audience) : normalizeAudienceRule(def?.defaultAudience ?? {});
    const startsAt = row?.startsAt ?? null;
    const endsAt = row?.endsAt ?? null;
    const message = row?.message ?? null;
    const configuredNavVisible = row?.navVisible ?? def?.navVisible ?? true;

    const build = (access: FeatureAccess, reason: string): FeatureDecision => {
      const visible = access !== "hidden";
      const writable = access === "full";
      const decision: FeatureDecision = {
        key,
        access,
        visible,
        writable,
        navVisible: visible && configuredNavVisible,
        mode,
        message,
        startsAt,
        endsAt,
        reason,
      };
      featureCache.set(key, decision);
      return decision;
    };

    // 1. Per-actor explicit override always takes precedence.
    const override =
      actor.featureOverrides && Object.hasOwn(actor.featureOverrides, key) ? actor.featureOverrides[key] : undefined;
    if (override === "deny") return build("hidden", "user_override:deny");
    if (override === "allow") {
      return mode === "read_only" ? build("read_only", "user_override:allow_read_only") : build("full", "user_override:allow");
    }

    // 2. Global disabled mode.
    if (mode === "disabled") return build("hidden", "mode:disabled");

    // 3. Schedule window.
    if (startsAt) {
      const startMs = Date.parse(startsAt);
      if (Number.isFinite(startMs) && nowMs < startMs) return build("hidden", "schedule:before_start");
    }
    if (endsAt) {
      const endMs = Date.parse(endsAt);
      if (Number.isFinite(endMs) && nowMs >= endMs) return build("hidden", "schedule:after_end");
    }

    // 4. Audience rules.
    const match = matchAudience(audience, mode);
    if (!match.ok) return build("hidden", match.reason);

    // 5. Final access level.
    if (mode === "read_only") return build("read_only", "mode:read_only");
    return build("full", match.reason);
  }

  return {
    actor,
    roles: assignedRoles,
    isSuper,
    can,
    canAny,
    explainCapability,
    feature,
    canViewFeature: (key) => feature(key).visible,
    canWriteFeature: (key) => feature(key).writable,
    canNavFeature: (key) => feature(key).navVisible,
    capabilities: (allCaps) => new Set(allCaps.filter((c) => can(c))),
    explainAll: (allCaps, allFeatures) => {
      const capabilities = {} as Record<Cap, CapabilityDecision>;
      for (const c of allCaps) capabilities[c] = explainCapability(c);
      const features = {} as Record<Feat, FeatureDecision>;
      for (const f of allFeatures) features[f] = feature(f);
      return { capabilities, features };
    },
  };
}
