import {
  EXPERIMENT_CATALOG,
  isExperimentControlSource,
  isExperimentStatus,
  isVariantOfExperiment,
  type ExperimentAudienceRule,
  type ExperimentControlSource,
  type ExperimentDefinition,
  type ExperimentPrerequisite,
  type ExperimentStatus,
} from "./catalog";

export const BUCKET_SCALE = 10_000;
const SAFE_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export type ExperimentConfig = {
  key: string;
  status: ExperimentStatus;
  controlSource: ExperimentControlSource;
  /** Percentage of eligible users enrolled in the experiment (0..100). Holdout receives `defaultVariant`. */
  rolloutPercent: number;
  /** Per-variant traffic weights for enrolled users (non-negative integers, normalized to sum to 100). */
  weights: Record<string, number>;
  /** Locked variant when `status === "concluded"`. */
  winnerVariant: string | null;
  /** Bucketing salt; bumping this re-randomizes users on a new test round. */
  salt: string;
  audience: ExperimentAudienceRule;
  prerequisite: ExperimentPrerequisite | null;
  posthogFlagKey: string | null;
  posthogDashboardUrl: string | null;
  updatedAt: string | null;
};

export type ExperimentConfigMap = Record<string, ExperimentConfig>;

export type ExperimentSubject = {
  /** Stable opaque subject identifier (`user.id` for signed-in users or sticky anonymous visitor UUID). */
  subjectId: string | null;
  signedIn: boolean;
  verified: boolean;
  isStaff: boolean;
  roles?: readonly string[];
  batch?: number | null;
  memberKind?: string | null;
};

export type ExperimentDecisionSource = "override" | "arena" | "posthog" | "default";

export type ExperimentDecisionReason =
  | "override"
  | "draft"
  | "paused"
  | "concluded"
  | "archived"
  | "retired"
  | "missing_subject"
  | "audience_mismatch"
  | "prerequisite_not_met"
  | "outside_rollout"
  | "posthog_flag"
  | "posthog_fallback_arena"
  | "bucketed";

export type ExperimentDecision = {
  key: string;
  flagKey: string;
  variant: string;
  defaultVariant: string;
  status: ExperimentStatus;
  controlSource: ExperimentControlSource;
  source: ExperimentDecisionSource;
  reason: ExperimentDecisionReason;
  /** True only when the subject is actively enrolled in a live experiment split (excludes draft/paused/concluded/override/holdout). */
  enrolled: boolean;
  isOverride: boolean;
  rolloutBucket: number | null;
  variantBucket: number | null;
};

export type ExperimentExposure = {
  experimentKey: string;
  flagKey: string;
  variant: string;
  source: "arena" | "posthog";
};

export type EvaluatedExperiments = {
  decisions: Record<string, ExperimentDecision>;
  variants: Record<string, string>;
  /** Active enrolled flags ready for `posthog.init(..., { bootstrap: { featureFlags } })`. */
  posthogFlags: Record<string, string>;
  /** Super-properties (`$feature/<flagKey>`) to register on PostHog client/server events. */
  posthogSuperProperties: Record<string, string>;
  /** Exposure records to emit `$feature_flag_called` once per session/variant. */
  exposures: ExperimentExposure[];
  hasOverrides: boolean;
};

export type WeightPreset =
  | "equal"
  | "fifty_fifty"
  | "eighty_twenty"
  | "canary_10"
  | "control_only";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Deterministic 32-bit FNV-1a hash with avalanche finalizer, mapped uniformly into `[0, BUCKET_SCALE)`.
 * Universal (browser & Node) with zero external dependencies.
 */
export function deterministicBucket(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Murmur3 fmix32 avalanche for clean uniform distribution across short strings/UUIDs.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) % BUCKET_SCALE;
}

