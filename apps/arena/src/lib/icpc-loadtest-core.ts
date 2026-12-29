// Pure, client- & server-safe types, staging safety guard, presets, command builder,
// playbook grader, and report normalizer for the ICPC Staging Load-Test Studio (#783).

import { isDevSite } from "./env";
import type { TopologySnapshot } from "./icpc-topology-rules";

export const LOADTEST_TEAM_USERNAME_PREFIX = "loadtest-team";
export const ICPC_LAB_RELEASES_URL =
  "https://github.com/PSUT-ACM-Student-Chapter/pxl/releases";

const HARD_BLOCKED_PROD_HOSTS = new Set([
  "psutacm.com",
  "www.psutacm.com",
  "arena.psutacm.com",
  "judge.psutacm.com",
]);

function parseHostname(rawUrl: string | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    return new URL(candidate).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return null;
  }
}

export function isBlockedProdHost(rawUrlOrHost: string | undefined): boolean {
  const host = parseHostname(rawUrlOrHost);
  return Boolean(host && HARD_BLOCKED_PROD_HOSTS.has(host));
}

function isLocalOrPrivateHost(host: string): boolean {
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local")
  ) {
    return true;
  }
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

/**
 * Hard safety guard: determines whether Staging Load-Test Studio and its telemetry/control/
 * manifest endpoints may run in this deployment.
 *
 * Production domains (`psutacm.com`, `www.psutacm.com`, `arena.psutacm.com`, `judge.psutacm.com`)
 * are ALWAYS blocked, even if `PXL_ALLOW_LOADTEST=1` or `ARENA_PROFILE=lan-contest` is set.
 */
export function isLoadTestEnvironmentAllowed(
  env: Record<string, string | undefined> = process.env,
  extraOrigins: readonly (string | undefined | null)[] = [],
): boolean {
  const envHosts = [
    parseHostname(env.NEXT_PUBLIC_APP_URL),
    parseHostname(env.APP_URL),
  ].filter((h): h is string => Boolean(h));

  // Extra runtime origins (request Host, X-Forwarded-Host, request.url, baseUrl) can ONLY
  // deny production domains — never grant allow permission (prevents spoofed Host or internal
  // Docker localhost URLs from enabling load testing on production deployments).
  const allDenyCheckHosts = [
    ...envHosts,
    ...extraOrigins.map((o) => parseHostname(o ?? undefined)).filter((h): h is string => Boolean(h)),
  ];

  for (const host of allDenyCheckHosts) {
    if (HARD_BLOCKED_PROD_HOSTS.has(host)) return false;
  }

  const appEnv = env.APP_ENV?.trim().toLowerCase();
  if (appEnv === "production" || appEnv === "prod") return false;

  const profile = env.ARENA_PROFILE?.trim().toLowerCase();
  if (profile === "lan-contest") return true;
  if (isDevSite(env)) return true;

  for (const host of envHosts) {
    if (
      host.startsWith("staging-") ||
      host.startsWith("lab-") ||
      isLocalOrPrivateHost(host)
    ) {
      return true;
    }
  }

  const explicitAllow =
    env.PXL_ALLOW_LOADTEST?.trim() === "1" ||
    env.PXL_ALLOW_LOADTEST?.trim().toLowerCase() === "true";
  if (explicitAllow) return true;
  return env.NODE_ENV !== "production";
}

/**
 * `tools/icpc-lab` intentionally blocks every `*.psutacm.com` hostname in its own safety guard,
 * whereas `pxl-worker loadtest` allows `dev-*.psutacm.com` / `staging-*.psutacm.com` while still
 * blocking `arena.psutacm.com` & `judge.psutacm.com`.
 */
