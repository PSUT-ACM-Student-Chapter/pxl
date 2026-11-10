import "server-only";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { dailySolves, db, duels, minidivs, ratingChanges, solves, users } from "@/db";
import { gitGudBoard } from "./boards";
import { visibleMember } from "./filters";
import { dayKey, weekStart } from "./scoring";

// TLE's weekly wrap-up: the story of one PSUT week (Sunday → Saturday, Amman).

const who = { handle: sql<string>`${users.cfHandle}`, rating: users.cfRating };

/** The week starting at `start` (a Sunday 00:00 Amman): leaders, totals, duels, dailies, Mini Divs. */
export async function wrapup(start: Date) {
  const end = new Date(start.getTime() + 7 * 86400_000);
  const inWeek = (col: Parameters<typeof gte>[0]) => and(gte(col, start), lt(col, end));

  const [gitgudders, solvers, hardest, gains, duelRows, firstBloods, mds, totals] = await Promise.all([
    gitGudBoard(start, end),
    db
      .select({ ...who, n: sql<number>`count(*)::int` })
      .from(solves)
      .innerJoin(users, eq(users.id, solves.userId))
      .where(and(visibleMember, inWeek(solves.solvedAt)))
      .groupBy(users.id)
      .orderBy(desc(sql`count(*)`))
      .limit(3),
    db
      .select({ ...who, key: solves.problemKey, name: solves.problemName, problemRating: solves.problemRating })
      .from(solves)
      .innerJoin(users, eq(users.id, solves.userId))
      .where(and(visibleMember, inWeek(solves.solvedAt), sql`${solves.problemRating} is not null`))
      .orderBy(desc(solves.problemRating))
      .limit(1),
    db
      .select({ ...who, delta: sql<number>`sum(${ratingChanges.newRating} - ${ratingChanges.oldRating})::int`, n: sql<number>`count(*)::int` })
      .from(ratingChanges)
      .innerJoin(users, eq(users.id, ratingChanges.userId))
      .where(and(visibleMember, inWeek(ratingChanges.at)))
      .groupBy(users.id)
      .orderBy(desc(sql`sum(${ratingChanges.newRating} - ${ratingChanges.oldRating})`))
      .limit(3),
    db
      .select({ winnerId: duels.winnerId })
      .from(duels)
      .where(and(eq(duels.status, "finished"), inWeek(duels.finishedAt))),
    db.execute<{ handle: string; rating: number | null; n: number }>(sql`
      select u.cf_handle as handle, u.cf_rating as rating, count(*)::int as n from ${dailySolves} d
      join ${users} u on u.id = d.user_id
      where d.solved_at >= ${start.toISOString()}::timestamptz and d.solved_at < ${end.toISOString()}::timestamptz
        and u.hidden = false and u.banned = false
        and d.seconds = (select min(x.seconds) from ${dailySolves} x where x.day = d.day and x.tier = d.tier)
      group by u.id order by n desc limit 3`),
    db
      .select({ title: minidivs.title, id: minidivs.id, winner: sql<string | null>`(select cf_handle from users where id = ${minidivs.winnerId})` })
      .from(minidivs)
      .where(and(eq(minidivs.status, "finished"), inWeek(minidivs.endsAt))),
    db
      .select({ solves: sql<number>`count(*)::int`, active: sql<number>`count(distinct ${solves.userId})::int` })
      .from(solves)
      .innerJoin(users, eq(users.id, solves.userId))
      .where(and(visibleMember, inWeek(solves.solvedAt))),
  ]);

  const wins = new Map<string, number>();
  for (const d of duelRows) if (d.winnerId) wins.set(d.winnerId, (wins.get(d.winnerId) ?? 0) + 1);
  const topDuelId = [...wins].sort((a, b) => b[1] - a[1])[0];
  const topDuelist = topDuelId
    ? (await db.select(who).from(users).where(eq(users.id, topDuelId[0])))[0]
    : null;

  return {
    start,
    end,
    gitgudders: gitgudders.slice(0, 3),
    solvers,
    hardest: hardest[0] ?? null,
    gains: gains.filter((g) => g.delta > 0),
    duels: { count: duelRows.length, top: topDuelist ? { ...topDuelist, wins: topDuelId![1] } : null },
    firstBloods: [...firstBloods],
    minidivs: mds,
    totals: totals[0] ?? { solves: 0, active: 0 },
  };
}

/** Sunday keys ("YYYY-MM-DD") of the weeks that start in `month` ("YYYY-MM"), up to the current week. */
export function weeksInMonth(month: string) {
  const current = dayKey(weekStart());
  const [y, m] = month.split("-").map(Number);
  const firstSunday = 1 + ((7 - new Date(Date.UTC(y, m - 1, 1)).getUTCDay()) % 7);
  const keys: string[] = [];
  for (let d = firstSunday; ; d += 7) {
    const key = new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
    if (!key.startsWith(month) || key > current) break;
    keys.push(key);
  }
  return keys;
}

/** The month the first member joined: the wrap-up calendar goes back to here. */
export async function firstWrapupMonth() {
  const [row] = await db.select({ at: sql<string | null>`min(${users.createdAt})` }).from(users);
  return dayKey(row?.at ? new Date(row.at) : new Date()).slice(0, 7);
}
