import "server-only";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { contests, db, liveEvents, problems, ratingChanges, solves, users } from "@/db";
import * as cf from "./cf";
import { visibleMember } from "./filters";
import { roundMoves } from "./rating-moves";
import { type AnalysisWindow, buildRoundAnalysis, type RoundAnalysisData } from "./round-analysis";
import { currentSemester } from "./semesters";
import { bustTag, cached } from "./cache";
import { getKv, setKv } from "./kv";

// Rated rounds and how PSUT did in them: the /ratings page, and the post in
// #arena-announcements once Codeforces publishes a round's rating changes
// (rank-ups celebrated, drops consoled, everyone's delta listed). The PSUT TLE
// bot's "Rank updates" post (handles.py _make_rankup_embeds).
//
// The sync notices a new round when a member's rating changes; one
// contest.ratingChanges call then fills in every member at once, so the post
// doesn't wait for the sync to reach everybody.

export type RoundSummary = { contestId: number; contestName: string; at: Date; members: number; gained: number; lost: number };

const loadRatedRounds = cached(
  async (limit: number) => {
    const rows = await db
      .select({
        contestId: ratingChanges.contestId,
        contestName: sql<string>`max(${ratingChanges.contestName})`,
        at: sql<Date>`max(${ratingChanges.at})`,
        members: sql<number>`count(*)::int`,
        gained: sql<number>`count(*) filter (where ${ratingChanges.newRating} > ${ratingChanges.oldRating})::int`,
        lost: sql<number>`count(*) filter (where ${ratingChanges.newRating} < ${ratingChanges.oldRating})::int`,
      })
      .from(ratingChanges)
      .innerJoin(users, eq(users.id, ratingChanges.userId))
      .where(visibleMember)
      .groupBy(ratingChanges.contestId)
      .orderBy(desc(sql`max(${ratingChanges.at})`))
      .limit(limit);
    return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
  },
  ["arena:rated-rounds"],
  { revalidate: 900, tags: ["ratings", "sync"] },
);

/** Rated rounds PSUT members played, newest first. */
export async function ratedRounds(limit = 30): Promise<RoundSummary[]> {
  return (await loadRatedRounds(limit)).map((r) => ({ ...r, at: new Date(r.at) }));
}

const loadRoundResult = cached(
  async (contestId: number) => {
    const rows = await db
      .select({
        userId: ratingChanges.userId,
        handle: users.cfHandle,
        discordId: users.discordId,
        contestName: ratingChanges.contestName,
        rank: ratingChanges.rank,
        oldRating: ratingChanges.oldRating,
        newRating: ratingChanges.newRating,
        at: ratingChanges.at,
      })
      .from(ratingChanges)
      .innerJoin(users, eq(users.id, ratingChanges.userId))
      .where(and(eq(ratingChanges.contestId, contestId), visibleMember));
    if (!rows.length) return null;
    // A member's first rated round: nothing rated before it.
    const earlier = await db
      .selectDistinct({ userId: ratingChanges.userId })
      .from(ratingChanges)
      .where(and(inArray(ratingChanges.userId, rows.map((r) => r.userId)), lt(ratingChanges.at, rows[0].at)));
    const veteran = new Set(earlier.map((e) => e.userId));
    const discord = rows.map((r) => [r.handle!, r.discordId] as [string, string | null]);
    const moves = roundMoves(rows.map((r) => ({ handle: r.handle!, rank: r.rank, oldRating: r.oldRating, newRating: r.newRating, first: !veteran.has(r.userId) })));
    return { contestId, contestName: rows[0].contestName, at: rows[0].at.toISOString(), discord, ...moves };
  },
  ["arena:round-result"],
  { revalidate: 3600, tags: ["ratings", "sync"] },
);

/** One round's visible members with their deltas, promotions and drops. */
export async function roundResult(contestId: number) {
  const data = await loadRoundResult(contestId);
  if (!data) return null;
  return { ...data, at: new Date(data.at), discord: new Map(data.discord) };
}

/**
 * Store every member's change for one round from a single Codeforces call
 * (members the sync hasn't reached yet included). False when Codeforces
 * hasn't published the round's ratings.
 */
async function fillRound(contestId: number) {
  const changes = await cf.contestRatingChanges(contestId);
  if (!changes.length) return false;
  const members = await db.select({ id: users.id, handle: users.cfHandle }).from(users).where(isNotNull(users.cfHandle));
  const byHandle = new Map(members.map((m) => [m.handle!.toLowerCase(), m.id]));
  const rows = changes.flatMap((c) => {
    const userId = byHandle.get(c.handle.toLowerCase());
    return userId
      ? [{ userId, contestId, contestName: c.contestName.slice(0, 200), rank: c.rank, oldRating: c.oldRating, newRating: c.newRating, at: new Date(c.ratingUpdateTimeSeconds * 1000) }]
      : [];
  });
  for (let i = 0; i < rows.length; i += 500) await db.insert(ratingChanges).values(rows.slice(i, i + 500)).onConflictDoNothing();
  bustTag("ratings");
  return true;
}

export type RoundResult = NonNullable<Awaited<ReturnType<typeof roundResult>>>;

const CURSOR = "ratings:cursor";