export function sanitizePostHogUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeAudienceRule(raw: unknown): ExperimentAudienceRule {
  if (!isPlainObject(raw)) return {};
  const out: ExperimentAudienceRule = {};
  if (raw.signedInOnly === true) out.signedInOnly = true;
  if (raw.verifiedOnly === true) out.verifiedOnly = true;
  if (raw.staffOnly === true) out.staffOnly = true;
  if (Array.isArray(raw.roles)) {
    const roles = [
      ...new Set(
        raw.roles
          .filter((r): r is string => typeof r === "string")
          .map((r) => r.trim().toLowerCase())
          .filter((r) => r.length > 0 && SAFE_KEY_RE.test(r) && !FORBIDDEN_KEYS.has(r)),
      ),
    ];
    if (roles.length > 0) out.roles = roles;
  }
  if (Array.isArray(raw.memberKinds)) {
    const kinds = [
      ...new Set(
        raw.memberKinds
          .filter((k): k is string => typeof k === "string")
          .map((k) => k.trim().toLowerCase())
          .filter((k) => k.length > 0 && SAFE_KEY_RE.test(k) && !FORBIDDEN_KEYS.has(k)),
      ),
    ];
    if (kinds.length > 0) out.memberKinds = kinds;
  }
  if (Array.isArray(raw.batches)) {
    const batches = [
      ...new Set(
        raw.batches
          .map((b) => (typeof b === "number" ? b : Number.parseInt(String(b), 10)))
          .filter((b) => Number.isInteger(b) && b >= 2000 && b <= 2100),
      ),
    ].sort((a, b) => a - b);
    if (batches.length > 0) out.batches = batches;
  }
  return out;
}

export function normalizePrerequisite(
  raw: unknown,
  selfKey: string,
): ExperimentPrerequisite | null {
  if (!isPlainObject(raw)) return null;
  const experimentKey = typeof raw.experimentKey === "string" ? raw.experimentKey.trim() : "";
  if (!experimentKey || experimentKey === selfKey || !SAFE_KEY_RE.test(experimentKey) || FORBIDDEN_KEYS.has(experimentKey)) {
    return null;
  }
  if (!Array.isArray(raw.variants)) return null;
  const variants = [
    ...new Set(
      raw.variants
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim())
        .filter((v) => v.length > 0 && SAFE_KEY_RE.test(v) && !FORBIDDEN_KEYS.has(v)),
    ),
  ];
  if (variants.length === 0) return null;
  return { experimentKey, variants };
}

/**
 * Normalize per-variant traffic weights so every defined variant has a non-negative integer weight
 * and the total sums to 100. If all input weights are 0 or invalid, allocates 100 to `defaultVariant`.
 */
export function normalizeWeights(
  def: ExperimentDefinition,
  rawWeights: unknown,
): Record<string, number> {
  const source = isPlainObject(rawWeights) ? rawWeights : def.defaultWeights;
  const rawList = def.variants.map((v) => {
    const val = Object.hasOwn(source, v.key) ? source[v.key] : 0;
    return { key: v.key, weight: clampInt(val, 0, 10_000, 0) };
  });

  const sum = rawList.reduce((acc, item) => acc + item.weight, 0);
  const out: Record<string, number> = {};
  if (sum <= 0) {
    for (const v of def.variants) {
      out[v.key] = v.key === def.defaultVariant ? 100 : 0;
    }
    return out;
  }

  // Largest-remainder scaling to exact integer percentages summing to 100.
  const scaled = rawList.map((item) => {
    const exact = (item.weight * 100) / sum;
    const floor = Math.floor(exact);
    return { key: item.key, floor, frac: exact - floor };
  });
  let remainder = 100 - scaled.reduce((acc, s) => acc + s.floor, 0);
  const byFrac = [...scaled].sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < remainder; i++) {
    byFrac[i % byFrac.length].floor += 1;
  }
  for (const s of scaled) {
    out[s.key] = s.floor;
  }
  return out;
}

/** Build convenient preset weights for `/admin` quick-split buttons. */
export function buildPresetWeights(
  def: ExperimentDefinition,
  preset: WeightPreset,
  challengerKey?: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  const firstChallenger =
    (challengerKey && challengerKey !== def.defaultVariant && isVariantOfExperiment(def, challengerKey)
      ? challengerKey
      : def.variants.find((v) => v.key !== def.defaultVariant)?.key) ?? def.defaultVariant;

  if (preset === "control_only") {
    for (const v of def.variants) {
      out[v.key] = v.key === def.defaultVariant ? 100 : 0;
    }
    return out;
  }

  if (preset === "equal") {
    const n = def.variants.length;
    const base = Math.floor(100 / n);
    let rem = 100 - base * n;
    for (const v of def.variants) {
      out[v.key] = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
    }
    return out;
  }

  const challengerShare = preset === "canary_10" ? 10 : preset === "eighty_twenty" ? 20 : 50;
  for (const v of def.variants) {
    if (v.key === def.defaultVariant) out[v.key] = 100 - challengerShare;
    else if (v.key === firstChallenger) out[v.key] = challengerShare;
    else out[v.key] = 0;
  }
  return out;
}