export function checkIcpcLabOriginCompatibility(originUrl: string): {
  compatible: boolean;
  reason?: string;
} {
  const host = parseHostname(originUrl);
  if (!host) {
    return { compatible: false, reason: "Invalid origin URL." };
  }
  if (host === "psutacm.com" || host.endsWith(".psutacm.com")) {
    return {
      compatible: false,
      reason:
        "Standalone icpc-lab blocks all *.psutacm.com hosts as a hard safety guard. Use pxl-worker loadtest CLI for dev/staging *.psutacm.com, or run icpc-lab against localhost / LAN IP.",
    };
  }
  return { compatible: true };
}

export type LoadTestPresetId =
  | "quick_smoke"
  | "steady_regional"
  | "kickoff_300"
  | "freeze_surge_300"
  | "ide_storm"
  | "push_to_break";

export type LoadTestPreset = {
  id: LoadTestPresetId;
  label: string;
  badge: string;
  summary: string;
  teams: number;
  durationSec: number;
  pollIntervalSec: number;
  submitsPerMin: number;
  ideRunsPerMin: number;
  fetchPdf: boolean;
  hiddenTabFraction: number;
  recommendedArena: {
    contestDayMode: boolean;
    scalingPreset: "standard" | "large";
    protectionMode: boolean;
  };
};

export const LOADTEST_PRESETS: readonly LoadTestPreset[] = [
  {
    id: "quick_smoke",
    label: "Quick Smoke",
    badge: "30 teams",
    summary: "Fast 1-minute sanity check of login, SSE, ETag 304 cache hits, and native judging.",
    teams: 30,
    durationSec: 60,
    pollIntervalSec: 10,
    submitsPerMin: 20,
    ideRunsPerMin: 15,
    fetchPdf: true,
    hiddenTabFraction: 0.2,
    recommendedArena: {
      contestDayMode: false,
      scalingPreset: "standard",
      protectionMode: false,
    },
  },
  {
    id: "steady_regional",
    label: "Steady Regional",
    badge: "150 teams",
    summary: "Typical mid-contest pace with 150 concurrent teams, steady SSE streams, and 60 subs/min.",
    teams: 150,
    durationSec: 180,
    pollIntervalSec: 10,
    submitsPerMin: 60,
    ideRunsPerMin: 40,
    fetchPdf: false,
    hiddenTabFraction: 0.25,
    recommendedArena: {
      contestDayMode: true,
      scalingPreset: "large",
      protectionMode: false,
    },
  },
  {
    id: "kickoff_300",
    label: "300-Team Kickoff",
    badge: "Playbook",
    summary: "Contest start rush: 300 teams open PDFs, connect SSE, poll /state & /scoreboard, and submit.",
    teams: 300,
    durationSec: 120,
    pollIntervalSec: 10,
    submitsPerMin: 180,
    ideRunsPerMin: 60,
    fetchPdf: true,
    hiddenTabFraction: 0.25,
    recommendedArena: {
      contestDayMode: true,
      scalingPreset: "large",
      protectionMode: false,
    },
  },
  {
    id: "freeze_surge_300",
    label: "300-Team Freeze Surge",
    badge: "Peak Load",
    summary: "Last-hour freeze spike: 300 teams sending 300 subs/min plus heavy scoreboard refreshes.",
    teams: 300,
    durationSec: 180,
    pollIntervalSec: 8,
    submitsPerMin: 300,
    ideRunsPerMin: 80,
    fetchPdf: false,
    hiddenTabFraction: 0.2,
    recommendedArena: {
      contestDayMode: true,
      scalingPreset: "large",
      protectionMode: true,
    },
  },
  {
    id: "ide_storm",
    label: "IDE Storm + Shedding",
    badge: "Protection",
    summary: "Tests public IDE burst shedding (503) while keeping official P0 contest judging fast.",
    teams: 200,
    durationSec: 120,
    pollIntervalSec: 10,
    submitsPerMin: 90,
    ideRunsPerMin: 240,
    fetchPdf: false,
    hiddenTabFraction: 0.25,
    recommendedArena: {
      contestDayMode: true,
      scalingPreset: "large",
      protectionMode: true,
    },
  },
  {
    id: "push_to_break",
    label: "Push to Break",
    badge: "Ceiling",
    summary: "High-intensity ceiling probe (350 teams, 420 subs/min) to find the first bottleneck on canvas.",
    teams: 350,
    durationSec: 180,
    pollIntervalSec: 6,
    submitsPerMin: 420,
    ideRunsPerMin: 150,
    fetchPdf: true,
    hiddenTabFraction: 0.15,
    recommendedArena: {
      contestDayMode: true,
      scalingPreset: "large",
      protectionMode: true,
    },
  },
] as const;

