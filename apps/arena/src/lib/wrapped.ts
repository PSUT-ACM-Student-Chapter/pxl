import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import {
  arenaRatingChanges,
  arenaRatingEvents,
  coachAssignments,
  coachings,
  coachSessions,
  codeRuns,
  dailySolves,
  db,
  duels,
  hiitChecks,
  hiitDays,
  problemTries,
  quests,
  ratingChanges,
  solves,
  tournamentPlayers,
  tournaments,
  trackItems,
  trackLectureDone,
  userBadges,
  users,
  wrappedCfRoster,
  wrappedDiscordStats,
  wrappedEditions,
  wrappedSnapshots,
} from "@/db";
import { getArenaRatingConfig } from "./arena-rating";
import { summarizeArenaRatingYear } from "./arena-rating-rules";
import { bustTag, cached } from "./cache";
import { findMemberByHandleAlias } from "./cf-handles";
import { getKv, setKv, tryLock, unlock } from "./kv";
import { dayKey, longestStreak, longestWeekendRun } from "./scoring";
import { buildClubBotAndPetsSummary, buildPersonalBotAndPetsInsights, leaderboardChecksCount } from "./wrapped-bot-parse";
import { buildPersonalInsights, classifyArchetype, classifyClock, classifyTalkToSolve } from "./wrapped-archetypes";
import {
  ensureHandleCfSummariesForYears,
  ensureHandleCfSummary,
  resetStaleTransientCfErrors,
  seedArenaMembersIntoRoster,
  syncWrappedCfBatch,
} from "./wrapped-cf";
import { SHEET_PROBLEMS, SHEET_RATINGS, TLE_SHEET } from "./tle-sheet";
import { ammanHour, ammanWeekday, rankNameFor, yearBounds } from "./wrapped-cf-stats";
import type {
  ArenaYearSummary,
  CfYearSummary,
  ClubBatchRow,
  ClubChampionCategory,
  ClubChampionEntry,
  ClubCodingTwin,
  ClubCp31Summary,
  ClubWrappedPayload,
  DiscordYearSummary,
  PersonalCodingTwin,
  PersonalCp31Summary,
  PersonalWrappedPayload,
  WrappedEditionStatus,
} from "./wrapped-types";

const SHEET_KEYS = SHEET_PROBLEMS.map((p) => p.key);
const SHEET_RATING_BY_KEY = new Map(SHEET_PROBLEMS.map((p) => [p.key, p.rating]));

// ---------------------------------------------------------------------------
// Editions & Visibility (strictly hidden from non-admins while in "draft")
// ---------------------------------------------------------------------------

export async function getWrappedEdition(year: number) {
  const [row] = await db.select().from(wrappedEditions).where(eq(wrappedEditions.year, year)).limit(1);
  return row ?? null;
}

export async function listWrappedEditions() {
  return db.select().from(wrappedEditions).orderBy(desc(wrappedEditions.year));
}

/** Cached lookup of the newest LIVE wrapped year (null when none is live — keeps nav fast!). */
export const latestLiveWrappedYear = cached(
  async (): Promise<number | null> => {
    const [row] = await db
      .select({ year: wrappedEditions.year })
      .from(wrappedEditions)
      .where(eq(wrappedEditions.status, "live"))
      .orderBy(desc(wrappedEditions.year))
      .limit(1);
    return row?.year ?? null;
  },
  ["wrapped-live-year"],
  { revalidate: 60, tags: ["wrapped"] },
);

export function canViewEdition(
  edition: { status: WrappedEditionStatus } | null,
  viewer: { isAdmin?: boolean; isDeveloper?: boolean } | null,
  canManage = false,
): boolean {
  if (!edition) return false;
  if (edition.status === "live" || edition.status === "archived") return true;
  return canManage || Boolean(viewer?.isAdmin || viewer?.isDeveloper);
}

export async function upsertWrappedEdition(
  year: number,
  patch: Partial<{
    status: WrappedEditionStatus;
    discordGuildId: string | null;
    discordScanAll: boolean;
    discordChannelIds: string[];
    legacyBotChannelIds: string[];
    legacyBotId: string | null;
    legacyBotPrefix: string;
    petsChannelId: string | null;
  }> = {},
) {
  const values = {
    year,
    status: patch.status ?? "draft",
    discordGuildId: patch.discordGuildId ?? null,
    discordScanAll: patch.discordScanAll ?? true,
    discordChannelIds: patch.discordChannelIds ?? [],
    legacyBotChannelIds: patch.legacyBotChannelIds ?? [],
    legacyBotId: patch.legacyBotId ?? null,
    legacyBotPrefix: patch.legacyBotPrefix ?? ";",
    petsChannelId: patch.petsChannelId ?? null,
  };
  const set = {
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.discordGuildId !== undefined ? { discordGuildId: patch.discordGuildId } : {}),
    ...(patch.discordScanAll !== undefined ? { discordScanAll: patch.discordScanAll } : {}),
    ...(patch.discordChannelIds !== undefined ? { discordChannelIds: patch.discordChannelIds } : {}),
    ...(patch.legacyBotChannelIds !== undefined ? { legacyBotChannelIds: patch.legacyBotChannelIds } : {}),
    ...(patch.legacyBotId !== undefined ? { legacyBotId: patch.legacyBotId } : {}),
    ...(patch.legacyBotPrefix !== undefined ? { legacyBotPrefix: patch.legacyBotPrefix } : {}),
    ...(patch.petsChannelId !== undefined ? { petsChannelId: patch.petsChannelId } : {}),
  };

  if (Object.keys(set).length === 0) {
    await db.insert(wrappedEditions).values(values).onConflictDoNothing();
  } else {
    await db
      .insert(wrappedEditions)
      .values(values)
      .onConflictDoUpdate({
        target: wrappedEditions.year,
        set,
      });
  }
  bustTag("wrapped");
}

// ---------------------------------------------------------------------------
// Fallback CF summary from Arena's own DB tables (when CF API is unreachable)
// ---------------------------------------------------------------------------

type FallbackSolveRow = typeof solves.$inferSelect;
type FallbackRcRow = typeof ratingChanges.$inferSelect;
type FallbackTryRow = typeof problemTries.$inferSelect;

function summarizeFallbackRows(
  handle: string,
  year: number,
  userInfo: { cfRating: number | null; cfMaxRating: number | null; cfRank: string | null; cfAvatar: string | null },
  solveRowsInput: FallbackSolveRow[],
  rcRowsInput: FallbackRcRow[],
  triesRows: FallbackTryRow[],
): CfYearSummary {
  const solveRows = [...solveRowsInput];
  const rcRows = [...rcRowsInput];
  const triesByKey = new Map(triesRows.map((t) => [t.problemKey, t]));
  const monthlySolves = Array<number>(12).fill(0);
  const hourCounts = Array<number>(24).fill(0);
  const weekdayCounts = Array<number>(7).fill(0);
  const dayCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  const ratingBuckets: Record<string, number> = {};

  solveRows.sort((a, b) => a.solvedAt.getTime() - b.solvedAt.getTime());

  let hardestSolve: CfYearSummary["hardestSolve"] = null;
  let mostPersistent: CfYearSummary["mostPersistent"] = null;
  let firstTrySolves = 0;
  let ratedSum = 0;
  let ratedCount = 0;
  let totalWrong = 0;

  for (const s of solveRows) {
    const dk = dayKey(s.solvedAt);
    const m = Math.max(0, Math.min(11, Number(dk.slice(5, 7)) - 1));
    monthlySolves[m]++;
    hourCounts[ammanHour(s.solvedAt)]++;
    weekdayCounts[ammanWeekday(s.solvedAt)]++;
    dayCounts.set(dk, (dayCounts.get(dk) ?? 0) + 1);

    const safeName = s.private ? "Private Group Problem" : s.problemName;
    if (s.problemRating) {
      ratedSum += s.problemRating;
      ratedCount++;
      const bucket = String(Math.floor(s.problemRating / 200) * 200);
      ratingBuckets[bucket] = (ratingBuckets[bucket] ?? 0) + 1;
      if (!hardestSolve || (hardestSolve.rating ?? 0) < s.problemRating) {
        hardestSolve = { key: s.problemKey, name: safeName, rating: s.problemRating, solvedAt: s.solvedAt.toISOString(), tags: s.tags };
      }
    }
    for (const t of s.tags ?? []) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);

    const tr = triesByKey.get(s.problemKey);
    const wrong = tr?.wrong ?? 0;
    totalWrong += wrong;
    if (wrong === 0) firstTrySolves++;
    if (wrong >= 2 && (!mostPersistent || wrong > mostPersistent.wrongAttempts)) {
      const spanDays = tr ? Math.max(0, Math.round((s.solvedAt.getTime() - tr.firstAt.getTime()) / 86_400_000)) : 0;
      mostPersistent = { key: s.problemKey, name: safeName, rating: s.problemRating, wrongAttempts: wrong, spanDays, solvedAt: s.solvedAt.toISOString() };
    }
  }

  const solveDays = new Set(dayCounts.keys());
  let busiestDay: CfYearSummary["busiestDay"] = null;
  for (const [day, count] of dayCounts) {
    if (!busiestDay || count > busiestDay.solves) busiestDay = { day, solves: count, submissions: count };
  }

  rcRows.sort((a, b) => a.at.getTime() - b.at.getTime());
  const ratingTimeline = rcRows.map((r) => ({
    contestId: r.contestId,
    contestName: r.contestName,
    rank: r.rank,
    oldRating: r.oldRating,
    newRating: r.newRating,
    delta: r.newRating - r.oldRating,
    at: r.at.toISOString(),
  }));

  const ratingStart = ratingTimeline[0]?.oldRating ?? null;
  const ratingEnd = ratingTimeline.length ? ratingTimeline[ratingTimeline.length - 1].newRating : null;
  const ratingPeak = ratingTimeline.length ? Math.max(...ratingTimeline.map((p) => p.newRating)) : null;
  const ratingDelta = ratingStart != null && ratingEnd != null ? ratingEnd - ratingStart : null;
  const biggestGain = ratingTimeline.filter((p) => p.delta > 0).sort((a, b) => b.delta - a.delta)[0] ?? null;
  const biggestDrop = ratingTimeline.filter((p) => p.delta < 0).sort((a, b) => a.delta - b.delta)[0] ?? null;
  const bestRankRow = ratingTimeline.length ? [...ratingTimeline].sort((a, b) => a.rank - b.rank)[0] : null;

  const rankUps: CfYearSummary["rankUps"] = [];
  if (ratingStart != null) {
    let bestName = rankNameFor(ratingStart);
    let maxSoFar = ratingStart;
    for (const pt of ratingTimeline) {
      if (pt.newRating > maxSoFar) {
        const nextName = rankNameFor(pt.newRating);
        if (nextName !== bestName) {
          rankUps.push({ from: bestName, to: nextName, contestName: pt.contestName, rating: pt.newRating });
          bestName = nextName;
        }
        maxSoFar = pt.newRating;
      }
    }
  }

  const first = solveRows[0];
  const last = solveRows.length ? solveRows[solveRows.length - 1] : null;

  return {
    handle,
    year,
    rating: userInfo.cfRating ?? ratingEnd,
    maxRating: userInfo.cfMaxRating ?? ratingPeak,
    rank: userInfo.cfRank ?? (ratingEnd ? rankNameFor(ratingEnd) : null),
    avatar: userInfo.cfAvatar,
    totalSubmissions: solveRows.length + totalWrong,
    acceptedSubmissions: solveRows.length,
    uniqueSolves: solveRows.length,
    activeDays: solveDays.size,
    longestStreak: longestStreak(solveDays),
    longestWeekendStreak: longestWeekendRun(solveDays),
    monthlySolves,
    hourCounts,
    weekdayCounts,
    busiestDay,
    firstSolve: first ? { key: first.problemKey, name: first.private ? "Private Group Problem" : first.problemName, rating: first.problemRating, solvedAt: first.solvedAt.toISOString() } : null,
    lastSolve: last ? { key: last.problemKey, name: last.private ? "Private Group Problem" : last.problemName, rating: last.problemRating, solvedAt: last.solvedAt.toISOString() } : null,
    hardestSolve,
    avgSolvedRating: ratedCount ? Math.round(ratedSum / ratedCount) : null,
    ratingBuckets,
    topTags: [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tag, count]) => ({ tag, count })),
    verdicts: { ok: solveRows.length, wa: totalWrong, tle: 0, mle: 0, re: 0, ce: 0, other: 0 },
    firstTrySolves,
    firstTryRate: solveRows.length ? Math.round((firstTrySolves / solveRows.length) * 100) : 0,
    mostPersistent,
    longestGrudge: null,
    heartbreak: null,
    topLanguages: [],
    modes: { contestant: 0, virtual: 0, practice: solveRows.length, outOfComp: 0 },
    fastestContestSolve: null,
    latestClutchSolve: null,
    teams: [],
    topTeammates: [],
    ratedContests: ratingTimeline.length,
    ratingStart,
    ratingEnd,
    ratingPeak,
    ratingDelta,
    biggestGain,
    biggestDrop,
    bestRank: bestRankRow ? { contestName: bestRankRow.contestName, rank: bestRankRow.rank } : null,
    rankUps,
    ratingTimeline,
  };
}

