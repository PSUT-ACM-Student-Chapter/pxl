import { createHash } from "node:crypto";
import { currentUser } from "@/lib/auth";
import {
  getCachedRunnerInviteConfig,
  getIcpcBalloonPermissions,
  getIcpcContestBySlug,
} from "@/lib/icpc";
import {
  computeNextFreezeBoundaryMs,
  getIcpcBalloonBusEpoch,
  getIcpcBalloonMutationSeq,
  getIcpcBalloonVersion,
  hasSnapshotCrossedFreezeBoundary,
  shouldSyncBalloonsFromDomjudge,
} from "@/lib/icpc-balloon-events";
import { getBalloonQueuePageData, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { prepareRunnerInviteForViewer } from "@/lib/icpc-runner-invite";
import { getGlobalTtlCache, getIcpcCacheGen } from "@/lib/icpc-runtime-cache";

type SharedBalloonLiveSnapshot = {
  fetchedAtMs: number;
  heldForFreeze: boolean;
  freezeStartsAtMs: number | null;
  endsAtMs: number;
  data: Awaited<ReturnType<typeof getBalloonQueuePageData>>;
  rawRunnerInviteConfig: Awaited<ReturnType<typeof getCachedRunnerInviteConfig>>;
};

const BALLOON_LIVE_TTL_MS = 2_500;
const balloonLiveCache = getGlobalTtlCache<SharedBalloonLiveSnapshot>("icpc:balloons-live", 100);

export async function GET(
  request: Request,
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

  const cacheGen = getIcpcCacheGen();
  const cacheKey = `${contest.id}:g${cacheGen}`;
  const loadSnapshot = async (): Promise<SharedBalloonLiveSnapshot> => {
    const fetchedAtMs = Date.now();
    // Compute Blind Hour / freeze state independently of domjudgeContestId and skip DOMjudge sync on native contests.
    const effective = await getEffectiveContestState(contest, fetchedAtMs);
    const heldForFreeze = effective.isEffectivelyFrozen;
    if (shouldSyncBalloonsFromDomjudge(contest, heldForFreeze)) {
      await syncBalloonsFromDomjudge(contest.id, { skipLiveCache: true }).catch(() => ({
        added: 0,
        heldForFreeze,
      }));
    }
    const [data, rawRunnerInviteConfig] = await Promise.all([
      getBalloonQueuePageData(contest.id),
      getCachedRunnerInviteConfig(contest.id),
    ]);
    return {
      fetchedAtMs,
      heldForFreeze,
      freezeStartsAtMs: effective.freezeStartsAtMs,
      endsAtMs: effective.endsAtMs,
      data,
      rawRunnerInviteConfig,
    };
  };

  let snapshot = await balloonLiveCache.getOrLoad(cacheKey, BALLOON_LIVE_TTL_MS, loadSnapshot);
  const serverNowMs = Date.now();
  // Never serve a pre-boundary cached snapshot once Blind Hour starts or the contest ends.
  if (hasSnapshotCrossedFreezeBoundary(snapshot, serverNowMs)) {
    balloonLiveCache.deletePrefix(`${contest.id}:`);
    snapshot = await balloonLiveCache.getOrLoad(cacheKey, BALLOON_LIVE_TTL_MS, loadSnapshot);
  }

  const { runnerInvite, runnerShareRef } = prepareRunnerInviteForViewer(
    contest.id,
    snapshot.rawRunnerInviteConfig,
    user.id,
    { canManage: canManageQr, canRun },
    serverNowMs,
  );

  const epoch = getIcpcBalloonBusEpoch();
  const version = getIcpcBalloonVersion(contest.id);
  const mutationSeq = getIcpcBalloonMutationSeq(contest.id);
  const nextFreezeBoundaryMs = computeNextFreezeBoundaryMs(
    snapshot.freezeStartsAtMs,
    snapshot.endsAtMs,
    serverNowMs,
  );
  const printsByLabSig = Object.entries(snapshot.data.pendingPrintsByLab)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(",");
  const inviteSig = runnerInvite
    ? `${runnerInvite.enabled ? 1 : 0}:${runnerInvite.runnerAccess}:${runnerInvite.createdAt}:${runnerInvite.expiresAt ?? ""}:${runnerInvite.code}`
    : "none";
  const etagDigest = createHash("sha256")
    .update(
      `e${epoch}-v${version}-m${mutationSeq}-g${cacheGen}-f${snapshot.heldForFreeze ? 1 : 0}-n${nextFreezeBoundaryMs ?? 0}-b${snapshot.data.balloons.length}-p${snapshot.data.pendingPrintCount}:${printsByLabSig}-i${inviteSig}-r${runnerShareRef ? 1 : 0}-${canManageQr ? 1 : 0}${canRun ? 1 : 0}`,
    )
    .digest("hex")
    .slice(0, 20);
  const etag = `W/"${etagDigest}"`;

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": "private, no-store",
      },
    });
  }

  return Response.json(
    {
      ok: true,
      epoch,
      version,
      serverNowMs,
      heldForFreeze: snapshot.heldForFreeze,
      nextFreezeBoundaryMs,
      balloons: snapshot.data.balloons,
      pendingPrintCount: snapshot.data.pendingPrintCount,
      pendingPrintsByLab: snapshot.data.pendingPrintsByLab,
      runnerInvite,
      runnerShareRef,
    },
    {
      headers: {
        ETag: etag,
        "Cache-Control": "private, no-store",
      },
    },
  );
}
