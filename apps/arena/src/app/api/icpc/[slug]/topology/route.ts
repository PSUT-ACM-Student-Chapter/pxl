import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission, hasIcpcPermission } from "@/lib/icpc";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { jsonWithEtag } from "@/lib/icpc-etag";
import { buildTopologyEtagHashPayload } from "@/lib/icpc-smart-poll";
import { collectContestTopologySnapshot } from "@/lib/icpc-topology";

export const dynamic = "force-dynamic";

/**
 * GET /api/icpc/[slug]/topology
 * Bounded, staff-gated telemetry snapshot for the Interactive Topology & Load Canvas (#626).
 * Uses a 2s singleflight cache + bounded 5-minute in-memory ring buffer so concurrent staff tabs
 * never hammer Postgres and zero background work occurs when the canvas is closed.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json(
      { ok: false, error: "Contest not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const allowed = await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge"], contest.id);
  if (!allowed) {
    return Response.json(
      { ok: false, error: "Forbidden." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const [canGlobalManage, effective] = await Promise.all([
      hasIcpcPermission(user, "icpc.manage"),
      getEffectiveContestState(contest),
    ]);

    const snapshot = await collectContestTopologySnapshot({
      contestId: contest.id,
      contestSlug: contest.slug,
      contestStatus: effective.status,
      judgeBackend: contest.judgeBackend,
      includeGlobalPeers: canGlobalManage,
    });

    return jsonWithEtag(
      request,
      { ok: true, snapshot },
      {
        hashPayload: { ok: true, snapshot: buildTopologyEtagHashPayload(snapshot) },
        serverNowMs: Date.now(),
      },
    );
  } catch (err) {
    console.error("[topology] snapshot failed:", err instanceof Error ? err.message : String(err));
    return Response.json(
      { ok: false, error: "Telemetry temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
