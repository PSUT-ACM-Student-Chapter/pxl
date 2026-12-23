import { z } from "zod";
import { readBoundedRequestBody } from "@/lib/cas";
import { resolveWorkerPrincipal } from "@/lib/cas-auth";
import { completeJudgeJob } from "@/lib/icpc-worker-scheduler";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB max result JSON payload

const runCaseSchema = z.object({
  ordinal: z.number().int().min(0).max(10_000),
  name: z.string().max(64),
  verdict: z.string().min(1).max(24),
  cpuMs: z.number().min(0).max(600_000),
  wallMs: z.number().min(0).max(600_000).optional(),
  memoryKb: z.number().min(0).max(16_777_216).optional(),
  checkerMessage: z.string().max(300).optional(),
});

const ideRunItemSchema = z.object({
  stdout: z.string().max(131_072),
  stderr: z.string().max(16_384),
  exitCode: z.number().int(),
  ms: z.number().min(0).max(600_000),
  verdict: z.enum(["ok", "accepted", "wrong-answer", "time-limit", "runtime-error", "compile-error"]),
  truncated: z.boolean(),
});

const resultSchema = z.object({
  jobId: z.string().min(1).max(64),
  attemptEpoch: z.number().int().min(1),
  verdict: z.string().min(1).max(24),
  rawCpuMs: z.number().min(0).max(600_000).optional(),
  maxMemoryKb: z.number().min(0).max(16_777_216).optional(),
  toolchainHash: z.string().max(64).optional(),
  compileOutput: z.string().max(24_000).optional(),
  runs: z.array(runCaseSchema).max(256).optional(),
  internalError: z.string().max(500).optional(),
  ideResult: z
    .object({
      compileOutput: z.string().max(24_000),
      compileError: z.boolean(),
      runs: z
        .array(ideRunItemSchema)
        .max(20)
        .nullish()
        .transform((v) => v ?? []),
      error: z.string().max(500).optional(),
    })
    .optional(),
  // Execution outcome only — target identifiers are sourced strictly from server-owned job.payloadJson.
  previewResult: z
    .object({
      newVerdict: z.string().min(1).max(24),
      runTimeMs: z.number().int().min(0).max(600_000).optional(),
      memoryKb: z.number().int().min(0).max(16_777_216).optional(),
      checkerMessage: z.string().max(500).optional(),
    })
    .optional(),
});

/**
 * POST /api/judge-workers/result
 * Commits a fenced worker result (`attemptEpoch` verified). Returns 409 Conflict if stale.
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

  const parsed = resultSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: "Invalid worker result payload." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const result = await completeJudgeJob(principal, parsed.data);
  if (!result.ok) {
    return Response.json(
      { ok: false, stale: true, error: result.error },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }

  return Response.json(
    { ok: true, status: result.status },
    { headers: { "Cache-Control": "no-store" } },
  );
}
