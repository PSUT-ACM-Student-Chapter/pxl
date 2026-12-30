// Pure PostHog Experiments REST API sync engine.
// Structurally compatible with `@pxl/experiments` (`ExperimentDefinition` & `ExperimentConfig`)
// while keeping `@pxl/analytics` zero-dependency so any app or CLI script can use it.

import {
  posthogJsonApiRequest,
  type PostHogApiResponse,
  type PostHogClientOpts,
} from "./api-client";
import { getPostHogApiConfig, type PostHogApiConfig } from "./config";

export { getPostHogApiConfig as getPostHogExperimentSyncConfig, type PostHogApiConfig as PostHogExperimentSyncConfig };
export type { PostHogClientOpts };

export type SyncableExperimentMetric = {
  readonly name: string;
  readonly event: string;
  readonly math?: "total" | "dau" | "unique_session";
};

export type SyncableExperimentMetrics = {
  readonly primary: readonly SyncableExperimentMetric[];
  readonly secondary?: readonly SyncableExperimentMetric[];
};

export type SyncableExperimentDefinition = {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly defaultVariant: string;
  readonly variants: readonly { readonly key: string; readonly label: string }[];
  readonly posthogFlagKey?: string;
  readonly posthogMetrics?: SyncableExperimentMetrics;
  readonly retired?: { readonly at: string; readonly winner?: string; readonly outcome: string };
};

export type SyncableExperimentConfig = {
  readonly status: "draft" | "running" | "paused" | "concluded" | "archived";
  readonly rolloutPercent: number;
  readonly weights: Readonly<Record<string, number>>;
  readonly winnerVariant?: string | null;
  readonly posthogFlagKey?: string | null;
};

export type ExistingPostHogExperiment = {
  id: number;
  name?: string;
  feature_flag_key?: string;
  start_date?: string | null;
  end_date?: string | null;
  archived?: boolean;
  deleted?: boolean;
  parameters?: Record<string, unknown> | null;
};

export type PostHogVariantSpec = {
  key: string;
  name: string;
  rollout_percentage: number;
};

export type PostHogExperimentPayload = {
  name: string;
  description: string;
  feature_flag_key?: string;
  type: "product";
  start_date: string | null;
  end_date: string | null;
  parameters: Record<string, unknown> & {
    rollout_percentage: number;
    feature_flag_variants: PostHogVariantSpec[];
  };
  update_feature_flag_params?: boolean;
  allow_unknown_events?: boolean;
  metrics?: Array<Record<string, unknown>>;
  metrics_secondary?: Array<Record<string, unknown>>;
};

export type PostHogExperimentSyncResult =
  | {
      ok: true;
      action: "created" | "updated";
      experimentId: number;
      url: string;
    }
  | {
      ok: false;
      error: string;
    };

const MAX_EXPERIMENT_LIST_PAGES = 5;

function toPostHogVariantKey(def: SyncableExperimentDefinition, variantKey: string): string {
  return variantKey === def.defaultVariant ? "control" : variantKey;
}

function isVariantKey(def: SyncableExperimentDefinition, key: string): boolean {
  return def.variants.some((v) => v.key === key);
}

/** Normalize raw weights to integer percentages summing to exactly 100 (falling back to 100% defaultVariant). */
function normalizePercentages(
  def: SyncableExperimentDefinition,
  rawWeights: Readonly<Record<string, number>>,
): Record<string, number> {
  const entries = def.variants.map((v) => ({
    key: v.key,
    raw: Math.max(0, Number.isFinite(rawWeights[v.key]) ? Number(rawWeights[v.key]) : 0),
  }));
  const sum = entries.reduce((acc, e) => acc + e.raw, 0);
  if (sum <= 0) {
    return Object.fromEntries(def.variants.map((v) => [v.key, v.key === def.defaultVariant ? 100 : 0]));
  }

  const exact = entries.map((e) => {
    const scaled = (e.raw / sum) * 100;
    const floored = Math.floor(scaled);
    return { key: e.key, floored, rem: scaled - floored };
  });
  let remaining = 100 - exact.reduce((acc, e) => acc + e.floored, 0);
  const byRem = [...exact].sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < remaining && i < byRem.length; i++) {
    byRem[i].floored += 1;
  }
  return Object.fromEntries(exact.map((e) => [e.key, e.floored]));
}

