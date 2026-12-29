import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  clusterEvents,
  clusterNodes,
  clusterWatermarks,
  db,
  icpcClarifications,
  icpcContests,
  icpcJudgements,
  icpcProblemRevisions,
  icpcProblems,
  icpcSubmissions,
  icpcTeams,
} from "@/db";
import { UUID_RE } from "./icpc";
import { invalidateBalloonQueueCache } from "./icpc-balloons";
import { hashNodeToken, newUlid, parseHlc } from "./icpc-cluster-clock";
import {
  buildEventMerkleBuckets,
  compareVerdictPrecedence,
  evaluateClusterNodeHealth,
  EVENT_MERKLE_BUCKET_SIZE,
  type ClusterPeerHealthStatus,
  type EventMerkleSummary,
} from "./icpc-cluster-sync-policy";
import { publishIcpcContestantEvent } from "./icpc-contestant-events";
import { invalidateJudgeConsoleCache } from "./icpc-judge";
import { publishIcpcJudgeEvent } from "./icpc-judge-events";
import {
  awardNativeBalloonIfEligible,
  invalidateNativeClarificationsCache,
  invalidateNativeTeamSubmissionsCache,
  localClusterNodeId,
  revokeNativeUndeliveredBalloonIfNeeded,
} from "./icpc-native-judge";
import {
  MANUAL_VERDICTS,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
  type IcpcManualVerdict,
} from "./icpc-rules";
import { bumpIcpcCacheGen, getGlobalTtlCache, getIcpcCacheGen } from "./icpc-runtime-cache";
import { extractBearerToken } from "./ide-contest";
import { getArenaRuntimeProfile } from "./lan-profile";

export const MAX_PULL_EVENTS = 500;
export const MAX_PUSH_EVENTS = 250;
export const MAX_MERKLE_BUCKET_INDEX = 10_000_000;
const MAX_MERKLE_SCAN_EVENTS = 50_000;
const PEER_TOUCH_THROTTLE_MS = 20_000;

const MANUAL_VERDICT_SET = new Set<string>(MANUAL_VERDICTS);
const VALID_AUTO_VERDICTS = new Set([
  "AC",
  "WA",
  "TLE",
  "MLE",
  "RTE",
  "CE",
  "JUDGE_ERROR",
  "PENDING",
  "AWAITING_REVIEW",
]);
const VALID_SUB_LANGUAGES = new Set(["cpp", "java", "python"]);

const globalForClusterSync = globalThis as typeof globalThis & {
  __pxlClusterPeerTouch?: Map<string, number>;
  __pxlPeerPullCursor?: Map<string, number>;
};
const peerTouchMap = (globalForClusterSync.__pxlClusterPeerTouch ??= new Map<string, number>());
const peerPullCursor = (globalForClusterSync.__pxlPeerPullCursor ??= new Map<string, number>());
const merkleSummaryCache = getGlobalTtlCache<{
  localNodeId: string;
  truncated: boolean;
  merkle: EventMerkleSummary;
}>("icpc:cluster-merkle", 64);

export type ClusterPeerPrincipal = {
  nodeId: string;
  name: string;
  role: "cloud_primary" | "cloud_replica" | "lan_contest";
  scopedContestId: string | null;
  isGlobal: boolean;
};

function touchPeerNode(nodeId: string): void {
  const now = Date.now();
  const prev = peerTouchMap.get(nodeId) ?? 0;
  if (now - prev < PEER_TOUCH_THROTTLE_MS) return;
  peerTouchMap.delete(nodeId);
  peerTouchMap.set(nodeId, now);
  while (peerTouchMap.size > 256) {
    const oldest = peerTouchMap.keys().next().value;
    if (oldest === undefined) break;
    peerTouchMap.delete(oldest);
  }
  void db
    .update(clusterNodes)
    .set({ lastSeenAt: new Date(now) })
    .where(eq(clusterNodes.nodeId, nodeId))
    .catch(() => {});
}

export function recordPeerPullAck(contestId: string, peerNodeId: string, ackLocalSeq: number): void {
  if (!Number.isSafeInteger(ackLocalSeq) || ackLocalSeq < 0) return;
  const key = `${contestId}:${peerNodeId}`;
  const prev = peerPullCursor.get(key) ?? 0;
  if (ackLocalSeq >= prev) {
    peerPullCursor.delete(key);
    peerPullCursor.set(key, ackLocalSeq);
    while (peerPullCursor.size > 1024) {
      const oldest = peerPullCursor.keys().next().value;
      if (oldest === undefined) break;
      peerPullCursor.delete(oldest);
    }
  }
}

/**
 * Authenticate an Arena peer node (`cloud_primary`, `cloud_replica`, or `lan_contest`)
 * for `/api/cluster/*` sync endpoints. Workers (`role = 'worker'`) are strictly rejected.
 * When `requestedContestId` is omitted (e.g. pre-body auth on POST), caller MUST still verify
 * `principal.isGlobal || principal.scopedContestId === contestId` after parsing the body!
 */
export async function resolveClusterPeerPrincipal(
  request: Request,
  requestedContestId?: string | null,
): Promise<ClusterPeerPrincipal | null> {
  const bearer = extractBearerToken(request);
  if (!bearer) return null;
  const tokenHash = hashNodeToken(bearer);
  const [node] = await db
    .select({
      nodeId: clusterNodes.nodeId,
      name: clusterNodes.name,
      role: clusterNodes.role,
      scopedContestId: clusterNodes.scopedContestId,
      status: clusterNodes.status,
    })
    .from(clusterNodes)
    .where(and(eq(clusterNodes.tokenHash, tokenHash), eq(clusterNodes.status, "active")))
    .limit(1);

  if (!node || node.role === "worker") return null;
  if (requestedContestId !== undefined && node.scopedContestId !== null) {
    if (!requestedContestId || node.scopedContestId !== requestedContestId) {
      return null;
    }
  }

  touchPeerNode(node.nodeId);
  return {
    nodeId: node.nodeId,
    name: node.name,
    role: node.role,
    scopedContestId: node.scopedContestId,
    isGlobal: node.scopedContestId === null,
  };
}

