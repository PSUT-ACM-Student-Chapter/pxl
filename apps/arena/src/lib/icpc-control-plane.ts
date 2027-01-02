import "server-only";
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import {
  db,
  icpcBalloons,
  icpcJudgeAuditLog,
  icpcProblems,
  icpcSubmissionReviews,
  icpcTeams,
  type icpcContests,
} from "@/db";
import {
  blindHourKvKey,
  computeDomjudgeFreezeBeforeEndMs,
  DOMJUDGE_DURATION_HEADROOM_MS,
  evaluateBlindHourState,
  parseBlindHourPolicy,
  type BlindHourEvaluation,
  type IcpcBlindHourPolicy,
} from "./icpc-blind-hour";
import { getDomjudgeClient, latestJudgementsBySubmission } from "./icpc-client";
import {
  invalidateNativeClarificationsCache,
  invalidateNativeTeamSubmissionsCache,
  isNativeBackedContest,
  loadNativeScoreboardInputs,
} from "./icpc-native-judge";
import {
  areIcpcStatementsOpen,
  computeContestScoreboard,
  resolveIcpcContestStatus,
  resolveProblemJudgingMode,
  summarizeContestJudgingModes,
  type ComputedScoreboardRow,
  type IcpcContestStatus,
  type IcpcJudgeBackend,
  type IcpcManualVerdict,
} from "./icpc-rules";
import { computeProblemSolveStats, type ProblemBalloonStatus, type ProblemSolveStats } from "./icpc-hub-problems";
import {
  bumpContestScoreboardGen,
  getContestScoreboardGen,
  getGlobalByteLruCache,
  getGlobalTtlCache,
  getIcpcConfigGen,
} from "./icpc-runtime-cache";
import {
  evictIncrementalScoreboardView,
  getIncrementalScoreboard,
  IncrementalScoreboardState,
  invalidateIncrementalScoreboard,
  setIncrementalScoreboard,
} from "./icpc-scoreboard-delta";
import { buildPreSerializedEtagPayload, type PreSerializedEtagPayload } from "./icpc-etag";
import {
  isUnofficialCategory,
  parseStandingsPolicy,
  standingsPolicyKvKey,
  type IcpcStandingsPolicy,
  type IcpcStandingsScope,
} from "./icpc-standings-policy";
import { isUpsolvingActive, parseUpsolvingPolicy, upsolvingPolicyKvKey, type IcpcUpsolvingPolicy } from "./icpc-upsolving";
import {
  codeArchivePolicyKvKey,
  isOwnTeamCodeAvailable,
  isPublicAcceptedAvailable,
  parseCodeArchivePolicy,
  type IcpcCodeArchivePolicy,
} from "./icpc-code-policy";
import { getIcpcScalingSettings } from "./icpc-scaling-settings";
import { getKv } from "./kv";

export { computeDomjudgeFreezeBeforeEndMs, DOMJUDGE_DURATION_HEADROOM_MS };

export type ContestControlSlice = Pick<
  typeof icpcContests.$inferSelect,
  | "id"
  | "slug"
  | "status"
  | "startsAt"
  | "endsAt"
  | "isFrozen"
  | "freezeMinutesBeforeEnd"
  | "judgingMode"
  | "domjudgeContestId"
> & {
  judgeBackend?: IcpcJudgeBackend;
};

export type EffectiveContestState = {
  nowMs: number;
  status: IcpcContestStatus;
  startsAtMs: number;
  endsAtMs: number;
  statementsOpen: boolean;
  isRunningWindow: boolean;
  blindHour: BlindHourEvaluation;
  blindHourPolicy: IcpcBlindHourPolicy;
  isEffectivelyFrozen: boolean;
  freezeStartsAtMs: number | null;
  effectiveFreezeCutoffMs: number | null;
  upsolvingPolicy: IcpcUpsolvingPolicy;
  upsolvingActive: boolean;
  standingsPolicy: IcpcStandingsPolicy;
  codeArchivePolicy: IcpcCodeArchivePolicy;
  ownTeamCodeAvailable: boolean;
  publicAcceptedAvailable: boolean;
};

