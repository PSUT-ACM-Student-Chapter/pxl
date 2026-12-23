import { z } from "zod";
import { readBoundedRequestBody } from "@/lib/cas";
import { resolveWorkerPrincipal } from "@/lib/cas-auth";
import { registerWorkerNode } from "@/lib/icpc-worker-scheduler";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const registerSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  pool: z.enum(["reference", "official", "ide", "emergency"]).optional(),
  arch: z.string().trim().min(1).max(32).optional(),
  isolationMode: z.string().trim().min(1).max(32).optional(),
  cpuScaleMilli: z.number().int().min(100).max(10_000).optional(),
  slots: z.number().int().min(1).max(32).optional(),
  warmProblems: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(64).optional(),
});

/**
 * POST /api/judge-workers/register
 * Registers or refreshes a `pxl-worker` node's capabilities, calibrated CPU speed factor,
 * isolation mode, and warm CAS problem cache list.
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
  return Response.json(
    { ok: true, worker: result.worker },
    { headers: { "Cache-Control": "no-store" } },
  );
}
