import "server-only";
import fs from "node:fs/promises";
import os from "node:os";
import { and, asc, count, desc, eq, gte, sql } from "drizzle-orm";
import { db, getDatabasePoolMax, icpcJudgements, icpcProblems, icpcSubmissions, judgeJobs } from "@/db";
import { getContestProtectionMode } from "./contest-lockdown";
import { icpcStorageRoot } from "./icpc";
import { getIcpcBalloonListenerCount } from "./icpc-balloon-events";
import { listClusterTopology, type ClusterTopologySummary } from "./icpc-cluster-sync";
import { getIcpcContestantListenerCount } from "./icpc-contestant-events";
import { evaluateDiskHealth, type DiskHealthCheck } from "./icpc-health";
import { detectDbEngine } from "./icpc-readiness-rules";
import { getIcpcJudgeListenerCount } from "./icpc-judge-events";
import { isLoadTestEnvironmentAllowed } from "./icpc-loadtest-core";
import { localClusterNodeId } from "./icpc-native-judge";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { getWarmScoreboardTelemetry } from "./icpc-scoreboard-delta";
import {
  buildTopologySuggestions,
  clampPct,
  computePercentile,
  estimateTopologyCapacity,
  projectTopologySnapshotForScope,
  type TopologyActiveJob,
  type TopologyPeerNode,
  type TopologySnapshot,
  type TopologyTrendPoint,
  type TopologyWorkerNode,
} from "./icpc-topology-rules";
import { getWorkerPeerSite } from "./icpc-worker-peers";
import { listContestWorkers, type WorkerFleetSummary } from "./icpc-worker-scheduler";
import { getArenaRuntimeProfile } from "./lan-profile";

const TOPOLOGY_CACHE_TTL_MS = 2_000;
const CLUSTER_TOPOLOGY_TTL_MS = 10_000;
const DISK_CACHE_TTL_MS = 30_000;
const PROBLEM_COUNT_TTL_MS = 30_000;
const MAX_RING_CONTESTS = 16;
const MAX_RING_SAMPLES = 120; // 5 minutes at 2.5s cadence
const MIN_SAMPLE_INTERVAL_MS = 2_000;
const RECENT_WINDOW_MS = 5 * 60_000;
const SUB_RATE_WINDOW_MS = 60_000;

type CpuSampleState = {
  usage: NodeJS.CpuUsage;
  atMs: number;
  lastPct: number;
};

type GlobalTopologyState = {
  __pxlTopologyRing?: Map<string, TopologyTrendPoint[]>;
  __pxlTopologyCpu?: CpuSampleState;
};

const g = globalThis as typeof globalThis & GlobalTopologyState;
const trendRing = (g.__pxlTopologyRing ??= new Map<string, TopologyTrendPoint[]>());

const baseTelemetryCache = getGlobalTtlCache<TopologySnapshot>("icpc:topology-base-v2", 32);
const clusterSummaryCache = getGlobalTtlCache<ClusterTopologySummary>("icpc:topology-cluster-v1", 32);
const diskCache = getGlobalTtlCache<DiskHealthCheck>("icpc:topology-disk", 4);
const problemCountCache = getGlobalTtlCache<number>("icpc:topology-problem-count", 64);

function sampleProcessCpuPct(nowMs: number): number {
  const prev = g.__pxlTopologyCpu;
  const current = process.cpuUsage();
  if (!prev) {
    g.__pxlTopologyCpu = { usage: current, atMs: nowMs, lastPct: 0 };
    return 0;
  }
  const elapsedMs = nowMs - prev.atMs;
  if (elapsedMs < 500) {
    return prev.lastPct;
  }
  const deltaUs =
    Math.max(0, current.user - prev.usage.user) + Math.max(0, current.system - prev.usage.system);
  const cpuCount = Math.max(1, os.cpus().length || 1);
  const effectiveCores = Math.min(2, cpuCount);
  const pct = clampPct((deltaUs / (elapsedMs * 1000 * effectiveCores)) * 100);
  g.__pxlTopologyCpu = { usage: current, atMs: nowMs, lastPct: pct };
  return pct;
}

function resolveRamLimitMb(): number {
  const envLimit = Number(process.env.PXL_MEMORY_LIMIT_MB);
  if (Number.isFinite(envLimit) && envLimit >= 128 && envLimit <= 65536) {
    return Math.round(envLimit);
  }
  const hostMb = Math.round(os.totalmem() / (1024 * 1024));
  if (hostMb > 2048) return 1024;
  return Math.max(256, hostMb);
}

