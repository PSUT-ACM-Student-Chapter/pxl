import { z } from "zod";
import { readBoundedRequestBody } from "@/lib/cas";
import { resolveWorkerPrincipal } from "@/lib/cas-auth";
import { heartbeatJudgeJob } from "@/lib/icpc-worker-scheduler";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const heartbeatSchema = z.object({
  jobId: z.string().min(1).max(64),
  attemptEpoch: z.number().int().min(1),
  stage: z.enum(["downloading", "compiling", "running", "checking", "finalizing"]),
  progressIndex: z.number().int().min(0).max(10_000),
  totalCases: z.number().int().min(0).max(10_000).optional(),
});

/**
 * POST /api/judge-workers/heartbeat
 * Progress-coupled lease renewal. Enforces non-extendable per-stage and total hard ceilings
 * even while heartbeating, returning HTTP 409 when a lease is stale or revoked.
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

  const parsed = heartbeatSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: "Invalid heartbeat payload." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const result = await heartbeatJudgeJob(principal, parsed.data);
  if (!result.ok) {
    return Response.json(
      { ok: false, stale: true, error: result.reason },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }

  return Response.json(
    { ok: true, leaseExpiresAtIso: result.leaseExpiresAtIso },
    { headers: { "Cache-Control": "no-store" } },
  );
}