/**
 * Set a single variant's weight and automatically rebalance the remaining unlocked variants
 * so the integer percentages across all variants ALWAYS sum to 100.
 *
 * - Locked variants (other than `targetKey`) keep their exact percentage.
 * - Unlocked variants with existing non-zero weight scale proportionally via largest-remainder.
 * - If all unlocked peers are 0%, freed weight goes back to `defaultVariant` (when unlocked and not target)
 *   or distributes evenly across unlocked peers.
 */
export function adjustVariantWeight(
  def: ExperimentDefinition,
  currentWeights: Readonly<Record<string, number>>,
  targetKey: string,
  nextRawValue: number,
  lockedKeys: readonly string[] = [],
): Record<string, number> {
  const base = normalizeWeights(def, currentWeights);
  if (!isVariantOfExperiment(def, targetKey)) return base;
  if (lockedKeys.includes(targetKey)) return base;

  const locked = new Set(
    lockedKeys.filter((k) => k !== targetKey && isVariantOfExperiment(def, k)),
  );
  const lockedSum = [...locked].reduce((acc, k) => acc + (base[k] ?? 0), 0);
  const unlockedPeers = def.variants.filter((v) => v.key !== targetKey && !locked.has(v.key));

  const out: Record<string, number> = {};
  for (const k of locked) out[k] = base[k] ?? 0;

  if (unlockedPeers.length === 0) {
    out[targetKey] = Math.max(0, 100 - lockedSum);
    return out;
  }

  const maxAllowed = Math.max(0, 100 - lockedSum);
  const nextTarget = clampInt(nextRawValue, 0, maxAllowed, base[targetKey] ?? 0);
  out[targetKey] = nextTarget;

  const remaining = maxAllowed - nextTarget;
  if (remaining === 0) {
    for (const v of unlockedPeers) out[v.key] = 0;
    return out;
  }

  const peerSum = unlockedPeers.reduce((acc, v) => acc + (base[v.key] ?? 0), 0);
  if (peerSum > 0) {
    const scaled = unlockedPeers.map((v) => {
      const exact = ((base[v.key] ?? 0) * remaining) / peerSum;
      const floor = Math.floor(exact);
      return { key: v.key, floor, frac: exact - floor };
    });
    const rem = remaining - scaled.reduce((acc, s) => acc + s.floor, 0);
    const byFrac = [...scaled].sort((a, b) => b.frac - a.frac);
    for (let i = 0; i < rem; i++) {
      byFrac[i % byFrac.length].floor += 1;
    }
    for (const s of scaled) out[s.key] = s.floor;
    return out;
  }

  // All unlocked peers are currently 0%: return freed share to defaultVariant if available, else split evenly.
  const defaultIsPeer = unlockedPeers.some((v) => v.key === def.defaultVariant);
  if (defaultIsPeer) {
    for (const v of unlockedPeers) {
      out[v.key] = v.key === def.defaultVariant ? remaining : 0;
    }
    return out;
  }

  const even = Math.floor(remaining / unlockedPeers.length);
  let rem = remaining - even * unlockedPeers.length;
  for (const v of unlockedPeers) {
    out[v.key] = even + (rem > 0 ? 1 : 0);
    if (rem > 0) rem--;
  }
  return out;
}

/** True when an experiment is archived in config or retired in code (inactive, hidden from active UI). */
export function isExperimentArchived(
  def: Pick<ExperimentDefinition, "retired">,
  config?: Pick<ExperimentConfig, "status"> | null,
): boolean {
  return Boolean(def.retired) || config?.status === "archived";
}

/** True when an experiment should be synced to PostHog (excludes archived and retired experiments). */
export function isExperimentSyncable(
  def: Pick<ExperimentDefinition, "retired">,
  config?: Pick<ExperimentConfig, "status"> | null,
): boolean {
  return !isExperimentArchived(def, config);
}

/**
 * Find persisted experiment keys in a raw storage map that are no longer defined in `catalog`.
 * Useful for surfacing 1-click stale-config cleanup in Admin after deleting old experiments from code.
 */
