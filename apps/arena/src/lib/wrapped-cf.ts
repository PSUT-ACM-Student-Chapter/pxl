import "server-only";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, users, wrappedCfRoster } from "@/db";
import * as cf from "./cf";
import { tryLock, unlock } from "./kv";
import { summarizeCfYear } from "./wrapped-cf-stats";
import type { CfYearSummary } from "./wrapped-types";

// Codeforces roster & deep yearly scan engine for PXL Rewind.
// Uses cf.ts's polite 2.1 s queue and resumable batches so syncing 100+ handles
// never hits Codeforces rate limits or HTTP timeouts.

export type RosterImportResult = {
  added: number;
  skippedInvalid: string[];
  alreadyMembers: number;
};

/** Parse pasted lines ("handle", "handle, 2024", or "handle, 2024, ICPC") and upsert into wrapped_cf_roster. */
export async function importWrappedRosterHandles(
  year: number,
  rawText: string,
  addedBy: string | null,
): Promise<RosterImportResult> {
  const lines = rawText
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: { handle: string; handleLower: string; batch: number | null; label: string | null }[] = [];
  const seen = new Set<string>();
  const skippedInvalid: string[] = [];

  for (const line of lines) {
    // Support space-, comma-, or tab-separated tokens.
    const parts = line.split(/[,\t]+/).map((p) => p.trim()).filter(Boolean);
    const handle = parts[0]?.replace(/^@/, "") ?? "";
    if (!cf.HANDLE_RE.test(handle)) {
      skippedInvalid.push(handle || line.slice(0, 30));
      continue;
    }
    const handleLower = handle.toLowerCase();
    if (seen.has(handleLower)) continue;
    seen.add(handleLower);

    let batch: number | null = null;
    let label: string | null = null;
    if (parts[1]) {
      const maybeBatch = Number(parts[1]);
      if (Number.isInteger(maybeBatch) && maybeBatch >= 2015 && maybeBatch <= 2035) {
        batch = maybeBatch;
        label = parts[2] ?? null;
      } else {
        label = parts[1];
      }
    }
    parsed.push({ handle, handleLower, batch, label });
  }

  if (parsed.length === 0) {
    return { added: 0, skippedInvalid, alreadyMembers: 0 };
  }

  // Check which handles already belong to verified Arena members so isExtra stays accurate.
  const memberRows = await db
    .select({ cfHandleLower: users.cfHandleLower, batch: users.batch })
    .from(users)
    .where(and(isNotNull(users.cfHandleLower), isNull(users.testExpiresAt)));
  const memberSet = new Set(memberRows.map((m) => m.cfHandleLower!));

  let alreadyMembers = 0;
  const rows = parsed.map((p) => {
    const isMember = memberSet.has(p.handleLower);
    if (isMember) alreadyMembers++;
    return {
      year,
      handle: p.handle,
      handleLower: p.handleLower,
      isExtra: !isMember,
      batch: p.batch,
      label: p.label,
      addedBy,
    };
  });

  for (let i = 0; i < rows.length; i += 100) {
    await db
      .insert(wrappedCfRoster)
      .values(rows.slice(i, i + 100))
      .onConflictDoUpdate({
        target: [wrappedCfRoster.year, wrappedCfRoster.handleLower],
        set: {
          handle: sql`excluded.handle`,
          isExtra: sql`excluded.is_extra`,
          batch: sql`coalesce(excluded.batch, ${wrappedCfRoster.batch})`,
          label: sql`coalesce(excluded.label, ${wrappedCfRoster.label})`,
        },
      });
  }

  return { added: parsed.length, skippedInvalid, alreadyMembers };
}

/** Ensure every verified, non-test Arena member has a row in wrapped_cf_roster so batch sync covers them too. */
export async function seedArenaMembersIntoRoster(year: number): Promise<number> {
  const members = await db
    .select({
      cfHandle: users.cfHandle,
      cfHandleLower: users.cfHandleLower,
      batch: users.batch,
      kind: users.kind,
    })
    .from(users)
    .where(and(isNotNull(users.cfHandle), isNotNull(users.cfHandleLower), eq(users.banned, false), isNull(users.testExpiresAt)));

  const rows = members.map((m) => ({
    year,
    handle: m.cfHandle!,
    handleLower: m.cfHandleLower!,
    isExtra: false,
    batch: m.batch,
    label: m.kind,
  }));

  for (let i = 0; i < rows.length; i += 100) {
    await db
      .insert(wrappedCfRoster)
      .values(rows.slice(i, i + 100))
      .onConflictDoUpdate({
        target: [wrappedCfRoster.year, wrappedCfRoster.handleLower],
        set: {
          handle: sql`excluded.handle`,
          isExtra: false,
          batch: sql`coalesce(excluded.batch, ${wrappedCfRoster.batch})`,
        },
      });
  }
  return rows.length;
}

export async function removeRosterHandle(year: number, handleLower: string) {
  await db
    .delete(wrappedCfRoster)
    .where(and(eq(wrappedCfRoster.year, year), eq(wrappedCfRoster.handleLower, handleLower.toLowerCase())));
}

export type CfSyncBatchResult = {
  locked?: boolean;
  synced: number;
  failed: number;
  remaining: number;
  total: number;
  errors: string[];
};

