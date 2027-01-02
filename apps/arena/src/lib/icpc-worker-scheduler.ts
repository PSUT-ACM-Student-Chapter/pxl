import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  clusterNodes,
  db,
  icpcContests,
  icpcJudgements,
  icpcProblemRevisions,
  icpcProblems,
  icpcSubmissions,
  icpcTestcasePreviewResults,
  icpcTestcasePreviews,
  judgeJobs,
  judgeWorkers,
  kv,
  minidivSubmissions,
  problemVault,
  tournamentMatchSubmissions,
  users,
  type NativeJudgementRunSummary,
} from "@/db";
import type { CasPrincipal } from "./cas-auth";
import { invalidateBalloonQueueCache } from "./icpc-balloons";
import { hashNodeToken, newUlid } from "./icpc-cluster-clock";
import {
  ackCoordinatorJob,
  claimCoordinatorTickets,
  heartbeatCoordinatorJob,
  isCoordinatorCircuitOpen,
  isCoordinatorEnabled,
  nackCoordinatorJob,
  pushCoordinatorTicket,
} from "./icpc-coordinator-client";
import { publishIcpcContestantEvent } from "./icpc-contestant-events";
import { publishIcpcJudgeEvent } from "./icpc-judge-events";
import { getWorkerWarmth, type WorkerWarmthTelemetry } from "./icpc-worker-warmth";
import { getIcpcScalingSettings, getIcpcScalingSettingsSync } from "./icpc-scaling-settings";
import { canonicalOrderKvKey, parseCanonicalOrderIds } from "./icpc-killer-tests";
import { LeaseExpirationMinHeap } from "./icpc-lease-heap";
import {
  appendClusterEvent,
  awardNativeBalloonIfEligible,
  invalidateNativeTeamSubmissionsCache,
  revokeNativeUndeliveredBalloonIfNeeded,
} from "./icpc-native-judge";
import {
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
} from "./icpc-rules";
import {
  bumpContestScoreboardGen,
  bumpIcpcActivityGen,
  getContestScoreboardGen,
  getGlobalTtlCache,
} from "./icpc-runtime-cache";
import { applyVerdictToWarmScoreboards, invalidateIncrementalScoreboard } from "./icpc-scoreboard-delta";
import {
  CoalescedHeartbeatBuffer,
  computeEffectiveJobDeadlineMs,
  JOB_HEARTBEAT_FLUSH_INTERVAL_MS,
  WORKER_LAST_SEEN_FLUSH_INTERVAL_MS,
} from "./icpc-worker-heartbeat-buffer";
import { removeWorkerPeer } from "./icpc-worker-peers";
import {
  clampCpuScaleMilli,
  computeEffectiveClaimBatchSize,
  computeJobHardCapMs,
  countEligibleFleetFreeSlots,
  detectStuckRunningJob,
  eligibleJobPoolsForWorker,
  evaluateTimingHomogeneity,
  HierarchicalTokenBucket,
  JOB_POISON_PILL_FAILURES,
  pickBestCandidateJob,
  WORKER_AUTO_QUARANTINE_FAILURES,
  WORKER_LEASE_TTL_MS,
  WORKER_OFFLINE_AFTER_MS,
  type JobPoolRequirement,
  type JudgeJobKind,
  type JudgeJobStage,
  type WorkerPool,
  type WorkerStatus,
} from "./icpc-worker-policy";
import { resolveIdeDbFallbackSchedule } from "./ide-public-run-rate";
import { notifyWorkersOfNewJob, waitForJobNotification } from "./icpc-worker-wakeups";
import type { Language, RunOutput, RunResult } from "./ide";
import { sameOutput } from "./ide";

const REAP_THROTTLE_MS = 3_000;
const WORKER_HEARTBEAT_WRITE_THROTTLE_MS = 10_000;
const POOL_COUNT_CACHE_TTL_MS = 5_000;
const MAX_IDE_WAITERS = 256;
const MAX_WARM_PROBLEMS = 64;
const MAX_CLAIM_CANDIDATES = 32;
const MAX_RUNS_JSON_ITEMS = 256;
const REFERENCE_STRANDED_GRACE_MS = 60_000;

export type WorkerIsolationMode =
  | "linux_isolate"
  | "wsl2_isolate"
  | "docker_isolate"
  | "process_dev"
  | "untrusted";

const ALLOWED_ISOLATION_MODES = new Set<WorkerIsolationMode>([
  "linux_isolate",
  "wsl2_isolate",
  "docker_isolate",
  "process_dev",
  "untrusted",
]);

function normalizeIsolationMode(raw: string | undefined): WorkerIsolationMode {
  if (raw && ALLOWED_ISOLATION_MODES.has(raw as WorkerIsolationMode)) {
    return raw as WorkerIsolationMode;
  }
  return "untrusted";
}

function isTrustedIsolateMode(mode: WorkerIsolationMode): boolean {
  return mode === "linux_isolate" || mode === "wsl2_isolate" || mode === "docker_isolate";
}

export type IdeJobCompletionPayload = {
  compileOutput: string;
  compileError: boolean;
  runs: Array<{
    stdout: string;
    stderr: string;
    exitCode: number;
    ms: number;
    verdict: RunOutput["verdict"];
    truncated: boolean;
  }>;
  error?: string;
};

type GlobalSchedulerState = {
  __pxlLastReapAtMs?: number;
  __pxlReapInFlight?: Promise<number> | null;
  __pxlReapPendingAgain?: boolean;
  __pxlIdeWaiters?: Map<string, (result: IdeJobCompletionPayload) => void>;
  __pxlIdeTokenBucket?: HierarchicalTokenBucket;
  __pxlWorkerLastSeenWrite?: Map<string, number>;
  __pxlLeaseHeap?: LeaseExpirationMinHeap<{ epoch: number }>;
  __pxlLeaseHeapTimer?: ReturnType<typeof setTimeout> | null;
  __pxlLeaseHeapArmedAtMs?: number | null;
  __pxlHeartbeatBuffer?: CoalescedHeartbeatBuffer;
  __pxlHeartbeatFlushTimer?: ReturnType<typeof setInterval> | null;
  __pxlHeartbeatFlushInFlight?: Promise<void> | null;
  __pxlHeartbeatFlushInFlightIsForced?: boolean;
};

const g = globalThis as typeof globalThis & GlobalSchedulerState;
const ideWaiters = (g.__pxlIdeWaiters ??= new Map<string, (result: IdeJobCompletionPayload) => void>());
const ideTokenBucket = (g.__pxlIdeTokenBucket ??= new HierarchicalTokenBucket(1024));
const workerLastSeenWrite = (g.__pxlWorkerLastSeenWrite ??= new Map<string, number>());
const leaseHeap = (g.__pxlLeaseHeap ??= new LeaseExpirationMinHeap<{ epoch: number }>());
const heartbeatBuffer = (g.__pxlHeartbeatBuffer ??= new CoalescedHeartbeatBuffer());
const poolOnlineCountCache = getGlobalTtlCache<number>("icpc:worker-pool-online-count", 128);
const freeOnlineWorkersCache = getGlobalTtlCache<
  Array<{ id: string; pool: WorkerPool; scopedContestId: string | null; freeSlots: number }>
>("icpc:free-online-workers-v3", 4);
const canonicalOrderCache = getGlobalTtlCache<Set<string>>("icpc:canonical-case-order", 64);

const FREE_WORKERS_CACHE_TTL_MS = 3_000;
const CANONICAL_ORDER_CACHE_TTL_MS = 15_000;

export { notifyWorkersOfNewJob };

/**
 * Load the set of problem IDs in `contestId` that require strict canonical testcase order
 * (bypassing Smith's Rule killer-test reordering). Cached 15s and invalidated immediately on write.
 */
async function getCanonicalOrderProblemIds(contestId: string): Promise<Set<string>> {
  return canonicalOrderCache.getOrLoad(contestId, CANONICAL_ORDER_CACHE_TTL_MS, async () => {
    const [row] = await db
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, canonicalOrderKvKey(contestId)))
      .limit(1);
    return parseCanonicalOrderIds(row?.value);
  });
}

/** Toggle strict canonical testcase execution order for a single problem in `contestId` (race-free). */
export async function setProblemCanonicalCaseOrder(
  contestId: string,
  problemId: string,
  canonicalOnly: boolean,
): Promise<boolean> {
  const key = canonicalOrderKvKey(contestId);
  const now = new Date();
  await db.transaction(async (tx) => {
    // Seed empty row first so `SELECT ... FOR UPDATE` always locks a real row even on first write.
    await tx
      .insert(kv)
      .values({ key, value: "[]", updatedAt: now })
      .onConflictDoNothing({ target: kv.key });
    const [existing] = await tx
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, key))
      .for("update")
      .limit(1);
    const next = parseCanonicalOrderIds(existing?.value);
    if (canonicalOnly) {
      next.add(problemId);
    } else {
      next.delete(problemId);
    }
    const serialized = JSON.stringify([...next].sort());
    await tx
      .update(kv)
      .set({ value: serialized, updatedAt: now })
      .where(eq(kv.key, key));
  });
  canonicalOrderCache.delete(contestId);
  return canonicalOnly;
}

/**
 * List all active online workers with spare slots across the fleet (single 3s TTL cache entry).
 * Per-candidate HRW filtering by `(requiredPool, contestId)` ensures global and contest-scoped
 * workers always agree on the exact same HRW ring and never demote `reference`-only jobs.
 */
async function listAllFreeOnlineWorkers(): Promise<
  Array<{ id: string; pool: WorkerPool; scopedContestId: string | null; freeSlots: number }>
> {
  return freeOnlineWorkersCache.getOrLoad("all", FREE_WORKERS_CACHE_TTL_MS, async () => {
    const freshCutoffIso = new Date(Date.now() - WORKER_OFFLINE_AFTER_MS).toISOString();
    const rows = await db
      .select({
        id: judgeWorkers.id,
        pool: judgeWorkers.pool,
        scopedContestId: clusterNodes.scopedContestId,
        slots: judgeWorkers.slots,
        activeSlots: judgeWorkers.activeSlots,
      })
      .from(judgeWorkers)
      .innerJoin(clusterNodes, eq(judgeWorkers.nodeId, clusterNodes.nodeId))
      .where(
        and(
          eq(clusterNodes.role, "worker"),
          eq(clusterNodes.status, "active"),
          eq(judgeWorkers.status, "online"),
          sql`${judgeWorkers.activeSlots} < ${judgeWorkers.slots}`,
          sql`${judgeWorkers.lastSeenAt} >= ${freshCutoffIso}::timestamptz`,
        ),
      )
      .limit(128);
    return rows.map((r) => ({
      id: r.id,
      pool: r.pool,
      scopedContestId: r.scopedContestId,
      freeSlots: Math.max(0, r.slots - r.activeSlots),
    }));
  });
}

/**
 * Arm a single exact-millisecond `setTimeout` for the earliest expiring job in `leaseHeap`
 * (O(1) peek; 0 CPU wakeups when idle).
 */
function armLeaseHeapTimer(): void {
  const earliest = leaseHeap.peek();
  if (!earliest) {
    if (g.__pxlLeaseHeapTimer) {
      clearTimeout(g.__pxlLeaseHeapTimer);
      g.__pxlLeaseHeapTimer = null;
      g.__pxlLeaseHeapArmedAtMs = null;
    }
    return;
  }

  const targetMs = earliest.deadlineMs + 50;
  if (g.__pxlLeaseHeapTimer && g.__pxlLeaseHeapArmedAtMs !== null && g.__pxlLeaseHeapArmedAtMs !== undefined && g.__pxlLeaseHeapArmedAtMs <= targetMs) {
    return;
  }
  if (g.__pxlLeaseHeapTimer) {
    clearTimeout(g.__pxlLeaseHeapTimer);
  }
  const delayMs = Math.max(25, targetMs - Date.now());
  g.__pxlLeaseHeapArmedAtMs = targetMs;
  const timer = setTimeout(() => {
    g.__pxlLeaseHeapTimer = null;
    g.__pxlLeaseHeapArmedAtMs = null;
    const expired = leaseHeap.popExpired(Date.now());
    if (expired.length > 0) {
      // Do NOT untrack from heartbeatBuffer before reaping — maybeReapStaleLeases flushes dirty
      // RAM heartbeats first so healthy progressing jobs aren't lost, and revokes/untracks genuinely stuck ones.
      void maybeReapStaleLeases({ bypassThrottle: true }).catch(() => {});
    }
    armLeaseHeapTimer();
  }, delayMs);
  timer.unref?.();
  g.__pxlLeaseHeapTimer = timer;
}

function scheduleLeaseWatch(jobId: string, epoch: number, deadlineMs = Date.now() + WORKER_LEASE_TTL_MS): void {
  const rootChanged = leaseHeap.upsert(jobId, deadlineMs, { epoch });
  if (rootChanged || !g.__pxlLeaseHeapTimer) {
    armLeaseHeapTimer();
  }
}

function cancelLeaseWatch(jobId: string, expectedEpoch?: number): void {
  if (expectedEpoch !== undefined) {
    const existing = leaseHeap.get(jobId);
    if (!existing || existing.meta.epoch !== expectedEpoch) return;
  }
  const wasRoot = leaseHeap.peek()?.jobId === jobId;
  if (leaseHeap.remove(jobId) && (wasRoot || leaseHeap.size === 0)) {
    if (g.__pxlLeaseHeapTimer) {
      clearTimeout(g.__pxlLeaseHeapTimer);
      g.__pxlLeaseHeapTimer = null;
      g.__pxlLeaseHeapArmedAtMs = null;
    }
    armLeaseHeapTimer();
  }
}