export function findOrphanedExperimentKeys(
  rawStored: Readonly<Record<string, unknown>> | null | undefined,
  catalog: readonly ExperimentDefinition[] = EXPERIMENT_CATALOG,
): string[] {
  if (!isPlainObject(rawStored)) return [];
  const known = new Set(catalog.map((d) => d.key));
  const out: string[] = [];
  for (const key of Object.keys(rawStored)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
    if (!known.has(key)) out.push(key);
  }
  out.sort();
  return out;
}

/** Strip keys absent from `catalog` out of a raw persisted experiments map without mutating the input. */
export function pruneOrphanedExperimentConfigs(
  rawStored: Readonly<Record<string, unknown>> | null | undefined,
  catalog: readonly ExperimentDefinition[] = EXPERIMENT_CATALOG,
): { kept: Record<string, unknown>; removedKeys: string[] } {
  const kept: Record<string, unknown> = {};
  const removedKeys: string[] = [];
  if (!isPlainObject(rawStored)) return { kept, removedKeys };
  const known = new Set(catalog.map((d) => d.key));
  for (const [key, value] of Object.entries(rawStored)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
    if (known.has(key)) {
      kept[key] = value;
    } else {
      removedKeys.push(key);
    }
  }
  removedKeys.sort();
  return { kept, removedKeys };
}

function resolveRetiredWinner(def: ExperimentDefinition): string {
  const candidate = def.retired?.winner;
  return candidate && isVariantOfExperiment(def, candidate) ? candidate : def.defaultVariant;
}

export function defaultExperimentConfig(def: ExperimentDefinition): ExperimentConfig {
  const retired = Boolean(def.retired);
  return {
    key: def.key,
    status: retired ? "archived" : "draft",
    controlSource: "arena",
    rolloutPercent: clampInt(def.defaultRolloutPercent, 0, 100, 100),
    weights: normalizeWeights(def, def.defaultWeights),
    winnerVariant: retired ? resolveRetiredWinner(def) : null,
    salt: "v1",
    audience: normalizeAudienceRule(def.defaultAudience ?? {}),
    prerequisite: def.defaultPrerequisite ? normalizePrerequisite(def.defaultPrerequisite, def.key) : null,
    posthogFlagKey: def.posthogFlagKey ?? def.key,
    posthogDashboardUrl: null,
    updatedAt: null,
  };
}

export function normalizeExperimentConfig(
  def: ExperimentDefinition,
  raw: unknown,
): ExperimentConfig {
  const base = defaultExperimentConfig(def);
  if (!isPlainObject(raw)) return base;

  // Retired experiments stay permanently archived regardless of stale persisted KV config.
  const status: ExperimentStatus = def.retired
    ? "archived"
    : typeof raw.status === "string" && isExperimentStatus(raw.status)
      ? raw.status
      : base.status;
  const controlSource =
    typeof raw.controlSource === "string" && isExperimentControlSource(raw.controlSource)
      ? raw.controlSource
      : base.controlSource;
  const rolloutPercent = clampInt(raw.rolloutPercent, 0, 100, base.rolloutPercent);
  const weights = normalizeWeights(def, raw.weights);

  const rawWinner = typeof raw.winnerVariant === "string" ? raw.winnerVariant.trim() : "";
  const winnerVariant = def.retired
    ? resolveRetiredWinner(def)
    : rawWinner && isVariantOfExperiment(def, rawWinner)
      ? rawWinner
      : null;

  const rawSalt = typeof raw.salt === "string" ? raw.salt.trim().slice(0, 32) : "";
  const salt = rawSalt && SAFE_KEY_RE.test(rawSalt) && !FORBIDDEN_KEYS.has(rawSalt.toLowerCase()) ? rawSalt : base.salt;

  const rawFlag = typeof raw.posthogFlagKey === "string" ? raw.posthogFlagKey.trim().slice(0, 64) : "";
  const posthogFlagKey =
    rawFlag && SAFE_KEY_RE.test(rawFlag) && !FORBIDDEN_KEYS.has(rawFlag.toLowerCase()) ? rawFlag : base.posthogFlagKey;

  const hasExplicitPrereq = Object.hasOwn(raw, "prerequisite");
  const prerequisite = hasExplicitPrereq
    ? normalizePrerequisite(raw.prerequisite, def.key)
    : base.prerequisite;

  const hasExplicitAudience = Object.hasOwn(raw, "audience");
  const audience = hasExplicitAudience ? normalizeAudienceRule(raw.audience) : base.audience;

  const updatedAt = typeof raw.updatedAt === "string" && !Number.isNaN(Date.parse(raw.updatedAt))
    ? raw.updatedAt
    : null;

  return {
    key: def.key,
    status,
    controlSource,
    rolloutPercent,
    weights,
    winnerVariant,
    salt,
    audience,
    prerequisite,
    posthogFlagKey,
    posthogDashboardUrl: sanitizePostHogUrl(raw.posthogDashboardUrl),
    updatedAt,
  };
}

