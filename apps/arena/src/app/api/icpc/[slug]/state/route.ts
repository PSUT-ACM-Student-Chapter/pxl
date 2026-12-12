import { and, asc, eq, inArray } from "drizzle-orm";
import { db, icpcProblems, icpcSubmissionReviews, icpcTeams } from "@/db";
import { getIcpcContestBySlug, hasProblemStatement } from "@/lib/icpc";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { areIcpcStatementsOpen, resolveEffectiveVerdict, type IcpcManualVerdict } from "@/lib/icpc-rules";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { canActorViewSubmissionDetails } from "@/lib/icpc-submissions";
import { isUpsolvingActive, parseUpsolvingPolicy, upsolvingPolicyKvKey } from "@/lib/icpc-upsolving";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";
import { getKv } from "@/lib/kv";

// In-memory throttle: update icpc_teams.last_seen_at at most once per 60s per team.
const LAST_SEEN_TOUCH_MS = 60_000;
const lastSeenTouchByTeam = new Map<string, number>();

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
 * Single fanout endpoint polled by PXL IDE Contest Cockpit: returns contest clock,
 * team info, problem list with cached samples, full problemVerdicts map, and recent submissions.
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

  if (actor.teamId && contest.status !== "ended" && contest.status !== "archived") {
    touchTeamLastSeen(actor.teamId, Date.now());
  }

  const contestStarted = areIcpcStatementsOpen(contest.status, contest.startsAt, contest.endsAt);
  const canHaveUpsolving = contest.status === "ended" || contest.status === "archived";
  const [rawUpsolving, problems] = await Promise.all([
    canHaveUpsolving ? getKv(upsolvingPolicyKvKey(contest.id)) : Promise.resolve(null),
    actor.isStaff || contestStarted
      ? db
          .select()
          .from(icpcProblems)
          .where(eq(icpcProblems.contestId, contest.id))
          .orderBy(asc(icpcProblems.letter))
      : Promise.resolve([]),
  ]);
  const upsolvingPolicy = parseUpsolvingPolicy(rawUpsolving);

  const statementAvail =
    problems.length > 0
      ? await Promise.all(problems.map((p) => hasProblemStatement(contest.id, p.id, p.statementVersion)))
      : [];

  const probByDjId = new Map(problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]));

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
  const problemVerdicts: Record<string, "AC" | "PENDING" | "ATTEMPTED"> = {};

  const dj = getDomjudgeClient();
  if (dj && contest.domjudgeContestId && actor.domjudgeTeamId && contestStarted) {
    try {
      const [allSubs, allJudgements] = await Promise.all([
        dj.listSubmissionsCached(contest.domjudgeContestId, 3_000),
        dj.listJudgementsCached(contest.domjudgeContestId, 3_000),
      ]);
      const latestJudgementBySub = latestJudgementsBySubmission(allJudgements);
      const teamSubs = allSubs
        .filter((s) => s.team_id === actor.domjudgeTeamId)
        .sort((a, b) => (Date.parse(a.time) || 0) - (Date.parse(b.time) || 0));

      const teamSubIds = teamSubs.map((s) => s.id);
      const manualRows =
        contest.judgingMode === "auto_manual" && teamSubIds.length > 0
          ? await db
              .select({
                domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId,
                verdict: icpcSubmissionReviews.verdict,
              })
              .from(icpcSubmissionReviews)
              .where(
                and(
                  eq(icpcSubmissionReviews.contestId, contest.id),
                  inArray(icpcSubmissionReviews.domjudgeSubmissionId, teamSubIds),
                ),
              )
          : [];
      const manualBySub = new Map<string, IcpcManualVerdict>(
        manualRows.map((r) => [r.domjudgeSubmissionId, r.verdict]),
      );

      // Aggregate per-problem verdicts across ALL team submissions before slicing display list to 50.
      for (const s of teamSubs) {
        const p = probByDjId.get(s.problem_id);
        const pid = p?.id ?? s.problem_id;
        const prev = problemVerdicts[pid];
        if (prev === "AC") continue;
        const v = resolveEffectiveVerdict(
          contest.judgingMode,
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
          const verdict = resolveEffectiveVerdict(contest.judgingMode, j?.verdict, manualBySub.get(s.id));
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
      // Keep cockpit responsive even if DOMjudge is momentarily unreachable
    }
  }

  const canViewSubmissionDetails = await canActorViewSubmissionDetails(contest, actor);

  return reply({
      ok: true,
      serverNowMs: Date.now(),
      contest: {
        id: contest.id,
        slug: contest.slug,
        shortCode: contest.shortCode,
        title: contest.title,
        status: contest.status,
        isFrozen: contest.isFrozen,
        idePolicy: contest.idePolicy,
        ideRestrictions: normalizeIdeRestrictions(contest.ideRestrictions),
        judgingMode: contest.judgingMode,
        blockPostAcSubmissions: contest.blockPostAcSubmissions,
        showSubmissionDetails: contest.showSubmissionDetails,
        submissionCooldownSec: contest.submissionCooldownSec,
        announcements: contest.announcements ?? [],
        startsAt: contest.startsAt.toISOString(),
        endsAt: contest.endsAt.toISOString(),
        upsolving: {
          active: isUpsolvingActive(contest.status, upsolvingPolicy),
          enabled: upsolvingPolicy.enabled,
          codeforcesUrl: upsolvingPolicy.codeforcesUrl,
          note: upsolvingPolicy.note,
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
    problems: problems.map((p, idx) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      balloonColor: p.balloonColor,
      balloonLabel: p.balloonLabel,
      timeLimitMs: p.timeLimitMs,
      memoryLimitMb: p.memoryLimitMb,
      statementVersion: p.statementVersion,
      hasStatementPdf: Boolean(p.statementPath),
      hasStatementText: Boolean(statementAvail[idx]),
      samples: p.samples,
    })),
    problemVerdicts,
    submissions,
  });
}