type CachedContestPolicies = {
  blindHourPolicy: IcpcBlindHourPolicy;
  upsolvingPolicy: IcpcUpsolvingPolicy;
  standingsPolicy: IcpcStandingsPolicy;
  codeArchivePolicy: IcpcCodeArchivePolicy;
};

const CONTEST_POLICIES_TTL_MS = 15_000;
const contestPoliciesCache = getGlobalTtlCache<CachedContestPolicies>("icpc:contest-policies", 200);

const CONTEST_BALLOONS_TTL_MS = 10_000;
const contestBalloonsByTeamCache = getGlobalTtlCache<
  ReadonlyMap<string, Readonly<Record<string, ProblemBalloonStatus>>>
>("icpc:contest-balloons-by-team", 100);

const CONTEST_REVIEWS_TTL_MS = 10_000;
const contestReviewsBySubCache = getGlobalTtlCache<ReadonlyMap<string, IcpcManualVerdict>>(
  "icpc:contest-reviews-by-sub",
  100,
);

const BALLOON_STATUS_RANK: Record<ProblemBalloonStatus, number> = {
  delivered: 1,
  unclaimed: 2,
  claimed: 3,
};

/** Targeted invalidation for contest balloons-by-team cache (called only when balloons actually change). */
export function invalidateContestBalloonsByTeamCache(contestId: string): void {
  contestBalloonsByTeamCache.deletePrefix(`${contestId}:`);
}

/**
 * Contest-wide singleflight cache of balloon statuses indexed by `teamId -> problemId -> status`.
 * Replaces N per-team Postgres queries on `/api/icpc/[slug]/state` with 1 query every 10s
 * (invalidated immediately when a balloon is awarded, claimed, delivered, or revoked).
 */
export async function getCachedContestBalloonsByTeam(
  contestId: string,
): Promise<ReadonlyMap<string, Readonly<Record<string, ProblemBalloonStatus>>>> {
  const key = `${contestId}:c${getIcpcConfigGen()}`;
  return contestBalloonsByTeamCache.getOrLoad(key, CONTEST_BALLOONS_TTL_MS, async () => {
    const rows = await db
      .select({
        teamId: icpcBalloons.teamId,
        problemId: icpcBalloons.problemId,
        status: icpcBalloons.status,
      })
      .from(icpcBalloons)
      .where(
        and(
          eq(icpcBalloons.contestId, contestId),
          isNotNull(icpcBalloons.teamId),
          isNotNull(icpcBalloons.problemId),
        ),
      );
    const byTeam = new Map<string, Record<string, ProblemBalloonStatus>>();
    for (const row of rows) {
      if (!row.teamId || !row.problemId) continue;
      let map = byTeam.get(row.teamId);
      if (!map) {
        map = {};
        byTeam.set(row.teamId, map);
      }
      const prev = map[row.problemId];
      if (!prev || BALLOON_STATUS_RANK[row.status] > BALLOON_STATUS_RANK[prev]) {
        map[row.problemId] = row.status;
      }
    }
    return byTeam;
  });
}

/**
 * Contest-wide singleflight cache of manual judge verdicts (`domjudgeSubmissionId -> verdict`).
 * Replaces per-team `icpc_submission_reviews` queries on `/state` and scoreboard builds.
 */
export async function getCachedContestReviewsBySub(
  contestId: string,
): Promise<ReadonlyMap<string, IcpcManualVerdict>> {
  const key = `${contestId}:c${getIcpcConfigGen()}`;
  return contestReviewsBySubCache.getOrLoad(key, CONTEST_REVIEWS_TTL_MS, async () => {
    const rows = await db
      .select({
        domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId,
        verdict: icpcSubmissionReviews.verdict,
      })
      .from(icpcSubmissionReviews)
      .where(eq(icpcSubmissionReviews.contestId, contestId));
    return new Map<string, IcpcManualVerdict>(
      rows.map((r) => [r.domjudgeSubmissionId, r.verdict as IcpcManualVerdict]),
    );
  });
}