/** Effective traffic distribution across all eligible users (accounting for rollout holdout). */
export function effectiveTrafficSplit(
  def: ExperimentDefinition,
  config: ExperimentConfig,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (def.retired || config.status === "archived" || config.status === "concluded") {
    const winner = def.retired
      ? resolveRetiredWinner(def)
      : config.winnerVariant && isVariantOfExperiment(def, config.winnerVariant)
        ? config.winnerVariant
        : def.defaultVariant;
    for (const v of def.variants) out[v.key] = v.key === winner ? 100 : 0;
    return out;
  }
  if (config.status === "paused" || config.status === "draft") {
    for (const v of def.variants) out[v.key] = v.key === def.defaultVariant ? 100 : 0;
    return out;
  }
  const rollout = clampInt(config.rolloutPercent, 0, 100, 0) / 100;
  const holdoutPct = (1 - rollout) * 100;
  for (const v of def.variants) {
    const enrolledShare = (config.weights[v.key] ?? 0) * rollout;
    out[v.key] = Math.round((enrolledShare + (v.key === def.defaultVariant ? holdoutPct : 0)) * 10) / 10;
  }
  return out;
}

export function matchesAudience(rule: ExperimentAudienceRule, subject: ExperimentSubject): boolean {
  if (rule.signedInOnly && !subject.signedIn) return false;
  if (rule.verifiedOnly && !subject.verified) return false;
  if (rule.staffOnly && !subject.isStaff) return false;
  if (rule.roles && rule.roles.length > 0) {
    const subjectRoles = new Set((subject.roles ?? []).map((r) => r.toLowerCase()));
    if (!rule.roles.some((r) => subjectRoles.has(r))) return false;
  }
  if (rule.batches && rule.batches.length > 0) {
    if (subject.batch == null || !rule.batches.includes(subject.batch)) return false;
  }
  if (rule.memberKinds && rule.memberKinds.length > 0) {
    const kind = subject.memberKind?.toLowerCase() ?? "";
    if (!kind || !rule.memberKinds.includes(kind)) return false;
  }
  return true;
}

function pickWeightedVariant(
  def: ExperimentDefinition,
  weights: Record<string, number>,
  variantBucket: number,
): string {
  const total = def.variants.reduce((acc, v) => acc + Math.max(0, weights[v.key] ?? 0), 0);
  if (total <= 0) return def.defaultVariant;
  let cumulative = 0;
  for (const v of def.variants) {
    const w = Math.max(0, weights[v.key] ?? 0);
    if (w <= 0) continue;
    cumulative += w;
    if (variantBucket * total < cumulative * BUCKET_SCALE) {
      return v.key;
    }
  }
  return def.defaultVariant;
}

export type EvaluateExperimentOptions = {
  /** Staff/QA preview overrides (`experimentKey -> variantKey`). Never tracked as analytics exposures. */
  overrides?: Readonly<Record<string, string>>;
  /** Externally evaluated PostHog flags (`flagKey -> string | boolean`) from `posthog-node` local evaluation. */
  posthogFlags?: Readonly<Record<string, string | boolean | undefined>>;
  /** Previously resolved decisions (used to check prerequisite experiments). */
  resolved?: Readonly<Record<string, ExperimentDecision>>;
};

/**
 * Translate an internal experiment variant key to PostHog's wire variant key.
 * PostHog Experiments require the baseline/control variant key to literally be `"control"`.
 * Invariant: experiments with `defaultVariant !== "control"` must not also define a separate variant keyed `"control"`.
 */
export function toPostHogVariantKey(def: ExperimentDefinition, variantKey: string): string {
  return variantKey === def.defaultVariant ? "control" : variantKey;
}

/**
 * Translate a PostHog feature-flag variant key back to an internal variant key
 * (mapping `"control"` back to `def.defaultVariant` when `"control"` is not itself a separate variant).
 */
