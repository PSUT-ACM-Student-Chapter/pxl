import { asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient, type ClicsScoreboard } from "@/lib/icpc-client";
import { sortAndRankRows, type ResolverRowInput } from "@/lib/icpc-resolver";

export const dynamic = "force-dynamic";

type TeamMeta = {
  id: string;
  name: string;
  affiliation: string | null;
  category: "official" | "unofficial" | "guest";
  domjudgeTeamId: string | null;
  penaltyAdjustmentMin: number;
  isDisqualified: boolean;
};

type ProblemMeta = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  domjudgeProblemId: string | null;
};

function mapScoreboardRows(
  board: Readonly<ClicsScoreboard>,
  problems: readonly ProblemMeta[],
  teamByDjId: ReadonlyMap<string, TeamMeta>,
): ResolverRowInput[] {
  const rows: ResolverRowInput[] = [];

  for (const r of board.rows) {
    const team = teamByDjId.get(r.team_id);
    if (team?.isDisqualified) continue;
    const byDjProbId = new Map(r.problems.map((p) => [p.problem_id, p]));
    const adj = team?.penaltyAdjustmentMin ?? 0;

    rows.push({
      rank: r.rank,
      teamId: team?.id ?? r.team_id,
      teamName: team?.name ?? `Team ${r.team_id}`,
      affiliation: team?.affiliation ?? null,
      category: team?.category ?? "official",
      solved: r.score.num_solved,
      penalty: Math.max(0, r.score.total_time + adj),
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
    });
  }

  return sortAndRankRows(rows);
}

/**
 * GET /api/icpc/[slug]/resolver
 * Strictly staff-only (`icpc.manage` or `icpc.judge`): returns both frozen and unfrozen
 * standings snapshots to power the Closing-Ceremony ICPC Resolver animation.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const user = await currentUser();
  const allowed = await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge"], contest.id);
  if (!allowed) return reply({ ok: false, error: "Forbidden." }, 403);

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

  const durationMin = Math.max(
    1,
    Math.round((contest.endsAt.getTime() - contest.startsAt.getTime()) / 60_000),
  );
  const meta = {
    slug: contest.slug,
    title: contest.title,
    status: contest.status,
    isFrozen: contest.isFrozen,
    durationMin,
    freezeMinutes: contest.freezeMinutesBeforeEnd,
  };
  const publicProblems = problems.map((p) => ({
    id: p.id,
    letter: p.letter,
    title: p.title,
    balloonColor: p.balloonColor,
  }));

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return reply({
      ok: true,
      contest: meta,
      domjudgeConnected: false,
      problems: publicProblems,
      frozenRows: [],
      finalRows: [],
      hasFrozenPending: false,
    });
  }

  try {
    const [frozenBoard, finalBoard] = await Promise.all([
      dj.getScoreboardCached(contest.domjudgeContestId, { publicOnly: true, ttlMs: 3_000 }),
      dj.getScoreboardCached(contest.domjudgeContestId, { publicOnly: false, ttlMs: 3_000 }),
    ]);

    const teamByDjId = new Map(
      teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]),
    );
    const frozenRows = mapScoreboardRows(frozenBoard, problems, teamByDjId);
    const finalRows = mapScoreboardRows(finalBoard, problems, teamByDjId);
    const hasFrozenPending = frozenRows.some((r) =>
      r.problems.some((c) => !c.solved && c.pending > 0),
    );

    return reply({
      ok: true,
      contest: meta,
      domjudgeConnected: true,
      problems: publicProblems,
      frozenRows,
      finalRows,
      hasFrozenPending,
    });
  } catch (err) {
    console.error("[icpc/resolver] failed to fetch DOMjudge scoreboards:", (err as Error).message);
    return reply(
      {
        ok: false,
        error: "Could not load frozen & final standings from DOMjudge.",
      },
      502,
    );
  }
}
