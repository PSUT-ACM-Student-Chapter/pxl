import { z } from "zod";
import { readBoundedRequestBody } from "@/lib/cas";
import { resolveWorkerPrincipal } from "@/lib/cas-auth";
import {
  listWorkerPeers,
  mintPeerCasAuthTokens,
  removeWorkerPeer,
  resolvePeerSite,
  upsertWorkerPeer,
  validateLanPeerUrl,
} from "@/lib/icpc-worker-peers";
import { registerWorkerNode } from "@/lib/icpc-worker-scheduler";
import { recordWorkerWarmth } from "@/lib/icpc-worker-warmth";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const warmthSchema = z.object({
  warmProblemCount: z.number().int().min(0).max(256).optional(),
  totalProblems: z.number().int().min(0).max(256).optional(),
  checkersReady: z.number().int().min(0).max(256).optional(),
  checkersTotal: z.number().int().min(0).max(256).optional(),
  pchReady: z.boolean().optional(),
  casUsedMb: z.number().int().min(0).max(1_048_576).optional(),
  casMaxMb: z.number().int().min(0).max(1_048_576).optional(),
  prewarmState: z.enum(["idle", "warming", "ready"]).optional(),
});

const registerSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  pool: z.enum(["reference", "official", "ide", "emergency"]).optional(),
  arch: z.string().trim().min(1).max(32).optional(),
  isolationMode: z.string().trim().min(1).max(32).optional(),
  cpuScaleMilli: z.number().int().min(100).max(10_000).optional(),
  slots: z.number().int().min(1).max(32).optional(),
  warmProblems: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(64).optional(),
  peerUrl: z.string().trim().max(128).optional(),
  peerSite: z.string().trim().max(32).optional(),
  warmth: warmthSchema.optional(),
});

/**
 * POST /api/judge-workers/register
 * Registers or refreshes a `pxl-worker` node's capabilities, calibrated CPU speed factor,
 * isolation mode, warm CAS problem cache list, and optional LAN P2P CAS endpoint (#591).
 */
export async function POST(request: Request) {
  const principal = await resolveWorkerPrincipal(request);
  if (!principal) {
    return Response.json(
      { ok: false, error: "Valid worker bearer token required." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const bodyRes = await readBoundedRequestBody(request, MAX_BODY_BYTES);
  if (!bodyRes.ok) {
    return Response.json(
      { ok: false, error: bodyRes.error },
      { status: 413, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(bodyRes.bytes.toString("utf8"));
  } catch {
    return Response.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: "Invalid worker registration payload." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const result = await registerWorkerNode(principal, parsed.data);
  if (!result.ok) {
    return Response.json(
      { ok: false, error: result.error },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (parsed.data.warmth) {
    recordWorkerWarmth(result.worker.workerId, parsed.data.warmth);
  }

  const trustedForP2P = result.worker.status === "online" && result.worker.pool !== "ide";
  const validPeerUrl = validateLanPeerUrl(parsed.data.peerUrl);
  const effectivePeerSite = resolvePeerSite(parsed.data.peerSite, validPeerUrl ? "default" : null);

  if (trustedForP2P && validPeerUrl && effectivePeerSite) {
    upsertWorkerPeer({
      workerId: result.worker.workerId,
      scopedContestId: principal.scopedContestId,
      peerSite: effectivePeerSite,
      pool: result.worker.pool,
      peerUrl: validPeerUrl,
      warmProblems: parsed.data.warmProblems,
    });
  } else {
    removeWorkerPeer(result.worker.workerId);
  }

  const peerAuthTokens = trustedForP2P
    ? mintPeerCasAuthTokens(principal.scopedContestId, effectivePeerSite)
    : null;
  const peerPayload =
    trustedForP2P && effectivePeerSite && peerAuthTokens
      ? {
          peers: listWorkerPeers({
            excludeWorkerId: result.worker.workerId,
            scopedContestId: principal.scopedContestId,
            peerSite: effectivePeerSite,
          }),
          peerAuthTokens,
        }
      : { peers: [] };

  return Response.json(
    { ok: true, worker: result.worker, ...peerPayload },
    { headers: { "Cache-Control": "no-store" } },
  );
}