export function fromPostHogVariantKey(def: ExperimentDefinition, phVariantKey: string): string | null {
  if (isVariantOfExperiment(def, phVariantKey)) return phVariantKey;
  if (phVariantKey === "control") return def.defaultVariant;
  return null;
}

export function evaluateExperiment(
  def: ExperimentDefinition,
  rawConfig: ExperimentConfig | undefined,
  subject: ExperimentSubject,
  opts: EvaluateExperimentOptions = {},
): ExperimentDecision {
  const config = rawConfig ? normalizeExperimentConfig(def, rawConfig) : defaultExperimentConfig(def);
  const flagKey = config.posthogFlagKey ?? def.posthogFlagKey ?? def.key;

  const baseDecision = (
    variant: string,
    source: ExperimentDecisionSource,
    reason: ExperimentDecisionReason,
    enrolled: boolean,
    isOverride = false,
    rolloutBucket: number | null = null,
    variantBucket: number | null = null,
  ): ExperimentDecision => ({
    key: def.key,
    flagKey,
    variant,
    defaultVariant: def.defaultVariant,
    status: config.status,
    controlSource: config.controlSource,
    source,
    reason,
    enrolled,
    isOverride,
    rolloutBucket,
    variantBucket,
  });

  // Tier 0: Retired or archived experiments never enroll, never emit exposures, and ignore preview overrides.
  if (def.retired) {
    return baseDecision(resolveRetiredWinner(def), "default", "retired", false);
  }
  if (config.status === "archived") {
    const archivedWinner =
      config.winnerVariant && isVariantOfExperiment(def, config.winnerVariant)
        ? config.winnerVariant
        : def.defaultVariant;
    return baseDecision(archivedWinner, "default", "archived", false);
  }

  // Tier 1: Manual QA / Staff preview override (highest precedence; excluded from exposures).
  const overrideRaw = opts.overrides && Object.hasOwn(opts.overrides, def.key) ? opts.overrides[def.key] : undefined;
  if (overrideRaw && isVariantOfExperiment(def, overrideRaw)) {
    return baseDecision(overrideRaw, "override", "override", false, true);
  }

  // Tier 2: Experiment lifecycle gates (draft / paused kill-switch / concluded winner).
  if (config.status === "paused") {
    return baseDecision(def.defaultVariant, "default", "paused", false);
  }
  if (config.status === "draft") {
    return baseDecision(def.defaultVariant, "default", "draft", false);
  }
  if (config.status === "concluded") {
    const winner = config.winnerVariant && isVariantOfExperiment(def, config.winnerVariant)
      ? config.winnerVariant
      : def.defaultVariant;
    return baseDecision(winner, "arena", "concluded", false);
  }

  // Audience & prerequisite checks apply uniformly for both Arena- and PostHog-controlled splits.
  if (!matchesAudience(config.audience, subject)) {
    return baseDecision(def.defaultVariant, "default", "audience_mismatch", false);
  }

  if (config.prerequisite) {
    const parent = opts.resolved && Object.hasOwn(opts.resolved, config.prerequisite.experimentKey)
      ? opts.resolved[config.prerequisite.experimentKey]
      : undefined;
    if (!parent || !config.prerequisite.variants.includes(parent.variant)) {
      return baseDecision(def.defaultVariant, "default", "prerequisite_not_met", false);
    }
  }

  // Tier 3a: PostHog-controlled experiment (via local evaluation flags, with graceful fallback to Arena).
  if (config.controlSource === "posthog") {
    const phVal = opts.posthogFlags && Object.hasOwn(opts.posthogFlags, flagKey)
      ? opts.posthogFlags[flagKey]
      : undefined;
    const mapped = typeof phVal === "string" ? fromPostHogVariantKey(def, phVal) : null;
    if (mapped) {
      return baseDecision(mapped, "posthog", "posthog_flag", true);
    }
    // If PostHog flag is boolean `false`, hold out to default.
    if (phVal === false) {
      return baseDecision(def.defaultVariant, "posthog", "outside_rollout", false);
    }
  }

  if (!subject.subjectId) {
    return baseDecision(def.defaultVariant, "default", "missing_subject", false);
  }

  // Tier 3b: Two-stage deterministic bucketing (rollout gate + variant split).
  const rolloutBucket = deterministicBucket(`${def.key}:rollout:${config.salt}:${subject.subjectId}`);
  const rolloutThreshold = Math.round(config.rolloutPercent * 100);
  if (rolloutThreshold <= 0 || rolloutBucket >= rolloutThreshold) {
    return baseDecision(def.defaultVariant, "default", "outside_rollout", false, false, rolloutBucket, null);
  }

  const variantBucket = deterministicBucket(`${def.key}:variant:${config.salt}:${subject.subjectId}`);
  const variant = pickWeightedVariant(def, config.weights, variantBucket);
  const reason: ExperimentDecisionReason =
    config.controlSource === "posthog" ? "posthog_fallback_arena" : "bucketed";

  return baseDecision(variant, "arena", reason, true, false, rolloutBucket, variantBucket);
}

