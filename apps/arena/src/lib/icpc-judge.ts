import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import {
  db,
  icpcBalloons,
  icpcClarificationClaims,
  icpcClarifications,
  icpcJudgements,
  icpcProblems,
  icpcSubmissionReviews,
  icpcSubmissions,
  icpcTeams,
  users,
  type icpcContests,
} from "@/db";
import {
  clarAutoArchiveKvKey,
  classifyJudgeClarThread,
  encodeCompositeCursor,
  escapeSqlLike,
  groupJudgeClarifications,
  parseClarAutoArchiveMinutes,
  parseCompositeCursor,
  type ClarAutoArchiveMinutes,
  type ClarificationClaimInfo,
  type JudgeClarTab,
  type JudgeClarThread,
  type RawJudgeClarification,
} from "./icpc-clarifications";
import { DomjudgeApiError, getDomjudgeClient, latestJudgementsBySubmission } from "./icpc-client";
import { listRealJudgehosts } from "./icpc-health";
import { isNativeBackedContest } from "./icpc-native-judge";
import { evaluateNativeOpsAlerts } from "./icpc-native-ops";
import {
  analyzeProblemHealth,
  buildProblemHealthFromAggregates,
  countPendingSubmissions,
  evaluateDomjudgeOpsAlerts,
  type DomjudgeOpsAlert,
  type DomjudgePressure,
  type ProblemHealthRow,
} from "./icpc-ops-alerts";
import {
  formatContestClock,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
  type IcpcJudgingMode,
  type IcpcManualVerdict,
} from "./icpc-rules";
import { getGlobalTtlCache, getIcpcCacheGen } from "./icpc-runtime-cache";
import { notifyIcpcStaffDomjudgeAlert } from "./icpc-staff-notify";
import { listContestWorkers } from "./icpc-worker-scheduler";
import { getKv } from "./kv";

const JUDGE_CONSOLE_TTL_MS = 2_000;
type CachedJudgeConsoleData = Omit<JudgeConsoleData, "domjudgeError"> & {
  domjudgeErrorPair: { mgr: string; std: string } | null;
};
const judgeConsoleCache = getGlobalTtlCache<CachedJudgeConsoleData>("icpc:judge-console", 64);
const globalForJudgeBurst = globalThis as typeof globalThis & {
  __pxlJudgeSoftInvalidateAt?: Map<string, number>;
};
const softInvalidateAt = (globalForJudgeBurst.__pxlJudgeSoftInvalidateAt ??= new Map());

export function invalidateJudgeConsoleCache(contestId: string): void {
  softInvalidateAt.delete(contestId);
  judgeConsoleCache.deletePrefix(`${contestId}:`);
}

/**
 * Burst-safe invalidation for high-frequency events (e.g. team submissions):
 * invalidates immediately when quiet, but enforces a `floorMs` (default 1.5s)
 * coalescing window during bursts so 40 open Judge Consoles share 1 backend load.
 */
export function softInvalidateJudgeConsoleCache(contestId: string, floorMs = 1_500): void {
  const now = Date.now();
  const prev = softInvalidateAt.get(contestId) ?? 0;
  if (now - prev < floorMs) return;
  if (softInvalidateAt.size >= 128) {
    const oldest = softInvalidateAt.keys().next().value;
    if (oldest !== undefined) softInvalidateAt.delete(oldest);
  }
  softInvalidateAt.set(contestId, now);
  judgeConsoleCache.deletePrefix(`${contestId}:`);
}

export type JudgeSubRow = {
  id: string;
  problemId?: string | null;
  teamId: string | null;
  teamName: string;
  lab: string | null;
  seat: string | null;
  problemLetter: string;
  judgingMode: IcpcJudgingMode;
  language: string;
  verdict: string;
  autoVerdict: string;
  manualVerdict: IcpcManualVerdict | null;
  manualNote: string | null;
  reviewedByName: string | null;
  maxRunTimeMs: number | null;
  contestTime: string;
  time?: string | null;
};

export type JudgeTeamOption = {
  id: string;
  name: string;
  lab: string | null;
  seat: string | null;
  domjudgeTeamId: string | null;
};

export type JudgeDomjudgeHealth = {
  configured: boolean;
  ok: boolean;
  hostsOk: boolean;
  activeJudgehosts: number;
  totalJudgehosts: number;
  pendingSubmissions: number;
  oldestPendingSec: number;
  telemetryError: boolean;
  pressure: DomjudgePressure;
  alerts: DomjudgeOpsAlert[];
};

export type JudgeClarificationCounts = {
  open: number;
  answered: number;
  broadcasts: number;
  archived: number;
  total: number;
};

export type JudgeConsoleData = {
  isNativeBackend: boolean;
  clarAutoArchiveMinutes: ClarAutoArchiveMinutes;
  clarificationCounts: JudgeClarificationCounts;
  hasMoreClarifications: boolean;
  totalSubmissionsCount: number;
  problems: Array<{
    id: string;
    letter: string;
    title: string;
    judgingMode: IcpcJudgingMode;
    statementVersion: number;
  }>;
  teams: JudgeTeamOption[];
  threads: JudgeClarThread[];
  submissions: JudgeSubRow[];
  problemHealth: ProblemHealthRow[];
  domjudgeHealth: JudgeDomjudgeHealth;
  unclaimedBalloonsCount: number;
  domjudgeError: string | null;
  clarificationsOk: boolean;
  submissionsOk: boolean;
};

export async function loadJudgeConsoleData(
  contest: Pick<
    typeof icpcContests.$inferSelect,
    "id" | "slug" | "title" | "status" | "domjudgeContestId" | "judgingMode"
  > & { judgeBackend?: typeof icpcContests.$inferSelect.judgeBackend },
  opts: { canManage: boolean; notifyCritical?: boolean },
): Promise<JudgeConsoleData> {
  // Admins and judges share one unified cache entry per contest, halving Postgres + DOMjudge reads.
  const cacheKey = `${contest.id}:g${getIcpcCacheGen()}`;
  const cached = await judgeConsoleCache.getOrLoad(cacheKey, JUDGE_CONSOLE_TTL_MS, () =>
    loadJudgeConsoleDataUncached(contest, { notifyCritical: opts.notifyCritical }),
  );
  const { domjudgeErrorPair, ...rest } = cached;
  return {
    ...rest,
    domjudgeError: domjudgeErrorPair ? (opts.canManage ? domjudgeErrorPair.mgr : domjudgeErrorPair.std) : null,
  };
}

const LIVE_ANSWERED_CLAR_ROOT_LIMIT = 250;
const LIVE_SUBMISSIONS_LIMIT = 150;
const LIVE_AWAITING_REVIEW_LIMIT = 500;

