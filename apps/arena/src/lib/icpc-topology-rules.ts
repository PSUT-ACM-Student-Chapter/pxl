// Pure, client-safe topology & load telemetry types, saturation scoring,
// capacity estimation, and deterministic operational suggestions (#626).

import type { ClusterPeerHealthStatus } from "./icpc-cluster-sync-policy";
import type { WorkerPool, WorkerStatus } from "./icpc-worker-policy";

export type TopologyLens = "load" | "latency" | "bandwidth";
export type TopologyTone = "ok" | "warn" | "danger";

export type TopologyActiveJob = {
  id: string;
  kind: "submission" | "shadow_testcase" | "ide_run";
  stage: string;
  progressIndex: number;
  totalCases: number;
  ageSec: number;
};

export type TopologyWorkerNode = {
  id: string;
  name: string;
  pool: WorkerPool;
  peerSite: string | null;
  status: WorkerStatus;
  effectiveOnline: boolean;
  slots: number;
  activeSlots: number;
  utilizationPct: number;
  cpuScaleMilli: number;
  arch: string;
  isolationMode: string;
  warmProblemCount: number;
  casHitPct: number | null;
  estimatedOffloadPct: number | null;
  avgJudgeMs: number | null;
  heartbeatAgeSec: number | null;
  scopedContestId: string | null;
  activeJobs: TopologyActiveJob[];
};

export type TopologyPeerNode = {
  nodeId: string;
  name: string;
  role: "cloud_primary" | "cloud_replica" | "lan_contest";
  status: "active" | "draining" | "revoked";
  health: ClusterPeerHealthStatus;
  lastSeq: number;
  eventLag: number;
  lastSeenAgeSec: number | null;
  scopedContestId: string | null;
};

export type TopologyTrendPoint = {
  atIso: string;
  subsPerMin: number;
  queueDepth: number;
  verdictP95Ms: number;
  dbPoolPct: number;
  arenaCpuPct: number;
  workerUtilPct: number;
};

export type TopologySuggestionAction =
  | "open_join_worker"
  | "toggle_protection"
  | "inspect_node";

export type TopologySuggestion = {
  id: string;
  severity: TopologyTone;
  title: string;
  detail: string;
  targetNodeId: string;
  action?: TopologySuggestionAction;
  actionLabel?: string;
};

export type TopologyLimitingFactor =
  | "official_workers"
  | "reference_workers"
  | "database_pool"
  | "arena_cpu"
  | "arena_memory"
  | "queue_backlog"
  | "none";

export type TopologyCapacitySummary = {
  status: TopologyTone;
  headroomPct: number;
  safeSubsPerMin: number;
  currentSubsPerMin: number;
  limitingFactor: TopologyLimitingFactor;
  limitingLabel: string;
  /** Seconds to drain current queue, or null when pending jobs have 0 contest-capable slots (stalled). */
  estimatedDrainSec: number | null;
  whatIfAddLaptopSlots: number;
  whatIfSubsPerMin: number;
  whatIfSummary: string;
};

export type TopologySnapshot = {
  generatedAtIso: string;
  contestId: string;
  contestSlug: string;
  contestStatus: string;
  judgeBackend: "domjudge" | "native" | "shadow";
  isNonProd: boolean;
  protectionMode: boolean;
  traffic: {
    subsPerMin: number;
    sseTotal: number;
    sseContestants: number;
    sseRelays: number;
    sseJudges: number;
    sseBalloons: number;
    httpErrorRatePct: number;
  };
  arena: {
    localNodeId: string;
    runtimeProfile: "full" | "lan-contest" | "judge-portal";
    cpuPct: number;
    ramMb: number;
    ramLimitMb: number;
    ramPct: number;
    eventLoopLagMs: number;
    loadAvg1m: number | null;
    uptimeSec: number;
    scoreboardCacheWarm: boolean;
    scoreboardCacheHitPct: number;
    scoreboardSeq: number;
  };
  database: {
    ok: boolean;
    engine?: "postgres" | "pglite" | "unknown";
    engineLabel?: string;
    active: number;
    idle: number;
    waiting: number;
    max: number;
    poolPct: number;
    pingMs: number;
    queryP95Ms: number;
    diskFreeGb: number | null;
    diskTotalGb: number | null;
    diskUsedPct: number | null;
    diskStatus: "ok" | "low" | "critical" | "unknown";
  };
  queue: {
    p0: number;
    p1: number;
    p2: number;
    p3: number;
    pendingTotal: number;
    running: number;
    oldestQueuedAgeSec: number | null;
    verdictP50Ms: number;
    verdictP95Ms: number;
    recentVerdicts: Record<string, number>;
    estimatedDrainSec: number | null;
  };
  fleet: {
    onlineCount: number;
    totalCount: number;
    referenceOnlineCount: number;
    officialOnlineCount: number;
    ideOnlineCount: number;
    emergencyOnlineCount: number;
    activeSlots: number;
    totalOnlineSlots: number;
    contestCapableSlots: number;
    utilizationPct: number;
    avgCasHitPct: number | null;
    p2pWorkerCount: number;
    problemCount: number;
    workers: TopologyWorkerNode[];
  };
  cluster: {
    contestSnapshotHash: string | null;
    localMaxSeq: number;
    totalContestEvents: number;
    onlinePeerCount: number;
    peers: TopologyPeerNode[];
  };
  capacity: TopologyCapacitySummary;
  suggestions: TopologySuggestion[];
  trends: TopologyTrendPoint[];
};

