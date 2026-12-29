import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import {
  clusterNodes,
  db,
  icpcContests,
  icpcProblemRevisions,
  icpcProblems,
  icpcSubmissions,
  icpcTestcasePreviews,
  judgeWorkers,
  kv,
} from "@/db";
import { getLocalCasStore } from "./cas";
import {
  type CasGcReport,
  collectOrderedManifestBlobs,
  type ContestPrewarmStatus,
  DEFAULT_CAS_GC_GRACE_DAYS,
  sweepUnreferencedCasObjects,
} from "./cas-packfile";
import {
  collectManifestHashes,
  type MerkleTestcaseGroupNode,
  type ProblemRevisionManifest,
} from "./icpc-merkle";
import { WORKER_OFFLINE_AFTER_MS } from "./icpc-worker-policy";

type CasGcGlobalState = {
  gcInFlight: boolean;
  prewarmTargetsCache: Map<
    string,
    { expiresAt: number; value: { targets: PrewarmManifestTarget[]; prewarmRequestedAtIso: string | null } }
  >;
  prewarmHashCache: Map<string, { expiresAt: number; value: string | null }>;
  prewarmHashInFlight: Map<string, Promise<string | null>>;
};

const CAS_GC_STATE_KEY = Symbol.for("pxl.cas.gcState");
function getCasGcGlobalState(): CasGcGlobalState {
  const g = globalThis as Record<symbol, CasGcGlobalState | undefined>;
  if (!g[CAS_GC_STATE_KEY]) {
    g[CAS_GC_STATE_KEY] = {
      gcInFlight: false,
      prewarmTargetsCache: new Map(),
      prewarmHashCache: new Map(),
      prewarmHashInFlight: new Map(),
    };
  }
  if (!g[CAS_GC_STATE_KEY]!.prewarmHashCache) {
    g[CAS_GC_STATE_KEY]!.prewarmHashCache = new Map();
  }
  if (!g[CAS_GC_STATE_KEY]!.prewarmHashInFlight) {
    g[CAS_GC_STATE_KEY]!.prewarmHashInFlight = new Map();
  }
  return g[CAS_GC_STATE_KEY]!;
}

/**
 * Collect every live SHA-256 hash referenced across ALL contests, problem revisions,
 * testcase previews, and submissions in Postgres so CAS GC never deletes live data.
 * Fails closed if any referenced Merkle group node cannot be read from CAS.
 */
export async function collectAllReferencedCasHashes(): Promise<Set<string>> {
  const [contests, revisions, previews, submissions] = await Promise.all([
    db
      .select({ activeSnapshotHash: icpcContests.activeSnapshotHash })
      .from(icpcContests)
      .where(isNotNull(icpcContests.activeSnapshotHash)),
    db
      .select({
        manifestSha256: icpcProblemRevisions.manifestSha256,
        manifestJson: icpcProblemRevisions.manifestJson,
      })
      .from(icpcProblemRevisions),
    db
      .select({
        inSha256: icpcTestcasePreviews.inSha256,
        ansSha256: icpcTestcasePreviews.ansSha256,
      })
      .from(icpcTestcasePreviews),
    db
      .selectDistinct({ sourceSha256: icpcSubmissions.sourceSha256 })
      .from(icpcSubmissions)
      .where(isNotNull(icpcSubmissions.sourceSha256)),
  ]);

  const referenced = new Set<string>();
  for (const c of contests) {
    if (c.activeSnapshotHash) referenced.add(c.activeSnapshotHash);
  }
  for (const p of previews) {
    referenced.add(p.inSha256);
    referenced.add(p.ansSha256);
  }
  for (const s of submissions) {
    if (s.sourceSha256) referenced.add(s.sourceSha256);
  }

  const cas = getLocalCasStore();
  const groupCache = new Map<string, MerkleTestcaseGroupNode>();
  for (const rev of revisions) {
    referenced.add(rev.manifestSha256);
    const manifest = rev.manifestJson as unknown as ProblemRevisionManifest;
    if (!manifest || !Array.isArray(manifest.groups)) continue;
    const groups: MerkleTestcaseGroupNode[] = [];
    for (const g of manifest.groups) {
      referenced.add(g.treeHash);
      let node = groupCache.get(g.treeHash);
      if (!node) {
        const loaded = await cas.getJson<MerkleTestcaseGroupNode>(g.treeHash);
        if (!loaded) {
          throw new Error(
            `Aborting CAS GC: referenced Merkle group node ${g.treeHash.slice(0, 12)}… is unreadable on disk.`,
          );
        }
        groupCache.set(g.treeHash, loaded);
        node = loaded;
      }
      groups.push(node);
    }
    for (const h of collectManifestHashes(rev.manifestSha256, manifest, groups)) {
      referenced.add(h);
    }
  }
  return referenced;
}

