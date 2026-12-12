import { asc, eq, inArray } from "drizzle-orm";
import { db, icpcProblems, icpcTeamMembers, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { ceremonyConfigKvKey, parseCeremonyConfig } from "@/lib/icpc-ceremony";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { mapContestScoreboardRows, type ResolverTeamMeta } from "@/lib/icpc-resolver";
import { getKv } from "@/lib/kv";

export const dynamic = "force-dynamic";

/**
 * GET /api/icpc/[slug]/resolver
 * Strictly staff-only (`icpc.manage` or `icpc.judge`): returns both frozen and unfrozen
 * standings snapshots strictly scoped to teams registered in this contest, plus saved
 * closing-ceremony medal & special-prize settings.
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

  const [problems, teams, rawCeremony] = await Promise.all([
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
    getKv(ceremonyConfigKvKey(contest.id)),
  ]);

  const ceremony = parseCeremonyConfig(rawCeremony);

  const teamIds = teams.map((t) => t.id);
  const memberRows =
    teamIds.length > 0
      ? await db
          .select({
            teamId: icpcTeamMembers.teamId,
            displayName: icpcTeamMembers.displayName,
          })
          .from(icpcTeamMembers)
          .where(inArray(icpcTeamMembers.teamId, teamIds))
      : [];

  const membersByTeamId = new Map<string, string[]>();
  for (const m of memberRows) {
    const list = membersByTeamId.get(m.teamId) ?? [];
    list.push(m.displayName);
    membersByTeamId.set(m.teamId, list);
  }

  const contestTeams = teams
    .filter((t) => !t.isDisqualified)
    .map((t) => ({
      id: t.id,
      name: t.name,
      affiliation: t.affiliation,
      members: membersByTeamId.get(t.id) ?? [],
    }));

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
      ceremony,
      contestTeams,
    });
  }

  try {
    const [frozenBoard, finalBoard] = await Promise.all([
      dj.getScoreboardCached(contest.domjudgeContestId, { publicOnly: true, ttlMs: 3_000 }),
      dj.getScoreboardCached(contest.domjudgeContestId, { publicOnly: false, ttlMs: 3_000 }),
    ]);

    const teamByDjId = new Map<string, ResolverTeamMeta>(
      teams
        .filter((t) => t.domjudgeTeamId)
        .map((t) => [
          t.domjudgeTeamId!,
          {
            ...t,
            members: membersByTeamId.get(t.id) ?? [],
          },
        ]),
    );
    const frozenRows = mapContestScoreboardRows(frozenBoard.rows, problems, teamByDjId);
    const finalRows = mapContestScoreboardRows(finalBoard.rows, problems, teamByDjId);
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
      ceremony,
      contestTeams,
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
