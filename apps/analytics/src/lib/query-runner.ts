import "server-only";
import { createHash } from "node:crypto";
import { lt } from "drizzle-orm";
import { getPostHogApiConfig } from "@pxl/analytics/config";
import { runHogQLQuery } from "@pxl/analytics/hogql";
import { db, isDatabaseConfigured, queryAuditLog } from "@/db";
import { getAnalyticsQueryCache, getUpstreamQuerySemaphore } from "./query-cache";
import { executeReadOnlyPostgresQuery } from "./readonly-db";
import { validateHogQLQueryText, type AnalyticsQueryEngine } from "./sql-guard";

const MAX_CACHEABLE_ROWS = 2_000;
const MAX_CACHEABLE_BYTES = 256 * 1024;
const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const AUDIT_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;

const globalForAudit = globalThis as unknown as {
  analyticsLastAuditPruneAt?: number;
};

export type AnalyticsQueryActor = {
  userId: string;
  handle: string | null;
};

export type AnalyticsQueryRequest = {
  engine: AnalyticsQueryEngine;
  query: string;
  /** Named values for HogQL (`{param}`), or positional params for Postgres (`$1`, `$2`, ...). */
  hogqlValues?: Record<string, string | number | boolean | null>;
  pgParams?: readonly (string | number | boolean | null)[];
  source: "builder" | "lab" | "digest";
  actor: AnalyticsQueryActor;
  bypassCache?: boolean;
  maxRows?: number;
};

export type AnalyticsQueryResponse =
  | {
      ok: true;
      columns: string[];
      rows: unknown[][];
      truncated: boolean;
      durationMs: number;
      cached: boolean;
      cachedAt: number;
    }
  | {
      ok: false;
      error: string;
      status: "error" | "timeout";
      durationMs: number;
      cached: false;
    };

function fingerprintQuery(req: AnalyticsQueryRequest): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        engine: req.engine,
        query: req.query.trim(),
        hogqlValues: req.hogqlValues ?? null,
        pgParams: req.pgParams ?? null,
        maxRows: req.maxRows ?? 1000,
      }),
    )
    .digest("hex")
    .slice(0, 32);
}

function isResultWithinCacheBudget(columns: string[], rows: unknown[][]): boolean {
  if (rows.length > MAX_CACHEABLE_ROWS) return false;
  try {
    return Buffer.byteLength(JSON.stringify({ columns, rows }), "utf8") <= MAX_CACHEABLE_BYTES;
  } catch {
    return false;
  }
}

async function writeAuditRow(
  req: AnalyticsQueryRequest,
  fingerprint: string,
  outcome: {
    status: "ok" | "error" | "timeout";
    rowCount: number;
    durationMs: number;
    cached: boolean;
    errorDetail?: string;
  },
): Promise<void> {
  if (!isDatabaseConfigured()) return;
  try {
    await db.insert(queryAuditLog).values({
      actorUserId: req.actor.userId,
      actorHandle: req.actor.handle,
      engine: req.engine,
      source: req.source,
      queryFingerprint: fingerprint,
      queryPreview: req.query.trim().replace(/\s+/g, " ").slice(0, 240),
      rowCount: outcome.rowCount,
      durationMs: outcome.durationMs,
      cached: outcome.cached,
      status: outcome.status,
      errorDetail: outcome.errorDetail?.slice(0, 240) ?? null,
    });

    const now = Date.now();
    if (now - (globalForAudit.analyticsLastAuditPruneAt ?? 0) > AUDIT_PRUNE_INTERVAL_MS) {
      globalForAudit.analyticsLastAuditPruneAt = now;
      void db
        .delete(queryAuditLog)
        .where(lt(queryAuditLog.createdAt, new Date(now - AUDIT_RETENTION_MS)))
        .catch(() => {});
    }
  } catch {
    // Audit logging failure must not crash query responses.
  }
}

/**
 * Unified, 5-minute cached, audit-logged query runner for HogQL and allowlisted read-only Postgres views.
 */
export async function runAnalyticsQuery(req: AnalyticsQueryRequest): Promise<AnalyticsQueryResponse> {
  const fingerprint = fingerprintQuery(req);
  const cache = getAnalyticsQueryCache();
  const semaphore = getUpstreamQuerySemaphore();

  const { value, cached, cachedAt } = await cache.getOrCompute<
    | { ok: true; columns: string[]; rows: unknown[][]; truncated: boolean; durationMs: number }
    | { ok: false; error: string; status: "error" | "timeout"; durationMs: number }
  >(
    fingerprint,
    () =>
      semaphore.run(async () => {
        if (req.engine === "hogql") {
          const valid = validateHogQLQueryText(req.query);
          if (!valid.ok) {
            return { ok: false, status: "error", durationMs: 0, error: valid.error };
          }
          const res = await runHogQLQuery(getPostHogApiConfig(), valid.normalizedQuery, {
            values: req.hogqlValues,
            maxRows: req.maxRows,
            refresh: req.bypassCache ? "force_blocking" : "blocking",
          });
          if (!res.ok) {
            const isTimeout = /timed out/i.test(res.error);
            return {
              ok: false,
              status: isTimeout ? "timeout" : "error",
              durationMs: res.durationMs,
              error: res.error,
            };
          }
          return {
            ok: true,
            columns: res.columns,
            rows: res.rows,
            truncated: res.truncated,
            durationMs: res.durationMs,
          };
        }

        const pgRes = await executeReadOnlyPostgresQuery(req.engine, req.query, req.pgParams ?? [], {
          maxRows: req.maxRows,
        });
        if (!pgRes.ok) {
          return {
            ok: false,
            status: pgRes.isTimeout ? "timeout" : "error",
            durationMs: pgRes.durationMs,
            error: pgRes.error,
          };
        }
        return {
          ok: true,
          columns: pgRes.columns,
          rows: pgRes.rows,
          truncated: pgRes.truncated,
          durationMs: pgRes.durationMs,
        };
      }),
    {
      bypassCache: req.bypassCache,
      shouldCache: (res) => res.ok && isResultWithinCacheBudget(res.columns, res.rows),
    },
  );

  // Always audit Query Lab & Digest executions (and uncached Builder executions) to avoid flooding audit table.
  if (req.source === "lab" || req.source === "digest" || !cached) {
    await writeAuditRow(req, fingerprint, {
      status: value.ok ? "ok" : value.status,
      rowCount: value.ok ? value.rows.length : 0,
      durationMs: value.durationMs,
      cached,
      errorDetail: value.ok ? undefined : value.error,
    });
  }

  if (!value.ok) {
    return {
      ok: false,
      error: value.error,
      status: value.status,
      durationMs: value.durationMs,
      cached: false,
    };
  }

  return {
    ok: true,
    columns: value.columns,
    rows: value.rows,
    truncated: value.truncated,
    durationMs: value.durationMs,
    cached,
    cachedAt,
  };
}