/** Run safe mark-and-sweep CAS garbage collection against the local CAS volume (single-flight). */
export async function runCasGarbageCollection(opts?: {
  dryRun?: boolean;
  graceDays?: number;
}): Promise<CasGcReport> {
  const state = getCasGcGlobalState();
  if (state.gcInFlight) {
    throw new Error("A CAS garbage collection scan or sweep is already running. Try again shortly.");
  }
  state.gcInFlight = true;
  try {
    const graceDays = Math.max(1, Math.min(365, Math.floor(opts?.graceDays ?? DEFAULT_CAS_GC_GRACE_DAYS)));
    const referenced = await collectAllReferencedCasHashes();
    const cas = getLocalCasStore();
    return await sweepUnreferencedCasObjects(cas, referenced, {
      dryRun: opts?.dryRun ?? true,
      gracePeriodMs: graceDays * 24 * 60 * 60_000,
    });
  } finally {
    state.gcInFlight = false;
  }
}

export type PrewarmManifestTarget = {
  contestId: string;
  problemId: string;
  letter: string;
  manifestSha256: string;
  orderedHashes: string[];
};

const PREWARM_KV_PREFIX = "icpc:prewarm:";
const PREWARM_CACHE_TTL_MS = 30_000;
const PREWARM_HASH_TTL_MS = 15_000;

/** Invalidates in-process prewarm target and hash caches after a problem revision publish/edit (#731). */
export function invalidatePrewarmTargetsCache(contestId?: string): void {
  const state = getCasGcGlobalState();
  if (contestId) {
    state.prewarmTargetsCache.delete(contestId);
    state.prewarmHashCache.delete(contestId);
  } else {
    state.prewarmTargetsCache.clear();
    state.prewarmHashCache.clear();
  }
  state.prewarmTargetsCache.delete("global");
  state.prewarmHashCache.delete("global");
}

/** Record a staff-triggered pre-warm signal for a contest (picked up by idle workers). */
export async function triggerContestPrewarm(contestId: string): Promise<{ triggeredAtIso: string }> {
  const now = new Date();
  const triggeredAtIso = now.toISOString();
  await db
    .insert(kv)
    .values({ key: `${PREWARM_KV_PREFIX}${contestId}`, value: triggeredAtIso, updatedAt: now })
    .onConflictDoUpdate({
      target: kv.key,
      set: { value: triggeredAtIso, updatedAt: now },
    });
  invalidatePrewarmTargetsCache(contestId);
  return { triggeredAtIso };
}

/**
 * Lightweight 15s RAM-cached 16-char hash of active contest problem revisions + prewarm signal.
 * Returned on every `/api/judge-workers/claim` response so connected workers detect problem
 * publishes/edits within seconds and pull only the tiny CAS delta in the background (#731).
 */