async function loadJudgeConsoleDataUncached(
  contest: Pick<
    typeof icpcContests.$inferSelect,
    "id" | "slug" | "title" | "status" | "domjudgeContestId" | "judgingMode"
  > & { judgeBackend?: typeof icpcContests.$inferSelect.judgeBackend },
  opts: { notifyCritical?: boolean },
): Promise<CachedJudgeConsoleData> {
  const nativeBackend = isNativeBackedContest(contest.judgeBackend);
  const [problems, teams, claims, balloonRows, manualReviewRows, rawAutoArchive] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
        judgingMode: icpcProblems.judgingMode,
        statementVersion: icpcProblems.statementVersion,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id))
      .orderBy(asc(icpcTeams.name)),
    db
      .select({
        clarificationId: icpcClarificationClaims.clarificationId,
        claimedByUserId: icpcClarificationClaims.claimedBy,
        claimedBySeatId: icpcClarificationClaims.claimedBySeatId,
        claimedByStoredName: icpcClarificationClaims.claimedByName,
        claimedAt: icpcClarificationClaims.claimedAt,
        userName: users.name,
      })
      .from(icpcClarificationClaims)
      .leftJoin(users, eq(icpcClarificationClaims.claimedBy, users.id))
      .where(eq(icpcClarificationClaims.contestId, contest.id)),
    db
      .select({ n: count() })
      .from(icpcBalloons)
      .where(and(eq(icpcBalloons.contestId, contest.id), eq(icpcBalloons.status, "unclaimed"))),
    nativeBackend
      ? Promise.resolve([])
      : db
          .select({
            domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId,
            verdict: icpcSubmissionReviews.verdict,
            note: icpcSubmissionReviews.note,
            reviewerName: users.name,
            reviewedByStoredName: icpcSubmissionReviews.reviewedByName,
          })
          .from(icpcSubmissionReviews)
          .leftJoin(users, eq(icpcSubmissionReviews.reviewedBy, users.id))
          .where(eq(icpcSubmissionReviews.contestId, contest.id)),
    getKv(clarAutoArchiveKvKey(contest.id)),
  ]);

  const clarAutoArchiveMinutes = parseClarAutoArchiveMinutes(rawAutoArchive);
  const unclaimedBalloonsCount = Number(balloonRows[0]?.n ?? 0);
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const probById = new Map(problems.map((p) => [p.id, p]));
  const teamByDjId = new Map(teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]));
  const probByDjId = new Map(problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]));
  const reviewBySubId = new Map(
    manualReviewRows.map((r) => [
      r.domjudgeSubmissionId,
      { verdict: r.verdict, note: r.note ?? null, reviewerName: r.reviewerName ?? r.reviewedByStoredName ?? null },
    ]),
  );
  const claimsByClarId = new Map<string, ClarificationClaimInfo>(
    claims
      .filter((c) => Boolean(c.claimedByUserId || c.claimedBySeatId))
      .map((c) => [
        c.clarificationId,
        {
          claimedByUserId: c.claimedByUserId ?? `seat:${c.claimedBySeatId}`,
          claimedByName: c.userName ?? c.claimedByStoredName ?? "Judge",
          claimedAt: c.claimedAt.toISOString(),
        },
      ]),
  );

  // Native / Shadow contest path: read directly from Arena's Postgres tables & native worker fleet!
  if (nativeBackend) {
    const nowMs = Date.now();
    const autoArchiveCutoffIso =
      clarAutoArchiveMinutes > 0
        ? new Date(nowMs - clarAutoArchiveMinutes * 60_000).toISOString()
        : null;

    const subSelectCols = {
      id: icpcSubmissions.id,
      problemId: icpcSubmissions.problemId,
      teamId: icpcSubmissions.teamId,
      language: icpcSubmissions.language,
      submittedAt: icpcSubmissions.submittedAt,
      contestTimeMs: icpcSubmissions.contestTimeMs,
      autoVerdict: icpcSubmissions.autoVerdict,
      manualVerdict: icpcSubmissions.manualVerdict,
      manualNote: icpcSubmissions.manualNote,
      manualByName: icpcSubmissions.manualByName,
      effectiveVerdict: icpcSubmissions.effectiveVerdict,
      maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
    };

    const [
      recentSubs,
      awaitingSubs,
      problemHealthAggRows,
      openAndBroadcastClars,
      recentAnsweredRoots,
      clarRootCountsRow,
      fleet,
      judgementStats,
    ] = await Promise.all([
      db
        .select(subSelectCols)
        .from(icpcSubmissions)
        .where(eq(icpcSubmissions.contestId, contest.id))
        .orderBy(desc(icpcSubmissions.submittedAt), desc(icpcSubmissions.id))
        .limit(LIVE_SUBMISSIONS_LIMIT),
      // Always include all AWAITING_REVIEW submissions so manual reviews never scroll off the live feed.
      db
        .select(subSelectCols)
        .from(icpcSubmissions)
        .where(
          and(
            eq(icpcSubmissions.contestId, contest.id),
            eq(icpcSubmissions.effectiveVerdict, "AWAITING_REVIEW"),
          ),
        )
        .orderBy(asc(icpcSubmissions.submittedAt), asc(icpcSubmissions.id))
        .limit(LIVE_AWAITING_REVIEW_LIMIT),
      // Single SQL GROUP BY problem_id aggregate (~13-15 rows instead of scanning 10,000+ rows into Node RAM).
      db
        .select({
          problemId: icpcSubmissions.problemId,
          totalSubmissions: sql<number>`count(*)::int`,
          acCount: sql<number>`count(*) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) = 'AC')::int`,
          pendingCount: sql<number>`count(*) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) IN ('PENDING', 'QUEUED', 'RUNNING'))::int`,
          ceCount: sql<number>`count(*) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) = 'CE')::int`,
          rteCount: sql<number>`count(*) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) = 'RTE')::int`,
          tleCount: sql<number>`count(*) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) = 'TLE')::int`,
          waCount: sql<number>`count(*) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) = 'WA')::int`,
          judgeErrorCount: sql<number>`count(*) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) = 'JUDGE_ERROR')::int`,
          uniqueTeamsAttempted: sql<number>`count(DISTINCT COALESCE(${icpcSubmissions.teamId}::text, ${icpcSubmissions.id}))::int`,
          uniqueTeamsSolved: sql<number>`count(DISTINCT COALESCE(${icpcSubmissions.teamId}::text, ${icpcSubmissions.id})) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) = 'AC')::int`,
          oldestPendingAt: sql<Date | string | null>`min(${icpcSubmissions.submittedAt}) FILTER (WHERE upper(${icpcSubmissions.effectiveVerdict}) IN ('PENDING', 'QUEUED', 'RUNNING'))`,
        })
        .from(icpcSubmissions)
        .where(eq(icpcSubmissions.contestId, contest.id))
        .groupBy(icpcSubmissions.problemId),
      // 100% of open/unanswered team questions + 100% of standalone AND broadcast-replied broadcasts (NEVER truncated!).
      db
        .select()
        .from(icpcClarifications)
        .where(
          and(
            eq(icpcClarifications.contestId, contest.id),
            or(
              and(eq(icpcClarifications.authorRole, "team"), eq(icpcClarifications.answered, false)),
              and(eq(icpcClarifications.authorRole, "judge"), isNull(icpcClarifications.parentId)),
              and(
                eq(icpcClarifications.authorRole, "team"),
                eq(icpcClarifications.answered, true),
                sql`EXISTS (SELECT 1 FROM icpc_clarifications r WHERE r.contest_id = ${icpcClarifications.contestId} AND r.parent_id = ${icpcClarifications.id} AND r.is_broadcast = true)`,
              ),
            ),
          ),
        )
        .orderBy(desc(icpcClarifications.createdAt), desc(icpcClarifications.id)),
      // Newest answered team questions (250 + 1 probe to detect deeper paginated history).
      db
        .select()
        .from(icpcClarifications)
        .where(
          and(
            eq(icpcClarifications.contestId, contest.id),
            eq(icpcClarifications.authorRole, "team"),
            eq(icpcClarifications.answered, true),
          ),
        )
        .orderBy(desc(icpcClarifications.createdAt), desc(icpcClarifications.id))
        .limit(LIVE_ANSWERED_CLAR_ROOT_LIMIT + 1),
      // Exact contest-wide clarification counts via single O(N) LEFT JOIN reply summary (zero per-row correlated subqueries).
      db
        .execute<{
          open_count: number;
          standalone_broadcasts: number;
          answered_team_total: number;
          answered_broadcast_count: number;
          archived_private_count: number;
        }>(
          autoArchiveCutoffIso
            ? sql`
                WITH reply_agg AS (
                  SELECT
                    parent_id,
                    bool_or(is_broadcast) AS has_broadcast,
                    max(created_at) AS max_reply_at
                  FROM icpc_clarifications
                  WHERE contest_id = ${contest.id}
                    AND parent_id IS NOT NULL
                  GROUP BY parent_id
                )
                SELECT
                  count(*) FILTER (WHERE c.author_role = 'team' AND c.answered = false)::int AS open_count,
                  count(*) FILTER (WHERE c.author_role = 'judge' AND c.parent_id IS NULL)::int AS standalone_broadcasts,
                  count(*) FILTER (WHERE c.author_role = 'team' AND c.answered = true)::int AS answered_team_total,
                  count(*) FILTER (WHERE c.author_role = 'team' AND c.answered = true AND COALESCE(r.has_broadcast, false))::int AS answered_broadcast_count,
                  count(*) FILTER (
                    WHERE c.author_role = 'team'
                      AND c.answered = true
                      AND NOT COALESCE(r.has_broadcast, false)
                      AND (c.archived_at IS NOT NULL OR COALESCE(r.max_reply_at, c.created_at) <= ${autoArchiveCutoffIso}::timestamptz)
                  )::int AS archived_private_count
                FROM icpc_clarifications c
                LEFT JOIN reply_agg r ON r.parent_id = c.id
                WHERE c.contest_id = ${contest.id}
              `
            : sql`
                WITH reply_agg AS (
                  SELECT
                    parent_id,
                    bool_or(is_broadcast) AS has_broadcast
                  FROM icpc_clarifications
                  WHERE contest_id = ${contest.id}
                    AND parent_id IS NOT NULL
                  GROUP BY parent_id
                )
                SELECT
                  count(*) FILTER (WHERE c.author_role = 'team' AND c.answered = false)::int AS open_count,
                  count(*) FILTER (WHERE c.author_role = 'judge' AND c.parent_id IS NULL)::int AS standalone_broadcasts,
                  count(*) FILTER (WHERE c.author_role = 'team' AND c.answered = true)::int AS answered_team_total,
                  count(*) FILTER (WHERE c.author_role = 'team' AND c.answered = true AND COALESCE(r.has_broadcast, false))::int AS answered_broadcast_count,
                  count(*) FILTER (
                    WHERE c.author_role = 'team'
                      AND c.answered = true
                      AND NOT COALESCE(r.has_broadcast, false)
                      AND c.archived_at IS NOT NULL
                  )::int AS archived_private_count
                FROM icpc_clarifications c
                LEFT JOIN reply_agg r ON r.parent_id = c.id
                WHERE c.contest_id = ${contest.id}
              `,
        )
        .then((res) => {
          const r = res[0];
          return {
            openCount: Number(r?.open_count ?? 0),
            standaloneBroadcasts: Number(r?.standalone_broadcasts ?? 0),
            answeredTeamTotal: Number(r?.answered_team_total ?? 0),
            answeredBroadcastCount: Number(r?.answered_broadcast_count ?? 0),
            archivedPrivateCount: Number(r?.archived_private_count ?? 0),
          };
        }),
      listContestWorkers(contest.id),
      db
        .select({
          total: sql<number>`count(*)::int`,
          grayZone: sql<number>`count(*) FILTER (WHERE ${icpcJudgements.needsReferenceVerify} = true)::int`,
        })
        .from(icpcJudgements)
        .where(eq(icpcJudgements.contestId, contest.id))
        .then((r) => r[0] ?? { total: 0, grayZone: 0 }),
    ]);

    const hasMoreClarifications = recentAnsweredRoots.length > LIVE_ANSWERED_CLAR_ROOT_LIMIT;
    const boundedAnsweredRoots = hasMoreClarifications
      ? recentAnsweredRoots.slice(0, LIVE_ANSWERED_CLAR_ROOT_LIMIT)
      : recentAnsweredRoots;

    const loadedRootIds = Array.from(
      new Set([
        ...openAndBroadcastClars.filter((c) => c.authorRole === "team").map((c) => c.id),
        ...boundedAnsweredRoots.map((c) => c.id),
      ]),
    );

    const repliesForLoadedRoots =
      loadedRootIds.length > 0
        ? await db
            .select()
            .from(icpcClarifications)
            .where(
              and(
                eq(icpcClarifications.contestId, contest.id),
                inArray(icpcClarifications.parentId, loadedRootIds),
              ),
            )
            .orderBy(asc(icpcClarifications.createdAt))
        : [];

    const clarById = new Map<string, (typeof openAndBroadcastClars)[number]>();
    for (const c of openAndBroadcastClars) clarById.set(c.id, c);
    for (const c of boundedAnsweredRoots) clarById.set(c.id, c);
    for (const c of repliesForLoadedRoots) clarById.set(c.id, c);

    const rawClars: RawJudgeClarification[] = Array.from(clarById.values()).map((c) =>
      mapNativeClarRowToRaw(c, probById, teamById),
    );

    const threads = groupJudgeClarifications(rawClars, claimsByClarId);

    const openCount = clarRootCountsRow.openCount;
    const broadcastsCount =
      clarRootCountsRow.standaloneBroadcasts + clarRootCountsRow.answeredBroadcastCount;
    const archivedCount = clarRootCountsRow.archivedPrivateCount;
    const answeredCount = Math.max(
      0,
      clarRootCountsRow.answeredTeamTotal - clarRootCountsRow.answeredBroadcastCount - archivedCount,
    );
    const clarificationCounts: JudgeClarificationCounts = {
      open: openCount,
      answered: answeredCount,
      broadcasts: broadcastsCount,
      archived: archivedCount,
      total: openCount + answeredCount + broadcastsCount + archivedCount,
    };

    const problemHealth = buildProblemHealthFromAggregates(
      problems,
      problemHealthAggRows.map((row) => ({
        problemLetter: probById.get(row.problemId)?.letter ?? "?",
        totalSubmissions: Number(row.totalSubmissions ?? 0),
        acCount: Number(row.acCount ?? 0),
        pendingCount: Number(row.pendingCount ?? 0),
        ceCount: Number(row.ceCount ?? 0),
        rteCount: Number(row.rteCount ?? 0),
        tleCount: Number(row.tleCount ?? 0),
        waCount: Number(row.waCount ?? 0),
        uniqueTeamsAttempted: Number(row.uniqueTeamsAttempted ?? 0),
        uniqueTeamsSolved: Number(row.uniqueTeamsSolved ?? 0),
      })),
    );

    let pendingSubmissions = 0;
    let oldestPendingSec = 0;
    let judgeErrorCount = 0;
    let totalSubmissionsCount = 0;

    for (const row of problemHealthAggRows) {
      totalSubmissionsCount += Number(row.totalSubmissions ?? 0);
      pendingSubmissions += Number(row.pendingCount ?? 0);
      judgeErrorCount += Number(row.judgeErrorCount ?? 0);
      if (row.oldestPendingAt) {
        const ts =
          row.oldestPendingAt instanceof Date
            ? row.oldestPendingAt.getTime()
            : Date.parse(String(row.oldestPendingAt));
        if (Number.isFinite(ts)) {
          const ageSec = Math.max(0, Math.round((nowMs - ts) / 1000));
          if (ageSec > oldestPendingSec) oldestPendingSec = ageSec;
        }
      }
    }

    // Merge AWAITING_REVIEW + newest 150 submissions (deduped by id, preserving awaiting reviews).
    const mergedSubMap = new Map<string, (typeof recentSubs)[number]>();
    for (const s of awaitingSubs) mergedSubMap.set(s.id, s);
    for (const s of recentSubs) {
      if (!mergedSubMap.has(s.id)) mergedSubMap.set(s.id, s);
    }

    const submissions: JudgeSubRow[] = Array.from(mergedSubMap.values()).map((s) =>
      mapNativeSubRowToJudgeSub(s, contest.judgingMode, probById, teamById),
    );

    const evalRes = evaluateNativeOpsAlerts({
      contestStatus: contest.status,
      onlineWorkers: fleet.onlineCount,
      totalWorkers: fleet.workers.length,
      pendingSubmissions,
      oldestPendingSec,
      judgeErrorCount,
      totalJudgedCount: Number(judgementStats.total ?? 0),
      grayZoneEscalatedCount: Number(judgementStats.grayZone ?? 0),
    });

    if (opts.notifyCritical && evalRes.alerts.some((a) => a.severity === "critical")) {
      void notifyIcpcStaffDomjudgeAlert({
        contestId: contest.id,
        slug: contest.slug,
        contestTitle: contest.title,
        alerts: evalRes.alerts,
      });
    }

    return {
      isNativeBackend: true,
      clarAutoArchiveMinutes,
      clarificationCounts,
      hasMoreClarifications,
      totalSubmissionsCount,
      problems: problems.map((p) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        judgingMode: resolveProblemJudgingMode(contest.judgingMode, p.judgingMode),
        statementVersion: p.statementVersion,
      })),
      teams: teams.map((t) => ({
        id: t.id,
        name: t.name,
        lab: t.lab,
        seat: t.seat,
        domjudgeTeamId: t.domjudgeTeamId ?? t.id,
      })),
      threads,
      submissions,
      problemHealth,
      domjudgeHealth: {
        configured: true,
        ok: true,
        hostsOk: true,
        activeJudgehosts: fleet.onlineCount,
        totalJudgehosts: fleet.workers.length,
        pendingSubmissions,
        oldestPendingSec,
        telemetryError: false,
        pressure: evalRes.pressure,
        alerts: evalRes.alerts,
      },
      unclaimedBalloonsCount,
      domjudgeErrorPair: null,
      clarificationsOk: true,
      submissionsOk: true,
    };
  }

  let threads: JudgeClarThread[] = [];
  let submissions: JudgeSubRow[] = [];
  let problemHealth: ProblemHealthRow[] = analyzeProblemHealth(problems, []);
  let domjudgeErrorPair: { mgr: string; std: string } | null = null;
  let clarificationsOk = false;
  let submissionsOk = false;
  let domjudgeOk = false;
  let hostsOk = false;
  let activeJudgehosts = 0;
  let totalJudgehosts = 0;
  let pendingSubmissions = 0;
  let oldestPendingSec = 0;
  let telemetryError = false;

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;

  if (!dj) {
    domjudgeErrorPair = {
      mgr: "Server integration is not configured yet. Ask an infrastructure admin to configure DOMjudge.",
      std: "Server integration is not configured yet. Contact a contest admin.",
    };
  } else if (!djContestId) {
    domjudgeErrorPair = {
      mgr: "This contest is not linked to a DOMjudge contest yet. Link or create one in Admin Studio → Overview.",
      std: "This contest is not linked to a DOMjudge contest yet. Ask a contest admin to link it.",
    };
  } else {
    const nowMs = Date.now();
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => reject(new Error("timeout")), 4_000);
    });
    timeout.catch(() => {});

    let clarsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listClarificationsCached>>>;
    let subsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listSubmissionsCached>>>;
    let judgRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listJudgementsCached>>>;
    let hostsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.getJudgehostsCached>>>;
    try {
      [clarsRes, subsRes, judgRes, hostsRes] = await Promise.allSettled([
        Promise.race([dj.listClarificationsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.listSubmissionsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.listJudgementsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.getJudgehostsCached(3_000, 2_500), timeout]),
      ]);
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }

    if (hostsRes.status === "fulfilled") {
      domjudgeOk = true;
      hostsOk = true;
      const realHosts = listRealJudgehosts(hostsRes.value, nowMs / 1000);
      activeJudgehosts = realHosts.filter((h) => h.online).length;
      totalJudgehosts = realHosts.length;
    } else {
      telemetryError = true;
    }

    if (clarsRes.status === "fulfilled") {
      domjudgeOk = true;
      clarificationsOk = true;
      const raw: RawJudgeClarification[] = clarsRes.value.map((c) => {
        const prob = c.problem_id ? probByDjId.get(c.problem_id) : null;
        const fromTeam = c.from_team_id ? teamByDjId.get(c.from_team_id) : null;
        const toTeam = c.to_team_id ? teamByDjId.get(c.to_team_id) : null;
        return {
          id: c.id,
          fromTeamId: fromTeam?.id ?? null,
          fromTeamDjId: c.from_team_id,
          fromTeamName: c.from_team_id ? (fromTeam?.name ?? `Team ${c.from_team_id}`) : null,
          fromTeamLab: fromTeam?.lab ?? null,
          fromTeamSeat: fromTeam?.seat ?? null,
          toTeamId: toTeam?.id ?? null,
          toTeamDjId: c.to_team_id,
          toTeamName: c.to_team_id ? (toTeam?.name ?? `Team ${c.to_team_id}`) : null,
          toTeamLab: toTeam?.lab ?? null,
          toTeamSeat: toTeam?.seat ?? null,
          replyToId: c.reply_to_id,
          problemId: prob?.id ?? null,
          problemLetter: prob?.letter ?? null,
          text: c.text,
          time: c.time,
          contestTime: c.contest_time,
          answered: Boolean(c.answered),
        };
      });
      threads = groupJudgeClarifications(raw, claimsByClarId);
    }

    if (subsRes.status === "fulfilled" && judgRes.status === "fulfilled") {
      domjudgeOk = true;
      submissionsOk = true;
      const latestBySub = latestJudgementsBySubmission(judgRes.value);
      // Exclude hidden/system DOMjudge teams (e.g. PXL Jury Verification model-solution runs)
      // so problem sync verification never pollutes problemHealth or requires manual approval.
      const contestantSubs = subsRes.value.filter((s) => teamByDjId.has(s.team_id));
      const counts = countPendingSubmissions(contestantSubs, latestBySub, nowMs);
      pendingSubmissions = counts.pendingSubmissions;
      oldestPendingSec = counts.oldestPendingSec;

      const allMappedForHealth: Array<{ problemLetter: string; teamKey: string; verdict: string }> = contestantSubs.map(
        (s) => {
          const prob = probByDjId.get(s.problem_id);
          const j = latestBySub.get(s.id);
          return {
            problemLetter: prob?.letter ?? "?",
            teamKey: s.team_id,
            verdict: j?.verdict ?? "PENDING",
          };
        },
      );

      problemHealth = analyzeProblemHealth(problems, allMappedForHealth);

      submissions = [...contestantSubs]
        .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
        .slice(0, 150)
        .map((s) => {
          const team = teamByDjId.get(s.team_id);
          const prob = probByDjId.get(s.problem_id);
          const j = latestBySub.get(s.id);
          const autoVerdict = j?.verdict ?? "PENDING";
          const rev = reviewBySubId.get(s.id);
          const problemMode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
          const verdict = resolveEffectiveVerdict(problemMode, autoVerdict, rev?.verdict ?? null);
          return {
            id: s.id,
            problemId: prob?.id ?? null,
            teamId: team?.id ?? null,
            teamName: team?.name ?? `Team ${s.team_id}`,
            lab: team?.lab ?? null,
            seat: team?.seat ?? null,
            problemLetter: prob?.letter ?? "?",
            judgingMode: problemMode,
            language: s.language_id,
            verdict,
            autoVerdict,
            manualVerdict: (rev?.verdict as IcpcManualVerdict | undefined) ?? null,
            manualNote: rev?.note ?? null,
            reviewedByName: rev?.reviewerName ?? null,
            maxRunTimeMs: j?.maxRunTimeMs ?? null,
            contestTime: s.contest_time,
            time: s.time ?? null,
          };
        });
    } else if (subsRes.status === "fulfilled" || judgRes.status === "fulfilled") {
      domjudgeOk = true;
      telemetryError = true;
    }

    const firstRejected = [clarsRes, subsRes, judgRes].find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    if (firstRejected) {
      telemetryError = true;
      const err = firstRejected.reason;
      console.error("[icpc/judge] DOMjudge fetch failed", {
        slug: contest.slug,
        domjudgeContestId: djContestId,
        error: err instanceof Error ? { name: err.name, message: err.message, cause: err.cause } : String(err),
      });
      const mgrHint = "Check the linked DOMjudge Contest ID in Admin Studio → Overview.";
      const stdHint = "Ask a contest admin to check the DOMjudge link.";
      if (err instanceof RangeError) {
        domjudgeErrorPair = {
          mgr: `Linked contest ID "${djContestId}" is invalid. ${mgrHint}`,
          std: `Linked contest ID "${djContestId}" is invalid. ${stdHint}`,
        };
      } else if (err instanceof DomjudgeApiError) {
        if (err.status === 404) {
          domjudgeErrorPair = {
            mgr: `Contest "${djContestId}" was not found (HTTP 404). ${mgrHint}`,
            std: `Contest "${djContestId}" was not found (HTTP 404). ${stdHint}`,
          };
        } else if (err.status === 401 || err.status === 403) {
          domjudgeErrorPair = {
            mgr: `API credentials were rejected (HTTP ${err.status}). Check DOMjudge API user permissions.`,
            std: `API credentials were rejected (HTTP ${err.status}). Ask a contest admin to check DOMjudge access.`,
          };
        } else {
          const msg = `Upstream returned HTTP ${err.status} for contest "${djContestId}".`;
          domjudgeErrorPair = { mgr: msg, std: msg };
        }
      } else if (err instanceof SyntaxError) {
        const msg = "Received an unexpected non-JSON response from the judge server.";
        domjudgeErrorPair = { mgr: msg, std: msg };
      } else {
        const msg = "Unreachable (network error or timeout). Auto-retrying…";
        domjudgeErrorPair = { mgr: msg, std: msg };
      }
    }
  }

  const evalRes = evaluateDomjudgeOpsAlerts({
    configured: Boolean(dj),
    ok: domjudgeOk,
    hostsOk,
    activeJudgehosts,
    totalJudgehosts,
    pendingSubmissions,
    oldestPendingSec,
    contestStatus: contest.status,
    telemetryError,
    domjudgeContestLinked: Boolean(djContestId),
  });

  if (opts.notifyCritical && evalRes.alerts.some((a) => a.severity === "critical")) {
    void notifyIcpcStaffDomjudgeAlert({
      contestId: contest.id,
      slug: contest.slug,
      contestTitle: contest.title,
      alerts: evalRes.alerts,
    });
  }

  const nowMsForCounts = Date.now();
  const djClarCounts: JudgeClarificationCounts = { open: 0, answered: 0, broadcasts: 0, archived: 0, total: threads.length };
  for (const t of threads) {
    const bucket = classifyJudgeClarThread(t, clarAutoArchiveMinutes, nowMsForCounts);
    djClarCounts[bucket] += 1;
  }

  return {
    isNativeBackend: false,
    clarAutoArchiveMinutes,
    clarificationCounts: djClarCounts,
    hasMoreClarifications: false,
    totalSubmissionsCount: submissions.length,
    problems: problems.map((p) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      judgingMode: resolveProblemJudgingMode(contest.judgingMode, p.judgingMode),
      statementVersion: p.statementVersion,
    })),
    teams: teams.map((t) => ({
      id: t.id,
      name: t.name,
      lab: t.lab,
      seat: t.seat,
      domjudgeTeamId: t.domjudgeTeamId,
    })),
    threads,
    submissions,
    problemHealth,
    domjudgeHealth: {
      configured: Boolean(dj),
      ok: domjudgeOk,
      hostsOk,
      activeJudgehosts,
      totalJudgehosts,
      pendingSubmissions,
      oldestPendingSec,
      telemetryError,
      pressure: evalRes.pressure,
      alerts: evalRes.alerts,
    },
    unclaimedBalloonsCount,
    domjudgeErrorPair,
    clarificationsOk,
    submissionsOk,
  };
}