export function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Standard Calm-Retro saturation thresholds:
 * - Normal load: 0-59% ok (green), 60-84% warn (amber), 85-100% danger (red)
 * - Inverted (e.g. CAS/P2P hit rate): >=75% ok, 50-74% warn, <50% danger
 */
export function classifyLoadTone(
  pct: number | null | undefined,
  opts?: { inverted?: boolean; offline?: boolean },
): TopologyTone {
  if (opts?.offline) return "danger";
  if (pct == null || !Number.isFinite(pct)) return "ok";
  const clamped = clampPct(pct);
  if (opts?.inverted) {
    if (clamped < 50) return "danger";
    if (clamped < 75) return "warn";
    return "ok";
  }
  if (clamped >= 85) return "danger";
  if (clamped >= 60) return "warn";
  return "ok";
}

export function classifyLatencyTone(ms: number | null | undefined): TopologyTone {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "ok";
  if (ms >= 4000) return "danger";
  if (ms >= 1500) return "warn";
  return "ok";
}

/** Nearest-rank percentile with bounded [0, 1] percentile guard. */
export function computePercentile(values: readonly number[], percentile: number): number {
  if (values.length === 0 || !Number.isFinite(percentile)) return 0;
  const p = Math.max(0, Math.min(1, percentile));
  const sorted = [...values].filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const rank = p <= 0 ? 0 : Math.ceil(sorted.length * p) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return Math.round(sorted[idx]!);
}

