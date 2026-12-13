import "server-only";
import { and, asc, count, eq, getTableColumns, gte, isNull, sql } from "drizzle-orm";
import { coachCharts, coachSubmissions, db, problems, solves } from "@/db";
import { lockCoaching, pairOfCoach, type Result, type Who } from "./coaching";
import type { ChartBy, ChartCount, ChartItem, Frame } from "./coach-stats";

// DASHBOARD (coaching v2, phase 8): charts the current coach saves on
// the pair (count × by × frame); the trainee and managers read them.

/** The most charts on one dashboard (each is worked out on every visit). */
export const MAX_CHARTS = 12;

/** A pair's charts in the coach's order. */
export async function charts(pairId: string) {
  return db
    .select()
    .from(coachCharts)
    .where(and(eq(coachCharts.coachingId, pairId), isNull(coachCharts.deletedAt)))
    .orderBy(asc(coachCharts.position), asc(coachCharts.createdAt));
}

/**
 * The trainee's submissions (with their problem's rating and tags) and solves
 * (with their time into the contest, from the accepted submission) since `since`.
 */
export async function chartData(traineeId: string, since: Date): Promise<{ submissions: ChartItem[]; solves: ChartItem[] }> {
  const [subs, solved] = await Promise.all([
    db
      .select({ ...getTableColumns(coachSubmissions), rating: problems.rating, tags: problems.tags })
      .from(coachSubmissions)
      .leftJoin(problems, eq(problems.key, coachSubmissions.problemKey))
      .where(and(eq(coachSubmissions.userId, traineeId), gte(coachSubmissions.at, since))),
    db
      .select({ ...getTableColumns(solves), relativeSec: coachSubmissions.relativeSec, passedTests: coachSubmissions.passedTests })
      .from(solves)
      .leftJoin(coachSubmissions, eq(coachSubmissions.submissionId, solves.submissionId))
      .where(and(eq(solves.userId, traineeId), gte(solves.solvedAt, since))),
  ]);
  return {
    submissions: subs.map((s) => ({ at: s.at, verdict: s.verdict, contestId: s.contestId, relativeSec: s.relativeSec, passedTests: s.passedTests, rating: s.rating, tags: s.tags ?? [], help: null })),
    solves: solved.map((s) => ({ at: s.solvedAt, verdict: "OK", contestId: s.contestId, relativeSec: s.relativeSec, passedTests: s.passedTests ?? 0, rating: s.problemRating, tags: s.tags, help: s.help })),
  };
}

/** The chart and its pair, if `user` is that pair's current coach. */
async function chartOfCoach(user: Who, chartId: string) {
  const [c] = await db.select().from(coachCharts).where(and(eq(coachCharts.id, chartId), isNull(coachCharts.deletedAt)));
  return c && (await pairOfCoach(user, c.coachingId)) ? c : null;
}

/** The current coach adds a chart at the end (the caller checks count, by and frame against coach-stats.ts's lists). */
export async function addChart(coach: Who, pairId: string, input: { count: ChartCount; by: ChartBy; frame: Frame }): Promise<Result> {
  if (!(await pairOfCoach(coach, pairId))) return { error: "Only their current coach can add charts." };
  // A solve is accepted, so it never has a failing test: that chart would always be empty.
  if (input.by === "test" && input.count !== "submissions" && input.count !== "rejected") return { error: "Failing test only goes with submissions or rejected tries." };
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const [n] = await tx.select({ n: count() }).from(coachCharts).where(and(eq(coachCharts.coachingId, pairId), isNull(coachCharts.deletedAt)));
    if (n.n >= MAX_CHARTS) return { error: `At most ${MAX_CHARTS} charts: delete one first.` };
    const last = sql<number>`coalesce((select max(${coachCharts.position}) from ${coachCharts} where ${coachCharts.coachingId} = ${pairId} and ${coachCharts.deletedAt} is null), 0) + 1`;
    await tx.insert(coachCharts).values({ coachingId: pairId, ...input, position: last });
    return { ok: "Chart added." };
  });
}

/** The current coach moves a chart one place up (-1) or down (1); at either end it stays. */
export async function moveChart(coach: Who, chartId: string, by: -1 | 1): Promise<Result> {
  const c = await chartOfCoach(coach, chartId);
  if (!c) return { error: "Only their current coach can reorder charts." };
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const list = await tx
      .select({ id: coachCharts.id })
      .from(coachCharts)
      .where(and(eq(coachCharts.coachingId, c.coachingId), isNull(coachCharts.deletedAt)))
      .orderBy(asc(coachCharts.position), asc(coachCharts.createdAt));
    const i = list.findIndex((x) => x.id === chartId);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return { ok: "Moved." };
    [list[i], list[j]] = [list[j], list[i]];
    // Renumber them all, as moveTopic does: two charts added at once can share a position.
    for (const [n, x] of list.entries()) await tx.update(coachCharts).set({ position: n + 1 }).where(eq(coachCharts.id, x.id));
    return { ok: "Moved." };
  });
}

/** The current coach moves a chart to Trash (kept for 30 days). */
export async function deleteChart(coach: Who, chartId: string): Promise<Result> {
  if (!(await chartOfCoach(coach, chartId))) return { error: "Only their current coach can delete charts." };
  await db.update(coachCharts).set({ deletedAt: new Date() }).where(eq(coachCharts.id, chartId));
  return { ok: "Moved to Trash." };
}
