import { and, eq } from "drizzle-orm";
import { db, icpcTeams } from "@/db";
import { getIcpcContestBySlug, UUID_RE } from "@/lib/icpc";
import { loadTeamSubmissionsArchive, loadTeamWorkspaceFiles } from "@/lib/icpc-code-archive";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/icpc/[slug]/team-code
 * Returns a team's post-contest IDE workspace files (including fallback Contest Mode snapshots
 * for past contests) and all submitted solutions. Staff may optionally pass `?teamId=<uuid>`.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Sign in to view your team's contest code." }, 401);

  const effective = await getEffectiveContestState(contest);
  if (!actor.isStaff && !effective.ownTeamCodeAvailable) {
    return reply(
      {
        ok: false,
        error:
          effective.status === "ended" || effective.status === "archived"
            ? "Team code access is currently disabled by the contest organizers."
            : "Team code archive unlocks once the contest ends.",
      },
      403,
    );
  }

  const url = new URL(request.url);
  const requestedTeamId = url.searchParams.get("teamId")?.trim() || null;

  let targetTeamId = actor.teamId;
  let targetTeamName = actor.teamName;
  let targetDomjudgeTeamId = actor.domjudgeTeamId;

  if (actor.isStaff && requestedTeamId) {
    if (!UUID_RE.test(requestedTeamId)) {
      return reply({ ok: false, error: "Invalid team ID." }, 400);
    }
    const [team] = await db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
      })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, requestedTeamId), eq(icpcTeams.contestId, contest.id)))
      .limit(1);
    if (!team) return reply({ ok: false, error: "Team not found." }, 404);
    targetTeamId = team.id;
    targetTeamName = team.name;
    targetDomjudgeTeamId = team.domjudgeTeamId;
  }

  if (!targetTeamId) {
    return reply({ ok: false, error: "No team is linked to your session for this contest." }, 404);
  }

  const [workspaceFiles, submissions] = await Promise.all([
    loadTeamWorkspaceFiles(contest, targetTeamId),
    loadTeamSubmissionsArchive(contest, targetTeamId, targetDomjudgeTeamId),
  ]);

  return reply({
    ok: true,
    team: {
      id: targetTeamId,
      name: targetTeamName ?? "Team",
    },
    workspaceFiles,
    submissions,
  });
}