export function getLoadTestPreset(id: string | null | undefined): LoadTestPreset {
  return LOADTEST_PRESETS.find((p) => p.id === id) ?? LOADTEST_PRESETS[2];
}

export type LoadTestEndpointSummary = {
  count: number;
  ok2xx: number;
  notMod304: number;
  errors: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
};

export type LoadTestTelemetrySnapshot = {
  source: "icpc-lab" | "pxl-worker" | "imported";
  running: boolean;
  final: boolean;
  activeScenario?: string;
  sentAt: string;
  receivedAt: string;
  teams: number;
  loggedInTeams: number;
  sseConnected: number;
  sseDrops: number;
  cacheHitRatioPct: number;
  totalRequests: number;
  totalErrors: number;
  subsPerMinTarget: number;
  subsPerMinActual: number;
  submittedOk: number;
  pendingCount: number;
  submitP95Ms: number;
  verdictP95Ms: number;
  verdictP99Ms: number;
  stateP95Ms: number;
  scoreboardP95Ms: number;
  pdfRequests: number;
  pdfErrors: number;
  ideOk: number;
  ideShed503: number;
  errorRatePct: number;
  verdictAccuracyPct: number | null;
  endpoints: Record<string, LoadTestEndpointSummary>;
};

export type LoadTestTelemetrySample = {
  atIso: string;
  subsPerMin: number;
  errorRatePct: number;
  stateP95Ms: number;
  sseConnected: number;
  cacheHitRatioPct: number;
};

export type PlaybookStatus = "pass" | "warn" | "fail" | "pending";

export type LoadTestPlaybookCheck = {
  id: "errors" | "cache304" | "latency" | "sse" | "arenaCpu";
  label: string;
  target: string;
  actual: string;
  status: PlaybookStatus;
  detail: string;
};

export type LoadTestPlaybookGrade = {
  overall: PlaybookStatus;
  passedCount: number;
  totalCount: number;
  checks: LoadTestPlaybookCheck[];
};

function finiteNum(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function nonNegNum(v: unknown, fallback = 0): number {
  return Math.max(0, finiteNum(v, fallback));
}

function nonNegInt(v: unknown, fallback = 0): number {
  return Math.round(nonNegNum(v, fallback));
}

const FORBIDDEN_ENDPOINT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SAFE_ENDPOINT_KEY_RE = /^[a-z0-9_-]{1,32}$/i;

function sanitizeEndpoints(raw: unknown): Record<string, LoadTestEndpointSummary> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, LoadTestEndpointSummary> = Object.create(null);
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 20);
  for (const [k, val] of entries) {
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    const key = k.trim();
    if (!key || FORBIDDEN_ENDPOINT_KEYS.has(key) || !SAFE_ENDPOINT_KEY_RE.test(key)) continue;
    const ep = val as Record<string, unknown>;
    out[key] = {
      count: nonNegInt(ep.count),
      ok2xx: nonNegInt(ep.ok2xx),
      notMod304: nonNegInt(ep.notMod304),
      errors: nonNegInt(ep.errors),
      p50Ms: Number(nonNegNum(ep.p50Ms).toFixed(1)),
      p95Ms: Number(nonNegNum(ep.p95Ms).toFixed(1)),
      p99Ms: Number(nonNegNum(ep.p99Ms).toFixed(1)),
    };
  }
  return { ...out };
}

