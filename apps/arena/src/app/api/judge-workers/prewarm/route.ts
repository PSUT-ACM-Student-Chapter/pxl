import { eq } from "drizzle-orm";
import { db, judgeWorkers } from "@/db";
import { resolveWorkerPrincipal } from "@/lib/cas-auth";
import { listWorkerPrewarmTargets } from "@/lib/cas-gc";

export const dynamic = "force-dynamic";

/**
 * GET /api/judge-workers/prewarm
 * Returns active/scheduled problem manifests within the authenticated worker's scope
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
    return Response.json(
      { ok: false, error: "Worker is not eligible for CAS pre-warming." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  // IDE/burst laptops never judge secret contest submissions — do not hand them secret testcases.
  if (worker.pool === "ide") {
    return Response.json(
      { ok: true, prewarmRequestedAtIso: null, targets: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const { targets, prewarmRequestedAtIso } = await listWorkerPrewarmTargets(principal.scopedContestId);
  return Response.json(
    {
      ok: true,
      prewarmRequestedAtIso,
      targets,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
