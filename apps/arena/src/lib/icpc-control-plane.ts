import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  icpcContests,
  icpcJudgeAuditLog,
  icpcProblems,
  icpcSubmissionReviews,
  icpcTeams,
} from "@/db";
import {
  blindHourKvKey,
  evaluateBlindHourState,
  parseBlindHourPolicy,
  type BlindHourEvaluation,
  type IcpcBlindHourPolicy,
} from "./icpc-blind-hour";
import { getDomjudgeClient, latestJudgementsBySubmission } from "./icpc-client";
import {
  areIcpcStatementsOpen,
  computeContestScoreboard,
  resolveIcpcContestStatus,
  type ComputedScoreboardRow,
  type IcpcContestStatus,
  type IcpcJudgingMode,
} from "./icpc-rules";
import { isUpsolvingActive, parseUpsolvingPolicy, upsolvingPolicyKvKey, type IcpcUpsolvingPolicy } from "./icpc-upsolving";
import { endContestSessionForTarget } from "./ide-contest";
import { getKv } from "./kv";

const autoEndInFlight = new Set<string>();

/**
 * Extra duration headroom added when creating a DOMjudge contest so mid-contest
 * +15m/+30m Arena extensions and post-contest upsolving always grade cleanly on
 * DOMjudge without being rejected as `too_late`, while Arena's `endsAt` remains
 * the strict authoritative submission and scoring cutoff.
 */
export const DOMJUDGE_DURATION_HEADROOM_MS = 2 * 3600_000;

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
>;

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
};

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
  const [rawBlindHour, rawUpsolving] = await Promise.all([
    getKv(blindHourKvKey(contest.id)),
    getKv(upsolvingPolicyKvKey(contest.id)),
  ]);

  const startsAtMs = contest.startsAt.getTime();
  const endsAtMs = contest.endsAt.getTime();
  const status = resolveIcpcContestStatus(contest.status, startsAtMs, endsAtMs, nowMs);

  // Immediately persist time-based contest end & close linked IDE Contest Mode session
  // instead of waiting up to 5 minutes for the next cron tick.
  if (
    status === "ended" &&
    (contest.status === "running" || contest.status === "scheduled") &&
    !autoEndInFlight.has(contest.id)
  ) {
    autoEndInFlight.add(contest.id);
    void (async () => {
      try {
        await db
          .update(icpcContests)
          .set({ status: "ended", updatedAt: new Date(nowMs) })
          .where(
            and(
              eq(icpcContests.id, contest.id),
              inArray(icpcContests.status, ["running", "scheduled"]),
            ),
          );
        await endContestSessionForTarget({ icpcContestId: contest.id });
      } catch (err) {
        console.error("[icpc] auto-end contest & session failed:", err);
      } finally {
        autoEndInFlight.delete(contest.id);
      }
    })();
  }

  const statementsOpen = areIcpcStatementsOpen(status, startsAtMs, endsAtMs, nowMs);
  const isRunningWindow = status === "running" && statementsOpen;

  const blindHourPolicy = parseBlindHourPolicy(rawBlindHour);
  const blindHour = evaluateBlindHourState({
    contestStatus: status,
    isFrozenFlag: contest.isFrozen,
    endsAtMs,
    freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
    policy: blindHourPolicy,
    nowMs,
  });

  const upsolvingPolicy = parseUpsolvingPolicy(rawUpsolving);
  const upsolvingActive =
    !isRunningWindow &&
    (status === "ended" || status === "archived") &&
    isUpsolvingActive(status, upsolvingPolicy);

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
  };
}

// ---------------------------------------------------------------------------
// Singleflight + short-TTL scoreboard cache (prevents 100-team thundering herd)
// ---------------------------------------------------------------------------

type CachedScoreboardPayload = {
  problems: Array<{ id: string; letter: string; title: string; balloonColor: string; domjudgeProblemId: string | null }>;
  rows: ComputedScoreboardRow[];
  domjudgeConnected: boolean;
  expiresAt: number;
};

const SCOREBOARD_CACHE_TTL_MS = 2_500;
const scoreboardCache = new Map<string, CachedScoreboardPayload>();
const scoreboardInflight = new Map<string, { promise: Promise<Omit<CachedScoreboardPayload, "expiresAt">>; invalidated: boolean }>();

export function invalidateContestScoreboardCache(contestId: string): void {
  const prefix = `${contestId}:`;
  for (const key of scoreboardCache.keys()) {
    if (key.startsWith(prefix)) scoreboardCache.delete(key);
  }
  for (const [key, token] of scoreboardInflight) {
    if (key.startsWith(prefix)) {
      token.invalidated = true;
      scoreboardInflight.delete(key);
    }
  }
}