// ---------------------------------------------------------------------------
// Cluster Topology Management (Admin Studio)
// ---------------------------------------------------------------------------

export type ClusterTopologyPeer = {
  nodeId: string;
  name: string;
  role: "cloud_primary" | "cloud_replica" | "lan_contest";
  scopedContestId: string | null;
  status: "active" | "draining" | "revoked";
  health: ClusterPeerHealthStatus;
  lastSeq: number;
  eventLag: number;
  lastSeenAtIso: string | null;
  createdAtIso: string;
};

export type ClusterTopologySummary = {
  localNodeId: string;
  runtimeProfile: "full" | "lan-contest" | "judge-portal";
  contestSnapshotHash: string | null;
  localMaxSeq: number;
  totalContestEvents: number;
  onlinePeerCount: number;
  peers: ClusterTopologyPeer[];
};

export async function listClusterTopology(
  contestId: string,
  opts?: { includeGlobal?: boolean },
): Promise<ClusterTopologySummary> {
  const nowMs = Date.now();
  const localNode = localClusterNodeId();
  const includeGlobal = opts?.includeGlobal ?? false;

  const peerWhere = includeGlobal
    ? and(
        inArray(clusterNodes.role, ["cloud_primary", "cloud_replica", "lan_contest"]),
        or(eq(clusterNodes.scopedContestId, contestId), isNull(clusterNodes.scopedContestId)),
      )
    : and(
        inArray(clusterNodes.role, ["cloud_primary", "cloud_replica", "lan_contest"]),
        eq(clusterNodes.scopedContestId, contestId),
      );

  const [contestRow, peerRows, eventStats] = await Promise.all([
    db
      .select({ activeSnapshotHash: icpcContests.activeSnapshotHash })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({
        nodeId: clusterNodes.nodeId,
        name: clusterNodes.name,
        role: clusterNodes.role,
        scopedContestId: clusterNodes.scopedContestId,
        status: clusterNodes.status,
        lastSeenAt: clusterNodes.lastSeenAt,
        createdAt: clusterNodes.createdAt,
      })
      .from(clusterNodes)
      .where(peerWhere)
      .orderBy(desc(clusterNodes.createdAt))
      .limit(50),
    db
      .select({
        total: sql<number>`count(*)::int`,
        localMaxSeq: sql<number>`COALESCE(MAX(CASE WHEN ${clusterEvents.originNodeId} = ${localNode} THEN ${clusterEvents.originSeq} END), 0)::bigint`,
      })
      .from(clusterEvents)
      .where(eq(clusterEvents.contestId, contestId))
      .then((r) => r[0] ?? { total: 0, localMaxSeq: 0 }),
  ]);

  const peerNodeIds = peerRows.map((p) => p.nodeId);
  const wmRows =
    peerNodeIds.length > 0
      ? await db
          .select({ originNodeId: clusterWatermarks.originNodeId, lastSeq: clusterWatermarks.lastSeq })
          .from(clusterWatermarks)
          .where(inArray(clusterWatermarks.originNodeId, peerNodeIds))
      : [];
  const wmMap = new Map(wmRows.map((w) => [w.originNodeId, Number(w.lastSeq)]));
  const localMaxSeq = Number(eventStats.localMaxSeq ?? 0);

  const peers: ClusterTopologyPeer[] = peerRows.map((p) => {
    const pushedSeq = wmMap.get(p.nodeId) ?? 0;
    const ackedLocalSeq = peerPullCursor.get(`${contestId}:${p.nodeId}`);
    // If peer has pulled events from us, compute exact pull lag against our local contest sequence;
    // otherwise fall back to 0 when recently seen so read-only/standby replicas aren't falsely marked lagging.
    const eventLag =
      ackedLocalSeq !== undefined ? Math.max(0, localMaxSeq - ackedLocalSeq) : 0;
    const health = evaluateClusterNodeHealth({
      status: p.status,
      lastSeenAtMs: p.lastSeenAt ? p.lastSeenAt.getTime() : null,
      nowMs,
      eventLag,
    });
    return {
      nodeId: p.nodeId,
      name: p.name,
      role: p.role as "cloud_primary" | "cloud_replica" | "lan_contest",
      scopedContestId: p.scopedContestId,
      status: p.status,
      health,
      lastSeq: pushedSeq,
      eventLag,
      lastSeenAtIso: p.lastSeenAt ? p.lastSeenAt.toISOString() : null,
      createdAtIso: p.createdAt.toISOString(),
    };
  });

  return {
    localNodeId: localNode,
    runtimeProfile: getArenaRuntimeProfile(),
    contestSnapshotHash: contestRow?.activeSnapshotHash ?? null,
    localMaxSeq,
    totalContestEvents: Number(eventStats.total ?? 0),
    onlinePeerCount: peers.filter((p) => p.health === "online" || p.health === "lagging").length,
    peers,
  };
}

export async function mintClusterPeerToken(params: {
  name: string;
  role: "lan_contest" | "cloud_replica";
  scopedContestId: string | null;
  createdBy: string;
}): Promise<{ nodeId: string; name: string; role: "lan_contest" | "cloud_replica"; rawToken: string }> {
  const cleanName = params.name.trim().slice(0, 64) || (params.role === "lan_contest" ? "LAN Arena" : "Cloud Replica");
  const slugPart = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "node";
  const prefix = params.role === "lan_contest" ? "lan" : "replica";
  const nodeId = `${prefix}-${slugPart}-${randomBytes(3).toString("hex")}`;
  const rawToken = `pxl_node_${randomBytes(32).toString("hex")}`;
  const tokenHash = hashNodeToken(rawToken);

  await db.insert(clusterNodes).values({
    nodeId,
    name: cleanName,
    role: params.role,
    tokenHash,
    scopedContestId: params.scopedContestId,
    status: "active",
    createdBy: params.createdBy,
  });

  return { nodeId, name: cleanName, role: params.role, rawToken };
}