/**
 * Evaluate all experiments in dependency order (prerequisites before dependents, cycle-safe)
 * and build ready-to-use PostHog bootstrap flags + exposure payloads.
 */
export function evaluateAllExperiments(
  catalog: readonly ExperimentDefinition[],
  configs: Readonly<Record<string, ExperimentConfig | undefined>>,
  subject: ExperimentSubject,
  opts: Omit<EvaluateExperimentOptions, "resolved"> = {},
): EvaluatedExperiments {
  const byKey = new Map(catalog.map((d) => [d.key, d]));
  const decisions: Record<string, ExperimentDecision> = {};
  const visiting = new Set<string>();

  const resolveOne = (def: ExperimentDefinition) => {
    if (Object.hasOwn(decisions, def.key)) return;
    if (visiting.has(def.key)) return; // Cycle guard
    visiting.add(def.key);

    const cfg = Object.hasOwn(configs, def.key) ? configs[def.key] : undefined;
    const prereqKey =
      cfg && Object.hasOwn(cfg, "prerequisite")
        ? normalizePrerequisite(cfg.prerequisite, def.key)?.experimentKey
        : def.defaultPrerequisite?.experimentKey;
    if (prereqKey && prereqKey !== def.key) {
      const parentDef = byKey.get(prereqKey);
      if (parentDef) resolveOne(parentDef);
    }

    decisions[def.key] = evaluateExperiment(def, cfg, subject, {
      ...opts,
      resolved: decisions,
    });
    visiting.delete(def.key);
  };

  for (const def of catalog) resolveOne(def);

  const variants: Record<string, string> = {};
  const posthogFlags: Record<string, string> = {};
  const posthogSuperProperties: Record<string, string> = {};
  const exposures: ExperimentExposure[] = [];
  let hasOverrides = false;

  for (const def of catalog) {
    const d = decisions[def.key];
    if (!d) continue;
    variants[def.key] = d.variant;
    if (d.isOverride) hasOverrides = true;
    if (d.enrolled && !d.isOverride && (d.source === "arena" || d.source === "posthog")) {
      const phVariant = toPostHogVariantKey(def, d.variant);
      posthogFlags[d.flagKey] = phVariant;
      posthogSuperProperties[`$feature/${d.flagKey}`] = phVariant;
      exposures.push({
        experimentKey: d.key,
        flagKey: d.flagKey,
        variant: phVariant,
        source: d.source,
      });
    }
  }

  return {
    decisions,
    variants,
    posthogFlags,
    posthogSuperProperties,
    exposures,
    hasOverrides,
  };
}

export type ExperimentVariantPopulation = {
  key: string;
  label: string;
  /** Enrolled members currently assigned to this variant (0 while draft/paused; equals totalMembers for winner when concluded). */
  enrolledCount: number;
  /** Eligible members seeing this variant (includes holdout on defaultVariant). */
  totalCount: number;
  /** Projected enrolled count if this experiment were running right now. */
  projectedEnrolledCount: number;
  /** Projected total eligible members seeing this variant if running right now. */
  projectedTotalCount: number;
};

export type ExperimentPopulationSummary = {
  key: string;
  status: ExperimentStatus;
  totalMembers: number;
  eligibleCount: number;
  enrolledCount: number;
  holdoutCount: number;
  ineligibleCount: number;
  projectedEligibleCount: number;
  projectedEnrolledCount: number;
  projectedHoldoutCount: number;
  isProjected: boolean;
  posthogDelegated: boolean;
  variants: ExperimentVariantPopulation[];
};

/**
 * Evaluate exact real-member population counts (enrolled, holdout, ineligible, and per-variant)
 * across a set of canonical member subjects. For `draft` and `paused` experiments, also computes
 * exact projected counts if started with current rollout, weights, and targeting.
 */