/** Flush coalesced in-memory job progress/leases & worker last_seen_at in 2 single batched SQL queries. */
export async function flushBufferedHeartbeatsNow(force = false): Promise<void> {
  if (g.__pxlHeartbeatFlushInFlight) {
    // Non-forced callers or forced callers when a forced flush is already running can join directly.
    if (!force || g.__pxlHeartbeatFlushInFlightIsForced) {
      return g.__pxlHeartbeatFlushInFlight;
    }
    // A background non-forced flush is in flight; wait for it to finish, then run a real forced flush
    // and return its promise so callers like `reapStaleLeasesNow` genuinely await the forced write.
    return g.__pxlHeartbeatFlushInFlight.then(() => flushBufferedHeartbeatsNow(true));
  }
  g.__pxlHeartbeatFlushInFlightIsForced = force;
  const run = (async () => {
    const nowMs = Date.now();
    const dirtyJobs = heartbeatBuffer.drainDirtyJobs(nowMs, {
      force,
      flushIntervalMs: JOB_HEARTBEAT_FLUSH_INTERVAL_MS,
    });
    if (dirtyJobs.length > 0) {
      try {
        const updatedIso = new Date(nowMs).toISOString();
        const jobPayload = dirtyJobs.map((r) => ({
          id: r.jobId,
          epoch: r.attemptEpoch,
          worker_id: r.workerId,
          stage: r.stage,
          stage_started_at: new Date(r.stageStartedAtMs).toISOString(),
          progress_index: r.progressIndex,
          total_cases: r.totalCases ?? -1,
          lease_expires_at: new Date(r.leaseExpiresAtMs).toISOString(),
        }));

        const updatedRes = await db.execute(sql`
          UPDATE judge_jobs j
          SET
            stage = v.stage,
            stage_started_at = GREATEST(COALESCE(j.stage_started_at, v.stage_started_at::timestamptz), v.stage_started_at::timestamptz),
            progress_index = GREATEST(j.progress_index, v.progress_index),
            total_cases = CASE WHEN v.total_cases >= 0 THEN v.total_cases ELSE j.total_cases END,
            lease_expires_at = GREATEST(COALESCE(j.lease_expires_at, v.lease_expires_at::timestamptz), v.lease_expires_at::timestamptz),
            updated_at = ${updatedIso}::timestamptz
          FROM jsonb_to_recordset(${JSON.stringify(jobPayload)}::jsonb) AS v(
            id text,
            epoch int,
            worker_id text,
            stage text,
            stage_started_at text,
            progress_index int,
            total_cases int,
            lease_expires_at text
          )
          WHERE j.id = v.id
            AND j.status = 'running'
            AND j.attempt_epoch = v.epoch
            AND j.claimed_by_worker_id = v.worker_id
          RETURNING j.id
        `);
        // Evict any job that failed its fenced epoch/status predicate (e.g. completed or reaped on another node).
        // Fence eviction by `r.attemptEpoch` so a re-claimed newer epoch on this node is never wiped out.
        const returnedRows = Array.isArray(updatedRes)
          ? (updatedRes as unknown as Array<{ id: string }>)
          : ((updatedRes as unknown as { rows?: Array<{ id: string }> }).rows ?? []);
        const updatedIds = new Set(returnedRows.map((r) => String(r.id)));
        for (const r of dirtyJobs) {
          if (!updatedIds.has(r.jobId)) {
            heartbeatBuffer.untrackJob(r.jobId, r.attemptEpoch);
            cancelLeaseWatch(r.jobId, r.attemptEpoch);
          }
        }
      } catch (err) {
        heartbeatBuffer.restoreDirtyJobs(dirtyJobs);
        console.error("[icpc-scheduler] batched job heartbeat flush failed:", err);
      }
    }

    const dirtyWorkers = heartbeatBuffer.drainDirtyWorkers(nowMs, {
      force,
      flushIntervalMs: WORKER_LAST_SEEN_FLUSH_INTERVAL_MS,
    });
    if (dirtyWorkers.length > 0) {
      try {
        const workerPayload = dirtyWorkers.map((w) => ({
          id: w.workerId,
          last_seen_at: new Date(w.lastSeenAtMs).toISOString(),
        }));
        await db.execute(sql`
          UPDATE judge_workers w
          SET last_seen_at = GREATEST(w.last_seen_at, v.last_seen_at::timestamptz)
          FROM jsonb_to_recordset(${JSON.stringify(workerPayload)}::jsonb) AS v(id text, last_seen_at text)
          WHERE w.id = v.id
        `);
      } catch (err) {
        heartbeatBuffer.restoreDirtyWorkers(dirtyWorkers);
        console.error("[icpc-scheduler] batched worker last_seen_at flush failed:", err);
      }
    }

    if (
      heartbeatBuffer.activeJobCount === 0 &&
      heartbeatBuffer.dirtyWorkerCount === 0 &&
      g.__pxlHeartbeatFlushTimer
    ) {
      clearInterval(g.__pxlHeartbeatFlushTimer);
      g.__pxlHeartbeatFlushTimer = null;
    }
  })().finally(() => {
    g.__pxlHeartbeatFlushInFlight = null;
    g.__pxlHeartbeatFlushInFlightIsForced = false;
  });
  g.__pxlHeartbeatFlushInFlight = run;
  return run;
}

function ensureHeartbeatFlusherRunning(): void {
  if (g.__pxlHeartbeatFlushTimer) return;
  const timer = setInterval(() => {
    void flushBufferedHeartbeatsNow(false).catch(() => {});
  }, 2_000);
  timer.unref?.();
  g.__pxlHeartbeatFlushTimer = timer;
}

function shouldTouchWorkerLastSeen(workerId: string, nowMs: number): boolean {
  const prev = workerLastSeenWrite.get(workerId) ?? 0;
  if (nowMs - prev < WORKER_HEARTBEAT_WRITE_THROTTLE_MS) return false;
  workerLastSeenWrite.delete(workerId);
  workerLastSeenWrite.set(workerId, nowMs);
  while (workerLastSeenWrite.size > 512) {
    const oldest = workerLastSeenWrite.keys().next().value;
    if (oldest === undefined) break;
    workerLastSeenWrite.delete(oldest);
  }
  return true;
}

/**
 * Count online active workers in given pools that are authorized to serve `targetContestId`:
 * - When `targetContestId` is a UUID: includes global (`scoped_contest_id IS NULL`) + that contest's workers.
 * - When `targetContestId` is null (e.g. public IDE runs): includes ONLY global workers (`scoped_contest_id IS NULL`).
 */
async function countEligibleOnlineWorkers(
  pools: readonly WorkerPool[],
  targetContestId: string | null,
): Promise<number> {
  const cacheKey = `${pools.join(",")}:${targetContestId ?? "global"}`;
  return poolOnlineCountCache.getOrLoad(cacheKey, POOL_COUNT_CACHE_TTL_MS, async () => {
    const freshCutoffIso = new Date(Date.now() - WORKER_OFFLINE_AFTER_MS).toISOString();
    const scopeClause = targetContestId
      ? or(isNull(clusterNodes.scopedContestId), eq(clusterNodes.scopedContestId, targetContestId))
      : isNull(clusterNodes.scopedContestId);

    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(judgeWorkers)
      .innerJoin(clusterNodes, eq(judgeWorkers.nodeId, clusterNodes.nodeId))
      .where(
        and(
          eq(clusterNodes.role, "worker"),
          eq(clusterNodes.status, "active"),
          eq(judgeWorkers.status, "online"),
          inArray(judgeWorkers.pool, [...pools]),
          sql`${judgeWorkers.lastSeenAt} >= ${freshCutoffIso}::timestamptz`,
          scopeClause,
        ),
      );
    return row?.n ?? 0;
  });
}

// ---------------------------------------------------------------------------
// Admin Fleet Management & Token Minting
// ---------------------------------------------------------------------------

export type WorkerFleetItem = {
  id: string;
  nodeId: string;
  name: string;
  pool: WorkerPool;
  arch: string;
  isolationMode: string;
  cpuScaleMilli: number;
  slots: number;
  activeSlots: number;
  status: WorkerStatus;
  effectiveOnline: boolean;
  consecutiveFailures: number;
  warmProblemCount: number;
  contestWarmProblemCount: number;
  contestTotalProblems: number;
  warmth: WorkerWarmthTelemetry | null;
  scopedContestId: string | null;
  lastSeenAtIso: string;
};

export type WorkerFleetSummary = {
  workers: WorkerFleetItem[];
  onlineCount: number;
  referenceOnlineCount: number;
  officialOnlineCount: number;
  ideOnlineCount: number;
  totalOnlineSlots: number;
  activeSlots: number;
  queue: {
    p0: number;
    p1: number;
    p2: number;
    p3: number;
    running: number;
  };
};

export async function mintWorkerJoinToken(params: {
  contestId: string | null;
  name: string;
  pool: WorkerPool;
  createdBy: string | null;
}): Promise<{ nodeId: string; token: string; name: string; pool: WorkerPool; scopedContestId: string | null }> {
  const cleanName = params.name.trim().slice(0, 64) || "PXL Worker";
  const slugPart =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "worker";
  const suffix = randomBytes(4).toString("hex");
  const nodeId = `wrk-${slugPart}-${suffix}`;
  const token = `pxl_wrk_${randomBytes(24).toString("base64url")}`;
  const tokenHash = hashNodeToken(token);

  await db.transaction(async (tx) => {
    await tx.insert(clusterNodes).values({
      nodeId,
      name: cleanName,
      role: "worker",
      tokenHash,
      scopedContestId: params.contestId,
      status: "active",
      createdBy: params.createdBy,
    });

    await tx.insert(judgeWorkers).values({
      id: nodeId,
      nodeId,
      name: cleanName,
      pool: params.pool,
      arch: "x86_64",
      isolationMode: "linux_isolate",
      cpuScaleMilli: 1000,
      slots: 1,
      activeSlots: 0,
      status: "offline",
      consecutiveFailures: 0,
      warmProblemsJson: [],
      lastSeenAt: new Date(0),
    });
  });

  return { nodeId, token, name: cleanName, pool: params.pool, scopedContestId: params.contestId };
}

export async function listContestWorkers(contestId: string): Promise<WorkerFleetSummary> {
  const nowMs = Date.now();
  const [rows, queueRows, activeProblemRows] = await Promise.all([
    db
      .select({
        id: judgeWorkers.id,
        nodeId: judgeWorkers.nodeId,
        name: judgeWorkers.name,
        pool: judgeWorkers.pool,
        arch: judgeWorkers.arch,
        isolationMode: judgeWorkers.isolationMode,
        cpuScaleMilli: judgeWorkers.cpuScaleMilli,
        slots: judgeWorkers.slots,
        activeSlots: judgeWorkers.activeSlots,
        status: judgeWorkers.status,
        consecutiveFailures: judgeWorkers.consecutiveFailures,
        warmProblemsJson: judgeWorkers.warmProblemsJson,
        lastSeenAt: judgeWorkers.lastSeenAt,
        scopedContestId: clusterNodes.scopedContestId,
        nodeStatus: clusterNodes.status,
      })
      .from(judgeWorkers)
      .innerJoin(clusterNodes, eq(judgeWorkers.nodeId, clusterNodes.nodeId))
      .where(
        and(
          eq(clusterNodes.role, "worker"),
          or(isNull(clusterNodes.scopedContestId), eq(clusterNodes.scopedContestId, contestId)),
        ),
      )
      .orderBy(desc(judgeWorkers.lastSeenAt), asc(judgeWorkers.name))
      .limit(100),
    db
      .select({
        status: judgeJobs.status,
        priority: judgeJobs.priority,
        n: sql<number>`count(*)::int`,
      })
      .from(judgeJobs)
      .where(
        and(
          inArray(judgeJobs.status, ["queued", "running"]),
          or(eq(judgeJobs.contestId, contestId), isNull(judgeJobs.contestId)),
        ),
      )
      .groupBy(judgeJobs.status, judgeJobs.priority),
    db
      .select({
        manifestSha256: icpcProblemRevisions.manifestSha256,
      })
      .from(icpcProblems)
      .innerJoin(icpcProblemRevisions, eq(icpcProblems.activeRevisionId, icpcProblemRevisions.id))
      .where(eq(icpcProblems.contestId, contestId)),
  ]);

  const contestManifestHashes = activeProblemRows
    .map((p) => p.manifestSha256)
    .filter((h): h is string => Boolean(h));
  const contestTotalProblems = contestManifestHashes.length;

  let onlineCount = 0;
  let referenceOnlineCount = 0;
  let officialOnlineCount = 0;
  let ideOnlineCount = 0;
  let totalOnlineSlots = 0;
  let activeSlots = 0;

  const workers: WorkerFleetItem[] = rows.map((r) => {
    const lastSeenMs = r.lastSeenAt.getTime();
    const isFresh = lastSeenMs > 0 && nowMs - lastSeenMs <= WORKER_OFFLINE_AFTER_MS;
    const rawStatus: WorkerStatus =
      r.nodeStatus === "revoked"
        ? "revoked"
        : r.status === "quarantined" || r.status === "draining" || r.status === "revoked"
          ? r.status
          : isFresh
            ? "online"
            : "offline";
    const effectiveOnline = rawStatus === "online" && isFresh;
    if (effectiveOnline) {
      onlineCount += 1;
      totalOnlineSlots += r.slots;
      activeSlots += r.activeSlots;
      if (r.pool === "reference") referenceOnlineCount += 1;
      else if (r.pool === "official") officialOnlineCount += 1;
      else if (r.pool === "ide") ideOnlineCount += 1;
    }

    const warmList = Array.isArray(r.warmProblemsJson) ? r.warmProblemsJson : [];
    const warmSet = new Set(warmList);
    let contestWarmProblemCount = 0;
    for (const h of contestManifestHashes) {
      if (warmSet.has(h)) contestWarmProblemCount += 1;
    }
    const warmth = effectiveOnline ? getWorkerWarmth(r.id, nowMs) : null;

    return {
      id: r.id,
      nodeId: r.nodeId,
      name: r.name,
      pool: r.pool,
      arch: r.arch,
      isolationMode: r.isolationMode,
      cpuScaleMilli: r.cpuScaleMilli,
      slots: r.slots,
      activeSlots: r.activeSlots,
      status: rawStatus,
      effectiveOnline,
      consecutiveFailures: r.consecutiveFailures,
      warmProblemCount: warmList.length,
      contestWarmProblemCount,
      contestTotalProblems,
      warmth,
      scopedContestId: r.scopedContestId,
      lastSeenAtIso: r.lastSeenAt.toISOString(),
    };
  });

  const queue = { p0: 0, p1: 0, p2: 0, p3: 0, running: 0 };
  for (const q of queueRows) {
    if (q.status === "running") {
      queue.running += q.n;
    } else if (q.priority <= 0) {
      queue.p0 += q.n;
    } else if (q.priority === 1) {
      queue.p1 += q.n;
    } else if (q.priority === 2) {
      queue.p2 += q.n;
    } else {
      queue.p3 += q.n;
    }
  }

  return {
    workers,
    onlineCount,
    referenceOnlineCount,
    officialOnlineCount,
    ideOnlineCount,
    totalOnlineSlots,
    activeSlots,
    queue,
  };
}

export async function manageWorkerStatus(params: {
  workerId: string;
  contestId: string;
  isGlobalManager: boolean;
  action: "drain" | "online" | "quarantine" | "revoke";
}): Promise<{ ok: boolean; error?: string }> {
  const [worker] = await db
    .select({
      id: judgeWorkers.id,
      nodeId: judgeWorkers.nodeId,
      scopedContestId: clusterNodes.scopedContestId,
      nodeStatus: clusterNodes.status,
      workerStatus: judgeWorkers.status,
    })
    .from(judgeWorkers)
    .innerJoin(clusterNodes, eq(judgeWorkers.nodeId, clusterNodes.nodeId))
    .where(eq(judgeWorkers.id, params.workerId))
    .limit(1);

  if (!worker) return { ok: false, error: "Worker not found." };
  if (!params.isGlobalManager && worker.scopedContestId !== params.contestId) {
    return { ok: false, error: "Only global admins can modify global fleet workers." };
  }
  if ((worker.nodeStatus === "revoked" || worker.workerStatus === "revoked") && params.action !== "revoke") {
    return { ok: false, error: "Revoked workers cannot be resumed. Generate a fresh join token instead." };
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    if (params.action === "revoke") {
      await tx
        .update(clusterNodes)
        .set({ status: "revoked", revokedAt: now })
        .where(eq(clusterNodes.nodeId, worker.nodeId));
      await tx
        .update(judgeWorkers)
        .set({ status: "revoked", activeSlots: 0 })
        .where(eq(judgeWorkers.id, worker.id));
    } else if (params.action === "drain") {
      await tx.update(judgeWorkers).set({ status: "draining" }).where(eq(judgeWorkers.id, worker.id));
    } else if (params.action === "quarantine") {
      await tx.update(judgeWorkers).set({ status: "quarantined" }).where(eq(judgeWorkers.id, worker.id));
    } else {
      await tx
        .update(judgeWorkers)
        .set({ status: "online", consecutiveFailures: 0 })
        .where(eq(judgeWorkers.id, worker.id));
    }
  });

  heartbeatBuffer.setWorkerBlocked(
    worker.id,
    params.action === "quarantine" || params.action === "revoke",
  );
  if (params.action !== "online") {
    removeWorkerPeer(worker.nodeId);
  }

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Worker Registration & Stale Lease Reaper (Anti-Zombie Watchdog)
// ---------------------------------------------------------------------------