/**
 * Normalizes ANY of the three load-test JSON payloads into one unified snapshot:
 * 1. Live bridge POST from `icpc-lab` or `pxl-worker loadtest --report-url`
 * 2. Offline `pxl-worker loadtest --json` `Report` output
 * 3. Offline `icpc-lab` `/api/report.json` `Snapshot` output
 */
export function normalizeLoadTestPayload(
  raw: unknown,
  opts: { fallbackSource?: "icpc-lab" | "pxl-worker" | "imported"; nowIso?: string } = {},
): LoadTestTelemetrySnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const nowIso = opts.nowIso ?? new Date().toISOString();

  // Case A: `icpc-lab` /api/report.json full engine Snapshot ({ stats: {...}, config: {...} })
  if (obj.stats && typeof obj.stats === "object" && !Array.isArray(obj.stats)) {
    const stats = obj.stats as Record<string, unknown>;
    const cfg = (obj.config && typeof obj.config === "object" ? obj.config : {}) as Record<
      string,
      unknown
    >;
    const manifestSummary = (
      obj.manifestSummary && typeof obj.manifestSummary === "object" ? obj.manifestSummary : {}
    ) as Record<string, unknown>;

    const submitAttempts = nonNegInt(stats.submitAttempts);
    const pollRequests = nonNegInt(stats.pollRequests);
    const pdfRequests = nonNegInt(stats.pdfRequests);
    const ideOk = nonNegInt(stats.ideOk);
    const ideShed503 = nonNegInt(stats.ideShed503);
    const ideErrors = nonNegInt(stats.ideErrors);
    const totalRequests =
      submitAttempts +
      pollRequests +
      pdfRequests +
      ideOk +
      ideShed503 +
      nonNegInt(stats.ideRateLimited429) +
      ideErrors;
    const totalErrors =
      nonNegInt(stats.submitServerErrors) +
      nonNegInt(stats.submitNetworkErrors) +
      nonNegInt(stats.pollErrors) +
      nonNegInt(stats.pdfErrors) +
      ideErrors;

    const verdictsReceived = nonNegInt(stats.verdictsReceived);
    const verdictsMatched = nonNegInt(stats.verdictsMatched);
    const accuracy =
      verdictsReceived > 0 ? Number(((verdictsMatched * 100) / verdictsReceived).toFixed(1)) : null;

    const lowChurnCond = nonNegInt(stats.lowChurnPollCond);
    const cacheHitRatioPct = Number(
      Math.min(
        100,
        lowChurnCond > 0
          ? nonNegNum(stats.lowChurnCacheHitPct)
          : nonNegNum(stats.cacheHitRatioPct),
      ).toFixed(1),
    );
    const errorRatePct =
      totalRequests > 0
        ? Number(((totalErrors * 100) / totalRequests).toFixed(2))
        : Number(nonNegNum(stats.errorRatePct).toFixed(2));

    let subsPerMinActual = 0;
    if (Array.isArray(obj.series) && obj.series.length > 0) {
      const lastPoint = obj.series[obj.series.length - 1];
      if (lastPoint && typeof lastPoint === "object") {
        subsPerMinActual = Number(
          nonNegNum((lastPoint as Record<string, unknown>).subsPerMinActual).toFixed(1),
        );
      }
    }

    return {
      source: opts.fallbackSource ?? "icpc-lab",
      running: obj.running === true,
      final: obj.running !== true,
      activeScenario:
        typeof obj.activeScenario === "string" ? obj.activeScenario.slice(0, 64) : undefined,
      sentAt: typeof obj.timestamp === "string" && obj.timestamp ? obj.timestamp : nowIso,
      receivedAt: nowIso,
      teams: Math.max(nonNegInt(manifestSummary.teamCount), nonNegInt(cfg.spectatorCount)),
      loggedInTeams: nonNegInt(manifestSummary.teamCount),
      sseConnected: nonNegInt(stats.sseConnected),
      sseDrops: nonNegInt(stats.sseEvicted) + nonNegInt(stats.sseReconnects),
      cacheHitRatioPct,
      totalRequests,
      totalErrors,
      subsPerMinTarget: nonNegInt(cfg.subsPerMin),
      subsPerMinActual,
      submittedOk: nonNegInt(stats.submittedOk),
      pendingCount: nonNegInt(stats.pendingCount),
      submitP95Ms: nonNegNum(stats.submitP95Ms),
      verdictP95Ms: nonNegNum(stats.verdictP95Ms),
      verdictP99Ms: nonNegNum(stats.verdictP99Ms),
      stateP95Ms: nonNegNum(stats.stateP95Ms),
      scoreboardP95Ms: nonNegNum(stats.scoreboardP95Ms),
      pdfRequests,
      pdfErrors: nonNegInt(stats.pdfErrors),
      ideOk,
      ideShed503,
      errorRatePct,
      verdictAccuracyPct: accuracy,
      endpoints: {
        submit: {
          count: submitAttempts,
          ok2xx: nonNegInt(stats.submittedOk),
          notMod304: 0,
          errors: nonNegInt(stats.submitServerErrors) + nonNegInt(stats.submitNetworkErrors),
          p50Ms: nonNegNum(stats.submitP50Ms),
          p95Ms: nonNegNum(stats.submitP95Ms),
          p99Ms: nonNegNum(stats.submitP99Ms),
        },
        state: {
          count: pollRequests,
          ok2xx: Math.max(0, pollRequests - nonNegInt(stats.pollErrors)),
          notMod304: 0,
          errors: nonNegInt(stats.pollErrors),
          p50Ms: 0,
          p95Ms: nonNegNum(stats.stateP95Ms),
          p99Ms: 0,
        },
      },
    };
  }

  // Case B: Direct telemetry bridge payload OR `pxl-worker loadtest --json` Report
  const hasCoreMetric =
    "totalRequests" in obj ||
    "teams" in obj ||
    "endpoints" in obj ||
    "sseConnected" in obj ||
    "submittedOk" in obj;
  if (!hasCoreMetric) return null;

  const endpoints = sanitizeEndpoints(obj.endpoints);
  const submitEp = endpoints.submit;
  const stateEp = endpoints.state;
  const boardEp = endpoints.scoreboard;
  const pdfEp = endpoints.pdf;
  const ideEp = endpoints.ide_run;

  const totalRequests = nonNegInt(obj.totalRequests);
  const totalErrors = nonNegInt(obj.totalErrors);
  const elapsedMs = nonNegNum(obj.elapsedMs);
  const submittedOk =
    "submittedOk" in obj ? nonNegInt(obj.submittedOk) : (submitEp?.ok2xx ?? 0);

  let subsPerMinActual = nonNegNum(obj.subsPerMinActual);
  if (subsPerMinActual === 0 && elapsedMs > 0 && submittedOk > 0) {
    subsPerMinActual = Number(((submittedOk * 60_000) / elapsedMs).toFixed(1));
  }

  let errorRatePct = nonNegNum(obj.errorRatePct);
  if (!("errorRatePct" in obj) && totalRequests > 0) {
    errorRatePct = Number(((totalErrors * 100) / totalRequests).toFixed(2));
  }

  const rawSource = typeof obj.source === "string" ? obj.source.trim().toLowerCase() : "";
  const source: LoadTestTelemetrySnapshot["source"] =
    rawSource === "icpc-lab"
      ? "icpc-lab"
      : rawSource === "pxl-worker" || "baseUrl" in obj
        ? "pxl-worker"
        : (opts.fallbackSource ?? "imported");

  const isWorkerReport = "elapsedMs" in obj && !("running" in obj);
  const running = isWorkerReport ? false : obj.running === true;
  const final = isWorkerReport ? true : obj.final === true || !running;

  const rawAcc = obj.verdictAccuracyPct;
  const verdictAccuracyPct =
    typeof rawAcc === "number" && Number.isFinite(rawAcc)
      ? Number(Math.max(0, Math.min(100, rawAcc)).toFixed(1))
      : null;

  return {
    source,
    running,
    final,
    activeScenario:
      typeof obj.activeScenario === "string" && obj.activeScenario.trim()
        ? obj.activeScenario.trim().slice(0, 64)
        : undefined,
    sentAt: typeof obj.sentAt === "string" && obj.sentAt ? obj.sentAt : nowIso,
    receivedAt: nowIso,
    teams: nonNegInt(obj.teams),
    loggedInTeams: nonNegInt(obj.loggedInTeams),
    sseConnected: nonNegInt(obj.sseConnected),
    sseDrops: nonNegInt(obj.sseDrops),
    cacheHitRatioPct: Number(Math.min(100, nonNegNum(obj.cacheHitRatioPct)).toFixed(1)),
    totalRequests,
    totalErrors,
    subsPerMinTarget: nonNegInt(obj.subsPerMinTarget),
    subsPerMinActual: Number(subsPerMinActual.toFixed(1)),
    submittedOk,
    pendingCount: nonNegInt(obj.pendingCount),
    submitP95Ms: Number(nonNegNum(obj.submitP95Ms, submitEp?.p95Ms ?? 0).toFixed(1)),
    verdictP95Ms: Number(nonNegNum(obj.verdictP95Ms).toFixed(1)),
    verdictP99Ms: Number(nonNegNum(obj.verdictP99Ms).toFixed(1)),
    stateP95Ms: Number(nonNegNum(obj.stateP95Ms, stateEp?.p95Ms ?? 0).toFixed(1)),
    scoreboardP95Ms: Number(nonNegNum(obj.scoreboardP95Ms, boardEp?.p95Ms ?? 0).toFixed(1)),
    pdfRequests: "pdfRequests" in obj ? nonNegInt(obj.pdfRequests) : (pdfEp?.count ?? 0),
    pdfErrors: "pdfErrors" in obj ? nonNegInt(obj.pdfErrors) : (pdfEp?.errors ?? 0),
    ideOk:
      "ideOk" in obj
        ? nonNegInt(obj.ideOk)
        : Math.max(
            0,
            (ideEp?.ok2xx ?? 0) - nonNegInt(obj.ideShed503) - nonNegInt(obj.ideRate429),
          ),
    ideShed503: nonNegInt(obj.ideShed503),
    errorRatePct: Number(Math.min(100, errorRatePct).toFixed(2)),
    verdictAccuracyPct,
    endpoints,
  };
}

