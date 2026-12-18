import { currentUser } from "@/lib/auth";
import {
  getCachedRunnerInviteConfig,
  getIcpcBalloonPermissions,
  getIcpcContestBySlug,
} from "@/lib/icpc";
import { getBalloonQueuePageData, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { prepareRunnerInviteForViewer } from "@/lib/icpc-runner-invite";
import { getGlobalTtlCache, getIcpcCacheGen } from "@/lib/icpc-runtime-cache";

type SharedBalloonLiveSnapshot = {
  heldForFreeze: boolean;
  data: Awaited<ReturnType<typeof getBalloonQueuePageData>>;
  rawRunnerInviteConfig: Awaited<ReturnType<typeof getCachedRunnerInviteConfig>>;
};

const BALLOON_LIVE_TTL_MS = 2_500;
const balloonLiveCache = getGlobalTtlCache<SharedBalloonLiveSnapshot>("icpc:balloons-live", 100);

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

  const cacheKey = `${contest.id}:g${getIcpcCacheGen()}`;
  const snapshot = await balloonLiveCache.getOrLoad(cacheKey, BALLOON_LIVE_TTL_MS, async () => {
    const syncRes = await syncBalloonsFromDomjudge(contest.id, { skipLiveCache: true }).catch(() => ({
      added: 0,
      heldForFreeze: false,
    }));
    const [data, rawRunnerInviteConfig] = await Promise.all([
      getBalloonQueuePageData(contest.id),
      getCachedRunnerInviteConfig(contest.id),
    ]);
    return {
      heldForFreeze: Boolean(syncRes.heldForFreeze),
      data,
      rawRunnerInviteConfig,
    };
  });

  const serverNowMs = Date.now();
  const { runnerInvite, runnerShareRef } = prepareRunnerInviteForViewer(
    contest.id,
    snapshot.rawRunnerInviteConfig,
    user.id,
    { canManage: canManageQr, canRun },
    serverNowMs,
  );

  return Response.json(
    {
      ok: true,
      serverNowMs,
      heldForFreeze: snapshot.heldForFreeze,
      balloons: snapshot.data.balloons,
      pendingPrintCount: snapshot.data.pendingPrintCount,
      pendingPrintsByLab: snapshot.data.pendingPrintsByLab,
      runnerInvite,
      runnerShareRef,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
