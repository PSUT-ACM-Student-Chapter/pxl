import { asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcSubmissionReviews, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { blindHourKvKey, evaluateBlindHourState, parseBlindHourPolicy } from "@/lib/icpc-blind-hour";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { verifyProjectorKey } from "@/lib/icpc-projector";
import { areIcpcStatementsOpen, computeManualScoreboard, type IcpcManualVerdict } from "@/lib/icpc-rules";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";
import { getKv } from "@/lib/kv";

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/scoreboard
 * Single-source fanout cached scoreboard (gated by auth OR private projector key, aligned by problem ID).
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

  const providedKey =
    request.headers.get("x-projector-key") ?? new URL(request.url).searchParams.get("key");

  let isStaff = false;
  let actorTeamId: string | null = null;

  if (providedKey !== null) {
    // Key-authenticated projector requests ALWAYS run in public/frozen mode — never fall back to staff cookies.
    if (!verifyProjectorKey(contest.projectorKey, providedKey)) {
      return reply({ ok: false, error: "Unauthorized." }, 401);
    }
  } else {
    const actor = await resolveIcpcApiActor(request, contest.id);
    if (actor) {
      isStaff = actor.isStaff;
      actorTeamId = actor.teamId;
    } else {
      const user = await currentUser();
      const isBalloonRunner = await hasIcpcPermission(user, "icpc.balloons.run", contest.id);
      if (!isBalloonRunner) return reply({ ok: false, error: "Unauthorized." }, 401);
      isStaff = true;
    }
  }

  const contestStarted = areIcpcStatementsOpen(contest.status, contest.startsAt, contest.endsAt);
  const nowMs = Date.now();
  const blindHourPolicy = parseBlindHourPolicy(await getKv(blindHourKvKey(contest.id)));
  const bh = evaluateBlindHourState({
    contestStatus: contest.status,
    isFrozenFlag: contest.isFrozen,
    endsAtMs: contest.endsAt.getTime(),
    freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
    policy: blindHourPolicy,
    nowMs,
  });
  const freezeStartsAtMs = bh.freezeStartsAtMs;
  const effectiveFrozen = bh.isEffectivelyFrozen;

  const meta = {
    serverNowMs: nowMs,
    status: contest.status,
    startsAt: contest.startsAt.toISOString(),
    endsAt: contest.endsAt.toISOString(),
    freezeMinutesBeforeEnd: Math.max(0, contest.freezeMinutesBeforeEnd),
    freezeStartsAt: freezeStartsAtMs !== null ? new Date(freezeStartsAtMs).toISOString() : null,
    requireUnfreezeApproval: blindHourPolicy.requireUnfreezeApproval,
    awaitingUnfreezeApproval: bh.awaitingUnfreezeApproval,
  };

  if (!isStaff && !contestStarted) {
    return reply({ ok: true, ...meta, isFrozen: effectiveFrozen, problems: [], rows: [] });
  }

  const requestedView = new URL(request.url).searchParams.get("view");
  const publicOnly = !isStaff || requestedView === "frozen";

  const [problems, teams] = await Promise.all([
    db.select().from(icpcProblems).where(eq(icpcProblems.contestId, contest.id)).orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        affiliation: icpcTeams.affiliation,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
        penaltyAdjustmentMin: icpcTeams.penaltyAdjustmentMin,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
  ]);

  const teamByDjId = new Map(teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]));

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return reply({
      ok: true,
      ...meta,
      isFrozen: effectiveFrozen,
      problems: problems.map((p) => ({ id: p.id, letter: p.letter, balloonColor: p.balloonColor })),
      rows: [],
    });
  }

  try {
    if (contest.judgingMode === "auto_manual") {
      const [allSubs, manualRows] = await Promise.all([
        dj.listSubmissionsCached(contest.domjudgeContestId, 3_000),
        db
          .select({
            domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId,
            verdict: icpcSubmissionReviews.verdict,
          })
          .from(icpcSubmissionReviews)
          .where(eq(icpcSubmissionReviews.contestId, contest.id)),
      ]);
      const manualVerdicts = new Map<string, IcpcManualVerdict>(
        manualRows.map((r) => [r.domjudgeSubmissionId, r.verdict]),
      );
      const freezeCutoffMs = effectiveFrozen ? freezeStartsAtMs : null;
      const rows = computeManualScoreboard({
        submissions: allSubs.map((s) => ({
          id: s.id,
          teamDjId: s.team_id,
          problemDjId: s.problem_id,
          timeIso: s.time,
        })),
        manualVerdicts,
        problems: problems.map((p) => ({
          id: p.id,
          letter: p.letter,
          domjudgeProblemId: p.domjudgeProblemId,
        })),
        teams,
        contestStartsAtMs: contest.startsAt.getTime(),
        contestEndsAtMs: contest.endsAt.getTime(),
        freezeCutoffMs,
        publicOnly,
        actorTeamId,
      });
      return reply({
        ok: true,
        ...meta,
        isFrozen: effectiveFrozen,
        problems: problems.map((p) => ({ id: p.id, letter: p.letter, balloonColor: p.balloonColor })),
        rows,
      });
    }

    const board = await dj.getScoreboardCached(contest.domjudgeContestId, { publicOnly, ttlMs: 3_000 });
    const rawRows = board.rows
      .map((r) => {
        const team = teamByDjId.get(r.team_id);
        const byDjProbId = new Map(r.problems.map((p) => [p.problem_id, p]));
        const adj = team?.penaltyAdjustmentMin ?? 0;
        const disqualified = Boolean(team?.isDisqualified);
        return {
          rank: r.rank,
          teamId: team?.id ?? r.team_id,
          teamName: team?.name ?? `Team ${r.team_id}`,
          affiliation: team?.affiliation ?? null,
          isMe: Boolean(actorTeamId && team?.id === actorTeamId),
          isDisqualified: disqualified,
          penaltyAdjustmentMin: adj,
          solved: r.score.num_solved,
          penalty: Math.max(0, r.score.total_time + adj),
          // Always align row cells in exact `problems` header order by domjudgeProblemId.
          problems: problems.map((prob) => {
            const cell = prob.domjudgeProblemId ? byDjProbId.get(prob.domjudgeProblemId) : undefined;
            return {
              letter: prob.letter,
              solved: Boolean(cell?.solved),
              attempts: cell?.num_judged ?? 0,
              pending: cell?.num_pending ?? 0,
              time: cell?.time ?? null,
              firstToSolve: Boolean(cell?.first_to_solve),
            };
          }),
        };
      })
      .filter((r) => isStaff || !r.isDisqualified);

    rawRows.sort((a, b) => {
      if (a.isDisqualified !== b.isDisqualified) return a.isDisqualified ? 1 : -1;
      if (b.solved !== a.solved) return b.solved - a.solved;
      if (a.penalty !== b.penalty) return a.penalty - b.penalty;
      return a.teamName.localeCompare(b.teamName);
    });

    let lastRank = 0;
    let lastSolved = -1;
    let lastPenalty = -1;
    const rows = rawRows.map((row, idx) => {
      if (row.isDisqualified) return { ...row, rank: 0 };
      if (row.solved !== lastSolved || row.penalty !== lastPenalty) {
        lastRank = idx + 1;
        lastSolved = row.solved;
        lastPenalty = row.penalty;
      }
      return { ...row, rank: lastRank };
    });

    return reply({
      ok: true,
      ...meta,
      isFrozen: effectiveFrozen,
      contestTime: board.contest_time,
      problems: problems.map((p) => ({ id: p.id, letter: p.letter, balloonColor: p.balloonColor })),
      rows,
    });
  } catch {
    return reply({
      ok: true,
      ...meta,
      isFrozen: effectiveFrozen,
      problems: problems.map((p) => ({ id: p.id, letter: p.letter, balloonColor: p.balloonColor })),
      rows: [],
    });
  }
}