export function estimateTopologyCapacity(input: {
  /** Slots capable of judging contest submissions (official + reference + emergency; excludes IDE-only). */
  contestCapableSlots: number;
  totalOnlineSlots: number;
  activeSlots: number;
  pendingTotal: number;
  currentSubsPerMin: number;
  verdictP50Ms: number;
  arenaCpuPct: number;
  arenaRamPct: number;
  dbPoolPct: number;
  dbOk: boolean;
  referenceOnlineCount: number;
  judgeBackend: "domjudge" | "native" | "shadow";
}): TopologyCapacitySummary {
  const effectiveSlots = Math.max(0, input.contestCapableSlots);
  // Use measured p50 judge time bounded to [0.8s, 12s]; default 2.4s when idle.
  const avgJudgeSec =
    input.verdictP50Ms > 0
      ? Math.max(0.8, Math.min(12, input.verdictP50Ms / 1000))
      : 2.4;

  // Target 85% steady-state slot utilization as "safe" capacity.
  const workerSafeSubsPerMin =
    effectiveSlots > 0 ? Math.round((effectiveSlots * 60 * 0.85) / avgJudgeSec) : 0;

  // Scale down safe capacity if DB or Arena CPU/RAM is close to saturation.
  const dbFactor = !input.dbOk ? 0 : Math.max(0.15, (100 - Math.max(0, input.dbPoolPct - 50) * 1.4) / 100);
  const cpuFactor = Math.max(0.15, (100 - Math.max(0, input.arenaCpuPct - 55) * 1.6) / 100);
  const ramFactor = Math.max(0.15, (100 - Math.max(0, input.arenaRamPct - 65) * 1.8) / 100);

  const safeSubsPerMin =
    input.judgeBackend === "domjudge"
      ? Math.max(0, Math.round(120 * Math.min(dbFactor, cpuFactor, ramFactor)))
      : Math.max(0, Math.round(workerSafeSubsPerMin * Math.min(dbFactor, cpuFactor, ramFactor)));

  const workerUtilPct =
    input.totalOnlineSlots > 0 ? clampPct((input.activeSlots / input.totalOnlineSlots) * 100) : 0;

  // Identify dominant bottleneck across DB, workers, RAM, CPU, and queue
  let limitingFactor: TopologyLimitingFactor = "none";
  let limitingLabel = "Balanced headroom";
  let maxPressure = Math.max(workerUtilPct, input.arenaCpuPct, input.arenaRamPct, input.dbPoolPct);

  if (!input.dbOk) {
    limitingFactor = "database_pool";
    limitingLabel = "Postgres database offline";
    maxPressure = 100;
  } else if (input.dbPoolPct >= 80) {
    limitingFactor = "database_pool";
    limitingLabel = "Postgres pool";
  } else if (input.judgeBackend !== "domjudge" && effectiveSlots === 0) {
    limitingFactor = "official_workers";
    limitingLabel = "No contest-capable workers";
    maxPressure = 100;
  } else if (input.arenaRamPct >= 82 && input.arenaRamPct >= input.arenaCpuPct) {
    limitingFactor = "arena_memory";
    limitingLabel = "Arena memory";
  } else if (input.arenaCpuPct >= 80) {
    limitingFactor = "arena_cpu";
    limitingLabel = "Arena CPU";
  } else if (input.pendingTotal >= 10 && workerUtilPct >= 75) {
    limitingFactor = "queue_backlog";
    limitingLabel = "Judge queue backlog";
  } else if (
    input.judgeBackend !== "domjudge" &&
    workerUtilPct >= Math.max(input.arenaCpuPct, input.arenaRamPct, input.dbPoolPct) &&
    workerUtilPct > 0
  ) {
    limitingFactor = input.referenceOnlineCount === 0 ? "reference_workers" : "official_workers";
    limitingLabel = input.referenceOnlineCount === 0 ? "Reference workers" : "Official workers";
  } else if (input.dbPoolPct >= Math.max(input.arenaCpuPct, input.arenaRamPct) && input.dbPoolPct >= 40) {
    limitingFactor = "database_pool";
    limitingLabel = "Postgres pool";
  } else if (input.arenaRamPct >= input.arenaCpuPct && input.arenaRamPct >= 40) {
    limitingFactor = "arena_memory";
    limitingLabel = "Arena memory";
  } else if (input.arenaCpuPct >= 40) {
    limitingFactor = "arena_cpu";
    limitingLabel = "Arena CPU";
  } else if (input.judgeBackend !== "domjudge") {
    limitingFactor = "official_workers";
    limitingLabel = "Official workers";
  }

  const headroomPct = clampPct(100 - maxPressure);
  const status: TopologyTone =
    !input.dbOk || (input.judgeBackend !== "domjudge" && effectiveSlots === 0)
      ? "danger"
      : classifyLoadTone(maxPressure);

  const drainRatePerSec =
    effectiveSlots > 0 ? Math.max(0.1, effectiveSlots / avgJudgeSec) : 0;
  const estimatedDrainSec: number | null =
    input.pendingTotal <= 0
      ? 0
      : drainRatePerSec > 0
        ? Math.ceil(input.pendingTotal / drainRatePerSec)
        : null;

  const whatIfAddLaptopSlots = 4;
  const nextSlots = effectiveSlots + whatIfAddLaptopSlots;
  const nextWorkerSafe = Math.round((nextSlots * 60 * 0.85) / avgJudgeSec);
  const whatIfSubsPerMin =
    input.judgeBackend === "domjudge"
      ? safeSubsPerMin
      : Math.max(safeSubsPerMin, Math.round(nextWorkerSafe * Math.min(dbFactor, cpuFactor, ramFactor)));

  const whatIfSummary =
    input.judgeBackend === "domjudge"
      ? `Limiting factor: ${limitingLabel}. Safe throughput is ~${safeSubsPerMin} subs/min on DOMjudge.`
      : effectiveSlots === 0
        ? `No contest-capable native workers online. Connecting 1 laptop with ${whatIfAddLaptopSlots} slots enables ~${whatIfSubsPerMin} subs/min.`
        : `Limiting factor: ${limitingLabel} (${maxPressure}%). Adding 1 laptop with ${whatIfAddLaptopSlots} slots raises safe capacity from ~${safeSubsPerMin} → ~${whatIfSubsPerMin} subs/min.`;

  return {
    status,
    headroomPct,
    safeSubsPerMin,
    currentSubsPerMin: Math.round(input.currentSubsPerMin),
    limitingFactor,
    limitingLabel,
    estimatedDrainSec,
    whatIfAddLaptopSlots,
    whatIfSubsPerMin,
    whatIfSummary,
  };
}