export async function registerWorkerNode(
  principal: Extract<CasPrincipal, { kind: "node" }>,
  input: {
    name?: string;
    pool?: WorkerPool;
    arch?: string;
    isolationMode?: string;
    cpuScaleMilli?: number;
    slots?: number;
    warmProblems?: string[];
  },
): Promise<
  | {
      ok: true;
      worker: {
        workerId: string;
        pool: WorkerPool;
        status: WorkerStatus;
        cpuScaleMilli: number;
        leaseTtlMs: number;
      };
    }
  | { ok: false; error: string }
> {
  const now = new Date();
  const workerId = principal.nodeId;
  const [existing] = await db
    .select()
    .from(judgeWorkers)
    .where(eq(judgeWorkers.id, workerId))
    .limit(1);

  const safeSlots = Math.max(1, Math.min(32, Math.round(input.slots ?? existing?.slots ?? 1)));
  // Bound reported CPU scale tightly on official/reference pools to reduce calibration spoofing risk.
  const rawScale = clampCpuScaleMilli(input.cpuScaleMilli ?? existing?.cpuScaleMilli ?? 1000);
  const safeArch = (input.arch ?? existing?.arch ?? "x86_64").slice(0, 32);
  const safeIso = normalizeIsolationMode(input.isolationMode ?? existing?.isolationMode);
  const safeWarm = (input.warmProblems ?? []).filter((h) => /^[a-f0-9]{64}$/.test(h)).slice(0, MAX_WARM_PROBLEMS);

  // Never allow an unprovisioned worker to self-assign to `reference` or `official` pools.
  const assignedPool: WorkerPool = existing ? existing.pool : "ide";
  if ((assignedPool === "reference" || assignedPool === "official") && !isTrustedIsolateMode(safeIso)) {
    return {
      ok: false,
      error: `Pool "${assignedPool}" requires ioi/isolate sandboxing; received isolationMode="${safeIso}".`,
    };
  }

  const safeCpuScale =
    assignedPool === "reference" ? 1000 : Math.max(500, Math.min(2_500, rawScale));

  // Never allow a quarantined, draining, or revoked worker to self-clear its status via register.
  const nextStatus: WorkerStatus =
    existing && (existing.status === "quarantined" || existing.status === "draining" || existing.status === "revoked")
      ? existing.status
      : "online";

  if (existing) {
    await db
      .update(judgeWorkers)
      .set({
        name: input.name?.trim().slice(0, 64) || existing.name,
        arch: safeArch,
        isolationMode: safeIso,
        cpuScaleMilli: safeCpuScale,
        slots: safeSlots,
        status: nextStatus,
        warmProblemsJson: safeWarm.length > 0 ? safeWarm : existing.warmProblemsJson,
        lastSeenAt: now,
      })
      .where(eq(judgeWorkers.id, workerId));
  } else {
    await db.insert(judgeWorkers).values({
      id: workerId,
      nodeId: workerId,
      name: input.name?.trim().slice(0, 64) || workerId,
      pool: assignedPool,
      arch: safeArch,
      isolationMode: safeIso,
      cpuScaleMilli: safeCpuScale,
      slots: safeSlots,
      activeSlots: 0,
      status: "online",
      consecutiveFailures: 0,
      warmProblemsJson: safeWarm,
      lastSeenAt: now,
    });
  }

  workerLastSeenWrite.set(workerId, now.getTime());
  heartbeatBuffer.setWorkerBlocked(
    workerId,
    nextStatus === "quarantined" || nextStatus === "revoked",
  );

  return {
    ok: true,
    worker: {
      workerId,
      pool: assignedPool,
      status: nextStatus,
      cpuScaleMilli: safeCpuScale,
      leaseTtlMs: WORKER_LEASE_TTL_MS,
    },
  };
}

/**
 * Throttled anti-zombie watchdog: reaps expired leases, hard-deadline violations, and
 * stuck-stage jobs (even if the worker is still pinging!), reconciles `active_slots`,
 * auto-quarantines flaky workers, and marks poison-pill submissions as `JUDGE_ERROR` after 3 failures.
 */
export async function maybeReapStaleLeases(opts?: { bypassThrottle?: boolean }): Promise<number> {
  const nowMs = Date.now();
  if (!opts?.bypassThrottle && nowMs - (g.__pxlLastReapAtMs ?? 0) < REAP_THROTTLE_MS) return 0;
  if (g.__pxlReapInFlight) {
    if (opts?.bypassThrottle) {
      g.__pxlReapPendingAgain = true;
    }
    return g.__pxlReapInFlight;
  }

  g.__pxlLastReapAtMs = nowMs;
  const run = reapStaleLeasesNow(nowMs).finally(() => {
    g.__pxlReapInFlight = null;
    if (g.__pxlReapPendingAgain) {
      g.__pxlReapPendingAgain = false;
      void maybeReapStaleLeases({ bypassThrottle: true }).catch(() => {});
    }
  });
  g.__pxlReapInFlight = run;
  return run;
}

async function reapStaleLeasesNow(nowMs: number): Promise<number> {
  // Flush any buffered RAM job progress/leases & worker last_seen_at to Postgres FIRST so
  // healthy workers/jobs whose heartbeats are still in RAM are never falsely reaped or marked offline.
  await flushBufferedHeartbeatsNow(true);
  const checkMs = Math.max(nowMs, Date.now());
  const now = new Date(checkMs);
  const nowIso = now.toISOString();
  const offlineCutoff = new Date(checkMs - WORKER_OFFLINE_AFTER_MS);
  const stageCandidateCutoffIso = new Date(checkMs - 8_000).toISOString();

  // Mark silent online workers as offline.
  await db
    .update(judgeWorkers)
    .set({ status: "offline", activeSlots: 0 })
    .where(and(eq(judgeWorkers.status, "online"), lte(judgeWorkers.lastSeenAt, offlineCutoff)));

  // SQL-filtered lightweight candidate query (avoids fetching full source/input payloadJson blobs).
  const runningJobs = await db
    .select({
      id: judgeJobs.id,
      kind: judgeJobs.kind,
      contestId: judgeJobs.contestId,
      submissionId: judgeJobs.submissionId,
      requiredPool: judgeJobs.requiredPool,
      attemptEpoch: judgeJobs.attemptEpoch,
      claimedByWorkerId: judgeJobs.claimedByWorkerId,
      stage: judgeJobs.stage,
      stageStartedAt: judgeJobs.stageStartedAt,
      leaseExpiresAt: judgeJobs.leaseExpiresAt,
      hardDeadlineAt: judgeJobs.hardDeadlineAt,
      failureCount: judgeJobs.failureCount,
      timeLimitMs: sql<number | null>`(${judgeJobs.payloadJson}->>'timeLimitMs')::int`,
      workerCpuScale: judgeWorkers.cpuScaleMilli,
    })
    .from(judgeJobs)
    .leftJoin(judgeWorkers, eq(judgeJobs.claimedByWorkerId, judgeWorkers.id))
    .where(
      and(
        eq(judgeJobs.status, "running"),
        or(
          lte(judgeJobs.leaseExpiresAt, now),
          lte(judgeJobs.hardDeadlineAt, now),
          sql`${judgeJobs.stageStartedAt} <= ${stageCandidateCutoffIso}::timestamptz`,
        ),
      ),
    )
    .orderBy(asc(judgeJobs.leaseExpiresAt))
    .limit(128);

  let reaped = 0;
  const wakeGroups = new Map<string, { requiredPool: JobPoolRequirement; contestId: string | null; count: number }>();
  const recordWake = (requiredPool: JobPoolRequirement, contestId: string | null, delta: number) => {
    const key = `${requiredPool}|${contestId ?? ""}`;
    const existing = wakeGroups.get(key);
    if (existing) existing.count += delta;
    else wakeGroups.set(key, { requiredPool, contestId, count: delta });
  };

  for (const job of runningJobs) {
    const timeLimitMs = typeof job.timeLimitMs === "number" && job.timeLimitMs > 0 ? job.timeLimitMs : 2_000;
    // Re-check live RAM heartbeat buffer in case a progress heartbeat arrived while the SELECT ran.
    const liveSess = heartbeatBuffer.getJob(job.id);
    const useLive =
      liveSess &&
      liveSess.attemptEpoch === job.attemptEpoch &&
      liveSess.workerId === job.claimedByWorkerId;
    const reason = detectStuckRunningJob({
      nowMs: checkMs,
      leaseExpiresAtMs: useLive
        ? Math.max(liveSess.leaseExpiresAtMs, job.leaseExpiresAt ? job.leaseExpiresAt.getTime() : 0)
        : job.leaseExpiresAt
          ? job.leaseExpiresAt.getTime()
          : null,
      hardDeadlineAtMs: job.hardDeadlineAt ? job.hardDeadlineAt.getTime() : null,
      stage: useLive ? liveSess.stage : ((job.stage as JudgeJobStage) || "running"),
      stageStartedAtMs: useLive
        ? liveSess.stageStartedAtMs
        : job.stageStartedAt
          ? job.stageStartedAt.getTime()
          : null,
      timeLimitMs,
      cpuScaleMilli: job.workerCpuScale ?? 1000,
    });
    if (!reason) continue;

    if (await revokeAndHandleStuckJob(job, reason, now)) {
      reaped += 1;
      recordWake(job.requiredPool, job.contestId, 2);
    }
  }

  // Reconcile any drifted active_slots counts against true running jobs in 1 fast SQL statement.
  await db.execute(sql`
    UPDATE judge_workers w
    SET active_slots = COALESCE((
      SELECT count(*)::int FROM judge_jobs j
      WHERE j.status = 'running' AND j.claimed_by_worker_id = w.id
    ), 0)
    WHERE w.active_slots <> COALESCE((
      SELECT count(*)::int FROM judge_jobs j
      WHERE j.status = 'running' AND j.claimed_by_worker_id = w.id
    ), 0)
  `);

  // Prevent permanently stranded reference-pool escalations if all reference workers drop offline
  // for > 60s while official workers are available: fall back to `official` so judging never stalls.
  const strandedCutoffIso = new Date(checkMs - REFERENCE_STRANDED_GRACE_MS).toISOString();
  const strandedRef = await db
    .select({
      id: judgeJobs.id,
      kind: judgeJobs.kind,
      contestId: judgeJobs.contestId,
      submissionId: judgeJobs.submissionId,
      problemId: judgeJobs.problemId,
      teamId: judgeJobs.teamId,
      priority: judgeJobs.priority,
      attemptEpoch: judgeJobs.attemptEpoch,
      payloadJson: judgeJobs.payloadJson,
    })
    .from(judgeJobs)
    .where(
      and(
        eq(judgeJobs.status, "queued"),
        eq(judgeJobs.requiredPool, "reference"),
        sql`${judgeJobs.createdAt} <= ${strandedCutoffIso}::timestamptz`,
      ),
    )
    .limit(32);

  if (strandedRef.length > 0) {
    const byContest = new Map<string | null, typeof strandedRef>();
    for (const s of strandedRef) {
      const list = byContest.get(s.contestId) ?? [];
      list.push(s);
      byContest.set(s.contestId, list);
    }
    for (const [cid, rows] of byContest.entries()) {
      const refOnline = await countEligibleOnlineWorkers(["reference"], cid);
      if (refOnline > 0) continue;
      const offOnline = await countEligibleOnlineWorkers(["official"], cid);
      if (offOnline <= 0) continue;
      const ids = rows.map((r) => r.id);
      const updatedRef = await db
        .update(judgeJobs)
        .set({
          requiredPool: "official",
          lastError: `Fallback from reference pool (0 reference workers online at ${nowIso})`,
          updatedAt: now,
        })
        .where(and(inArray(judgeJobs.id, ids), eq(judgeJobs.status, "queued")))
        .returning({ id: judgeJobs.id });
      const updatedIdSet = new Set(updatedRef.map((u) => u.id));
      reaped += updatedRef.length;
      if (updatedRef.length > 0) {
        recordWake("official", cid, Math.min(32, updatedRef.length * 2));
      }
      if (isCoordinatorEnabled() && updatedRef.length > 0) {
        for (const r of rows) {
          if (!updatedIdSet.has(r.id)) continue;
          const p = (r.payloadJson ?? {}) as Record<string, unknown>;
          void ackCoordinatorJob({ jobId: r.id, attemptEpoch: 0 })
            .then(() =>
              pushCoordinatorTicket({
                jobId: r.id,
                kind: r.kind,
                contestId: r.contestId,
                submissionId: r.submissionId,
                problemId: r.problemId,
                manifestSha256: typeof p.manifestSha256 === "string" ? p.manifestSha256 : null,
                sourceSha256: typeof p.sourceSha256 === "string" ? p.sourceSha256 : null,
                teamId: r.teamId,
                priority: r.priority,
                requiredPool: "official",
                attemptEpoch: r.attemptEpoch,
              }),
            )
            .catch(() => {});
        }
      }
    }
  }

  for (const grp of wakeGroups.values()) {
    notifyWorkersOfNewJob({
      requiredPool: grp.requiredPool,
      contestId: grp.contestId,
      count: Math.min(32, grp.count),
    });
  }
  return reaped;
}

