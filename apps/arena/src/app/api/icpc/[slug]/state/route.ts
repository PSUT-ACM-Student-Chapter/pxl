import type { IcpcContestState, IcpcProblemVerdict, IcpcSubmissionInfo } from "@pxl/ide-protocol/icpc";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import {
  getIcpcContestBySlug,
  getIcpcContestProblemsCached,
  getIcpcRolePolicy,
  hasProblemStatement,
} from "@/lib/icpc";
import { getDomjudgeClient, groupSubmissionsByTeam, latestJudgementsBySubmission } from "@/lib/icpc-client";
import {
  computeCachedContestScoreboard,
  getCachedContestBalloonsByTeam,
  getCachedContestReviewsBySub,
  getEffectiveContestState,
} from "@/lib/icpc-control-plane";
import { getContestLockdown } from "@/lib/contest-lockdown";
import {
  type ProblemBalloonStatus,
  type ProblemSolveStats,
} from "@/lib/icpc-hub-problems";
import { IcpcLastSeenBatcher } from "@/lib/icpc-last-seen-batcher";
import {
  isNativeBackedContest,
  loadNativeTeamSubmissionsForState,
} from "@/lib/icpc-native-judge";
import {
  hasAnyManualJudgingProblem,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
  type IcpcManualVerdict,
} from "@/lib/icpc-rules";
import { jsonWithEtag } from "@/lib/icpc-etag";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { computeProblemsetBookletVersion } from "@/lib/icpc-problemset-booklet";
import {
  buildSignedProblemsetPdfPath,
  buildSignedStatementPdfPath,
  mintStatementPdfToken,
} from "@/lib/icpc-statement-token";
import { canActorViewSubmissionDetails } from "@/lib/icpc-submissions";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

// Process-wide batched flusher anchored on globalThis: coalesce team activity at most
// once per 60s per team and flush all dirty teams in one deterministic sorted SQL UPDATE every 30s.
const globalForLastSeen = globalThis as typeof globalThis & {
  __pxlIcpcLastSeenBatcher?: IcpcLastSeenBatcher;
};
const lastSeenBatcher = (globalForLastSeen.__pxlIcpcLastSeenBatcher ??= new IcpcLastSeenBatcher({
  onFlush: async (batch) => {
    const payload = JSON.stringify(batch);
    await db.execute(sql`
      UPDATE icpc_teams AS t
      SET last_seen_at = GREATEST(COALESCE(t.last_seen_at, v.ts::timestamptz), v.ts::timestamptz)
      FROM jsonb_to_recordset(${payload}::jsonb) AS v(id uuid, ts text)
      WHERE t.id = v.id
        AND (t.last_seen_at IS NULL OR t.last_seen_at < v.ts::timestamptz)
    `);
  },
  onError: (err) => {
    console.warn("[icpc/state] batched last_seen_at flush failed:", err instanceof Error ? err.message : String(err));
  },
}));