type NativeClarRow = typeof icpcClarifications.$inferSelect;
type NativeProbLite = { id: string; letter: string; judgingMode?: IcpcJudgingMode | null };
type NativeTeamLite = { id: string; name: string; lab: string | null; seat: string | null; domjudgeTeamId: string | null };

function mapNativeClarRowToRaw(
  c: NativeClarRow,
  probById: ReadonlyMap<string, Pick<NativeProbLite, "id" | "letter">>,
  teamById: ReadonlyMap<string, NativeTeamLite>,
): RawJudgeClarification {
  const prob = c.problemId ? probById.get(c.problemId) : null;
  const fromTeam = c.fromTeamId ? teamById.get(c.fromTeamId) : null;
  const toTeam = c.toTeamId ? teamById.get(c.toTeamId) : null;
  return {
    id: c.id,
    fromTeamId: fromTeam?.id ?? null,
    fromTeamDjId: fromTeam?.domjudgeTeamId ?? fromTeam?.id ?? null,
    fromTeamName: fromTeam?.name ?? null,
    fromTeamLab: fromTeam?.lab ?? null,
    fromTeamSeat: fromTeam?.seat ?? null,
    toTeamId: toTeam?.id ?? null,
    toTeamDjId: toTeam?.domjudgeTeamId ?? toTeam?.id ?? null,
    toTeamName: toTeam?.name ?? null,
    toTeamLab: toTeam?.lab ?? null,
    toTeamSeat: toTeam?.seat ?? null,
    replyToId: c.parentId,
    problemId: prob?.id ?? null,
    problemLetter: prob?.letter ?? null,
    text: c.body,
    time: c.createdAt.toISOString(),
    contestTime: c.contestTime,
    answered: c.answered,
    isBroadcast: c.isBroadcast,
    archivedAt: c.archivedAt ? c.archivedAt.toISOString() : null,
  };
}

