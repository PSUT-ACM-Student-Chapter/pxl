import "server-only";
import postgres from "postgres";
import { validateReadOnlyAnalyticsSql, type PostgresSourceEngine } from "./sql-guard";

const READONLY_POOL_MAX = 3;
const READONLY_STATEMENT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_ROWS = 1_000;

const ENV_KEY_BY_ENGINE: Record<PostgresSourceEngine, string> = {
  postgres_arena: "ARENA_READONLY_DATABASE_URL",
  postgres_reviews: "REVIEWS_READONLY_DATABASE_URL",
  postgres_ide: "IDE_READONLY_DATABASE_URL",
};

const globalForRo = globalThis as unknown as {
  roPools?: Partial<Record<PostgresSourceEngine, ReturnType<typeof postgres>>>;
};

export function isReadOnlySourceConfigured(engine: PostgresSourceEngine): boolean {
  const envKey = ENV_KEY_BY_ENGINE[engine];
  return Boolean(process.env[envKey]?.trim());
}

export function getReadOnlySourceStatus(): Record<PostgresSourceEngine, { configured: boolean; envVar: string }> {
  return {
    postgres_arena: {
      configured: isReadOnlySourceConfigured("postgres_arena"),
      envVar: ENV_KEY_BY_ENGINE.postgres_arena,
    },
    postgres_reviews: {
      configured: isReadOnlySourceConfigured("postgres_reviews"),
      envVar: ENV_KEY_BY_ENGINE.postgres_reviews,
    },
    postgres_ide: {
      configured: isReadOnlySourceConfigured("postgres_ide"),
      envVar: ENV_KEY_BY_ENGINE.postgres_ide,
    },
  };
}

function getReadOnlyPool(engine: PostgresSourceEngine): ReturnType<typeof postgres> | null {
  const envKey = ENV_KEY_BY_ENGINE[engine];
  const url = process.env[envKey]?.trim();
  if (!url) return null;
  if (!globalForRo.roPools) globalForRo.roPools = {};
  if (!globalForRo.roPools[engine]) {
    globalForRo.roPools[engine] = postgres(url, {
      max: READONLY_POOL_MAX,
      idle_timeout: 20,
      connect_timeout: 5,
      prepare: false,
    });
  }
  return globalForRo.roPools[engine] ?? null;
}

export type ReadOnlySqlResult =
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
      isTimeout: boolean;
      durationMs: number;
    };

/**
 * Execute an allowlisted read-only Postgres query inside an explicit `READ ONLY` transaction
 * with `SET LOCAL statement_timeout = '5000'`, capped at `maxRows` (default 1,000).
 */
export async function executeReadOnlyPostgresQuery(
  engine: PostgresSourceEngine,
  rawSql: string,
  params: readonly (string | number | boolean | null)[] = [],
  opts: { maxRows?: number } = {},
): Promise<ReadOnlySqlResult> {
  const startedAt = Date.now();
  const pool = getReadOnlyPool(engine);
  if (!pool) {
    return {
      ok: false,
      isTimeout: false,
      durationMs: 0,
      error: `Read-only source not configured (${ENV_KEY_BY_ENGINE[engine]}).`,
    };
  }

  const validation = validateReadOnlyAnalyticsSql(engine, rawSql);
  if (!validation.ok) {
    return {
      ok: false,
      isTimeout: false,
      durationMs: Date.now() - startedAt,
      error: validation.error,
    };
  }

  const rawMax = opts.maxRows;
  const maxRows =
    rawMax !== undefined && Number.isFinite(rawMax) && rawMax > 0
      ? Math.min(2_000, Math.floor(rawMax))
      : DEFAULT_MAX_ROWS;

  // Wrap query across newlines so trailing `--` comments cannot break the outer LIMIT wrapper.
  const wrappedSql = `SELECT * FROM (\n${validation.normalizedSql}\n) AS _pxl_ro LIMIT ${maxRows + 1}`;

  try {
    const resultRows = await pool.begin("read only", async (tx) => {
      await tx.unsafe(`SET LOCAL statement_timeout = '${READONLY_STATEMENT_TIMEOUT_MS}'`);
      return await tx.unsafe(wrappedSql, [...params] as (string | number | boolean | null)[]).values();
    });

    const columns =
      resultRows.columns && resultRows.columns.length > 0
        ? resultRows.columns.map((c) => c.name)
        : resultRows.length > 0
          ? resultRows[0].map((_, idx) => `col_${idx + 1}`)
          : [];

    const truncated = resultRows.length > maxRows;
    const slice = truncated ? resultRows.slice(0, maxRows) : resultRows;
    const rows: unknown[][] = slice.map((rowValues) =>
      rowValues.map((val) => {
        if (val instanceof Date) return val.toISOString();
        if (typeof val === "bigint") return Number(val);
        return val;
      }),
    );

    return {
      ok: true,
      columns,
      rows,
      truncated,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Database query failed.";
    const code = (err as { code?: string } | null)?.code;
    const isTimeout = code === "57014" || /statement timeout/i.test(msg);
    const isDuplicateCol = code === "42701";
    return {
      ok: false,
      isTimeout,
      durationMs: Date.now() - startedAt,
      error: isTimeout
        ? `Query timed out after ${READONLY_STATEMENT_TIMEOUT_MS / 1000}s (narrow your date filter or add LIMIT).`
        : isDuplicateCol
          ? "Duplicate column names in SELECT (common with JOINs). Alias each duplicate column, e.g. `s.day AS solve_day`."
          : msg.slice(0, 220),
    };
  }
}
