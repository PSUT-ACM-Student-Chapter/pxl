import { readBoundedRequestBody } from "@/lib/cas";
import { UUID_RE } from "@/lib/icpc";
import {
  applyIncomingClusterEvents,
  MAX_MERKLE_BUCKET_INDEX,
  MAX_PUSH_EVENTS,
  pullContestClusterEvents,
  resolveClusterPeerPrincipal,
} from "@/lib/icpc-cluster-sync";

export const dynamic = "force-dynamic";

const MAX_EVENT_PUSH_BYTES = 2 * 1024 * 1024; // 2 MiB max batch
const MAX_WATERMARKS_QUERY_LEN = 16_384;

/**
 * GET /api/cluster/events?contestId=<uuid>&watermarks=<json>&originNodeId=<id>&bucketIndex=<n>&limit=<n>
 * Delta pull of append-only `cluster_events` newer than caller's watermarks or inside a mismatched Merkle bucket.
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

  let sinceWatermarks: Record<string, number> | undefined;
  const wmRaw = url.searchParams.get("watermarks");
  if (wmRaw) {
    if (wmRaw.length > MAX_WATERMARKS_QUERY_LEN) {
      return Response.json({ ok: false, error: "watermarks parameter too large." }, { status: 400 });
    }
    try {
      const parsed = JSON.parse(wmRaw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const entries = Object.entries(parsed as Record<string, unknown>);
        if (entries.length > 256) {
          return Response.json({ ok: false, error: "Too many watermark entries." }, { status: 400 });
        }
        sinceWatermarks = {};
        for (const [k, v] of entries) {
          if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) {
            sinceWatermarks[k.slice(0, 64)] = v;
          }
        }
      }
    } catch {
      return Response.json({ ok: false, error: "Invalid watermarks JSON parameter." }, { status: 400 });
    }
  }

  const originNodeIdRaw = url.searchParams.get("originNodeId")?.trim() || null;
  const originNodeId = originNodeIdRaw ? originNodeIdRaw.slice(0, 64) : null;
  const bucketParam = url.searchParams.get("bucketIndex");
  let bucketIndex: number | null = null;
  if (bucketParam !== null) {
    if (!/^\d{1,8}$/.test(bucketParam)) {
      return Response.json({ ok: false, error: "Invalid bucketIndex." }, { status: 400 });
    }
    const parsedIdx = Number.parseInt(bucketParam, 10);
    if (!Number.isSafeInteger(parsedIdx) || parsedIdx > MAX_MERKLE_BUCKET_INDEX) {
      return Response.json({ ok: false, error: "bucketIndex out of range." }, { status: 400 });
    }
    bucketIndex = parsedIdx;
  }

  const limitParam = url.searchParams.get("limit");
  const limit =
    limitParam !== null && /^\d{1,4}$/.test(limitParam) ? Number.parseInt(limitParam, 10) : 200;

  const events = await pullContestClusterEvents({
    contestId,
    requesterNodeId: principal.nodeId,
    sinceWatermarks,
    originNodeId,
    bucketIndex,
    limit,
  });

  return Response.json(
    { ok: true, count: events.length, events },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * POST /api/cluster/events
 * Idempotent batch push of outbound `cluster_events` from a peer Arena node (LAN -> Cloud or Replica -> Primary).
 * Authenticates the Bearer token BEFORE reading the bounded request body.
 */
export async function POST(request: Request) {
  const principal = await resolveClusterPeerPrincipal(request);
  if (!principal) {
    return Response.json({ ok: false, error: "Unauthorized cluster node." }, { status: 401 });
  }

  const body = await readBoundedRequestBody(request, MAX_EVENT_PUSH_BYTES);
  if (!body.ok) {
    return Response.json({ ok: false, error: body.error }, { status: 413 });
  }

  let parsed: {
    contestId?: unknown;
    events?: unknown;
  };
  try {
    parsed = JSON.parse(body.bytes.toString("utf8")) as { contestId?: unknown; events?: unknown };
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const contestId = typeof parsed.contestId === "string" ? parsed.contestId.trim() : "";
  if (!UUID_RE.test(contestId)) {
    return Response.json({ ok: false, error: "Valid contestId is required." }, { status: 400 });
  }

  // Enforce strict contest scope for non-global peers.
  if (!principal.isGlobal && principal.scopedContestId !== contestId) {
    return Response.json({ ok: false, error: "Node token is not authorized for this contest." }, { status: 403 });
  }

  if (!Array.isArray(parsed.events)) {
    return Response.json({ ok: false, error: "events array is required." }, { status: 400 });
  }
  if (parsed.events.length > MAX_PUSH_EVENTS) {
    return Response.json(
      { ok: false, error: `Batch exceeds maximum of ${MAX_PUSH_EVENTS} events per request.` },
      { status: 400 },
    );
  }

  const cleanEvents = parsed.events
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object" && !Array.isArray(e))
    .map((e) => ({
      eventId: typeof e.eventId === "string" ? e.eventId : "",
      originNodeId: typeof e.originNodeId === "string" ? e.originNodeId : principal.nodeId,
      originSeq: typeof e.originSeq === "number" ? e.originSeq : 0,
      eventType: typeof e.eventType === "string" ? e.eventType : "",
      hlcTs: typeof e.hlcTs === "string" ? e.hlcTs : "",
      payload:
        e.payload && typeof e.payload === "object" && !Array.isArray(e.payload)
          ? (e.payload as Record<string, unknown>)
          : {},
      signature: typeof e.signature === "string" ? e.signature : null,
    }));

  const result = await applyIncomingClusterEvents({
    contestId,
    senderNodeId: principal.nodeId,
    senderIsGlobal: principal.isGlobal,
    events: cleanEvents,
  });

  return Response.json(
    { ok: true, ...result },
    { headers: { "Cache-Control": "no-store" } },
  );
}
