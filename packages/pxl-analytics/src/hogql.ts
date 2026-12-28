// Bounded, timeout-protected PostHog HogQL Query API client (`POST /api/projects/{id}/query/`).
// Used by apps/analytics for Visual Builder queries, Starter Dashboards, and the Staff HogQL Lab.

import { posthogJsonApiRequest } from "./api-client";
import type { PostHogApiConfig } from "./config";

const DEFAULT_MAX_ROWS = 1_000;

export type HogQLQueryOptions = {
  /** Named HogQL parameter bindings (`{param}` placeholders in query). */
  values?: Record<string, string | number | boolean | null>;
  /** Hard row cap enforced client-side on returned rows (default 1,000). */
  maxRows?: number;
  /** Request timeout in milliseconds (default 8,000ms). */
  timeoutMs?: number;
  /** Maximum response payload in bytes (default 512 KiB). */
  maxResponseBytes?: number;
  /** Optional refresh mode forwarded to PostHog (`blocking` vs cached). */
  refresh?: "blocking" | "force_blocking" | "force_cache";
  /** Optional custom fetch implementation for unit tests. */
  fetchImpl?: typeof fetch;
};

export type HogQLQueryResult =
  | {
      ok: true;
      columns: string[];
      rows: unknown[][];
      truncated: boolean;
      durationMs: number;
    }
  | {
      ok: false;
      error: string;
      status: number;
      durationMs: number;
    };

/**
 * Execute a read-only HogQL query against PostHog's Query API with strict size, row, and time bounds.
 */
export async function runHogQLQuery(
  apiCfg: PostHogApiConfig,
  query: string,
  opts: HogQLQueryOptions = {},
): Promise<HogQLQueryResult> {
  const startedAt = Date.now();
  if (!apiCfg.configured) {
    return {
      ok: false,
      status: 0,
      durationMs: 0,
      error: `Missing PostHog API env var(s): ${apiCfg.missing.join(", ")}.`,
    };
  }

  const trimmed = query.trim();
  if (!trimmed) {
    return {
      ok: false,
      status: 400,
      durationMs: 0,
      error: "HogQL query cannot be empty.",
    };
  }

  const rawMaxRows = opts.maxRows;
  const maxRows =
    rawMaxRows !== undefined && Number.isFinite(rawMaxRows) && rawMaxRows > 0
      ? Math.min(10_000, Math.floor(rawMaxRows))
      : DEFAULT_MAX_ROWS;
  const url = `${apiCfg.uiHost.replace(/\/+$/, "")}/api/projects/${apiCfg.projectId}/query/`;

  const payload: Record<string, unknown> = {
    query: {
      kind: "HogQLQuery",
      query: trimmed,
      ...(opts.values && Object.keys(opts.values).length > 0 ? { values: opts.values } : {}),
    },
    ...(opts.refresh ? { refresh: opts.refresh } : {}),
  };

  const res = await posthogJsonApiRequest<{ columns?: unknown; results?: unknown }>(apiCfg, "POST", url, {
    body: payload,
    scopeHint: "query:read",
    clientOpts: {
      fetchImpl: opts.fetchImpl,
      maxResponseBytes: opts.maxResponseBytes,
      timeoutMs: opts.timeoutMs,
    },
  });

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      durationMs: Date.now() - startedAt,
      error: res.detail,
    };
  }

  const columns = Array.isArray(res.data.columns) ? res.data.columns.map((c) => String(c)) : [];
  const rawRows = Array.isArray(res.data.results)
    ? res.data.results.filter((r): r is unknown[] => Array.isArray(r))
    : [];
  const truncated = rawRows.length > maxRows;
  const rows = truncated ? rawRows.slice(0, maxRows) : rawRows;

  return {
    ok: true,
    columns,
    rows,
    truncated,
    durationMs: Date.now() - startedAt,
  };
}
