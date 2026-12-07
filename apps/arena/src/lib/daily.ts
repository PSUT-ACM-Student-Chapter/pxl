import "server-only";
import { and, asc, count, desc, eq, inArray, like, notInArray, sql } from "drizzle-orm";
import { cache } from "react";
import { dailyProblems, dailySolves, db, problems, solves, users } from "@/db";
import * as cf from "./cf";
import { DAILY_TIERS, dailyNumber, dailyWindow } from "./scoring";
import { NEWEST_POOL, normalProblem, notHidden, pickRandom } from "./filters";

// Daily Gud: every day at 00:00 Amman, one problem per tier (800 · 1200 · 1600 ·
// 2000), the same for all of PSUT, picked from problems no member has solved
// yet. Solving it within the 24-hour window ranks you by time after release;
// the first PSUT solver of each tier takes FIRST BLOOD.

const ensureDailyToday = cache(() => ensureDailyFor(new Date()));

/** Today's four problems, picking them on first use. */
export async function ensureDaily(now?: Date) {
  return now ? ensureDailyFor(now) : ensureDailyToday();
}

async function ensureDailyFor(now: Date) {
  const { day } = dailyWindow(now);
  const existing = await db.select().from(dailyProblems).where(eq(dailyProblems.day, day));
  if (existing.length === DAILY_TIERS.length) return { day, problems: sortTiers(existing) };

  // Fresh for everyone: nobody at PSUT has solved it, and it wasn't a recent daily.
  const solvedByAnyone = db.selectDistinct({ k: solves.problemKey }).from(solves);
  const recentDailies = db.select({ k: dailyProblems.problemKey }).from(dailyProblems);
  for (const tier of DAILY_TIERS) {
    if (existing.some((e) => e.tier === tier)) continue;
    // Newer problems first: a random one of the newest matches.
    const p = pickRandom(
      await db
        .select()
        .from(problems)
        .where(
          and(
            eq(problems.rating, tier),
            notInArray(problems.key, solvedByAnyone),
            notInArray(problems.key, recentDailies),
            normalProblem,
          ),
        )
        .orderBy(desc(problems.contestId))
        .limit(NEWEST_POOL),
    );
    if (!p) continue;
    await db
      .insert(dailyProblems)
      .values({ day, tier, problemKey: p.key, problemName: p.name, problemRating: p.rating ?? tier })
      .onConflictDoNothing();
  }
  // Re-read: a concurrent request may have won the race for some tiers.
  return { day, problems: sortTiers(await db.select().from(dailyProblems).where(eq(dailyProblems.day, day))) };
}

/**
 * Atomically replace today's Daily Gud problem for one tier. Picks a fresh
 * replacement (excluding the current problem) before touching today's rows so a
 * failure or empty pool never wipes the tier.
 */
export async function rerollDailyTier(tier: number, now = new Date()) {
  const { day } = dailyWindow(now);
  const [old] = await db.select().from(dailyProblems).where(and(eq(dailyProblems.day, day), eq(dailyProblems.tier, tier)));
  const solvedByAnyone = db.selectDistinct({ k: solves.problemKey }).from(solves);
  const recentDailies = db.select({ k: dailyProblems.problemKey }).from(dailyProblems);
  const fresh = pickRandom(
    await db
      .select()
      .from(problems)
      .where(
        and(
          eq(problems.rating, tier),
          notInArray(problems.key, solvedByAnyone),
          notInArray(problems.key, recentDailies),
          ...(old ? [sql`${problems.key} <> ${old.problemKey}`] : []),
          normalProblem,
        ),
      )
      .orderBy(desc(problems.contestId))
      .limit(NEWEST_POOL),
  );
  if (!fresh) return { day, old: old ?? null, fresh: null };
  await db.transaction(async (tx) => {
    await tx.delete(dailySolves).where(and(eq(dailySolves.day, day), eq(dailySolves.tier, tier)));
    await tx.delete(dailyProblems).where(and(eq(dailyProblems.day, day), eq(dailyProblems.tier, tier)));
    await tx.insert(dailyProblems).values({ day, tier, problemKey: fresh.key, problemName: fresh.name, problemRating: fresh.rating ?? tier });
  });
  return { day, old: old ?? null, fresh: { problemKey: fresh.key, problemName: fresh.name } };
}

function sortTiers<T extends { tier: number }>(rows: T[]) {
  return [...rows].sort((a, b) => a.tier - b.tier);
}

async function record(userId: string, day: string, tier: number, solvedAt: Date) {
  const { start } = dailyWindowFor(day);
  await db
    .insert(dailySolves)
    .values({ day, tier, userId, solvedAt, seconds: Math.max(0, Math.floor((solvedAt.getTime() - start.getTime()) / 1000)) })
    .onConflictDoNothing();
}

function dailyWindowFor(day: string) {
  return dailyWindow(new Date(Date.parse(`${day}T12:00:00+03:00`)));
}

/** "I SOLVED IT" on the Daily Gud: check the member's latest submissions now. */
export async function checkDaily(user: { id: string; cfHandle: string }) {
  const { day, problems: today } = await ensureDaily();
  const { start, end } = dailyWindowFor(day);
  let subs: cf.CfSubmission[];
  try {
    subs = await cf.userStatus(user.cfHandle, 1, 40);
  } catch {
    return { ok: false as const, error: "Codeforces didn't answer. Try again in a minute." };
  }
  const found: number[] = [];
  for (const p of today) {
    const ac = subs
      .filter((s) => cf.problemKey(s.problem) === p.problemKey && s.verdict === "OK")
      .map((s) => s.creationTimeSeconds * 1000)
      .filter((t) => t >= start.getTime() && t < end.getTime())
      .sort((a, b) => a - b)[0];
    if (ac) {
      await record(user.id, day, p.tier, new Date(ac));
      found.push(p.tier);
    }
  }
  if (!found.length) return { ok: false as const, error: "No accepted Daily Gud submission found since today's release." };
  return { ok: true as const, tiers: found };
}