async function dbFallbackCfSummary(
  userId: string,
  handle: string,
  year: number,
  userInfo: { cfRating: number | null; cfMaxRating: number | null; cfRank: string | null; cfAvatar: string | null },
): Promise<CfYearSummary> {
  const { startMs, endMs } = yearBounds(year);
  const start = new Date(startMs);
  const end = new Date(endMs);

  const [solveRows, rcRows, triesRows] = await Promise.all([
    db
      .select()
      .from(solves)
      .where(and(eq(solves.userId, userId), gte(solves.solvedAt, start), lt(solves.solvedAt, end))),
    db
      .select()
      .from(ratingChanges)
      .where(and(eq(ratingChanges.userId, userId), gte(ratingChanges.at, start), lt(ratingChanges.at, end))),
    db.select().from(problemTries).where(eq(problemTries.userId, userId)),
  ]);

  return summarizeFallbackRows(handle, year, userInfo, solveRows, rcRows, triesRows);
}

// ---------------------------------------------------------------------------
// Personal Wrapped Builder (cached in wrapped_snapshots)
// ---------------------------------------------------------------------------

async function loadArenaYearSummary(userId: string, year: number): Promise<ArenaYearSummary> {
  const { startMs, endMs } = yearBounds(year);
  const start = new Date(startMs);
  const end = new Date(endMs);
  const yearStartDay = `${year}-01-01`;
  const yearEndDay = `${year + 1}-01-01`;

  const [
    userRow,
    questRows,
    dailyRows,
    hiitRows,
    duelRows,
    tournPlayerRows,
    tournWinRows,
    ideRunRows,
    lecturesDoneCount,
    lecturesTaughtCount,
    coachAsTrainee,
    coachAsCoach,
    badgesCount,
    arenaRatingRows,
    arenaRatingConfig,
  ] = await Promise.all([
    db.select({ duelRating: users.duelRating }).from(users).where(eq(users.id, userId)).limit(1),
    db.select().from(quests).where(and(eq(quests.userId, userId), gte(quests.createdAt, start), lt(quests.createdAt, end))),
    db
      .select({ day: dailySolves.day, tier: dailySolves.tier, seconds: dailySolves.seconds })
      .from(dailySolves)
      .where(and(eq(dailySolves.userId, userId), gte(dailySolves.day, yearStartDay), lt(dailySolves.day, yearEndDay))),
    db
      .select({ editionId: hiitDays.editionId })
      .from(hiitChecks)
      .innerJoin(hiitDays, eq(hiitDays.id, hiitChecks.hiitDayId))
      .where(and(eq(hiitChecks.userId, userId), gte(hiitChecks.checkedAt, start), lt(hiitChecks.checkedAt, end))),
    db
      .select()
      .from(duels)
      .where(
        and(
          eq(duels.status, "finished"),
          or(eq(duels.challengerId, userId), eq(duels.opponentId, userId)),
          gte(duels.finishedAt, start),
          lt(duels.finishedAt, end),
        ),
      ),
    db
      .select({ c: sql<number>`count(*)::int` })
      .from(tournamentPlayers)
      .where(and(eq(tournamentPlayers.userId, userId), gte(tournamentPlayers.registeredAt, start), lt(tournamentPlayers.registeredAt, end))),
    db
      .select({ c: sql<number>`count(*)::int` })
      .from(tournaments)
      .where(and(eq(tournaments.winnerId, userId), gte(tournaments.createdAt, start), lt(tournaments.createdAt, end))),
    db
      .select({ language: codeRuns.language, ok: codeRuns.ok, ms: codeRuns.ms })
      .from(codeRuns)
      .where(and(eq(codeRuns.userId, userId), gte(codeRuns.at, start), lt(codeRuns.at, end))),
    db
      .select({ c: sql<number>`count(*)::int` })
      .from(trackLectureDone)
      .where(and(eq(trackLectureDone.userId, userId), gte(trackLectureDone.doneAt, start), lt(trackLectureDone.doneAt, end))),
    db
      .select({ c: sql<number>`count(*)::int` })
      .from(trackItems)
      .where(and(eq(trackItems.authorId, userId), eq(trackItems.kind, "lecture"), eq(trackItems.status, "published"), isNull(trackItems.deletedAt), gte(trackItems.createdAt, start), lt(trackItems.createdAt, end))),
    db
      .select({ id: coachings.id, coachId: coachings.coachId })
      .from(coachings)
      .where(and(eq(coachings.traineeId, userId), lt(coachings.startedAt, end), or(isNull(coachings.endedAt), gte(coachings.endedAt, start)))),
    db
      .select({ id: coachings.id, traineeId: coachings.traineeId })
      .from(coachings)
      .where(and(eq(coachings.coachId, userId), lt(coachings.startedAt, end), or(isNull(coachings.endedAt), gte(coachings.endedAt, start)))),
    db
      .select({ c: sql<number>`count(*)::int` })
      .from(userBadges)
      .where(and(eq(userBadges.userId, userId), gte(userBadges.earnedAt, start), lt(userBadges.earnedAt, end))),
    db
      .select({
        eventId: arenaRatingEvents.id,
        occurredAt: arenaRatingEvents.occurredAt,
        contestClass: arenaRatingEvents.contestClass,
        rank: arenaRatingChanges.rank,
        oldRating: arenaRatingChanges.oldRating,
        newRating: arenaRatingChanges.newRating,
        delta: arenaRatingChanges.delta,
        performance: arenaRatingChanges.performance,
      })
      .from(arenaRatingChanges)
      .innerJoin(arenaRatingEvents, eq(arenaRatingEvents.id, arenaRatingChanges.eventId))
      .where(
        and(
          eq(arenaRatingChanges.userId, userId),
          eq(arenaRatingChanges.track, "all_time"),
          eq(arenaRatingEvents.status, "finalized"),
          gte(arenaRatingEvents.occurredAt, start),
          lt(arenaRatingEvents.occurredAt, end),
        ),
      )
      .orderBy(asc(arenaRatingEvents.occurredAt), asc(arenaRatingEvents.id)),
    getArenaRatingConfig(),
  ]);

  // Quests
  let gpEarned = 0;
  let questsSolved = 0;
  let questsRerolls = 0;
  let questsAbandoned = 0;
  let bestQuestCombo = 0;
  let fastestQuestSec: number | null = null;
  for (const q of questRows) {
    questsRerolls += q.rerolls;
    if (q.status === "solved") {
      questsSolved++;
      gpEarned += q.gp ?? 0;
      bestQuestCombo = Math.max(bestQuestCombo, (q.comboBefore ?? 0) + 1);
      if (q.solvedAt && q.rolledAt) {
        const sec = Math.max(1, Math.round((q.solvedAt.getTime() - q.rolledAt.getTime()) / 1000));
        if (fastestQuestSec === null || sec < fastestQuestSec) fastestQuestSec = sec;
      }
    } else if (q.status === "abandoned") {
      questsAbandoned++;
    }
  }

  // Daily First Bloods (check if user had min(seconds) on any day/tier they solved)
  let dailyFirstBloods = 0;
  if (dailyRows.length > 0) {
    const fb = await db.execute<{ c: number }>(sql`
      select count(*)::int as c
      from ${dailySolves} d
      where d.user_id = ${userId}
        and d.day >= ${yearStartDay}
        and d.day < ${yearEndDay}
        and d.seconds = (
          select min(d2.seconds) from ${dailySolves} d2 where d2.day = d.day and d2.tier = d.tier
        )
    `);
    dailyFirstBloods = Number([...fb][0]?.c ?? 0);
  }

  // Duels & Top Rival
  let duelWins = 0;
  let duelLosses = 0;
  let duelDraws = 0;
  const rivalMap = new Map<string, { played: number; wins: number; losses: number }>();
  for (const d of duelRows) {
    const oppId = d.challengerId === userId ? d.opponentId : d.challengerId;
    const entry = rivalMap.get(oppId) ?? { played: 0, wins: 0, losses: 0 };
    entry.played++;
    if (d.winnerId === userId) {
      duelWins++;
      entry.wins++;
    } else if (d.winnerId === oppId) {
      duelLosses++;
      entry.losses++;
    } else {
      duelDraws++;
    }
    rivalMap.set(oppId, entry);
  }

  let topRival: ArenaYearSummary["topRival"] = null;
  if (rivalMap.size > 0) {
    const [bestOppId, stats] = [...rivalMap.entries()].sort((a, b) => b[1].played - a[1].played)[0];
    const [opp] = await db.select({ cfHandle: users.cfHandle, name: users.name }).from(users).where(eq(users.id, bestOppId)).limit(1);
    if (opp?.cfHandle) {
      topRival = { handle: opp.cfHandle, name: opp.name, ...stats };
    }
  }

  // PXL IDE
  let ideOkRuns = 0;
  let ideCpuMs = 0;
  const ideLangMap = new Map<string, number>();
  for (const r of ideRunRows) {
    if (r.ok) ideOkRuns++;
    ideCpuMs += r.ms;
    ideLangMap.set(r.language, (ideLangMap.get(r.language) ?? 0) + 1);
  }
  const ideTopLang = [...ideLangMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  // Coaching stats (study minutes, assignments, trainees' rating gain)
  let coachStudyMin = 0;
  let coachAssignmentsDone = 0;
  let coachHandle: string | null = null;
  if (coachAsTrainee.length > 0) {
    const cIds = coachAsTrainee.map((c) => c.id);
    const [sessions, assigns] = await Promise.all([
      db
        .select({ startedAt: coachSessions.startedAt, endedAt: coachSessions.endedAt })
        .from(coachSessions)
        .where(and(inArray(coachSessions.coachingId, cIds), isNotNull(coachSessions.endedAt), gte(coachSessions.startedAt, start), lt(coachSessions.startedAt, end))),
      db
        .select({ c: sql<number>`count(*)::int` })
        .from(coachAssignments)
        .where(and(inArray(coachAssignments.coachingId, cIds), isNull(coachAssignments.removedAt), gte(coachAssignments.assignedAt, start), lt(coachAssignments.assignedAt, end))),
    ]);
    for (const s of sessions) {
      if (s.endedAt) coachStudyMin += Math.min(360, Math.max(1, Math.round((s.endedAt.getTime() - s.startedAt.getTime()) / 60_000)));
    }
    coachAssignmentsDone = assigns[0]?.c ?? 0;
    const activeCoachId = coachAsTrainee.find((c) => c.coachId)?.coachId;
    if (activeCoachId) {
      const [cUser] = await db.select({ cfHandle: users.cfHandle }).from(users).where(eq(users.id, activeCoachId)).limit(1);
      coachHandle = cUser?.cfHandle ?? null;
    }
  }

  let traineesRatingGain = 0;
  const traineeIds = [...new Set(coachAsCoach.map((c) => c.traineeId).filter(Boolean) as string[])];
  if (traineeIds.length > 0) {
    const trRc = await db
      .select({ userId: ratingChanges.userId, oldRating: ratingChanges.oldRating, newRating: ratingChanges.newRating, at: ratingChanges.at })
      .from(ratingChanges)
      .where(and(inArray(ratingChanges.userId, traineeIds), gte(ratingChanges.at, start), lt(ratingChanges.at, end)));
    const byT = new Map<string, typeof trRc>();
    for (const r of trRc) byT.set(r.userId, [...(byT.get(r.userId) ?? []), r]);
    for (const list of byT.values()) {
      list.sort((a, b) => a.at.getTime() - b.at.getTime());
      const gain = list[list.length - 1].newRating - list[0].oldRating;
      if (gain > 0) traineesRatingGain += gain;
    }
  }

  const arenaRating = summarizeArenaRatingYear(arenaRatingRows, arenaRatingConfig.rankLadder);

  const isArenaActive =
    questsSolved > 0 ||
    dailyRows.length > 0 ||
    hiitRows.length > 0 ||
    duelRows.length > 0 ||
    ideRunRows.length > 0 ||
    (lecturesDoneCount[0]?.c ?? 0) > 0 ||
    (lecturesTaughtCount[0]?.c ?? 0) > 0 ||
    coachStudyMin > 0 ||
    traineeIds.length > 0 ||
    (arenaRating?.eventsPlayed ?? 0) > 0;

  return {
    isArenaActive,
    gpEarned,
    questsSolved,
    questsRerolls,
    questsAbandoned,
    bestQuestCombo,
    fastestQuestSec,
    dailySolves: dailyRows.length,
    dailyFirstBloods,
    hiitDaysSolved: hiitRows.length,
    hiitEditionsJoined: new Set(hiitRows.map((h) => h.editionId)).size,
    duelsPlayed: duelRows.length,
    duelWins,
    duelLosses,
    duelDraws,
    duelRating: userRow[0]?.duelRating ?? 1200,
    topRival,
    tournamentsPlayed: tournPlayerRows[0]?.c ?? 0,
    tournamentWins: tournWinRows[0]?.c ?? 0,
    minidivsPlayed: 0,
    minidivsHosted: 0,
    minidivsWon: 0,
    ideRuns: ideRunRows.length,
    ideOkRuns,
    ideCpuMs,
    ideFiles: 0,
    ideTopLang,
    lecturesDone: lecturesDoneCount[0]?.c ?? 0,
    lecturesTaught: lecturesTaughtCount[0]?.c ?? 0,
    coachStudyMin,
    coachAssignmentsDone,
    traineesCoached: traineeIds.length,
    traineesRatingGain,
    coachHandle,
    badgesUnlocked: badgesCount[0]?.c ?? 0,
    weeklyCrowns: 0,
    monthlyCrowns: 0,
    shopItemsBought: 0,
    shopGpSpent: 0,
    soloRate: null,
    arenaRating,
  };
}

export async function loadDiscordSummaryForUser(
  year: number,
  discordId: string | null,
  clubBot?: ClubWrappedPayload["botAndPets"],
): Promise<DiscordYearSummary | null> {
  if (!discordId) return null;
  const [row] = await db
    .select()
    .from(wrappedDiscordStats)
    .where(and(eq(wrappedDiscordStats.year, year), eq(wrappedDiscordStats.discordId, discordId)))
    .limit(1);
  if (!row || (row.messageCount === 0 && row.legacyBotCommands === 0)) return null;

  // Enrich reply partners with Arena handles if they've linked Discord.
  const partnerIds = (row.replyPartners ?? []).map((p) => p.discordId);
  const handleByDiscord = new Map<string, string>();
  if (partnerIds.length > 0) {
    const linked = await db
      .select({ discordId: users.discordId, cfHandle: users.cfHandle })
      .from(users)
      .where(and(inArray(users.discordId, partnerIds), isNotNull(users.cfHandle), eq(users.hidden, false)));
    for (const u of linked) {
      if (u.discordId && u.cfHandle) handleByDiscord.set(u.discordId, u.cfHandle);
    }
  }

  const chEntries = Object.entries(row.channelCounts ?? {}).sort((a, b) => b[1] - a[1]);
  const topCh = chEntries[0]
    ? { name: chEntries[0][0], count: chEntries[0][1], pct: Math.round((chEntries[0][1] / Math.max(1, row.messageCount)) * 100) }
    : null;

  return {
    discordId: row.discordId,
    username: row.username,
    messageCount: row.messageCount,
    attachmentCount: row.attachmentCount,
    reactionsReceived: row.reactionsReceived,
    repliesReceived: row.repliesReceived,
    activeDays: row.activeDays,
    longestStreak: row.longestStreak,
    topEmoji: row.topEmoji,
    topEmojiCount: row.topEmojiCount,
    channelCounts: row.channelCounts ?? {},
    topChannel: topCh,
    hourCounts: row.hourCounts?.length === 24 ? row.hourCounts : Array<number>(24).fill(0),
    weekdayCounts: row.weekdayCounts?.length === 7 ? row.weekdayCounts : Array<number>(7).fill(0),
    busiestDay: row.busiestDay ? { day: row.busiestDay, count: row.busiestDayCount } : null,
    replyPartners: (row.replyPartners ?? []).map((p) => ({ ...p, handle: handleByDiscord.get(p.discordId) ?? null })),
    topMessageUrl: row.topMessageUrl,
    topMessageReactions: row.topMessageReactions,
    topMessageChannel: row.topMessageChannel,
    helpChannelMessages: row.helpChannelMessages,
    legacyBotCommands: row.legacyBotCommands,
    legacyBotTopCommands: row.legacyBotTopCommands ?? [],
    legacyBotNogudCount: row.legacyBotNogudCount,
    botInsights: buildPersonalBotAndPetsInsights(row.botDetails ?? null, clubBot ?? null, undefined, row.messageCount),
  };
}

/**
 * Get or build a member's Personal Wrapped for `year`.
 * Fast path: returns cached `wrapped_snapshots` row in 1 PK lookup unless `forceRebuild` is true
 * or the member linked Discord since their snapshot was built (instant late-joiner unlock!).
 */
export async function getOrBuildPersonalWrapped(
  year: number,
  userId: string,
  opts: { forceRebuild?: boolean; allowOnDemandCf?: boolean } = {},
): Promise<{ snapshot: typeof wrappedSnapshots.$inferSelect; payload: PersonalWrappedPayload } | null> {
  const [edition, uRow] = await Promise.all([
    getWrappedEdition(year),
    db.select().from(users).where(eq(users.id, userId)).limit(1),
  ]);
  const u = uRow[0];
  if (!u || !u.cfHandle) return null;

  // Check if this member is a #1 PXL Champion in any category of this edition (in-memory, 0 queries).
  const championTitles: string[] = [];
  if (edition?.clubSnapshot?.champions) {
    const hl = u.cfHandle.toLowerCase();
    for (const cat of edition.clubSnapshot.champions) {
      const first = cat.podium[0];
      if (first?.handle && first.handle.toLowerCase() === hl) {
        championTitles.push(`${cat.icon} ${cat.title}`);
      }
    }
  }

  if (!opts.forceRebuild) {
    const [existing] = await db
      .select()
      .from(wrappedSnapshots)
      .where(and(eq(wrappedSnapshots.year, year), eq(wrappedSnapshots.userId, userId)))
      .limit(1);
    if (existing) {
      const prevTitles = existing.payload.championTitles ?? [];
      const staleAfterChampions =
        prevTitles.length !== championTitles.length || prevTitles.some((t, idx) => t !== championTitles[idx]);
      const staleAfterDiscord = Boolean(edition?.discordSyncedAt && existing.builtAt < edition.discordSyncedAt);
      const staleAfterLink = Boolean(
        (u.discordLinkedAt && existing.builtAt < u.discordLinkedAt) ||
          (existing.payload.discord && existing.payload.discord.discordId !== u.discordId),
      );
      const staleAfterProfile =
        existing.payload.handle.toLowerCase() !== u.cfHandle.toLowerCase() || existing.payload.batch !== u.batch;
      const staleAfterClub = Boolean(edition?.clubBuiltAt && existing.builtAt < edition.clubBuiltAt);
      const missingEnrichments = existing.payload.codingTwin === undefined || existing.payload.cp31 === undefined;
      if (
        !staleAfterChampions &&
        !staleAfterDiscord &&
        !staleAfterLink &&
        !staleAfterProfile &&
        !staleAfterClub &&
        !missingEnrichments
      ) {
        return { snapshot: existing, payload: existing.payload };
      }
    }
  }

  // Prefer deep CF summary (teams, verdicts, heartbreak, persistent problem, languages);
  // fetch on demand once if missing, falling back to Arena DB tables if CF is offline.
  let cfSummary: CfYearSummary | null = null;
  if (opts.allowOnDemandCf !== false) {
    cfSummary = await ensureHandleCfSummary(year, u.cfHandle, { isExtra: false, batch: u.batch });
  } else {
    const [r] = await db
      .select({ summary: wrappedCfRoster.summary })
      .from(wrappedCfRoster)
      .where(and(eq(wrappedCfRoster.year, year), eq(wrappedCfRoster.handleLower, u.cfHandleLower!)))
      .limit(1);
    cfSummary = r?.summary ?? null;
  }
  if (!cfSummary) {
    cfSummary = await dbFallbackCfSummary(u.id, u.cfHandle, year, u);
  }

  const { startMs, endMs } = yearBounds(year);
  const start = new Date(startMs);
  const end = new Date(endMs);
  const [arena, discord, cp31Rows] = await Promise.all([
    loadArenaYearSummary(u.id, year),
    loadDiscordSummaryForUser(year, u.discordId, edition?.clubSnapshot?.botAndPets ?? null),
    db
      .select({ key: solves.problemKey, solvedAt: solves.solvedAt })
      .from(solves)
      .where(
        and(
          eq(solves.userId, u.id),
          inArray(solves.problemKey, SHEET_KEYS),
          gte(solves.solvedAt, start),
          lt(solves.solvedAt, end),
        ),
      ),
  ]);

  let cp31: PersonalCp31Summary | null = null;
  if (cp31Rows.length > 0) {
    const doneByRating = new Map<number, number>();
    let topRating: number | null = null;
    for (const row of cp31Rows) {
      const r = SHEET_RATING_BY_KEY.get(row.key);
      if (!r) continue;
      doneByRating.set(r, (doneByRating.get(r) ?? 0) + 1);
      if (topRating === null || r > topRating) topRating = r;
    }
    const byRating = SHEET_RATINGS.map((rating) => ({
      rating,
      done: doneByRating.get(rating) ?? 0,
      total: TLE_SHEET[rating].length,
    })).filter((b) => b.done > 0);
    const fullClearedRatings = byRating.filter((b) => b.done >= b.total).map((b) => b.rating);
    cp31 = {
      solvedInYear: cp31Rows.length,
      totalAllTime: cp31Rows.length,
      totalSheetProblems: SHEET_PROBLEMS.length,
      topRating,
      fullClearedRatings,
      byRating,
    };
  }

  const archetype = classifyArchetype(cfSummary, arena, discord);
  const talkToSolve = classifyTalkToSolve(cfSummary, discord);
  const clockArchetype = classifyClock(cfSummary.hourCounts);
  const insights = buildPersonalInsights(cfSummary, arena, discord);

  let codingTwin: PersonalCodingTwin | null = edition?.clubSnapshot?.twinByHandle?.[u.cfHandleLower!] ?? null;
  if (!codingTwin && cfSummary.uniqueSolves > 0) {
    // On-demand fallback for hidden users viewing their own Rewind, newly synced handles,
    // or editions where Club Wrapped hasn't been rebuilt yet (matches public peers only).
    const [rosterCandidates, hiddenRows] = await Promise.all([
      db
        .select({ handle: wrappedCfRoster.handle, handleLower: wrappedCfRoster.handleLower, summary: wrappedCfRoster.summary })
        .from(wrappedCfRoster)
        .where(and(eq(wrappedCfRoster.year, year), isNotNull(wrappedCfRoster.summary))),
      db
        .select({ cfHandleLower: users.cfHandleLower })
        .from(users)
        .where(or(eq(users.hidden, true), eq(users.banned, true), isNotNull(users.testExpiresAt))),
    ]);
    const blocked = new Set(hiddenRows.map((r) => r.cfHandleLower).filter((h): h is string => Boolean(h)));
    blocked.add(u.cfHandleLower!);

    const myTags = new Map(cfSummary.topTags.map((t) => [t.tag, t.count]));
    let myTagNorm = 0;
    for (const v of myTags.values()) myTagNorm += v * v;
    myTagNorm = Math.sqrt(myTagNorm);
    let myClkNorm = 0;
    let myPeak = 0;
    for (let h = 0; h < 24; h++) {
      const v = cfSummary.hourCounts[h] ?? 0;
      myClkNorm += v * v;
      if (v > (cfSummary.hourCounts[myPeak] ?? 0)) myPeak = h;
    }
    myClkNorm = Math.sqrt(myClkNorm);
    const myDiff = cfSummary.avgSolvedRating ?? cfSummary.rating ?? 1000;
    const fmtH = (h: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? "AM" : "PM"}`;

    let bestScore = -1;
    let bestCand: { handle: string; summary: CfYearSummary; matchPct: number; peak: number; diff: number } | null = null;
    for (const r of rosterCandidates) {
      if (blocked.has(r.handleLower) || !r.summary || r.summary.uniqueSolves < 1) continue;
      const s = r.summary;
      let tagSim = 0;
      if (myTagNorm > 0 && s.topTags.length > 0) {
        let dot = 0;
        let nb = 0;
        for (const t of s.topTags) {
          nb += t.count * t.count;
          const va = myTags.get(t.tag);
          if (va) dot += va * t.count;
        }
        if (nb > 0) tagSim = dot / (myTagNorm * Math.sqrt(nb));
      }
      let clockSim = 0;
      let bClkNorm = 0;
      let bPeak = 0;
      if (myClkNorm > 0) {
        let dot = 0;
        for (let h = 0; h < 24; h++) {
          const v = s.hourCounts[h] ?? 0;
          bClkNorm += v * v;
          dot += (cfSummary.hourCounts[h] ?? 0) * v;
          if (v > (s.hourCounts[bPeak] ?? 0)) bPeak = h;
        }
        if (bClkNorm > 0) clockSim = dot / (myClkNorm * Math.sqrt(bClkNorm));
      }
      const bDiff = s.avgSolvedRating ?? s.rating ?? 1000;
      const diffSim = 1 - Math.min(1, Math.abs(myDiff - bDiff) / 800);
      const score = tagSim * 0.45 + clockSim * 0.35 + diffSim * 0.2;
      if (score > bestScore) {
        bestScore = score;
        bestCand = {
          handle: r.handle,
          summary: s,
          matchPct: Math.min(99, Math.max(52, Math.round(45 + score * 54))),
          peak: bPeak,
          diff: bDiff,
        };
      }
    }
    if (bestCand) {
      const bTagSet = new Set(bestCand.summary.topTags.map((t) => t.tag));
      const sharedTags = cfSummary.topTags
        .filter((t) => bTagSet.has(t.tag))
        .slice(0, 2)
        .map((t) => `#${t.tag}`);
      const reasons: string[] = [];
      if (sharedTags.length > 0) reasons.push(`Shared ${sharedTags.join(" & ")} DNA`);
      const hourDiff = Math.min(Math.abs(myPeak - bestCand.peak), 24 - Math.abs(myPeak - bestCand.peak));
      if (hourDiff <= 2) reasons.push(`Both peak around ${fmtH(myPeak)} Amman`);
      if (Math.abs(myDiff - bestCand.diff) <= 220) reasons.push(`Similar ~${Math.round((myDiff + bestCand.diff) / 200) * 100} difficulty tier`);
      if (reasons.length === 0) reasons.push("Matching Codeforces grind rhythm");
      codingTwin = {
        handle: bestCand.handle,
        rating: bestCand.summary.rating ?? null,
        matchPct: bestCand.matchPct,
        reasons: reasons.slice(0, 2),
      };
    }
  }

  const payload: PersonalWrappedPayload = {
    year,
    userId: u.id,
    handle: u.cfHandle,
    name: u.name,
    kind: u.kind,
    batch: u.batch,
    equipped: u.equipped ?? {},
    cf: cfSummary,
    arena,
    discord,
    archetype,
    talkToSolve,
    clockArchetype,
    insights,
    championTitles,
    codingTwin,
    cp31,
    builtAt: new Date().toISOString(),
  };

  const [saved] = await db
    .insert(wrappedSnapshots)
    .values({
      year,
      userId: u.id,
      payload,
      isPublic: !u.hidden,
      builtAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [wrappedSnapshots.year, wrappedSnapshots.userId],
      set: { payload, builtAt: new Date() },
    })
    .returning();

  return { snapshot: saved, payload };
}

