import type { PublicRunRequest, RunResult } from "./ide";

// Resilient remote runner client for C++ / Java (and Python fallback if Pyodide fails).
// Tries the primary Arena runner first, and automatically fails over to configured
// fallback runner URL(s) (NEXT_PUBLIC_FALLBACK_RUN_URL / NEXT_PUBLIC_FALLBACK_RUN_URLS)
// or the IDE server's same-origin `/api/run-fallback` proxy (backed by runtime
// IDE_FALLBACK_RUN_URL) when Arena is unreachable or returns a gateway/outage status.

export const SERVER_FALLBACK_RUN_PATH = "/api/run-fallback";
export const PRIMARY_COOLDOWN_MS = 30_000;
export const DEFAULT_RUN_TIMEOUT_MS = 25_000;

const FAILOVER_HTTP_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524]);

/** Parse, validate, and deduplicate fallback runner URLs, excluding the primary URL. */
export function parseFallbackRunUrls(
  rawSingle?: string | null,
  rawList?: string | null,
  primaryUrl?: string | null,
): string[] {
  const normalizedPrimary = primaryUrl?.trim().replace(/\/+$/, "") || "";
  const seen = new Set<string>();
  const out: string[] = [];

  const pushRaw = (raw: string | null | undefined) => {
    if (!raw) return;
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        continue;
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      const href = parsed.toString();
      const key = href.replace(/\/+$/, "");
      if (key === normalizedPrimary || seen.has(key)) continue;
      seen.add(key);
      out.push(href);
    }
  };

  pushRaw(rawSingle);
  pushRaw(rawList);
  return out;
}

/** True for HTTP gateway/origin outage codes where failing over to a backup runner is appropriate. */
export function shouldFailoverStatus(status: number): boolean {
  return FAILOVER_HTTP_STATUSES.has(status);
}

/** Read build-time client fallback URLs from NEXT_PUBLIC_FALLBACK_RUN_URL(S). */
export function configuredFallbackRunUrls(primaryUrl: string): string[] {
  return parseFallbackRunUrls(
    process.env.NEXT_PUBLIC_FALLBACK_RUN_URL,
    process.env.NEXT_PUBLIC_FALLBACK_RUN_URLS,
    primaryUrl,
  );
}