/**
 * Called after each sync: for rounds whose ratings came out since last time,
 * fill in every member, then hand the result to `post` (the Discord post) once.
 * The first run only sets the cursor, so past rounds never flood the channel.
 */
export async function newRatedRounds(post: (round: RoundResult) => Promise<unknown>) {
  const raw = await getKv(CURSOR);
  if (!raw) {
    await setKv(CURSOR, new Date().toISOString());
    return;
  }
  const fresh = await db
    .select({ contestId: ratingChanges.contestId, at: sql<Date>`max(${ratingChanges.at})` })
    .from(ratingChanges)
    .where(gt(ratingChanges.at, new Date(raw)))
    .groupBy(ratingChanges.contestId)
    .orderBy(sql`max(${ratingChanges.at})`)
    .limit(3);
  for (const round of fresh) {
    const key = `ratings:done:${round.contestId}`;
    if (!(await getKv(key))) {
      // Codeforces down: try again next tick (the cursor stays put).
      await fillRound(round.contestId);
      await setKv(key, "1");
      const result = await roundResult(round.contestId);
      if (result) await post(result).catch((e) => console.error("[ratings] post failed", e));
    }
    await setKv(CURSOR, new Date(round.at).toISOString());
  }
}

const loadRoundAnalysis = cached(
  async (window: AnalysisWindow, semesterStartIso: string | null): Promise<RoundAnalysisData> => {
    const baseWhere =
      window === "semester" && semesterStartIso
        ? and(visibleMember, gte(ratingChanges.at, new Date(semesterStartIso)))
        : visibleMember;
    const limit = window === "10" ? 10 : window === "30" ? 30 : 120;

    const roundIds = (
      await db
        .select({ contestId: ratingChanges.contestId })
        .from(ratingChanges)
        .innerJoin(users, eq(users.id, ratingChanges.userId))
        .where(baseWhere)
        .groupBy(ratingChanges.contestId)
        .orderBy(desc(sql`max(${ratingChanges.at})`))
        .limit(limit)
    ).map((r) => r.contestId);

    if (!roundIds.length) {
      return buildRoundAnalysis({ ratings: [], contests: [], solves: [], liveEvents: [], problems: [] });
    }

    const [ratingRows, contestRows, solveRows, liveRows, problemRows] = await Promise.all([
      db
        .select({
          userId: ratingChanges.userId,
          handle: users.cfHandle,
          contestId: ratingChanges.contestId,
          contestName: ratingChanges.contestName,
          rank: ratingChanges.rank,
          oldRating: ratingChanges.oldRating,
          newRating: ratingChanges.newRating,
          at: ratingChanges.at,
        })
        .from(ratingChanges)
        .innerJoin(users, eq(users.id, ratingChanges.userId))
        .where(and(inArray(ratingChanges.contestId, roundIds), visibleMember)),
      db
        .select({ id: contests.id, startsAt: contests.startsAt, durationSec: contests.durationSec })
        .from(contests)
        .where(inArray(contests.id, roundIds)),
      db
        .select({
          userId: solves.userId,
          contestId: solves.contestId,
          solvedAt: solves.solvedAt,
        })
        .from(solves)
        .innerJoin(users, eq(users.id, solves.userId))
        .where(and(inArray(solves.contestId, roundIds), visibleMember)),
      db
        .select({
          userId: liveEvents.userId,
          contestId: liveEvents.contestId,
          problemIndex: liveEvents.problemIndex,
          verdict: liveEvents.verdict,
        })
        .from(liveEvents)
        .innerJoin(users, eq(users.id, liveEvents.userId))
        .where(and(inArray(liveEvents.contestId, roundIds), visibleMember))
        .orderBy(asc(liveEvents.at)),
      db
        .select({
          contestId: problems.contestId,
          index: problems.index,
          rating: problems.rating,
          tags: problems.tags,
        })
        .from(problems)
        .where(inArray(problems.contestId, roundIds)),
    ]);

    return buildRoundAnalysis({
      ratings: ratingRows.map((r) => ({
        userId: r.userId,
        handle: r.handle!,
        contestId: r.contestId,
        contestName: r.contestName,
        rank: r.rank,
        oldRating: r.oldRating,
        newRating: r.newRating,
        at: r.at.getTime(),
      })),
      contests: contestRows.map((c) => ({
        contestId: c.id,
        endsAt: c.startsAt.getTime() + c.durationSec * 1000,
      })),
      solves: solveRows.map((s) => ({
        userId: s.userId,
        contestId: s.contestId,
        solvedAt: s.solvedAt.getTime(),
      })),
      liveEvents: liveRows,
      problems: problemRows,
    });
  },
  ["arena:round-analysis-v3"],
  { revalidate: 900, tags: ["ratings"] },
);

/** Club-wide rated round trends and analytics over the requested window. */
export async function roundAnalysis(window: AnalysisWindow): Promise<{ data: RoundAnalysisData; semesterName: string | null }> {
  let semesterStartIso: string | null = null;
  let semesterName: string | null = null;
  if (window === "semester") {
    try {
      const sem = await currentSemester();
      semesterStartIso = sem.startsAt.toISOString();
      semesterName = sem.name;
    } catch {
      // No active semester configured; fall back to full history.
    }
  }
  const data = await loadRoundAnalysis(window, semesterStartIso);
  return { data, semesterName };
}

