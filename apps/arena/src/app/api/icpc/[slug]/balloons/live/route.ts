import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { getBalloonQueuePageData, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const allowed = await hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id);
  if (!allowed) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const syncRes = await syncBalloonsFromDomjudge(contest.id).catch(() => ({ added: 0, heldForFreeze: false }));
  const data = await getBalloonQueuePageData(contest.id);

  return Response.json(
    {
      ok: true,
      serverNowMs: Date.now(),
      heldForFreeze: Boolean(syncRes.heldForFreeze),
      balloons: data.balloons,
      pendingPrintCount: data.pendingPrintCount,
      pendingPrintsByLab: data.pendingPrintsByLab,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
