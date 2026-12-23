import { and, eq } from "drizzle-orm";
import { db, icpcTeams } from "@/db";
import { getIcpcContestBySlug, UUID_RE } from "@/lib/icpc";
import { loadTeamSubmissionsArchive, loadTeamWorkspaceFiles } from "@/lib/icpc-code-archive";
import { buildTeamCodeZipEntries } from "@/lib/icpc-code-policy";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { buildZip } from "@/lib/icpc-package";

export const dynamic = "force-dynamic";

/**
 * GET /api/icpc/[slug]/team-code/download
 * Streams a `.zip` containing all of the team's IDE workspace files + submitted solutions.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404 });
  }

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) {
    return Response.json({ ok: false, error: "Sign in to download your team's code." }, { status: 401 });
  }

  const effective = await getEffectiveContestState(contest);
  if (!actor.isStaff && !effective.ownTeamCodeAvailable) {
    return Response.json({ ok: false, error: "Team code download is not available." }, { status: 403 });
  }

  const url = new URL(request.url);
  const requestedTeamId = url.searchParams.get("teamId")?.trim() || null;

  let targetTeamId = actor.teamId;
  let targetTeamName = actor.teamName ?? "team";
  let targetDomjudgeTeamId = actor.domjudgeTeamId;

  if (actor.isStaff && requestedTeamId) {
    if (!UUID_RE.test(requestedTeamId)) {
      return Response.json({ ok: false, error: "Invalid team ID." }, { status: 400 });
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
    if (!team) {
      return Response.json({ ok: false, error: "Team not found." }, { status: 404 });
    }
    targetTeamId = team.id;
    targetTeamName = team.name;
    targetDomjudgeTeamId = team.domjudgeTeamId;
  }

  if (!targetTeamId) {
    return Response.json({ ok: false, error: "No team is linked to your session." }, { status: 404 });
  }

  const [workspaceFiles, submissions] = await Promise.all([
    loadTeamWorkspaceFiles(contest, targetTeamId),
    loadTeamSubmissionsArchive(contest, targetTeamId, targetDomjudgeTeamId, { includeSource: true }),
  ]);

  const { entries } = buildTeamCodeZipEntries({
    contestTitle: contest.title,
    contestSlug: contest.slug,
    teamName: targetTeamName,
    exportedAtIso: new Date().toISOString(),
    workspaceFiles,
    submissions,
  });

  const zipBytes = buildZip(entries);
  const safeSlug = contest.slug.replace(/[^a-zA-Z0-9_-]/g, "") || "contest";
  const safeTeam =
    targetTeamName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "team";

  return new Response(Buffer.from(zipBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${safeSlug}-${safeTeam}-code.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