type NativeSubLite = {
  id: string;
  problemId: string;
  teamId: string | null;
  language: string;
  submittedAt: Date;
  contestTimeMs: number;
  autoVerdict: string | null;
  manualVerdict: string | null;
  manualNote: string | null;
  manualByName: string | null;
  effectiveVerdict: string;
  maxRunTimeMs: number | null;
};

function mapNativeSubRowToJudgeSub(
  s: NativeSubLite,
  contestJudgingMode: IcpcJudgingMode,
  probById: ReadonlyMap<string, NativeProbLite>,
  teamById: ReadonlyMap<string, Pick<NativeTeamLite, "id" | "name" | "lab" | "seat">>,
): JudgeSubRow {
  const team = s.teamId ? teamById.get(s.teamId) : null;
  const prob = probById.get(s.problemId);
  const problemMode = resolveProblemJudgingMode(contestJudgingMode, prob?.judgingMode ?? null);
  return {
    id: s.id,
    problemId: s.problemId,
    teamId: team?.id ?? null,
    teamName: team?.name ?? "Staff / Solo",
    lab: team?.lab ?? null,
    seat: team?.seat ?? null,
    problemLetter: prob?.letter ?? "?",
    judgingMode: problemMode,
    language: s.language,
    verdict: s.effectiveVerdict,
    autoVerdict: s.autoVerdict ?? "PENDING",
    manualVerdict: (s.manualVerdict as IcpcManualVerdict | null) ?? null,
    manualNote: s.manualNote ?? null,
    reviewedByName: s.manualByName ?? null,
    maxRunTimeMs: s.maxRunTimeMs ?? null,
    contestTime: formatContestClock(s.contestTimeMs),
    time: s.submittedAt.toISOString(),
  };
}