/** Build the direct PostHog UI URL for a synced experiment. */
export function postHogExperimentUrl(uiHost: string, projectId: string, experimentId: number): string {
  return `${uiHost.replace(/\/+$/, "")}/project/${projectId}/experiments/${experimentId}`;
}

/**
 * Build PostHog-compatible variant splits:
 * - Baseline variant (`def.defaultVariant`) is ALWAYS placed first with key `"control"`.
 * - Percentages are normalized integers summing to 100.
 */
export function buildPostHogVariants(
  def: SyncableExperimentDefinition,
  cfg: SyncableExperimentConfig,
): PostHogVariantSpec[] {
  let weights: Record<string, number>;
  if (def.retired || cfg.status === "concluded" || cfg.status === "archived") {
    const retiredWinner =
      def.retired?.winner && isVariantKey(def, def.retired.winner) ? def.retired.winner : null;
    const winner = def.retired
      ? retiredWinner ?? def.defaultVariant
      : cfg.winnerVariant && isVariantKey(def, cfg.winnerVariant)
        ? cfg.winnerVariant
        : def.defaultVariant;
    weights = Object.fromEntries(def.variants.map((v) => [v.key, v.key === winner ? 100 : 0]));
  } else {
    weights = normalizePercentages(def, cfg.weights);
  }

  const ordered = [
    ...def.variants.filter((v) => v.key === def.defaultVariant),
    ...def.variants.filter((v) => v.key !== def.defaultVariant),
  ];

  return ordered.map((v) => ({
    key: toPostHogVariantKey(def, v.key),
    name: v.label,
    rollout_percentage: weights[v.key] ?? 0,
  }));
}

function toExperimentMetricNode(spec: SyncableExperimentMetric): Record<string, unknown> {
  return {
    kind: "ExperimentMetric",
    metric_type: "mean",
    name: spec.name,
    source: {
      kind: "EventsNode",
      event: spec.event,
      math: spec.math ?? "total",
    },
  };
}

function resolveMetricsForExperiment(def: SyncableExperimentDefinition): {
  metrics: Array<Record<string, unknown>>;
  metrics_secondary: Array<Record<string, unknown>>;
} {
  if (def.posthogMetrics && def.posthogMetrics.primary.length > 0) {
    return {
      metrics: def.posthogMetrics.primary.map(toExperimentMetricNode),
      metrics_secondary: (def.posthogMetrics.secondary ?? []).map(toExperimentMetricNode),
    };
  }
  return {
    metrics: [
      toExperimentMetricNode({
        name: "Pageviews",
        event: "$pageview",
        math: "total",
      }),
    ],
    metrics_secondary: [],
  };
}

/**
 * Build the POST (create) or PATCH (update) request payload for PostHog's Experiments REST API.
 */
