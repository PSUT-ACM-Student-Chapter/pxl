import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db, users, wrappedCfRoster } from "@/db";
import * as cf from "./cf";
import { pairBatchUserInfo } from "./cf-handles-rules";
import { setKv, tryLock, unlock } from "./kv";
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
        setWhere: sql`${wrappedCfRoster.isExtra} = true or ${wrappedCfRoster.handle} is distinct from excluded.handle or (excluded.batch is not null and ${wrappedCfRoster.batch} is distinct from excluded.batch)`,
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
 * Sync the next `limit` unsynced handles for `year`. When `resetAll` is true, resets
 * `syncedAt` inside the lock so concurrent syncs can't be corrupted.
 * Respects cf.ts's 2.1s queue; safe to call repeatedly from /admin until remaining === 0.
 */
export async function syncWrappedCfBatch(
  year: number,
  opts: { limit?: number; onlyExtra?: boolean; resetAll?: boolean } = {},
): Promise<CfSyncBatchResult> {
  const limit = Math.min(20, Math.max(1, opts.limit ?? 8));
  const lockKey = `wrapped:cf-sync:${year}`;
  if (!(await tryLock(lockKey, 120_000))) {
    return { locked: true, synced: 0, failed: 0, remaining: 0, total: 0, errors: ["A Codeforces sync is already running."] };
  }

  try {
    if (opts.resetAll) {
      await resetWrappedCfSync(year, false);
    }

    const conds = [eq(wrappedCfRoster.year, year), isNull(wrappedCfRoster.syncedAt)];
    if (opts.onlyExtra) conds.push(eq(wrappedCfRoster.isExtra, true));

    const batchRows = await db
      .select()
      .from(wrappedCfRoster)
      .where(and(...conds))
      .orderBy(asc(wrappedCfRoster.isExtra), asc(wrappedCfRoster.createdAt))
      .limit(limit);

    if (batchRows.length === 0) {
      const [{ total }] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(wrappedCfRoster)
        .where(eq(wrappedCfRoster.year, year));
      return { synced: 0, failed: 0, remaining: 0, total, errors: [] };
    }

    // Batch user.info in a single CF API call first (paired positionally so renamed handles still hit the batch map).
    const infoMap = new Map<string, cf.CfUser>();
    try {
      const infos = await cf.userInfo(batchRows.map((r) => r.handle));
      const paired = pairBatchUserInfo(
        batchRows.map((r) => ({ cfHandle: r.handle, handleLower: r.handleLower })),
        infos,
      );
      for (const { member, info } of paired) infoMap.set(member.handleLower, info);
    } catch {
      // Some handle in the batch may be invalid/renamed; fall back to individual calls below.
    }

    let synced = 0;
    let failed = 0;
    const errors: string[] = [];
    const deadlineMs = Date.now() + 22_000;
    const isTransientCfError = (msg: string) =>
      /timeout|timed out|limit|429|50[0-4]|fetch failed|ECONNRESET|ETIMEDOUT|network/i.test(msg);

    const pendingUpdates: {
      handleLower: string;
      handle?: string;
      summary?: CfYearSummary;
      syncError: string | null;
    }[] = [];

    for (let idx = 0; idx < batchRows.length; idx++) {
      if (idx > 0 && Date.now() >= deadlineMs) break;
      const row = batchRows[idx];
      let done = false;

      for (let attempt = 0; attempt < 2 && !done; attempt++) {
        try {
          let info = infoMap.get(row.handleLower);
          if (!info) {
            const single = await cf.userInfo([row.handle]);
            info = single[0];
          }
          const canonical = info?.handle ?? row.handle;
          const subs = await cf.userStatus(canonical);
          // Skip redundant user.rating call when Codeforces reports the account has never been rated.
          const isUnrated = info != null && info.rating == null && info.maxRating == null;
          const ratings = isUnrated ? [] : await cf.userRating(canonical).catch(() => []);
          const summary = summarizeCfYear(canonical, year, subs, ratings, info);

          pendingUpdates.push({ handleLower: row.handleLower, handle: canonical, summary, syncError: null });
          synced++;
          done = true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Codeforces sync failed";
          if (attempt === 0 && isTransientCfError(msg)) {
            if (Date.now() + 2500 < deadlineMs) {
              await new Promise((resolve) => setTimeout(resolve, 1500));
              continue;
            }
            if (idx > 0) {
              // Defer this handle to the next batch with a fresh time budget instead of marking failed.
              done = true;
              idx = batchRows.length;
              break;
            }
          }
          failed++;
          errors.push(`${row.handle}: ${msg}`);
          pendingUpdates.push({ handleLower: row.handleLower, syncError: msg.slice(0, 240) });
          done = true;
        }
      }
    }

    if (pendingUpdates.length > 0) {
      const now = new Date();
      await db.transaction(async (tx) => {
        for (const u of pendingUpdates) {
          await tx
            .update(wrappedCfRoster)
            .set(
              u.summary
                ? { handle: u.handle, summary: u.summary, syncedAt: now, syncError: null }
                : { syncedAt: now, syncError: u.syncError },
            )
            .where(and(eq(wrappedCfRoster.year, year), eq(wrappedCfRoster.handleLower, u.handleLower)));
        }
      });
    }

    if (synced > 0) {
      await setKv(`wrapped:club-dirty:${year}`, String(Date.now()));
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

/** Re-queue transient CF errors older than 6 hours (ignoring permanent "not found" handles) so cron self-heals outages. */
export async function resetStaleTransientCfErrors(year: number) {
  const cutoff = new Date(Date.now() - 6 * 3600_000);
  await db
    .update(wrappedCfRoster)
    .set({ syncedAt: null, syncError: null })
    .where(
      and(
        eq(wrappedCfRoster.year, year),
        isNotNull(wrappedCfRoster.syncError),
        lt(wrappedCfRoster.syncedAt, cutoff),
        sql`${wrappedCfRoster.syncError} !~* 'not found|invalid handle'`,
      ),
    );
}

/**
 * Fetch & cache deep CF year summaries for one handle across multiple years in a single
 * Codeforces API round-trip (avoids downloading full history once per active edition).
 */
export async function ensureHandleCfSummariesForYears(
  years: number[],
  handle: string,
  opts: { isExtra?: boolean; batch?: number | null } = {},
): Promise<Map<number, CfYearSummary>> {
  const result = new Map<number, CfYearSummary>();
  if (years.length === 0) return result;

  const handleLower = handle.toLowerCase();
  const existingRows = await db
    .select()
    .from(wrappedCfRoster)
    .where(and(inArray(wrappedCfRoster.year, years), eq(wrappedCfRoster.handleLower, handleLower)));
  const existingByYear = new Map(existingRows.map((r) => [r.year, r]));

  const missingYears: number[] = [];
  for (const year of years) {
    const existing = existingByYear.get(year);
    if (existing?.summary) {
      const patch: Partial<typeof wrappedCfRoster.$inferInsert> = {};
      if (opts.isExtra === false && existing.isExtra) patch.isExtra = false;
      if (opts.batch != null && existing.batch !== opts.batch) patch.batch = opts.batch;
      if (existing.handle !== handle) patch.handle = handle;
      if (Object.keys(patch).length > 0) {
        await db
          .update(wrappedCfRoster)
          .set(patch)
          .where(and(eq(wrappedCfRoster.year, year), eq(wrappedCfRoster.handleLower, handleLower)));
      }
      result.set(year, existing.summary);
    } else {
      missingYears.push(year);
    }
  }

  if (missingYears.length === 0) return result;

  try {
    const infos = await cf.userInfo([handle]);
    const info = infos[0];
    const canonical = info?.handle ?? handle;
    const subs = await cf.userStatus(canonical);
    const ratings = await cf.userRating(canonical).catch(() => []);
    const now = new Date();

    for (const year of missingYears) {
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
          syncedAt: now,
          syncError: null,
        })
        .onConflictDoUpdate({
          target: [wrappedCfRoster.year, wrappedCfRoster.handleLower],
          set: {
            handle: canonical,
            ...(opts.isExtra === false ? { isExtra: false } : {}),
            ...(opts.batch != null ? { batch: opts.batch } : {}),
            summary,
            syncedAt: now,
            syncError: null,
          },
        });
      await setKv(`wrapped:club-dirty:${year}`, String(Date.now()));
      result.set(year, summary);
    }
  } catch {
    // Leave missing years absent so caller can queue/fallback gracefully.
  }

  return result;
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
  const map = await ensureHandleCfSummariesForYears([year], handle, opts);
  return map.get(year) ?? null;
}
