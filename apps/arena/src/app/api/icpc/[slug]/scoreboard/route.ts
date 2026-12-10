import { asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeams } from "@/db";
import { getIcpcContestBySlug } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/scoreboard
 * Single-source fanout cached scoreboard (gated by auth & contest start, aligned by problem ID).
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

  const contestStarted = contest.status === "running" || contest.status === "ended" || contest.status === "archived";
  if (!actor.isStaff && !contestStarted) {
    return reply({ ok: true, isFrozen: contest.isFrozen, problems: [], rows: [] });
  }

  const publicOnly = !actor.isStaff;

  const [problems, teams] = await Promise.all([
    db.select().from(icpcProblems).where(eq(icpcProblems.contestId, contest.id)).orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        affiliation: icpcTeams.affiliation,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
  ]);

  const teamByDjId = new Map(teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]));

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return reply({
      ok: true,
      isFrozen: contest.isFrozen,
      problems: problems.map((p) => ({ id: p.id, letter: p.letter, balloonColor: p.balloonColor })),
      rows: [],
    });
  }

  try {
    const board = await dj.getScoreboardCached(contest.domjudgeContestId, { publicOnly, ttlMs: 3_000 });
    return reply({
      ok: true,
      isFrozen: contest.isFrozen,
      contestTime: board.contest_time,
      problems: problems.map((p) => ({ id: p.id, letter: p.letter, balloonColor: p.balloonColor })),
      rows: board.rows.map((r) => {
        const team = teamByDjId.get(r.team_id);
        const byDjProbId = new Map(r.problems.map((p) => [p.problem_id, p]));
        return {
          rank: r.rank,
          teamId: team?.id ?? r.team_id,
          teamName: team?.name ?? `Team ${r.team_id}`,
          affiliation: team?.affiliation ?? null,
          isMe: Boolean(actor.teamId && team?.id === actor.teamId),
          solved: r.score.num_solved,
          penalty: r.score.total_time,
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
      }),
    });
  } catch {
    return reply({
      ok: true,
      isFrozen: contest.isFrozen,
      problems: problems.map((p) => ({ id: p.id, letter: p.letter, balloonColor: p.balloonColor })),
      rows: [],
    });
  }
}
