import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, judgeJobs } from "@/db";
import { verifyCoordinatorRequestAuth } from "@/lib/icpc-coordinator-client";

export const dynamic = "force-dynamic";

const MAX_PENDING_RECOVERY_LIMIT = 500;
const DEFAULT_PENDING_RECOVERY_LIMIT = 500;

/**
 * GET /api/judge-workers/coordinator/pending?limit=500[&includeRunning=0|1][&afterPriority=0&afterId=...]
 * Keyset-paginated sliding-window recovery endpoint for the external in-memory Go coordinator (#593).
 * Uses monotonic ULID `judge_jobs.id` with `(priority, id)` keyset cursor so bulk inserts sharing
 * an identical microsecond `created_at` never stall on page 1.
 *
 * Security & VPS efficiency invariants:
 * - Strictly authenticated via constant-time `PXL_COORDINATOR_SECRET` bearer token.
 * - NEVER runs `SELECT *` and NEVER returns source code or full payload blobs.
 * - Projects only tiny routing metadata (~200 bytes/job) capped at 500 highest-priority jobs
 *   so coordinator restarts cannot trigger a thundering-herd Postgres query or OOM.
 */
export async function GET(request: Request) {
  const auth = verifyCoordinatorRequestAuth(request);
  if (!auth.configured) {
    return Response.json(
      { ok: false, error: "Coordinator integration is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!auth.authorized) {
    return Response.json(
      { ok: false, error: "Forbidden." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const url = new URL(request.url);
  const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(MAX_PENDING_RECOVERY_LIMIT, rawLimit))
    : DEFAULT_PENDING_RECOVERY_LIMIT;

  const includeRunning = url.searchParams.get("includeRunning") !== "0";
  const statuses: Array<"queued" | "running"> = includeRunning ? ["queued", "running"] : ["queued"];

  const rawAfterPrio = url.searchParams.get("afterPriority");
  const rawAfterId = url.searchParams.get("afterId")?.trim() ?? "";

  let cursorFilter = undefined;
  if (rawAfterPrio !== null && rawAfterId.length > 0 && rawAfterId.length <= 64) {
    const afterPriority = Number.parseInt(rawAfterPrio, 10);
    if (Number.isFinite(afterPriority) && afterPriority >= 0 && afterPriority <= 3) {
      cursorFilter = sql`(${judgeJobs.priority}, ${judgeJobs.id}) > (${afterPriority}, ${rawAfterId})`;
    }
  }

  try {
    const statusFilter =
      statuses.length === 1
        ? eq(judgeJobs.status, "queued")
        : inArray(judgeJobs.status, statuses);

    const rows = await db
      .select({
        jobId: judgeJobs.id,
        kind: judgeJobs.kind,
        contestId: judgeJobs.contestId,
        submissionId: judgeJobs.submissionId,
        problemId: judgeJobs.problemId,
        teamId: judgeJobs.teamId,
        priority: judgeJobs.priority,
        requiredPool: judgeJobs.requiredPool,
        attemptEpoch: judgeJobs.attemptEpoch,
        createdAt: judgeJobs.createdAt,
        manifestSha256: sql<string | null>`${judgeJobs.payloadJson}->>'manifestSha256'`,
        sourceSha256: sql<string | null>`${judgeJobs.payloadJson}->>'sourceSha256'`,
      })
      .from(judgeJobs)
      .where(cursorFilter ? and(statusFilter, cursorFilter) : statusFilter)
      .orderBy(asc(judgeJobs.priority), asc(judgeJobs.id))
      .limit(limit);

    const tickets = rows.map((r) => ({
      jobId: r.jobId,
      kind: r.kind,
      ...(r.contestId ? { contestId: r.contestId } : {}),
      ...(r.submissionId ? { submissionId: r.submissionId } : {}),
      ...(r.problemId ? { problemId: r.problemId } : {}),
      ...(r.teamId ? { teamId: r.teamId } : {}),
      ...(r.manifestSha256 ? { manifestSha256: r.manifestSha256.slice(0, 64) } : {}),
      ...(r.sourceSha256 ? { sourceSha256: r.sourceSha256.slice(0, 64) } : {}),
      priority: r.priority,
      requiredPool: r.requiredPool,
      attemptEpoch: r.attemptEpoch,
      enqueuedAtMs: r.createdAt.getTime(),
    }));

    return Response.json(
      { ok: true, count: tickets.length, limit, tickets },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[coordinator/pending] query failed:", err instanceof Error ? err.message : String(err));
    return Response.json(
      { ok: false, error: "Pending jobs temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
