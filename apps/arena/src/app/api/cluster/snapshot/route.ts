import { UUID_RE } from "@/lib/icpc";
import { exportContestBootstrapSnapshot, resolveClusterPeerPrincipal } from "@/lib/icpc-cluster-sync";

export const dynamic = "force-dynamic";

/**
 * GET /api/cluster/snapshot?contestId=<uuid>
 * Contest-scoped bootstrap snapshot for bringing up a slim LAN Arena (`ARENA_PROFILE=lan-contest`)
 * before contest day or during failover. Excludes unrelated club tables and user secrets.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const contestId = url.searchParams.get("contestId")?.trim() ?? "";
  if (!UUID_RE.test(contestId)) {
    return Response.json({ ok: false, error: "Valid contestId is required." }, { status: 400 });
  }

  const principal = await resolveClusterPeerPrincipal(request, contestId);
  if (!principal) {
    return Response.json({ ok: false, error: "Unauthorized cluster node." }, { status: 401 });
  }

  const res = await exportContestBootstrapSnapshot(contestId);
  if (!res.ok) {
    return Response.json({ ok: false, error: res.error }, { status: 404 });
  }

  return Response.json(
    { ok: true, snapshot: res.snapshot },
    { headers: { "Cache-Control": "no-store" } },
  );
}
