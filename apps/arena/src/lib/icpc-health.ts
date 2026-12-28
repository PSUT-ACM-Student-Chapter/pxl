// Pure ICPC subsystem health evaluator (used by /api/health/icpc and unit tests).
import type { IcpcRuntimeCacheTelemetry } from "./icpc-runtime-cache";

export type JudgehostSummaryInput = {
  hostname?: string | null;
  enabled?: boolean;
  active?: boolean;
  hidden?: boolean;
  polltime?: number | string | null;
};

const DOMJUDGE_DUMMY_HOSTNAMES = new Set(["example-judgehost1"]);

export type NormalizedJudgehost = {
  hostname: string;
  enabled: boolean;
  polltime: number | null;
  online: boolean;
};

/**
 * Filter out hidden hosts and DOMjudge's built-in unpolled fixture (`example-judgehost1`)
 * and compute normalized enabled/online status for each real judgehost.
 */
export function listRealJudgehosts(
  hosts: readonly JudgehostSummaryInput[],
  nowSec = Date.now() / 1000,
): NormalizedJudgehost[] {
  const result: NormalizedJudgehost[] = [];
  for (const h of hosts) {
    if (h.hidden) continue;
    const pollSec = h.polltime == null || h.polltime === "" ? null : Number(h.polltime);
    const hasPolled = pollSec !== null && Number.isFinite(pollSec) && pollSec > 0;
    const rawName = h.hostname?.trim() ?? "";
    if (!hasPolled && DOMJUDGE_DUMMY_HOSTNAMES.has(rawName.toLowerCase())) continue;
    const enabled = Boolean(h.enabled ?? h.active);
    const online = enabled && hasPolled && nowSec - pollSec < 120;
    result.push({
      hostname: rawName || "unknown",
      enabled,
      polltime: hasPolled ? pollSec : null,
      online,
    });
  }
  return result;
}

/**
 * Count active vs. total real judgehosts returned by DOMjudge's `/judgehosts`.
 * Ignores explicitly hidden hosts and DOMjudge's built-in unpolled fixture
 * (`example-judgehost1`) while keeping real offline/disabled hosts in `total`.
 */
export function countJudgehosts(
  hosts: readonly JudgehostSummaryInput[],
  nowSec = Date.now() / 1000,
): { active: number; total: number } {
  const real = listRealJudgehosts(hosts, nowSec);
  return {
    active: real.filter((h) => h.online).length,
    total: real.length,
  };
}

export type ProcessResources = {
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  uptimeSec: number;
  loadAvg1m: number | null;
};

export type IcpcHealthInput = {
  dbOk: boolean;
  domjudgeConfigured: boolean;
  domjudgeReachable: boolean;
  domjudgeVersion?: string;
  activeJudgehosts: number;
  totalJudgehosts: number;
  judgehosts?: NormalizedJudgehost[];
  storageWritable: boolean;
  diskFreeBytes?: number | null;
  diskTotalBytes?: number | null;
  chunkStagingWritable: boolean;
  chunkStagingUsedBytes: number;
  chunkStagingQuotaBytes: number;
  runningContests: number;
  runningDomjudgeContests: number;
  resources?: ProcessResources;
  caches?: IcpcRuntimeCacheTelemetry;
  checkedAtIso?: string;
};

export type IcpcHealthReport = {
  ok: boolean;
  status: "ok" | "degraded" | "down";
  checkedAt: string;
  checks: {
    db: { ok: boolean };
    domjudge: {
      ok: boolean;
      status: "ok" | "no_judgehosts" | "down" | "unconfigured";
      version?: string;
      activeJudgehosts: number;
      totalJudgehosts: number;
      judgehosts: NormalizedJudgehost[];
    };
    storage: { ok: boolean; status: "ok" | "unwritable" };
    disk: {
      ok: boolean;
      status: "ok" | "low" | "critical" | "unknown";
      freeGb: number | null;
      totalGb: number | null;
      usedPct: number | null;
    };
    chunkStaging: {
      ok: boolean;
      status: "ok" | "high" | "unwritable";
      usedMb: number;
      quotaMb: number;
    };
  };
  resources?: ProcessResources;
  caches?: IcpcRuntimeCacheTelemetry;
  contests: {
    running: number;
    runningWithDomjudge: number;
  };
};

const GB = 1024 * 1024 * 1024;

export type DiskHealthCheck = {
  ok: boolean;
  status: "ok" | "low" | "critical" | "unknown";
  freeGb: number | null;
  totalGb: number | null;
  usedPct: number | null;
};