function matchTeamIdsByQuery(
  teams: ReadonlyArray<{ id: string; name: string; lab: string | null; seat: string | null }>,
  cleanQ: string,
): string[] {
  const qLower = cleanQ.toLowerCase();
  return teams
    .filter(
      (t) =>
        t.name.toLowerCase().includes(qLower) ||
        (t.lab ?? "").toLowerCase().includes(qLower) ||
        (t.seat ?? "").toLowerCase().includes(qLower),
    )
    .map((t) => t.id);
}

/**
 * Paginated, newest-first server-side clarification query for large 5-hour contests.
 * Supports Open / Answered / Broadcasts / Archived tabs, problem filter, and keyword/team search.
 */
export async function queryNativeJudgeClarificationsPage(params: {
  contestId: string;
  tab: JudgeClarTab;
  problemLetter?: string | null;
  query?: string | null;
  cursorIso?: string | null;
  limit?: number;
}): Promise<{
  threads: JudgeClarThread[];
  nextCursor: string | null;
  hasMore: boolean;
  clarAutoArchiveMinutes: ClarAutoArchiveMinutes;
}> {
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 50)));
  const [problems, teams, rawAutoArchive] = await Promise.all([
    db
      .select({ id: icpcProblems.id, letter: icpcProblems.letter })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, params.contestId)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, params.contestId)),
    getKv(clarAutoArchiveKvKey(params.contestId)),
  ]);

  const clarAutoArchiveMinutes = parseClarAutoArchiveMinutes(rawAutoArchive);
  const probById = new Map(problems.map((p) => [p.id, p]));
  const probByLetter = new Map(problems.map((p) => [p.letter.toUpperCase(), p]));
  const teamById = new Map(teams.map((t) => [t.id, t]));

  const nowMs = Date.now();
  const autoArchiveCutoffIso =
    clarAutoArchiveMinutes > 0
      ? new Date(nowMs - clarAutoArchiveMinutes * 60_000).toISOString()
      : null;

  const conditions = [eq(icpcClarifications.contestId, params.contestId)];

  // Problem filter
  const probFilter = params.problemLetter?.trim().toUpperCase();
  if (probFilter && probFilter !== "ALL") {
    if (probFilter === "GENERAL") {
      conditions.push(isNull(icpcClarifications.problemId));
    } else {
      const matched = probByLetter.get(probFilter);
      if (!matched) {
        return { threads: [], nextCursor: null, hasMore: false, clarAutoArchiveMinutes };
      }
      conditions.push(eq(icpcClarifications.problemId, matched.id));
    }
  }

  // Microsecond-exact composite keyset cursor (created_at DESC, id DESC)
  const parsedCursor = parseCompositeCursor(params.cursorIso);
  if (parsedCursor) {
    if (parsedCursor.id) {
      conditions.push(
        sql`(${icpcClarifications.createdAt}, ${icpcClarifications.id}) < (COALESCE((SELECT c_cur.created_at FROM icpc_clarifications c_cur WHERE c_cur.contest_id = ${params.contestId} AND c_cur.id = ${parsedCursor.id}), ${parsedCursor.iso}::timestamptz), ${parsedCursor.id})`,
      );
    } else {
      conditions.push(lt(icpcClarifications.createdAt, new Date(parsedCursor.iso)));
    }
  }

  // Tab filter on root rows
  const hasBroadcastReplySql = sql`EXISTS (SELECT 1 FROM icpc_clarifications r WHERE r.contest_id = ${icpcClarifications.contestId} AND r.parent_id = ${icpcClarifications.id} AND r.is_broadcast = true)`;
  const lastActivityExpr = sql`COALESCE((SELECT max(r.created_at) FROM icpc_clarifications r WHERE r.contest_id = ${icpcClarifications.contestId} AND r.parent_id = ${icpcClarifications.id}), ${icpcClarifications.createdAt})`;

  if (params.tab === "open") {
    conditions.push(eq(icpcClarifications.authorRole, "team"));
    conditions.push(eq(icpcClarifications.answered, false));
  } else if (params.tab === "broadcasts") {
    conditions.push(
      or(
        and(eq(icpcClarifications.authorRole, "judge"), isNull(icpcClarifications.parentId)),
        and(eq(icpcClarifications.authorRole, "team"), eq(icpcClarifications.answered, true), hasBroadcastReplySql),
      )!,
    );
  } else if (params.tab === "archived") {
    conditions.push(eq(icpcClarifications.authorRole, "team"));
    conditions.push(eq(icpcClarifications.answered, true));
    conditions.push(sql`NOT ${hasBroadcastReplySql}`);
    if (autoArchiveCutoffIso) {
      conditions.push(
        or(
          isNotNull(icpcClarifications.archivedAt),
          sql`${lastActivityExpr} <= ${autoArchiveCutoffIso}::timestamptz`,
        )!,
      );
    } else {
      conditions.push(isNotNull(icpcClarifications.archivedAt));
    }
  } else {
    // "answered" (active non-archived private Q&As)
    conditions.push(eq(icpcClarifications.authorRole, "team"));
    conditions.push(eq(icpcClarifications.answered, true));
    conditions.push(sql`NOT ${hasBroadcastReplySql}`);
    conditions.push(isNull(icpcClarifications.archivedAt));
    if (autoArchiveCutoffIso) {
      conditions.push(sql`${lastActivityExpr} > ${autoArchiveCutoffIso}::timestamptz`);
    }
  }

  // Keyword / team / desk search
  const cleanQ = params.query?.trim().slice(0, 120) ?? "";
  if (cleanQ) {
    const matchedTeamIds = matchTeamIdsByQuery(teams, cleanQ);
    const pattern = `%${escapeSqlLike(cleanQ)}%`;
    const searchClauses = [
      ilike(icpcClarifications.body, pattern),
      sql`EXISTS (SELECT 1 FROM icpc_clarifications r WHERE r.contest_id = ${icpcClarifications.contestId} AND r.parent_id = ${icpcClarifications.id} AND r.body ILIKE ${pattern})`,
    ];
    if (matchedTeamIds.length > 0) {
      searchClauses.push(inArray(icpcClarifications.fromTeamId, matchedTeamIds));
      searchClauses.push(inArray(icpcClarifications.toTeamId, matchedTeamIds));
    }
    conditions.push(or(...searchClauses)!);
  }

  const rootRows = await db
    .select()
    .from(icpcClarifications)
    .where(and(...conditions))
    .orderBy(desc(icpcClarifications.createdAt), desc(icpcClarifications.id))
    .limit(limit + 1);

  const hasMore = rootRows.length > limit;
  const pageRoots = hasMore ? rootRows.slice(0, limit) : rootRows;
  const rootIds = pageRoots.filter((r) => r.authorRole === "team").map((r) => r.id);

  // Load replies and judge claims ONLY for the <=50 returned pageRoots (never full-contest claim joins).
  const [replies, claims] =
    rootIds.length > 0
      ? await Promise.all([
          db
            .select()
            .from(icpcClarifications)
            .where(
              and(
                eq(icpcClarifications.contestId, params.contestId),
                inArray(icpcClarifications.parentId, rootIds),
              ),
            )
            .orderBy(asc(icpcClarifications.createdAt)),
          db
            .select({
              clarificationId: icpcClarificationClaims.clarificationId,
              claimedByUserId: icpcClarificationClaims.claimedBy,
              claimedBySeatId: icpcClarificationClaims.claimedBySeatId,
              claimedByStoredName: icpcClarificationClaims.claimedByName,
              claimedAt: icpcClarificationClaims.claimedAt,
              userName: users.name,
            })
            .from(icpcClarificationClaims)
            .leftJoin(users, eq(icpcClarificationClaims.claimedBy, users.id))
            .where(
              and(
                eq(icpcClarificationClaims.contestId, params.contestId),
                inArray(icpcClarificationClaims.clarificationId, rootIds),
              ),
            ),
        ])
      : [[], []];

  const claimsByClarId = new Map<string, ClarificationClaimInfo>(
    claims
      .filter((c) => Boolean(c.claimedByUserId || c.claimedBySeatId))
      .map((c) => [
        c.clarificationId,
        {
          claimedByUserId: c.claimedByUserId ?? `seat:${c.claimedBySeatId}`,
          claimedByName: c.userName ?? c.claimedByStoredName ?? "Judge",
          claimedAt: c.claimedAt.toISOString(),
        },
      ]),
  );

  const rawClars: RawJudgeClarification[] = [...pageRoots, ...replies].map((c) =>
    mapNativeClarRowToRaw(c, probById, teamById),
  );
  const threads = groupJudgeClarifications(rawClars, claimsByClarId);
  const lastRoot = hasMore && pageRoots.length > 0 ? pageRoots[pageRoots.length - 1]! : null;
  const nextCursor = lastRoot ? encodeCompositeCursor(lastRoot.createdAt.toISOString(), lastRoot.id) : null;

  return { threads, nextCursor, hasMore, clarAutoArchiveMinutes };
}