/**
 * Single source of truth for a contest's effective runtime state across
 * `/state`, `/scoreboard`, `/resolver`, `/submit`, `/clarifications`,
 * `/judge/live`, and `/balloons/live`.
 */
export async function getEffectiveContestState(
  contest: Pick<
    ContestControlSlice,
    "id" | "status" | "startsAt" | "endsAt" | "isFrozen" | "freezeMinutesBeforeEnd"
  >,
  nowMs: number = Date.now(),
): Promise<EffectiveContestState> {
  const policiesKey = `${contest.id}:c${getIcpcConfigGen()}`;
  const { blindHourPolicy, upsolvingPolicy, standingsPolicy, codeArchivePolicy } =
    await contestPoliciesCache.getOrLoad(
      policiesKey,
      CONTEST_POLICIES_TTL_MS,
      async () => {
        const [rawBlindHour, rawUpsolving, rawStandings, rawCodeArchive] = await Promise.all([
          getKv(blindHourKvKey(contest.id)),
          getKv(upsolvingPolicyKvKey(contest.id)),
          getKv(standingsPolicyKvKey(contest.id)),
          getKv(codeArchivePolicyKvKey(contest.id)),
        ]);
        return {
          blindHourPolicy: parseBlindHourPolicy(rawBlindHour),
          upsolvingPolicy: parseUpsolvingPolicy(rawUpsolving),
          standingsPolicy: parseStandingsPolicy(rawStandings),
          codeArchivePolicy: parseCodeArchivePolicy(rawCodeArchive),
        };
      },
    );

  const startsAtMs = contest.startsAt.getTime();
  const endsAtMs = contest.endsAt.getTime();
  const status = resolveIcpcContestStatus(contest.status, startsAtMs, endsAtMs, nowMs);

  const statementsOpen = areIcpcStatementsOpen(status, startsAtMs, endsAtMs, nowMs);
  const isRunningWindow = status === "running" && statementsOpen;

  const blindHour = evaluateBlindHourState({
    contestStatus: status,
    isFrozenFlag: contest.isFrozen,
    endsAtMs,
    freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
    policy: blindHourPolicy,
    nowMs,
  });

  const upsolvingActive =
    !isRunningWindow &&
    (status === "ended" || status === "archived") &&
    isUpsolvingActive(status, upsolvingPolicy);

  const ownTeamCodeAvailable =
    !isRunningWindow && isOwnTeamCodeAvailable(status, codeArchivePolicy);
  const publicAcceptedAvailable =
    !isRunningWindow && isPublicAcceptedAvailable(status, codeArchivePolicy);

  return {
    nowMs,
    status,
    startsAtMs,
    endsAtMs,
    statementsOpen,
    isRunningWindow,
    blindHour,
    blindHourPolicy,
    isEffectivelyFrozen: blindHour.isEffectivelyFrozen,
    freezeStartsAtMs: blindHour.freezeStartsAtMs,
    effectiveFreezeCutoffMs: blindHour.effectiveFreezeCutoffMs,
    upsolvingPolicy,
    upsolvingActive,
    standingsPolicy,
    codeArchivePolicy,
    ownTeamCodeAvailable,
    publicAcceptedAvailable,
  };
}

// ---------------------------------------------------------------------------
// Singleflight + short-TTL scoreboard cache (prevents 100-team thundering herd)
// ---------------------------------------------------------------------------

type CachedScoreboardPayload = {
  problems: Array<{ id: string; letter: string; title: string; balloonColor: string; domjudgeProblemId: string | null }>;
  rows: ComputedScoreboardRow[];
  officialRows: ComputedScoreboardRow[];
  hasUnofficialTeams: boolean;
  solveStatsByProblemId: Record<string, ProblemSolveStats> | null;
  officialSolveStatsByProblemId: Record<string, ProblemSolveStats> | null;
  domjudgeConnected: boolean;
  preSerialized?: Map<string, PreSerializedEtagPayload>;
};