export async function markWrappedViewed(year: number, userId: string) {
  await db
    .update(wrappedSnapshots)
    .set({ viewedAt: new Date() })
    .where(and(eq(wrappedSnapshots.year, year), eq(wrappedSnapshots.userId, userId), isNull(wrappedSnapshots.viewedAt)));

  // Immediately grant the PXL REWIND tiered badge (1 / 2 / 3 years viewed) so it appears on profile right away.
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(wrappedSnapshots)
    .where(and(eq(wrappedSnapshots.userId, userId), isNotNull(wrappedSnapshots.viewedAt)));
  const tiers = [1, 2, 3].flatMap((target, idx) => (n >= target ? [`pxl-rewind:${idx}`] : []));
  if (tiers.length > 0) {
    await db
      .insert(userBadges)
      .values(tiers.map((badgeId) => ({ userId, badgeId, announced: true, detail: null })))
      .onConflictDoNothing();
    bustTag("badges");
  }
}

export async function updateWrappedPreferences(
  year: number,
  userId: string,
  patch: { isPublic?: boolean; goalPledge?: string | null },
) {
  const set = {
    ...(patch.isPublic !== undefined ? { isPublic: patch.isPublic } : {}),
    ...(patch.goalPledge !== undefined ? { goalPledge: patch.goalPledge } : {}),
  };
  if (Object.keys(set).length === 0) return;

  await db
    .update(wrappedSnapshots)
    .set(set)
    .where(and(eq(wrappedSnapshots.year, year), eq(wrappedSnapshots.userId, userId)));
}

