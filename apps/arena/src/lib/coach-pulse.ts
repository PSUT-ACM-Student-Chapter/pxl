import "server-only";
import { and, gte, inArray, sql } from "drizzle-orm";
import { db, ratingChanges, solves } from "@/db";
import { serverNow } from "./clock";
import { addDaysKey, ammanMidnight, dayKey, weekStart } from "./scoring";

export type TraineePulse = {
  /** Solves per week for the last 6 weeks (oldest → newest). */
  weeks: number[];
  /** Total solves in the last 30 days. */
  solves30d: number;
  /** Fraction of marked 30d solves done solo (null if none marked). */
  soloShare: number | null;
  /** Days since most recent solve (null if none in the last 6 weeks). */
  daysSinceLast: number | null;
  /** True if the last 3 rated rounds were all negative deltas. */
  threeDrops: boolean;
  /** Net rating change over the last 3 rated rounds (null if none). */
  recentDelta: number | null;
};

/**
 * Lightweight 6-week coaching triage snapshot for a coach's active trainees:
 * weekly activity sparkline (O(1) week bucketing), recency, solo independence,
 * and last-3-round rating streak (windowed in SQL).
 */
export async function traineePulses(traineeIds: string[]): Promise<Map<string, TraineePulse>> {
  const out = new Map<string, TraineePulse>();
  if (!traineeIds.length) return out;

  const now = await serverNow();
  const thisWeek = dayKey(weekStart(new Date(now)));
  const weekKeys = Array.from({ length: 6 }, (_, i) => addDaysKey(thisWeek, -7 * (5 - i)));
  const firstWeekMs = ammanMidnight(weekKeys[0]).getTime();
  const weekMs = 7 * 86400_000;
  const since6w = new Date(firstWeekMs);
  const cutoff30d = now - 30 * 86400_000;

  const rankedRatings = db
    .select({
      userId: ratingChanges.userId,
      delta: sql<number>`(${ratingChanges.newRating} - ${ratingChanges.oldRating})::int`.as("delta"),
      rn: sql<number>`row_number() over (partition by ${ratingChanges.userId} order by ${ratingChanges.at} desc)::int`.as("rn"),
    })
    .from(ratingChanges)
    .where(inArray(ratingChanges.userId, traineeIds))
    .as("ranked_ratings");

  const [recentSolves, recentRatings] = await Promise.all([
    db
      .select({ userId: solves.userId, at: solves.solvedAt, help: solves.help })
      .from(solves)
      .where(and(inArray(solves.userId, traineeIds), gte(solves.solvedAt, since6w))),
    db.select({ userId: rankedRatings.userId, delta: rankedRatings.delta }).from(rankedRatings).where(sql`${rankedRatings.rn} <= 3`),
  ]);

  const solvesByUser = new Map<string, { at: number; help: boolean | null }[]>();
  for (const s of recentSolves) {
    let list = solvesByUser.get(s.userId);
    if (!list) {
      list = [];
      solvesByUser.set(s.userId, list);
    }
    list.push({ at: s.at.getTime(), help: s.help });
  }

  const ratingsByUser = new Map<string, number[]>();
  for (const r of recentRatings) {
    let list = ratingsByUser.get(r.userId);
    if (!list) {
      list = [];
      ratingsByUser.set(r.userId, list);
    }
    list.push(r.delta);
  }

  for (const id of traineeIds) {
    const list = solvesByUser.get(id) ?? [];
    const weeks = [0, 0, 0, 0, 0, 0];
    let latest = -Infinity;
    let solves30d = 0;
    let solo = 0;
    let marked = 0;

    for (const s of list) {
      if (s.at > latest) latest = s.at;
      if (s.at >= cutoff30d) {
        solves30d++;
        if (s.help !== null) {
          marked++;
          if (s.help === false) solo++;
        }
      }
      const idx = Math.floor((s.at - firstWeekMs) / weekMs);
      if (idx >= 0 && idx < 6) weeks[idx]++;
    }

    const deltas = ratingsByUser.get(id) ?? [];
    out.set(id, {
      weeks,
      solves30d,
      soloShare: marked > 0 ? solo / marked : null,
      daysSinceLast: Number.isFinite(latest) ? Math.max(0, Math.floor((now - latest) / 86400_000)) : null,
      threeDrops: deltas.length === 3 && deltas.every((d) => d < 0),
      recentDelta: deltas.length ? deltas.reduce((a, b) => a + b, 0) : null,
    });
  }

  return out;
}