function measureEventLoopLagMs(): Promise<number> {
  return new Promise((resolve) => {
    const start = performance.now();
    setTimeout(() => {
      const drift = Math.max(0, performance.now() - start - 10);
      resolve(Math.round(drift * 10) / 10);
    }, 10);
  });
}

async function getDiskHealthCached(): Promise<DiskHealthCheck> {
  return diskCache.getOrLoad("disk", DISK_CACHE_TTL_MS, async () => {
    try {
      const stats = await fs.statfs(icpcStorageRoot());
      const bsize = Number(stats.bsize);
      const freeBytes = Number(stats.bavail) * bsize;
      const totalBytes = Number(stats.blocks) * bsize;
      return evaluateDiskHealth(freeBytes, totalBytes);
    } catch {
      return evaluateDiskHealth(null, null);
    }
  });
}

async function getProblemCountCached(contestId: string): Promise<number> {
  return problemCountCache.getOrLoad(contestId, PROBLEM_COUNT_TTL_MS, async () => {
    return db
      .select({ n: count() })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contestId))
      .then((r) => Number(r[0]?.n ?? 0))
      .catch(() => 0);
  });
}

async function getClusterTopologyCached(contestId: string): Promise<ClusterTopologySummary> {
  return clusterSummaryCache.getOrLoad(contestId, CLUSTER_TOPOLOGY_TTL_MS, async () => {
    return listClusterTopology(contestId, { includeGlobal: true }).catch(() => emptyClusterSummary());
  });
}

type DbPoolStats = {
  ok: boolean;
  engine: "postgres" | "pglite" | "unknown";
  engineLabel: string;
  active: number;
  idle: number;
  waiting: number;
  max: number;
  pingMs: number;
  fallbackSingleConn: boolean;
};

/**
 * Probes Postgres pool utilization outside the telemetry query burst, excluding this probe's own
 * backend PID and non-client internal Postgres background workers. Includes `idle in transaction`
 * sessions in `active` so leaked/blocked transactions are immediately visible in pool saturation.
 */
async function probeDatabasePool(): Promise<DbPoolStats> {
  const max = getDatabasePoolMax();
  const t0 = performance.now();
  try {
    const [rows, verRows] = await Promise.all([
      db.execute(sql`
        SELECT
          count(*) FILTER (
            WHERE state IN ('active', 'idle in transaction', 'idle in transaction (aborted)')
          )::int AS active,
          count(*) FILTER (WHERE state = 'idle')::int AS idle,
          count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS waiting
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND backend_type = 'client backend'
          AND pid <> pg_backend_pid()
      `),
      db.execute(sql`SELECT version() AS ver`).catch(() => []),
    ]);
    const pingMs = Math.max(1, Math.round(performance.now() - t0));
    const row = (Array.isArray(rows) ? rows[0] : null) as
      | { active?: number | string; idle?: number | string; waiting?: number | string }
      | null;
    const verRow = (Array.isArray(verRows) ? verRows[0] : null) as { ver?: string } | null;
    const detected = detectDbEngine({
      versionString: verRow?.ver ?? null,
      databaseUrl: process.env.DATABASE_URL,
      pgliteDataDir: process.env.PGLITE_DATA_DIR,
    });
    return {
      ok: true,
      engine: detected.engine,
      engineLabel: detected.label,
      active: Math.max(0, Number(row?.active ?? 0)),
      idle: Math.max(0, Number(row?.idle ?? 0)),
      waiting: Math.max(0, Number(row?.waiting ?? 0)),
      max,
      pingMs,
      fallbackSingleConn: max <= 1 || detected.engine === "pglite",
    };
  } catch {
    // Fallback for PGlite / restricted roles without pg_stat_activity access.
    const t1 = performance.now();
    try {
      const verRows = await db.execute(sql`SELECT version() AS ver`);
      const verRow = (Array.isArray(verRows) ? verRows[0] : null) as { ver?: string } | null;
      const detected = detectDbEngine({
        versionString: verRow?.ver ?? null,
        databaseUrl: process.env.DATABASE_URL,
        pgliteDataDir: process.env.PGLITE_DATA_DIR,
      });
      return {
        ok: true,
        engine: detected.engine,
        engineLabel: detected.label,
        active: 0,
        idle: Math.max(0, max - 1),
        waiting: 0,
        max,
        pingMs: Math.max(1, Math.round(performance.now() - t1)),
        fallbackSingleConn: true,
      };
    } catch {
      return {
        ok: false,
        engine: "unknown",
        engineLabel: "Database Unreachable",
        active: 0,
        idle: 0,
        waiting: 0,
        max,
        pingMs: Math.max(1, Math.round(performance.now() - t1)),
        fallbackSingleConn: false,
      };
    }
  }
}