/**
 * Sync the next `limit` unsynced (or oldest-synced when `forceRefresh` is true) handles for `year`.
 * Respects cf.ts's 2.1s queue; safe to call repeatedly from /admin until remaining === 0.
 */
export async function syncWrappedCfBatch(
  year: number,
  opts: { limit?: number; onlyExtra?: boolean } = {},
): Promise<CfSyncBatchResult> {
  const limit = Math.min(20, Math.max(1, opts.limit ?? 8));
  const lockKey = `wrapped:cf-sync:${year}`;
  if (!(await tryLock(lockKey, 120))) {
    return { locked: true, synced: 0, failed: 0, remaining: 0, total: 0, errors: ["A Codeforces sync is already running."] };
  }

  try {
    const conds = [eq(wrappedCfRoster.year, year), isNull(wrappedCfRoster.syncedAt)];
    if (opts.onlyExtra) conds.push(eq(wrappedCfRoster.isExtra, true));

    const batchRows = await db
      .select()
      .from(wrappedCfRoster)
      .where(and(...conds))
      .orderBy(asc(wrappedCfRoster.createdAt))
      .limit(limit);

    if (batchRows.length === 0) {
      const [{ total }] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(wrappedCfRoster)
        .where(eq(wrappedCfRoster.year, year));
      return { synced: 0, failed: 0, remaining: 0, total, errors: [] };
    }

    // Batch user.info in a single CF API call first.
    const infoMap = new Map<string, cf.CfUser>();
    try {
      const infos = await cf.userInfo(batchRows.map((r) => r.handle));
      for (const u of infos) infoMap.set(u.handle.toLowerCase(), u);
    } catch {
      // Some handle in the batch may be invalid/renamed; fall back to individual calls below.
    }

    let synced = 0;
    let failed = 0;
    const errors: string[] = [];

    for (const row of batchRows) {
      try {
        let info = infoMap.get(row.handleLower);
        if (!info) {
          const single = await cf.userInfo([row.handle]);
          info = single[0];
        }
        const canonical = info?.handle ?? row.handle;
        const [subs, ratings] = [await cf.userStatus(canonical), await cf.userRating(canonical).catch(() => [])];
        const summary = summarizeCfYear(canonical, year, subs, ratings, info);

        await db
          .update(wrappedCfRoster)
          .set({
            handle: canonical,
            summary,
            syncedAt: new Date(),
            syncError: null,
          })
          .where(and(eq(wrappedCfRoster.year, year), eq(wrappedCfRoster.handleLower, row.handleLower)));
        synced++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Codeforces sync failed";
        failed++;
        errors.push(`${row.handle}: ${msg}`);
        await db
          .update(wrappedCfRoster)
          .set({
            syncedAt: new Date(),
            syncError: msg.slice(0, 240),
          })
          .where(and(eq(wrappedCfRoster.year, year), eq(wrappedCfRoster.handleLower, row.handleLower)));
      }
    }

    const [{ total, remaining }] = await db
      .select({
        total: sql<number>`count(*)::int`,
        remaining: sql<number>`count(*) filter (where ${wrappedCfRoster.syncedAt} is null)::int`,
      })
      .from(wrappedCfRoster)
      .where(eq(wrappedCfRoster.year, year));

    return { synced, failed, remaining, total, errors };
  } finally {
    await unlock(lockKey);
  }
}

/** Reset syncedAt on failed (or all) roster rows so admins can retry cleanly. */
export async function resetWrappedCfSync(year: number, onlyErrors = true) {
  const conds = [eq(wrappedCfRoster.year, year)];
  if (onlyErrors) conds.push(isNotNull(wrappedCfRoster.syncError));
  await db
    .update(wrappedCfRoster)
    .set({ syncedAt: null, syncError: null })
    .where(and(...conds));
}

/**
 * Fetch & cache deep CF year summary on demand for a single handle (e.g. a brand-new
 * Arena member opening their Wrapped before an admin batch sync ran).
 */
export async function ensureHandleCfSummary(
  year: number,
  handle: string,
  opts: { isExtra?: boolean; batch?: number | null } = {},
): Promise<CfYearSummary | null> {
  const handleLower = handle.toLowerCase();
  const [existing] = await db
    .select()
    .from(wrappedCfRoster)
    .where(and(eq(wrappedCfRoster.year, year), eq(wrappedCfRoster.handleLower, handleLower)))
    .limit(1);

  if (existing?.summary) return existing.summary;

  try {
    const infos = await cf.userInfo([handle]);
    const info = infos[0];
    const canonical = info?.handle ?? handle;
    const subs = await cf.userStatus(canonical);
    const ratings = await cf.userRating(canonical).catch(() => []);
    const summary = summarizeCfYear(canonical, year, subs, ratings, info);

    await db
      .insert(wrappedCfRoster)
      .values({
        year,
        handle: canonical,
        handleLower,
        isExtra: opts.isExtra ?? false,
        batch: opts.batch ?? null,
        summary,
        syncedAt: new Date(),
        syncError: null,
      })
      .onConflictDoUpdate({
        target: [wrappedCfRoster.year, wrappedCfRoster.handleLower],
        set: {
          handle: canonical,
          summary,
          syncedAt: new Date(),
          syncError: null,
        },
      });

    return summary;
  } catch {
    return null;
  }
}
