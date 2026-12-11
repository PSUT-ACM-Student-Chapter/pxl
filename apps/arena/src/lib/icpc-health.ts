// Pure ICPC subsystem health evaluator (used by /api/health/icpc and unit tests).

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

export type IcpcHealthInput = {
  dbOk: boolean;
  domjudgeConfigured: boolean;
  domjudgeReachable: boolean;
  domjudgeVersion?: string;
  activeJudgehosts: number;
  totalJudgehosts: number;
  storageWritable: boolean;
  chunkStagingWritable: boolean;
  chunkStagingUsedBytes: number;
  chunkStagingQuotaBytes: number;
  runningContests: number;
  runningDomjudgeContests: number;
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
    };
    storage: { ok: boolean; status: "ok" | "unwritable" };
    chunkStaging: {
      ok: boolean;
      status: "ok" | "high" | "unwritable";
      usedMb: number;
      quotaMb: number;
    };
  };
  contests: {
    running: number;
    runningWithDomjudge: number;
  };
};

export function evaluateIcpcHealth(input: IcpcHealthInput): IcpcHealthReport {
  const db = { ok: input.dbOk };

  let domjudge: IcpcHealthReport["checks"]["domjudge"];
  if (!input.domjudgeConfigured) {
    domjudge = {
      ok: input.runningDomjudgeContests === 0,
      status: "unconfigured",
      activeJudgehosts: 0,
      totalJudgehosts: 0,
    };
  } else if (!input.domjudgeReachable) {
    domjudge = {
      ok: false,
      status: "down",
      activeJudgehosts: 0,
      totalJudgehosts: 0,
    };
  } else if (input.activeJudgehosts <= 0) {
    domjudge = {
      ok: input.runningDomjudgeContests === 0,
      status: "no_judgehosts",
      version: input.domjudgeVersion,
      activeJudgehosts: 0,
      totalJudgehosts: input.totalJudgehosts,
    };
  } else {
    domjudge = {
      ok: true,
      status: "ok",
      version: input.domjudgeVersion,
      activeJudgehosts: input.activeJudgehosts,
      totalJudgehosts: input.totalJudgehosts,
    };
  }

  const storage: IcpcHealthReport["checks"]["storage"] = {
    ok: input.storageWritable,
    status: input.storageWritable ? "ok" : "unwritable",
  };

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
    !chunkStaging.ok ||
    domjudge.status === "down" ||
    (input.runningDomjudgeContests > 0 && !domjudge.ok);

  const isDegraded =
    !isDown && (domjudge.status === "no_judgehosts" || chunkStaging.status === "high");

  const status: IcpcHealthReport["status"] = isDown ? "down" : isDegraded ? "degraded" : "ok";

  return {
    ok: status !== "down",
    status,
    checkedAt: input.checkedAtIso ?? new Date().toISOString(),
    checks: { db, domjudge, storage, chunkStaging },
    contests: {
      running: input.runningContests,
      runningWithDomjudge: input.runningDomjudgeContests,
    },
  };
}