const SCOREBOARD_CACHE_TTL_MS = 2_500;
const scoreboardCache = getGlobalTtlCache<CachedScoreboardPayload>("icpc:scoreboard", 24);

export function invalidateContestScoreboardCache(contestId: string): void {
  const prefix = `${contestId}:`;
  bumpContestScoreboardGen(contestId);
  scoreboardCache.deletePrefix(prefix);
  contestPoliciesCache.deletePrefix(prefix);
  contestBalloonsByTeamCache.deletePrefix(prefix);
  contestReviewsBySubCache.deletePrefix(prefix);
  invalidateIncrementalScoreboard(contestId);
  invalidateNativeTeamSubmissionsCache(contestId);
  invalidateNativeClarificationsCache(contestId);
}

export function invalidateContestDomjudgeCaches(domjudgeContestId: string | null | undefined): void {
  if (!domjudgeContestId) return;
  const prefix = `${domjudgeContestId}:`;
  getGlobalTtlCache("icpc:sub-final-judgement", 1_500).deletePrefix(prefix);
  getGlobalTtlCache("icpc:sub-meta", 2_000).deletePrefix(prefix);
  getGlobalByteLruCache("icpc:sub-source", {
    maxBytes: 24 * 1024 * 1024,
    maxEntries: 2_000,
  }).deletePrefix(prefix);
  const dj = getDomjudgeClient();
  if (!dj) return;
  dj.invalidateContestCache(domjudgeContestId);
}

async function loadRawScoreboardInputs(
  contest: Pick<ContestControlSlice, "id" | "judgingMode" | "domjudgeContestId" | "judgeBackend">,
) {
  if (isNativeBackedContest(contest.judgeBackend)) {
    const native = await loadNativeScoreboardInputs(contest.id);
    return {
      problems: native.problems,
      teams: native.teams,
      domjudgeConnected: true as const,
      submissions: native.submissions,
      verdicts: native.verdicts,
    };
  }

  const [problems, teams] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        balloonColor: icpcProblems.balloonColor,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
        judgingMode: icpcProblems.judgingMode,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        affiliation: icpcTeams.affiliation,
        category: icpcTeams.category,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
        penaltyAdjustmentMin: icpcTeams.penaltyAdjustmentMin,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
  ]);

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return { problems, teams, domjudgeConnected: false as const, submissions: [], verdicts: new Map<string, string>() };
  }

  const djId = contest.domjudgeContestId;
  const summary = summarizeContestJudgingModes(contest.judgingMode, problems);
  const needAuto = summary.hasAuto || contest.judgingMode === "auto";
  const needManual = summary.hasManual || contest.judgingMode !== "auto";

  const [allSubs, allJudgements, manualReviews] = await Promise.all([
    dj.listSubmissionsCached(djId, 3_000),
    needAuto ? dj.listJudgementsCached(djId, 3_000) : Promise.resolve([]),
    needManual ? getCachedContestReviewsBySub(contest.id) : Promise.resolve(new Map<string, IcpcManualVerdict>()),
  ]);

  const latestBySub = needAuto ? latestJudgementsBySubmission(allJudgements) : new Map();
  const probByDjId = new Map(
    problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]),
  );

  const verdicts = new Map<string, string>();
  for (const s of allSubs) {
    const prob = probByDjId.get(s.problem_id);
    const mode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
    if (mode !== "auto") {
      const mv = manualReviews.get(s.id);
      if (mv) verdicts.set(s.id, mv);
    } else {
      const j = latestBySub.get(s.id);
      if (j?.verdict) verdicts.set(s.id, j.verdict);
    }
  }

  return {
    problems,
    teams,
    domjudgeConnected: true as const,
    submissions: allSubs.map((s) => ({
      id: s.id,
      teamDjId: s.team_id,
      problemDjId: s.problem_id,
      timeIso: s.time,
    })),
    verdicts,
  };
}