/** After syncs: record Daily Gud solves that show up in `solves` within the window. */
export async function completeDailyFromSolves(userIds: string[]) {
  if (!userIds.length) return;
  const { day, problems: today } = await ensureDaily();
  const { start, end } = dailyWindowFor(day);
  if (!today.length) return;
  const rows = await db
    .select()
    .from(solves)
    .where(and(inArray(solves.userId, userIds), inArray(solves.problemKey, today.map((p) => p.problemKey))));
  for (const s of rows) {
    if (s.solvedAt < start || s.solvedAt >= end) continue;
    const tier = today.find((p) => p.problemKey === s.problemKey)!.tier;
    await record(s.userId, day, tier, s.solvedAt);
  }
}

export type DailyView = Awaited<ReturnType<typeof dailyView>>;

/** Today's Daily Gud with each tier's ranking. */
export async function dailyView(viewerId?: string, day?: string) {
  const current = await ensureDaily();
  const theDay = day ?? current.day;
  const list = theDay === current.day ? current.problems : sortTiers(await db.select().from(dailyProblems).where(eq(dailyProblems.day, theDay)));
  const results = await db
    .select({ tier: dailySolves.tier, userId: dailySolves.userId, handle: users.cfHandle, rating: users.cfRating, seconds: dailySolves.seconds })
    .from(dailySolves)
    .innerJoin(users, eq(users.id, dailySolves.userId))
    .where(and(eq(dailySolves.day, theDay), notHidden))
    .orderBy(asc(dailySolves.seconds));
  const { start, end } = dailyWindowFor(theDay);
  return {
    serverNow: Date.now(),
    day: theDay,
    number: dailyNumber(theDay),
    start: start.getTime(),
    end: end.getTime(),
    tiers: list.map((p) => {
      const ranked = results.filter((r) => r.tier === p.tier);
      const mineIdx = viewerId ? ranked.findIndex((r) => r.userId === viewerId) : -1;
      return {
        tier: p.tier,
        problemKey: p.problemKey,
        problemName: p.problemName,
        rating: p.problemRating,
        solvers: ranked.map((r) => ({ handle: r.handle!, rating: r.rating, seconds: r.seconds })),
        mine: mineIdx >= 0 ? { rank: mineIdx + 1, seconds: ranked[mineIdx].seconds } : null,
      };
    }),
  };
}

/** One problem of a past or current round, as the /daily calendar shows it. */
export type DailyRoundTier = {
  tier: number;
  problemKey: string;
  problemName: string;
  solvers: number;
  first: { handle: string; rating: number | null; seconds: number } | null;
};
export type DailyMonth = Map<string, DailyRoundTier[]>;

/**
 * Every Daily Gud round in a month ("YYYY-MM") for the /daily calendar: each
 * day's four problems with their first blood and number of solvers.
 */
export async function dailyMonth(month: string): Promise<DailyMonth> {
  const inMonth = (day: typeof dailyProblems.day | typeof dailySolves.day) => like(day, `${month}-%`);
  const [list, firsts, counts] = await Promise.all([
    db.select().from(dailyProblems).where(inMonth(dailyProblems.day)),
    // Fastest visible solver per day and tier (same ranking as dailyView).
    db
      .selectDistinctOn([dailySolves.day, dailySolves.tier], {
        day: dailySolves.day,
        tier: dailySolves.tier,
        handle: users.cfHandle,
        rating: users.cfRating,
        seconds: dailySolves.seconds,
      })
      .from(dailySolves)
      .innerJoin(users, eq(users.id, dailySolves.userId))
      .where(and(inMonth(dailySolves.day), notHidden))
      .orderBy(dailySolves.day, dailySolves.tier, asc(dailySolves.seconds)),
    db
      .select({ day: dailySolves.day, tier: dailySolves.tier, n: count() })
      .from(dailySolves)
      .innerJoin(users, eq(users.id, dailySolves.userId))
      .where(and(inMonth(dailySolves.day), notHidden))
      .groupBy(dailySolves.day, dailySolves.tier),
  ]);

  const byDay: DailyMonth = new Map();
  for (const p of sortTiers(list)) {
    const first = firsts.find((f) => f.day === p.day && f.tier === p.tier);
    const solvers = counts.find((c) => c.day === p.day && c.tier === p.tier)?.n ?? 0;
    const tiers = byDay.get(p.day) ?? [];
    tiers.push({
      tier: p.tier,
      problemKey: p.problemKey,
      problemName: p.problemName,
      solvers,
      first: first ? { handle: first.handle!, rating: first.rating, seconds: first.seconds } : null,
    });
    byDay.set(p.day, tiers);
  }
  return byDay;
}

/** How many of today's Daily Gud problems the member has solved (for the GIT GUD side menu). */
export async function dailySolvedToday(userId: string) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(dailySolves)
    .where(and(eq(dailySolves.userId, userId), eq(dailySolves.day, dailyWindow().day)));
  return n;
}

/** Days (keys) on which the member solved at least one Daily Gud, plus first-blood count. */
export async function dailyStats(userId: string) {
  const mine = await db.select().from(dailySolves).where(eq(dailySolves.userId, userId));
  const days = [...new Set(mine.map((m) => m.day))];
  const firsts = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ${dailySolves} d
    where d.user_id = ${userId}
      and d.seconds = (select min(x.seconds) from ${dailySolves} x where x.day = d.day and x.tier = d.tier)`);
  return { days, firstBloods: Number([...firsts][0]?.n ?? 0), solves: mine.length };
}
