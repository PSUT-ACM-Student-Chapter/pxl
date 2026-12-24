import { eq } from "drizzle-orm";
import { db, judgeWorkers } from "@/db";
import { resolveWorkerPrincipal } from "@/lib/cas-auth";
import { listWorkerPrewarmTargets } from "@/lib/cas-gc";
import {
  getWorkerPeerSite,
  listWorkerPeers,
  mintPeerCasAuthTokens,
  removeWorkerPeer,
  resolvePeerSite,
  touchWorkerPeer,
  upsertWorkerPeer,
  validateLanPeerUrl,
} from "@/lib/icpc-worker-peers";

export const dynamic = "force-dynamic";

/**
 * GET /api/judge-workers/prewarm
 * Returns active/scheduled problem manifests within the authenticated worker's scope
 * (plus active same-scope, same-LAN-site P2P CAS peers and rotating auth tokens for #591)
 * so trusted contest workers can prefetch 100% of testcases into local NVMe CAS before minute 0:00.
 * Strictly denies quarantined/draining/revoked workers and returns empty targets for untrusted `ide` pool workers.
 */
export async function GET(request: Request) {
  const principal = await resolveWorkerPrincipal(request);
  if (!principal) {
    return Response.json(
      { ok: false, error: "Valid worker bearer token required." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const [worker] = await db
    .select({ status: judgeWorkers.status, pool: judgeWorkers.pool })
    .from(judgeWorkers)
    .where(eq(judgeWorkers.nodeId, principal.nodeId))
    .limit(1);

  if (
    !worker ||
    worker.status === "quarantined" ||
    worker.status === "draining" ||
    worker.status === "revoked"
  ) {
    removeWorkerPeer(principal.nodeId);
    return Response.json(
      { ok: false, error: "Worker is not eligible for CAS pre-warming." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  // IDE/burst laptops never judge secret contest submissions — do not hand them secret testcases or P2P peer tokens.
  if (worker.pool === "ide") {
    removeWorkerPeer(principal.nodeId);
    return Response.json(
      { ok: true, prewarmRequestedAtIso: null, targets: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // Re-register peer URL + LAN site if provided in headers so Arena restarts self-heal the P2P mesh.
  const validAdvertisedPeerUrl = validateLanPeerUrl(request.headers.get("x-pxl-peer-url"));
  const rawHeaderSite = request.headers.get("x-pxl-peer-site");
  const headerSiteProvided = rawHeaderSite !== null && rawHeaderSite.trim() !== "";
  const effectivePeerSite = resolvePeerSite(
    rawHeaderSite,
    getWorkerPeerSite(principal.nodeId) ?? (validAdvertisedPeerUrl ? "default" : null),
  );

  if (headerSiteProvided && !effectivePeerSite) {
    removeWorkerPeer(principal.nodeId);
  } else if (validAdvertisedPeerUrl && effectivePeerSite) {
    upsertWorkerPeer({
      workerId: principal.nodeId,
      scopedContestId: principal.scopedContestId,
      peerSite: effectivePeerSite,
      pool: worker.pool,
      peerUrl: validAdvertisedPeerUrl,
    });
  } else {
    touchWorkerPeer(principal.nodeId);
  }

  const { targets, prewarmRequestedAtIso } = await listWorkerPrewarmTargets(principal.scopedContestId);
  const peerAuthTokens = mintPeerCasAuthTokens(principal.scopedContestId, effectivePeerSite);
  const peerPayload =
    effectivePeerSite && peerAuthTokens
      ? {
          peers: listWorkerPeers({
            excludeWorkerId: principal.nodeId,
            scopedContestId: principal.scopedContestId,
            peerSite: effectivePeerSite,
          }),
          peerAuthTokens,
        }
      : { peers: [] };

  return Response.json(
    {
      ok: true,
      prewarmRequestedAtIso,
      targets,
      ...peerPayload,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