export async function getWorkerPrewarmHash(scopedContestId: string | null): Promise<string | null> {
  const state = getCasGcGlobalState();
  const cacheKey = scopedContestId ?? "global";
  const nowMs = Date.now();
  const cached = state.prewarmHashCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) {
    return cached.value;
  }

  const inflight = state.prewarmHashInFlight.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const loadPromise = (async (): Promise<string | null> => {
    const contestRows = scopedContestId
      ? await db
          .select({
            id: icpcContests.id,
            activeSnapshotHash: icpcContests.activeSnapshotHash,
          })
          .from(icpcContests)
          .where(
            and(
              eq(icpcContests.id, scopedContestId),
              inArray(icpcContests.judgeBackend, ["native", "shadow"]),
            ),
          )
          .limit(1)
      : await db
          .select({
            id: icpcContests.id,
            activeSnapshotHash: icpcContests.activeSnapshotHash,
          })
          .from(icpcContests)
          .where(
            and(
              inArray(icpcContests.status, ["running", "scheduled"]),
              inArray(icpcContests.judgeBackend, ["native", "shadow"]),
            ),
          )
          .orderBy(desc(icpcContests.startsAt))
          .limit(8);

    if (contestRows.length === 0) {
      if (state.prewarmHashCache.size > 64) state.prewarmHashCache.clear();
      state.prewarmHashCache.set(cacheKey, { expiresAt: Date.now() + PREWARM_HASH_TTL_MS, value: null });
      return null;
    }

    const contestIds = contestRows.map((c) => c.id);
    const [problems, prewarmKvRows] = await Promise.all([
      db
        .select({
          contestId: icpcProblems.contestId,
          id: icpcProblems.id,
          activeRevisionId: icpcProblems.activeRevisionId,
          manifestSha256: icpcProblems.manifestSha256,
        })
        .from(icpcProblems)
        .where(and(inArray(icpcProblems.contestId, contestIds), isNotNull(icpcProblems.activeRevisionId)))
        .orderBy(asc(icpcProblems.contestId), asc(icpcProblems.letter))
        .limit(64),
      db
        .select({ key: kv.key, value: kv.value })
        .from(kv)
        .where(inArray(kv.key, contestIds.map((id) => `${PREWARM_KV_PREFIX}${id}`))),
    ]);

    const h = createHash("sha256");
    for (const c of contestRows) {
      h.update(`c:${c.id}:${c.activeSnapshotHash ?? ""}|`);
    }
    for (const p of problems) {
      h.update(`p:${p.contestId}:${p.id}:${p.activeRevisionId ?? ""}:${p.manifestSha256 ?? ""}|`);
    }
    for (const row of prewarmKvRows.sort((a, b) => a.key.localeCompare(b.key))) {
      h.update(`k:${row.key}:${row.value}|`);
    }
    const digest = h.digest("hex").slice(0, 16);

    if (state.prewarmHashCache.size > 64) state.prewarmHashCache.clear();
    state.prewarmHashCache.set(cacheKey, { expiresAt: Date.now() + PREWARM_HASH_TTL_MS, value: digest });
    return digest;
  })();

  state.prewarmHashInFlight.set(cacheKey, loadPromise);
  try {
    return await loadPromise;
  } finally {
    if (state.prewarmHashInFlight.get(cacheKey) === loadPromise) {
      state.prewarmHashInFlight.delete(cacheKey);
    }
  }
}

/**
 * Load active problem manifests for worker CAS pre-warming (strictly scoped to `scopedContestId`
 * when a worker is contest-scoped; otherwise includes all running/scheduled native/shadow contests).
 * Cached for 30s per scope to avoid redundant disk/DB scans across fleet polls.
 */
export async function listWorkerPrewarmTargets(
  scopedContestId: string | null,
): Promise<{ targets: PrewarmManifestTarget[]; prewarmRequestedAtIso: string | null }> {
  const prewarmTargetsCache = getCasGcGlobalState().prewarmTargetsCache;
  const cacheKey = scopedContestId ?? "global";
  const nowMs = Date.now();
  const cached = prewarmTargetsCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) {
    return cached.value;
  }

  const contestRows = scopedContestId
    ? await db
        .select({ id: icpcContests.id })
        .from(icpcContests)
        .where(
          and(
            eq(icpcContests.id, scopedContestId),
            inArray(icpcContests.judgeBackend, ["native", "shadow"]),
          ),
        )
        .limit(1)
    : await db
        .select({ id: icpcContests.id })
        .from(icpcContests)
        .where(
          and(
            inArray(icpcContests.status, ["running", "scheduled"]),
            inArray(icpcContests.judgeBackend, ["native", "shadow"]),
          ),
        )
        .orderBy(desc(icpcContests.startsAt))
        .limit(8);

  if (contestRows.length === 0) {
    const empty = { targets: [], prewarmRequestedAtIso: null };
    prewarmTargetsCache.set(cacheKey, { expiresAt: nowMs + PREWARM_CACHE_TTL_MS, value: empty });
    return empty;
  }
  const contestIds = contestRows.map((c) => c.id);

  // Cap at 64 targets to stay aligned with pxl-worker's 64-entry WarmManifests ring.
  const [problems, prewarmKvRows] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        contestId: icpcProblems.contestId,
        letter: icpcProblems.letter,
        activeRevisionId: icpcProblems.activeRevisionId,
      })
      .from(icpcProblems)
      .where(and(inArray(icpcProblems.contestId, contestIds), isNotNull(icpcProblems.activeRevisionId)))
      .orderBy(asc(icpcProblems.contestId), asc(icpcProblems.letter))
      .limit(64),
    db
      .select({ value: kv.value })
      .from(kv)
      .where(inArray(kv.key, contestIds.map((id) => `${PREWARM_KV_PREFIX}${id}`))),
  ]);

  const revIds = problems.map((p) => p.activeRevisionId).filter((id): id is string => Boolean(id));
  if (revIds.length === 0) {
    const empty = { targets: [], prewarmRequestedAtIso: null };
    prewarmTargetsCache.set(cacheKey, { expiresAt: nowMs + PREWARM_CACHE_TTL_MS, value: empty });
    return empty;
  }

  const revisions = await db
    .select({
      id: icpcProblemRevisions.id,
      manifestSha256: icpcProblemRevisions.manifestSha256,
      manifestJson: icpcProblemRevisions.manifestJson,
    })
    .from(icpcProblemRevisions)
    .where(inArray(icpcProblemRevisions.id, revIds));
  const revById = new Map(revisions.map((r) => [r.id, r]));

  const cas = getLocalCasStore();
  const targets: PrewarmManifestTarget[] = [];
  for (const p of problems) {
    const rev = p.activeRevisionId ? revById.get(p.activeRevisionId) : undefined;
    if (!rev) continue;
    const manifest = rev.manifestJson as unknown as ProblemRevisionManifest;
    if (!manifest || !Array.isArray(manifest.groups)) continue;
    const groups: MerkleTestcaseGroupNode[] = [];
    let complete = true;
    for (const g of manifest.groups) {
      const node = await cas.getJson<MerkleTestcaseGroupNode>(g.treeHash).catch(() => null);
      if (!node) {
        complete = false;
        break;
      }
      groups.push(node);
    }
    if (!complete) continue;
    targets.push({
      contestId: p.contestId,
      problemId: p.id,
      letter: p.letter,
      manifestSha256: rev.manifestSha256,
      orderedHashes: collectOrderedManifestBlobs(rev.manifestSha256, manifest, groups),
    });
  }

  const latestPrewarm =
    prewarmKvRows
      .map((r) => r.value)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;

  const result = { targets, prewarmRequestedAtIso: latestPrewarm };
  if (prewarmTargetsCache.size > 64) prewarmTargetsCache.clear();
  prewarmTargetsCache.set(cacheKey, { expiresAt: nowMs + PREWARM_CACHE_TTL_MS, value: result });
  return result;
}

