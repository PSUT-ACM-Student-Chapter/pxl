// Pure unified readiness & dependency status rules for ICPC 300-team contests (#832).
// Shared by `icpc-preflight.ts`, `ReadinessCheckModal`, `AdminLiveBar`, `AdminControlRoom`,
// `ClusterTopologyPanel`, and `TopologyCanvasPanel`.

import { shouldUseSecureCookies } from "./lan-profile";

export type ReadinessSeverity = "ok" | "warn" | "fail" | "blocked";

export type ReadinessPillarId = "db" | "vps" | "workers" | "lan" | "ide" | "canary";

export type ReadinessCheckItem = {
  id: string;
  pillar: ReadinessPillarId;
  label: string;
  status: ReadinessSeverity;
  value: string;
  detail: string;
  remediation?: string;
};

export type ReadinessPillarSummary = {
  id: ReadinessPillarId;
  label: string;
  status: ReadinessSeverity;
  summary: string;
  failCount: number;
  warnCount: number;
  blockedCount: number;
};

export type DbEngineKind = "postgres" | "pglite" | "unknown";

export type DbEngineTelemetry = {
  engine: DbEngineKind;
  versionLabel: string | null;
  prepareEnabled: boolean;
  dbPoolMax: number;
  activeConnections?: number | null;
  maxConnections?: number | null;
  sharedBuffers?: string | null;
  workMem?: string | null;
  diskFreeGb?: number | null;
  storageWritable?: boolean;
};

export type WorkerReadinessNode = {
  id: string;
  name: string;
  pool: "reference" | "official" | "ide" | "emergency";
  slots: number;
  online: boolean;
  isolationMode?: string | null;
  clockSkewSec?: number | null;
  duplicateTokenFlap?: boolean;
  casWarmPct?: number | null;
};

export type ClusterPeerReadinessNode = {
  nodeId: string;
  label: string;
  status: "online" | "lagging" | "offline";
  lagSec?: number | null;
  lastError?: string | null;
};

export type ContestReadinessSnapshot = {
  generatedAtIso: string;
  overall: ReadinessSeverity;
  dbEngine: DbEngineKind;
  dbEngineLabel: string;
  pillars: ReadinessPillarSummary[];
  checks: ReadinessCheckItem[];
  blockers: ReadinessCheckItem[];
};

const SEVERITY_RANK: Record<ReadinessSeverity, number> = {
  ok: 0,
  warn: 1,
  blocked: 2,
  fail: 3,
};

export function worstSeverity(items: readonly ReadinessSeverity[]): ReadinessSeverity {
  let worst: ReadinessSeverity = "ok";
  for (const s of items) {
    if (SEVERITY_RANK[s] > SEVERITY_RANK[worst]) worst = s;
  }
  return worst;
}

/**
 * Detect PostgreSQL vs PGlite from `SELECT version()` text and environment hints.
 */
export function detectDbEngine(params: {
  versionString?: string | null;
  databaseUrl?: string | null;
  pgliteDataDir?: string | null;
}): { engine: DbEngineKind; label: string } {
  const ver = (params.versionString ?? "").trim();
  const verLower = ver.toLowerCase();
  const urlLower = (params.databaseUrl ?? "").trim().toLowerCase();
  const hasPgliteDir = Boolean(params.pgliteDataDir?.trim());

  if (
    hasPgliteDir ||
    verLower.includes("pglite") ||
    verLower.includes("emscripten") ||
    urlLower.startsWith("pglite://") ||
    urlLower.includes("pglite")
  ) {
    return {
      engine: "pglite",
      label: "PGlite (1-conn · Practice/Small Only)",
    };
  }
  if (verLower.includes("postgresql")) {
    const m = ver.match(/PostgreSQL\s+(\d+(?:\.\d+)?)/i);
    return {
      engine: "postgres",
      label: m ? `PostgreSQL ${m[1]}` : "PostgreSQL",
    };
  }
  if (urlLower.startsWith("postgres://") || urlLower.startsWith("postgresql://")) {
    return { engine: "postgres", label: "PostgreSQL" };
  }
  return { engine: "unknown", label: "Unknown DB" };
}

