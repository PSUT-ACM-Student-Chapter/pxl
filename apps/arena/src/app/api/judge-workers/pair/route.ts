import { z } from "zod";
import { readBoundedRequestBody } from "@/lib/cas";
import { getTrustedClientIp } from "@/lib/icpc-judge-invite-core";
import { redeemWorkerPairingCode } from "@/lib/icpc-worker-pairing";
import {
  acquirePairingAttemptSlot,
  refundPairingAttemptSlot,
} from "@/lib/icpc-worker-pairing-core";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4 * 1024;

const pairSchema = z.object({
  code: z.string().trim().min(6).max(16),
  name: z.string().trim().min(1).max(64).optional(),
});

/**
 * POST /api/judge-workers/pair
 * Exchanges a 5-minute single-use 6-digit pairing code (generated in Admin Studio)
 * for a freshly minted `pxl_wrk_...` bearer token and worker config (#731).
 * Synchronously reserves a rate-limit slot before any async I/O to block concurrent bursts.
 */
export async function POST(request: Request) {
  const clientIp = getTrustedClientIp(request.headers);
  const limit = acquirePairingAttemptSlot(clientIp);
  if (!limit.ok) {
    return Response.json(
      { ok: false, error: limit.reason },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(limit.retryAfterSec),
        },
      },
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

  const parsed = pairSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: "Enter a valid 6-digit pairing code." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const redeemed = await redeemWorkerPairingCode({
    code: parsed.data.code,
    overrideName: parsed.data.name,
  });

  if (!redeemed.ok) {
    return Response.json(
      { ok: false, error: redeemed.error },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  refundPairingAttemptSlot(clientIp);

  return Response.json(
    {
      ok: true,
      token: redeemed.token,
      nodeId: redeemed.nodeId,
      name: redeemed.name,
      pool: redeemed.pool,
      slots: redeemed.slots,
      scopedContestId: redeemed.scopedContestId,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