// ---------------------------------------------------------------------------
// Club Wrapped & PXL Champions Builder (ALL Arena + Extra CF + ALL Discord)
// ---------------------------------------------------------------------------

function makePodium<T>(
  items: T[],
  scoreOf: (item: T) => number,
  toEntry: (item: T, rank: 1 | 2 | 3) => ClubChampionEntry,
): ClubChampionEntry[] {
  return [...items]
    .filter((x) => scoreOf(x) > 0)
    .sort((a, b) => scoreOf(b) - scoreOf(a))
    .slice(0, 3)
    .map((item, idx) => toEntry(item, (idx + 1) as 1 | 2 | 3));
}

export async function buildClubWrapped(year: number, opts?: { bustCache?: boolean }): Promise<ClubWrappedPayload> {
  const startedAt = new Date();
  const { startMs, endMs } = yearBounds(year);
  const start = new Date(startMs);
  const end = new Date(endMs);
  const yearStartDay = `${year}-01-01`;
  const yearEndDay = `${year + 1}-01-01`;

  // Load all verified non-test Arena members, all synced CF roster rows, and all Discord rows in parallel.
  const [
    memberRows,
    rosterRows,
    discordRows,
    duelCountRow,
    duelWinRows,
    questRows,
    dailyFbRows,
    hiitAggRows,
    ideAggRows,
    lectureAggRows,
    coachSessionRows,
    coachPairRows,
  ] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        cfHandle: users.cfHandle,
        cfHandleLower: users.cfHandleLower,
        cfRating: users.cfRating,
        batch: users.batch,
        hidden: users.hidden,
        discordId: users.discordId,
        duelRating: users.duelRating,
      })
      .from(users)
      .where(and(isNotNull(users.cfHandleLower), eq(users.banned, false), isNull(users.testExpiresAt))),
    db.select().from(wrappedCfRoster).where(eq(wrappedCfRoster.year, year)),
    db.select().from(wrappedDiscordStats).where(eq(wrappedDiscordStats.year, year)),
    db
      .select({ c: sql<number>`count(*)::int` })
      .from(duels)
      .where(and(eq(duels.status, "finished"), gte(duels.finishedAt, start), lt(duels.finishedAt, end))),
    db
      .select({ winnerId: duels.winnerId, c: sql<number>`count(*)::int` })
      .from(duels)
      .where(and(eq(duels.status, "finished"), isNotNull(duels.winnerId), gte(duels.finishedAt, start), lt(duels.finishedAt, end)))
      .groupBy(duels.winnerId),
    db
      .select({
        userId: quests.userId,
        gp: sql<number>`coalesce(sum(${quests.gp}), 0)::int`,
        solved: sql<number>`count(*)::int`,
      })
      .from(quests)
      .where(and(eq(quests.status, "solved"), gte(quests.solvedAt, start), lt(quests.solvedAt, end)))
      .groupBy(quests.userId),
    db.execute<{ user_id: string; c: number }>(sql`
      select user_id, count(*)::int as c
      from (
        select d.user_id, d.seconds, min(d.seconds) over (partition by d.day, d.tier) as min_sec
        from ${dailySolves} d
        where d.day >= ${yearStartDay} and d.day < ${yearEndDay}
      ) ranked
      where seconds = min_sec
      group by user_id
    `),
    db
      .select({ userId: hiitChecks.userId, c: sql<number>`count(*)::int` })
      .from(hiitChecks)
      .where(and(gte(hiitChecks.checkedAt, start), lt(hiitChecks.checkedAt, end)))
      .groupBy(hiitChecks.userId),
    db
      .select({
        userId: codeRuns.userId,
        runs: sql<number>`count(*)::int`,
        ms: sql<number>`coalesce(sum(${codeRuns.ms}), 0)::bigint`,
      })
      .from(codeRuns)
      .where(and(gte(codeRuns.at, start), lt(codeRuns.at, end)))
      .groupBy(codeRuns.userId),
    db
      .select({ authorId: trackItems.authorId, c: sql<number>`count(*)::int` })
      .from(trackItems)
      .where(and(eq(trackItems.kind, "lecture"), eq(trackItems.status, "published"), isNull(trackItems.deletedAt), isNotNull(trackItems.authorId), gte(trackItems.createdAt, start), lt(trackItems.createdAt, end)))
      .groupBy(trackItems.authorId),
    db
      .select({ startedAt: coachSessions.startedAt, endedAt: coachSessions.endedAt })
      .from(coachSessions)
      .where(and(isNotNull(coachSessions.endedAt), gte(coachSessions.startedAt, start), lt(coachSessions.startedAt, end))),
    db
      .select({ coachId: coachings.coachId, c: sql<number>`count(*)::int` })
      .from(coachings)
      .where(and(isNotNull(coachings.coachId), lt(coachings.startedAt, end), or(isNull(coachings.endedAt), gte(coachings.endedAt, start))))
      .groupBy(coachings.coachId),
  ]);

  const memberByHandle = new Map(memberRows.map((m) => [m.cfHandleLower!, m]));
  const memberById = new Map(memberRows.map((m) => [m.id, m]));
  const memberByDiscord = new Map(memberRows.filter((m) => m.discordId).map((m) => [m.discordId!, m]));

  // Deduplicated coder list: every synced CF roster row + any Arena member not yet in roster (from solves fallback)
  type CoderAgg = {
    handle: string;
    name: string;
    rating: number | null;
    batch: number | null;
    isPublicMember: boolean; // eligible for named public Champions podium
    isArenaMember: boolean;
    summary: CfYearSummary;
  };

  const coders = new Map<string, CoderAgg>();
  for (const r of rosterRows) {
    if (!r.summary) continue;
    const m = memberByHandle.get(r.handleLower);
    if (!m && !r.isExtra) continue;
    coders.set(r.handleLower, {
      handle: m?.cfHandle ?? r.handle,
      name: m?.name ?? r.handle,
      rating: r.summary.rating ?? m?.cfRating ?? null,
      batch: m?.batch ?? r.batch ?? null,
      isPublicMember: m ? !m.hidden : true, // extra PSUT roster handles are opted-in by admin
      isArenaMember: Boolean(m),
      summary: r.summary,
    });
  }

  // Include Arena members who weren't deep-synced yet using 3 batched DB queries (avoiding 3×N N+1).
  const missingMembers = memberRows.filter((m) => !coders.has(m.cfHandleLower!));
  if (missingMembers.length > 0) {
    const missingIds = missingMembers.map((m) => m.id);
    const [allMissingSolves, allMissingRcs, allMissingTries] = await Promise.all([
      db
        .select()
        .from(solves)
        .where(and(inArray(solves.userId, missingIds), gte(solves.solvedAt, start), lt(solves.solvedAt, end))),
      db
        .select()
        .from(ratingChanges)
        .where(and(inArray(ratingChanges.userId, missingIds), gte(ratingChanges.at, start), lt(ratingChanges.at, end))),
      db.select().from(problemTries).where(inArray(problemTries.userId, missingIds)),
    ]);

    const solvesByUser = new Map<string, FallbackSolveRow[]>();
    for (const s of allMissingSolves) {
      const list = solvesByUser.get(s.userId);
      if (list) list.push(s);
      else solvesByUser.set(s.userId, [s]);
    }
    const rcsByUser = new Map<string, FallbackRcRow[]>();
    for (const r of allMissingRcs) {
      const list = rcsByUser.get(r.userId);
      if (list) list.push(r);
      else rcsByUser.set(r.userId, [r]);
    }
    const triesByUser = new Map<string, FallbackTryRow[]>();
    for (const t of allMissingTries) {
      const list = triesByUser.get(t.userId);
      if (list) list.push(t);
      else triesByUser.set(t.userId, [t]);
    }

    for (const m of missingMembers) {
      const uSolves = solvesByUser.get(m.id);
      if (!uSolves || uSolves.length === 0) continue;
      const stub = summarizeFallbackRows(
        m.cfHandle!,
        year,
        { cfRating: m.cfRating, cfMaxRating: m.cfRating, cfRank: null, cfAvatar: null },
        uSolves,
        rcsByUser.get(m.id) ?? [],
        triesByUser.get(m.id) ?? [],
      );
      coders.set(m.cfHandleLower!, {
        handle: m.cfHandle!,
        name: m.name,
        rating: m.cfRating,
        batch: m.batch,
        isPublicMember: !m.hidden,
        isArenaMember: true,
        summary: stub,
      });
    }
  }

  // Aggregate CF totals across ALL coders
  let totalSolves = 0;
  let totalSubmissions = 0;
  let netRatingDelta = 0;
  let ratedContestsEntered = 0;
  const solveHourCounts = Array<number>(24).fill(0);
  const monthlySolves = Array<number>(12).fill(0);
  const tagMap = new Map<string, number>();
  const langMap = new Map<string, number>();
  const teamMap = new Map<string, { teamName: string; members: Map<string, string>; contests: number; solves: number }>();
  const batchMap = new Map<number, { coders: number; solves: number; netRating: number }>();
  const cfDayMap = new Map<string, number>();
  const verdictTotals = { ok: 0, wa: 0, tle: 0, mle: 0, re: 0, ce: 0 };
  const ratingBuckets: Record<string, number> = {};
  const modeTotals = { practice: 0, contestant: 0, virtual: 0, outOfComp: 0 };
  let totalFirstTrySolves = 0;
  const rankUpMap = new Map<string, number>();
  let hardestClubSolve: ClubWrappedPayload["hardestClubSolve"] = null;

  let arenaMembersCount = 0;
  let rosterHandlesCount = 0;

  for (const c of coders.values()) {
    if (c.isArenaMember) arenaMembersCount++;
    else rosterHandlesCount++;

    const s = c.summary;
    totalSolves += s.uniqueSolves;
    totalSubmissions += s.totalSubmissions;
    if (s.ratingDelta) netRatingDelta += s.ratingDelta;
    ratedContestsEntered += s.ratedContests;
    totalFirstTrySolves += s.firstTrySolves ?? 0;

    verdictTotals.ok += s.verdicts.ok;
    verdictTotals.wa += s.verdicts.wa;
    verdictTotals.tle += s.verdicts.tle;
    verdictTotals.mle += s.verdicts.mle;
    verdictTotals.re += s.verdicts.re;
    verdictTotals.ce += s.verdicts.ce;

    modeTotals.practice += s.modes?.practice ?? 0;
    modeTotals.contestant += s.modes?.contestant ?? 0;
    modeTotals.virtual += s.modes?.virtual ?? 0;
    modeTotals.outOfComp += s.modes?.outOfComp ?? 0;

    for (const [bKey, bCnt] of Object.entries(s.ratingBuckets ?? {})) {
      if (bCnt > 0) ratingBuckets[bKey] = (ratingBuckets[bKey] ?? 0) + bCnt;
    }
    for (const ru of s.rankUps ?? []) {
      if (ru.to) rankUpMap.set(ru.to, (rankUpMap.get(ru.to) ?? 0) + 1);
    }
    if (
      c.isPublicMember &&
      s.hardestSolve?.rating &&
      (!hardestClubSolve || s.hardestSolve.rating > hardestClubSolve.rating)
    ) {
      hardestClubSolve = {
        key: s.hardestSolve.key,
        name: s.hardestSolve.name,
        rating: s.hardestSolve.rating,
        handle: c.handle,
        solverRating: c.rating,
      };
    }

    for (let i = 0; i < 24; i++) solveHourCounts[i] += s.hourCounts[i] ?? 0;
    for (let i = 0; i < 12; i++) monthlySolves[i] += s.monthlySolves[i] ?? 0;
    for (const t of s.topTags) tagMap.set(t.tag, (tagMap.get(t.tag) ?? 0) + t.count);
    for (const l of s.topLanguages) langMap.set(l.lang, (langMap.get(l.lang) ?? 0) + l.count);
    if (s.busiestDay) cfDayMap.set(s.busiestDay.day, (cfDayMap.get(s.busiestDay.day) ?? 0) + s.busiestDay.solves);

    // Merge same-member teams per coder first (handles legacy cached summaries where
    // the same teammates competed under multiple team names), then take max across teammates.
    const coderRosterMap = new Map<
      string,
      { members: Map<string, string>; contests: number; solves: number; bestName: string; bestNameContests: number }
    >();
    for (const tm of s.teams) {
      if (tm.contests <= 0) continue;
      const memberMap = new Map<string, string>();
      memberMap.set(c.handle.toLowerCase(), c.handle);
      for (const mate of tm.teammates) {
        const mk = mate.toLowerCase();
        if (!memberMap.has(mk)) memberMap.set(mk, mate);
      }
      const rosterKey =
        memberMap.size > 1
          ? [...memberMap.keys()].sort().join("|")
          : `solo:${c.handle.toLowerCase()}:${tm.teamName.toLowerCase()}`;
      const cur = coderRosterMap.get(rosterKey) ?? {
        members: memberMap,
        contests: 0,
        solves: 0,
        bestName: tm.teamName,
        bestNameContests: -1,
      };
      cur.contests += tm.contests;
      cur.solves += tm.solves;
      if (tm.contests >= cur.bestNameContests) {
        cur.bestName = tm.teamName;
        cur.bestNameContests = tm.contests;
      }
      coderRosterMap.set(rosterKey, cur);
    }
    for (const [rosterKey, cr] of coderRosterMap) {
      const existing = teamMap.get(rosterKey) ?? {
        teamName: cr.bestName,
        members: new Map<string, string>(),
        contests: 0,
        solves: 0,
      };
      for (const [mk, mv] of cr.members) {
        if (!existing.members.has(mk)) existing.members.set(mk, mv);
      }
      if (cr.contests > existing.contests) {
        existing.teamName = cr.bestName;
      }
      existing.contests = Math.max(existing.contests, cr.contests);
      existing.solves = Math.max(existing.solves, cr.solves);
      teamMap.set(rosterKey, existing);
    }

    if (c.batch && s.uniqueSolves > 0) {
      const b = batchMap.get(c.batch) ?? { coders: 0, solves: 0, netRating: 0 };
      b.coders++;
      b.solves += s.uniqueSolves;
      b.netRating += s.ratingDelta ?? 0;
      batchMap.set(c.batch, b);
    }
  }

  const clubFirstTryRate = totalSolves > 0 ? Math.round((totalFirstTrySolves / totalSolves) * 100) : null;
  const clubRankUps = [...rankUpMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([rank, count]) => ({ rank, count }));

  // Compute PSUT Training Twins (all public coders with >= 1 solve) via tag + 24h clock + difficulty similarity
  const twinPool = [...coders.values()].filter((c) => c.isPublicMember && c.summary.uniqueSolves >= 1);
  const fmtAmmanHour = (h: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? "AM" : "PM"}`;
  const tagMaps = twinPool.map((c) => new Map(c.summary.topTags.map((t) => [t.tag, t.count])));
  const tagNorms = tagMaps.map((m) => {
    let n = 0;
    for (const v of m.values()) n += v * v;
    return Math.sqrt(n);
  });
  const clockNorms = twinPool.map((c) => {
    let n = 0;
    for (let h = 0; h < 24; h++) {
      const v = c.summary.hourCounts[h] ?? 0;
      n += v * v;
    }
    return Math.sqrt(n);
  });
  const peakHours = twinPool.map((c) => {
    const hc = c.summary.hourCounts;
    let best = 0;
    for (let i = 1; i < 24; i++) if ((hc[i] ?? 0) > (hc[best] ?? 0)) best = i;
    return best;
  });

  const buildReasons = (i: number, j: number): string[] => {
    const a = twinPool[i];
    const b = twinPool[j];
    const diffA = a.summary.avgSolvedRating ?? a.rating ?? 1000;
    const diffB = b.summary.avgSolvedRating ?? b.rating ?? 1000;
    const sharedTags = a.summary.topTags
      .filter((t) => tagMaps[j].has(t.tag))
      .slice(0, 2)
      .map((t) => `#${t.tag}`);
    const reasons: string[] = [];
    if (sharedTags.length > 0) reasons.push(`Shared ${sharedTags.join(" & ")} DNA`);
    const hourDiff = Math.min(Math.abs(peakHours[i] - peakHours[j]), 24 - Math.abs(peakHours[i] - peakHours[j]));
    if (hourDiff <= 2) reasons.push(`Both peak around ${fmtAmmanHour(peakHours[i])} Amman`);
    if (Math.abs(diffA - diffB) <= 220) reasons.push(`Similar ~${Math.round((diffA + diffB) / 200) * 100} difficulty tier`);
    if (reasons.length === 0) reasons.push("Matching Codeforces grind rhythm");
    return reasons.slice(0, 2);
  };

  type TwinPairRaw = { i: number; j: number; score: number; matchPct: number };
  const topPairs: TwinPairRaw[] = [];
  const bestForIdx = new Map<number, TwinPairRaw>();

  for (let i = 0; i < twinPool.length; i++) {
    const a = twinPool[i];
    const diffA = a.summary.avgSolvedRating ?? a.rating ?? 1000;
    const naTag = tagNorms[i];
    const naClk = clockNorms[i];
    for (let j = i + 1; j < twinPool.length; j++) {
      const b = twinPool[j];
      let tagSim = 0;
      if (naTag > 0 && tagNorms[j] > 0) {
        let dot = 0;
        for (const [k, va] of tagMaps[i]) {
          const vb = tagMaps[j].get(k);
          if (vb) dot += va * vb;
        }
        tagSim = dot / (naTag * tagNorms[j]);
      }
      let clockSim = 0;
      if (naClk > 0 && clockNorms[j] > 0) {
        let dot = 0;
        for (let h = 0; h < 24; h++) dot += (a.summary.hourCounts[h] ?? 0) * (b.summary.hourCounts[h] ?? 0);
        clockSim = dot / (naClk * clockNorms[j]);
      }
      const diffB = b.summary.avgSolvedRating ?? b.rating ?? 1000;
      const diffSim = 1 - Math.min(1, Math.abs(diffA - diffB) / 800);
      const score = tagSim * 0.45 + clockSim * 0.35 + diffSim * 0.2;
      const matchPct = Math.min(99, Math.max(52, Math.round(45 + score * 54)));

      const pair: TwinPairRaw = { i, j, score, matchPct };
      if (topPairs.length < 24 || score > topPairs[topPairs.length - 1].score) {
        topPairs.push(pair);
        topPairs.sort((x, y) => y.score - x.score);
        if (topPairs.length > 24) topPairs.length = 24;
      }
      if (!bestForIdx.has(i) || score > bestForIdx.get(i)!.score) bestForIdx.set(i, pair);
      if (!bestForIdx.has(j) || score > bestForIdx.get(j)!.score) bestForIdx.set(j, pair);
    }
  }

  const usedInClubTwins = new Set<number>();
  const codingTwins: ClubCodingTwin[] = [];
  for (const p of topPairs) {
    if (codingTwins.length >= 3) break;
    if (usedInClubTwins.has(p.i) || usedInClubTwins.has(p.j)) continue;
    usedInClubTwins.add(p.i);
    usedInClubTwins.add(p.j);
    codingTwins.push({
      a: { handle: twinPool[p.i].handle, rating: twinPool[p.i].rating },
      b: { handle: twinPool[p.j].handle, rating: twinPool[p.j].rating },
      matchPct: p.matchPct,
      reasons: buildReasons(p.i, p.j),
    });
  }

  const twinByHandle: Record<string, PersonalCodingTwin> = {};
  for (let i = 0; i < twinPool.length; i++) {
    const best = bestForIdx.get(i);
    if (!best) continue;
    const otherIdx = best.i === i ? best.j : best.i;
    const other = twinPool[otherIdx];
    twinByHandle[twinPool[i].handle.toLowerCase()] = {
      handle: other.handle,
      rating: other.rating,
      matchPct: best.matchPct,
      reasons: buildReasons(best.i, best.j),
    };
  }

  // Aggregate Discord totals across ALL server chatters (linked + unlinked!)
  let discordMessages = 0;
  let discordReactions = 0;
  let discordAttachments = 0;
  let legacyBotCommands = 0;
  const discordHourCounts = Array<number>(24).fill(0);
  const emojiMap = new Map<string, number>();
  const channelMap = new Map<string, number>();
  const discordDayMap = new Map<string, number>();
  const legacyCmdMap = new Map<string, number>();

  for (const d of discordRows) {
    discordMessages += d.messageCount;
    discordReactions += d.reactionsReceived;
    discordAttachments += d.attachmentCount;
    legacyBotCommands += d.legacyBotCommands;
    for (let i = 0; i < 24; i++) discordHourCounts[i] += d.hourCounts?.[i] ?? 0;
    if (d.topEmoji && d.topEmojiCount > 0) emojiMap.set(d.topEmoji, (emojiMap.get(d.topEmoji) ?? 0) + d.topEmojiCount);
    for (const [ch, cnt] of Object.entries(d.channelCounts ?? {})) channelMap.set(ch, (channelMap.get(ch) ?? 0) + cnt);
    for (const [day, cnt] of Object.entries(d.dayCounts ?? {})) discordDayMap.set(day, (discordDayMap.get(day) ?? 0) + cnt);
    for (const lc of d.legacyBotTopCommands ?? []) legacyCmdMap.set(lc.cmd, (legacyCmdMap.get(lc.cmd) ?? 0) + lc.count);
  }

  let busiestCfDay: ClubWrappedPayload["busiestCfDay"] = null;
  for (const [day, count] of cfDayMap) {
    if (!busiestCfDay || count > busiestCfDay.solves) busiestCfDay = { day, solves: count };
  }
  let busiestDiscordDay: ClubWrappedPayload["busiestDiscordDay"] = null;
  for (const [day, count] of discordDayMap) {
    if (!busiestDiscordDay || count > busiestDiscordDay.messages) busiestDiscordDay = { day, messages: count };
  }

  const topTeams = [...teamMap.values()]
    .map((t) => ({
      teamName: t.teamName,
      members: [...t.members.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
      contests: t.contests,
      solves: t.solves,
    }))
    .sort((a, b) => b.contests - a.contests || b.solves - a.solves);

  const batchWars: ClubBatchRow[] = [...batchMap.entries()]
    .map(([batch, b]) => ({
      batch,
      coders: b.coders,
      solves: b.solves,
      avgSolves: Math.round(b.solves / Math.max(1, b.coders)),
      netRating: b.netRating,
    }))
    .sort((a, b) => b.solves - a.solves);

  // -------------------------------------------------------------------------
  // PXL CHAMPIONS OF THE YEAR (4 Wings, Top 3 Podiums each!)
  // -------------------------------------------------------------------------
  const publicCoders = [...coders.values()].filter((c) => c.isPublicMember);
  const champions: ClubChampionCategory[] = [];

  const pushCat = (cat: ClubChampionCategory) => {
    if (cat.podium.length > 0) champions.push(cat);
  };

  // Wing 1: Codeforces & Solving
  pushCat({
    id: "cf-volume",
    wing: "cf",
    title: "THE MACHINE",
    subtitle: "Most unique problems solved",
    icon: "⚡",
    podium: makePodium(publicCoders, (c) => c.summary.uniqueSolves, (c, rank) => ({
      rank,
      handle: c.handle,
      name: c.name,
      rating: c.rating,
      value: `${c.summary.uniqueSolves} ACs`,
      detail: `${c.summary.activeDays} active days`,
    })),
  });

  pushCat({
    id: "cf-glowup",
    wing: "cf",
    title: "BIGGEST GLOW-UP",
    subtitle: "Highest net CF rating gain",
    icon: "▲",
    podium: makePodium(publicCoders, (c) => c.summary.ratingDelta ?? 0, (c, rank) => ({
      rank,
      handle: c.handle,
      name: c.name,
      rating: c.rating,
      value: `+${c.summary.ratingDelta}`,
      detail: `${c.summary.ratingStart} → ${c.summary.ratingEnd}`,
    })),
  });

  pushCat({
    id: "cf-hardest",
    wing: "cf",
    title: "DRAGON SLAYER",
    subtitle: "Hardest problem crushed",
    icon: "🐉",
    podium: makePodium(publicCoders, (c) => c.summary.hardestSolve?.rating ?? 0, (c, rank) => ({
      rank,
      handle: c.handle,
      name: c.name,
      rating: c.rating,
      value: `${c.summary.hardestSolve!.rating}`,
      detail: c.summary.hardestSolve!.name,
    })),
  });

  pushCat({
    id: "cf-persistent",
    wing: "cf",
    title: "IRON WILL",
    subtitle: "Most WAs before finally getting AC",
    icon: "🛡",
    podium: makePodium(publicCoders, (c) => c.summary.mostPersistent?.wrongAttempts ?? 0, (c, rank) => ({
      rank,
      handle: c.handle,
      name: c.name,
      rating: c.rating,
      value: `${c.summary.mostPersistent!.wrongAttempts} tries`,
      detail: c.summary.mostPersistent!.name,
    })),
  });

  pushCat({
    id: "cf-sniper",
    wing: "cf",
    title: "FIRST-TRY SNIPER",
    subtitle: "Highest 1st-try AC % (min 40 solves)",
    icon: "🎯",
    podium: makePodium(
      publicCoders.filter((c) => c.summary.uniqueSolves >= 40),
      (c) => c.summary.firstTryRate,
      (c, rank) => ({
        rank,
        handle: c.handle,
        name: c.name,
        rating: c.rating,
        value: `${c.summary.firstTryRate}%`,
        detail: `${c.summary.firstTrySolves}/${c.summary.uniqueSolves} on try #1`,
      }),
    ),
  });

  pushCat({
    id: "cf-streak",
    wing: "cf",
    title: "UNBREAKABLE",
    subtitle: "Longest consecutive solve streak",
    icon: "🔥",
    podium: makePodium(publicCoders, (c) => c.summary.longestStreak, (c, rank) => ({
      rank,
      handle: c.handle,
      name: c.name,
      rating: c.rating,
      value: `${c.summary.longestStreak} days`,
      detail: `${c.summary.activeDays} total active days`,
    })),
  });

  // Wing 2: PXL Arena
  const publicMember = (id: string) => {
    const m = memberById.get(id);
    return m && !m.hidden && m.cfHandle ? m : null;
  };

  pushCat({
    id: "arena-gp",
    wing: "arena",
    title: "GP ROYALTY",
    subtitle: "Most GIT GUD points earned",
    icon: "★",
    podium: makePodium(
      questRows.filter((q) => publicMember(q.userId)),
      (q) => q.gp,
      (q, rank) => {
        const m = publicMember(q.userId)!;
        return { rank, handle: m.cfHandle!, name: m.name, rating: m.cfRating, value: `${q.gp} GP`, detail: `${q.solved} quests solved` };
      },
    ),
  });

  pushCat({
    id: "arena-duels",
    wing: "arena",
    title: "ARENA GLADIATOR",
    subtitle: "Most 1v1 Duel wins",
    icon: "⚔",
    podium: makePodium(
      duelWinRows.filter((d) => d.winnerId && publicMember(d.winnerId)),
      (d) => d.c,
      (d, rank) => {
        const m = publicMember(d.winnerId!)!;
        return { rank, handle: m.cfHandle!, name: m.name, rating: m.cfRating, value: `${d.c} wins`, detail: `${m.duelRating} Duel Elo` };
      },
    ),
  });

  pushCat({
    id: "arena-fb",
    wing: "arena",
    title: "MIDNIGHT SNIPER",
    subtitle: "Most Daily Gud First Bloods",
    icon: "🩸",
    podium: makePodium(
      [...dailyFbRows].filter((r) => publicMember(r.user_id)),
      (r) => Number(r.c),
      (r, rank) => {
        const m = publicMember(r.user_id)!;
        return { rank, handle: m.cfHandle!, name: m.name, rating: m.cfRating, value: `${r.c} FBs`, detail: "First to AC after midnight" };
      },
    ),
  });

  pushCat({
    id: "arena-hiit",
    wing: "arena",
    title: "MOON DODGER",
    subtitle: "Most HIIT daily problems solved",
    icon: "🌙",
    podium: makePodium(
      hiitAggRows.filter((h) => publicMember(h.userId)),
      (h) => h.c,
      (h, rank) => {
        const m = publicMember(h.userId)!;
        return { rank, handle: m.cfHandle!, name: m.name, rating: m.cfRating, value: `${h.c} days`, detail: "HIIT consistency" };
      },
    ),
  });

  pushCat({
    id: "arena-ide",
    wing: "arena",
    title: "COMPILER ABUSER",
    subtitle: "Most PXL IDE code runs",
    icon: "💻",
    podium: makePodium(
      ideAggRows.filter((r) => publicMember(r.userId)),
      (r) => r.runs,
      (r, rank) => {
        const m = publicMember(r.userId)!;
        return { rank, handle: m.cfHandle!, name: m.name, rating: m.cfRating, value: `${r.runs} runs`, detail: `${(Number(r.ms) / 1000).toFixed(1)}s CPU time` };
      },
    ),
  });

  // Wing 3: Discord Community
  const discordEligible = discordRows.filter((d) => {
    const m = memberByDiscord.get(d.discordId);
    return !m || !m.hidden;
  });

  const discordEntry = (d: (typeof discordRows)[number], rank: 1 | 2 | 3, value: string, detail: string, url?: string | null): ClubChampionEntry => {
    const m = memberByDiscord.get(d.discordId);
    return {
      rank,
      handle: m?.cfHandle ?? null,
      name: m?.name ?? d.username,
      rating: m?.cfRating ?? null,
      value,
      detail,
      url: url ?? null,
    };
  };

  pushCat({
    id: "discord-voice",
    wing: "discord",
    title: "VOICE OF PSUT",
    subtitle: "Most messages in PSUT Discord",
    icon: "💬",
    podium: makePodium(discordEligible, (d) => d.messageCount, (d, rank) =>
      discordEntry(d, rank, `${d.messageCount.toLocaleString()} msgs`, `${d.activeDays} active days`),
    ),
  });

  pushCat({
    id: "discord-helper",
    wing: "discord",
    title: "THE 24/7 TA",
    subtitle: "Most helpful in #cp-help & training",
    icon: "🛟",
    podium: makePodium(discordEligible, (d) => d.helpChannelMessages, (d, rank) =>
      discordEntry(d, rank, `${d.helpChannelMessages} help msgs`, "Unblocking PSUT coders"),
    ),
  });

  pushCat({
    id: "discord-hype",
    wing: "discord",
    title: "HYPE MAGNET",
    subtitle: "Most reactions earned",
    icon: "✨",
    podium: makePodium(discordEligible, (d) => d.reactionsReceived, (d, rank) =>
      discordEntry(d, rank, `${d.reactionsReceived} reacts`, d.topEmoji ? `Fav emoji: ${d.topEmoji}` : "Crowd favorite"),
    ),
  });

  pushCat({
    id: "discord-banger",
    wing: "discord",
    title: "BANGER OF THE YEAR",
    subtitle: "Single most-reacted message",
    icon: "💥",
    podium: makePodium(discordEligible, (d) => d.topMessageReactions, (d, rank) =>
      discordEntry(d, rank, `${d.topMessageReactions} reacts`, d.topMessageChannel ? `in #${d.topMessageChannel}` : "Jump to message", d.topMessageUrl),
    ),
  });

  pushCat({
    id: "discord-tle",
    wing: "discord",
    title: "LEGACY BOT LEGEND",
    subtitle: "Most commands in the old TLE bot era",
    icon: "📼",
    podium: makePodium(discordEligible, (d) => d.legacyBotCommands, (d, rank) =>
      discordEntry(d, rank, `${d.legacyBotCommands} cmds`, d.legacyBotNogudCount ? `${d.legacyBotNogudCount}× ;nogud` : "True OG"),
    ),
  });
  const buildCmdFamilyPodium = (names: readonly string[], minCount: number, unit: string, detail: string) => {
    const scored = discordEligible
      .map((d) => {
        const cmds = d.botDetails?.commands;
        if (!cmds) return { d, count: 0 };
        let count = 0;
        for (const n of names) count += cmds[n] ?? 0;
        return { d, count };
      })
      .filter((x) => x.count >= minCount);
    return makePodium(
      scored,
      (x) => x.count,
      (x, rank) => discordEntry(x.d, rank, `${x.count} ${unit}`, detail),
    );
  };
  pushCat({
    id: "discord-plot",
    wing: "discord",
    title: "GRAPH ADDICT",
    subtitle: "Most ;plot / ;gitgudplot / ;ggplot graphs",
    icon: "📊",
    podium: buildCmdFamilyPodium(["plot", "gitgudplot", "ggplot"], 3, "graphs", "Certified chart watcher"),
  });
  pushCat({
    id: "discord-vc",
    wing: "discord",
    title: "OG VC & MASHUP GRINDER",
    subtitle: "Most ;vc / ;ratedvc / ;mashup / ;teamrate cmds",
    icon: "⏱",
    podium: buildCmdFamilyPodium(
      ["vc", "ratedvc", "mashup", "teamrate", "vcperformance", "vcrating", "vcratings"],
      3,
      "cmds",
      "Virtual contest specialist",
    ),
  });
  pushCat({
    id: "discord-og-duel",
    wing: "discord",
    title: "OG BOT DUELIST",
    subtitle: "Most ;duel / ;fair_duel / ;relay / ;bracket cmds",
    icon: "⚔️",
    podium: buildCmdFamilyPodium(["duel", "fair_duel", "relay", "bracket"], 3, "duels", "Before Arena 1v1s existed"),
  });
  pushCat({
    id: "discord-unfinished",
    wing: "discord",
    title: "UNFINISHED BUSINESS",
    subtitle: "Most ;upsolve / ;retry / ;fullsolve / ;todo checks",
    icon: "🔄",
    podium: buildCmdFamilyPodium(["upsolve", "retry", "fullsolve", "todo"], 3, "checks", "No problem left behind"),
  });
  pushCat({
    id: "discord-petfluencer",
    wing: "discord",
    title: "PETFLUENCER OF THE YEAR",
    subtitle: "Most pet photos & videos dropped in #pets",
    icon: "🐾",
    podium: makePodium(discordEligible, (d) => d.botDetails?.petPosts ?? 0, (d, rank) =>
      discordEntry(d, rank, `${d.botDetails?.petPosts ?? 0} posts`, `${d.botDetails?.petReactionsReceived ?? 0} awws received`),
    ),
  });
  pushCat({
    id: "discord-pet-awws",
    wing: "discord",
    title: "HIGHEST AWW / POST",
    subtitle: "Most reactions per #pets post (min 3 posts)",
    icon: "🥺",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.petPosts ?? 0) >= 3),
      (d) => Math.round(((d.botDetails?.petReactionsReceived ?? 0) / Math.max(1, d.botDetails?.petPosts ?? 1)) * 10) / 10,
      (d, rank) => {
        const avg = Math.round(((d.botDetails?.petReactionsReceived ?? 0) / Math.max(1, d.botDetails?.petPosts ?? 1)) * 10) / 10;
        return discordEntry(d, rank, `${avg} awws/post`, `${d.botDetails?.petPosts ?? 0} pet drops`);
      },
    ),
  });
  pushCat({
    id: "discord-pet-hype",
    wing: "discord",
    title: "PET HYPE SQUAD",
    subtitle: "Most awws & cheerleading comments in #pets",
    icon: "🫶",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.petHypeComments ?? 0) >= 3),
      (d) => d.botDetails?.petHypeComments ?? 0,
      (d, rank) =>
        discordEntry(d, rank, `${d.botDetails?.petHypeComments ?? 0} hype msgs`, "Official #pets cheerleader"),
    ),
  });
  pushCat({
    id: "discord-laugh-officer",
    wing: "discord",
    title: "CHIEF LAUGH OFFICER",
    subtitle: "Kept PSUT Discord laughing the most",
    icon: "😂",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.chatVibes?.laughs ?? 0) >= 10),
      (d) => d.botDetails?.chatVibes?.laughs ?? 0,
      (d, rank) =>
        discordEntry(d, rank, `${d.botDetails?.chatVibes?.laughs ?? 0} laughs`, "Comedy gold"),
    ),
  });
  pushCat({
    id: "discord-code-dropper",
    wing: "discord",
    title: "CODE DROPPER",
    subtitle: "Most code blocks shared in Discord chat",
    icon: "💻",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.chatVibes?.codeBlocks ?? 0) >= 3),
      (d) => d.botDetails?.chatVibes?.codeBlocks ?? 0,
      (d, rank) =>
        discordEntry(d, rank, `${d.botDetails?.chatVibes?.codeBlocks ?? 0} snippets`, "Shipped ``` straight to chat"),
    ),
  });
  pushCat({
    id: "discord-novelist",
    wing: "discord",
    title: "NOVELIST OF THE YEAR",
    subtitle: "Most words typed across PSUT Discord",
    icon: "📖",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.chatVibes?.wordCount ?? 0) >= 500),
      (d) => d.botDetails?.chatVibes?.wordCount ?? 0,
      (d, rank) => {
        const words = d.botDetails?.chatVibes?.wordCount ?? 0;
        const pct = Math.max(1, Math.round((words / 50_000) * 100));
        return discordEntry(d, rank, `${words.toLocaleString()} words`, pct >= 100 ? `~${(words / 50_000).toFixed(1)} novels!` : `${pct}% of a full novel`);
      },
    ),
  });
  pushCat({
    id: "discord-caps-commander",
    wing: "discord",
    title: "CAPS LOCK COMMANDER",
    subtitle: "Most ALL-CAPS hype shouts in chat",
    icon: "📣",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.chatVibes?.allCapsHype ?? 0) >= 5),
      (d) => d.botDetails?.chatVibes?.allCapsHype ?? 0,
      (d, rank) =>
        discordEntry(d, rank, `${d.botDetails?.chatVibes?.allCapsHype ?? 0} shouts`, "Volume permanently at 11"),
    ),
  });
  pushCat({
    id: "discord-caffeine",
    wing: "discord",
    title: "CAFFEINE & 3 AM PHILOSOPHER",
    subtitle: "Most coffee, sleep & late-night grind mentions",
    icon: "☕",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.chatVibes?.caffeineTalk ?? 0) >= 3),
      (d) => d.botDetails?.chatVibes?.caffeineTalk ?? 0,
      (d, rank) =>
        discordEntry(d, rank, `${d.botDetails?.chatVibes?.caffeineTalk ?? 0} mentions`, "Fueled by espresso & O(N log N)"),
    ),
  });
  pushCat({
    id: "discord-test2-therapy",
    wing: "discord",
    title: "TEST-2 THERAPY REGULAR",
    subtitle: "Most WA / TLE / pretest vents in Discord",
    icon: "🔥",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.chatVibes?.waRants ?? 0) >= 3),
      (d) => d.botDetails?.chatVibes?.waRants ?? 0,
      (d, rank) =>
        discordEntry(
          d,
          rank,
          `${d.botDetails?.chatVibes?.waRants ?? 0} vents`,
          `${d.botDetails?.chatVibes?.acHype ?? 0} AC celebrations`,
        ),
    ),
  });
  pushCat({
    id: "discord-gg-ambassador",
    wing: "discord",
    title: "GOOD GAME AMBASSADOR",
    subtitle: "Most gg / wp sportsmanship moments",
    icon: "🤝",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.chatVibes?.ggCount ?? 0) >= 3),
      (d) => d.botDetails?.chatVibes?.ggCount ?? 0,
      (d, rank) =>
        discordEntry(d, rank, `${d.botDetails?.chatVibes?.ggCount ?? 0}× gg`, "Certified good sport"),
    ),
  });
  pushCat({
    id: "discord-curious",
    wing: "discord",
    title: "MOST CURIOUS MIND",
    subtitle: "Asked the most questions across the server",
    icon: "❓",
    podium: makePodium(
      discordEligible.filter((d) => (d.botDetails?.chatVibes?.questions ?? 0) >= 10),
      (d) => d.botDetails?.chatVibes?.questions ?? 0,
      (d, rank) =>
        discordEntry(d, rank, `${d.botDetails?.chatVibes?.questions ?? 0} questions`, "Never afraid to ask why"),
    ),
  });
  pushCat({
    id: "discord-prizes",
    wing: "discord",
    title: "CHIEF PRIZE INSPECTOR",
    subtitle: "Asked ;where for the prizes the most",
    icon: "🏆",
    podium: makePodium(discordEligible, (d) => d.botDetails?.commands.where ?? 0, (d, rank) =>
      discordEntry(d, rank, `${d.botDetails?.commands.where ?? 0}× ;where`, "Where are the prizes?!"),
    ),
  });
  pushCat({
    id: "discord-oracle",
    wing: "discord",
    title: "MOST INDECISIVE",
    subtitle: "Outsourced life choices to ;ask & ;no",
    icon: "🔮",
    podium: makePodium(
      discordEligible,
      (d) => (d.botDetails?.commands.ask ?? 0) + (d.botDetails?.commands.no ?? 0),
      (d, rank) =>
        discordEntry(
          d,
          rank,
          `${(d.botDetails?.commands.ask ?? 0) + (d.botDetails?.commands.no ?? 0)}× oracle`,
          `${d.botDetails?.commands.ask ?? 0} ;ask · ${d.botDetails?.commands.no ?? 0} ;no`,
        ),
    ),
  });
  pushCat({
    id: "discord-stalker",
    wing: "discord",
    title: "TOP STALKER",
    subtitle: "Most ;stalk lookups on the TLE bot",
    icon: "👀",
    podium: makePodium(discordEligible, (d) => d.botDetails?.commands.stalk ?? 0, (d, rank) =>
      discordEntry(d, rank, `${d.botDetails?.commands.stalk ?? 0}× ;stalk`, d.botDetails?.selfStalks ? `${d.botDetails.selfStalks}× self-stalks` : "Keeping tabs"),
    ),
  });
  pushCat({
    id: "discord-board-hawk",
    wing: "discord",
    title: "LEADERBOARD HAWK",
    subtitle: "Most ;dgg / ;wgg / ;mgg / ;*fair checks",
    icon: "📊",
    podium: makePodium(discordEligible, (d) => (d.botDetails ? leaderboardChecksCount(d.botDetails) : 0), (d, rank) =>
      discordEntry(d, rank, `${d.botDetails ? leaderboardChecksCount(d.botDetails) : 0} checks`, "Refreshing the boards"),
    ),
  });
  pushCat({
    id: "discord-pxl-fan",
    wing: "discord",
    title: "PXL'S #1 FAN",
    subtitle: "Most ChristmasFarewell & ;pxl interactions",
    icon: "🎄",
    podium: makePodium(discordEligible, (d) => d.botDetails?.categories.farewell ?? 0, (d, rank) =>
      discordEntry(
        d,
        rank,
        `${d.botDetails?.categories.farewell ?? 0} cmds`,
        d.botDetails?.pxlStayBribes ? `${d.botDetails.pxlStayBribes}× ;stay bribes` : "Signed the card",
      ),
    ),
  });
  pushCat({
    id: "discord-slacker-police",
    wing: "discord",
    title: "SLACKER POLICE",
    subtitle: "Ran ;slackers to keep everyone honest",
    icon: "🚨",
    podium: makePodium(discordEligible, (d) => d.botDetails?.commands.slackers ?? 0, (d, rank) =>
      discordEntry(d, rank, `${d.botDetails?.commands.slackers ?? 0}× ;slackers`, "Training patrol"),
    ),
  });

  // Build rich Club Bot + #pets summary across all Discord rows
  const botAndPets = buildClubBotAndPetsSummary(
    discordRows.map((d) => {
      const linked = memberByDiscord.get(d.discordId);
      const isHidden = Boolean(linked?.hidden);
      return {
        discordId: d.discordId,
        username: d.username,
        handle: isHidden ? null : (linked?.cfHandle ?? null),
        isHidden,
        details: d.botDetails ?? null,
      };
    }),
  );

  // Wing 4: Mentorship & Impact
  const impactScore = new Map<string, { lectures: number; trainees: number }>();
  for (const l of lectureAggRows) {
    if (!l.authorId || !publicMember(l.authorId)) continue;
    const e = impactScore.get(l.authorId) ?? { lectures: 0, trainees: 0 };
    e.lectures += l.c;
    impactScore.set(l.authorId, e);
  }
  for (const c of coachPairRows) {
    if (!c.coachId || !publicMember(c.coachId)) continue;
    const e = impactScore.get(c.coachId) ?? { lectures: 0, trainees: 0 };
    e.trainees += c.c;
    impactScore.set(c.coachId, e);
  }

  pushCat({
    id: "impact-sensei",
    wing: "impact",
    title: "SENSEI OF THE YEAR",
    subtitle: "Lectures taught & trainees coached",
    icon: "🎓",
    podium: makePodium([...impactScore.entries()], ([, v]) => v.lectures * 2 + v.trainees * 3, ([uid, v], rank) => {
      const m = publicMember(uid)!;
      const parts = [];
      if (v.lectures) parts.push(`${v.lectures} lecture${v.lectures === 1 ? "" : "s"}`);
      if (v.trainees) parts.push(`${v.trainees} trainee${v.trainees === 1 ? "" : "s"}`);
      return { rank, handle: m.cfHandle!, name: m.name, rating: m.cfRating, value: parts.join(" · "), detail: "Lifting the chapter" };
    }),
  });

  // Total coaching study hours & IDE seconds
  let totalCoachMin = 0;
  for (const s of coachSessionRows) {
    if (s.endedAt) totalCoachMin += Math.min(360, Math.max(1, Math.round((s.endedAt.getTime() - s.startedAt.getTime()) / 60_000)));
  }

  const totalIdeRuns = ideAggRows.reduce((s, r) => s + r.runs, 0);
  const totalIdeCpuSec = Math.round(ideAggRows.reduce((s, r) => s + Number(r.ms), 0) / 1000);
  const totalQuestsSolved = questRows.reduce((s, q) => s + q.solved, 0);
  const totalDailyFirstBloods = [...dailyFbRows].reduce((s, r) => s + Number(r.c), 0);
  const totalHiitSolves = hiitAggRows.reduce((s, h) => s + h.c, 0);
  const totalLecturesTaught = lectureAggRows.reduce((s, l) => s + l.c, 0);

  // TLE Eliminators CP-31 sheet progress across the club this year
  const cp31YearRows = await db
    .select({ userId: solves.userId, key: solves.problemKey })
    .from(solves)
    .where(and(gte(solves.solvedAt, start), lt(solves.solvedAt, end), inArray(solves.problemKey, SHEET_KEYS)));

  let cp31: ClubCp31Summary | null = null;
  if (cp31YearRows.length > 0) {
    const uniqueKeys = new Set<string>();
    const activeUsers = new Set<string>();
    const solvesByRating = new Map<number, number>();
    const uniqueByRating = new Map<number, Set<string>>();
    const userSolvedCounts = new Map<string, number>();

    for (const row of cp31YearRows) {
      const r = SHEET_RATING_BY_KEY.get(row.key);
      if (!r) continue;
      uniqueKeys.add(row.key);
      activeUsers.add(row.userId);
      solvesByRating.set(r, (solvesByRating.get(r) ?? 0) + 1);
      let set = uniqueByRating.get(r);
      if (!set) {
        set = new Set<string>();
        uniqueByRating.set(r, set);
      }
      set.add(row.key);
      if (publicMember(row.userId)) {
        userSolvedCounts.set(row.userId, (userSolvedCounts.get(row.userId) ?? 0) + 1);
      }
    }

    const topGrinders = [...userSolvedCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([uid, solved]) => {
        const m = publicMember(uid)!;
        return { handle: m.cfHandle!, rating: m.cfRating, solved };
      });

    cp31 = {
      totalSolves: cp31YearRows.length,
      uniqueProblemsSolved: uniqueKeys.size,
      totalSheetProblems: SHEET_PROBLEMS.length,
      activeGrinders: activeUsers.size,
      byRating: SHEET_RATINGS.map((rating) => ({
        rating,
        solves: solvesByRating.get(rating) ?? 0,
        uniqueCovered: uniqueByRating.get(rating)?.size ?? 0,
        total: TLE_SHEET[rating].length,
      })),
      topGrinders,
    };

    if (topGrinders.length > 0) {
      pushCat({
        id: "cf-cp31",
        wing: "cf",
        title: "CP-31 SHEET GRINDER",
        subtitle: "Most TLE CP-31 sheet problems solved",
        icon: "📚",
        podium: topGrinders.map((g, idx) => ({
          rank: (idx + 1) as 1 | 2 | 3,
          handle: g.handle,
          name: g.handle,
          rating: g.rating,
          value: `${g.solved} CP-31`,
          detail: "TLE Eliminators sheet",
        })),
      });
    }
  }

  const payload: ClubWrappedPayload = {
    year,
    totals: {
      totalCoders: coders.size,
      arenaMembers: arenaMembersCount,
      rosterHandles: rosterHandlesCount,
      totalSolves,
      totalSubmissions,
      netRatingDelta,
      ratedContestsEntered,
      uniqueTeams: teamMap.size,
      totalDuels: duelCountRow[0]?.c ?? 0,
      totalQuestsSolved,
      totalDailyFirstBloods,
      totalHiitSolves,
      totalIdeRuns,
      totalIdeCpuSec,
      totalLecturesTaught,
      totalCoachHours: Math.round(totalCoachMin / 60),
      discordMessages,
      discordChatters: discordRows.filter((d) => d.messageCount > 0 || d.legacyBotCommands > 0).length,
      discordReactions,
      discordAttachments,
      legacyBotCommands,
    },
    solveHourCounts,
    discordHourCounts,
    monthlySolves,
    busiestCfDay,
    busiestDiscordDay,
    topTags: [...tagMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([tag, count]) => ({ tag, count })),
    topLanguages: [...langMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([lang, count]) => ({ lang, count })),
    topEmojis: [...emojiMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([emoji, count]) => ({ emoji, count })),
    topChannels: [...channelMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, count]) => ({ name, count })),
    legacyBotTopCommands: [...legacyCmdMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([cmd, count]) => ({ cmd, count })),
    topTeams,
    batchWars,
    champions,
    verdictTotals,
    ratingBuckets,
    modeTotals,
    clubFirstTryRate,
    clubRankUps,
    hardestClubSolve,
    codingTwins,
    twinByHandle,
    cp31,
    botAndPets,
    builtAt: new Date().toISOString(),
  };

  await db
    .insert(wrappedEditions)
    .values({ year, status: "draft", clubSnapshot: payload, clubBuiltAt: startedAt })
    .onConflictDoUpdate({
      target: wrappedEditions.year,
      set: { clubSnapshot: payload, clubBuiltAt: startedAt },
    });

  if (opts?.bustCache !== false) bustTag("wrapped");
  return payload;
}