export function buildPostHogExperimentPayload(
  def: SyncableExperimentDefinition,
  cfg: SyncableExperimentConfig,
  opts: {
    existing?: ExistingPostHogExperiment | null;
    nowIso?: string;
    includeMetrics?: boolean;
  } = {},
): PostHogExperimentPayload {
  const existing = opts.existing ?? null;
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const flagKey = (cfg.posthogFlagKey || def.posthogFlagKey || def.key).trim();
  const variants = buildPostHogVariants(def, cfg);

  let startDate: string | null = existing?.start_date ?? null;
  let endDate: string | null = existing?.end_date ?? null;
  let rolloutPercentage = Math.max(0, Math.min(100, Math.round(cfg.rolloutPercent)));

  if (def.retired || cfg.status === "concluded" || cfg.status === "archived") {
    startDate = existing?.start_date ?? nowIso;
    const startMs = Date.parse(startDate);
    const candidateEnd = existing?.end_date ?? nowIso;
    const endMs = Date.parse(candidateEnd);
    endDate =
      Number.isFinite(startMs) && (!Number.isFinite(endMs) || endMs <= startMs)
        ? new Date(startMs + 1_000).toISOString()
        : candidateEnd;
    rolloutPercentage = 100;
  } else if (cfg.status === "draft") {
    startDate = existing?.start_date ?? null;
    endDate = existing?.end_date ?? null;
    // If this experiment was previously launched in PostHog, zero out rollout so draft never serves live traffic.
    if (existing?.start_date) {
      rolloutPercentage = 0;
    }
  } else if (cfg.status === "running") {
    startDate = existing?.start_date ?? nowIso;
    endDate = null;
  } else if (cfg.status === "paused") {
    startDate = existing?.start_date ?? null;
    endDate = existing?.end_date ?? null;
    rolloutPercentage = 0;
  }

  const preservedParams =
    existing?.parameters && typeof existing.parameters === "object" && !Array.isArray(existing.parameters)
      ? existing.parameters
      : {};

  const base: PostHogExperimentPayload = {
    name: `PXL · ${def.label}`,
    description: def.description,
    type: "product",
    start_date: startDate,
    end_date: endDate,
    parameters: {
      ...preservedParams,
      rollout_percentage: rolloutPercentage,
      feature_flag_variants: variants,
    },
    ...(existing
      ? { update_feature_flag_params: true }
      : { feature_flag_key: flagKey }),
  };

  if (!existing && opts.includeMetrics !== false) {
    const metrics = resolveMetricsForExperiment(def);
    base.allow_unknown_events = true;
    base.metrics = metrics.metrics;
    if (metrics.metrics_secondary.length > 0) {
      base.metrics_secondary = metrics.metrics_secondary;
    }
  }

  return base;
}

/** Find an active (non-deleted, non-archived) PostHog experiment matching a feature flag key. */
export function findMatchingPostHogExperiment(
  experiments: readonly ExistingPostHogExperiment[],
  flagKey: string,
): ExistingPostHogExperiment | null {
  for (const exp of experiments) {
    if (exp.deleted || exp.archived) continue;
    if (exp.feature_flag_key === flagKey) return exp;
  }
  return null;
}

async function posthogApiRequest<T>(
  cfg: Extract<PostHogApiConfig, { configured: true }>,
  method: "GET" | "POST" | "PATCH",
  pathOrNextUrl: string,
  body?: unknown,
  opts: PostHogClientOpts = {},
): Promise<PostHogApiResponse<T>> {
  const baseHost = cfg.uiHost.replace(/\/+$/, "");
  const allowedPrefix = `/api/projects/${cfg.projectId}/experiments/`;
  let url: string;

  if (pathOrNextUrl.startsWith("/experiments/")) {
    url = `${baseHost}/api/projects/${cfg.projectId}${pathOrNextUrl}`;
  } else {
    // Only follow pagination URLs that remain on the exact configured origin AND project experiments path.
    try {
      const target = new URL(pathOrNextUrl, baseHost);
      const allowed = new URL(baseHost);
      if (target.origin !== allowed.origin) {
        return { ok: false, status: 0, detail: "Rejected cross-origin PostHog pagination link." };
      }
      if (!target.pathname.startsWith(allowedPrefix)) {
        return { ok: false, status: 0, detail: "Rejected PostHog pagination link outside project experiments endpoint." };
      }
      url = target.toString();
    } catch {
      return { ok: false, status: 0, detail: "Invalid PostHog pagination URL." };
    }
  }

  return posthogJsonApiRequest<T>(cfg, method, url, {
    body,
    scopeHint: "experiment:write & feature_flag:write",
    clientOpts: opts,
  });
}

/** Paginate `/experiments/?limit=100` (capped at 5 pages) so idempotency holds even past 100 experiments. */
export async function listPostHogExperimentsWithConfig(
  syncCfg: PostHogApiConfig,
  opts: PostHogClientOpts = {},
): Promise<{ ok: true; experiments: ExistingPostHogExperiment[] } | { ok: false; error: string }> {
  if (!syncCfg.configured) {
    return {
      ok: false,
      error: `Missing PostHog sync env var(s): ${syncCfg.missing.join(", ")}.`,
    };
  }

  const experiments: ExistingPostHogExperiment[] = [];
  let nextPath: string | null = "/experiments/?limit=100";

  for (let page = 0; page < MAX_EXPERIMENT_LIST_PAGES && nextPath; page++) {
    const res: PostHogApiResponse<{ results?: ExistingPostHogExperiment[]; next?: string | null }> =
      await posthogApiRequest(syncCfg, "GET", nextPath, undefined, opts);
    if (!res.ok) {
      return { ok: false, error: res.detail };
    }
    if (Array.isArray(res.data.results)) {
      experiments.push(...res.data.results);
    }
    nextPath = typeof res.data.next === "string" && res.data.next.trim() ? res.data.next.trim() : null;
  }

  return { ok: true, experiments };
}