export function summarizeExperimentPopulation(
  catalog: readonly ExperimentDefinition[],
  configs: Readonly<Record<string, ExperimentConfig | undefined>>,
  subjects: readonly ExperimentSubject[],
): Record<string, ExperimentPopulationSummary> {
  const normalizedConfigs: Record<string, ExperimentConfig> = {};
  const projectedDefs: Array<{ def: ExperimentDefinition; cfg: ExperimentConfig }> = [];

  for (const def of catalog) {
    const cfg = normalizeExperimentConfig(def, configs[def.key]);
    normalizedConfigs[def.key] = cfg;
    if (cfg.status === "draft" || cfg.status === "paused") {
      projectedDefs.push({ def, cfg: { ...cfg, status: "running" } });
    }
  }

  const out: Record<string, ExperimentPopulationSummary> = {};
  const variantMaps = new Map<string, Map<string, ExperimentVariantPopulation>>();

  for (const def of catalog) {
    const cfg = normalizedConfigs[def.key];
    const isProjected = cfg.status === "draft" || cfg.status === "paused";
    const variants: ExperimentVariantPopulation[] = def.variants.map((v) => ({
      key: v.key,
      label: v.label,
      enrolledCount: 0,
      totalCount: 0,
      projectedEnrolledCount: 0,
      projectedTotalCount: 0,
    }));
    variantMaps.set(def.key, new Map(variants.map((v) => [v.key, v])));
    out[def.key] = {
      key: def.key,
      status: cfg.status,
      totalMembers: subjects.length,
      eligibleCount: 0,
      enrolledCount: 0,
      holdoutCount: 0,
      ineligibleCount: 0,
      projectedEligibleCount: 0,
      projectedEnrolledCount: 0,
      projectedHoldoutCount: 0,
      isProjected,
      posthogDelegated: cfg.controlSource === "posthog",
      variants,
    };
  }

  for (const subject of subjects) {
    const actual = evaluateAllExperiments(catalog, normalizedConfigs, subject);

    for (const def of catalog) {
      const summary = out[def.key];
      const vMap = variantMaps.get(def.key)!;
      const d = actual.decisions[def.key];
      if (!d) continue;

      if (d.status === "concluded" || d.enrolled) {
        summary.eligibleCount++;
        summary.enrolledCount++;
        const slot = vMap.get(d.variant);
        if (slot) {
          slot.enrolledCount++;
          slot.totalCount++;
          if (!summary.isProjected) {
            slot.projectedEnrolledCount++;
            slot.projectedTotalCount++;
          }
        }
        if (!summary.isProjected) {
          summary.projectedEligibleCount++;
          summary.projectedEnrolledCount++;
        }
      } else if (d.reason === "outside_rollout") {
        summary.eligibleCount++;
        summary.holdoutCount++;
        const slot = vMap.get(d.variant);
        if (slot) {
          slot.totalCount++;
          if (!summary.isProjected) slot.projectedTotalCount++;
        }
        if (!summary.isProjected) {
          summary.projectedEligibleCount++;
          summary.projectedHoldoutCount++;
        }
      } else if (d.status === "running") {
        summary.ineligibleCount++;
      }
    }

    // Project each draft/paused experiment individually against actual resolved decisions
    // so dependent drafts don't inflate numbers when their prerequisite is not yet running.
    for (const { def, cfg } of projectedDefs) {
      const summary = out[def.key];
      const vMap = variantMaps.get(def.key)!;
      const p = evaluateExperiment(def, cfg, subject, { resolved: actual.decisions });
      if (p.enrolled) {
        summary.projectedEligibleCount++;
        summary.projectedEnrolledCount++;
        const slot = vMap.get(p.variant);
        if (slot) {
          slot.projectedEnrolledCount++;
          slot.projectedTotalCount++;
        }
      } else if (p.reason === "outside_rollout") {
        summary.projectedEligibleCount++;
        summary.projectedHoldoutCount++;
        const slot = vMap.get(p.variant);
        if (slot) slot.projectedTotalCount++;
      }
    }
  }

  for (const def of catalog) {
    const summary = out[def.key];
    if (summary.isProjected) {
      summary.ineligibleCount = Math.max(0, summary.totalMembers - summary.projectedEligibleCount);
    }
  }

  return out;
}
