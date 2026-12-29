import { z } from "zod";
import { readBoundedRequestBody } from "@/lib/cas";
import { resolveWorkerPrincipal } from "@/lib/cas-auth";
import { getWorkerPrewarmHash } from "@/lib/cas-gc";
import { removeWorkerPeer, touchWorkerPeer } from "@/lib/icpc-worker-peers";
import { MAX_CLAIM_BATCH_JOBS } from "@/lib/icpc-worker-policy";
import { claimNextJudgeJob } from "@/lib/icpc-worker-scheduler";
import { clearWorkerWarmth, recordWorkerWarmth } from "@/lib/icpc-worker-warmth";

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

const claimSchema = z.object({
  warmProblems: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(64).optional(),
  waitMs: z.number().int().min(0).max(4_000).optional(),
  maxJobs: z.number().int().min(1).max(MAX_CLAIM_BATCH_JOBS).optional(),
  warmth: warmthSchema.optional(),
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
  if (parsed.data.warmth && result.workerStatus !== "revoked") {
    recordWorkerWarmth(principal.nodeId, parsed.data.warmth);
  }

  let prewarmHash: string | null = null;
  if (result.workerStatus === "online") {
    if (result.workerPool !== "ide") {
      touchWorkerPeer(principal.nodeId);
      prewarmHash = await getWorkerPrewarmHash(principal.scopedContestId).catch(() => null);
    }
  } else if (
    result.workerStatus === "quarantined" ||
    result.workerStatus === "draining" ||
    result.workerStatus === "revoked"
  ) {
    removeWorkerPeer(principal.nodeId);
    if (result.workerStatus === "revoked") {
      clearWorkerWarmth(principal.nodeId);
    }
  }
  return Response.json(
    {
      ok: true,
      workerStatus: result.workerStatus,
      job: result.job,
      jobs: result.jobs,
      ...(prewarmHash ? { prewarmHash } : {}),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