export function evaluateDiskHealth(
  diskFreeBytes: number | null | undefined,
  diskTotalBytes: number | null | undefined,
): DiskHealthCheck {
  if (
    typeof diskFreeBytes === "number" &&
    Number.isFinite(diskFreeBytes) &&
    typeof diskTotalBytes === "number" &&
    Number.isFinite(diskTotalBytes) &&
    diskTotalBytes > 0
  ) {
    const freeGb = Math.round((Math.max(0, diskFreeBytes) / GB) * 10) / 10;
    const totalGb = Math.round((diskTotalBytes / GB) * 10) / 10;
    const usedPct = Math.max(
      0,
      Math.min(100, Math.round(((diskTotalBytes - Math.max(0, diskFreeBytes)) / diskTotalBytes) * 100)),
    );
    if (freeGb < 2 || usedPct >= 95) {
      return { ok: false, status: "critical", freeGb, totalGb, usedPct };
    }
    if (freeGb < 5 || usedPct >= 85) {
      return { ok: true, status: "low", freeGb, totalGb, usedPct };
    }
    return { ok: true, status: "ok", freeGb, totalGb, usedPct };
  }
  return { ok: true, status: "unknown", freeGb: null, totalGb: null, usedPct: null };
}

export function evaluateIcpcHealth(input: IcpcHealthInput): IcpcHealthReport {
  const db = { ok: input.dbOk };
  const judgehosts = input.judgehosts ?? [];

  let domjudge: IcpcHealthReport["checks"]["domjudge"];
  if (!input.domjudgeConfigured) {
    domjudge = {
      ok: input.runningDomjudgeContests === 0,
      status: "unconfigured",
      activeJudgehosts: 0,
      totalJudgehosts: 0,
      judgehosts: [],
    };
  } else if (!input.domjudgeReachable) {
    domjudge = {
      ok: false,
      status: "down",
      activeJudgehosts: 0,
      totalJudgehosts: 0,
      judgehosts: [],
    };
  } else if (input.activeJudgehosts <= 0) {
    domjudge = {
      ok: input.runningDomjudgeContests === 0,
      status: "no_judgehosts",
      version: input.domjudgeVersion,
      activeJudgehosts: 0,
      totalJudgehosts: input.totalJudgehosts,
      judgehosts,
    };
  } else {
    domjudge = {
      ok: true,
      status: "ok",
      version: input.domjudgeVersion,
      activeJudgehosts: input.activeJudgehosts,
      totalJudgehosts: input.totalJudgehosts,
      judgehosts,
    };
  }

  const storage: IcpcHealthReport["checks"]["storage"] = {
    ok: input.storageWritable,
    status: input.storageWritable ? "ok" : "unwritable",
  };

  const disk = evaluateDiskHealth(input.diskFreeBytes, input.diskTotalBytes);

  const quotaMb = Math.max(1, Math.round(input.chunkStagingQuotaBytes / (1024 * 1024)));
  const usedMb = Math.round((Math.max(0, input.chunkStagingUsedBytes) / (1024 * 1024)) * 10) / 10;
  const ratio = input.chunkStagingQuotaBytes > 0 ? input.chunkStagingUsedBytes / input.chunkStagingQuotaBytes : 0;
  const chunkStaging: IcpcHealthReport["checks"]["chunkStaging"] = !input.chunkStagingWritable
    ? { ok: false, status: "unwritable", usedMb, quotaMb }
    : ratio >= 0.85
      ? { ok: true, status: "high", usedMb, quotaMb }
      : { ok: true, status: "ok", usedMb, quotaMb };

  const isDown =
    !db.ok ||
    !storage.ok ||
    !disk.ok ||
    !chunkStaging.ok ||
    domjudge.status === "down" ||
    (input.runningDomjudgeContests > 0 && !domjudge.ok);

  const isDegraded =
    !isDown &&
    (domjudge.status === "no_judgehosts" ||
      chunkStaging.status === "high" ||
      disk.status === "low");

  const status: IcpcHealthReport["status"] = isDown ? "down" : isDegraded ? "degraded" : "ok";

  return {
    ok: status !== "down",
    status,
    checkedAt: input.checkedAtIso ?? new Date().toISOString(),
    checks: { db, domjudge, storage, disk, chunkStaging },
    ...(input.resources ? { resources: input.resources } : {}),
    ...(input.caches ? { caches: input.caches } : {}),
    contests: {
      running: input.runningContests,
      runningWithDomjudge: input.runningDomjudgeContests,
    },
  };
}
