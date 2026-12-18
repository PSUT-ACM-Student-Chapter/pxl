import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { checkFeature } from "@/lib/policy";
import { buildTeamsCsvByMember, buildTeamsCsvByTeam } from "@/lib/team-rules";
import { canManageTeams, listTeamsForManager } from "@/lib/teams";

// GET /api/teams/export?format=teams|members&status=active|archived|all
// Guarded by the `teams` feature policy and `teams.manage` capability.
export async function GET(request: Request) {
  const gate = await checkFeature("teams");
  if (!gate.visible) {
    return NextResponse.json({ error: "Teams feature is disabled." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user || !(await canManageTeams(user))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "members" ? "members" : "teams";
  const statusParam = url.searchParams.get("status");
  const status = statusParam === "archived" || statusParam === "all" ? statusParam : "active";
  const query = url.searchParams.get("q")?.trim() || undefined;
  const contestLabel = url.searchParams.get("label")?.trim() || undefined;

  const rows = await listTeamsForManager({ status, contestLabel, query });
  const csv = format === "members" ? buildTeamsCsvByMember(rows) : buildTeamsCsvByTeam(rows);
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `pxl-arena-teams-${format}-${status}-${stamp}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