/**
 * Compute (with per-contest singleflight + 2.5s TTL cache) the authoritative Arena
 * scoreboard for BOTH `auto` and `auto_manual` contests.
 * `actorTeamId` is applied after cache retrieval so all teams share one cached board.
 */
export async function computeCachedContestScoreboard(
  contest: ContestControlSlice,
  effective: EffectiveContestState,
  opts: { publicOnly: boolean; actorTeamId: string | null; scope?: IcpcStandingsScope; ttlMs?: number },
): Promise<{
  problems: Array<{ id: string; letter: string; title: string; balloonColor: string }>;
  rows: ComputedScoreboardRow[];
  hasUnofficialTeams: boolean;
  solveStatsByProblemId: Record<string, ProblemSolveStats> | null;
  domjudgeConnected: boolean;
  getOrBuildPreSerialized: (
    variantKey: string,
    buildHashPayload: () => Record<string, unknown>,
  ) => PreSerializedEtagPayload;
}> {
  const freezeCutoffMs = effective.isEffectivelyFrozen ? effective.effectiveFreezeCutoffMs : null;
  const ttlMs =
    opts.ttlMs ??
    (await getIcpcScalingSettings().catch(() => null))?.scoreboardCacheTtlMs ??
    SCOREBOARD_CACHE_TTL_MS;
  const viewKey = opts.publicOnly ? "public" : "staff";
  const isNative = isNativeBackedContest(contest.judgeBackend);

  // Fast path for native contests: serve directly from the warm in-memory incremental scoreboard
  // engine (updated in O(subs_on_cell + T log T) per verdict) with ZERO SQL queries!
  const currentSbGen = getContestScoreboardGen(contest.id);
  if (isNative) {
    const warm = getIncrementalScoreboard(contest.id, viewKey);
    if (warm) {
      if (
        warm.isFresh(currentSbGen, effective.nowMs) &&
        warm.matchesWindow(effective.startsAtMs, effective.endsAtMs, freezeCutoffMs)
      ) {
        const view = warm.getMemoizedView();
        const scopedRows = opts.scope === "official" ? view.officialRows : view.rows;
        const solveStatsByProblemId =
          opts.scope === "official" ? view.officialSolveStatsByProblemId : view.solveStatsByProblemId;
        return {
          problems: warm.problemHeaders,
          rows: opts.actorTeamId
            ? scopedRows.map((r) => (r.teamId === opts.actorTeamId ? { ...r, isMe: true } : r))
            : scopedRows,
          hasUnofficialTeams: warm.hasUnofficialTeams,
          solveStatsByProblemId,
          domjudgeConnected: true,
          getOrBuildPreSerialized: (variantKey, buildHashPayload) =>
            opts.actorTeamId
              ? buildPreSerializedEtagPayload(buildHashPayload())
              : warm.getOrBuildPreSerialized(variantKey, buildHashPayload),
        };
      }
      // Immediately evict expired or window-mismatched warm engine so verdict bursts never reuse it.
      evictIncrementalScoreboardView(contest.id, viewKey);
    }
  }

  // Bound the warm snapshot's lifetime to the next automatic freeze/end transition so public SSE
  // deltas can never leak frozen verdicts when wall-clock time crosses `freezeStartsAtMs`.
  const validUntilMs =
    !effective.isEffectivelyFrozen &&
    effective.freezeStartsAtMs !== null &&
    effective.freezeStartsAtMs > effective.nowMs
      ? effective.freezeStartsAtMs
      : effective.isEffectivelyFrozen && effective.endsAtMs > effective.nowMs
        ? effective.endsAtMs
        : null;

  const cacheKey = `${contest.id}:sb${currentSbGen}:${opts.publicOnly ? "pub" : "staff"}:${freezeCutoffMs ?? "none"}:${effective.endsAtMs}`;
  const base = await scoreboardCache.getOrLoad(cacheKey, ttlMs, async () => {
    const loadGen = getContestScoreboardGen(contest.id);
    const inputs = await loadRawScoreboardInputs(contest);
    const hasUnofficialTeams = inputs.teams.some(
      (t) => (!opts.publicOnly || !t.isDisqualified) && isUnofficialCategory(t.category),
    );
    const problemHeaders = inputs.problems.map((p) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      balloonColor: p.balloonColor,
    }));

    let rows: ComputedScoreboardRow[];
    let officialRows: ComputedScoreboardRow[];
    let solveStatsByProblemId: Record<string, ProblemSolveStats> | null;
    let officialSolveStatsByProblemId: Record<string, ProblemSolveStats> | null;

    if (isNative && inputs.domjudgeConnected) {
      const engine = new IncrementalScoreboardState({
        contestId: contest.id,
        problems: inputs.problems,
        problemHeaders,
        teams: inputs.teams,
        submissions: inputs.submissions,
        verdicts: inputs.verdicts,
        contestStartsAtMs: effective.startsAtMs,
        contestEndsAtMs: effective.endsAtMs,
        freezeCutoffMs,
        publicOnly: opts.publicOnly,
        scope: "all",
        syncedCacheGen: loadGen,
        loadedAtMs: Date.now(),
        validUntilMs,
      });
      // Only install the warm engine if no mutation committed while Postgres was loading inputs.
      if (getContestScoreboardGen(contest.id) === loadGen) {
        setIncrementalScoreboard(contest.id, viewKey, engine);
      }
      const view = engine.getMemoizedView();
      rows = view.rows;
      officialRows = view.officialRows;
      solveStatsByProblemId = view.solveStatsByProblemId;
      officialSolveStatsByProblemId = view.officialSolveStatsByProblemId;
    } else {
      rows = inputs.domjudgeConnected
        ? computeContestScoreboard({
            submissions: inputs.submissions,
            verdicts: inputs.verdicts,
            problems: inputs.problems,
            teams: inputs.teams,
            contestStartsAtMs: effective.startsAtMs,
            contestEndsAtMs: effective.endsAtMs,
            freezeCutoffMs,
            publicOnly: opts.publicOnly,
            actorTeamId: null,
            scope: "all",
          })
        : [];
      officialRows = hasUnofficialTeams
        ? rows.filter((r) => !isUnofficialCategory(r.category))
        : rows;
      solveStatsByProblemId = inputs.domjudgeConnected
        ? computeProblemSolveStats(rows, inputs.problems)
        : null;
      officialSolveStatsByProblemId = inputs.domjudgeConnected
        ? hasUnofficialTeams
          ? computeProblemSolveStats(officialRows, inputs.problems)
          : solveStatsByProblemId
        : null;
    }
    return {
      problems: inputs.problems,
      rows,
      officialRows,
      hasUnofficialTeams,
      solveStatsByProblemId,
      officialSolveStatsByProblemId,
      domjudgeConnected: inputs.domjudgeConnected,
      preSerialized: new Map<string, PreSerializedEtagPayload>(),
    };
  });

  const scopedRows = opts.scope === "official" ? base.officialRows : base.rows;
  const solveStatsByProblemId =
    opts.scope === "official" ? base.officialSolveStatsByProblemId : base.solveStatsByProblemId;

  return {
    problems: base.problems.map((p) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      balloonColor: p.balloonColor,
    })),
    rows: opts.actorTeamId
      ? scopedRows.map((r) => (r.teamId === opts.actorTeamId ? { ...r, isMe: true } : r))
      : scopedRows,
    hasUnofficialTeams: base.hasUnofficialTeams,
    solveStatsByProblemId,
    domjudgeConnected: base.domjudgeConnected,
    getOrBuildPreSerialized: (variantKey, buildHashPayload) => {
      if (opts.actorTeamId) {
        return buildPreSerializedEtagPayload(buildHashPayload());
      }
      const store = (base.preSerialized ??= new Map<string, PreSerializedEtagPayload>());
      const existing = store.get(variantKey);
      if (existing) return existing;
      if (store.size >= 8) store.clear();
      const built = buildPreSerializedEtagPayload(buildHashPayload());
      store.set(variantKey, built);
      return built;
    },
  };
}