/**
 * Summarize how many active online workers eligible for `contestId` have warmed all
 * active problem manifests (strictly filtered to global + contest-scoped active workers).
 */
export async function getContestPrewarmStatus(contestId: string): Promise<ContestPrewarmStatus> {
  const [problems, workers, kvRow] = await Promise.all([
    db
      .select({ activeRevisionId: icpcProblems.activeRevisionId })
      .from(icpcProblems)
      .where(and(eq(icpcProblems.contestId, contestId), isNotNull(icpcProblems.activeRevisionId))),
    db
      .select({
        status: judgeWorkers.status,
        pool: judgeWorkers.pool,
        lastSeenAt: judgeWorkers.lastSeenAt,
        warmProblemsJson: judgeWorkers.warmProblemsJson,
      })
      .from(judgeWorkers)
      .innerJoin(clusterNodes, eq(judgeWorkers.nodeId, clusterNodes.nodeId))
      .where(
        and(
          eq(judgeWorkers.status, "online"),
          eq(clusterNodes.role, "worker"),
          eq(clusterNodes.status, "active"),
          or(isNull(clusterNodes.scopedContestId), eq(clusterNodes.scopedContestId, contestId)),
        ),
      ),
    db
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, `${PREWARM_KV_PREFIX}${contestId}`))
      .limit(1)
      .then((r) => r[0] ?? null),
  ]);

  const revIds = problems.map((p) => p.activeRevisionId).filter((id): id is string => Boolean(id));
  const revHashes =
    revIds.length > 0
      ? (
          await db
            .select({ manifestSha256: icpcProblemRevisions.manifestSha256 })
            .from(icpcProblemRevisions)
            .where(inArray(icpcProblemRevisions.id, revIds))
        ).map((r) => r.manifestSha256)
      : [];

  const freshCutoff = Date.now() - WORKER_OFFLINE_AFTER_MS;
  const activeWorkers = workers.filter(
    (w) => w.pool !== "ide" && w.lastSeenAt && w.lastSeenAt.getTime() >= freshCutoff,
  );
  let warmWorkers = 0;
  if (revHashes.length > 0) {
    for (const w of activeWorkers) {
      const warmSet = new Set(Array.isArray(w.warmProblemsJson) ? w.warmProblemsJson : []);
      if (revHashes.every((h) => warmSet.has(h))) warmWorkers++;
    }
  }

  return {
    totalProblems: revHashes.length,
    onlineWorkers: activeWorkers.length,
    warmWorkers,
    triggeredAtIso: kvRow?.value ?? null,
  };
}
