import { eq } from "drizzle-orm";
import { db, icpcTeams } from "@/db";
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
import { canActorViewSubmissionDetails } from "@/lib/icpc-submissions";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

// In-memory throttle (anchored on globalThis): update icpc_teams.last_seen_at at most once per 60s per team.
const LAST_SEEN_TOUCH_MS = 60_000;
const globalForLastSeen = globalThis as typeof globalThis & {
  __pxlIcpcLastSeenTouchByTeam?: Map<string, number>;
};
const lastSeenTouchByTeam = (globalForLastSeen.__pxlIcpcLastSeenTouchByTeam ??= new Map<string, number>());

function touchTeamLastSeen(teamId: string, nowMs: number) {
  const prev = lastSeenTouchByTeam.get(teamId) ?? 0;
  if (nowMs - prev < LAST_SEEN_TOUCH_MS) return;
  lastSeenTouchByTeam.delete(teamId);
  lastSeenTouchByTeam.set(teamId, nowMs);
  while (lastSeenTouchByTeam.size > 2_000) {
    const oldest = lastSeenTouchByTeam.keys().next().value;
    if (oldest === undefined) break;
    lastSeenTouchByTeam.delete(oldest);
  }
  void db
    .update(icpcTeams)
    .set({ lastSeenAt: new Date(nowMs) })
    .where(eq(icpcTeams.id, teamId))
    .catch(() => {});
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

  type TeamSubView = {
    id: string;
    problemId: string;
    problemLetter: string;
    language: string;
    verdict: string;
    maxRunTimeMs: number | null;
    contestTime: string;
    time: string;
  };
  let submissions: TeamSubView[] = [];
  let problemVerdicts: Record<string, "AC" | "PENDING" | "ATTEMPTED"> = {};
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

  const bodyWithoutNow = {
    ok: true,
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

  const fullPayload = { ...bodyWithoutNow, serverNowMs: effective.nowMs };
  if (degraded || solveStatsDegraded) {
    return reply(fullPayload);
  }
  return jsonWithEtag(request, fullPayload, {
    cors,
    hashPayload: bodyWithoutNow,
    serverNowMs: effective.nowMs,
  });
}
