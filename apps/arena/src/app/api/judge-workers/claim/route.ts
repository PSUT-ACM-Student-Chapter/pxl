import { z } from "zod";
import { readBoundedRequestBody } from "@/lib/cas";
import { resolveWorkerPrincipal } from "@/lib/cas-auth";
import { removeWorkerPeer, touchWorkerPeer } from "@/lib/icpc-worker-peers";
import { MAX_CLAIM_BATCH_JOBS } from "@/lib/icpc-worker-policy";
import { claimNextJudgeJob } from "@/lib/icpc-worker-scheduler";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const claimSchema = z.object({
  warmProblems: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(64).optional(),
  waitMs: z.number().int().min(0).max(4_000).optional(),
  maxJobs: z.number().int().min(1).max(MAX_CLAIM_BATCH_JOBS).optional(),
});

/**
 * POST /api/judge-workers/claim
 * Claims up to `maxJobs` (default 1, max 4 on deep queues) highest-priority, WFQ-fair,
 * warm-affinity jobs using optimistic 1-row conditional updates, with optional targeted
 * long-poll (up to 4s) woken immediately when a matching submission arrives.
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

  let body: unknown = {};
  try {
    const raw = bodyRes.bytes.toString("utf8");
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    return Response.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const parsed = claimSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: "Invalid claim payload." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const result = await claimNextJudgeJob(principal, parsed.data, request.signal);
  if (result.workerStatus === "online") {
    touchWorkerPeer(principal.nodeId);
  } else if (
    result.workerStatus === "quarantined" ||
    result.workerStatus === "draining" ||
    result.workerStatus === "revoked"
  ) {
    removeWorkerPeer(principal.nodeId);
  }
  return Response.json(
    { ok: true, workerStatus: result.workerStatus, job: result.job, jobs: result.jobs },
    { headers: { "Cache-Control": "no-store" } },
  );
}