function sameOriginAs(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

export type RemoteRunOutcome = {
  data: RunResult;
  usedFallback: boolean;
  /** True if at least one runner answered (even with 4xx/compile error). False if all unreachable. */
  reachable: boolean;
  /** True when the primary Arena runner specifically succeeded or answered cleanly. */
  primaryReachable: boolean;
};

export type ExecuteRemoteRunOptions = {
  primaryUrl: string;
  fallbackUrls?: readonly string[];
  serverFallbackAvailable?: boolean;
  authToken?: string | null;
  payload: PublicRunRequest;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
};

let primaryCooldownUntilMs = 0;
let cachedServerFallback: { available: boolean; checkedAtMs: number } | null = null;
const SERVER_FALLBACK_PROBE_TTL_MS = 5 * 60_000;

/** Reset sticky failover cooldown and cached server fallback probe (e.g., on browser `online` or tests). */
export function resetRunnerFailover(): void {
  primaryCooldownUntilMs = 0;
  cachedServerFallback = null;
}

async function probeServerFallback(fetchImpl: typeof fetch, nowMs: number): Promise<boolean> {
  if (cachedServerFallback && nowMs - cachedServerFallback.checkedAtMs < SERVER_FALLBACK_PROBE_TTL_MS) {
    return cachedServerFallback.available;
  }
  try {
    const res = await fetchWithTimeout(fetchImpl, "/api/policy", { method: "GET", cache: "no-store" }, 4000);
    if (!res.ok) {
      // Do not cache transient 5xx (e.g. IDE container restart) so failover recovers immediately.
      if (res.status < 500) {
        cachedServerFallback = { available: false, checkedAtMs: nowMs };
      }
      return false;
    }
    const data = (await res.json().catch(() => null)) as { fallbackRunAvailable?: unknown } | null;
    const available = data?.fallbackRunAvailable === true;
    cachedServerFallback = { available, checkedAtMs: nowMs };
    return available;
  } catch {
    return false;
  }
}

type Candidate = {
  url: string;
  isPrimary: boolean;
  sendAuth: boolean;
};

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  if (typeof AbortController === "undefined" || timeoutMs <= 0) {
    return fetchImpl(url, init);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Execute a remote compile+run request with automatic failover when Arena is down.
 * Never leaks Arena/ICPC Bearer tokens to cross-origin fallback URLs.
 */
export async function executeRemoteRun(opts: ExecuteRemoteRunOptions): Promise<RemoteRunOutcome> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  const nowMs = opts.nowMs ?? Date.now();
  const body = JSON.stringify(opts.payload);

  const fallbacks: Candidate[] = [];
  const seen = new Set<string>([opts.primaryUrl.replace(/\/+$/, "")]);
  for (const url of opts.fallbackUrls ?? []) {
    const key = url.replace(/\/+$/, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    fallbacks.push({
      url,
      isPrimary: false,
      sendAuth: Boolean(opts.authToken && sameOriginAs(url, opts.primaryUrl)),
    });
  }
  const serverKnownAvailable =
    opts.serverFallbackAvailable === true ||
    (opts.serverFallbackAvailable === undefined &&
      cachedServerFallback !== null &&
      nowMs - cachedServerFallback.checkedAtMs < SERVER_FALLBACK_PROBE_TTL_MS &&
      cachedServerFallback.available);
  if (serverKnownAvailable) {
    fallbacks.push({
      url: SERVER_FALLBACK_RUN_PATH,
      isPrimary: false,
      sendAuth: false,
    });
  }

  const primary: Candidate = {
    url: opts.primaryUrl,
    isPrimary: true,
    sendAuth: Boolean(opts.authToken),
  };

  // If primary failed very recently and we have a fallback, try fallbacks first to avoid repeating timeout stalls.
  const ordered: Candidate[] =
    fallbacks.length > 0 && nowMs < primaryCooldownUntilMs
      ? [...fallbacks, primary]
      : [primary, ...fallbacks];

  let lastGatewayResult: RunResult | null = null;
  let triedServerFallback = serverKnownAvailable;

  const tryCandidate = async (candidate: Candidate): Promise<RemoteRunOutcome | null> => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (candidate.sendAuth && opts.authToken) {
      headers.Authorization = `Bearer ${opts.authToken}`;
    }

    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        candidate.url,
        { method: "POST", headers, body },
        timeoutMs,
      );

      if (shouldFailoverStatus(res.status)) {
        const parsed = (await res.json().catch(() => null)) as RunResult | null;
        lastGatewayResult =
          parsed && typeof parsed === "object" && typeof parsed.ok === "boolean"
            ? parsed
            : { ok: false, error: `The runner answered ${res.status}.` };
        if (candidate.isPrimary) {
          primaryCooldownUntilMs = (opts.nowMs ?? Date.now()) + PRIMARY_COOLDOWN_MS;
        }
        return null;
      }

      const raw = (await res.json().catch(() => null)) as RunResult | null;
      const data: RunResult =
        raw && typeof raw === "object" && typeof raw.ok === "boolean"
          ? raw
          : { ok: false, error: `The runner answered ${res.status}.` };

      if (candidate.isPrimary) {
        primaryCooldownUntilMs = 0;
      }

      return {
        data,
        usedFallback: !candidate.isPrimary,
        reachable: true,
        primaryReachable: candidate.isPrimary,
      };
    } catch {
      if (candidate.isPrimary) {
        primaryCooldownUntilMs = (opts.nowMs ?? Date.now()) + PRIMARY_COOLDOWN_MS;
      }
      return null;
    }
  };

  for (const candidate of ordered) {
    const outcome = await tryCandidate(candidate);
    if (outcome) return outcome;
  }

  // Lazy server-side fallback check when primary failed and caller didn't explicitly disable it.
  if (!triedServerFallback && opts.serverFallbackAvailable === undefined) {
    triedServerFallback = true;
    if (await probeServerFallback(fetchImpl, nowMs)) {
      const outcome = await tryCandidate({
        url: SERVER_FALLBACK_RUN_PATH,
        isPrimary: false,
        sendAuth: false,
      });
      if (outcome) return outcome;
    }
  }

  return {
    data: lastGatewayResult ?? {
      ok: false,
      error: "Couldn't reach the runner. Check your connection and try again.",
    },
    usedFallback: false,
    reachable: false,
    primaryReachable: false,
  };
}