/**
 * Compute BOTH the frozen snapshot and the final unfrozen snapshot for the
 * Closing Ceremony ICPC Resolver using the unified Arena scoreboard engine.
 * Works identically in `auto` and `auto_manual` modes, and respects extensions,
 * freeze duration, penalty adjustments, and disqualifications.
 */
export async function computeContestResolverData(
  contest: ContestControlSlice,
  effective: EffectiveContestState,
) {
  const inputs = await loadRawScoreboardInputs(contest);
  const categoryByTeamId = new Map(inputs.teams.map((t) => [t.id, t.category]));

  if (!inputs.domjudgeConnected) {
    return {
      domjudgeConnected: false as const,
      problems: inputs.problems.map((p) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        balloonColor: p.balloonColor,
      })),
      frozenRows: [],
      finalRows: [],
      hasFrozenPending: false,
    };
  }

  // Strictly anchor the resolver to the actual blind-hour start (never epoch 0 or pre-blind-hour submissions).
  // Respect an earlier manual freeze if an admin froze before the scheduled blind hour.
  const manualFrozenMs = effective.blindHourPolicy.manualFrozenAt
    ? Date.parse(effective.blindHourPolicy.manualFrozenAt)
    : Number.NaN;
  const validManualFrozenMs =
    Number.isFinite(manualFrozenMs) && manualFrozenMs > effective.startsAtMs && manualFrozenMs < effective.endsAtMs
      ? manualFrozenMs
      : null;
  const freezeCutoffMs =
    effective.freezeStartsAtMs !== null && validManualFrozenMs !== null
      ? Math.min(effective.freezeStartsAtMs, validManualFrozenMs)
      : effective.freezeStartsAtMs ?? validManualFrozenMs;

  const finalComputed = computeContestScoreboard({
    submissions: inputs.submissions,
    verdicts: inputs.verdicts,
    problems: inputs.problems,
    teams: inputs.teams,
    contestStartsAtMs: effective.startsAtMs,
    contestEndsAtMs: effective.endsAtMs,
    freezeCutoffMs: null,
    publicOnly: true,
    actorTeamId: null,
  });

  // Track which (teamId, problemLetter) pairs actually have submissions during the frozen blind hour
  const blindHourCells = new Set<string>();
  if (freezeCutoffMs !== null) {
    const teamIdByDjId = new Map(
      inputs.teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t.id]),
    );
    const letterByDjId = new Map(
      inputs.problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p.letter]),
    );
    for (const sub of inputs.submissions) {
      const subMs = Date.parse(sub.timeIso);
      if (!Number.isFinite(subMs) || subMs < freezeCutoffMs || subMs >= effective.endsAtMs) continue;
      const tId = teamIdByDjId.get(sub.teamDjId);
      const letter = letterByDjId.get(sub.problemDjId);
      if (tId && letter) blindHourCells.add(`${tId}:${letter}`);
    }
  }

  const frozenComputed =
    freezeCutoffMs === null
      ? finalComputed.map((row) => ({
          ...row,
          problems: row.problems.map((c) => ({ ...c, pending: 0 })),
        }))
      : computeContestScoreboard({
          submissions: inputs.submissions,
          verdicts: inputs.verdicts,
          problems: inputs.problems,
          teams: inputs.teams,
          contestStartsAtMs: effective.startsAtMs,
          contestEndsAtMs: effective.endsAtMs,
          freezeCutoffMs,
          publicOnly: true,
          actorTeamId: null,
        }).map((row) => ({
          ...row,
          problems: row.problems.map((c) =>
            c.pending > 0 && !blindHourCells.has(`${row.teamId}:${c.letter}`)
              ? { ...c, pending: 0 }
              : c,
          ),
        }));

  const attachCategory = (rows: ComputedScoreboardRow[]) =>
    rows.map((r) => ({
      rank: r.rank,
      teamId: r.teamId,
      teamName: r.teamName,
      affiliation: r.affiliation,
      category: categoryByTeamId.get(r.teamId) ?? ("official" as const),
      solved: r.solved,
      penalty: r.penalty,
      problems: r.problems,
    }));

  const frozenRows = attachCategory(frozenComputed);
  const finalRows = attachCategory(finalComputed);
  const hasFrozenPending = frozenRows.some((r) => r.problems.some((c) => !c.solved && c.pending > 0));

  return {
    domjudgeConnected: true as const,
    problems: inputs.problems.map((p) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      balloonColor: p.balloonColor,
    })),
    frozenRows,
    finalRows,
    hasFrozenPending,
  };
}