async function revokeAndHandleStuckJob(
  job: {
    id: string;
    kind: JudgeJobKind;
    contestId: string | null;
    submissionId: string | null;
    attemptEpoch: number;
    claimedByWorkerId: string | null;
    failureCount: number;
  },
  reason: string,
  now: Date,
): Promise<boolean> {
  const nextFailures = job.failureCount + 1;
  const isPoisonPill = job.kind === "submission" && nextFailures >= JOB_POISON_PILL_FAILURES;

  const txRes = await db.transaction(async (tx) => {
    const updated = await tx
      .update(judgeJobs)
      .set(
        isPoisonPill || job.kind === "ide_run"
          ? {
              status: "failed",
              stage: "queued",
              claimedByWorkerId: null,
              leaseExpiresAt: null,
              failureCount: nextFailures,
              lastError: `Revoked (${reason})`,
              updatedAt: now,
            }
          : {
              status: "queued",
              stage: "queued",
              claimedByWorkerId: null,
              leaseExpiresAt: null,
              hardDeadlineAt: null,
              stageStartedAt: null,
              failureCount: nextFailures,
              lastError: `Re-queued after ${reason}`,
              updatedAt: now,
            },
      )
      .where(
        and(
          eq(judgeJobs.id, job.id),
          eq(judgeJobs.status, "running"),
          eq(judgeJobs.attemptEpoch, job.attemptEpoch),
        ),
      )
      .returning({
        id: judgeJobs.id,
        problemId: judgeJobs.problemId,
        teamId: judgeJobs.teamId,
        priority: judgeJobs.priority,
        requiredPool: judgeJobs.requiredPool,
        attemptEpoch: judgeJobs.attemptEpoch,
        payloadJson: judgeJobs.payloadJson,
      });

    if (updated.length === 0) return { didUpdate: false, autoQuarantined: false, row: null };

    let autoQuarantined = false;
    if (job.claimedByWorkerId) {
      const [wrk] = await tx
        .update(judgeWorkers)
        .set({
          activeSlots: sql`GREATEST(0, ${judgeWorkers.activeSlots} - 1)`,
          consecutiveFailures: sql`${judgeWorkers.consecutiveFailures} + 1`,
        })
        .where(eq(judgeWorkers.id, job.claimedByWorkerId))
        .returning({ consecutiveFailures: judgeWorkers.consecutiveFailures });

      if (wrk && wrk.consecutiveFailures >= WORKER_AUTO_QUARANTINE_FAILURES) {
        await tx
          .update(judgeWorkers)
          .set({ status: "quarantined" })
          .where(eq(judgeWorkers.id, job.claimedByWorkerId));
        autoQuarantined = true;
      }
    }

    if (isPoisonPill && job.submissionId && job.contestId) {
      await tx
        .update(icpcSubmissions)
        .set({
          autoVerdict: "JUDGE_ERROR",
          effectiveVerdict: sql`CASE WHEN ${icpcSubmissions.verdictSource} = 'manual_locked' THEN ${icpcSubmissions.effectiveVerdict} ELSE 'JUDGE_ERROR' END`,
        })
        .where(eq(icpcSubmissions.id, job.submissionId));
    } else if (isPoisonPill && !job.submissionId) {
      const p = (updated[0]?.payloadJson ?? {}) as Record<string, unknown>;
      if (typeof p.tournamentSubmissionId === "string" && p.tournamentSubmissionId) {
        await tx
          .update(tournamentMatchSubmissions)
          .set({ verdict: "JUDGE_ERROR", judgedAt: now })
          .where(eq(tournamentMatchSubmissions.id, p.tournamentSubmissionId));
      } else if (typeof p.minidivSubmissionId === "string" && p.minidivSubmissionId) {
        await tx
          .update(minidivSubmissions)
          .set({ verdict: "JUDGE_ERROR", judgedAt: now })
          .where(eq(minidivSubmissions.id, p.minidivSubmissionId));
      }
    }

    return { didUpdate: true, autoQuarantined, row: updated[0]! };
  });

  if (!txRes.didUpdate) return false;
  cancelLeaseWatch(job.id, job.attemptEpoch);
  heartbeatBuffer.untrackJob(job.id, job.attemptEpoch);
  if (isCoordinatorEnabled()) {
    if (isPoisonPill || job.kind === "ide_run") {
      void ackCoordinatorJob({ jobId: job.id, attemptEpoch: 0 }).catch(() => {});
    } else if (txRes.row) {
      const row = txRes.row;
      const p = (row.payloadJson ?? {}) as Record<string, unknown>;
      const repush = () =>
        pushCoordinatorTicket({
          jobId: row.id,
          kind: job.kind,
          contestId: job.contestId,
          submissionId: job.submissionId,
          problemId: row.problemId,
          manifestSha256: typeof p.manifestSha256 === "string" ? p.manifestSha256 : null,
          sourceSha256: typeof p.sourceSha256 === "string" ? p.sourceSha256 : null,
          teamId: row.teamId,
          priority: row.priority,
          requiredPool: row.requiredPool,
          attemptEpoch: row.attemptEpoch,
        });
      if (job.claimedByWorkerId) {
        void nackCoordinatorJob({
          jobId: job.id,
          workerId: job.claimedByWorkerId,
          attemptEpoch: job.attemptEpoch,
          reason: reason.slice(0, 120),
        })
          .then((ok) => {
            if (!ok) return repush();
          })
          .catch(() => {});
      } else {
        void repush().catch(() => {});
      }
    }
  }
  if (txRes.autoQuarantined && job.claimedByWorkerId) {
    heartbeatBuffer.setWorkerBlocked(job.claimedByWorkerId, true);
    removeWorkerPeer(job.claimedByWorkerId);
  }

  if (job.kind === "ide_run") {
    const waiter = ideWaiters.get(job.id);
    if (waiter) {
      ideWaiters.delete(job.id);
      waiter({
        compileOutput: "",
        compileError: false,
        runs: [],
        error: "Code runner timed out while executing your run. Please try again.",
      });
    }
  } else if (isPoisonPill && job.contestId && job.submissionId) {
    bumpContestScoreboardGen(job.contestId);
    invalidateIncrementalScoreboard(job.contestId);
    bumpIcpcActivityGen();
    invalidateNativeTeamSubmissionsCache(job.contestId);
    publishIcpcJudgeEvent({
      type: "verdict",
      contestId: job.contestId,
      submissionId: job.submissionId,
      verdict: "JUDGE_ERROR",
    });
  }
  return true;
}

// ---------------------------------------------------------------------------
// Job Claim (WFQ Fairness + Warm Affinity + FOR UPDATE SKIP LOCKED)
// ---------------------------------------------------------------------------

export type ClaimedWorkerJob = {
  jobId: string;
  kind: JudgeJobKind;
  attemptEpoch: number;
  contestId: string | null;
  submissionId: string | null;
  problemId: string | null;
  priority: number;
  requiredPool: JobPoolRequirement;
  leaseTtlMs: number;
  hardDeadlineAtIso: string;
  payload: Record<string, unknown>;
  /** Included for submission/shadow jobs so the worker compiles without an extra round-trip. */
  sourceCode?: string;
  manifestJson?: Record<string, unknown> | null;
  /** Number of currently queued jobs so workers can decide adaptive intra-submission fan-out. */
  queuedDepth: number;
};

const COORDINATOR_PG_PEEK_INTERVAL_MS = 10_000;
const globalForCoordPeek = globalThis as typeof globalThis & {
  __pxlCoordPgPeekByKey?: Map<string, number>;
};

function shouldPeekPostgresWhenCoordinatorEmpty(key: string, nowMs: number): boolean {
  const map = (globalForCoordPeek.__pxlCoordPgPeekByKey ??= new Map<string, number>());
  const prev = map.get(key) ?? 0;
  if (nowMs - prev < COORDINATOR_PG_PEEK_INTERVAL_MS) return false;
  if (map.size > 128) map.clear();
  map.set(key, nowMs);
  return true;
}

