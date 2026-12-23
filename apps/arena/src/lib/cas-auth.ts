import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import {
  clusterNodes,
  db,
  icpcContests,
  icpcProblemRevisions,
  icpcSubmissions,
  icpcTestcasePreviews,
} from "@/db";
import { currentUser } from "./auth";
import { getLocalCasStore } from "./cas";
import { type ClusterNodeRole, isNodeAccessPermitted } from "./cas-auth-policy";
import { hasAnyIcpcPermission } from "./icpc";
import { hashNodeToken } from "./icpc-cluster-clock";
import {
  collectManifestHashes,
  type MerkleTestcaseGroupNode,
  type ProblemRevisionManifest,
} from "./icpc-merkle";
import { isSameOriginPost } from "./icpc-persist";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { extractBearerToken } from "./ide-contest";

export type CasPrincipal =
  | {
      kind: "node";
      nodeId: string;
      role: "cloud_primary" | "cloud_replica" | "lan_contest" | "worker";
      scopedContestId: string | null;
      isGlobal: boolean;
      canWrite: boolean;
    }
  | {
      kind: "staff";
      userId: string;
      scopedContestId: string | null;
      isGlobal: boolean;
      canWrite: boolean;
    };

const NODE_TOUCH_THROTTLE_MS = 30_000;
const CONTEST_REVISION_HASH_TTL_MS = 60_000;
const contestRevisionHashCache = getGlobalTtlCache<ReadonlySet<string>>("icpc:cas-contest-rev-hashes", 64);

const globalForCasAuth = globalThis as typeof globalThis & {
  __pxlNodeLastSeenTouch?: Map<string, number>;
  __pxlCasRevisionGen?: number;
};
const nodeLastSeenTouch = (globalForCasAuth.__pxlNodeLastSeenTouch ??= new Map<string, number>());

/** Dedicated generation counter bumped ONLY on problem-revision/preview writes (not per submission). */
export function bumpCasRevisionGen(): number {
  const next = (globalForCasAuth.__pxlCasRevisionGen ?? 0) + 1;
  globalForCasAuth.__pxlCasRevisionGen = next;
  return next;
}

function getCasRevisionGen(): number {
  return globalForCasAuth.__pxlCasRevisionGen ?? 0;
}

function touchNodeLastSeen(nodeId: string): void {
  const now = Date.now();
  const prev = nodeLastSeenTouch.get(nodeId) ?? 0;
  if (now - prev < NODE_TOUCH_THROTTLE_MS) return;
  nodeLastSeenTouch.delete(nodeId);
  nodeLastSeenTouch.set(nodeId, now);
  while (nodeLastSeenTouch.size > 512) {
    const oldest = nodeLastSeenTouch.keys().next().value;
    if (oldest === undefined) break;
    nodeLastSeenTouch.delete(oldest);
  }
  void db
    .update(clusterNodes)
    .set({ lastSeenAt: new Date(now) })
    .where(eq(clusterNodes.nodeId, nodeId))
    .catch(() => {});
}

export { isNodeAccessPermitted, type ClusterNodeRole };

/**
 * Authenticate a `pxl-worker` node for `/api/judge-workers/*` endpoints.
 * Unlike CAS endpoints (which require a caller-supplied `contestId` for contest-scoped nodes),
 * worker control-plane endpoints authenticate the active `role = 'worker'` token directly and
 * return `scopedContestId` so the scheduler enforces contest scope internally on every claim,
 * heartbeat, and result commit.
 */
export async function resolveWorkerPrincipal(
  request: Request,
): Promise<Extract<CasPrincipal, { kind: "node" }> | null> {
  const bearer = extractBearerToken(request);
  if (!bearer) return null;
  const tokenHash = hashNodeToken(bearer);
  const [node] = await db
    .select({
      nodeId: clusterNodes.nodeId,
      role: clusterNodes.role,
      scopedContestId: clusterNodes.scopedContestId,
      status: clusterNodes.status,
    })
    .from(clusterNodes)
    .where(
      and(
        eq(clusterNodes.tokenHash, tokenHash),
        eq(clusterNodes.role, "worker"),
        eq(clusterNodes.status, "active"),
      ),
    )
    .limit(1);

  if (!node) return null;
  touchNodeLastSeen(node.nodeId);
  return {
    kind: "node",
    nodeId: node.nodeId,
    role: node.role,
    scopedContestId: node.scopedContestId,
    isGlobal: node.scopedContestId === null,
    canWrite: false,
  };
}

/**
 * Authenticate a CAS or Cluster API caller with strict CSRF and scope enforcement:
 * - Cookie-authenticated POST requests MUST pass `isSameOriginPost(request)`.
 * - Contest-scoped `cluster_nodes` (`scopedContestId != null`) are DENIED if `contestId` is omitted or mismatched.
 * - Contest-scoped staff are restricted to hashes belonging to their authorized `contestId`.
 * - Contestants and unauthenticated callers are strictly denied (403).
 */