/**
 * Evaluate Database & Storage readiness (#832 / #640):
 * - PGlite <= 30 teams -> WARN
 * - PGlite > 30 teams OR prepare=true on PGlite OR DATABASE_POOL_MAX > 1 on PGlite -> hard FAIL blocker
 * - Postgres pool utilization, max_connections, and disk/staging headroom
 */
export function evaluateDbReadiness(
  db: DbEngineTelemetry,
  enrolledTeams: number,
): ReadinessCheckItem[] {
  const checks: ReadinessCheckItem[] = [];

  if (db.engine === "pglite") {
    const tooManyTeams = enrolledTeams > 30;
    const badPrepare = db.prepareEnabled;
    const badPool = db.dbPoolMax > 1;
    const hardFail = tooManyTeams || badPrepare || badPool;
    const reasons: string[] = [];
    if (tooManyTeams) reasons.push(`${enrolledTeams} enrolled teams exceeds PGlite's 30-team ceiling`);
    if (badPrepare) reasons.push("DATABASE_PREPARE is enabled (PGlite requires DATABASE_PREPARE=false)");
    if (badPool) reasons.push(`DATABASE_POOL_MAX=${db.dbPoolMax} (> 1 mixes replies on PGlite)`);

    checks.push({
      id: "db-engine",
      pillar: "db",
      label: "Database Engine",
      status: hardFail ? "fail" : "warn",
      value: "DB Engine: PGlite (1-conn · Practice/Small Only)",
      detail: hardFail
        ? `Launch blocker: ${reasons.join("; ")}. Parallel judge polling and submissions serialize on 1 connection regardless of DATABASE_POOL_MAX.`
        : `PGlite single-connection engine (${enrolledTeams} teams). Safe for small practice only.`,
      remediation:
        "Switch to Docker PostgreSQL 16, Portable Native PostgreSQL 16, or pass --database-url before running a live contest.",
    });
  } else if (db.engine === "unknown") {
    checks.push({
      id: "db-engine",
      pillar: "db",
      label: "Database Engine",
      status: "warn",
      value: "DB Engine: Unknown",
      detail: "Could not verify PostgreSQL vs PGlite engine version.",
      remediation: "Verify DATABASE_URL points to PostgreSQL 16 and the DB role can run SELECT version().",
    });
  } else {
    const pgMeta = [
      db.maxConnections ? `max_conn=${db.maxConnections}` : null,
      db.sharedBuffers ? `shared_buffers=${db.sharedBuffers}` : null,
      db.workMem ? `work_mem=${db.workMem}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    const poolPct =
      db.activeConnections != null && db.dbPoolMax > 0
        ? Math.round((db.activeConnections / db.dbPoolMax) * 100)
        : null;
    const lowPoolFor300 = enrolledTeams >= 100 && db.dbPoolMax < 30;
    const saturated = poolPct !== null && poolPct >= 85;

    checks.push({
      id: "db-engine",
      pillar: "db",
      label: "Database Engine",
      status: saturated ? "fail" : lowPoolFor300 ? "warn" : "ok",
      value: `DB Engine: ${db.versionLabel ?? "PostgreSQL"} · Pool ${db.activeConnections ?? "?"}/${db.dbPoolMax}`,
      detail: saturated
        ? `Pool saturation ${poolPct}% (${db.activeConnections}/${db.dbPoolMax}).${pgMeta ? ` ${pgMeta}` : ""}`
        : lowPoolFor300
          ? `DATABASE_POOL_MAX=${db.dbPoolMax} is low for ${enrolledTeams} teams (recommended >= 35).${pgMeta ? ` ${pgMeta}` : ""}`
          : pgMeta || "PostgreSQL connection pool healthy.",
      remediation: lowPoolFor300
        ? "Set DATABASE_POOL_MAX=40 in environment settings."
        : undefined,
    });
  }

  if (db.storageWritable === false || (db.diskFreeGb != null && db.diskFreeGb < 2)) {
    checks.push({
      id: "db-storage",
      pillar: "db",
      label: "Storage & Disk Space",
      status: "fail",
      value: db.storageWritable === false ? "Unwritable" : `${db.diskFreeGb} GB free`,
      detail:
        db.storageWritable === false
          ? "Contest staging storage directory is not writable."
          : `Critically low free disk space (${db.diskFreeGb} GB free).`,
      remediation: "Point staging/CAS storage off-USB to a writable local SSD volume with >= 10 GB free.",
    });
  } else if (db.diskFreeGb != null && db.diskFreeGb < 10) {
    checks.push({
      id: "db-storage",
      pillar: "db",
      label: "Storage & Disk Space",
      status: "warn",
      value: `${db.diskFreeGb} GB free`,
      detail: "Disk space below 10 GB recommended headroom for CAS + submissions.",
    });
  }

  return checks;
}

/**
 * Evaluate Runtime & VPS Headroom (#832).
 */
export function evaluateVpsReadiness(params: {
  enrolledTeams: number;
  ulimitNofile: number | null;
  somaxconn: number | null;
  eventLoopLagMs?: number | null;
  sseListeners?: number | null;
  sseCap?: number | null;
  scalingPreset?: string | null;
  ideGlobalRunsPerHour: number;
  recommendedIdeRunsPerHour: number;
}): ReadinessCheckItem[] {
  const checks: ReadinessCheckItem[] = [];

  if (params.eventLoopLagMs != null) {
    checks.push({
      id: "vps-event-loop",
      pillar: "vps",
      label: "Node Event Loop Lag",
      status: params.eventLoopLagMs >= 200 ? "fail" : params.eventLoopLagMs >= 60 ? "warn" : "ok",
      value: `${params.eventLoopLagMs} ms`,
      detail:
        params.eventLoopLagMs >= 200
          ? "Severe event-loop stall — check heavy sync queries or CPU contention."
          : params.eventLoopLagMs >= 60
            ? "Elevated event-loop lag under current load."
            : "Responsive event loop.",
    });
  }

  if (params.sseListeners != null && params.sseCap != null && params.sseCap > 0) {
    const pct = Math.round((params.sseListeners / params.sseCap) * 100);
    checks.push({
      id: "vps-sse-cap",
      pillar: "vps",
      label: "SSE Listener Headroom",
      status: pct >= 95 ? "fail" : pct >= 80 ? "warn" : "ok",
      value: `${params.sseListeners}/${params.sseCap} (${pct}%)`,
      detail:
        pct >= 95
          ? "SSE listener cap nearly exhausted — new contestants will fall back to polling."
          : "Concurrent SSE headroom healthy.",
    });
  }

  const preset = (params.scalingPreset ?? "").toLowerCase();
  if (params.enrolledTeams >= 100 && preset === "standard") {
    checks.push({
      id: "vps-scaling-preset",
      pillar: "vps",
      label: "Scaling Preset vs Roster",
      status: params.enrolledTeams >= 200 ? "fail" : "warn",
      value: `standard (${params.enrolledTeams} teams)`,
      detail: `Contest has ${params.enrolledTeams} teams while using the 'standard' scaling preset.`,
      remediation: "Switch to the Large / 300-Team Contest preset in Scaling Settings.",
    });
  }

  const minIdeCap = Math.max(params.recommendedIdeRunsPerHour, params.enrolledTeams * 40);
  if (params.enrolledTeams > 0 && params.ideGlobalRunsPerHour < minIdeCap) {
    checks.push({
      id: "ide-run-cap-readiness",
      pillar: "ide",
      label: "IDE Global Run Cap",
      status: "warn",
      value: `${params.ideGlobalRunsPerHour.toLocaleString()}/hr`,
      detail: `Recommended >= ${minIdeCap.toLocaleString()}/hr for ${params.enrolledTeams} teams (~40 runs/team/hr).`,
      remediation: "Raise ideGlobalRunsPerHour in Scaling Settings or enable Large preset.",
    });
  }

  return checks;
}

/**
 * Evaluate Network, Plain-HTTP Secure Cookie Mismatch, and Campus LAN Cluster Peers (#832).
 */
export function evaluateNetworkReadiness(params: {
  env?: Record<string, string | undefined>;
  peers: readonly ClusterPeerReadinessNode[];
}): ReadinessCheckItem[] {
  const checks: ReadinessCheckItem[] = [];
  const env = params.env ?? process.env;
  const siteUrl = (env.NEXT_PUBLIC_SITE_URL ?? "").trim().toLowerCase();
  const secureCookies = shouldUseSecureCookies(env);

  if (siteUrl.startsWith("http://") && secureCookies) {
    checks.push({
      id: "lan-http-cookie",
      pillar: "lan",
      label: "HTTP Cookie Compatibility",
      status: "fail",
      value: "Secure cookie on plain HTTP",
      detail:
        "NEXT_PUBLIC_SITE_URL uses http:// while session cookies require HTTPS (Secure=true), causing silent login loops on LAN browsers.",
      remediation: "Set ARENA_PROFILE=lan-contest and ALLOW_INSECURE_LAN_COOKIES=1, or serve over HTTPS.",
    });
  }

  const blockedPeers = params.peers.filter((p) => p.status === "offline");
  const laggingPeers = params.peers.filter((p) => p.status === "lagging");
  if (blockedPeers.length > 0) {
    checks.push({
      id: "lan-peers",
      pillar: "lan",
      label: "Cluster / LAN Peers",
      status: "blocked",
      value: `${blockedPeers.length} unreachable`,
      detail: blockedPeers
        .map((p) => `${p.label}: ${p.lastError || "Blocked (Firewall/VLAN/DNS) or cluster-sync down"}`)
        .join(" · "),
      remediation: "Verify campus VLAN routing, firewall rules, and cluster-sync heartbeat.",
    });
  } else if (laggingPeers.length > 0) {
    checks.push({
      id: "lan-peers",
      pillar: "lan",
      label: "Cluster / LAN Peers",
      status: "warn",
      value: `${laggingPeers.length} lagging`,
      detail: laggingPeers
        .map((p) => `${p.label} lagging ${p.lagSec != null ? `(${p.lagSec}s)` : ""}`.trim())
        .join(" · "),
    });
  } else if (params.peers.length > 0) {
    checks.push({
      id: "lan-peers",
      pillar: "lan",
      label: "Cluster / LAN Peers",
      status: "ok",
      value: `${params.peers.length}/${params.peers.length} online`,
      detail: "All cluster peers synced and reachable.",
    });
  }

  return checks;
}

/**
 * Evaluate Worker Fleet, Sandbox Isolation (`process_dev` vs `isolate`), Clock Skew,
 * Duplicate-Token Flapping, and `JUDGE_ERROR` Poison-Pill Rate (#832).
 */
export function evaluateWorkerReadiness(params: {
  workers: readonly WorkerReadinessNode[];
  enrolledTeams: number;
  recentJudgeErrorCount?: number;
  recentTotalVerdicts?: number;
}): ReadinessCheckItem[] {
  const checks: ReadinessCheckItem[] = [];
  const online = params.workers.filter((w) => w.online);
  const contestOnline = online.filter((w) => w.pool === "official" || w.pool === "reference");
  const contestSlots = contestOnline.reduce((sum, w) => sum + Math.max(1, w.slots), 0);

  checks.push({
    id: "workers-fleet",
    pillar: "workers",
    label: "Native Worker Fleet",
    status: contestSlots === 0 ? "fail" : contestSlots < 8 && params.enrolledTeams >= 60 ? "warn" : "ok",
    value: `${online.length} online · ${contestSlots} judging slots`,
    detail:
      contestSlots === 0
        ? "No online official/reference judging workers connected."
        : "Judging workers connected and reporting heartbeats.",
  });

  const devWorkers = online.filter(
    (w) =>
      (w.pool === "official" || w.pool === "reference" || w.pool === "ide") &&
      w.isolationMode &&
      !w.isolationMode.includes("isolate"),
  );
  if (devWorkers.length > 0) {
    checks.push({
      id: "workers-isolation",
      pillar: "workers",
      label: "Worker Sandbox Isolation",
      status: params.enrolledTeams > 30 ? "fail" : "warn",
      value: `${devWorkers.length} running process_dev`,
      detail: `Unisolated process_dev mode detected on: ${devWorkers.map((w) => w.name).join(", ")}.`,
      remediation: "Install ioi/isolate (Linux / WSL2) before running a live contest.",
    });
  }

  const skewedFail = online.filter((w) => w.clockSkewSec != null && Math.abs(w.clockSkewSec) > 60);
  const skewedWarn = online.filter(
    (w) => w.clockSkewSec != null && Math.abs(w.clockSkewSec) > 10 && Math.abs(w.clockSkewSec) <= 60,
  );
  if (skewedFail.length > 0) {
    checks.push({
      id: "workers-clock-skew",
      pillar: "workers",
      label: "Worker Clock Skew",
      status: "fail",
      value: `>60s skew (${skewedFail.length})`,
      detail: skewedFail.map((w) => `${w.name} (${w.clockSkewSec}s)`).join(", "),
      remediation: "Sync system clocks via NTP/chrony on affected worker hosts.",
    });
  } else if (skewedWarn.length > 0) {
    checks.push({
      id: "workers-clock-skew",
      pillar: "workers",
      label: "Worker Clock Skew",
      status: "warn",
      value: `>10s skew (${skewedWarn.length})`,
      detail: skewedWarn.map((w) => `${w.name} (${w.clockSkewSec}s)`).join(", "),
    });
  }

  const flapping = online.filter((w) => w.duplicateTokenFlap);
  if (flapping.length > 0) {
    checks.push({
      id: "workers-dup-token",
      pillar: "workers",
      label: "Duplicate Worker Token",
      status: "fail",
      value: `${flapping.length} flapping`,
      detail: `Multiple hostnames/IPs are sharing a worker token: ${flapping.map((w) => w.name).join(", ")}.`,
      remediation: "Issue a unique worker token per physical host in Admin Studio → Workers.",
    });
  }

  const totalV = params.recentTotalVerdicts ?? 0;
  const jeCount = params.recentJudgeErrorCount ?? 0;
  if (totalV >= 5 && jeCount > 0) {
    const jeRatePct = Math.round((jeCount / totalV) * 100);
    if (jeRatePct > 5) {
      checks.push({
        id: "workers-judge-error-rate",
        pillar: "workers",
        label: "JUDGE_ERROR Poison-Pill Rate",
        status: jeRatePct > 15 ? "fail" : "warn",
        value: `${jeRatePct}% (${jeCount}/${totalV})`,
        detail: "Elevated JUDGE_ERROR rate in recent judgements — inspect worker logs and CAS packages.",
      });
    }
  }

  return checks;
}

const PILLAR_LABELS: Record<ReadinessPillarId, string> = {
  db: "DB",
  vps: "VPS",
  workers: "Workers",
  lan: "LAN",
  ide: "IDE",
  canary: "Canary",
};

const PILLAR_ORDER: readonly ReadinessPillarId[] = ["db", "vps", "workers", "lan", "ide", "canary"];

export function summarizeReadinessPillars(
  checks: readonly ReadinessCheckItem[],
): ReadinessPillarSummary[] {
  return PILLAR_ORDER.map((id) => {
    const group = checks.filter((c) => c.pillar === id);
    const status = worstSeverity(group.map((c) => c.status));
    const failCount = group.filter((c) => c.status === "fail").length;
    const warnCount = group.filter((c) => c.status === "warn").length;
    const blockedCount = group.filter((c) => c.status === "blocked").length;
    const worstItem =
      group.find((c) => c.status === "fail") ??
      group.find((c) => c.status === "blocked") ??
      group.find((c) => c.status === "warn") ??
      group[0];

    return {
      id,
      label: PILLAR_LABELS[id],
      status,
      summary: worstItem ? worstItem.value : "OK",
      failCount,
      warnCount,
      blockedCount,
    };
  });
}

export function buildContestReadinessSnapshot(params: {
  dbEngine: DbEngineKind;
  dbEngineLabel: string;
  checks: ReadinessCheckItem[];
}): ContestReadinessSnapshot {
  const pillars = summarizeReadinessPillars(params.checks);
  const overall = worstSeverity(params.checks.map((c) => c.status));
  const blockers = params.checks.filter((c) => c.status === "fail" || c.status === "blocked");
  return {
    generatedAtIso: new Date().toISOString(),
    overall,
    dbEngine: params.dbEngine,
    dbEngineLabel: params.dbEngineLabel,
    pillars,
    checks: params.checks,
    blockers,
  };
}
