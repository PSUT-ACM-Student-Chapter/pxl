import "server-only";
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import {
  codeRuns,
  db,
  hiitChecks,
  hiitDayEngagement,
  hiitDays,
  hiitEditions,
  hiitParticipants,
  problemTries,
  ratingChanges,
  solves,
  users,
} from "@/db";
import { cached } from "./cache";
import { serverNow } from "./clock";
import { visibleMember } from "./filters";
import {
  buildHiitCohortBreakdowns,
  buildHiitDayDiagnostics,
  computeHiitImpactMetrics,
  medianNumber,
  round1,
  roundPct,
  type HiitCohortParticipant,
  type HiitCohortRow,
  type HiitDayDiagnosticRow,
  type HiitImpactInputRow,
  type HiitImpactSummary,
} from "./hiit-analytics-rules";
import {
  hiitDayUnlockAt,
  isHiitDayUnlockedAt,
  isHiitManualCheckEligible,
  isHiitOnTimeAt,
} from "./hiit-rules";

export type HiitIdeLanguageRow = {
  language: string;
  runs: number;
  users: number;
  pct: number;
};

export type HiitEditionAnalytics = {
  editionId: string;
  unlockedDays: number;
  totalSolves: number;
  totalOnTime: number;
  onTimePct: number;
  avgDaysPerSolver: number;
  funnel: {
    enrolled: number;
    invitedEnrolled: number;
    engaged: number;
    ideRunners: number;
    cfAttempters: number;
    solvers: number;
    onTimeSolvers: number;
  };
  ide: {
    totalRuns: number;
    hiitTaggedRuns: number;
    ideSolvers: number;
    externalSolvers: number;
    ideSolverPct: number;
    medianRunsPerSolvedDay: number | null;
    languages: HiitIdeLanguageRow[];
  };
  impact: HiitImpactSummary;
  cohorts: {
    byBatch: HiitCohortRow[];
    byRatingTier: HiitCohortRow[];
  };
  dayDiagnostics: HiitDayDiagnosticRow[];
};

const EMPTY_ANALYTICS = (editionId: string): HiitEditionAnalytics => ({
  editionId,
  unlockedDays: 0,
  totalSolves: 0,
  totalOnTime: 0,
  onTimePct: 0,
  avgDaysPerSolver: 0,
  funnel: {
    enrolled: 0,
    invitedEnrolled: 0,
    engaged: 0,
    ideRunners: 0,
    cfAttempters: 0,
    solvers: 0,
    onTimeSolvers: 0,
  },
  ide: {
    totalRuns: 0,
    hiitTaggedRuns: 0,
    ideSolvers: 0,
    externalSolvers: 0,
    ideSolverPct: 0,
    medianRunsPerSolvedDay: null,
    languages: [],
  },
  impact: {
    cohortMinDays: 1,
    cohortSize: 0,
    duringReady: false,
    afterReady: false,
    beforeWeeklyAvg: null,
    duringWeeklyAvg: null,
    afterWeeklyAvg: null,
    liftDuringPct: null,
    liftAfterPct: null,
    ratedSampleSize: 0,
    avgRatingDelta: null,
    medianRatingDelta: null,
    improvedRatingCount: 0,
  },
  cohorts: { byBatch: [], byRatingTier: [] },
  dayDiagnostics: [],
});

