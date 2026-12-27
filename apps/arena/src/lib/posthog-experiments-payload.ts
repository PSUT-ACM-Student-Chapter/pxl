import {
  isVariantOfExperiment,
  normalizeWeights,
  toPostHogVariantKey,
  type ExperimentConfig,
  type ExperimentDefinition,
} from "@pxl/experiments";
import { posthogHosts } from "./posthog";

export type PostHogExperimentSyncConfig =
  | {
      configured: true;
      apiKey: string;
      projectId: string;
      uiHost: string;
    }
  | {
      configured: false;
      missing: string[];
      uiHost: string | null;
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

export type BoundedBodyReadResult =
  | { ok: true; text: string }
  | { ok: false; reason: "too_large" | "timeout" | "network" };

const NUMERIC_PROJECT_ID_RE = /^\d+$/;
const POSTHOG_API_TIMEOUT_MS = 8_000;
export const MAX_POSTHOG_RESPONSE_BYTES = 512 * 1024;
const MAX_EXPERIMENT_LIST_PAGES = 5;

function isValidExplicitPostHogHost(rawHost: string): boolean {
  try {
    const parsed = new URL(rawHost);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * Read PostHog Experiments API credentials from environment variables.
 * Never returns or logs secrets in error messages; requires a valid explicit host (HTTPS in production).
 */
export function getPostHogExperimentSyncConfig(
  env: Record<string, string | undefined> = process.env,
): PostHogExperimentSyncConfig {
  const apiKey = (env.POSTHOG_PERSONAL_API_KEY ?? "").trim();
  const projectId = (env.POSTHOG_PROJECT_ID ?? "").trim();
  const rawHost = env.POSTHOG_HOST?.trim() || env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "";
  const hasProjectKey = Boolean(env.POSTHOG_KEY?.trim() || env.NEXT_PUBLIC_POSTHOG_KEY?.trim());

  let hosts: ReturnType<typeof posthogHosts> | null = null;
  let hostInvalid = false;
  if (rawHost) {
    if (isValidExplicitPostHogHost(rawHost)) {
      hosts = posthogHosts(rawHost);
    } else {
      hostInvalid = true;
    }
  } else if (hasProjectKey) {
    hosts = posthogHosts(undefined);
  }

  const missing: string[] = [];
  if (!apiKey || apiKey.length < 16) missing.push("POSTHOG_PERSONAL_API_KEY");
  if (!NUMERIC_PROJECT_ID_RE.test(projectId)) missing.push("POSTHOG_PROJECT_ID");
  let validUiHost: string | null = hosts?.uiHost ?? null;
  if (hostInvalid || !hosts) {
    missing.push("POSTHOG_HOST");
    validUiHost = null;
  } else if (env.NODE_ENV === "production" && !hosts.uiHost.startsWith("https://")) {
    missing.push("POSTHOG_HOST (https)");
    validUiHost = null;
  }

  if (missing.length > 0 || !validUiHost) {
    return {
      configured: false,
      missing,
      uiHost: validUiHost,
    };
  }

  return {
    configured: true,
    apiKey,
    projectId,
    uiHost: validUiHost,
  };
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
  def: ExperimentDefinition,
  cfg: ExperimentConfig,
): PostHogVariantSpec[] {
  let weights: Record<string, number>;
  if (cfg.status === "concluded") {
    const winner =
      cfg.winnerVariant && isVariantOfExperiment(def, cfg.winnerVariant)
        ? cfg.winnerVariant
        : def.defaultVariant;
    weights = Object.fromEntries(def.variants.map((v) => [v.key, v.key === winner ? 100 : 0]));
  } else {
    weights = normalizeWeights(def, cfg.weights);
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

function defaultMetricsForExperiment(def: ExperimentDefinition): {
  metrics: Array<Record<string, unknown>>;
  metrics_secondary: Array<Record<string, unknown>>;
} {
  if (def.key === "arena_nav_layout" || def.key === "arena_nav_top_mru") {
    return {
      metrics: [
        {
          kind: "ExperimentMetric",
          metric_type: "mean",
          name: "Navigation Clicks",
          source: { kind: "EventsNode", event: "nav_clicked", math: "total" },
        },
      ],
      metrics_secondary: [
        {
          kind: "ExperimentMetric",
          metric_type: "mean",
          name: "Arena Pageviews",
          source: { kind: "EventsNode", event: "$pageview", math: "total" },
        },
        {
          kind: "ExperimentMetric",
          metric_type: "mean",
          name: "Dead Clicks",
          source: { kind: "EventsNode", event: "$dead_click", math: "total" },
        },
      ],
    };
  }
  return {
    metrics: [
      {
        kind: "ExperimentMetric",
        metric_type: "mean",
        name: "Pageviews",
        source: { kind: "EventsNode", event: "$pageview", math: "total" },
      },
    ],
    metrics_secondary: [],
  };
}

/**
 * Build the POST (create) or PATCH (update) request payload for PostHog's Experiments REST API.
 */
export function buildPostHogExperimentPayload(
  def: ExperimentDefinition,
  cfg: ExperimentConfig,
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

  if (cfg.status === "draft") {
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
  } else if (cfg.status === "concluded") {
    startDate = existing?.start_date ?? nowIso;
    const startMs = Date.parse(startDate);
    const candidateEnd = existing?.end_date ?? nowIso;
    const endMs = Date.parse(candidateEnd);
    endDate =
      Number.isFinite(startMs) && (!Number.isFinite(endMs) || endMs <= startMs)
        ? new Date(startMs + 1_000).toISOString()
        : candidateEnd;
    rolloutPercentage = 100;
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
    const metrics = defaultMetricsForExperiment(def);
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

/** Stream a response body up to `maxBytes`, distinguishing size-limit violations from timeouts and network errors. */
export async function readBoundedResponseText(
  res: Response,
  maxBytes: number = MAX_POSTHOG_RESPONSE_BYTES,
): Promise<BoundedBodyReadResult> {
  const contentLength = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await res.body?.cancel().catch(() => {});
    return { ok: false, reason: "too_large" };
  }
  if (!res.body) return { ok: true, text: "" };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "too_large" };
      }
      out += decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
    return { ok: true, text: out };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return { ok: false, reason: isTimeout ? "timeout" : "network" };
  } finally {
    reader.releaseLock();
  }
}

type ApiResponse<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; detail: string };

type PostHogClientOpts = {
  fetchImpl?: typeof fetch;
  maxResponseBytes?: number;
  timeoutMs?: number;
};

async function posthogApiRequest<T>(
  cfg: Extract<PostHogExperimentSyncConfig, { configured: true }>,
  method: "GET" | "POST" | "PATCH",
  pathOrSameOriginUrl: string,
  body?: unknown,
  opts: PostHogClientOpts = {},
): Promise<ApiResponse<T>> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxBytes = opts.maxResponseBytes ?? MAX_POSTHOG_RESPONSE_BYTES;
  const timeoutMs = opts.timeoutMs ?? POSTHOG_API_TIMEOUT_MS;

  let url: string;
  if (pathOrSameOriginUrl.startsWith("/")) {
    url = `${cfg.uiHost}/api/projects/${cfg.projectId}${pathOrSameOriginUrl}`;
  } else {
    // Only follow pagination URLs that remain on the exact configured PostHog origin.
    try {
      const target = new URL(pathOrSameOriginUrl);
      const allowed = new URL(cfg.uiHost);
      if (target.origin !== allowed.origin) {
        return { ok: false, status: 0, detail: "Rejected cross-origin PostHog pagination link." };
      }
      url = target.toString();
    } catch {
      return { ok: false, status: 0, detail: "Invalid PostHog pagination URL." };
    }
  }

  let res: Response;
  try {
    res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return {
      ok: false,
      status: 0,
      detail: isTimeout ? "PostHog API request timed out." : "Could not reach PostHog API.",
    };
  }

  const bodyRead = await readBoundedResponseText(res, maxBytes);
  if (!bodyRead.ok) {
    const detail =
      bodyRead.reason === "too_large"
        ? "PostHog API response exceeded safe size limit."
        : bodyRead.reason === "timeout"
          ? "PostHog API response timed out while reading body."
          : "PostHog API connection interrupted while reading response.";
    return { ok: false, status: res.status, detail };
  }
  const text = bodyRead.text;

  if (!res.ok) {
    let reason = `HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403) {
      reason = "PostHog rejected the API key (check POSTHOG_PERSONAL_API_KEY scopes: experiment:write & feature_flag:write).";
    } else if (res.status === 404) {
      reason = "PostHog project not found (check POSTHOG_PROJECT_ID and POSTHOG_HOST region).";
    } else if (text) {
      try {
        const parsed = JSON.parse(text) as { detail?: unknown };
        if (typeof parsed.detail === "string" && parsed.detail.trim()) {
          reason = `HTTP ${res.status}: ${parsed.detail.trim().slice(0, 180)}`;
        }
      } catch {
        // Keep generic status code without echoing raw HTML/response blobs.
      }
    }
    return { ok: false, status: res.status, detail: reason };
  }

  try {
    return { ok: true, status: res.status, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: res.status, detail: "Unexpected non-JSON response from PostHog API." };
  }
}

/** Paginate `/experiments/?limit=100` (capped at 5 pages) so idempotency holds even past 100 experiments. */
export async function listPostHogExperimentsWithConfig(
  syncCfg: PostHogExperimentSyncConfig,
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
    const res: ApiResponse<{ results?: ExistingPostHogExperiment[]; next?: string | null }> =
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
 * Create or update an experiment (and its linked feature flag) in PostHog using an explicit sync config.
 * Idempotent: matches by exact `feature_flag_key` across the full experiment list (no fragile `?search=`).
 */
export async function syncExperimentToPostHogWithConfig(
  syncCfg: PostHogExperimentSyncConfig,
  def: ExperimentDefinition,
  expConfig: ExperimentConfig,
  opts: PostHogClientOpts & { existingExperiments?: readonly ExistingPostHogExperiment[] } = {},
): Promise<PostHogExperimentSyncResult> {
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
    const id = typeof patchRes.data.id === "number" ? patchRes.data.id : existing.id;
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