function emptyFleetSummary(): WorkerFleetSummary {
  return {
    workers: [],
    onlineCount: 0,
    referenceOnlineCount: 0,
    officialOnlineCount: 0,
    ideOnlineCount: 0,
    totalOnlineSlots: 0,
    activeSlots: 0,
    queue: { p0: 0, p1: 0, p2: 0, p3: 0, running: 0 },
  };
}

function emptyClusterSummary(): ClusterTopologySummary {
  return {
    localNodeId: localClusterNodeId(),
    runtimeProfile: getArenaRuntimeProfile(),
    contestSnapshotHash: null,
    localMaxSeq: 0,
    totalContestEvents: 0,
    onlinePeerCount: 0,
    peers: [],
  };
}

function recordTrendPoint(contestId: string, point: TopologyTrendPoint): TopologyTrendPoint[] {
  let buf = trendRing.get(contestId);
  if (!buf) {
    if (trendRing.size >= MAX_RING_CONTESTS) {
      const oldestKey = trendRing.keys().next().value;
      if (oldestKey !== undefined) trendRing.delete(oldestKey);
    }
    buf = [];
    trendRing.set(contestId, buf);
  } else {
    trendRing.delete(contestId);
    trendRing.set(contestId, buf);
  }

  const last = buf[buf.length - 1];
  const lastMs = last ? Date.parse(last.atIso) : 0;
  const curMs = Date.parse(point.atIso);
  if (!last || !Number.isFinite(lastMs) || curMs - lastMs >= MIN_SAMPLE_INTERVAL_MS) {
    buf.push(point);
    if (buf.length > MAX_RING_SAMPLES) {
      buf.splice(0, buf.length - MAX_RING_SAMPLES);
    }
  }
  return [...buf];
}

/**
 * Collects a bounded topology snapshot for `contestId`, capping peak Postgres pool usage to <=3
 * concurrent connections per 2s singleflight refresh (10s cached cluster scan, 30s cached disk &
 * problem count) and safely filtering global peers for contest-scoped staff.
 */