/**
 * Evaluates live or imported load-test telemetry + live Arena topology against
 * `infra/LARGE_CONTEST_PLAYBOOK.md` targets:
 * - 0 HTTP 5xx / transport errors
 * - >= 90% ETag 304 cache hit ratio
 * - < 150ms p95 on /state and /scoreboard
 * - 0 SSE drops
 * - < 65% Arena CPU
 */
export function evaluatePlaybookBenchmarks(
  telemetry: LoadTestTelemetrySnapshot | null,
  topology: TopologySnapshot | null,
): LoadTestPlaybookGrade {
  const checks: LoadTestPlaybookCheck[] = [];

  // 1. Zero HTTP/network errors
  if (!telemetry || telemetry.totalRequests === 0) {
    checks.push({
      id: "errors",
      label: "HTTP Errors",
      target: "0 errors",
      actual: "Waiting…",
      status: "pending",
      detail: "Start icpc-lab or pxl-worker loadtest, or import a JSON report.",
    });
  } else {
    const status: PlaybookStatus =
      telemetry.totalErrors === 0
        ? "pass"
        : telemetry.errorRatePct <= 1
          ? "warn"
          : "fail";
    checks.push({
      id: "errors",
      label: "HTTP Errors",
      target: "0 errors",
      actual: `${telemetry.totalErrors} (${telemetry.errorRatePct.toFixed(1)}%)`,
      status,
      detail:
        telemetry.totalErrors === 0
          ? `${telemetry.totalRequests.toLocaleString()} requests with zero errors.`
          : `${telemetry.totalErrors} failed requests out of ${telemetry.totalRequests.toLocaleString()}.`,
    });
  }

  // 2. ETag 304 cache hit ratio >= 90%
  if (!telemetry || telemetry.totalRequests === 0) {
    checks.push({
      id: "cache304",
      label: "ETag 304 Cache",
      target: "≥ 90%",
      actual: "Waiting…",
      status: "pending",
      detail: "Measures conditional polling efficiency on /state & /clarifications.",
    });
  } else {
    const hit = telemetry.cacheHitRatioPct;
    const status: PlaybookStatus = hit >= 90 ? "pass" : hit >= 70 ? "warn" : "fail";
    checks.push({
      id: "cache304",
      label: "ETag 304 Cache",
      target: "≥ 90%",
      actual: `${hit.toFixed(1)}%`,
      status,
      detail:
        hit >= 90
          ? "Strong conditional 304 reuse keeps DB reads flat."
          : "Below 90% — check scoreboard cache TTL (10s in Large Contest Preset).",
    });
  }

  // 3. p95 latency on /state & /scoreboard < 150ms
  const worstPollP95 = telemetry
    ? Math.max(telemetry.stateP95Ms, telemetry.scoreboardP95Ms)
    : 0;
  if (!telemetry || (telemetry.stateP95Ms <= 0 && telemetry.scoreboardP95Ms <= 0)) {
    checks.push({
      id: "latency",
      label: "State & Board p95",
      target: "< 150ms",
      actual: "Waiting…",
      status: "pending",
      detail: "Tracks p95 response latency for contestant /state & /scoreboard reads.",
    });
  } else {
    const status: PlaybookStatus =
      worstPollP95 < 150 ? "pass" : worstPollP95 < 350 ? "warn" : "fail";
    checks.push({
      id: "latency",
      label: "State & Board p95",
      target: "< 150ms",
      actual: `${Math.round(worstPollP95)}ms`,
      status,
      detail: `/state p95 ${Math.round(telemetry.stateP95Ms)}ms · /scoreboard p95 ${Math.round(telemetry.scoreboardP95Ms)}ms.`,
    });
  }

  // 4. Zero SSE drops
  if (!telemetry || (telemetry.sseConnected === 0 && telemetry.sseDrops === 0)) {
    checks.push({
      id: "sse",
      label: "SSE Stability",
      target: "0 drops",
      actual: "Waiting…",
      status: "pending",
      detail: "Confirms Contestant SSE streams stay connected without eviction.",
    });
  } else {
    const status: PlaybookStatus =
      telemetry.sseDrops === 0
        ? "pass"
        : telemetry.sseDrops <= 3
          ? "warn"
          : "fail";
    checks.push({
      id: "sse",
      label: "SSE Stability",
      target: "0 drops",
      actual: `${telemetry.sseDrops} drops (${telemetry.sseConnected} live)`,
      status,
      detail:
        telemetry.sseDrops === 0
          ? `${telemetry.sseConnected} SSE connections with zero drops.`
          : `${telemetry.sseDrops} drops/evictions — verify SSE cap (2,048 in Large Preset).`,
    });
  }

  // 5. Arena CPU < 65%
  if (!topology) {
    checks.push({
      id: "arenaCpu",
      label: "Arena CPU",
      target: "< 65%",
      actual: "Waiting…",
      status: "pending",
      detail: "Live Arena Node.js process CPU utilization from the topology snapshot.",
    });
  } else {
    const cpu = topology.arena.cpuPct;
    const status: PlaybookStatus = cpu < 65 ? "pass" : cpu < 85 ? "warn" : "fail";
    checks.push({
      id: "arenaCpu",
      label: "Arena CPU",
      target: "< 65%",
      actual: `${cpu}% (RAM ${topology.arena.ramPct}%)`,
      status,
      detail:
        cpu < 65
          ? `Healthy headroom · event loop lag ${topology.arena.eventLoopLagMs}ms.`
          : "High CPU — enable Contest Day Mode + Protection Mode to shed non-ICPC traffic.",
    });
  }

  const passedCount = checks.filter((c) => c.status === "pass").length;
  const hasFail = checks.some((c) => c.status === "fail");
  const hasWarn = checks.some((c) => c.status === "warn");
  const allPending = checks.every((c) => c.status === "pending");

  const overall: PlaybookStatus = hasFail
    ? "fail"
    : hasWarn
      ? "warn"
      : allPending
        ? "pending"
        : passedCount === checks.length
          ? "pass"
          : "warn";

  return {
    overall,
    passedCount,
    totalCount: checks.length,
    checks,
  };
}

function shSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildLoadTestCommands(params: {
  origin: string;
  slug: string;
  preset: LoadTestPreset;
  usernamePrefix?: string;
  password?: string | null;
  reportUrl?: string | null;
  runToken?: string | null;
  maskSecrets?: boolean;
}): {
  icpcLabCommand: string;
  workerCliCommand: string;
  workerCliJsonCommand: string;
} {
  const cleanOrigin = params.origin.replace(/\/+$/, "");
  const prefix = params.usernamePrefix?.trim() || LOADTEST_TEAM_USERNAME_PREFIX;
  const manifestFilename = `${params.slug}-lab-manifest.json`;

  const icpcLabCommand = `./icpc-lab --manifest ${shSingleQuote(manifestFilename)}`;

  const envParts: string[] = [];
  if (params.password) {
    envParts.push(
      `PXL_LOADTEST_PASSWORD=${params.maskSecrets ? "'••••••••'" : shSingleQuote(params.password)}`,
    );
  } else {
    envParts.push(`PXL_LOADTEST_PASSWORD='<provisioned-team-password>'`);
  }
  if (params.runToken) {
    envParts.push(
      `PXL_LOADTEST_RUN_TOKEN=${params.maskSecrets ? "'••••••••••••'" : shSingleQuote(params.runToken)}`,
    );
  }

  const baseArgs = [
    "pxl-worker loadtest",
    `--url ${shSingleQuote(cleanOrigin)}`,
    `--slug ${shSingleQuote(params.slug)}`,
    `--teams ${params.preset.teams}`,
    `--duration ${params.preset.durationSec}s`,
    `--poll-interval ${params.preset.pollIntervalSec}s`,
    `--submits-per-min ${params.preset.submitsPerMin}`,
    `--ide-runs-per-min ${params.preset.ideRunsPerMin}`,
    `--username-prefix ${shSingleQuote(prefix)}`,
    `--fetch-pdf=${params.preset.fetchPdf ? "true" : "false"}`,
    `--hidden-tab-fraction ${params.preset.hiddenTabFraction}`,
  ];
  if (params.reportUrl) {
    baseArgs.push(`--report-url ${shSingleQuote(params.reportUrl)}`);
  }

  const prefixEnv = envParts.length > 0 ? `${envParts.join(" ")} ` : "";
  const workerCliCommand = `${prefixEnv}${baseArgs.join(" \\\n  ")}`;
  const workerCliJsonCommand = `${workerCliCommand} \\\n  --json > loadtest-report.json`;

  return {
    icpcLabCommand,
    workerCliCommand,
    workerCliJsonCommand,
  };
}