function touchTeamLastSeen(teamId: string, nowMs: number) {
  lastSeenBatcher.touch(teamId, nowMs);
}

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/state
 * Single fanout endpoint polled by PXL IDE Contest Cockpit and Contest Hub: returns contest clock,
 * team info, problem list with cached samples & freeze-safe solve counts, full problemVerdicts map,
 * balloon delivery statuses, and recent submissions.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "GET, OPTIONS");
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { ...cors, "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Unauthorized." }, 401);

  const [effective, contestLockdown, rolePolicy] = await Promise.all([
    getEffectiveContestState(contest),
    getContestLockdown().catch(() => false),
    getIcpcRolePolicy(contest.id),
  ]);

  if (actor.teamId && effective.status !== "ended" && effective.status !== "archived") {
    touchTeamLastSeen(actor.teamId, effective.nowMs);
  }

  const contestStarted = effective.statementsOpen;
  const canSeeSolveCounts = actor.isStaff || rolePolicy.contestantAccess.allowScoreboard;
  const nativeBacked = isNativeBackedContest(contest.judgeBackend);
  const problems =
    actor.isStaff || contestStarted ? await getIcpcContestProblemsCached(contest.id) : [];

  let solveStatsDegraded = false;
  const [statementAvail, solveStatsByProblemId, balloonsByTeam] = await Promise.all([
    problems.length > 0
      ? Promise.all(problems.map((p) => hasProblemStatement(contest.id, p.id, p.statementVersion)))
      : Promise.resolve([] as boolean[]),
    contestStarted && canSeeSolveCounts && (nativeBacked || contest.domjudgeContestId) && problems.length > 0
      ? computeCachedContestScoreboard(contest, effective, {
          publicOnly: !actor.isStaff,
          actorTeamId: null,
          scope: effective.standingsPolicy.hubDefaultScope,
        })
          .then((board): Record<string, ProblemSolveStats> | null =>
            board.domjudgeConnected ? board.solveStatsByProblemId : null,
          )
          .catch(() => {
            solveStatsDegraded = true;
            return null;
          })
      : Promise.resolve(null as Record<string, ProblemSolveStats> | null),
    contestStarted && actor.teamId
      ? getCachedContestBalloonsByTeam(contest.id).catch(
          () => new Map<string, Readonly<Record<string, ProblemBalloonStatus>>>(),
        )
      : Promise.resolve(new Map<string, Readonly<Record<string, ProblemBalloonStatus>>>()),
  ]);

  const balloonStatuses: Readonly<Record<string, ProblemBalloonStatus>> = actor.teamId
    ? (balloonsByTeam.get(actor.teamId) ?? {})
    : {};

  const probByDjId = new Map(problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]));
  const probById = new Map(problems.map((p) => [p.id, { id: p.id, letter: p.letter }]));

  let submissions: IcpcSubmissionInfo[] = [];
  let problemVerdicts: Record<string, IcpcProblemVerdict> = {};
  let djVerdictsLoaded = false;
  let degraded = false;

  if (nativeBacked && actor.teamId && contestStarted) {
    try {
      const nativeState = await loadNativeTeamSubmissionsForState({
        contestId: contest.id,
        teamId: actor.teamId,
        problemsById: probById,
      });
      submissions = nativeState.submissions;
      problemVerdicts = nativeState.problemVerdicts;
      djVerdictsLoaded = true;
    } catch {
      degraded = true;
    }
  } else {
    const dj = getDomjudgeClient();
    const needManualReviews =
      contest.judgingMode !== "auto" || hasAnyManualJudgingProblem(contest.judgingMode, problems);
    if (dj && contest.domjudgeContestId && actor.domjudgeTeamId && contestStarted) {
      try {
        const [allSubs, allJudgements, manualBySub] = await Promise.all([
          dj.listSubmissionsCached(contest.domjudgeContestId, 3_000),
          dj.listJudgementsCached(contest.domjudgeContestId, 3_000),
          needManualReviews
            ? getCachedContestReviewsBySub(contest.id)
            : Promise.resolve(new Map<string, IcpcManualVerdict>()),
        ]);
        djVerdictsLoaded = true;
        const latestJudgementBySub = latestJudgementsBySubmission(allJudgements);
        const teamSubs = groupSubmissionsByTeam(allSubs).get(actor.domjudgeTeamId) ?? [];

        // Aggregate per-problem verdicts across ALL team submissions before slicing display list to 50.
        for (const s of teamSubs) {
          const p = probByDjId.get(s.problem_id);
          const pid = p?.id ?? s.problem_id;
          const prev = problemVerdicts[pid];
          if (prev === "AC") continue;
          const pMode = resolveProblemJudgingMode(contest.judgingMode, p?.judgingMode);
          const v = resolveEffectiveVerdict(
            pMode,
            latestJudgementBySub.get(s.id)?.verdict,
            manualBySub.get(s.id),
          );
          if (v === "AC") problemVerdicts[pid] = "AC";
          else if (v === "PENDING" || v === "QUEUED" || v === "RUNNING" || v === "AWAITING_REVIEW") {
            problemVerdicts[pid] = "PENDING";
          } else if (!prev) {
            problemVerdicts[pid] = "ATTEMPTED";
          }
        }

        submissions = teamSubs
          .slice(-50)
          .reverse()
          .map((s) => {
            const p = probByDjId.get(s.problem_id);
            const j = latestJudgementBySub.get(s.id);
            const pMode = resolveProblemJudgingMode(contest.judgingMode, p?.judgingMode);
            const verdict = resolveEffectiveVerdict(pMode, j?.verdict, manualBySub.get(s.id));
            return {
              id: s.id,
              problemId: p?.id ?? s.problem_id,
              problemLetter: p?.letter ?? "?",
              language: s.language_id,
              verdict,
              maxRunTimeMs: verdict === "AWAITING_REVIEW" ? null : (j?.maxRunTimeMs ?? null),
              contestTime: s.contest_time,
              time: s.time,
            };
          });
      } catch {
        // Keep cockpit responsive even if DOMjudge is momentarily unreachable, but signal `degraded: true`
        // so clients preserve previous verdicts/submissions instead of wiping history.
        degraded = true;
      }
    }
  }

  const visibleBalloonStatuses: Record<string, ProblemBalloonStatus> = {};
  for (const [pid, st] of Object.entries(balloonStatuses)) {
    if (!djVerdictsLoaded || problemVerdicts[pid] === "AC") {
      visibleBalloonStatuses[pid] = st;
    }
  }

  const canViewSubmissionDetails = await canActorViewSubmissionDetails(contest, actor, undefined, {
    allowOwnPostContest: effective.ownTeamCodeAvailable,
  });
  const statementsUnlocked = contestStarted;
  const nowSec = Math.floor(effective.nowMs / 1000);
  const problemsetPdfToken =
    statementsUnlocked && problems.length > 0
      ? mintStatementPdfToken({
          contestId: contest.id,
          target: "booklet",
          version: computeProblemsetBookletVersion(problems, contest),
          nowSec,
        })
      : null;

  const bodyWithoutNow = {
    ok: true as const,
    degraded,
    solveStatsDegraded,
    contest: {
      id: contest.id,
      slug: contest.slug,
      shortCode: contest.shortCode,
      title: contest.title,
      status: effective.status,
      isFrozen: effective.isEffectivelyFrozen,
      contestLockdown,
      ...(problemsetPdfToken
        ? { problemsetPdfUrl: buildSignedProblemsetPdfPath(contest.slug, problemsetPdfToken) }
        : {}),
      idePolicy: contest.idePolicy,
      ideRestrictions: normalizeIdeRestrictions(contest.ideRestrictions),
      judgingMode: contest.judgingMode,
      blockPostAcSubmissions: contest.blockPostAcSubmissions,
      showSubmissionDetails: contest.showSubmissionDetails,
      submissionCooldownSec: contest.submissionCooldownSec,
      allowScoreboard: rolePolicy.contestantAccess.allowScoreboard,
      allowClarifications: rolePolicy.contestantAccess.allowClarifications,
      announcements: contest.announcements ?? [],
      startsAt: contest.startsAt.toISOString(),
      endsAt: contest.endsAt.toISOString(),
      upsolving: {
        active: effective.upsolvingActive,
        enabled: effective.upsolvingPolicy.enabled,
        codeforcesUrl: effective.upsolvingPolicy.codeforcesUrl,
        note: effective.upsolvingPolicy.note,
      },
      codeArchive: {
        ownTeamCodeAvailable: effective.ownTeamCodeAvailable,
        publicAcceptedAvailable: effective.publicAcceptedAvailable,
      },
    },
    actor: {
      teamId: actor.teamId,
      teamName: actor.teamName,
      lab: actor.lab,
      seat: actor.seat,
      isStaff: actor.isStaff,
      canViewSubmissionDetails,
    },
    problems: problems.map((p, idx) => {
      const stats = canSeeSolveCounts && solveStatsByProblemId ? solveStatsByProblemId[p.id] : null;
      const statementPdfToken =
        statementsUnlocked && p.statementPath
          ? mintStatementPdfToken({
              contestId: contest.id,
              target: p.id,
              version: String(p.statementVersion),
              nowSec,
            })
          : null;
      return {
        id: p.id,
        letter: p.letter,
        title: p.title,
        judgingMode: resolveProblemJudgingMode(contest.judgingMode, p.judgingMode),
        balloonColor: p.balloonColor,
        balloonLabel: p.balloonLabel,
        timeLimitMs: p.timeLimitMs,
        memoryLimitMb: p.memoryLimitMb,
        statementVersion: p.statementVersion,
        hasStatementPdf: Boolean(p.statementPath),
        ...(statementPdfToken
          ? { statementPdfUrl: buildSignedStatementPdfPath(contest.slug, p.id, statementPdfToken) }
          : {}),
        hasStatementText: Boolean(statementAvail[idx]),
        samples: p.samples,
        ...(stats
          ? {
              solvedCount: stats.solvedCount,
              attemptedCount: stats.attemptedCount,
            }
          : {}),
      };
    }),
    problemVerdicts,
    balloonStatuses: visibleBalloonStatuses,
    submissions,
  };

  const fullPayload = { ...bodyWithoutNow, serverNowMs: effective.nowMs } satisfies IcpcContestState;
  if (degraded || solveStatsDegraded) {
    return reply(fullPayload);
  }
  return jsonWithEtag(request, fullPayload, {
    cors,
    hashPayload: bodyWithoutNow,
    serverNowMs: effective.nowMs,
  });
}