// ---------------------------------------------------------------------------
// Append-only Judge & Control-Plane Audit Log
// ---------------------------------------------------------------------------

export type IcpcAuditAction = typeof icpcJudgeAuditLog.$inferInsert.action;
export type IcpcAuditTargetType = typeof icpcJudgeAuditLog.$inferInsert.targetType;

export type IcpcAuditEntry = {
  id: string;
  actorName: string;
  action: IcpcAuditAction;
  targetType: IcpcAuditTargetType;
  targetId: string;
  summary: string;
  details: Record<string, unknown>;
  createdAt: string;
};

type DbOrTx = Pick<typeof db, "insert">;

export async function logIcpcAudit(
  dbOrTx: DbOrTx,
  entry: {
    contestId: string;
    actorUserId: string | null;
    actorName: string;
    action: IcpcAuditAction;
    targetType: IcpcAuditTargetType;
    targetId: string;
    summary: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await dbOrTx.insert(icpcJudgeAuditLog).values({
    contestId: entry.contestId,
    actorUserId: entry.actorUserId,
    actorName: entry.actorName.slice(0, 120),
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId.slice(0, 120),
    summary: entry.summary.slice(0, 400),
    details: entry.details ?? {},
  });
}

export async function listSubmissionAuditHistory(
  contestId: string,
  submissionId: string,
  limit = 20,
): Promise<IcpcAuditEntry[]> {
  const rows = await db
    .select({
      id: icpcJudgeAuditLog.id,
      actorName: icpcJudgeAuditLog.actorName,
      action: icpcJudgeAuditLog.action,
      targetType: icpcJudgeAuditLog.targetType,
      targetId: icpcJudgeAuditLog.targetId,
      summary: icpcJudgeAuditLog.summary,
      details: icpcJudgeAuditLog.details,
      createdAt: icpcJudgeAuditLog.createdAt,
    })
    .from(icpcJudgeAuditLog)
    .where(
      and(
        eq(icpcJudgeAuditLog.contestId, contestId),
        eq(icpcJudgeAuditLog.targetType, "submission"),
        eq(icpcJudgeAuditLog.targetId, submissionId),
      ),
    )
    .orderBy(desc(icpcJudgeAuditLog.createdAt))
    .limit(limit);

  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listContestAuditLog(
  contestId: string,
  limit = 50,
): Promise<IcpcAuditEntry[]> {
  const rows = await db
    .select({
      id: icpcJudgeAuditLog.id,
      actorName: icpcJudgeAuditLog.actorName,
      action: icpcJudgeAuditLog.action,
      targetType: icpcJudgeAuditLog.targetType,
      targetId: icpcJudgeAuditLog.targetId,
      summary: icpcJudgeAuditLog.summary,
      details: icpcJudgeAuditLog.details,
      createdAt: icpcJudgeAuditLog.createdAt,
    })
    .from(icpcJudgeAuditLog)
    .where(eq(icpcJudgeAuditLog.contestId, contestId))
    .orderBy(desc(icpcJudgeAuditLog.createdAt))
    .limit(limit);

  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));
}
