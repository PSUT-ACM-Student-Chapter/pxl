import { currentUser } from "@/lib/auth";
import {
  getCachedRunnerInviteConfig,
  getIcpcBalloonPermissions,
  getIcpcContestBySlug,
} from "@/lib/icpc";
import { getBalloonQueuePageData, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { prepareRunnerInviteForViewer } from "@/lib/icpc-runner-invite";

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

  const { canRun, canManageBalloons, canManageQr } = await getIcpcBalloonPermissions(
    user,
    contest.id,
  );
  if (!canRun && !canManageBalloons) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const syncRes = await syncBalloonsFromDomjudge(contest.id).catch(() => ({ added: 0, heldForFreeze: false }));
  const [data, rawRunnerInviteConfig] = await Promise.all([
    getBalloonQueuePageData(contest.id),
    getCachedRunnerInviteConfig(contest.id),
  ]);
  const serverNowMs = Date.now();
  const { runnerInvite, runnerShareRef } = prepareRunnerInviteForViewer(
    contest.id,
    rawRunnerInviteConfig,
    user.id,
    { canManage: canManageQr, canRun },
    serverNowMs,
  );

  return Response.json(
    {
      ok: true,
      serverNowMs,
      heldForFreeze: Boolean(syncRes.heldForFreeze),
      balloons: data.balloons,
      pendingPrintCount: data.pendingPrintCount,
      pendingPrintsByLab: data.pendingPrintsByLab,
      runnerInvite,
      runnerShareRef,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