export async function claimNextJudgeJob(
  principal: Extract<CasPrincipal, { kind: "node" }>,
  input: {
    warmProblems?: string[];
    waitMs?: number;
    maxJobs?: number;
  },
  signal?: AbortSignal,
): Promise<{ job: ClaimedWorkerJob | null; jobs: ClaimedWorkerJob[]; workerStatus: WorkerStatus; workerPool?: WorkerPool }> {
  await maybeReapStaleLeases();

  const warmList = (input.warmProblems ?? [])
    .filter((h) => /^[a-f0-9]{64}$/.test(h))
    .slice(0, MAX_WARM_PROBLEMS);
  const warmSet = new Set(warmList);

  let lastEligiblePools: JobPoolRequirement[] | undefined;
  let resolvedWorkerPool: WorkerPool | undefined;

  const attemptClaim = async (coordWaitMs = 0): Promise<{
    job: ClaimedWorkerJob | null;
    jobs: ClaimedWorkerJob[];
    workerStatus: WorkerStatus;
    saturated?: boolean;
    hadContention?: boolean;
    coordinatorWaitedEmpty?: boolean;
  }> => {
    const nowMs = Date.now();
    const now = new Date(nowMs);
    const [worker] = await db
      .select()
      .from(judgeWorkers)
      .where(eq(judgeWorkers.id, principal.nodeId))
      .limit(1);

    if (!worker) {
      return { job: null, jobs: [], workerStatus: "offline" };
    }
    resolvedWorkerPool = worker.pool;
    if (worker.status === "quarantined" || worker.status === "draining" || worker.status === "revoked") {
      if (worker.status === "quarantined" || worker.status === "revoked") {
        heartbeatBuffer.setWorkerBlocked(worker.id, true);
      }
      return { job: null, jobs: [], workerStatus: worker.status };
    }
    // Clear any stale local block flag once Postgres confirms the worker is active/online again.
    heartbeatBuffer.setWorkerBlocked(worker.id, false);

    // Throttle idle heartbeat DB writes (10s window) and only rewrite warmProblemsJson when changed.
    const warmChanged =
      warmList.length > 0 &&
      (warmList.length !== worker.warmProblemsJson.length ||
        warmList.some((h, i) => worker.warmProblemsJson[i] !== h));
    if (worker.status !== "online" || warmChanged || shouldTouchWorkerLastSeen(worker.id, nowMs)) {
      await db
        .update(judgeWorkers)
        .set({
          status: "online",
          lastSeenAt: now,
          ...(warmChanged ? { warmProblemsJson: warmList } : {}),
        })
        .where(eq(judgeWorkers.id, worker.id));
    }

    if (worker.activeSlots >= worker.slots) {
      return { job: null, jobs: [], workerStatus: "online", saturated: true };
    }

    // Only `ide`/`emergency` workers need the official/reference online count check.
    const officialOrRefOnlineCount =
      worker.pool === "reference" || worker.pool === "official"
        ? 1
        : await countEligibleOnlineWorkers(["reference", "official"], principal.scopedContestId);
    const ideOnlineCount =
      worker.pool === "emergency" && officialOrRefOnlineCount <= 0
        ? await countEligibleOnlineWorkers(["ide"], principal.scopedContestId)
        : 0;

    const pools = eligibleJobPoolsForWorker(worker.pool, {
      officialOrRefOnlineCount,
      ideOnlineCount,
    });
    lastEligiblePools = pools;
    if (pools.length === 0) {
      return { job: null, jobs: [], workerStatus: "online", saturated: false };
    }
    const contestScopeFilter = principal.scopedContestId
      ? eq(judgeJobs.contestId, principal.scopedContestId)
      : undefined;

    type CandidateRow = {
      id: string;
      kind: typeof judgeJobs.$inferSelect.kind;
      status: typeof judgeJobs.$inferSelect.status;
      contestId: string | null;
      submissionId: string | null;
      problemId: string | null;
      teamId: string | null;
      priority: number;
      requiredPool: typeof judgeJobs.$inferSelect.requiredPool;
      attemptEpoch: number;
      failureCount: number;
      payloadJson: unknown;
      createdAt: Date;
    };

    const candidateCols = {
      id: judgeJobs.id,
      kind: judgeJobs.kind,
      status: judgeJobs.status,
      contestId: judgeJobs.contestId,
      submissionId: judgeJobs.submissionId,
      problemId: judgeJobs.problemId,
      teamId: judgeJobs.teamId,
      priority: judgeJobs.priority,
      requiredPool: judgeJobs.requiredPool,
      attemptEpoch: judgeJobs.attemptEpoch,
      failureCount: judgeJobs.failureCount,
      payloadJson: judgeJobs.payloadJson,
      createdAt: judgeJobs.createdAt,
    };

    let freeOnlineWorkers: Awaited<ReturnType<typeof listAllFreeOnlineWorkers>> = [];
    let initialCandidates: CandidateRow[] = [];
    let fromCoordinator = false;
    let coordReturnedEmpty = false;
    let coordQueuedDepth: number | null = null;
    const coordEpochById = new Map<string, number>();

    const releaseUnclaimedCoordTickets = (jobIds: string[]) => {
      for (const jid of jobIds) {
        const ep = coordEpochById.get(jid);
        if (ep && ep > 0) {
          void nackCoordinatorJob({
            jobId: jid,
            workerId: worker.id,
            attemptEpoch: ep,
            release: true,
          }).catch(() => {});
        }
      }
    };

    // Opt-in external Go coordinator fast-path (#593): zero overhead when unset, automatic Postgres fallback on outage.
    if (isCoordinatorEnabled() && !isCoordinatorCircuitOpen(nowMs)) {
      const coordMaxJobs = Math.max(1, Math.min(4, input.maxJobs ?? 1, worker.slots - worker.activeSlots));
      const coordTickets = await claimCoordinatorTickets(
        {
          workerId: worker.id,
          pool: worker.pool,
          eligiblePools: pools,
          scopedContestId: principal.scopedContestId,
          warmProblems: warmList,
          maxJobs: coordMaxJobs,
          waitMs: coordWaitMs,
        },
        { signal },
      );

      if (coordTickets !== null) {
        if (coordTickets.length === 0) {
          coordReturnedEmpty = true;
          // Throttled 10s safety-net peek per (pools, contest) against Postgres prevents permanent stranding
          // if --arena is unset or a push dropped, while keeping normal idle DB load near-zero.
          const peekKey = `${pools.join(",")}:${principal.scopedContestId ?? "*"}`;
          if (!shouldPeekPostgresWhenCoordinatorEmpty(peekKey, Date.now())) {
            return { job: null, jobs: [], workerStatus: "online", coordinatorWaitedEmpty: coordWaitMs > 0 };
          }
        } else {
          const coordIds = coordTickets.map((t) => t.jobId);
          // Lookup by PK without status/pool filter so we distinguish terminal/running jobs (ack) from live queued pool/contest drift (release nack).
          const fetched = await db
            .select(candidateCols)
            .from(judgeJobs)
            .where(inArray(judgeJobs.id, coordIds));
          const byId = new Map(fetched.map((r) => [r.id, r]));
          const poolSet = new Set(pools);
          const ordered: CandidateRow[] = [];
          for (const t of coordTickets) {
            const row = byId.get(t.jobId);
            if (
              !row ||
              row.status === "completed" ||
              row.status === "failed" ||
              row.status === "canceled" ||
              row.status === "running"
            ) {
              // Confirmed terminal/missing OR already running elsewhere (PG fallback/peek) — drop duplicate queue entry
              // so idle workers never hot-spin re-claiming a running job. Revoke/requeue re-pushes if it ever crashes.
              void ackCoordinatorJob({ jobId: t.jobId, attemptEpoch: 0 }).catch(() => {});
            } else if (
              row.status === "queued" &&
              poolSet.has(row.requiredPool) &&
              (!principal.scopedContestId || row.contestId === principal.scopedContestId)
            ) {
              ordered.push(row);
              coordEpochById.set(t.jobId, t.attemptEpoch);
            } else {
              // Still queued in Postgres for a different pool/contest — release lease cleanly and sync authoritative requiredPool.
              void nackCoordinatorJob({
                jobId: t.jobId,
                workerId: worker.id,
                attemptEpoch: t.attemptEpoch,
                requeuePool: row.requiredPool,
                release: true,
              }).catch(() => {});
            }
          }
          if (ordered.length > 0) {
            initialCandidates = ordered;
            fromCoordinator = true;
            coordQueuedDepth = coordTickets[coordTickets.length - 1]?.queuedDepthAfter ?? 0;
          }
        }
      }
    }

    if (!fromCoordinator) {
      // Pre-fetch candidate snapshot + free-worker HRW ring WITHOUT holding any row locks (#588).
      const [freeWorkers, pgCandidates] = await Promise.all([
        listAllFreeOnlineWorkers().catch(() => []),
        db
          .select(candidateCols)
          .from(judgeJobs)
          .where(
            and(
              eq(judgeJobs.status, "queued"),
              inArray(judgeJobs.requiredPool, pools),
              contestScopeFilter,
            ),
          )
          .orderBy(asc(judgeJobs.priority), asc(judgeJobs.createdAt))
          .limit(MAX_CLAIM_CANDIDATES),
      ]);
      freeOnlineWorkers = freeWorkers;
      initialCandidates = pgCandidates;
    }

    if (initialCandidates.length === 0) {
      return {
        job: null,
        jobs: [],
        workerStatus: "online",
        coordinatorWaitedEmpty: coordReturnedEmpty && coordWaitMs > 0,
      };
    }

    // Only compute per-team in-flight counts when choosing among >1 candidates on Postgres path.
    const teamInFlight = new Map<string, number>();
    if (!fromCoordinator && initialCandidates.length > 1) {
      const teamIds = [...new Set(initialCandidates.map((c) => c.teamId).filter((t): t is string => Boolean(t)))];
      if (teamIds.length > 0) {
        const runningByTeam = await db
          .select({
            teamId: judgeJobs.teamId,
            n: sql<number>`count(*)::int`,
          })
          .from(judgeJobs)
          .where(and(eq(judgeJobs.status, "running"), inArray(judgeJobs.teamId, teamIds)))
          .groupBy(judgeJobs.teamId);
        for (const r of runningByTeam) {
          if (r.teamId) teamInFlight.set(r.teamId, r.n);
        }
      }
    }

    // Count free slots strictly among workers eligible to serve the top queued candidate's pool/contest (Postgres path).
    const topCandidate = initialCandidates[0]!;
    const eligibleFleetFreeSlots = fromCoordinator
      ? 0
      : countEligibleFleetFreeSlots(
          freeOnlineWorkers,
          topCandidate.requiredPool,
          topCandidate.contestId,
        );

    let txOutcome: {
      claimedRows: Array<{
        chosen: CandidateRow;
        nextEpoch: number;
        hardDeadlineAt: Date;
      }>;
      saturated: boolean;
      misses: number;
    };
    try {
      txOutcome = await db.transaction(async (tx) => {
        // Lock ONLY the worker row to guarantee `active_slots < slots` under concurrent claims.
        const [lockedWorker] = await tx
          .select({
            id: judgeWorkers.id,
            slots: judgeWorkers.slots,
            activeSlots: judgeWorkers.activeSlots,
            status: judgeWorkers.status,
          })
          .from(judgeWorkers)
          .where(eq(judgeWorkers.id, worker.id))
          .for("update");

        if (
          !lockedWorker ||
          lockedWorker.status !== "online" ||
          lockedWorker.activeSlots >= lockedWorker.slots
        ) {
          return { claimedRows: [], saturated: lockedWorker ? lockedWorker.activeSlots >= lockedWorker.slots : false, misses: 0 };
        }

        const freeWorkerSlots = lockedWorker.slots - lockedWorker.activeSlots;
        const targetBatch = fromCoordinator
          ? Math.min(freeWorkerSlots, initialCandidates.length)
          : computeEffectiveClaimBatchSize({
              requestedMaxJobs: input.maxJobs,
              freeWorkerSlots,
              candidateCount: initialCandidates.length,
              totalOnlineFreeSlots: eligibleFleetFreeSlots,
              candidateLimit: MAX_CLAIM_CANDIDATES,
            });
        if (targetBatch <= 0) return { claimedRows: [], saturated: false, misses: 0 };

        const remaining = [...initialCandidates];
        const claimedRows: Array<{
          chosen: CandidateRow;
          nextEpoch: number;
          hardDeadlineAt: Date;
        }> = [];
        let misses = 0;
        const MAX_CAS_MISSES = 8;
        // Full FNV-1a hash over worker.id so workers sharing a suffix (e.g. lab-01-worker, lab-02-worker) spread evenly.
        let workerSpread = 2166136261;
        for (let i = 0; i < worker.id.length; i++) {
          workerSpread = Math.imul(workerSpread ^ worker.id.charCodeAt(i), 16777619) >>> 0;
        }

        // Bounded CAS loop inside tx releases the DB connection quickly under heavy contention.
        while (claimedRows.length < targetBatch && remaining.length > 0 && misses < MAX_CAS_MISSES) {
          let chosen: CandidateRow;
          if (fromCoordinator) {
            chosen = remaining.shift()!;
          } else if (misses >= 2 && remaining.length > 1) {
            const topPriority = remaining[0]!.priority;
            let tierEnd = 1;
            while (tierEnd < remaining.length && remaining[tierEnd]!.priority === topPriority) {
              tierEnd++;
            }
            const offset = ((workerSpread + misses) >>> 0) % tierEnd;
            chosen = remaining.splice(offset, 1)[0]!;
          } else {
            const best = pickBestCandidateJob(
              remaining.map((c) => {
                const p = c.payloadJson as Record<string, unknown>;
                return {
                  id: c.id,
                  priority: c.priority,
                  teamId: c.teamId,
                  manifestSha256: typeof p?.manifestSha256 === "string" ? p.manifestSha256 : null,
                  createdAtMs: c.createdAt.getTime(),
                  requiredPool: c.requiredPool,
                  contestId: c.contestId,
                };
              }),
              {
                teamInFlightCounts: teamInFlight,
                warmManifests: warmSet,
                claimingWorkerId: worker.id,
                freeOnlineWorkers: remaining.length > 1 ? freeOnlineWorkers : undefined,
              },
            );
            if (!best) break;
            const idx = remaining.findIndex((c) => c.id === best.id);
            if (idx === -1) break;
            chosen = remaining.splice(idx, 1)[0]!;
          }

          const payload = (chosen.payloadJson ?? {}) as Record<string, unknown>;
          const timeLimitMs = typeof payload.timeLimitMs === "number" ? payload.timeLimitMs : 2_000;
          const testcaseCount = typeof payload.testcaseCount === "number" ? payload.testcaseCount : 40;
          const hardCapMs = computeJobHardCapMs(testcaseCount, timeLimitMs);
          const leaseExpiresAt = new Date(nowMs + WORKER_LEASE_TTL_MS);
          const hardDeadlineAt = new Date(nowMs + hardCapMs);
          const coordEpoch = coordEpochById.get(chosen.id) ?? 0;

          // Optimistic 1-row fenced claim (#588): verifies status, attemptEpoch, requiredPool, and contest scope!
          const [updated] = await tx
            .update(judgeJobs)
            .set({
              status: "running",
              attemptEpoch:
                coordEpoch > 0
                  ? sql`GREATEST(${judgeJobs.attemptEpoch} + 1, ${coordEpoch})`
                  : sql`${judgeJobs.attemptEpoch} + 1`,
              claimedByWorkerId: worker.id,
              stage: "downloading",
              stageStartedAt: now,
              progressIndex: 0,
              leaseExpiresAt,
              hardDeadlineAt,
              updatedAt: now,
            })
            .where(
              and(
                eq(judgeJobs.id, chosen.id),
                eq(judgeJobs.status, "queued"),
                eq(judgeJobs.attemptEpoch, chosen.attemptEpoch),
                inArray(judgeJobs.requiredPool, pools),
                contestScopeFilter,
              ),
            )
            .returning({ attemptEpoch: judgeJobs.attemptEpoch });

          if (!updated) {
            misses++;
            continue;
          }

          if (chosen.teamId) {
            teamInFlight.set(chosen.teamId, (teamInFlight.get(chosen.teamId) ?? 0) + 1);
          }
          claimedRows.push({
            chosen,
            nextEpoch: updated.attemptEpoch,
            hardDeadlineAt,
          });
        }

        if (claimedRows.length > 0) {
          await tx
            .update(judgeWorkers)
            .set({ activeSlots: lockedWorker.activeSlots + claimedRows.length, lastSeenAt: now })
            .where(eq(judgeWorkers.id, worker.id));
        }

        return { claimedRows, saturated: false, misses };
      });
    } catch (err) {
      if (fromCoordinator) {
        releaseUnclaimedCoordTickets(initialCandidates.map((c) => c.id));
      }
      throw err;
    }

    const claimedBatch = txOutcome.claimedRows;
    if (fromCoordinator) {
      const committedIds = new Set(claimedBatch.map((r) => r.chosen.id));
      const uncommitted = initialCandidates.filter((c) => !committedIds.has(c.id)).map((c) => c.id);
      if (uncommitted.length > 0) {
        if (txOutcome.saturated || txOutcome.misses === 0) {
          // Worker saturated or targetBatch truncated — tickets are still genuinely queued, release cleanly.
          releaseUnclaimedCoordTickets(uncommitted);
        } else {
          // CAS missed because another worker claimed/canceled the row in Postgres — drop duplicate entry to avoid spin.
          for (const jid of uncommitted) {
            void ackCoordinatorJob({ jobId: jid, attemptEpoch: 0 }).catch(() => {});
          }
        }
      }
    }

    if (claimedBatch.length === 0) {
      return {
        job: null,
        jobs: [],
        workerStatus: "online",
        saturated: txOutcome.saturated,
        hadContention: txOutcome.misses > 0,
      };
    }

    const queuedDepth = coordQueuedDepth ?? Math.max(0, initialCandidates.length - claimedBatch.length);

    // Batched, deduplicated post-claim hydration (at most 1 submissions query + 1 batched manifest query).
    const contestIdsForCanonical = [
      ...new Set(
        claimedBatch
          .map((item) => item.chosen)
          .filter((c) => c.kind === "submission" && c.contestId && c.problemId)
          .map((c) => c.contestId!),
      ),
    ];
    const subIds = [
      ...new Set(claimedBatch.map((item) => item.chosen.submissionId).filter((id): id is string => Boolean(id))),
    ];
    const tSubIds = [
      ...new Set(
        claimedBatch
          .map(({ chosen }) => {
            if (chosen.submissionId) return null;
            const p = (chosen.payloadJson ?? {}) as Record<string, unknown>;
            return typeof p.tournamentSubmissionId === "string" && p.tournamentSubmissionId
              ? p.tournamentSubmissionId
              : null;
          })
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const mSubIds = [
      ...new Set(
        claimedBatch
          .map(({ chosen }) => {
            if (chosen.submissionId) return null;
            const p = (chosen.payloadJson ?? {}) as Record<string, unknown>;
            return typeof p.minidivSubmissionId === "string" && p.minidivSubmissionId
              ? p.minidivSubmissionId
              : null;
          })
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const shaLookups = new Set<string>();
    const vaultShaLookups = new Set<string>();
    const latestProblemLookups = new Set<string>();
    for (const { chosen } of claimedBatch) {
      const p = (chosen.payloadJson ?? {}) as Record<string, unknown>;
      const sha = typeof p.manifestSha256 === "string" ? p.manifestSha256 : null;
      if (!chosen.problemId) {
        if (sha && (typeof p.tournamentSubmissionId === "string" || typeof p.minidivSubmissionId === "string")) {
          vaultShaLookups.add(sha);
        }
        continue;
      }
      if (sha) shaLookups.add(sha);
      else latestProblemLookups.add(chosen.problemId);
    }
    const shaList = [...shaLookups];
    const vaultShaList = [...vaultShaLookups];
    const latestProbList = [...latestProblemLookups];

    const [canonicalEntries, subRows, tSubRows, mSubRows, shaRevRows, vaultRevRows, latestRevEntries] = await Promise.all([
      Promise.all(
        contestIdsForCanonical.map(async (cid) => [cid, await getCanonicalOrderProblemIds(cid).catch(() => new Set<string>())] as const),
      ),
      subIds.length > 0
        ? db
            .select({
              id: icpcSubmissions.id,
              sourceCode: icpcSubmissions.sourceCode,
              userId: icpcSubmissions.userId,
            })
            .from(icpcSubmissions)
            .where(inArray(icpcSubmissions.id, subIds))
        : Promise.resolve([]),
      tSubIds.length > 0
        ? db
            .select({
              id: tournamentMatchSubmissions.id,
              sourceCode: tournamentMatchSubmissions.sourceCode,
              userId: tournamentMatchSubmissions.userId,
            })
            .from(tournamentMatchSubmissions)
            .where(inArray(tournamentMatchSubmissions.id, tSubIds))
        : Promise.resolve([]),
      mSubIds.length > 0
        ? db
            .select({
              id: minidivSubmissions.id,
              sourceCode: minidivSubmissions.sourceCode,
              userId: minidivSubmissions.userId,
            })
            .from(minidivSubmissions)
            .where(inArray(minidivSubmissions.id, mSubIds))
        : Promise.resolve([]),
      shaList.length > 0
        ? db
            .select({
              problemId: icpcProblemRevisions.problemId,
              manifestJson: icpcProblemRevisions.manifestJson,
              manifestSha256: icpcProblemRevisions.manifestSha256,
            })
            .from(icpcProblemRevisions)
            .where(inArray(icpcProblemRevisions.manifestSha256, shaList))
        : Promise.resolve([]),
      vaultShaList.length > 0
        ? db
            .select({
              manifestJson: problemVault.manifestJson,
              manifestSha256: problemVault.manifestSha256,
            })
            .from(problemVault)
            .where(inArray(problemVault.manifestSha256, vaultShaList))
        : Promise.resolve([]),
      Promise.all(
        latestProbList.map(async (pid) => {
          const row = await db
            .select({
              manifestJson: icpcProblemRevisions.manifestJson,
              manifestSha256: icpcProblemRevisions.manifestSha256,
            })
            .from(icpcProblemRevisions)
            .where(and(eq(icpcProblemRevisions.problemId, pid), eq(icpcProblemRevisions.status, "published")))
            .orderBy(desc(icpcProblemRevisions.revision))
            .limit(1)
            .then((r) => r[0] ?? null);
          return [`${pid}|latest`, row] as const;
        }),
      ),
    ]);

    const canonicalByContest = new Map(canonicalEntries);
    const subById = new Map(subRows.map((r) => [r.id, r]));
    const tSubById = new Map(tSubRows.map((r) => [r.id, r]));
    const mSubById = new Map(mSubRows.map((r) => [r.id, r]));
    const revByKey = new Map<string, { manifestJson: unknown; manifestSha256: string } | null>(latestRevEntries);
    for (const r of shaRevRows) {
      revByKey.set(`${r.problemId}|${r.manifestSha256}`, r);
    }
    const vaultBySha = new Map<string, { manifestJson: unknown; manifestSha256: string }>();
    for (const r of vaultRevRows) {
      if (r.manifestSha256) vaultBySha.set(r.manifestSha256, { manifestJson: r.manifestJson, manifestSha256: r.manifestSha256 });
    }

    const hydratedJobs: ClaimedWorkerJob[] = claimedBatch.map(({ chosen, nextEpoch, hardDeadlineAt }) => {
      const payload: Record<string, unknown> = { ...((chosen.payloadJson ?? {}) as Record<string, unknown>) };
      const canonicalIds = chosen.contestId ? canonicalByContest.get(chosen.contestId) : undefined;
      if (chosen.problemId && canonicalIds?.has(chosen.problemId)) {
        payload.canonicalCaseOrder = true;
      }

      const subRow = chosen.submissionId ? subById.get(chosen.submissionId) ?? null : null;
      const tSubId = typeof payload.tournamentSubmissionId === "string" ? payload.tournamentSubmissionId : null;
      const tSubRow = !subRow && tSubId ? tSubById.get(tSubId) ?? null : null;
      const mSubId = typeof payload.minidivSubmissionId === "string" ? payload.minidivSubmissionId : null;
      const mSubRow = !subRow && !tSubRow && mSubId ? mSubById.get(mSubId) ?? null : null;
      const revSha = typeof payload.manifestSha256 === "string" ? payload.manifestSha256 : null;
      const revRow = chosen.problemId
        ? revByKey.get(`${chosen.problemId}|${revSha ?? "latest"}`) ?? null
        : revSha
          ? vaultBySha.get(revSha) ?? null
          : null;

      const sourceCode: string | undefined = subRow?.sourceCode ?? tSubRow?.sourceCode ?? mSubRow?.sourceCode;
      const manifestJson: Record<string, unknown> | null = (revRow?.manifestJson as Record<string, unknown>) ?? null;
      if (revRow?.manifestSha256 && typeof payload.manifestSha256 !== "string") {
        payload.manifestSha256 = revRow.manifestSha256;
      }

      const timeLimitMs = typeof payload.timeLimitMs === "number" && payload.timeLimitMs > 0 ? payload.timeLimitMs : 2_000;
      const initialSession = {
        jobId: chosen.id,
        kind: chosen.kind,
        contestId: chosen.contestId,
        submissionId: chosen.submissionId,
        teamId: chosen.teamId,
        problemId: chosen.problemId,
        submissionUserId: subRow?.userId ?? tSubRow?.userId ?? mSubRow?.userId ?? null,
        attemptEpoch: nextEpoch,
        workerId: worker.id,
        scopedContestId: principal.scopedContestId,
        stage: "downloading" as JudgeJobStage,
        stageStartedAtMs: nowMs,
        progressIndex: 0,
        totalCases: null,
        timeLimitMs,
        workerCpuScale: worker.cpuScaleMilli,
        hardDeadlineAtMs: hardDeadlineAt.getTime(),
        leaseExpiresAtMs: nowMs + WORKER_LEASE_TTL_MS,
        failureCount: chosen.failureCount,
        dirty: false,
        lastFlushedAtMs: nowMs,
      };
      heartbeatBuffer.trackJob(initialSession);
      heartbeatBuffer.touchWorker(worker.id, nowMs, true);
      scheduleLeaseWatch(chosen.id, nextEpoch, computeEffectiveJobDeadlineMs(initialSession));
      ensureHeartbeatFlusherRunning();

      return {
        jobId: chosen.id,
        kind: chosen.kind,
        attemptEpoch: nextEpoch,
        contestId: chosen.contestId,
        submissionId: chosen.submissionId,
        problemId: chosen.problemId,
        priority: chosen.priority,
        requiredPool: chosen.requiredPool,
        leaseTtlMs: WORKER_LEASE_TTL_MS,
        hardDeadlineAtIso: hardDeadlineAt.toISOString(),
        payload,
        sourceCode,
        manifestJson,
        queuedDepth,
      };
    });

    return {
      workerStatus: "online",
      job: hydratedJobs[0] ?? null,
      jobs: hydratedJobs,
    };
  };

  // Pass waitMs directly on the initial coordinator claim so idle polls do 1 worker lookup + 1 HTTP wait (no double poll).
  const initialCoordWaitMs =
    input.waitMs && input.waitMs > 0 && isCoordinatorEnabled() && !isCoordinatorCircuitOpen()
      ? Math.min(input.waitMs, 4_000)
      : 0;

  let first = await attemptClaim(initialCoordWaitMs);
  // If every candidate in our snapshot was stolen concurrently, re-read fresh candidates once before sleeping.
  if (first.jobs.length === 0 && first.hadContention && first.workerStatus === "online" && !first.saturated) {
    first = await attemptClaim(0);
  }
  if (first.saturated && input.waitMs && input.waitMs > 0 && !signal?.aborted) {
    // Pace saturated workers without registering them in workerWakeups so dropped responses can't tight-spin.
    const paceMs = Math.min(input.waitMs, 1_500);
    await new Promise<void>((resolve) => {
      const onAbort = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, paceMs);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    return { job: null, jobs: [], workerStatus: "online", workerPool: resolvedWorkerPool };
  }
  if (
    first.jobs.length > 0 ||
    first.workerStatus !== "online" ||
    first.saturated ||
    first.coordinatorWaitedEmpty ||
    !lastEligiblePools ||
    !input.waitMs ||
    input.waitMs <= 0
  ) {
    return { job: first.job, jobs: first.jobs, workerStatus: first.workerStatus, workerPool: resolvedWorkerPool };
  }

  const woken = await waitForJobNotification(input.waitMs, signal, {
    eligiblePools: lastEligiblePools,
    scopedContestId: principal.scopedContestId,
  });
  if (!woken || signal?.aborted) {
    return { job: null, jobs: [], workerStatus: "online", workerPool: resolvedWorkerPool };
  }
  const afterWake = await attemptClaim(0);
  return {
    job: afterWake.job,
    jobs: afterWake.jobs,
    workerStatus: afterWake.workerStatus,
    workerPool: resolvedWorkerPool,
  };
}

// ---------------------------------------------------------------------------
// Progress-Coupled Coalesced Heartbeat (RAM-first + Batched Postgres Flush)
// ---------------------------------------------------------------------------

export async function heartbeatJudgeJob(
  principal: Extract<CasPrincipal, { kind: "node" }>,
  input: {
    jobId: string;
    attemptEpoch: number;
    stage: JudgeJobStage;
    progressIndex: number;
    totalCases?: number;
  },
): Promise<{ ok: true; leaseExpiresAtIso: string } | { ok: false; stale: true; reason: string }> {
  const nowMs = Date.now();
  const now = new Date(nowMs);

  let bufRes = heartbeatBuffer.applyHeartbeat({
    jobId: input.jobId,
    workerId: principal.nodeId,
    scopedContestId: principal.scopedContestId,
    attemptEpoch: input.attemptEpoch,
    stage: input.stage,
    progressIndex: input.progressIndex,
    totalCases: input.totalCases,
    nowMs,
  });

  // Cold-start / multi-node failover cache miss: hydrate once from Postgres into RAM buffer.
  if (bufRes.kind === "miss") {
    const [row] = await db
      .select({
        id: judgeJobs.id,
        kind: judgeJobs.kind,
        contestId: judgeJobs.contestId,
        submissionId: judgeJobs.submissionId,
        teamId: judgeJobs.teamId,
        problemId: judgeJobs.problemId,
        status: judgeJobs.status,
        attemptEpoch: judgeJobs.attemptEpoch,
        claimedByWorkerId: judgeJobs.claimedByWorkerId,
        stage: judgeJobs.stage,
        stageStartedAt: judgeJobs.stageStartedAt,
        progressIndex: judgeJobs.progressIndex,
        totalCases: judgeJobs.totalCases,
        leaseExpiresAt: judgeJobs.leaseExpiresAt,
        hardDeadlineAt: judgeJobs.hardDeadlineAt,
        failureCount: judgeJobs.failureCount,
        timeLimitMs: sql<number | null>`(${judgeJobs.payloadJson}->>'timeLimitMs')::int`,
        workerCpuScale: judgeWorkers.cpuScaleMilli,
        workerStatus: judgeWorkers.status,
        submissionUserId: icpcSubmissions.userId,
      })
      .from(judgeJobs)
      .leftJoin(judgeWorkers, eq(judgeJobs.claimedByWorkerId, judgeWorkers.id))
      .leftJoin(icpcSubmissions, eq(judgeJobs.submissionId, icpcSubmissions.id))
      .where(eq(judgeJobs.id, input.jobId))
      .limit(1);

    if (
      !row ||
      row.status !== "running" ||
      row.claimedByWorkerId !== principal.nodeId ||
      row.attemptEpoch !== input.attemptEpoch
    ) {
      return { ok: false, stale: true, reason: "Job lease expired or was reassigned to another worker." };
    }
    if (principal.scopedContestId && row.contestId !== principal.scopedContestId) {
      return { ok: false, stale: true, reason: "Worker is not authorized for this contest." };
    }
    if (row.workerStatus === "quarantined" || row.workerStatus === "revoked") {
      heartbeatBuffer.setWorkerBlocked(principal.nodeId, true);
      return { ok: false, stale: true, reason: "Worker has been quarantined or revoked." };
    }

    const timeLimitMs = typeof row.timeLimitMs === "number" && row.timeLimitMs > 0 ? row.timeLimitMs : 2_000;
    heartbeatBuffer.trackJob({
      jobId: row.id,
      kind: row.kind,
      contestId: row.contestId,
      submissionId: row.submissionId,
      teamId: row.teamId,
      problemId: row.problemId,
      submissionUserId: row.submissionUserId ?? null,
      attemptEpoch: row.attemptEpoch,
      workerId: principal.nodeId,
      scopedContestId: principal.scopedContestId,
      stage: (row.stage as JudgeJobStage) || "running",
      stageStartedAtMs: row.stageStartedAt ? row.stageStartedAt.getTime() : nowMs,
      progressIndex: row.progressIndex,
      totalCases: row.totalCases ?? null,
      timeLimitMs,
      workerCpuScale: row.workerCpuScale ?? 1000,
      hardDeadlineAtMs: row.hardDeadlineAt ? row.hardDeadlineAt.getTime() : nowMs + 180_000,
      leaseExpiresAtMs: row.leaseExpiresAt ? row.leaseExpiresAt.getTime() : nowMs + WORKER_LEASE_TTL_MS,
      failureCount: row.failureCount,
      dirty: false,
      lastFlushedAtMs: 0,
    });

    bufRes = heartbeatBuffer.applyHeartbeat({
      jobId: input.jobId,
      workerId: principal.nodeId,
      scopedContestId: principal.scopedContestId,
      attemptEpoch: input.attemptEpoch,
      stage: input.stage,
      progressIndex: input.progressIndex,
      totalCases: input.totalCases,
      nowMs,
    });
  }

  if (bufRes.kind === "stale" || bufRes.kind === "miss") {
    return {
      ok: false,
      stale: true,
      reason: bufRes.kind === "stale" ? bufRes.reason : "Job lease expired or was reassigned to another worker.",
    };
  }

  if (bufRes.kind === "stuck") {
    const s = bufRes.session;
    cancelLeaseWatch(s.jobId);
    await revokeAndHandleStuckJob(
      {
        id: s.jobId,
        kind: s.kind,
        contestId: s.contestId,
        submissionId: s.submissionId,
        attemptEpoch: s.attemptEpoch,
        claimedByWorkerId: s.workerId,
        failureCount: s.failureCount,
      },
      bufRes.reason,
      now,
    );
    return { ok: false, stale: true, reason: `Job exceeded ${bufRes.reason} ceiling and was revoked.` };
  }

  const { session, effectiveDeadlineMs } = bufRes;
  scheduleLeaseWatch(session.jobId, session.attemptEpoch, effectiveDeadlineMs);
  ensureHeartbeatFlusherRunning();

  if (session.kind === "submission" && session.contestId && session.submissionId) {
    publishIcpcContestantEvent({
      type: "submission_progress",
      contestId: session.contestId,
      teamId: session.teamId,
      userId: session.submissionUserId,
      submissionId: session.submissionId,
      problemId: session.problemId ?? undefined,
      stage: session.stage,
      progressIndex: session.progressIndex,
      totalCases: session.totalCases ?? input.totalCases,
    });
  }

  if (isCoordinatorEnabled()) {
    void heartbeatCoordinatorJob({
      jobId: session.jobId,
      workerId: principal.nodeId,
      attemptEpoch: input.attemptEpoch,
      stage: session.stage,
      progressIndex: session.progressIndex,
      totalCases: session.totalCases ?? input.totalCases,
      contestId: session.contestId,
    }).catch(() => {});
  }

  return { ok: true, leaseExpiresAtIso: new Date(session.leaseExpiresAtMs).toISOString() };
}

// ---------------------------------------------------------------------------
// Fenced Verdict Completion (1 Atomic DB Write + Gray-Zone Re-Verify + SSE)
// ---------------------------------------------------------------------------

export type WorkerRunCaseInput = {
  ordinal: number;
  name: string;
  verdict: string;
  cpuMs: number;
  wallMs?: number;
  memoryKb?: number;
  checkerMessage?: string;
};

export type CompleteJudgeJobInput = {
  jobId: string;
  attemptEpoch: number;
  verdict: string;
  rawCpuMs?: number;
  maxMemoryKb?: number;
  toolchainHash?: string;
  compileOutput?: string;
  runs?: WorkerRunCaseInput[];
  internalError?: string;
  ideResult?: IdeJobCompletionPayload;
  previewResult?: {
    newVerdict: string;
    runTimeMs?: number;
    memoryKb?: number;
    checkerMessage?: string;
  };
};

export async function completeJudgeJob(
  principal: Extract<CasPrincipal, { kind: "node" }>,
  input: CompleteJudgeJobInput,
): Promise<
  | { ok: true; status: "committed" | "requeued_reference" | "requeued_error" | "poison_pill" }
  | { ok: false; stale: true; error: string }
> {
  const now = new Date();
  const [job] = await db
    .select()
    .from(judgeJobs)
    .where(eq(judgeJobs.id, input.jobId))
    .limit(1);

  if (
    !job ||
    job.status !== "running" ||
    job.claimedByWorkerId !== principal.nodeId ||
    job.attemptEpoch !== input.attemptEpoch
  ) {
    return { ok: false, stale: true, error: "Stale attempt_epoch or job already completed/reassigned." };
  }

  if (principal.scopedContestId && job.contestId !== principal.scopedContestId) {
    return { ok: false, stale: true, error: "Worker is not authorized for this contest." };
  }

  const [worker] = await db
    .select({
      id: judgeWorkers.id,
      pool: judgeWorkers.pool,
      cpuScaleMilli: judgeWorkers.cpuScaleMilli,
    })
    .from(judgeWorkers)
    .where(eq(judgeWorkers.id, principal.nodeId))
    .limit(1);

  if (!worker) {
    return { ok: false, stale: true, error: "Worker record not found." };
  }

  // Handle worker-reported internal errors with strict epoch fencing + poison-pill guard.
  // revokeAndHandleStuckJob already syncs the coordinator (poison-pill ack or nack + fallback re-push).
  if (input.internalError) {
    const revoked = await revokeAndHandleStuckJob(
      job,
      `worker_error: ${input.internalError.slice(0, 120)}`,
      now,
    );
    if (!revoked) {
      return { ok: false, stale: true, error: "Stale attempt_epoch on internalError report." };
    }
    const isPoison = job.kind === "submission" && job.failureCount + 1 >= JOB_POISON_PILL_FAILURES;
    return { ok: true, status: isPoison ? "poison_pill" : "requeued_error" };
  }

  // -------------------------------------------------------------------------
  // Case 1: IDE sample run completion (`ide_run`)
  // -------------------------------------------------------------------------
  if (job.kind === "ide_run") {
    const idePayload: IdeJobCompletionPayload = input.ideResult ?? {
      compileOutput: (input.compileOutput ?? "").slice(0, 20_000),
      compileError: input.verdict.toUpperCase() === "CE",
      runs: [],
    };
    const committed = await db.transaction(async (tx) => {
      const updated = await tx
        .update(judgeJobs)
        .set({
          status: "completed",
          stage: "finalizing",
          leaseExpiresAt: null,
          payloadJson: { ...(job.payloadJson as Record<string, unknown>), result: idePayload },
          updatedAt: now,
        })
        .where(
          and(
            eq(judgeJobs.id, job.id),
            eq(judgeJobs.status, "running"),
            eq(judgeJobs.attemptEpoch, input.attemptEpoch),
            eq(judgeJobs.claimedByWorkerId, worker.id),
          ),
        )
        .returning({ id: judgeJobs.id });
      if (updated.length === 0) return false;

      await tx
        .update(judgeWorkers)
        .set({
          activeSlots: sql`GREATEST(0, ${judgeWorkers.activeSlots} - 1)`,
          consecutiveFailures: 0,
          lastSeenAt: now,
        })
        .where(eq(judgeWorkers.id, worker.id));
      return true;
    });

    if (!committed) return { ok: false, stale: true, error: "Stale epoch on IDE job commit." };
    cancelLeaseWatch(job.id, input.attemptEpoch);
    heartbeatBuffer.untrackJob(job.id, input.attemptEpoch);
    heartbeatBuffer.touchWorker(worker.id, now.getTime(), true);
    if (isCoordinatorEnabled()) {
      void ackCoordinatorJob({ jobId: job.id, workerId: worker.id, attemptEpoch: input.attemptEpoch }).catch(() => {});
    }
    const waiter = ideWaiters.get(job.id);
    if (waiter) {
      ideWaiters.delete(job.id);
      waiter(idePayload);
    }
    return { ok: true, status: "committed" };
  }

  // -------------------------------------------------------------------------
  // Case 2: Shadow testcase impact preview (`shadow_testcase`)
  // Source ALL target metadata (previewId, targetKind, submissionId, modelSolutionId,
  // label, oldVerdict) exclusively from server-owned `job.payloadJson` to prevent IDOR!
  // -------------------------------------------------------------------------
  if (job.kind === "shadow_testcase") {
    const payload = (job.payloadJson ?? {}) as Record<string, unknown>;
    const previewId = typeof payload.previewId === "string" ? payload.previewId : null;
    const targetKind =
      payload.targetKind === "model_solution" || payload.targetKind === "submission"
        ? payload.targetKind
        : null;
    const label = typeof payload.label === "string" ? payload.label : "Target";
    const oldVerdict = typeof payload.oldVerdict === "string" ? payload.oldVerdict : "PENDING";
    const submissionId = typeof payload.submissionId === "string" ? payload.submissionId : null;
    const modelSolutionId = typeof payload.modelSolutionId === "string" ? payload.modelSolutionId : null;
    const newVerdict = (input.previewResult?.newVerdict ?? input.verdict).trim().toUpperCase().slice(0, 24);

    const committed = await db.transaction(async (tx) => {
      const updated = await tx
        .update(judgeJobs)
        .set({
          status: "completed",
          stage: "finalizing",
          leaseExpiresAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(judgeJobs.id, job.id),
            eq(judgeJobs.status, "running"),
            eq(judgeJobs.attemptEpoch, input.attemptEpoch),
            eq(judgeJobs.claimedByWorkerId, worker.id),
          ),
        )
        .returning({ id: judgeJobs.id });
      if (updated.length === 0) return false;

      await tx
        .update(judgeWorkers)
        .set({
          activeSlots: sql`GREATEST(0, ${judgeWorkers.activeSlots} - 1)`,
          consecutiveFailures: 0,
          lastSeenAt: now,
        })
        .where(eq(judgeWorkers.id, worker.id));

      if (previewId && targetKind && job.contestId) {
        const changed = oldVerdict.toUpperCase() !== newVerdict;
        const updatedPreview = await tx
          .update(icpcTestcasePreviews)
          .set({
            completedTargets: sql`${icpcTestcasePreviews.completedTargets} + 1`,
            flippedCount: changed
              ? sql`${icpcTestcasePreviews.flippedCount} + 1`
              : icpcTestcasePreviews.flippedCount,
            status: sql`CASE WHEN ${icpcTestcasePreviews.status} = 'running' AND ${icpcTestcasePreviews.completedTargets} + 1 >= ${icpcTestcasePreviews.totalTargets} THEN 'ready' ELSE ${icpcTestcasePreviews.status} END`,
            updatedAt: now,
          })
          .where(
            and(
              eq(icpcTestcasePreviews.id, previewId),
              eq(icpcTestcasePreviews.contestId, job.contestId),
              eq(icpcTestcasePreviews.status, "running"),
            ),
          )
          .returning({ id: icpcTestcasePreviews.id });

        if (updatedPreview.length > 0) {
          await tx.insert(icpcTestcasePreviewResults).values({
            previewId,
            targetKind,
            submissionId,
            modelSolutionId,
            label: label.slice(0, 120),
            oldVerdict: oldVerdict.toUpperCase(),
            newVerdict,
            verdictChanged: changed,
            runTimeMs: input.previewResult?.runTimeMs ?? null,
            memoryKb: input.previewResult?.memoryKb ?? null,
            checkerMessage: input.previewResult?.checkerMessage?.slice(0, 500) ?? null,
          });
        }
      }

      return true;
    });

    if (!committed) return { ok: false, stale: true, error: "Stale epoch on preview job commit." };
    cancelLeaseWatch(job.id, input.attemptEpoch);
    heartbeatBuffer.untrackJob(job.id, input.attemptEpoch);
    heartbeatBuffer.touchWorker(worker.id, now.getTime(), true);
    if (isCoordinatorEnabled()) {
      void ackCoordinatorJob({ jobId: job.id, workerId: worker.id, attemptEpoch: input.attemptEpoch }).catch(() => {});
    }
    return { ok: true, status: "committed" };
  }

  // -------------------------------------------------------------------------
  // Case 2b: Native Polygon Tournament Match Submission
  // -------------------------------------------------------------------------
  const rawPayload = (job.payloadJson ?? {}) as Record<string, unknown>;
  if (typeof rawPayload.tournamentSubmissionId === "string" && rawPayload.tournamentSubmissionId) {
    const tSubId = rawPayload.tournamentSubmissionId;
    const tMatchId = typeof rawPayload.matchId === "string" ? rawPayload.matchId : null;
    const tUserId = typeof rawPayload.userId === "string" ? rawPayload.userId : null;
    const verdict = input.verdict.trim().toUpperCase().slice(0, 24) || "JUDGE_ERROR";
    const runs = (input.runs ?? []).slice(0, MAX_RUNS_JSON_ITEMS);
    const passedTests = runs.filter((r) => r.verdict.toUpperCase() === "AC").length;
    const totalTests = runs.length;
    const maxRuntimeMs = runs.reduce((acc, r) => Math.max(acc, Math.round(r.cpuMs ?? 0)), Math.round(input.rawCpuMs ?? 0));
    const maxMemoryKb = runs.reduce((acc, r) => Math.max(acc, Math.round(r.memoryKb ?? 0)), 0);
    const compileOutput = input.compileOutput ? input.compileOutput.slice(0, 4000) : null;

    const committed = await db.transaction(async (tx) => {
      const updated = await tx
        .update(judgeJobs)
        .set({
          status: "completed",
          stage: "finalizing",
          leaseExpiresAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(judgeJobs.id, job.id),
            eq(judgeJobs.status, "running"),
            eq(judgeJobs.attemptEpoch, input.attemptEpoch),
            eq(judgeJobs.claimedByWorkerId, worker.id),
          ),
        )
        .returning({ id: judgeJobs.id });
      if (updated.length === 0) return false;

      await tx
        .update(judgeWorkers)
        .set({
          activeSlots: sql`GREATEST(0, ${judgeWorkers.activeSlots} - 1)`,
          consecutiveFailures: 0,
          lastSeenAt: now,
        })
        .where(eq(judgeWorkers.id, worker.id));

      await tx
        .update(tournamentMatchSubmissions)
        .set({
          verdict,
          maxRuntimeMs,
          maxMemoryKb: maxMemoryKb > 0 ? maxMemoryKb : null,
          passedTests,
          totalTests,
          compileOutput,
          judgedAt: now,
        })
        .where(eq(tournamentMatchSubmissions.id, tSubId));

      return true;
    });

    if (!committed) return { ok: false, stale: true, error: "Stale job lease or duplicate result." };
    cancelLeaseWatch(job.id, input.attemptEpoch);
    heartbeatBuffer.untrackJob(job.id, input.attemptEpoch);
    heartbeatBuffer.touchWorker(worker.id, now.getTime(), true);
    if (isCoordinatorEnabled()) {
      void ackCoordinatorJob({ jobId: job.id, workerId: worker.id, attemptEpoch: input.attemptEpoch }).catch(() => {});
    }
    if (verdict === "AC" && tMatchId && tUserId) {
      const winnerEntryId =
        typeof rawPayload.winnerUserId === "string" && rawPayload.winnerUserId ? rawPayload.winnerUserId : tUserId;
      const expectedTournamentProblemId =
        typeof rawPayload.tournamentProblemId === "string" && rawPayload.tournamentProblemId
          ? rawPayload.tournamentProblemId
          : null;
      const { recordMatchOutcome } = await import("./tournaments");
      await recordMatchOutcome(tMatchId, winnerEntryId, {
        isDraw: false,
        requireLive: true,
        expectedTournamentProblemId,
        requireNative: true,
      }).catch((e) => console.error("[tournaments] native AC outcome commit failed:", e));
    }
    return { ok: true, status: "committed" };
  }

  // -------------------------------------------------------------------------
  // Case 2c: Native Polygon Mini Div Submission
  // -------------------------------------------------------------------------
  if (typeof rawPayload.minidivSubmissionId === "string" && rawPayload.minidivSubmissionId) {
    const mSubId = rawPayload.minidivSubmissionId;
    const verdict = input.verdict.trim().toUpperCase().slice(0, 24) || "JUDGE_ERROR";
    const runs = (input.runs ?? []).slice(0, MAX_RUNS_JSON_ITEMS);
    const passedTests = runs.filter((r) => r.verdict.toUpperCase() === "AC").length;
    const totalTests = runs.length;
    const maxRuntimeMs = runs.reduce((acc, r) => Math.max(acc, Math.round(r.cpuMs ?? 0)), Math.round(input.rawCpuMs ?? 0));
    const maxMemoryKb = runs.reduce((acc, r) => Math.max(acc, Math.round(r.memoryKb ?? 0)), Math.round(input.maxMemoryKb ?? 0));
    const compileOutput = input.compileOutput ? input.compileOutput.slice(0, 4000) : null;

    const committed = await db.transaction(async (tx) => {
      const updated = await tx
        .update(judgeJobs)
        .set({
          status: "completed",
          stage: "finalizing",
          leaseExpiresAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(judgeJobs.id, job.id),
            eq(judgeJobs.status, "running"),
            eq(judgeJobs.attemptEpoch, input.attemptEpoch),
            eq(judgeJobs.claimedByWorkerId, worker.id),
          ),
        )
        .returning({ id: judgeJobs.id });
      if (updated.length === 0) return false;

      await tx
        .update(judgeWorkers)
        .set({
          activeSlots: sql`GREATEST(0, ${judgeWorkers.activeSlots} - 1)`,
          consecutiveFailures: 0,
          lastSeenAt: now,
        })
        .where(eq(judgeWorkers.id, worker.id));

      await tx
        .update(minidivSubmissions)
        .set({
          verdict,
          maxRuntimeMs,
          maxMemoryKb: maxMemoryKb > 0 ? maxMemoryKb : null,
          passedTests,
          totalTests,
          compileOutput,
          judgedAt: now,
        })
        .where(eq(minidivSubmissions.id, mSubId));

      return true;
    });

    if (!committed) return { ok: false, stale: true, error: "Stale job lease or duplicate result." };
    cancelLeaseWatch(job.id, input.attemptEpoch);
    heartbeatBuffer.untrackJob(job.id, input.attemptEpoch);
    heartbeatBuffer.touchWorker(worker.id, now.getTime(), true);
    if (isCoordinatorEnabled()) {
      void ackCoordinatorJob({ jobId: job.id, workerId: worker.id, attemptEpoch: input.attemptEpoch }).catch(() => {});
    }
    return { ok: true, status: "committed" };
  }

  // -------------------------------------------------------------------------
  // Case 3: Official Contest Submission (`submission`)
  // -------------------------------------------------------------------------
  if (!job.submissionId || !job.contestId || !job.problemId) {
    return { ok: false, stale: true, error: "Submission job missing contest/problem/submission metadata." };
  }

  const payload = (job.payloadJson ?? {}) as Record<string, unknown>;
  const timeLimitMs = typeof payload.timeLimitMs === "number" ? payload.timeLimitMs : 2_000;
  const rawCpuMs = Math.max(0, Math.round(input.rawCpuMs ?? 0));
  const verdict = input.verdict.trim().toUpperCase().slice(0, 24) || "JUDGE_ERROR";
  const runsJson: NativeJudgementRunSummary[] = (input.runs ?? [])
    .slice(0, MAX_RUNS_JSON_ITEMS)
    .map((r) => {
      const cpuMs = Math.max(0, Math.round(r.cpuMs));
      return {
        ordinal: r.ordinal,
        name: r.name.slice(0, 64),
        verdict: r.verdict.toUpperCase().slice(0, 24),
        runTimeMs: cpuMs,
        memoryKb: r.memoryKb !== undefined ? Math.max(0, Math.round(r.memoryKb)) : null,
        checkerMessage: r.checkerMessage ? r.checkerMessage.slice(0, 300) : null,
      };
    });

  const homogeneity = evaluateTimingHomogeneity({
    rawCpuMs,
    cpuScaleMilli: worker.cpuScaleMilli,
    timeLimitMs,
    workerPool: worker.pool,
    verdict,
  });

  // Scope reference worker count strictly to global + THIS contest so another contest's
  // scoped reference worker can never strand this contest's submission in `queued`.
  let shouldEscalateToReference = false;
  if (homogeneity.needsReferenceVerify && job.requiredPool !== "reference") {
    const eligibleRefCount = await countEligibleOnlineWorkers(["reference"], job.contestId);
    shouldEscalateToReference = eligibleRefCount > 0;
  }

  const judgementId = newUlid(now.getTime());
  const txResult = await db.transaction(async (tx) => {
    const updatedJob = await tx
      .update(judgeJobs)
      .set({
        status: "completed",
        stage: "finalizing",
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(judgeJobs.id, job.id),
          eq(judgeJobs.status, "running"),
          eq(judgeJobs.attemptEpoch, input.attemptEpoch),
          eq(judgeJobs.claimedByWorkerId, worker.id),
        ),
      )
      .returning({ id: judgeJobs.id });

    if (updatedJob.length === 0) return { stale: true as const };

    await tx
      .update(judgeWorkers)
      .set({
        activeSlots: sql`GREATEST(0, ${judgeWorkers.activeSlots} - 1)`,
        consecutiveFailures: 0,
        lastSeenAt: now,
      })
      .where(eq(judgeWorkers.id, worker.id));

    // Serialize against concurrent manual verdict locking (keeps icpc_submissions -> advisory lock 73419 order).
    await tx.execute(sql`SELECT id FROM icpc_submissions WHERE id = ${job.submissionId!} FOR UPDATE`);

    const [subRow, contestRow, probRow] = await Promise.all([
      tx
        .select({
          id: icpcSubmissions.id,
          teamId: icpcSubmissions.teamId,
          userId: icpcSubmissions.userId,
          language: icpcSubmissions.language,
          submittedAt: icpcSubmissions.submittedAt,
          effectiveVerdict: icpcSubmissions.effectiveVerdict,
          manualVerdict: icpcSubmissions.manualVerdict,
          verdictSource: icpcSubmissions.verdictSource,
          userTestExpiresAt: users.testExpiresAt,
        })
        .from(icpcSubmissions)
        .leftJoin(users, eq(icpcSubmissions.userId, users.id))
        .where(eq(icpcSubmissions.id, job.submissionId!))
        .limit(1)
        .then((r) => r[0] ?? null),
      tx
        .select({
          slug: icpcContests.slug,
          endsAt: icpcContests.endsAt,
          judgingMode: icpcContests.judgingMode,
          balloonRules: icpcContests.balloonRules,
        })
        .from(icpcContests)
        .where(eq(icpcContests.id, job.contestId!))
        .limit(1)
        .then((r) => r[0] ?? null),
      tx
        .select({
          letter: icpcProblems.letter,
          judgingMode: icpcProblems.judgingMode,
          activeRevisionId: icpcProblems.activeRevisionId,
          activeRevision: icpcProblemRevisions.revision,
          judgeSpecHash: icpcProblems.judgeSpecHash,
        })
        .from(icpcProblems)
        .leftJoin(icpcProblemRevisions, eq(icpcProblems.activeRevisionId, icpcProblemRevisions.id))
        .where(eq(icpcProblems.id, job.problemId!))
        .limit(1)
        .then((r) => r[0] ?? null),
    ]);

    if (!subRow || !contestRow || !probRow) return { stale: true as const };

    const effectiveProblemRevisionId =
      typeof payload.problemRevisionId === "string" && payload.problemRevisionId.length > 0
        ? payload.problemRevisionId
        : probRow.activeRevisionId;

    // Record the immutable judgement row (1 compact DB write per submission).
    await tx.insert(icpcJudgements).values({
      id: judgementId,
      submissionId: subRow.id,
      contestId: job.contestId!,
      problemRevisionId: effectiveProblemRevisionId,
      judgeSpecHash:
        (typeof payload.judgeSpecHash === "string" ? payload.judgeSpecHash : probRow.judgeSpecHash) ?? null,
      attemptEpoch: input.attemptEpoch,
      workerId: worker.id,
      isReferenceVerified: worker.pool === "reference",
      needsReferenceVerify: shouldEscalateToReference,
      verdict,
      maxCpuMs: homogeneity.normalizedCpuMs,
      rawCpuMs,
      maxMemoryKb: input.maxMemoryKb !== undefined ? Math.max(0, Math.round(input.maxMemoryKb)) : null,
      toolchainHash: input.toolchainHash?.slice(0, 64) ?? null,
      compileOutput: input.compileOutput?.slice(0, 20_000) ?? null,
      runsJson,
    });

    if (shouldEscalateToReference) {
      const [insertedEscalation] = await tx
        .insert(judgeJobs)
        .values({
          id: newUlid(now.getTime()),
          kind: "submission",
          contestId: job.contestId,
          submissionId: subRow.id,
          problemId: job.problemId,
          teamId: subRow.teamId,
          priority: 0,
          requiredPool: "reference",
          payloadJson: {
            ...payload,
            escalatedFromWorkerId: worker.id,
            preliminaryVerdict: verdict,
            preliminaryCpuMs: homogeneity.normalizedCpuMs,
          },
          status: "queued",
          stage: "queued",
        })
        .onConflictDoNothing()
        .returning({ id: judgeJobs.id });

      if (insertedEscalation) {
        return {
          stale: false as const,
          escalated: true as const,
          escalatedJobId: insertedEscalation.id,
          subRow,
          probLetter: probRow.letter,
          effectiveVerdict: "PENDING",
        };
      }
      // If another active job already existed on this submission, fall through and publish cleanly.
    }

    const effectiveMode = resolveProblemJudgingMode(
      contestRow.judgingMode ?? "auto",
      probRow.judgingMode,
    );
    const effectiveVerdict = resolveEffectiveVerdict(
      effectiveMode,
      verdict,
      subRow.manualVerdict,
      subRow.verdictSource,
    );

    await tx
      .update(icpcSubmissions)
      .set({
        autoVerdict: verdict,
        autoJudgementId: judgementId,
        maxRunTimeMs: homogeneity.normalizedCpuMs,
        effectiveVerdict,
      })
      .where(eq(icpcSubmissions.id, subRow.id));

    await appendClusterEvent(tx, {
      contestId: job.contestId,
      eventType: "judgement_completed",
      payload: {
        judgementId,
        submissionId: subRow.id,
        problemId: job.problemId,
        problemRevisionId: effectiveProblemRevisionId ?? null,
        problemRevision: probRow.activeRevision ?? 0,
        workerId: worker.id,
        attemptEpoch: input.attemptEpoch,
        isReferenceVerified: worker.pool === "reference",
        verdict,
        effectiveVerdict,
        maxCpuMs: homogeneity.normalizedCpuMs,
        rawCpuMs,
        maxMemoryKb: input.maxMemoryKb ?? null,
      },
    });

    // Award balloon on AC or revoke undelivered auto-balloon if a rejudge downgraded AC → non-AC.
    let balloonChanged = false;
    if (subRow.teamId) {
      if (effectiveVerdict === "AC") {
        balloonChanged = await awardNativeBalloonIfEligible(tx, {
          contestId: job.contestId!,
          teamId: subRow.teamId,
          problemId: job.problemId!,
          submissionId: subRow.id,
          solvedAt: subRow.submittedAt,
          balloonRules: contestRow.balloonRules,
        });
      } else if (subRow.effectiveVerdict === "AC") {
        balloonChanged = await revokeNativeUndeliveredBalloonIfNeeded(tx, {
          contestId: job.contestId!,
          teamId: subRow.teamId,
          problemId: job.problemId!,
          excludeSubmissionId: subRow.id,
        });
      }
    }

    return {
      stale: false as const,
      escalated: false as const,
      subRow,
      contestSlug: contestRow.slug,
      isUpsolving: subRow.submittedAt.getTime() > contestRow.endsAt.getTime(),
      probLetter: probRow.letter,
      effectiveVerdict,
      balloonChanged,
    };
  });

  if (txResult.stale) {
    return { ok: false, stale: true, error: "Stale attempt_epoch or submission not found." };
  }

  cancelLeaseWatch(job.id, input.attemptEpoch);
  heartbeatBuffer.untrackJob(job.id, input.attemptEpoch);
  heartbeatBuffer.touchWorker(worker.id, now.getTime(), true);

  if (isCoordinatorEnabled()) {
    void ackCoordinatorJob({
      jobId: job.id,
      workerId: worker.id,
      attemptEpoch: input.attemptEpoch,
    }).catch(() => {});
  }

  if (txResult.escalated) {
    notifyWorkersOfNewJob({ requiredPool: "reference", contestId: job.contestId, count: 2 });
    if (isCoordinatorEnabled() && txResult.escalatedJobId) {
      const payload = (job.payloadJson ?? {}) as Record<string, unknown>;
      void pushCoordinatorTicket({
        jobId: txResult.escalatedJobId,
        kind: "submission",
        contestId: job.contestId,
        submissionId: txResult.subRow.id,
        problemId: job.problemId,
        manifestSha256: typeof payload.manifestSha256 === "string" ? payload.manifestSha256 : null,
        sourceSha256: typeof payload.sourceSha256 === "string" ? payload.sourceSha256 : null,
        teamId: txResult.subRow.teamId,
        priority: 0,
        requiredPool: "reference",
        enqueuedAtMs: now.getTime(),
      }).catch(() => {});
    }
    publishIcpcContestantEvent({
      type: "submission_progress",
      contestId: job.contestId,
      teamId: txResult.subRow.teamId,
      userId: txResult.subRow.userId,
      submissionId: txResult.subRow.id,
      problemId: job.problemId,
      problemLetter: txResult.probLetter,
      stage: "verifying",
    });
    return { ok: true, status: "requeued_reference" };
  }

  const prevGen = getContestScoreboardGen(job.contestId);
  const nextGen = bumpContestScoreboardGen(job.contestId);
  bumpIcpcActivityGen();
  invalidateNativeTeamSubmissionsCache(job.contestId, txResult.subRow.teamId ?? undefined);
  if (txResult.balloonChanged) invalidateBalloonQueueCache(job.contestId);
  if (txResult.subRow.teamId && job.problemId) {
    const { publicPatch } = applyVerdictToWarmScoreboards(
      job.contestId,
      {
        id: txResult.subRow.id,
        teamId: txResult.subRow.teamId,
        problemId: job.problemId,
        submittedAtMs: txResult.subRow.submittedAt.getTime(),
        verdict: txResult.effectiveVerdict,
      },
      { prevGen, nextGen },
    );
    if (publicPatch && publicPatch.changedRows.length > 0) {
      publishIcpcContestantEvent({
        type: "scoreboard_delta",
        contestId: job.contestId,
        scoreboardPatch: {
          seq: publicPatch.seq,
          changedTeamIds: publicPatch.changedRows.map((r) => r.teamId),
          rankChanges: publicPatch.rankChanges,
        },
      });
    }
  }
  publishIcpcJudgeEvent({
    type: "verdict",
    contestId: job.contestId,
    submissionId: txResult.subRow.id,
    problemLetter: txResult.probLetter,
    verdict: txResult.effectiveVerdict,
  });
  publishIcpcContestantEvent({
    type: "submission_verdict",
    contestId: job.contestId,
    teamId: txResult.subRow.teamId,
    userId: txResult.subRow.userId,
    submissionId: txResult.subRow.id,
    problemId: job.problemId,
    problemLetter: txResult.probLetter,
    verdict: txResult.effectiveVerdict,
    maxRunTimeMs: homogeneity.normalizedCpuMs,
  });

  const isInitialJudgement =
    !txResult.subRow.effectiveVerdict || txResult.subRow.effectiveVerdict === "PENDING";
  if (txResult.subRow.userId && isInitialJudgement && !txResult.subRow.userTestExpiresAt) {
    void (async () => {
      try {
        const [{ getContestDayMode }, { trackServer }] = await Promise.all([
          import("./contest-lockdown"),
          import("./posthog-server"),
        ]);
        const dayMode = await getContestDayMode();
        if (dayMode.enabled && dayMode.pausePostHog) return;
        trackServer(
          txResult.subRow.userId!,
          "icpc_submission_judged",
          {
            contest_slug: txResult.contestSlug,
            problem_letter: txResult.probLetter,
            language: txResult.subRow.language,
            verdict: txResult.effectiveVerdict,
            is_upsolving: txResult.isUpsolving,
          },
          { isTestAccount: Boolean(txResult.subRow.userTestExpiresAt) },
        );
      } catch {
        // Never interfere with judgement completion.
      }
    })();
  }

  return { ok: true, status: "committed" };
}

/**
 * Consume a rate-limit token from the shared IDE hierarchical token bucket (used by
 * both native worker IDE runs and Piston-fallback custom-input runs).
 */
export function consumeIdeRateLimit(params: {
  actorKey: string;
  tier: "contest_ide" | "public_ide";
  p0QueueDepth?: number;
}): { allowed: boolean; reason?: string } {
  return ideTokenBucket.consume({
    actorKey: params.actorKey,
    tier: params.tier,
    p0QueueDepth: params.p0QueueDepth ?? 0,
  });
}

// ---------------------------------------------------------------------------
// Shared IDE Sample Runs on Native pxl-worker Fleet (P2 / P3 + Backpressure)
// ---------------------------------------------------------------------------

export async function countOnlineIdeWorkers(contestId: string | null = null): Promise<number> {
  return countEligibleOnlineWorkers(["ide", "official", "reference"], contestId);
}

export async function hasOnlineIdeWorkers(contestId: string | null = null): Promise<boolean> {
  const n = await countOnlineIdeWorkers(contestId);
  return n > 0;
}

export async function runIdeCodeOnNativeWorkers(params: {
  language: Language;
  code: string;
  inputs: Array<{ input: string; expected?: string }>;
  tier: "contest_ide" | "public_ide";
  actorKey: string;
  contestId?: string | null;
  teamId?: string | null;
  timeoutMs?: number;
}): Promise<RunResult> {
  const [p0Row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(judgeJobs)
    .where(and(eq(judgeJobs.status, "queued"), eq(judgeJobs.priority, 0)));

  const gate = ideTokenBucket.consume({
    actorKey: params.actorKey,
    tier: params.tier,
    p0QueueDepth: p0Row?.n ?? 0,
  });
  if (!gate.allowed) {
    return {
      ok: false,
      error: gate.reason ?? "Runner is temporarily busy. Please try again in a few seconds.",
    };
  }

  const scaling = await getIcpcScalingSettings().catch(() => getIcpcScalingSettingsSync());
  const maxWaiters = scaling.maxIdeWaiters || MAX_IDE_WAITERS;
  if (ideWaiters.size >= maxWaiters) {
    return { ok: false, error: "Too many concurrent IDE runs right now. Please try again shortly." };
  }

  const jobId = newUlid();
  const priority = params.tier === "contest_ide" ? 2 : 3;
  const timeoutMs = Math.max(5_000, Math.min(45_000, params.timeoutMs ?? 25_000));

  let cancelWait = () => {};
  const fallbackSchedule = resolveIdeDbFallbackSchedule();
  // Wait on instant in-process callback; delay multi-node Postgres fallback poll to 4.5s
  // (or skip completely when PXL_SINGLE_NODE=1) so normal <4.5s runs make 0 fallback DB queries.
  const waitPromise = new Promise<IdeJobCompletionPayload | null>((resolve) => {
    let settled = false;
    let dbPollTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (res: IdeJobCompletionPayload | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadlineTimer);
      if (dbPollTimer) {
        clearTimeout(dbPollTimer);
        dbPollTimer = null;
      }
      ideWaiters.delete(jobId);
      resolve(res);
    };
    cancelWait = () => finish(null);

    const deadlineTimer = setTimeout(() => finish(null), timeoutMs);
    if (typeof deadlineTimer === "object" && "unref" in deadlineTimer && typeof deadlineTimer.unref === "function") {
      deadlineTimer.unref();
    }

    const scheduleFallbackPoll = (delayMs: number) => {
      if (settled || !fallbackSchedule.enabled) return;
      dbPollTimer = setTimeout(() => {
        dbPollTimer = null;
        if (settled) return;
        void db
          .select({ status: judgeJobs.status, payloadJson: judgeJobs.payloadJson, lastError: judgeJobs.lastError })
          .from(judgeJobs)
          .where(eq(judgeJobs.id, jobId))
          .limit(1)
          .then(([row]) => {
            if (settled) return;
            if (row?.status === "completed") {
              const result = (row.payloadJson as { result?: IdeJobCompletionPayload } | null)?.result;
              if (result) {
                finish(result);
                return;
              }
            } else if (row?.status === "failed" || row?.status === "canceled") {
              finish({
                compileOutput: "",
                compileError: false,
                runs: [],
                error: row.lastError ?? "IDE execution failed.",
              });
              return;
            }
            scheduleFallbackPoll(fallbackSchedule.intervalMs);
          })
          .catch(() => {
            scheduleFallbackPoll(fallbackSchedule.intervalMs);
          });
      }, delayMs);
      if (typeof dbPollTimer === "object" && "unref" in dbPollTimer && typeof dbPollTimer.unref === "function") {
        dbPollTimer.unref();
      }
    };

    if (fallbackSchedule.enabled) {
      scheduleFallbackPoll(fallbackSchedule.initialDelayMs);
    }

    ideWaiters.set(jobId, (payload) => finish(payload));
  });

  try {
    await db.insert(judgeJobs).values({
      id: jobId,
      kind: "ide_run",
      contestId: params.contestId ?? null,
      teamId: params.teamId ?? null,
      priority,
      requiredPool: "ide",
      payloadJson: {
        language: params.language,
        code: params.code,
        inputs: params.inputs.map((t) => ({ input: t.input, expected: t.expected })),
        timeLimitMs: 3_000,
        memoryLimitMb: params.language === "java" ? 512 : 256,
      },
      status: "queued",
      stage: "queued",
    });
  } catch (err) {
    cancelWait();
    throw err;
  }

  notifyWorkersOfNewJob({ requiredPool: "ide", contestId: params.contestId ?? null, count: 2 });
  if (isCoordinatorEnabled()) {
    void pushCoordinatorTicket({
      jobId,
      kind: "ide_run",
      contestId: params.contestId ?? null,
      teamId: params.teamId ?? null,
      priority,
      requiredPool: "ide",
      attemptEpoch: 0,
      enqueuedAtMs: Date.now(),
    }).catch(() => {});
  }

  const payload = await waitPromise;
  if (!payload) {
    // Clean up unclaimed job if no worker picked it up in time.
    const canceled = await db
      .update(judgeJobs)
      .set({ status: "canceled", lastError: "IDE waiter timed out", updatedAt: new Date() })
      .where(and(eq(judgeJobs.id, jobId), eq(judgeJobs.status, "queued")))
      .returning({ id: judgeJobs.id });
    if (canceled.length > 0 && isCoordinatorEnabled()) {
      void ackCoordinatorJob({ jobId, attemptEpoch: 0 }).catch(() => {});
    }
    return { ok: false, error: "No judge worker completed the run in time. Try again in a moment." };
  }

  if (payload.error) {
    return { ok: false, error: payload.error };
  }

  if (payload.compileError) {
    return {
      ok: true,
      compile: payload.compileOutput || "Compilation failed.",
      runs: [
        {
          stdout: "",
          stderr: "",
          exitCode: 1,
          ms: 0,
          verdict: "compile-error",
          truncated: false,
        },
      ],
    };
  }

  const runs: Array<RunOutput & { expected?: string }> = params.inputs.map((t, idx) => {
    const r = payload.runs[idx];
    if (!r) {
      return {
        stdout: "",
        stderr: "No output returned for this input.",
        exitCode: 1,
        ms: 0,
        verdict: "runtime-error",
        truncated: false,
        expected: t.expected,
      };
    }
    let verdict: RunOutput["verdict"] = r.verdict;
    if (verdict === "ok" && t.expected !== undefined) {
      verdict = sameOutput(r.stdout, t.expected) ? "accepted" : "wrong-answer";
    }
    return { ...r, verdict, expected: t.expected };
  });

  return { ok: true, compile: payload.compileOutput, runs };
}