/**
 * Produces at most 3 prioritized deterministic recommendations for the bottom Suggestions tray.
 * When everything is healthy, returns a single calm green chip.
 */
export function buildTopologySuggestions(input: {
  judgeBackend: "domjudge" | "native" | "shadow";
  contestStatus: string;
  protectionMode: boolean;
  workerUtilPct: number;
  contestCapableSlots: number;
  referenceOnlineCount: number;
  onlineWorkerCount: number;
  pendingTotal: number;
  arenaCpuPct: number;
  arenaRamPct: number;
  sseTotal: number;
  dbOk: boolean;
  dbPoolPct: number;
  avgCasHitPct: number | null;
  p2pWorkerCount: number;
  peers: ReadonlyArray<{ nodeId: string; name: string; health: ClusterPeerHealthStatus; eventLag: number }>;
  headroomPct: number;
}): TopologySuggestion[] {
  const tips: TopologySuggestion[] = [];

  if (!input.dbOk || input.dbPoolPct >= 85) {
    tips.push({
      id: "db-saturation",
      severity: "danger",
      title: !input.dbOk
        ? "Postgres database probe failed"
        : `Postgres pool at ${input.dbPoolPct}% — approaching connection limit`,
      detail: !input.dbOk
        ? "Check database health and network connectivity before accepting new submissions."
        : "Enable Contest Protection Mode or reduce background staff polling to preserve pool headroom.",
      targetNodeId: "db",
      ...(input.protectionMode
        ? { action: "inspect_node" as const, actionLabel: "Inspect DB" }
        : { action: "toggle_protection" as const, actionLabel: "Enable Protection Mode" }),
    });
  }

  if (
    input.judgeBackend !== "domjudge" &&
    (input.contestCapableSlots === 0 || input.workerUtilPct >= 80 || input.pendingTotal >= 5)
  ) {
    const isZero = input.contestCapableSlots === 0;
    tips.push({
      id: "worker-capacity",
      severity: isZero || input.workerUtilPct >= 85 || input.pendingTotal >= 15 ? "danger" : "warn",
      title: isZero
        ? "No contest-capable judge workers online — connect an Official or Reference worker"
        : `Workers at ${input.workerUtilPct}% (${input.pendingTotal} queued) — add an extra laptop worker`,
      detail: isZero
        ? "Mint a worker token and start pxl-worker in the official or reference pool to begin judging."
        : "Adding another 4-slot laptop expands burst headroom and drains the queue faster.",
      targetNodeId: isZero ? "queue" : "workers-group",
      action: "open_join_worker",
      actionLabel: "Worker Join Command",
    });
  }

  const arenaPressure = Math.max(input.arenaCpuPct, input.arenaRamPct);
  if (!input.protectionMode && (arenaPressure >= 80 || input.sseTotal >= 200)) {
    tips.push({
      id: "arena-protection",
      severity: arenaPressure >= 85 ? "danger" : "warn",
      title: `Arena at ${arenaPressure}% with ${input.sseTotal} live SSE clients — enable Contest Protection Mode`,
      detail: "Protection Mode sheds non-essential IDE/spectator load to keep official submissions fast.",
      targetNodeId: "arena",
      action: "toggle_protection",
      actionLabel: "Enable Protection Mode",
    });
  }

  if (
    input.judgeBackend !== "domjudge" &&
    input.onlineWorkerCount >= 2 &&
    input.avgCasHitPct !== null &&
    input.avgCasHitPct < 60
  ) {
    tips.push({
      id: "cas-cache-low",
      severity: input.avgCasHitPct < 40 ? "danger" : "warn",
      title: `CAS cache readiness is ${input.avgCasHitPct}% — run a LAN cas-proxy or enable --peer-site P2P`,
      detail:
        input.p2pWorkerCount < input.onlineWorkerCount
          ? "Sharing testcases over LAN P2P or cas-proxy avoids re-downloading archives from Cloud."
          : "Prewarm contest problem packs so workers avoid cold testcase fetches on first submit.",
      targetNodeId: "cas",
      action: "inspect_node",
      actionLabel: "Inspect Cache",
    });
  }

  if (
    input.judgeBackend !== "domjudge" &&
    input.contestCapableSlots > 0 &&
    input.referenceOnlineCount === 0
  ) {
    tips.push({
      id: "missing-reference-worker",
      severity: "warn",
      title: "No Reference worker online — add one for consistent borderline timing",
      detail: "Borderline TLE/AC solutions are verified on Reference pool hardware for fair results.",
      targetNodeId: "workers-group",
      action: "open_join_worker",
      actionLabel: "Add Reference Worker",
    });
  }

  // Check offline peers before lagging peers so disconnected mirrors with historical lag show offline.
  const offlinePeer = input.peers.find((p) => p.health === "offline");
  const laggingPeer = input.peers.find(
    (p) => p.health !== "offline" && p.health !== "revoked" && (p.health === "lagging" || p.eventLag > 0),
  );
  if (offlinePeer) {
    tips.push({
      id: "lan-peer-offline",
      severity: "warn",
      title: `LAN mirror "${offlinePeer.name}" is offline`,
      detail: "Cloud judging continues normally; reconnect LAN Arena before campus failover drills.",
      targetNodeId: `peer:${offlinePeer.nodeId}`,
      action: "inspect_node",
      actionLabel: "Inspect Peer",
    });
  } else if (laggingPeer) {
    tips.push({
      id: "lan-peer-lagging",
      severity: laggingPeer.eventLag >= 25 ? "danger" : "warn",
      title: `LAN mirror "${laggingPeer.name}" lagging by ${laggingPeer.eventLag} events`,
      detail: "Check campus uplink bandwidth or inspect cluster-sync daemon logs.",
      targetNodeId: `peer:${laggingPeer.nodeId}`,
      action: "inspect_node",
      actionLabel: "Inspect Peer",
    });
  } else if (input.peers.length === 0 && input.contestStatus !== "ended") {
    tips.push({
      id: "no-lan-mirror",
      severity: "warn",
      title: "No LAN mirror connected — running Cloud-only",
      detail: "Connect a campus LAN mirror in Cluster Topology below for ISP blackout resilience.",
      targetNodeId: "lan-zone",
      action: "inspect_node",
      actionLabel: "Inspect Failover",
    });
  }

  if (tips.length === 0) {
    return [
      {
        id: "all-healthy",
        severity: "ok",
        title: `All systems healthy · ${input.headroomPct}% headroom`,
        detail: "Workers, database pool, and Arena resources are operating comfortably within safe limits.",
        targetNodeId: "arena",
      },
    ];
  }

  return tips.slice(0, 3);
}

