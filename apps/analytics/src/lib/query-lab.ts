import "server-only";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { db, isDatabaseConfigured, queryAuditLog, savedQueries } from "@/db";
import type { AnalyticsSessionUser } from "./auth";
import { validateHogQLQueryText, validateReadOnlyAnalyticsSql, type AnalyticsQueryEngine } from "./sql-guard";

const MAX_SAVED_QUERIES_PER_USER = 50;

export type SavedQueryItem = {
  id: string;
  title: string;
  description: string | null;
  engine: AnalyticsQueryEngine;
  queryText: string;
  ownerUserId: string;
  ownerHandle: string | null;
  visibility: "private" | "shared";
  updatedAt: string;
  canDelete: boolean;
};

export type QueryAuditItem = {
  id: string;
  actorHandle: string | null;
  engine: AnalyticsQueryEngine;
  source: "builder" | "lab" | "digest";
  queryPreview: string;
  rowCount: number;
  durationMs: number;
  cached: boolean;
  status: "ok" | "error" | "timeout";
  errorDetail: string | null;
  createdAt: string;
};

export async function listSavedQueries(user: AnalyticsSessionUser): Promise<SavedQueryItem[]> {
  if (!isDatabaseConfigured()) return [];

  const rows = await db
    .select()
    .from(savedQueries)
    .where(
      user.access.isSuper
        ? undefined
        : or(eq(savedQueries.ownerUserId, user.userId), eq(savedQueries.visibility, "shared")),
    )
    .orderBy(desc(savedQueries.updatedAt))
    .limit(60);

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    engine: r.engine,
    queryText: r.queryText,
    ownerUserId: r.ownerUserId,
    ownerHandle: r.ownerHandle,
    visibility: r.visibility,
    updatedAt: r.updatedAt.toISOString(),
    canDelete: user.access.isSuper || r.ownerUserId === user.userId,
  }));
}

export async function createSavedQuery(
  user: AnalyticsSessionUser,
  input: {
    title: string;
    description?: string;
    engine: AnalyticsQueryEngine;
    queryText: string;
    visibility?: "private" | "shared";
  },
): Promise<{ id: string } | { error: string; status: number }> {
  if (!isDatabaseConfigured()) {
    return { error: "Analytics database is not configured.", status: 503 };
  }
  const title = input.title.trim().slice(0, 80);
  if (!title) return { error: "Query title is required.", status: 400 };

  const validation =
    input.engine === "hogql"
      ? validateHogQLQueryText(input.queryText)
      : validateReadOnlyAnalyticsSql(input.engine, input.queryText);
  if (!validation.ok) {
    return { error: validation.error, status: 400 };
  }

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(savedQueries)
    .where(eq(savedQueries.ownerUserId, user.userId));
  if ((count ?? 0) >= MAX_SAVED_QUERIES_PER_USER) {
    return {
      error: `You have reached the limit of ${MAX_SAVED_QUERIES_PER_USER} saved queries. Delete an older query first.`,
      status: 400,
    };
  }

  const normalized =
    input.engine === "hogql"
      ? (validation as { ok: true; normalizedQuery: string }).normalizedQuery
      : (validation as { ok: true; normalizedSql: string }).normalizedSql;

  const [created] = await db
    .insert(savedQueries)
    .values({
      title,
      description: input.description?.trim().slice(0, 200) || null,
      engine: input.engine,
      queryText: normalized,
      ownerUserId: user.userId,
      ownerHandle: user.handle,
      visibility: input.visibility === "shared" ? "shared" : "private",
    })
    .returning({ id: savedQueries.id });

  return created;
}

export async function deleteSavedQuery(id: string, user: AnalyticsSessionUser): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  const condition = user.access.isSuper
    ? eq(savedQueries.id, id)
    : and(eq(savedQueries.id, id), eq(savedQueries.ownerUserId, user.userId));
  const deleted = await db.delete(savedQueries).where(condition).returning({ id: savedQueries.id });
  return deleted.length > 0;
}

/**
 * Return recent query audit log rows (scoped to the caller's own queries unless super-admin,
 * so private dashboards/queries from other staff are never exposed).
 */
export async function listRecentQueryAuditLog(
  user: AnalyticsSessionUser,
  limit = 40,
): Promise<QueryAuditItem[]> {
  if (!isDatabaseConfigured()) return [];
  const cap = Math.min(100, Math.max(5, Math.floor(limit)));
  const rows = await db
    .select()
    .from(queryAuditLog)
    .where(user.access.isSuper ? undefined : eq(queryAuditLog.actorUserId, user.userId))
    .orderBy(desc(queryAuditLog.createdAt))
    .limit(cap);

  return rows.map((r) => ({
    id: r.id,
    actorHandle: r.actorHandle,
    engine: r.engine,
    source: r.source,
    queryPreview: r.queryPreview,
    rowCount: r.rowCount,
    durationMs: r.durationMs,
    cached: r.cached,
    status: r.status,
    errorDetail: r.errorDetail,
    createdAt: r.createdAt.toISOString(),
  }));
}