export async function collectContestTopologySnapshot(params: {
  contestId: string;
  contestSlug: string;
  contestStatus: string;
  judgeBackend: "domjudge" | "native" | "shadow";
  includeGlobalPeers: boolean;
}): Promise<TopologySnapshot> {
  const fullSnapshot = await baseTelemetryCache.getOrLoad(
    params.contestId,
    TOPOLOGY_CACHE_TTL_MS,
    async () => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const fiveMinAgo = new Date(nowMs - RECENT_WINDOW_MS);
      const oneMinAgo = new Date(nowMs - SUB_RATE_WINDOW_MS);

      // Step 1: Isolated DB probe (1 DB conn) + local non-DB probes.
      const [dbPool, disk, eventLoopLagMs] = await Promise.all([
        probeDatabasePool(),
        getDiskHealthCached(),
        measureEventLoopLagMs(),
      ]);

      // Step 2: Fleet (2 queries) + protection mode (1 query), then 10s-cached cluster topology (<=3 conns).
      const [fleet, protectionMode] = await Promise.all([
        listContestWorkers(params.contestId).catch(() => emptyFleetSummary()),
        getContestProtectionMode().catch(() => false),
      ]);
      const cluster = await getClusterTopologyCached(params.contestId);

      // Step 3a: Bounded contest counters (<=3 concurrent queries; problem count cached 30s).
      const [problemCountRow, recentSubCountRow, oldestQueuedRow] = await Promise.all([
        getProblemCountCached(params.contestId),
        db
          .select({ n: count() })
          .from(icpcSubmissions)
          .where(and(eq(icpcSubmissions.contestId, params.contestId), gte(icpcSubmissions.submittedAt, oneMinAgo)))
          .then((r) => Number(r[0]?.n ?? 0))
          .catch(() => 0),
        db
          .select({ oldest: sql<Date | null>`MIN(${judgeJobs.createdAt})` })
          .from(judgeJobs)
          .where(and(eq(judgeJobs.status, "queued"), eq(judgeJobs.contestId, params.contestId)))
          .then((r) => r[0]?.oldest ?? null)
          .catch(() => null),
      ]);

      // Step 3b: Contest running jobs + recent verdicts (2 concurrent queries; strictly contest-scoped in SQL).
      const [runningJobsRows, recentJudgementRows] = await Promise.all([
        db
          .select({
            id: judgeJobs.id,
            kind: judgeJobs.kind,
            claimedByWorkerId: judgeJobs.claimedByWorkerId,
            stage: judgeJobs.stage,
            progressIndex: judgeJobs.progressIndex,
            totalCases: judgeJobs.totalCases,
            stageStartedAt: judgeJobs.stageStartedAt,
            createdAt: judgeJobs.createdAt,
          })
          .from(judgeJobs)
          .where(and(eq(judgeJobs.status, "running"), eq(judgeJobs.contestId, params.contestId)))
          .orderBy(asc(judgeJobs.createdAt))
          .limit(64)
          .catch(() => []),
        db
          .select({
            verdict: icpcJudgements.verdict,
            workerId: icpcJudgements.workerId,
            judgedAt: icpcJudgements.createdAt,
            submittedAt: icpcSubmissions.submittedAt,
          })
          .from(icpcJudgements)
          .innerJoin(icpcSubmissions, eq(icpcJudgements.submissionId, icpcSubmissions.id))
          .where(
            and(
              eq(icpcJudgements.contestId, params.contestId),
              gte(icpcJudgements.createdAt, fiveMinAgo),
            ),
          )
          .orderBy(desc(icpcJudgements.createdAt))
          .limit(200)
          .catch(() => []),
      ]);

      // Process & memory telemetry
      const mem = process.memoryUsage();
      const ramMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
      const ramLimitMb = resolveRamLimitMb();
      const ramPct = clampPct((ramMb / ramLimitMb) * 100);
      const cpuPct = sampleProcessCpuPct(nowMs);
      const loads = os.loadavg();
      const loadAvg1m = Number.isFinite(loads[0]) ? Math.round(loads[0]! * 100) / 100 : null;

      // SSE listener counts (O(1) in-memory)
      const contestantSse = getIcpcContestantListenerCount(params.contestId);
      const judgeSse = getIcpcJudgeListenerCount(params.contestId);
      const balloonSse = getIcpcBalloonListenerCount(params.contestId);
      const sseTotal = contestantSse.total + judgeSse + balloonSse;

      // Fresh warm scoreboard cache status (O(1) in-memory)
      const sbTelemetry = getWarmScoreboardTelemetry(params.contestId, nowMs);

      // Recent verdicts & per-worker average judge time
      const verdictMix: Record<string, number> = {};
      const judgeDurations: number[] = [];
      const workerDurationSums = new Map<string, { sum: number; count: number }>();
      let judgeErrorCount = 0;

      for (const row of recentJudgementRows) {
        const v = (row.verdict || "PENDING").toUpperCase();
        verdictMix[v] = (verdictMix[v] ?? 0) + 1;
        if (v === "JUDGE_ERROR") judgeErrorCount += 1;
        const elapsedMs = row.judgedAt.getTime() - row.submittedAt.getTime();
        if (Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 120_000) {
          judgeDurations.push(elapsedMs);
          if (row.workerId) {
            const acc = workerDurationSums.get(row.workerId) ?? { sum: 0, count: 0 };
            acc.sum += elapsedMs;
            acc.count += 1;
            workerDurationSums.set(row.workerId, acc);
          }
        }
      }

      const verdictP50Ms = computePercentile(judgeDurations, 0.5);
      const verdictP95Ms = computePercentile(judgeDurations, 0.95);
      const httpErrorRatePct =
        recentJudgementRows.length > 0
          ? Math.round((judgeErrorCount / recentJudgementRows.length) * 1000) / 10
          : 0;

      // Map active running contest jobs per worker
      const activeJobsByWorker = new Map<string, TopologyActiveJob[]>();
      for (const job of runningJobsRows) {
        if (!job.claimedByWorkerId) continue;
        const list = activeJobsByWorker.get(job.claimedByWorkerId) ?? [];
        if (list.length < 8) {
          const startedMs = (job.stageStartedAt ?? job.createdAt).getTime();
          list.push({
            id: job.id,
            kind: job.kind,
            stage: job.stage,
            progressIndex: job.progressIndex,
            totalCases: job.totalCases,
            ageSec: Math.max(0, Math.round((nowMs - startedMs) / 1000)),
          });
          activeJobsByWorker.set(job.claimedByWorkerId, list);
        }
      }

      let contestCapableSlots = 0;
      let emergencyOnlineCount = 0;
      let p2pWorkerCount = 0;
      let casHitSum = 0;
      let casHitCount = 0;

      const workers: TopologyWorkerNode[] = fleet.workers.map((w) => {
        const peerSite = getWorkerPeerSite(w.id, nowMs);
        if (w.effectiveOnline && peerSite) p2pWorkerCount += 1;
        if (w.effectiveOnline && w.pool !== "ide") {
          contestCapableSlots += w.slots;
        }
        if (w.effectiveOnline && w.pool === "emergency") {
          emergencyOnlineCount += 1;
        }

        const lastSeenMs = Date.parse(w.lastSeenAtIso);
        const heartbeatAgeSec =
          Number.isFinite(lastSeenMs) && lastSeenMs > 1000
            ? Math.max(0, Math.round((nowMs - lastSeenMs) / 1000))
            : null;

        const casHitPct =
          problemCountRow > 0
            ? clampPct((Math.min(problemCountRow, w.warmProblemCount) / problemCountRow) * 100)
            : null;
        if (w.effectiveOnline && w.pool !== "ide" && casHitPct !== null) {
          casHitSum += casHitPct;
          casHitCount += 1;
        }

        const dur = workerDurationSums.get(w.id);
        const avgJudgeMs = dur && dur.count > 0 ? Math.round(dur.sum / dur.count) : null;
        const utilizationPct = w.slots > 0 ? clampPct((w.activeSlots / w.slots) * 100) : 0;

        return {
          id: w.id,
          name: w.name,
          pool: w.pool,
          peerSite,
          status: w.status,
          effectiveOnline: w.effectiveOnline,
          slots: w.slots,
          activeSlots: w.activeSlots,
          utilizationPct,
          cpuScaleMilli: w.cpuScaleMilli,
          arch: w.arch,
          isolationMode: w.isolationMode,
          warmProblemCount: w.warmProblemCount,
          casHitPct,
          estimatedOffloadPct:
            peerSite && casHitPct !== null ? Math.min(100, Math.round(casHitPct * 0.9)) : null,
          avgJudgeMs,
          heartbeatAgeSec,
          scopedContestId: w.scopedContestId,
          activeJobs: activeJobsByWorker.get(w.id) ?? [],
        };
      });

      const avgCasHitPct = casHitCount > 0 ? Math.round(casHitSum / casHitCount) : null;
      const fleetUtilPct =
        fleet.totalOnlineSlots > 0
          ? clampPct((fleet.activeSlots / fleet.totalOnlineSlots) * 100)
          : 0;

      const pendingTotal = fleet.queue.p0 + fleet.queue.p1 + fleet.queue.p2 + fleet.queue.p3;
      const oldestQueuedAgeSec = oldestQueuedRow
        ? Math.max(0, Math.round((nowMs - new Date(oldestQueuedRow).getTime()) / 1000))
        : null;

      // DB pool saturation % from in-use client backends (active + idle in transaction);
      // avoid pinning 100% on single-connection PGlite/dev environments when healthy.
      const dbPoolPct = !dbPool.ok
        ? 100
        : dbPool.fallbackSingleConn
          ? dbPool.active > 0
            ? 25
            : 0
          : clampPct((dbPool.active / Math.max(1, dbPool.max)) * 100);

      const capacity = estimateTopologyCapacity({
        contestCapableSlots,
        totalOnlineSlots: fleet.totalOnlineSlots,
        activeSlots: fleet.activeSlots,
        pendingTotal,
        currentSubsPerMin: recentSubCountRow,
        verdictP50Ms,
        arenaCpuPct: cpuPct,
        arenaRamPct: ramPct,
        dbPoolPct,
        dbOk: dbPool.ok,
        referenceOnlineCount: fleet.referenceOnlineCount,
        judgeBackend: params.judgeBackend,
      });

      const peers: TopologyPeerNode[] = cluster.peers.map((p) => {
        const ts = p.lastSeenAtIso ? Date.parse(p.lastSeenAtIso) : NaN;
        return {
          nodeId: p.nodeId,
          name: p.name,
          role: p.role,
          status: p.status,
          health: p.health,
          lastSeq: p.lastSeq,
          eventLag: p.eventLag,
          lastSeenAgeSec: Number.isFinite(ts) ? Math.max(0, Math.round((nowMs - ts) / 1000)) : null,
          scopedContestId: p.scopedContestId,
        };
      });

      const suggestions = buildTopologySuggestions({
        judgeBackend: params.judgeBackend,
        contestStatus: params.contestStatus,
        protectionMode,
        workerUtilPct: fleetUtilPct,
        contestCapableSlots,
        referenceOnlineCount: fleet.referenceOnlineCount,
        onlineWorkerCount: fleet.onlineCount,
        pendingTotal,
        arenaCpuPct: cpuPct,
        arenaRamPct: ramPct,
        sseTotal,
        dbOk: dbPool.ok,
        dbPoolPct,
        avgCasHitPct,
        p2pWorkerCount,
        peers,
        headroomPct: capacity.headroomPct,
      });

      const trends = recordTrendPoint(params.contestId, {
        atIso: nowIso,
        subsPerMin: recentSubCountRow,
        queueDepth: pendingTotal,
        verdictP95Ms,
        dbPoolPct,
        arenaCpuPct: cpuPct,
        workerUtilPct: fleetUtilPct,
      });

      return {
        generatedAtIso: nowIso,
        contestId: params.contestId,
        contestSlug: params.contestSlug,
        contestStatus: params.contestStatus,
        judgeBackend: params.judgeBackend,
        isNonProd: isLoadTestEnvironmentAllowed(),
        protectionMode,
        traffic: {
          subsPerMin: recentSubCountRow,
          sseTotal,
          sseContestants: contestantSse.direct,
          sseRelays: contestantSse.relay,
          sseJudges: judgeSse,
          sseBalloons: balloonSse,
          httpErrorRatePct,
        },
        arena: {
          localNodeId: cluster.localNodeId,
          runtimeProfile: cluster.runtimeProfile,
          cpuPct,
          ramMb,
          ramLimitMb,
          ramPct,
          eventLoopLagMs,
          loadAvg1m,
          uptimeSec: Math.round(process.uptime()),
          scoreboardCacheWarm: sbTelemetry.publicWarm || sbTelemetry.staffWarm,
          scoreboardCacheHitPct: sbTelemetry.publicWarm || sbTelemetry.staffWarm ? 100 : 0,
          scoreboardSeq: sbTelemetry.seq,
        },
        database: {
          ok: dbPool.ok,
          engine: dbPool.engine,
          engineLabel: dbPool.engineLabel,
          active: dbPool.active,
          idle: dbPool.idle,
          waiting: dbPool.waiting,
          max: dbPool.max,
          poolPct: dbPoolPct,
          pingMs: dbPool.pingMs,
          queryP95Ms: dbPool.pingMs,
          diskFreeGb: disk.freeGb,
          diskTotalGb: disk.totalGb,
          diskUsedPct: disk.usedPct,
          diskStatus: disk.status,
        },
        queue: {
          p0: fleet.queue.p0,
          p1: fleet.queue.p1,
          p2: fleet.queue.p2,
          p3: fleet.queue.p3,
          pendingTotal,
          running: fleet.queue.running,
          oldestQueuedAgeSec,
          verdictP50Ms,
          verdictP95Ms,
          recentVerdicts: verdictMix,
          estimatedDrainSec: capacity.estimatedDrainSec,
        },
        fleet: {
          onlineCount: fleet.onlineCount,
          totalCount: fleet.workers.length,
          referenceOnlineCount: fleet.referenceOnlineCount,
          officialOnlineCount: fleet.officialOnlineCount,
          ideOnlineCount: fleet.ideOnlineCount,
          emergencyOnlineCount,
          activeSlots: fleet.activeSlots,
          totalOnlineSlots: fleet.totalOnlineSlots,
          contestCapableSlots,
          utilizationPct: fleetUtilPct,
          avgCasHitPct,
          p2pWorkerCount,
          problemCount: problemCountRow,
          workers,
        },
        cluster: {
          contestSnapshotHash: cluster.contestSnapshotHash,
          localMaxSeq: cluster.localMaxSeq,
          totalContestEvents: cluster.totalContestEvents,
          onlinePeerCount: cluster.onlinePeerCount,
          peers,
        },
        capacity,
        suggestions,
        trends,
      };
    },
  );

  return projectTopologySnapshotForScope(fullSnapshot, params.contestId, params.includeGlobalPeers);
}