// ---------------------------------------------------------------------------
// Automatic Inclusion & Freshness (zero-admin-intervention updates)
// ---------------------------------------------------------------------------

function clubDirtyKey(year: number) {
  return `wrapped:club-dirty:${year}`;
}

/** Stamp the dirty timestamp so any rebuild started before `now` knows to run again (race-free). */
export async function markClubWrappedDirty(year: number) {
  await setKv(clubDirtyKey(year), String(Date.now()));
}

/** Fast O(1) staleness check for hot public routes (1 PK lookup in `kv`). */
async function isClubDirtyKv(edition: {
  year: number;
  status: WrappedEditionStatus;
  clubSnapshot: ClubWrappedPayload | null;
  clubBuiltAt: Date | null;
}): Promise<boolean> {
  if (edition.status === "archived") return false;
  if (!edition.clubSnapshot || !edition.clubBuiltAt) return edition.status === "live";
  const dirty = await getKv(clubDirtyKey(edition.year));
  return Number(dirty ?? 0) > edition.clubBuiltAt.getTime();
}

/** Full safety-net staleness check run by the 30-min cron (catches any missed mutations). */
async function isClubWrappedStaleForCron(edition: {
  year: number;
  status: WrappedEditionStatus;
  clubSnapshot: ClubWrappedPayload | null;
  clubBuiltAt: Date | null;
}): Promise<boolean> {
  if (await isClubDirtyKv(edition)) return true;
  if (edition.status === "archived" || !edition.clubBuiltAt) return false;

  const [memberMaxRow, rosterMaxRow] = await Promise.all([
    db
      .select({
        verifiedAt: sql<string | null>`max(${users.cfVerifiedAt})`,
        linkedAt: sql<string | null>`max(${users.discordLinkedAt})`,
      })
      .from(users)
      .where(and(isNotNull(users.cfHandleLower), eq(users.banned, false), isNull(users.testExpiresAt))),
    db
      .select({ syncedAt: sql<string | null>`max(${wrappedCfRoster.syncedAt})` })
      .from(wrappedCfRoster)
      .where(and(eq(wrappedCfRoster.year, edition.year), isNull(wrappedCfRoster.syncError))),
  ]);

  const builtMs = edition.clubBuiltAt.getTime();
  const latestMemberMs = Math.max(
    memberMaxRow[0]?.verifiedAt ? new Date(memberMaxRow[0].verifiedAt).getTime() : 0,
    memberMaxRow[0]?.linkedAt ? new Date(memberMaxRow[0].linkedAt).getTime() : 0,
  );
  const latestRosterMs = rosterMaxRow[0]?.syncedAt ? new Date(rosterMaxRow[0].syncedAt).getTime() : 0;
  return latestMemberMs > builtMs || latestRosterMs > builtMs;
}