/**
 * Filtered, newest-first paginated search across ALL native contest submissions (10,000+ rows).
 */
export async function queryNativeJudgeSubmissionsPage(params: {
  contestId: string;
  contestJudgingMode: IcpcJudgingMode;
  problemLetter?: string | null;
  verdict?: string | null;
  query?: string | null;
  cursorIso?: string | null;
  limit?: number;
}): Promise<{
  submissions: JudgeSubRow[];
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 50)));
  const [problems, teams] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        judgingMode: icpcProblems.judgingMode,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, params.contestId)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, params.contestId)),
  ]);

  const probById = new Map(problems.map((p) => [p.id, p]));
  const probByLetter = new Map(problems.map((p) => [p.letter.toUpperCase(), p]));
  const teamById = new Map(teams.map((t) => [t.id, t]));

  const conditions = [eq(icpcSubmissions.contestId, params.contestId)];

  const probFilter = params.problemLetter?.trim().toUpperCase();
  if (probFilter && probFilter !== "ALL") {
    const matched = probByLetter.get(probFilter);
    if (!matched) return { submissions: [], nextCursor: null, hasMore: false };
    conditions.push(eq(icpcSubmissions.problemId, matched.id));
  }

  const verdictFilter = params.verdict?.trim().toUpperCase();
  if (verdictFilter && verdictFilter !== "ALL") {
    conditions.push(eq(icpcSubmissions.effectiveVerdict, verdictFilter));
  }

  // Microsecond-exact composite keyset cursor (submitted_at DESC, id DESC)
  const parsedCursor = parseCompositeCursor(params.cursorIso);
  if (parsedCursor) {
    if (parsedCursor.id) {
      conditions.push(
        sql`(${icpcSubmissions.submittedAt}, ${icpcSubmissions.id}) < (COALESCE((SELECT s_cur.submitted_at FROM icpc_submissions s_cur WHERE s_cur.contest_id = ${params.contestId} AND s_cur.id = ${parsedCursor.id}), ${parsedCursor.iso}::timestamptz), ${parsedCursor.id})`,
      );
    } else {
      conditions.push(lt(icpcSubmissions.submittedAt, new Date(parsedCursor.iso)));
    }
  }

  const cleanQ = params.query?.trim().slice(0, 120) ?? "";
  if (cleanQ) {
    const matchedTeamIds = matchTeamIdsByQuery(teams, cleanQ);
    const pattern = `%${escapeSqlLike(cleanQ)}%`;
    const searchClauses = [
      ilike(icpcSubmissions.id, pattern),
      ilike(icpcSubmissions.effectiveVerdict, pattern),
      ilike(icpcSubmissions.language, pattern),
    ];
    if (matchedTeamIds.length > 0) {
      searchClauses.push(inArray(icpcSubmissions.teamId, matchedTeamIds));
    }
    conditions.push(or(...searchClauses)!);
  }

  const rows = await db
    .select({
      id: icpcSubmissions.id,
      problemId: icpcSubmissions.problemId,
      teamId: icpcSubmissions.teamId,
      language: icpcSubmissions.language,
      submittedAt: icpcSubmissions.submittedAt,
      contestTimeMs: icpcSubmissions.contestTimeMs,
      autoVerdict: icpcSubmissions.autoVerdict,
      manualVerdict: icpcSubmissions.manualVerdict,
      manualNote: icpcSubmissions.manualNote,
      manualByName: icpcSubmissions.manualByName,
      effectiveVerdict: icpcSubmissions.effectiveVerdict,
      maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
    })
    .from(icpcSubmissions)
    .where(and(...conditions))
    .orderBy(desc(icpcSubmissions.submittedAt), desc(icpcSubmissions.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const submissions = pageRows.map((s) =>
    mapNativeSubRowToJudgeSub(s, params.contestJudgingMode, probById, teamById),
  );
  const lastRow = hasMore && pageRows.length > 0 ? pageRows[pageRows.length - 1]! : null;
  const nextCursor = lastRow ? encodeCompositeCursor(lastRow.submittedAt.toISOString(), lastRow.id) : null;

  return { submissions, nextCursor, hasMore };
}

export type ClarificationJudgeActor = {
  userId: string | null;
  seatId: string | null;
  displayName: string;
};

/**
 * Atomically claim a clarification for a judge (Arena user or Lab PC temporary pass)
 * so other judges immediately see who is handling it and stop receiving unhandled alerts.
 */
export async function claimClarificationAtomic(
  contestId: string,
  clarificationId: string,
  actor: ClarificationJudgeActor,
): Promise<{ ok: true; newlyClaimed: boolean } | { ok: false; error: string }> {
  const inserted = await db
    .insert(icpcClarificationClaims)
    .values({
      contestId,
      clarificationId,
      claimedBy: actor.userId,
      claimedBySeatId: actor.seatId,
      claimedByName: actor.displayName.slice(0, 80),
    })
    .onConflictDoNothing()
    .returning({ id: icpcClarificationClaims.id });

  if (inserted.length > 0) {
    invalidateJudgeConsoleCache(contestId);
    return { ok: true, newlyClaimed: true };
  }

  const [existing] = await db
    .select({
      claimedBy: icpcClarificationClaims.claimedBy,
      claimedBySeatId: icpcClarificationClaims.claimedBySeatId,
      claimedByName: icpcClarificationClaims.claimedByName,
      userName: users.name,
    })
    .from(icpcClarificationClaims)
    .leftJoin(users, eq(icpcClarificationClaims.claimedBy, users.id))
    .where(
      and(
        eq(icpcClarificationClaims.contestId, contestId),
        eq(icpcClarificationClaims.clarificationId, clarificationId),
      ),
    )
    .limit(1);

  if (
    (actor.userId && existing?.claimedBy === actor.userId) ||
    (actor.seatId && existing?.claimedBySeatId === actor.seatId)
  ) {
    return { ok: true, newlyClaimed: false };
  }
  const holderName = existing?.userName ?? existing?.claimedByName;
  return {
    ok: false,
    error: holderName ? `Already being handled by ${holderName}.` : "Already taken by another judge.",
  };
}

/** Record (upsert) which judge actually answered a clarification so attribution matches the responder. */
export async function recordClarificationHandler(
  contestId: string,
  clarificationId: string,
  actor: ClarificationJudgeActor,
): Promise<void> {
  const now = new Date();
  await db
    .insert(icpcClarificationClaims)
    .values({
      contestId,
      clarificationId,
      claimedBy: actor.userId,
      claimedBySeatId: actor.seatId,
      claimedByName: actor.displayName.slice(0, 80),
    })
    .onConflictDoUpdate({
      target: [icpcClarificationClaims.contestId, icpcClarificationClaims.clarificationId],
      set: {
        claimedBy: actor.userId,
        claimedBySeatId: actor.seatId,
        claimedByName: actor.displayName.slice(0, 80),
        claimedAt: now,
      },
    });
  invalidateJudgeConsoleCache(contestId);
}

export async function releaseClarificationClaim(
  contestId: string,
  clarificationId: string,
  actor: ClarificationJudgeActor,
  isManager: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ownerClause = actor.userId
    ? eq(icpcClarificationClaims.claimedBy, actor.userId)
    : actor.seatId
      ? eq(icpcClarificationClaims.claimedBySeatId, actor.seatId)
      : null;

  if (!isManager && !ownerClause) {
    return { ok: false, error: "Claim not found or held by another judge." };
  }

  const whereClause = isManager
    ? and(
        eq(icpcClarificationClaims.contestId, contestId),
        eq(icpcClarificationClaims.clarificationId, clarificationId),
      )
    : and(
        eq(icpcClarificationClaims.contestId, contestId),
        eq(icpcClarificationClaims.clarificationId, clarificationId),
        ownerClause!,
      );

  const deleted = await db
    .delete(icpcClarificationClaims)
    .where(whereClause)
    .returning({ id: icpcClarificationClaims.id });

  if (deleted.length === 0) {
    return { ok: false, error: "Claim not found or held by another judge." };
  }
  invalidateJudgeConsoleCache(contestId);
  return { ok: true };
}