/**
 * Projects a full topology snapshot down to contest-scoped peers when the viewer lacks global
 * `icpc.manage` permission, recomputing peer counts and suggestions without duplicating DB load.
 */
export function projectTopologySnapshotForScope(
  fullSnapshot: TopologySnapshot,
  contestId: string,
  includeGlobalPeers: boolean,
): TopologySnapshot {
  if (includeGlobalPeers) return fullSnapshot;

  const scopedPeers = fullSnapshot.cluster.peers.filter((p) => p.scopedContestId === contestId);
  const scopedOnlinePeerCount = scopedPeers.filter(
    (p) => p.health === "online" || p.health === "lagging",
  ).length;
  const scopedSuggestions = buildTopologySuggestions({
    judgeBackend: fullSnapshot.judgeBackend,
    contestStatus: fullSnapshot.contestStatus,
    protectionMode: fullSnapshot.protectionMode,
    workerUtilPct: fullSnapshot.fleet.utilizationPct,
    contestCapableSlots: fullSnapshot.fleet.contestCapableSlots,
    referenceOnlineCount: fullSnapshot.fleet.referenceOnlineCount,
    onlineWorkerCount: fullSnapshot.fleet.onlineCount,
    pendingTotal: fullSnapshot.queue.pendingTotal,
    arenaCpuPct: fullSnapshot.arena.cpuPct,
    arenaRamPct: fullSnapshot.arena.ramPct,
    sseTotal: fullSnapshot.traffic.sseTotal,
    dbOk: fullSnapshot.database.ok,
    dbPoolPct: fullSnapshot.database.poolPct,
    avgCasHitPct: fullSnapshot.fleet.avgCasHitPct,
    p2pWorkerCount: fullSnapshot.fleet.p2pWorkerCount,
    peers: scopedPeers,
    headroomPct: fullSnapshot.capacity.headroomPct,
  });

  return {
    ...fullSnapshot,
    cluster: {
      ...fullSnapshot.cluster,
      onlinePeerCount: scopedOnlinePeerCount,
      peers: scopedPeers,
    },
    suggestions: scopedSuggestions,
  };
}