async function computeHiitEditionAnalytics(editionId: string): Promise<HiitEditionAnalytics> {
  const [edition] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, editionId), isNull(hiitEditions.deletedAt)))
    .limit(1);
  if (!edition) return EMPTY_ANALYTICS(editionId);

  const now = new Date(await serverNow());
  const allDays = await db
    .select()
    .from(hiitDays)
    .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)))
    .orderBy(asc(hiitDays.dayNumber));

  const unlockedDays = allDays.filter(
    (d) => edition.status === "finished" || isHiitDayUnlockedAt(now, d.day, edition.unlockTime, d.unlockAtOverride),
  );

  const cfKeys = [...new Set(unlockedDays.map((d) => d.problemKey).filter((k): k is string => Boolean(k)))];
  const eligibleCheckDayIds = unlockedDays.filter(isHiitManualCheckEligible).map((d) => d.id);
  const unlockedDayIdSet = new Set(unlockedDays.map((d) => d.id));

  const startsAt = hiitDayUnlockAt(edition.startsOn, edition.unlockTime, null);
  const endsAt = new Date(hiitDayUnlockAt(edition.endsOn, edition.unlockTime, null).getTime() + 24 * 3600_000);
  const ideWindowStart = new Date(startsAt.getTime() - 24 * 3600_000);
  const ideWindowEnd = new Date(Math.min(now.getTime() + 60_000, endsAt.getTime() + 30 * 86_400_000));

  const [enrolledRows, cfSolveRows, checkRows, tryRows, engagementRows, ideRunRows] = await Promise.all([
    db
      .select({
        userId: hiitParticipants.userId,
        invitedByUserId: hiitParticipants.invitedByUserId,
        batch: users.batch,
        rating: users.cfRating,
      })
      .from(hiitParticipants)
      .innerJoin(users, eq(users.id, hiitParticipants.userId))
      .where(and(eq(hiitParticipants.editionId, edition.id), visibleMember)),
    cfKeys.length
      ? db
          .select({
            userId: solves.userId,
            problemKey: solves.problemKey,
            solvedAt: solves.solvedAt,
            batch: users.batch,
            rating: users.cfRating,
          })
          .from(solves)
          .innerJoin(users, eq(users.id, solves.userId))
          .where(and(inArray(solves.problemKey, cfKeys), visibleMember))
      : Promise.resolve([]),
    eligibleCheckDayIds.length
      ? db
          .select({
            userId: hiitChecks.userId,
            hiitDayId: hiitChecks.hiitDayId,
            checkedAt: hiitChecks.checkedAt,
            batch: users.batch,
            rating: users.cfRating,
          })
          .from(hiitChecks)
          .innerJoin(users, eq(users.id, hiitChecks.userId))
          .where(and(inArray(hiitChecks.hiitDayId, eligibleCheckDayIds), visibleMember))
      : Promise.resolve([]),
    cfKeys.length
      ? db
          .select({
            userId: problemTries.userId,
            problemKey: problemTries.problemKey,
            wrong: problemTries.wrong,
            batch: users.batch,
            rating: users.cfRating,
          })
          .from(problemTries)
          .innerJoin(users, eq(users.id, problemTries.userId))
          .where(and(inArray(problemTries.problemKey, cfKeys), visibleMember))
      : Promise.resolve([]),
    unlockedDays.length
      ? db
          .select({
            hiitDayId: hiitDayEngagement.hiitDayId,
            userId: hiitDayEngagement.userId,
            hintsRevealed: hiitDayEngagement.hintsRevealed,
            editorialOpenedAt: hiitDayEngagement.editorialOpenedAt,
            batch: users.batch,
            rating: users.cfRating,
          })
          .from(hiitDayEngagement)
          .innerJoin(users, eq(users.id, hiitDayEngagement.userId))
          .where(and(eq(hiitDayEngagement.editionId, edition.id), visibleMember))
      : Promise.resolve([]),
    cfKeys.length
      ? db
          .select({
            userId: codeRuns.userId,
            problemKey: codeRuns.problemKey,
            language: codeRuns.language,
            source: codeRuns.source,
            batch: users.batch,
            rating: users.cfRating,
            runs: count(),
          })
          .from(codeRuns)
          .innerJoin(users, eq(users.id, codeRuns.userId))
          .where(
            and(
              isNotNull(codeRuns.problemKey),
              inArray(codeRuns.problemKey, cfKeys),
              gte(codeRuns.at, ideWindowStart),
              lt(codeRuns.at, ideWindowEnd),
              visibleMember,
            ),
          )
          .groupBy(
            codeRuns.userId,
            codeRuns.problemKey,
            codeRuns.language,
            codeRuns.source,
            users.batch,
            users.cfRating,
          )
      : Promise.resolve([]),
  ]);

  // Track every visible participant's metadata (batch + CF rating) across all signals.
  const userMeta = new Map<string, { batch: number | null; rating: number | null }>();
  const rememberUser = (userId: string, batch: number | null, rating: number | null) => {
    if (!userMeta.has(userId)) userMeta.set(userId, { batch, rating });
  };

  const enrolledSet = new Set<string>();
  let invitedEnrolled = 0;
  for (const r of enrolledRows) {
    enrolledSet.add(r.userId);
    if (r.invitedByUserId) invitedEnrolled++;
    rememberUser(r.userId, r.batch, r.rating);
  }

  // Index unlocked days by problemKey (a CF problem could theoretically appear once, array handles safety).
  const daysByKey = new Map<string, typeof unlockedDays>();
  for (const d of unlockedDays) {
    if (!d.problemKey) continue;
    const arr = daysByKey.get(d.problemKey) ?? [];
    arr.push(d);
    daysByKey.set(d.problemKey, arr);
  }

  // Resolve earliest solve timestamp per (userId, dayId) combining CF solves + eligible manual checks.
  const solvedAtByUserDay = new Map<string, Map<string, Date>>();
  const cfAttempterSet = new Set<string>();
  const recordSolve = (userId: string, dayId: string, at: Date) => {
    let map = solvedAtByUserDay.get(userId);
    if (!map) {
      map = new Map();
      solvedAtByUserDay.set(userId, map);
    }
    const prev = map.get(dayId);
    if (!prev || at.getTime() < prev.getTime()) map.set(dayId, at);
  };

  for (const r of cfSolveRows) {
    rememberUser(r.userId, r.batch, r.rating);
    cfAttempterSet.add(r.userId);
    for (const d of daysByKey.get(r.problemKey) ?? []) {
      recordSolve(r.userId, d.id, r.solvedAt);
    }
  }
  for (const r of checkRows) {
    if (!unlockedDayIdSet.has(r.hiitDayId)) continue;
    rememberUser(r.userId, r.batch, r.rating);
    recordSolve(r.userId, r.hiitDayId, r.checkedAt);
  }

  // Per-day & per-user solve summaries.
  const dayById = new Map(unlockedDays.map((d) => [d.id, d]));
  const solversByDay = new Map<string, Set<string>>();
  const onTimeSolversByDay = new Map<string, Set<string>>();
  const userSolveCounts = new Map<string, { solved: number; onTime: number }>();
  const solverSet = new Set<string>();
  const onTimeSolverSet = new Set<string>();
  let totalSolves = 0;
  let totalOnTime = 0;

  for (const [userId, dayMap] of solvedAtByUserDay.entries()) {
    let solved = 0;
    let onTime = 0;
    for (const [dayId, solvedAt] of dayMap.entries()) {
      const d = dayById.get(dayId);
      if (!d) continue;
      solved++;
      totalSolves++;
      let ds = solversByDay.get(dayId);
      if (!ds) {
        ds = new Set();
        solversByDay.set(dayId, ds);
      }
      ds.add(userId);

      if (isHiitOnTimeAt(solvedAt, d.day, edition.unlockTime, d.unlockAtOverride)) {
        onTime++;
        totalOnTime++;
        onTimeSolverSet.add(userId);
        let os = onTimeSolversByDay.get(dayId);
        if (!os) {
          os = new Set();
          onTimeSolversByDay.set(dayId, os);
        }
        os.add(userId);
      }
    }
    if (solved > 0) {
      solverSet.add(userId);
      userSolveCounts.set(userId, { solved, onTime });
    }
  }

  // CF attempts (`problem_tries` — combined with CF solves only, never manual external check-ins).
  const wrongTriesByDay = new Map<string, number[]>();
  for (const r of tryRows) {
    rememberUser(r.userId, r.batch, r.rating);
    cfAttempterSet.add(r.userId);
    for (const d of daysByKey.get(r.problemKey) ?? []) {
      const arr = wrongTriesByDay.get(d.id) ?? [];
      arr.push(r.wrong);
      wrongTriesByDay.set(d.id, arr);
    }
  }

  // Hint & editorial engagement (`hiit_day_engagement`).
  const engagementUserSet = new Set<string>();
  const hintsUsersByDay = new Map<string, Set<string>>();
  const editorialUsersByDay = new Map<string, Set<string>>();
  for (const r of engagementRows) {
    if (!unlockedDayIdSet.has(r.hiitDayId)) continue;
    rememberUser(r.userId, r.batch, r.rating);
    if (r.hintsRevealed > 0 || r.editorialOpenedAt) engagementUserSet.add(r.userId);
    if (r.hintsRevealed > 0) {
      let s = hintsUsersByDay.get(r.hiitDayId);
      if (!s) {
        s = new Set();
        hintsUsersByDay.set(r.hiitDayId, s);
      }
      s.add(r.userId);
    }
    if (r.editorialOpenedAt) {
      let s = editorialUsersByDay.get(r.hiitDayId);
      if (!s) {
        s = new Set();
        editorialUsersByDay.set(r.hiitDayId, s);
      }
      s.add(r.userId);
    }
  }

  // PXL IDE runs attributed to edition problem keys within the campaign window (pre-grouped in Postgres).
  const ideRunnerSet = new Set<string>();
  const ideUsersByDay = new Map<string, Set<string>>();
  const ideRunsPerUserDay = new Map<string, number>();
  const langStats = new Map<string, { runs: number; users: Set<string> }>();
  let totalIdeRuns = 0;
  let hiitTaggedRuns = 0;

  for (const r of ideRunRows) {
    if (!r.problemKey || r.runs <= 0) continue;
    rememberUser(r.userId, r.batch, r.rating);
    ideRunnerSet.add(r.userId);
    totalIdeRuns += r.runs;
    if (r.source === "hiit") hiitTaggedRuns += r.runs;

    let ls = langStats.get(r.language);
    if (!ls) {
      ls = { runs: 0, users: new Set() };
      langStats.set(r.language, ls);
    }
    ls.runs += r.runs;
    ls.users.add(r.userId);

    for (const d of daysByKey.get(r.problemKey) ?? []) {
      let du = ideUsersByDay.get(d.id);
      if (!du) {
        du = new Set();
        ideUsersByDay.set(d.id, du);
      }
      du.add(r.userId);
      const pairKey = `${r.userId}:${d.id}`;
      ideRunsPerUserDay.set(pairKey, (ideRunsPerUserDay.get(pairKey) ?? 0) + r.runs);
    }
  }

  // Median IDE runs per solved HIIT day (among user-day pairs that both ran in IDE and solved that day).
  const runsPerSolvedDaySamples: number[] = [];
  for (const [userId, dayMap] of solvedAtByUserDay.entries()) {
    for (const dayId of dayMap.keys()) {
      const n = ideRunsPerUserDay.get(`${userId}:${dayId}`);
      if (n && n > 0) runsPerSolvedDaySamples.push(n);
    }
  }
  const medRuns = medianNumber(runsPerSolvedDaySamples);

  const ideSolversCount = [...solverSet].filter((uid) => ideRunnerSet.has(uid)).length;
  const externalSolversCount = Math.max(0, solverSet.size - ideSolversCount);

  const languages: HiitIdeLanguageRow[] = [...langStats.entries()]
    .sort(([, a], [, b]) => b.runs - a.runs)
    .map(([language, s]) => ({
      language,
      runs: s.runs,
      users: s.users.size,
      pct: roundPct(s.runs, totalIdeRuns),
    }));

  // Engaged = any visible user who revealed hints/editorial, ran in PXL IDE, submitted on CF, or solved.
  const engagedSet = new Set<string>([
    ...engagementUserSet,
    ...ideRunnerSet,
    ...cfAttempterSet,
    ...solverSet,
  ]);

  // Joined User-Impact (Before 28d vs During vs After 28d + CF rating changes) for solver cohort.
  const solverUserIds = [...solverSet];
  const beforeStart = new Date(startsAt.getTime() - 28 * 86_400_000);
  const duringEnd = new Date(Math.min(now.getTime(), endsAt.getTime()));
  const afterEnd = new Date(Math.min(now.getTime(), endsAt.getTime() + 28 * 86_400_000));
  const campaignElapsedDays = Math.max(0, (duringEnd.getTime() - startsAt.getTime()) / 86_400_000);
  const afterElapsedDays = Math.max(0, (afterEnd.getTime() - endsAt.getTime()) / 86_400_000);

  const startsAtIso = startsAt.toISOString();
  const duringEndIso = duringEnd.toISOString();
  const endsAtIso = endsAt.toISOString();
  const afterEndIso = afterEnd.toISOString();

  const [impactSolveRows, impactRatingRows] =
    solverUserIds.length > 0 && now.getTime() >= startsAt.getTime()
      ? await Promise.all([
          db
            .select({
              userId: solves.userId,
              beforeSolves: sql<number>`count(*) filter (where ${solves.solvedAt} < ${startsAtIso}::timestamptz)::int`,
              duringSolves: sql<number>`count(*) filter (where ${solves.solvedAt} >= ${startsAtIso}::timestamptz and ${solves.solvedAt} < ${duringEndIso}::timestamptz)::int`,
              afterSolves: sql<number>`count(*) filter (where ${solves.solvedAt} >= ${endsAtIso}::timestamptz and ${solves.solvedAt} < ${afterEndIso}::timestamptz)::int`,
            })
            .from(solves)
            .where(and(inArray(solves.userId, solverUserIds), gte(solves.solvedAt, beforeStart), lt(solves.solvedAt, afterEnd)))
            .groupBy(solves.userId),
          db
            .select({
              userId: ratingChanges.userId,
              oldRating: ratingChanges.oldRating,
              newRating: ratingChanges.newRating,
              at: ratingChanges.at,
            })
            .from(ratingChanges)
            .where(and(inArray(ratingChanges.userId, solverUserIds), gte(ratingChanges.at, startsAt), lt(ratingChanges.at, afterEnd)))
            .orderBy(asc(ratingChanges.at)),
        ])
      : [[], []];

  const solveImpactByUser = new Map(impactSolveRows.map((r) => [r.userId, r]));
  const ratingBoundsByUser = new Map<string, { firstOld: number; lastNew: number }>();
  for (const r of impactRatingRows) {
    const existing = ratingBoundsByUser.get(r.userId);
    if (!existing) {
      ratingBoundsByUser.set(r.userId, { firstOld: r.oldRating, lastNew: r.newRating });
    } else {
      existing.lastNew = r.newRating;
    }
  }

  const impactInputs: HiitImpactInputRow[] = solverUserIds.map((userId) => {
    const s = solveImpactByUser.get(userId);
    const rb = ratingBoundsByUser.get(userId);
    return {
      userId,
      daysSolved: userSolveCounts.get(userId)?.solved ?? 0,
      beforeSolves28d: s?.beforeSolves ?? 0,
      duringSolves: s?.duringSolves ?? 0,
      afterSolves28d: s?.afterSolves ?? 0,
      ratingDelta: rb ? rb.lastNew - rb.firstOld : null,
    };
  });

  const impact = computeHiitImpactMetrics({
    rows: impactInputs,
    unlockedCount: unlockedDays.length,
    campaignElapsedDays,
    afterElapsedDays,
  });

  // Cohort breakdowns (union of enrolled + engaged users).
  const cohortParticipantIds = new Set<string>([...enrolledSet, ...engagedSet]);
  const cohortParticipants: HiitCohortParticipant[] = [...cohortParticipantIds].map((userId) => {
    const meta = userMeta.get(userId);
    const counts = userSolveCounts.get(userId);
    return {
      userId,
      batch: meta?.batch ?? null,
      rating: meta?.rating ?? null,
      solvedDays: counts?.solved ?? 0,
      onTimeDays: counts?.onTime ?? 0,
      usedIde: ideRunnerSet.has(userId),
    };
  });
  const cohorts = buildHiitCohortBreakdowns(cohortParticipants, unlockedDays.length);

  // Per-day diagnostics.
  const audienceBase = Math.max(enrolledSet.size, engagedSet.size, solverSet.size);
  const dayDiagnostics = buildHiitDayDiagnostics(
    unlockedDays.map((d) => ({
      dayId: d.id,
      dayNumber: d.dayNumber,
      day: d.day,
      title: d.title,
      rating: d.rating,
      topic: d.topic,
      hasHints: d.hints.length > 0,
      hasEditorial: Boolean(d.editorial),
      hasCfKey: Boolean(d.problemKey),
      solvers: solversByDay.get(d.id)?.size ?? 0,
      onTimeSolvers: onTimeSolversByDay.get(d.id)?.size ?? 0,
      wrongTries: wrongTriesByDay.get(d.id) ?? [],
      hintsOpenedUsers: hintsUsersByDay.get(d.id)?.size ?? 0,
      editorialOpenedUsers: editorialUsersByDay.get(d.id)?.size ?? 0,
      ideUsers: ideUsersByDay.get(d.id)?.size ?? 0,
    })),
    audienceBase,
  );

  return {
    editionId: edition.id,
    unlockedDays: unlockedDays.length,
    totalSolves,
    totalOnTime,
    onTimePct: roundPct(totalOnTime, totalSolves),
    avgDaysPerSolver: solverSet.size > 0 ? round1(totalSolves / solverSet.size) : 0,
    funnel: {
      enrolled: enrolledSet.size,
      invitedEnrolled,
      engaged: engagedSet.size,
      ideRunners: ideRunnerSet.size,
      cfAttempters: cfAttempterSet.size,
      solvers: solverSet.size,
      onTimeSolvers: onTimeSolverSet.size,
    },
    ide: {
      totalRuns: totalIdeRuns,
      hiitTaggedRuns,
      ideSolvers: ideSolversCount,
      externalSolvers: externalSolversCount,
      ideSolverPct: roundPct(ideSolversCount, solverSet.size),
      medianRunsPerSolvedDay: medRuns != null ? round1(medRuns) : null,
      languages,
    },
    impact,
    cohorts,
    dayDiagnostics,
  };
}

/** 120s-cached, O(1) per-edition HIIT analytics loader for `/hiit/manage` 📊 Analytics tab. */
export const loadHiitEditionAnalytics = cached(
  (editionId: string) => computeHiitEditionAnalytics(editionId),
  ["arena:hiit-edition-analytics"],
  { revalidate: 120, tags: ["hiit", "hiit-analytics"] },
);