/** Rebuild Club Wrapped under a short lock so concurrent signups/page loads don't stampede. */
export async function rebuildClubWrappedDebounced(
  year: number,
  opts?: { bustCache?: boolean },
): Promise<ClubWrappedPayload | null> {
  const lockKey = `wrapped:club-rebuild:${year}`;
  if (!(await tryLock(lockKey, 15_000))) return null;
  try {
    return await buildClubWrapped(year, opts);
  } finally {
    await unlock(lockKey);
  }
}

/**
 * Return an up-to-date Club Wrapped snapshot for `edition`, automatically rebuilding
 * when a mutation stamped the dirty timestamp after `clubBuiltAt`.
 * Archived editions remain frozen read-only snapshots.
 */
export async function getFreshClubWrapped(
  edition: typeof wrappedEditions.$inferSelect,
): Promise<ClubWrappedPayload | null> {
  if (edition.status === "archived") return edition.clubSnapshot;
  if (!edition.clubSnapshot && edition.status !== "live") return null;

  if (await isClubDirtyKv(edition)) {
    const fresh = await rebuildClubWrappedDebounced(edition.year, { bustCache: false });
    if (fresh) return fresh;
  }
  return edition.clubSnapshot;
}

/**
 * Automatically include a newly verified Arena member in all active (live / draft)
 * Wrapped editions: fetches their CF history once, syncs deep stats for all active years,
 * refreshes Club Wrapped, and pre-builds their Personal Wrapped snapshot.
 */