/**
 * Create or update an experiment (and its linked feature flag) in PostHog using an explicit API config.
 * Idempotent: matches by exact `feature_flag_key` across the full experiment list (no fragile `?search=`).
 */
export async function syncExperimentToPostHogWithConfig(
  syncCfg: PostHogApiConfig,
  def: SyncableExperimentDefinition,
  expConfig: SyncableExperimentConfig,
  opts: PostHogClientOpts & { existingExperiments?: readonly ExistingPostHogExperiment[] } = {},
): Promise<PostHogExperimentSyncResult> {
  if (def.retired || expConfig.status === "archived") {
    return {
      ok: false,
      error: "Archived or retired experiments are not synced to PostHog.",
    };
  }
  if (!syncCfg.configured) {
    return {
      ok: false,
      error: `Missing PostHog sync env var(s): ${syncCfg.missing.join(", ")}.`,
    };
  }

  const flagKey = (expConfig.posthogFlagKey || def.posthogFlagKey || def.key).trim();
  let existing: ExistingPostHogExperiment | null;

  if (opts.existingExperiments) {
    existing = findMatchingPostHogExperiment(opts.existingExperiments, flagKey);
  } else {
    const listed = await listPostHogExperimentsWithConfig(syncCfg, opts);
    if (!listed.ok) {
      return { ok: false, error: listed.error };
    }
    existing = findMatchingPostHogExperiment(listed.experiments, flagKey);
  }

  if (existing) {
    if (typeof existing.id !== "number" || !Number.isInteger(existing.id) || existing.id <= 0) {
      return { ok: false, error: "PostHog returned an invalid existing experiment ID." };
    }
    const patchPayload = buildPostHogExperimentPayload(def, expConfig, {
      existing,
      includeMetrics: false,
    });
    const patchRes = await posthogApiRequest<{ id?: number }>(
      syncCfg,
      "PATCH",
      `/experiments/${existing.id}/`,
      patchPayload,
      opts,
    );
    if (!patchRes.ok) {
      return { ok: false, error: patchRes.detail };
    }
    const id =
      typeof patchRes.data.id === "number" && Number.isInteger(patchRes.data.id) && patchRes.data.id > 0
        ? patchRes.data.id
        : existing.id;
    return {
      ok: true,
      action: "updated",
      experimentId: id,
      url: postHogExperimentUrl(syncCfg.uiHost, syncCfg.projectId, id),
    };
  }

  const createPayload = buildPostHogExperimentPayload(def, expConfig, {
    existing: null,
    includeMetrics: true,
  });
  let createRes = await posthogApiRequest<{ id?: number }>(
    syncCfg,
    "POST",
    "/experiments/",
    createPayload,
    opts,
  );

  // If PostHog rejects the default ExperimentMetric schema with 400, retry once with a minimal payload.
  if (!createRes.ok && createRes.status === 400) {
    const fallbackPayload = buildPostHogExperimentPayload(def, expConfig, {
      existing: null,
      includeMetrics: false,
    });
    createRes = await posthogApiRequest<{ id?: number }>(
      syncCfg,
      "POST",
      "/experiments/",
      fallbackPayload,
      opts,
    );
  }

  if (!createRes.ok) {
    return { ok: false, error: createRes.detail };
  }

  const id = createRes.data.id;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "PostHog created the experiment without returning a valid ID." };
  }

  return {
    ok: true,
    action: "created",
    experimentId: id,
    url: postHogExperimentUrl(syncCfg.uiHost, syncCfg.projectId, id),
  };
}
