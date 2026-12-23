import { UUID_RE } from "@/lib/icpc";
import { getContestEventMerkleSummary, resolveClusterPeerPrincipal } from "@/lib/icpc-cluster-sync";

export const dynamic = "force-dynamic";

/**
 * GET /api/cluster/merkle?contestId=<uuid>
 * Returns the 2-level Bucketed Event Merkle Tree summary so Cloud <-> LAN nodes detect exact
 * missing event buckets in 1 round-trip after a network partition heals.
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

  const data = await getContestEventMerkleSummary(contestId);
  return Response.json(
    { ok: true, ...data },
    { headers: { "Cache-Control": "no-store" } },
  );
}