export async function revokeClusterPeerNode(params: {
  nodeId: string;
  contestId: string;
  allowGlobal: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const where = params.allowGlobal
    ? and(
        eq(clusterNodes.nodeId, params.nodeId),
        inArray(clusterNodes.role, ["cloud_primary", "cloud_replica", "lan_contest"]),
      )
    : and(
        eq(clusterNodes.nodeId, params.nodeId),
        eq(clusterNodes.scopedContestId, params.contestId),
        inArray(clusterNodes.role, ["cloud_primary", "cloud_replica", "lan_contest"]),
      );

  const updated = await db
    .update(clusterNodes)
    .set({ status: "revoked", revokedAt: new Date() })
    .where(where)
    .returning({ nodeId: clusterNodes.nodeId });

  if (updated.length === 0) {
    return { ok: false, error: "Cluster node not found or outside your contest scope." };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Watermarks, Bucketed Event Merkle Anti-Entropy & Delta Event Exchange
// ---------------------------------------------------------------------------

export async function getContestClusterWatermarks(contestId: string): Promise<{
  localNodeId: string;
  contestSnapshotHash: string | null;
  watermarks: Record<string, number>;
}> {
  const [contestRow, rows] = await Promise.all([
    db
      .select({ activeSnapshotHash: icpcContests.activeSnapshotHash })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({
        originNodeId: clusterEvents.originNodeId,
        maxSeq: sql<number>`MAX(${clusterEvents.originSeq})::bigint`,
      })
      .from(clusterEvents)
      .where(eq(clusterEvents.contestId, contestId))
      .groupBy(clusterEvents.originNodeId),
  ]);

  const watermarks: Record<string, number> = {};
  for (const r of rows) {
    watermarks[r.originNodeId] = Number(r.maxSeq ?? 0);
  }
  return {
    localNodeId: localClusterNodeId(),
    contestSnapshotHash: contestRow?.activeSnapshotHash ?? null,
    watermarks,
  };
}

export async function getContestEventMerkleSummary(contestId: string): Promise<{
  localNodeId: string;
  truncated: boolean;
  merkle: EventMerkleSummary;
}> {
  const cacheKey = `${contestId}:g${getIcpcCacheGen()}`;
  return merkleSummaryCache.getOrLoad(cacheKey, 5_000, async () => {
    const rows = await db
      .select({
        eventId: clusterEvents.eventId,
        originNodeId: clusterEvents.originNodeId,
        originSeq: clusterEvents.originSeq,
        hlcTs: clusterEvents.hlcTs,
      })
      .from(clusterEvents)
      .where(eq(clusterEvents.contestId, contestId))
      .orderBy(asc(clusterEvents.originNodeId), asc(clusterEvents.originSeq))
      .limit(MAX_MERKLE_SCAN_EVENTS + 1);

    const truncated = rows.length > MAX_MERKLE_SCAN_EVENTS;
    const bounded = rows.slice(0, MAX_MERKLE_SCAN_EVENTS);
    return {
      localNodeId: localClusterNodeId(),
      truncated,
      merkle: buildEventMerkleBuckets(
        bounded.map((r) => ({
          eventId: r.eventId,
          originNodeId: r.originNodeId,
          originSeq: Number(r.originSeq),
          hlcTs: r.hlcTs,
        })),
        EVENT_MERKLE_BUCKET_SIZE,
      ),
    };
  });
}

export type ReplicatedClusterEvent = {
  eventId: string;
  originNodeId: string;
  originSeq: number;
  contestId: string;
  eventType: string;
  hlcTs: string;
  payload: Record<string, unknown>;
  signerNodeId: string | null;
  signature: string | null;
  createdAtIso: string;
};

export async function pullContestClusterEvents(params: {
  contestId: string;
  requesterNodeId?: string;
  sinceWatermarks?: Record<string, number>;
  originNodeId?: string | null;
  bucketIndex?: number | null;
  limit?: number;
}): Promise<ReplicatedClusterEvent[]> {
  const safeLimit = Math.max(1, Math.min(MAX_PULL_EVENTS, params.limit ?? 200));

  // Record peer's acknowledged watermark for our local origin so topology lag stays exact.
  const localNode = localClusterNodeId();
  if (params.requesterNodeId && params.sinceWatermarks && typeof params.sinceWatermarks[localNode] === "number") {
    recordPeerPullAck(params.contestId, params.requesterNodeId, params.sinceWatermarks[localNode]!);
  }

  // Targeted Merkle bucket anti-entropy repair
  if (
    params.originNodeId &&
    typeof params.bucketIndex === "number" &&
    Number.isSafeInteger(params.bucketIndex) &&
    params.bucketIndex >= 0 &&
    params.bucketIndex <= MAX_MERKLE_BUCKET_INDEX
  ) {
    const cleanOrigin = params.originNodeId.slice(0, 64);
    const minSeq = params.bucketIndex * EVENT_MERKLE_BUCKET_SIZE;
    const maxSeq = minSeq + EVENT_MERKLE_BUCKET_SIZE - 1;
    const rows = await db
      .select()
      .from(clusterEvents)
      .where(
        and(
          eq(clusterEvents.contestId, params.contestId),
          eq(clusterEvents.originNodeId, cleanOrigin),
          sql`${clusterEvents.originSeq} >= ${minSeq} AND ${clusterEvents.originSeq} <= ${maxSeq}`,
        ),
      )
      .orderBy(asc(clusterEvents.originSeq))
      .limit(safeLimit);
    return rows.map(mapClusterEventRow);
  }

  // Watermark delta pull: fetch events where origin_seq > caller's watermark for that origin
  const wm = params.sinceWatermarks ?? {};
  const originRows = await db
    .select({ originNodeId: clusterEvents.originNodeId })
    .from(clusterEvents)
    .where(eq(clusterEvents.contestId, params.contestId))
    .groupBy(clusterEvents.originNodeId);

  const orClauses = originRows.map((o) => {
    const raw = Number(wm[o.originNodeId] ?? 0);
    const lastSeen = Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
    return and(
      eq(clusterEvents.originNodeId, o.originNodeId),
      sql`${clusterEvents.originSeq} > ${lastSeen}`,
    );
  });

  if (orClauses.length === 0) return [];

  const rows = await db
    .select()
    .from(clusterEvents)
    .where(and(eq(clusterEvents.contestId, params.contestId), or(...orClauses)))
    .orderBy(asc(clusterEvents.hlcTs), asc(clusterEvents.eventId))
    .limit(safeLimit);

  return rows.map(mapClusterEventRow);
}

function mapClusterEventRow(r: typeof clusterEvents.$inferSelect): ReplicatedClusterEvent {
  return {
    eventId: r.eventId,
    originNodeId: r.originNodeId,
    originSeq: Number(r.originSeq),
    contestId: r.contestId ?? "",
    eventType: r.eventType,
    hlcTs: r.hlcTs,
    payload: r.payload,
    signerNodeId: r.signerNodeId,
    signature: r.signature,
    createdAtIso: r.createdAt.toISOString(),
  };
}

function formatMsAsHlcFloor(ms: number): string {
  return `${String(Math.max(0, Math.floor(ms))).padStart(13, "0")}:0000:`;
}

/**
 * Idempotently ingest and materialize replicated `cluster_events` from a peer Arena node:
 * - Bulk-inserts `cluster_events` with `ON CONFLICT DO NOTHING`
 * - Enforces `originNodeId === senderNodeId` for contest-scoped peers (prevents cross-contest spoofing)
 * - Validates verdicts, UUIDs, and contest ownership (prevents cross-contest FK IDOR or batch-abort DoS)
 * - Uses `compareVerdictPrecedence` with HLC comparison for BOTH `manual_verdict_recorded` and `judgement_completed`
 * - Materializes `submission_created`, `judgement_completed`, `manual_verdict_recorded`, and `clarification_created`
 */
export async function applyIncomingClusterEvents(params: {
  contestId: string;
  senderNodeId: string;
  senderIsGlobal: boolean;
  events: ReadonlyArray<{
    eventId: string;
    originNodeId: string;
    originSeq: number;
    eventType: string;
    hlcTs: string;
    payload: Record<string, unknown>;
    signature?: string | null;
  }>;
}): Promise<{ received: number; inserted: number; materialized: number }> {
  const sanitized = params.events
    .map((ev) => {
      const eventId = ev.eventId.trim().slice(0, 64);
      const rawOrigin = ev.originNodeId.trim().slice(0, 64);
      // Contest-scoped peers may only originate events under their own authenticated nodeId.
      const originNodeId = params.senderIsGlobal ? rawOrigin || params.senderNodeId : params.senderNodeId;
      const originSeq = ev.originSeq;
      const eventType = ev.eventType.trim().slice(0, 64);
      const hlcTs = ev.hlcTs.trim().slice(0, 128);
      if (
        !eventId ||
        !originNodeId ||
        !eventType ||
        !hlcTs ||
        !Number.isSafeInteger(originSeq) ||
        originSeq < 1
      ) {
        return null;
      }
      return {
        eventId,
        originNodeId,
        originSeq,
        eventType,
        hlcTs,
        payload: ev.payload ?? {},
        signerNodeId: params.senderNodeId,
        signature: ev.signature?.slice(0, 256) ?? null,
      };
    })
    .filter((e): e is NonNullable<typeof e> => e !== null);

  if (sanitized.length === 0) return { received: params.events.length, inserted: 0, materialized: 0 };

  let insertedCount = 0;
  let materializedCount = 0;
  let balloonChanged = false;
  const now = new Date();

  await db.transaction(async (tx) => {
    const [contestRow, probRows, teamRows] = await Promise.all([
      tx
        .select({
          id: icpcContests.id,
          judgingMode: icpcContests.judgingMode,
          balloonRules: icpcContests.balloonRules,
        })
        .from(icpcContests)
        .where(eq(icpcContests.id, params.contestId))
        .limit(1)
        .then((r) => r[0] ?? null),
      tx
        .select({
          id: icpcProblems.id,
          judgingMode: icpcProblems.judgingMode,
        })
        .from(icpcProblems)
        .where(eq(icpcProblems.contestId, params.contestId)),
      tx
        .select({ id: icpcTeams.id })
        .from(icpcTeams)
        .where(eq(icpcTeams.contestId, params.contestId)),
    ]);

    if (!contestRow) return;
    const probMap = new Map(probRows.map((p) => [p.id, p]));
    const validTeamIds = new Set(teamRows.map((t) => t.id));

    // Bulk insert all cluster events in a single round-trip (idempotent on eventId & (originNodeId, originSeq)).
    const insertedRows = await tx
      .insert(clusterEvents)
      .values(
        sanitized.map((ev) => ({
          eventId: ev.eventId,
          originNodeId: ev.originNodeId,
          originSeq: ev.originSeq,
          contestId: params.contestId,
          eventType: ev.eventType,
          hlcTs: ev.hlcTs,
          payload: ev.payload,
          signerNodeId: ev.signerNodeId,
          signature: ev.signature,
        })),
      )
      .onConflictDoNothing()
      .returning({ eventId: clusterEvents.eventId });

    const newlyInsertedIds = new Set(insertedRows.map((r) => r.eventId));
    insertedCount = newlyInsertedIds.size;

    const acceptedEvents = sanitized.filter((ev) => newlyInsertedIds.has(ev.eventId));

    // Step 1: Materialize `submission_created` first so verdicts in the same batch find their parent row!
    const newlyMaterializedSubIds: string[] = [];
    for (const ev of acceptedEvents) {
      if (ev.eventType !== "submission_created") continue;
      const subId = typeof ev.payload.submissionId === "string" ? ev.payload.submissionId.trim().slice(0, 64) : "";
      const problemId = typeof ev.payload.problemId === "string" ? ev.payload.problemId.trim() : "";
      const teamId = typeof ev.payload.teamId === "string" ? ev.payload.teamId.trim() : null;
      const langRaw = typeof ev.payload.language === "string" ? ev.payload.language.trim().toLowerCase() : "";
      const sourceSha256 = typeof ev.payload.sourceSha256 === "string" ? ev.payload.sourceSha256.trim().slice(0, 64) : "";
      if (!subId || !UUID_RE.test(problemId) || !probMap.has(problemId)) continue;
      if (teamId && (!UUID_RE.test(teamId) || !validTeamIds.has(teamId))) continue;
      if (!VALID_SUB_LANGUAGES.has(langRaw) || !sourceSha256) continue;

      const submittedAtMs =
        typeof ev.payload.submittedAt === "string" && Number.isFinite(Date.parse(ev.payload.submittedAt))
          ? Date.parse(ev.payload.submittedAt)
          : (parseHlc(ev.hlcTs)?.wallMs ?? now.getTime());
      const contestTimeMs =
        typeof ev.payload.contestTimeMs === "number" && Number.isFinite(ev.payload.contestTimeMs)
          ? Math.max(0, Math.floor(ev.payload.contestTimeMs))
          : 0;
      const rawEff =
        typeof ev.payload.effectiveVerdict === "string"
          ? ev.payload.effectiveVerdict.trim().toUpperCase()
          : "PENDING";
      const safeVerdict = VALID_AUTO_VERDICTS.has(rawEff) ? rawEff : "PENDING";

      const ins = await tx
        .insert(icpcSubmissions)
        .values({
          id: subId,
          contestId: params.contestId,
          problemId,
          teamId,
          language: langRaw as "cpp" | "java" | "python",
          filename: typeof ev.payload.filename === "string" ? ev.payload.filename.slice(0, 128) : `main.${langRaw}`,
          sourceCode: typeof ev.payload.sourceCode === "string" ? ev.payload.sourceCode.slice(0, 256 * 1024) : "",
          sourceSha256,
          submittedAt: new Date(submittedAtMs),
          contestTimeMs,
          autoVerdict: safeVerdict === "AWAITING_REVIEW" ? null : safeVerdict,
          verdictSource: "auto",
          effectiveVerdict: safeVerdict,
        })
        .onConflictDoNothing()
        .returning({ id: icpcSubmissions.id });
      if (ins.length > 0) {
        materializedCount += 1;
        newlyMaterializedSubIds.push(subId);
      }
    }

    // Step 2: Lock referenced submissions in sorted ID order to prevent deadlocks under concurrent pushes.
    // Also replay any previously stored verdict events that arrived out-of-order before `submission_created`.
    const batchVerdictEvents = acceptedEvents.filter(
      (ev) => ev.eventType === "manual_verdict_recorded" || ev.eventType === "judgement_completed",
    );
    let replayedVerdictEvents: Array<{
      eventId: string;
      eventType: string;
      hlcTs: string;
      payload: Record<string, unknown>;
    }> = [];
    if (newlyMaterializedSubIds.length > 0) {
      const priorRows = await tx
        .select({
          eventId: clusterEvents.eventId,
          eventType: clusterEvents.eventType,
          hlcTs: clusterEvents.hlcTs,
          payload: clusterEvents.payload,
        })
        .from(clusterEvents)
        .where(
          and(
            eq(clusterEvents.contestId, params.contestId),
            inArray(clusterEvents.eventType, ["judgement_completed", "manual_verdict_recorded"]),
            inArray(sql<string>`${clusterEvents.payload}->>'submissionId'`, newlyMaterializedSubIds),
          ),
        )
        .orderBy(asc(clusterEvents.hlcTs), asc(clusterEvents.eventId));
      replayedVerdictEvents = priorRows
        .filter((r) => !newlyInsertedIds.has(r.eventId))
        .map((r) => ({
          eventId: r.eventId,
          eventType: r.eventType,
          hlcTs: r.hlcTs,
          payload: (r.payload ?? {}) as Record<string, unknown>,
        }));
    }

    const verdictEvents: Array<{
      eventId: string;
      eventType: string;
      hlcTs: string;
      payload: Record<string, unknown>;
    }> = [...replayedVerdictEvents, ...batchVerdictEvents];

    const refSubIds = [
      ...new Set(
        verdictEvents
          .map((ev) => (typeof ev.payload.submissionId === "string" ? ev.payload.submissionId.trim() : ""))
          .filter((id) => id.length > 0 && id.length <= 64),
      ),
    ].sort();

    if (refSubIds.length > 0) {
      const problemIds = [...probMap.keys()];
      const [lockedSubs, revRows] = await Promise.all([
        tx
          .select({
            id: icpcSubmissions.id,
            problemId: icpcSubmissions.problemId,
            teamId: icpcSubmissions.teamId,
            submittedAt: icpcSubmissions.submittedAt,
            verdictSource: icpcSubmissions.verdictSource,
            manualVerdict: icpcSubmissions.manualVerdict,
            manualAt: icpcSubmissions.manualAt,
            effectiveVerdict: icpcSubmissions.effectiveVerdict,
            autoJudgementId: icpcSubmissions.autoJudgementId,
          })
          .from(icpcSubmissions)
          .where(and(eq(icpcSubmissions.contestId, params.contestId), inArray(icpcSubmissions.id, refSubIds)))
          .orderBy(asc(icpcSubmissions.id))
          .for("update"),
        problemIds.length > 0
          ? tx
              .select({
                id: icpcProblemRevisions.id,
                problemId: icpcProblemRevisions.problemId,
                revision: icpcProblemRevisions.revision,
              })
              .from(icpcProblemRevisions)
              .where(inArray(icpcProblemRevisions.problemId, problemIds))
          : Promise.resolve([]),
      ]);

      const revById = new Map(revRows.map((r) => [r.id, r]));
      const revByProbAndNum = new Map(revRows.map((r) => [`${r.problemId}:${r.revision}`, r]));

      const subMap = new Map(lockedSubs.map((s) => [s.id, { ...s }]));
      const autoJudgementIds = lockedSubs
        .map((s) => s.autoJudgementId)
        .filter((id): id is string => Boolean(id));
      const existingJudgements =
        autoJudgementIds.length > 0
          ? await tx
              .select({
                id: icpcJudgements.id,
                isReferenceVerified: icpcJudgements.isReferenceVerified,
                createdAt: icpcJudgements.createdAt,
                revision: icpcProblemRevisions.revision,
              })
              .from(icpcJudgements)
              .leftJoin(icpcProblemRevisions, eq(icpcJudgements.problemRevisionId, icpcProblemRevisions.id))
              .where(inArray(icpcJudgements.id, autoJudgementIds))
          : [];
      const judgementMetaMap = new Map(
        existingJudgements.map((j) => [
          j.id,
          {
            isReferenceVerified: j.isReferenceVerified,
            revision: j.revision ?? 0,
            hlcFloor: formatMsAsHlcFloor(j.createdAt.getTime()),
          },
        ]),
      );

      for (const ev of verdictEvents) {
        const subId = typeof ev.payload.submissionId === "string" ? ev.payload.submissionId.trim() : "";
        const sub = subMap.get(subId);
        if (!sub) continue;

        if (ev.eventType === "manual_verdict_recorded") {
          const verdict = typeof ev.payload.verdict === "string" ? ev.payload.verdict.trim().toUpperCase() : "";
          if (!MANUAL_VERDICT_SET.has(verdict)) continue;

          const currentHlc = sub.manualAt ? formatMsAsHlcFloor(sub.manualAt.getTime()) : formatMsAsHlcFloor(0);
          const cmp = compareVerdictPrecedence(
            {
              verdictSource: "manual_locked",
              isReferenceVerified: true,
              problemRevision: 0,
              hlcTs: ev.hlcTs,
              eventId: ev.eventId,
            },
            {
              verdictSource: sub.verdictSource === "manual_locked" ? "manual_locked" : "auto",
              isReferenceVerified: false,
              problemRevision: 0,
              hlcTs: currentHlc,
              eventId: sub.id,
            },
          );
          if (cmp <= 0) continue;

          const wallMs = parseHlc(ev.hlcTs)?.wallMs ?? now.getTime();
          const manualAtDate = new Date(wallMs);
          await tx
            .update(icpcSubmissions)
            .set({
              manualVerdict: verdict as IcpcManualVerdict,
              manualNote: typeof ev.payload.note === "string" ? ev.payload.note.slice(0, 1000) : null,
              manualByName: typeof ev.payload.reviewerName === "string" ? ev.payload.reviewerName.slice(0, 120) : null,
              manualAt: manualAtDate,
              verdictSource: "manual_locked",
              effectiveVerdict: verdict,
            })
            .where(eq(icpcSubmissions.id, sub.id));

          if (sub.teamId) {
            if (verdict === "AC") {
              if (
                await awardNativeBalloonIfEligible(tx, {
                  contestId: params.contestId,
                  teamId: sub.teamId,
                  problemId: sub.problemId,
                  submissionId: sub.id,
                  solvedAt: sub.submittedAt,
                  balloonRules: contestRow.balloonRules,
                })
              ) {
                balloonChanged = true;
              }
            } else if (sub.effectiveVerdict === "AC") {
              if (
                await revokeNativeUndeliveredBalloonIfNeeded(tx, {
                  contestId: params.contestId,
                  teamId: sub.teamId,
                  problemId: sub.problemId,
                  excludeSubmissionId: sub.id,
                })
              ) {
                balloonChanged = true;
              }
            }
          }
          sub.verdictSource = "manual_locked";
          sub.manualVerdict = verdict as IcpcManualVerdict;
          sub.manualAt = manualAtDate;
          sub.effectiveVerdict = verdict;
          materializedCount += 1;
        } else if (ev.eventType === "judgement_completed") {
          if (sub.verdictSource === "manual_locked") continue;
          const verdict = typeof ev.payload.verdict === "string" ? ev.payload.verdict.trim().toUpperCase() : "";
          if (!VALID_AUTO_VERDICTS.has(verdict)) continue;

          const judgementId =
            typeof ev.payload.judgementId === "string" && ev.payload.judgementId.trim().length > 0
              ? ev.payload.judgementId.trim().slice(0, 64)
              : newUlid();
          const isRef = Boolean(ev.payload.isReferenceVerified);
          const rawRevId =
            typeof ev.payload.problemRevisionId === "string" ? ev.payload.problemRevisionId.trim() : "";
          const rawRevNum =
            typeof ev.payload.problemRevision === "number" && Number.isFinite(ev.payload.problemRevision)
              ? Math.max(0, Math.floor(ev.payload.problemRevision))
              : 0;
          const matchedRevById = rawRevId && UUID_RE.test(rawRevId) ? revById.get(rawRevId) : undefined;
          const matchedRev =
            matchedRevById && matchedRevById.problemId === sub.problemId
              ? matchedRevById
              : rawRevNum > 0
                ? revByProbAndNum.get(`${sub.problemId}:${rawRevNum}`)
                : undefined;
          const resolvedRevisionId = matchedRev?.id ?? null;
          const incomingRev = matchedRev?.revision ?? rawRevNum;
          const maxCpuMs =
            typeof ev.payload.maxCpuMs === "number" && Number.isFinite(ev.payload.maxCpuMs)
              ? Math.max(0, Math.round(ev.payload.maxCpuMs))
              : null;

          // Record the judgement row idempotently regardless of precedence.
          await tx
            .insert(icpcJudgements)
            .values({
              id: judgementId,
              submissionId: sub.id,
              contestId: params.contestId,
              problemRevisionId: resolvedRevisionId,
              attemptEpoch: typeof ev.payload.attemptEpoch === "number" ? Math.max(0, Math.floor(ev.payload.attemptEpoch)) : 0,
              workerId: typeof ev.payload.workerId === "string" ? ev.payload.workerId.slice(0, 64) : params.senderNodeId,
              isReferenceVerified: isRef,
              needsReferenceVerify: false,
              verdict,
              maxCpuMs,
              rawCpuMs:
                typeof ev.payload.rawCpuMs === "number" && Number.isFinite(ev.payload.rawCpuMs)
                  ? Math.max(0, Math.round(ev.payload.rawCpuMs))
                  : null,
              maxMemoryKb:
                typeof ev.payload.maxMemoryKb === "number" && Number.isFinite(ev.payload.maxMemoryKb)
                  ? Math.max(0, Math.round(ev.payload.maxMemoryKb))
                  : null,
              runsJson: [],
            })
            .onConflictDoNothing();

          // Gate icpc_submissions overwrite behind deterministic compareVerdictPrecedence!
          const curMeta = sub.autoJudgementId ? judgementMetaMap.get(sub.autoJudgementId) : null;
          if (curMeta) {
            const cmp = compareVerdictPrecedence(
              {
                verdictSource: "auto",
                isReferenceVerified: isRef,
                problemRevision: incomingRev,
                hlcTs: ev.hlcTs,
                eventId: ev.eventId,
              },
              {
                verdictSource: "auto",
                isReferenceVerified: curMeta.isReferenceVerified,
                problemRevision: curMeta.revision,
                hlcTs: curMeta.hlcFloor,
                eventId: sub.autoJudgementId ?? sub.id,
              },
            );
            if (cmp <= 0) continue;
          }

          const prob = probMap.get(sub.problemId);
          const effectiveMode = resolveProblemJudgingMode(contestRow.judgingMode ?? "auto", prob?.judgingMode);
          const nextEffective = resolveEffectiveVerdict(effectiveMode, verdict, sub.manualVerdict, sub.verdictSource);

          await tx
            .update(icpcSubmissions)
            .set({
              autoVerdict: verdict,
              autoJudgementId: judgementId,
              effectiveVerdict: nextEffective,
              ...(maxCpuMs != null ? { maxRunTimeMs: maxCpuMs } : {}),
            })
            .where(eq(icpcSubmissions.id, sub.id));

          if (sub.teamId) {
            if (nextEffective === "AC") {
              if (
                await awardNativeBalloonIfEligible(tx, {
                  contestId: params.contestId,
                  teamId: sub.teamId,
                  problemId: sub.problemId,
                  submissionId: sub.id,
                  solvedAt: sub.submittedAt,
                  balloonRules: contestRow.balloonRules,
                })
              ) {
                balloonChanged = true;
              }
            } else if (sub.effectiveVerdict === "AC") {
              if (
                await revokeNativeUndeliveredBalloonIfNeeded(tx, {
                  contestId: params.contestId,
                  teamId: sub.teamId,
                  problemId: sub.problemId,
                  excludeSubmissionId: sub.id,
                })
              ) {
                balloonChanged = true;
              }
            }
          }
          sub.autoJudgementId = judgementId;
          sub.effectiveVerdict = nextEffective;
          judgementMetaMap.set(judgementId, {
            isReferenceVerified: isRef,
            revision: incomingRev,
            hlcFloor: ev.hlcTs,
          });
          materializedCount += 1;
        }
      }
    }

    // Step 3: Materialize `clarification_created` with strict contest FK validation (never aborting batch).
    for (const ev of acceptedEvents) {
      if (ev.eventType !== "clarification_created") continue;
      const clarId = typeof ev.payload.clarificationId === "string" ? ev.payload.clarificationId.trim().slice(0, 64) : "";
      const body = typeof ev.payload.body === "string" ? ev.payload.body.slice(0, 4000) : "";
      if (!clarId || !body) continue;

      const rawProbId = typeof ev.payload.problemId === "string" ? ev.payload.problemId.trim() : null;
      const problemId = rawProbId && UUID_RE.test(rawProbId) && probMap.has(rawProbId) ? rawProbId : null;
      const rawFromTeam = typeof ev.payload.fromTeamId === "string" ? ev.payload.fromTeamId.trim() : null;
      const fromTeamId = rawFromTeam && UUID_RE.test(rawFromTeam) && validTeamIds.has(rawFromTeam) ? rawFromTeam : null;
      const rawToTeam = typeof ev.payload.toTeamId === "string" ? ev.payload.toTeamId.trim() : null;
      const toTeamId = rawToTeam && UUID_RE.test(rawToTeam) && validTeamIds.has(rawToTeam) ? rawToTeam : null;
      const rawParent = typeof ev.payload.parentId === "string" ? ev.payload.parentId.trim().slice(0, 64) : null;

      let parentId: string | null = null;
      if (rawParent) {
        const [parentRow] = await tx
          .select({ id: icpcClarifications.id })
          .from(icpcClarifications)
          .where(and(eq(icpcClarifications.id, rawParent), eq(icpcClarifications.contestId, params.contestId)))
          .limit(1);
        if (parentRow) parentId = parentRow.id;
      }

      const authorRole = ev.payload.authorRole === "judge" ? "judge" : "team";
      const clarIns = await tx
        .insert(icpcClarifications)
        .values({
          id: clarId,
          contestId: params.contestId,
          problemId,
          fromTeamId,
          toTeamId,
          parentId,
          body,
          isBroadcast: Boolean(ev.payload.isBroadcast),
          authorRole,
          contestTime: typeof ev.payload.contestTime === "string" ? ev.payload.contestTime.slice(0, 32) : "0:00",
          answered: authorRole === "judge" || Boolean(ev.payload.answered),
        })
        .onConflictDoNothing()
        .returning({ id: icpcClarifications.id });

      if (parentId && authorRole === "judge") {
        await tx
          .update(icpcClarifications)
          .set({ answered: true })
          .where(and(eq(icpcClarifications.id, parentId), eq(icpcClarifications.contestId, params.contestId)));
      }
      if (clarIns.length > 0) materializedCount += 1;
    }

    // Advance per-origin watermarks ONLY for validated, accepted originNodeIds.
    const maxSeqByOrigin = new Map<string, number>();
    for (const ev of acceptedEvents) {
      const prev = maxSeqByOrigin.get(ev.originNodeId) ?? 0;
      if (ev.originSeq > prev) maxSeqByOrigin.set(ev.originNodeId, ev.originSeq);
    }
    for (const [originNodeId, maxSeq] of maxSeqByOrigin.entries()) {
      await tx
        .insert(clusterWatermarks)
        .values({ originNodeId, lastSeq: maxSeq, updatedAt: now })
        .onConflictDoUpdate({
          target: clusterWatermarks.originNodeId,
          set: {
            lastSeq: sql`GREATEST(${clusterWatermarks.lastSeq}, ${maxSeq})`,
            updatedAt: now,
          },
        });
    }
  });

  if (insertedCount > 0) {
    bumpIcpcCacheGen();
    invalidateJudgeConsoleCache(params.contestId);
    invalidateNativeTeamSubmissionsCache(params.contestId);
    invalidateNativeClarificationsCache(params.contestId);
    if (balloonChanged) invalidateBalloonQueueCache(params.contestId);
    publishIcpcJudgeEvent({ type: "verdict", contestId: params.contestId });
    publishIcpcContestantEvent({ type: "contest_update", contestId: params.contestId });
  }

  return { received: params.events.length, inserted: insertedCount, materialized: materializedCount };
}

// ---------------------------------------------------------------------------
// Contest Bootstrap Snapshot (for Slim LAN Arena offline startup)
// ---------------------------------------------------------------------------

export async function exportContestBootstrapSnapshot(contestId: string): Promise<
  | {
      ok: true;
      snapshot: {
        schema: 1;
        exportedAtIso: string;
        sourceNodeId: string;
        contest: {
          id: string;
          slug: string;
          shortCode: string | null;
          title: string;
          description: string | null;
          status: string;
          startsAtIso: string;
          endsAtIso: string;
          freezeMinutesBeforeEnd: number;
          judgeBackend: string;
          judgingMode: string;
          activeSnapshotHash: string | null;
          configVersion: number;
          balloonRules: unknown;
          ideRestrictions: unknown;
        };
        problems: Array<{
          id: string;
          letter: string;
          title: string;
          timeLimitMs: number;
          memoryLimitMb: number;
          balloonColor: string;
          judgingMode: string | null;
          activeRevisionId: string | null;
          manifestSha256: string | null;
          judgeSpecHash: string | null;
        }>;
        activeRevisions: Array<{
          id: string;
          problemId: string;
          revision: number;
          manifestSha256: string;
          judgeSpecHash: string;
          testcaseCount: number;
          manifestJson: Record<string, unknown>;
        }>;
        teams: Array<{
          id: string;
          name: string;
          username: string;
          category: string;
          lab: string | null;
          seat: string | null;
          isDisqualified: boolean;
          penaltyAdjustmentMin: number;
        }>;
        watermarks: Record<string, number>;
      };
    }
  | { ok: false; error: string }
> {
  const [contestRow, problems, teams, wm] = await Promise.all([
    db.select().from(icpcContests).where(eq(icpcContests.id, contestId)).limit(1).then((r) => r[0] ?? null),
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        timeLimitMs: icpcProblems.timeLimitMs,
        memoryLimitMb: icpcProblems.memoryLimitMb,
        balloonColor: icpcProblems.balloonColor,
        judgingMode: icpcProblems.judgingMode,
        activeRevisionId: icpcProblems.activeRevisionId,
        manifestSha256: icpcProblems.manifestSha256,
        judgeSpecHash: icpcProblems.judgeSpecHash,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contestId))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        username: icpcTeams.loginUsername,
        category: icpcTeams.category,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        isDisqualified: icpcTeams.isDisqualified,
        penaltyAdjustmentMin: icpcTeams.penaltyAdjustmentMin,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contestId))
      .orderBy(asc(icpcTeams.name)),
    getContestClusterWatermarks(contestId),
  ]);

  if (!contestRow) return { ok: false, error: "Contest not found." };

  const activeRevisionIds = problems
    .map((p) => p.activeRevisionId)
    .filter((id): id is string => Boolean(id));
  const revisions =
    activeRevisionIds.length > 0
      ? await db
          .select({
            id: icpcProblemRevisions.id,
            problemId: icpcProblemRevisions.problemId,
            revision: icpcProblemRevisions.revision,
            manifestSha256: icpcProblemRevisions.manifestSha256,
            judgeSpecHash: icpcProblemRevisions.judgeSpecHash,
            testcaseCount: icpcProblemRevisions.testcaseCount,
            manifestJson: icpcProblemRevisions.manifestJson,
          })
          .from(icpcProblemRevisions)
          .where(inArray(icpcProblemRevisions.id, activeRevisionIds))
      : [];

  return {
    ok: true,
    snapshot: {
      schema: 1,
      exportedAtIso: new Date().toISOString(),
      sourceNodeId: localClusterNodeId(),
      contest: {
        id: contestRow.id,
        slug: contestRow.slug,
        shortCode: contestRow.shortCode,
        title: contestRow.title,
        description: contestRow.description,
        status: contestRow.status,
        startsAtIso: contestRow.startsAt.toISOString(),
        endsAtIso: contestRow.endsAt.toISOString(),
        freezeMinutesBeforeEnd: contestRow.freezeMinutesBeforeEnd,
        judgeBackend: contestRow.judgeBackend,
        judgingMode: contestRow.judgingMode,
        activeSnapshotHash: contestRow.activeSnapshotHash,
        configVersion: contestRow.configVersion,
        balloonRules: contestRow.balloonRules,
        ideRestrictions: contestRow.ideRestrictions,
      },
      problems,
      activeRevisions: revisions,
      teams,
      watermarks: wm.watermarks,
    },
  };
}