export function invalidateContestDomjudgeCaches(domjudgeContestId: string | null | undefined): void {
  if (!domjudgeContestId) return;
  const dj = getDomjudgeClient();
  if (!dj) return;
  dj.invalidateContestCache(domjudgeContestId);
}

async function loadRawScoreboardInputs(contest: Pick<ContestControlSlice, "id" | "judgingMode" | "domjudgeContestId">) {
  const [problems, teams] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        balloonColor: icpcProblems.balloonColor,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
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
  const judgingMode: IcpcJudgingMode = contest.judgingMode;

  if (judgingMode === "auto_manual") {
    const [allSubs, manualRows] = await Promise.all([
      dj.listSubmissionsCached(djId, 3_000),
      db
        .select({
          domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId,
          verdict: icpcSubmissionReviews.verdict,
        })
        .from(icpcSubmissionReviews)
        .where(eq(icpcSubmissionReviews.contestId, contest.id)),
    ]);
    const verdicts = new Map<string, string>(manualRows.map((r) => [r.domjudgeSubmissionId, r.verdict]));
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

  const [allSubs, allJudgements] = await Promise.all([
    dj.listSubmissionsCached(djId, 3_000),
    dj.listJudgementsCached(djId, 3_000),
  ]);
  const latestBySub = latestJudgementsBySubmission(allJudgements);
  const verdicts = new Map<string, string>();
  for (const [subId, j] of latestBySub) {
    verdicts.set(subId, j.verdict);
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
  opts: { publicOnly: boolean; actorTeamId: string | null },
): Promise<{
  problems: Array<{ id: string; letter: string; title: string; balloonColor: string }>;
  rows: ComputedScoreboardRow[];
  domjudgeConnected: boolean;
}> {
  const freezeCutoffMs = effective.isEffectivelyFrozen ? effective.effectiveFreezeCutoffMs : null;
  const cacheKey = `${contest.id}:${opts.publicOnly ? "pub" : "staff"}:${freezeCutoffMs ?? "none"}:${effective.endsAtMs}`;
  const now = Date.now();
  const cached = scoreboardCache.get(cacheKey);
  let base: Omit<CachedScoreboardPayload, "expiresAt">;

  if (cached && cached.expiresAt > now) {
    base = cached;
  } else {
    const existing = scoreboardInflight.get(cacheKey);
    if (existing) {
      base = await existing.promise;
    } else {
      const token = {
        promise: null as unknown as Promise<Omit<CachedScoreboardPayload, "expiresAt">>,
        invalidated: false,
      };
      const promise = loadRawScoreboardInputs(contest)
        .then((inputs) => {
          const rows = inputs.domjudgeConnected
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
              })
            : [];
          const result: Omit<CachedScoreboardPayload, "expiresAt"> = {
            problems: inputs.problems,
            rows,
            domjudgeConnected: inputs.domjudgeConnected,
          };
          if (!token.invalidated) {
            if (scoreboardCache.size > 100) {
              const oldest = scoreboardCache.keys().next().value;
              if (oldest !== undefined) scoreboardCache.delete(oldest);
            }
            scoreboardCache.set(cacheKey, { ...result, expiresAt: Date.now() + SCOREBOARD_CACHE_TTL_MS });
          }
          return result;
        })
        .finally(() => {
          if (scoreboardInflight.get(cacheKey) === token) {
            scoreboardInflight.delete(cacheKey);
          }
        });
      token.promise = promise;
      scoreboardInflight.set(cacheKey, token);
      base = await promise;
    }
  }

  return {
    problems: base.problems.map((p) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      balloonColor: p.balloonColor,
    })),
    rows: opts.actorTeamId
      ? base.rows.map((r) => (r.teamId === opts.actorTeamId ? { ...r, isMe: true } : r))
      : base.rows,
    domjudgeConnected: base.domjudgeConnected,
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
  // If freezeMinutesBeforeEnd === 0, only use manualFrozenAt if an admin manually froze during the contest.
  const manualFrozenMs =
    contest.isFrozen && effective.blindHourPolicy.manualFrozenAt
      ? Date.parse(effective.blindHourPolicy.manualFrozenAt)
      : Number.NaN;
  const freezeCutoffMs =
    effective.freezeStartsAtMs !== null
      ? effective.freezeStartsAtMs
      : Number.isFinite(manualFrozenMs) && manualFrozenMs > effective.startsAtMs
        ? manualFrozenMs
        : null;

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