export async function syncNewMemberIntoWrapped(userId: string): Promise<void> {
  const [u] = await db
    .select({
      id: users.id,
      cfHandle: users.cfHandle,
      cfHandleLower: users.cfHandleLower,
      batch: users.batch,
      banned: users.banned,
      testExpiresAt: users.testExpiresAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!u || !u.cfHandle || !u.cfHandleLower || u.banned || u.testExpiresAt) return;

  const editions = await db
    .select()
    .from(wrappedEditions)
    .where(inArray(wrappedEditions.status, ["live", "draft"]));
  if (editions.length === 0) return;

  // Fetch Codeforces history once and summarize across all active edition years in memory.
  const summaries = await ensureHandleCfSummariesForYears(
    editions.map((e) => e.year),
    u.cfHandle,
    { isExtra: false, batch: u.batch },
  );

  for (const ed of editions) {
    if (!summaries.has(ed.year)) {
      // CF was unreachable right now: queue the handle so the periodic cron sync picks it up automatically.
      await db
        .insert(wrappedCfRoster)
        .values({
          year: ed.year,
          handle: u.cfHandle,
          handleLower: u.cfHandleLower,
          isExtra: false,
          batch: u.batch,
        })
        .onConflictDoUpdate({
          target: [wrappedCfRoster.year, wrappedCfRoster.handleLower],
          set: {
            handle: u.cfHandle,
            isExtra: false,
            ...(u.batch != null ? { batch: u.batch } : {}),
          },
        });
    }

    if (ed.status === "live" || ed.clubBuiltAt !== null) {
      await markClubWrappedDirty(ed.year);
      await rebuildClubWrappedDebounced(ed.year);
    }

    await getOrBuildPersonalWrapped(ed.year, u.id, { forceRebuild: true, allowOnDemandCf: false });
  }
}

/**
 * Refresh active Wrapped editions when an Arena member links/unlinks Discord
 * or changes their batch / visibility settings.
 */
export async function onMemberWrappedProfileChanged(userId: string): Promise<void> {
  const [u] = await db
    .select({
      cfHandleLower: users.cfHandleLower,
      batch: users.batch,
      banned: users.banned,
      testExpiresAt: users.testExpiresAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!u || u.banned || u.testExpiresAt) return;

  const editions = await db
    .select()
    .from(wrappedEditions)
    .where(inArray(wrappedEditions.status, ["live", "draft"]));
  if (editions.length === 0) return;

  if (u.cfHandleLower && u.batch != null) {
    await db
      .update(wrappedCfRoster)
      .set({ batch: u.batch })
      .where(
        and(
          inArray(
            wrappedCfRoster.year,
            editions.map((e) => e.year),
          ),
          eq(wrappedCfRoster.handleLower, u.cfHandleLower),
        ),
      );
  }

  for (const ed of editions) {
    if (ed.status === "live" || ed.clubBuiltAt !== null) {
      await markClubWrappedDirty(ed.year);
      await rebuildClubWrappedDebounced(ed.year);
    }
  }
}

/**
 * Background safety-net called from /api/cron/sync: ensures every verified Arena
 * member is queued & deep-synced for active Wrapped editions, retries stale transient
 * CF errors, and keeps Club Wrapped fresh without any admin intervention.
 */
export async function autoSyncActiveWrapped(opts?: { maxHandles?: number; until?: number }): Promise<void> {
  const editions = await db
    .select()
    .from(wrappedEditions)
    .where(
      or(
        eq(wrappedEditions.status, "live"),
        and(eq(wrappedEditions.status, "draft"), isNotNull(wrappedEditions.clubBuiltAt)),
      ),
    );
  if (editions.length === 0) return;

  const maxHandles = Math.min(10, Math.max(1, opts?.maxHandles ?? 4));
  const until = opts?.until ?? Number.POSITIVE_INFINITY;

  for (const ed of editions) {
    if (Date.now() >= until) break;
    await seedArenaMembersIntoRoster(ed.year);
    await resetStaleTransientCfErrors(ed.year);

    const [{ pending }] = await db
      .select({ pending: sql<number>`count(*)::int` })
      .from(wrappedCfRoster)
      .where(and(eq(wrappedCfRoster.year, ed.year), isNull(wrappedCfRoster.syncedAt)));

    let syncedAny = false;
    if (pending > 0 && Date.now() < until) {
      const res = await syncWrappedCfBatch(ed.year, { limit: maxHandles });
      if (res.synced > 0) syncedAny = true;
    }

    if (syncedAny || (await isClubWrappedStaleForCron(ed))) {
      await rebuildClubWrappedDebounced(ed.year);
    }
  }
}

/** Look up a handle in the extra CF roster for the Claim-Your-Card growth funnel. */
export async function getClaimTeaser(year: number, rawHandle: string) {
  const handleLower = rawHandle.trim().toLowerCase();
  const [member] = await db
    .select({ id: users.id, cfHandle: users.cfHandle, hidden: users.hidden })
    .from(users)
    .where(and(eq(users.cfHandleLower, handleLower), eq(users.banned, false), isNull(users.testExpiresAt)))
    .limit(1);

  if (member?.cfHandle) {
    return { kind: "member" as const, handle: member.cfHandle, hidden: member.hidden };
  }

  const alias = await findMemberByHandleAlias(handleLower);
  if (alias && !alias.banned && !alias.testExpiresAt) {
    return { kind: "member" as const, handle: alias.cfHandle, hidden: alias.hidden };
  }

  const [roster] = await db
    .select()
    .from(wrappedCfRoster)
    .where(and(eq(wrappedCfRoster.year, year), eq(wrappedCfRoster.handleLower, handleLower)))
    .limit(1);

  if (!roster || !roster.summary) return null;
  return {
    kind: "roster" as const,
    handle: roster.handle,
    batch: roster.batch,
    label: roster.label,
    summary: roster.summary,
  };
}