export async function resolveCasPrincipal(
  request: Request,
  opts?: { contestId?: string | null; requireWrite?: boolean; requireSameOriginForCookies?: boolean },
): Promise<CasPrincipal | null> {
  const bearer = extractBearerToken(request);
  if (bearer) {
    const tokenHash = hashNodeToken(bearer);
    const [node] = await db
      .select({
        nodeId: clusterNodes.nodeId,
        role: clusterNodes.role,
        scopedContestId: clusterNodes.scopedContestId,
        status: clusterNodes.status,
      })
      .from(clusterNodes)
      .where(and(eq(clusterNodes.tokenHash, tokenHash), eq(clusterNodes.status, "active")))
      .limit(1);

    if (!node) return null;
    if (
      !isNodeAccessPermitted({
        role: node.role,
        scopedContestId: node.scopedContestId,
        requestedContestId: opts?.contestId,
        requireWrite: opts?.requireWrite,
      })
    ) {
      return null;
    }

    touchNodeLastSeen(node.nodeId);
    return {
      kind: "node",
      nodeId: node.nodeId,
      role: node.role,
      scopedContestId: node.scopedContestId,
      isGlobal: node.scopedContestId === null,
      canWrite: node.role !== "worker",
    };
  }

  if (opts?.requireSameOriginForCookies && !isSameOriginPost(request)) {
    return null;
  }

  const user = await currentUser();
  if (!user) return null;

  const isGlobalManager = await hasAnyIcpcPermission(user, ["icpc.manage"]);
  if (isGlobalManager) {
    return { kind: "staff", userId: user.id, scopedContestId: null, isGlobal: true, canWrite: true };
  }

  if (!opts?.contestId) {
    return null;
  }

  const canManageContest = await hasAnyIcpcPermission(user, ["icpc.manage"], opts.contestId);
  if (canManageContest) {
    return {
      kind: "staff",
      userId: user.id,
      scopedContestId: opts.contestId,
      isGlobal: false,
      canWrite: true,
    };
  }
  if (opts?.requireWrite) return null;

  const canJudgeContest = await hasAnyIcpcPermission(user, ["icpc.judge"], opts.contestId);
  if (!canJudgeContest) return null;

  return {
    kind: "staff",
    userId: user.id,
    scopedContestId: opts.contestId,
    isGlobal: false,
    canWrite: false,
  };
}

/**
 * Cache ONLY problem-revision & preview hashes (60s TTL, keyed on revision-only gen counter so
 * high-frequency submissions never thrash the cache or trigger full disk/DB rescans).
 */
async function getContestRevisionCasHashes(contestId: string): Promise<ReadonlySet<string>> {
  const key = `${contestId}:r${getCasRevisionGen()}`;
  return contestRevisionHashCache.getOrLoad(key, CONTEST_REVISION_HASH_TTL_MS, async () => {
    const [contestRow, revisions, previews] = await Promise.all([
      db
        .select({ activeSnapshotHash: icpcContests.activeSnapshotHash })
        .from(icpcContests)
        .where(eq(icpcContests.id, contestId))
        .limit(1)
        .then((r) => r[0] ?? null),
      db
        .select({
          manifestSha256: icpcProblemRevisions.manifestSha256,
          manifestJson: icpcProblemRevisions.manifestJson,
        })
        .from(icpcProblemRevisions)
        .where(eq(icpcProblemRevisions.contestId, contestId)),
      db
        .select({ inSha256: icpcTestcasePreviews.inSha256, ansSha256: icpcTestcasePreviews.ansSha256 })
        .from(icpcTestcasePreviews)
        .where(eq(icpcTestcasePreviews.contestId, contestId)),
    ]);

    const allowed = new Set<string>();
    if (contestRow?.activeSnapshotHash) allowed.add(contestRow.activeSnapshotHash);
    for (const p of previews) {
      allowed.add(p.inSha256);
      allowed.add(p.ansSha256);
    }

    const cas = getLocalCasStore();
    for (const rev of revisions) {
      allowed.add(rev.manifestSha256);
      const manifest = rev.manifestJson as unknown as ProblemRevisionManifest;
      if (!manifest || !Array.isArray(manifest.groups)) continue;
      const groups: MerkleTestcaseGroupNode[] = [];
      for (const g of manifest.groups) {
        allowed.add(g.treeHash);
        const node = await cas.getJson<MerkleTestcaseGroupNode>(g.treeHash).catch(() => null);
        if (node) groups.push(node);
      }
      for (const h of collectManifestHashes(rev.manifestSha256, manifest, groups)) {
        allowed.add(h);
      }
    }

    return allowed;
  });
}

/**
 * Verify that a principal is authorized to read/probe every requested SHA-256 hash.
 * Checks the revision-cached set first, then verifies any remaining hashes against the
 * composite-indexed `icpc_submissions (contest_id, source_sha256)` table in 1 targeted query.
 */
export async function areCasHashesAuthorized(
  principal: CasPrincipal,
  hashes: readonly string[],
): Promise<boolean> {
  if (principal.isGlobal) return true;
  if (!principal.scopedContestId) return false;
  if (hashes.length === 0) return true;

  const revisionHashes = await getContestRevisionCasHashes(principal.scopedContestId);
  const remaining: string[] = [];
  for (const h of hashes) {
    if (!revisionHashes.has(h)) remaining.push(h);
  }
  if (remaining.length === 0) return true;

  const uniqueRemaining = [...new Set(remaining)];
  const matchedRows = await db
    .select({ sourceSha256: icpcSubmissions.sourceSha256 })
    .from(icpcSubmissions)
    .where(
      and(
        eq(icpcSubmissions.contestId, principal.scopedContestId),
        inArray(icpcSubmissions.sourceSha256, uniqueRemaining),
      ),
    );
  const matchedSet = new Set(matchedRows.map((r) => r.sourceSha256));
  return uniqueRemaining.every((h) => matchedSet.has(h));
}
