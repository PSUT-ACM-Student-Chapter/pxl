// Typed CLICS v4 / DOMjudge 9.0 API client (CCS 2023-06 + 2026-01 forward-compatible)
// with singleflight fanout caching, time-limit impact analysis, and model-solution verification.
// Kept pure of Next.js / DB imports so it can be unit-tested cleanly with node:test.

export type DomjudgeConfig = {
  baseUrl: string;
  username: string;
  password: string;
  timeoutMs?: number;
};

const MAX_ERROR_BODY_CHARS = 2048;

export class DomjudgeApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly body: string;

  constructor(status: number, path: string, body: string) {
    const capped = body.length > MAX_ERROR_BODY_CHARS ? `${body.slice(0, MAX_ERROR_BODY_CHARS)}…` : body;
    super(`DOMjudge API ${status} on ${path}: ${capped.slice(0, 200)}`);
    this.name = "DomjudgeApiError";
    this.status = status;
    this.path = path;
    this.body = capped;
  }
}

/** Validate and encode a single URL path segment, blocking traversal ("." / ".." / slashes). */
export function encodeSegment(segment: string): string {
  const trimmed = segment.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || /[/\\]/.test(trimmed)) {
    throw new RangeError(`Invalid DOMjudge path segment: ${JSON.stringify(segment)}`);
  }
  return encodeURIComponent(trimmed);
}

export type ClicsContest = {
  id: string;
  name: string;
  formal_name?: string | null;
  start_time?: string | null;
  duration: string;
  scoreboard_freeze_duration?: string | null;
  /** Integer minutes in CCS 2023-06 / DOMjudge 9.0, or RELTIME string ("0:20:00") in CCS 2026-01. */
  penalty_time?: number | string;
};

export type ClicsProblem = {
  id: string;
  label: string;
  name: string;
  ordinal: number;
  rgb?: string | null;
  color?: string | null;
  time_limit: number; // seconds
  test_data_count?: number;
};

export type ClicsTeam = {
  id: string;
  icpc_id?: string | null;
  name: string;
  display_name?: string | null;
  group_ids?: string[];
  organization_id?: string | null;
  location?: { description?: string | null } | null;
};

export type ClicsSubmission = {
  id: string;
  language_id: string;
  problem_id: string;
  team_id: string;
  time: string;
  contest_time: string;
};

export type ClicsJudgement = {
  id: string;
  submission_id: string;
  judgement_type_id: string | null; // "AC" | "WA" | "TLE" | "MLE" | "RTE" | "CE" | null (pending)
  start_time: string;
  end_time: string | null;
  max_run_time: number | null; // seconds
  max_memory?: number | null; // bytes or KB when exposed by DOMjudge
  output_compile?: string | null; // base64-encoded compiler output when exposed
  /** DOMjudge non-strict flag (2023-06). */
  valid?: boolean;
  /** Standard CCS 2026-01 flag (`false` when superseded by a newer judgement). */
  current?: boolean;
};

export type ClicsClarification = {
  id: string;
  from_team_id: string | null;
  to_team_id: string | null;
  reply_to_id: string | null;
  problem_id: string | null;
  text: string;
  time: string;
  contest_time: string;
  answered?: boolean;
};

export type ClicsScoreboardRow = {
  rank: number;
  team_id: string;
  score: { num_solved: number; total_time: number };
  problems: Array<{
    problem_id: string;
    num_judged: number;
    num_pending: number;
    solved: boolean;
    time?: number;
    first_to_solve?: boolean;
  }>;
};

export type ClicsScoreboard = {
  event_id?: string;
  time: string;
  contest_time: string;
  rows: ClicsScoreboardRow[];
};

export type DomjudgeJudgehost = {
  id?: string;
  hostname: string;
  enabled?: boolean;
  active?: boolean;
  hidden?: boolean;
  polltime: number | null;
};

export type ClicsContestState = {
  started?: string | null;
  ended?: string | null;
  frozen?: string | null;
  thawed?: string | null;
  finalized?: string | null;
  end_of_updates?: string | null;
};

export type ClicsSubmissionSourceCode = {
  id: string;
  submission_id: string;
  filename: string;
  source: string; // base64-encoded
};

export type DecodedSubmissionFile = {
  id: string;
  filename: string;
  source: string;
};

export type ClicsRun = {
  id: string;
  judgement_id: string;
  ordinal: number;
  judgement_type_id: string | null;
  time: string;
  contest_time: string;
  run_time: number | null; // seconds
  memory?: number | null;
  max_memory?: number | null;
};

export type ClicsLanguage = {
  id: string;
  name: string;
  extensions?: string[];
  entry_point_required?: boolean;
  time_factor?: number;
  allow_submit?: boolean;
};

export type TimeLimitImpactEntry = {
  submissionId: string;
  teamId?: string;
  judgementTypeId: string | null;
  maxRunTimeSec: number | null;
  valid?: boolean;
  current?: boolean;
};

export type TimeLimitImpactReport = {
  newTimeLimitSec: number;
  oldTimeLimitSec?: number;
  marginRatio: number;
  totalJudged: number;
  acToTle: TimeLimitImpactEntry[];
  acNearLimit: TimeLimitImpactEntry[];
  unknownRuntimeAc: TimeLimitImpactEntry[];
  tleMayPass: TimeLimitImpactEntry[];
  safeAcCount: number;
};

export type ModelSolutionCheckInput = {
  id: string;
  name: string;
  expectedVerdict: "AC" | "TLE" | "WA" | "MLE" | "RTE";
  actualVerdict: string | null;
  maxRunTimeMs: number | null;
};

export type ModelSolutionCheckResult = {
  id: string;
  name: string;
  expectedVerdict: string;
  actualVerdict: string | null;
  maxRunTimeMs: number | null;
  verdictMatches: boolean;
  tightHeadroom: boolean;
  ok: boolean;
  message: string;
};

/** True unless explicitly superseded via DOMjudge `valid: false` or CCS 2026-01 `current: false`. */
export function isCurrentJudgement(j: { valid?: boolean; current?: boolean }): boolean {
  return j.valid !== false && j.current !== false;
}

const latestJudgementsCache = new WeakMap<
  readonly ClicsJudgement[],
  Map<string, { verdict: string; maxRunTimeMs: number | null; startMs: number }>
>();

/**
 * Reduce CLICS judgements to the latest active judgement per submission_id
 * by chronological `start_time` (ignoring superseded `valid: false` or `current: false` rows).
 * Memoized by array reference via WeakMap so N concurrent `/state` polls sharing one cached
 * DOMjudge snapshot avoid re-parsing ISO timestamps on every request.
 */
export function latestJudgementsBySubmission(
  judgements: readonly ClicsJudgement[],
): Map<string, { verdict: string; maxRunTimeMs: number | null; startMs: number }> {
  const cached = latestJudgementsCache.get(judgements);
  if (cached) return cached;

  const map = new Map<string, { verdict: string; maxRunTimeMs: number | null; startMs: number }>();
  for (const j of judgements) {
    if (!isCurrentJudgement(j)) continue;
    const startMs = Date.parse(j.start_time) || 0;
    const prev = map.get(j.submission_id);
    if (prev && startMs < prev.startMs) continue;
    map.set(j.submission_id, {
      verdict: j.judgement_type_id ?? "PENDING",
      maxRunTimeMs: j.max_run_time !== null ? Math.round(j.max_run_time * 1000) : null,
      startMs,
    });
  }
  latestJudgementsCache.set(judgements, map);
  return map;
}

const submissionsByTeamCache = new WeakMap<
  readonly ClicsSubmission[],
  Map<string, readonly ClicsSubmission[]>
>();

/**
 * Group CLICS submissions by `team_id` sorted chronologically by `time`.
 * Memoized by array reference via WeakMap so hot `/state` and `/submit` routes
 * do O(1) per-team lookups instead of scanning the entire contest's submission list.
 */
export function groupSubmissionsByTeam(
  submissions: readonly ClicsSubmission[],
): ReadonlyMap<string, readonly ClicsSubmission[]> {
  const cached = submissionsByTeamCache.get(submissions);
  if (cached) return cached;

  const grouped = new Map<string, Array<{ sub: ClicsSubmission; ms: number }>>();
  for (const s of submissions) {
    let list = grouped.get(s.team_id);
    if (!list) {
      list = [];
      grouped.set(s.team_id, list);
    }
    list.push({ sub: s, ms: Date.parse(s.time) || 0 });
  }

  const out = new Map<string, readonly ClicsSubmission[]>();
  for (const [teamId, list] of grouped) {
    list.sort((a, b) => a.ms - b.ms);
    out.set(teamId, list.map((x) => x.sub));
  }
  submissionsByTeamCache.set(submissions, out);
  return out;
}

/**
 * Pure safety analysis before applying a new time limit to a problem.
 * Skips superseded (`valid === false` or `current === false`) judgements, tracks unknown-runtime ACs
 * separately, flags AC->TLE flips & near-limit ACs, and only flags TLEs as
 * potentially passing when the time limit is being raised.
 */
export function analyzeTimeLimitImpact(
  judgements: readonly TimeLimitImpactEntry[],
  newTimeLimitSec: number,
  opts?: { oldTimeLimitSec?: number; marginRatio?: number },
): TimeLimitImpactReport {
  if (!Number.isFinite(newTimeLimitSec) || newTimeLimitSec <= 0) {
    throw new RangeError(`newTimeLimitSec must be a positive finite number (got ${newTimeLimitSec})`);
  }

  const marginRatio = Math.max(0, Math.min(0.5, opts?.marginRatio ?? 0.1));
  const oldTimeLimitSec = opts?.oldTimeLimitSec;
  const raisingLimit = oldTimeLimitSec !== undefined && Number.isFinite(oldTimeLimitSec) && newTimeLimitSec > oldTimeLimitSec;
  const warningThreshold = newTimeLimitSec * (1 - marginRatio);

  const acToTle: TimeLimitImpactEntry[] = [];
  const acNearLimit: TimeLimitImpactEntry[] = [];
  const unknownRuntimeAc: TimeLimitImpactEntry[] = [];
  const tleMayPass: TimeLimitImpactEntry[] = [];
  let safeAcCount = 0;
  let totalJudged = 0;

  for (const j of judgements) {
    if (!isCurrentJudgement(j)) continue;
    totalJudged++;

    const verdict = j.judgementTypeId;
    const rt = j.maxRunTimeSec;

    if (verdict === "AC") {
      if (rt === null || !Number.isFinite(rt)) {
        unknownRuntimeAc.push(j);
      } else if (rt > newTimeLimitSec) {
        acToTle.push(j);
      } else if (rt >= warningThreshold) {
        acNearLimit.push(j);
      } else {
        safeAcCount++;
      }
    } else if ((verdict === "TLE" || verdict === "TIMELIMIT") && (raisingLimit || (rt !== null && rt < newTimeLimitSec))) {
      tleMayPass.push(j);
    }
  }

  return {
    newTimeLimitSec,
    oldTimeLimitSec,
    marginRatio,
    totalJudged,
    acToTle,
    acNearLimit,
    unknownRuntimeAc,
    tleMayPass,
    safeAcCount,
  };
}

/**
 * Pure verification of model/jury solutions against a problem's time limit.
 * Requires at least one solution to pass, flags verdict mismatches, and warns on
 * AC solutions using > `headroomRatio` (default 50%) of TL.
 */
export function evaluateModelSolutions(
  solutions: readonly ModelSolutionCheckInput[],
  timeLimitMs: number,
  headroomRatio = 0.5,
): { allPassed: boolean; hasWarnings: boolean; results: ModelSolutionCheckResult[] } {
  if (!Number.isFinite(timeLimitMs) || timeLimitMs <= 0) {
    throw new RangeError(`timeLimitMs must be a positive finite number (got ${timeLimitMs})`);
  }

  const results: ModelSolutionCheckResult[] = solutions.map((s) => {
    const verdictMatches = s.actualVerdict === s.expectedVerdict;
    const tightHeadroom =
      s.expectedVerdict === "AC" &&
      verdictMatches &&
      s.maxRunTimeMs !== null &&
      s.maxRunTimeMs > timeLimitMs * headroomRatio;

    let message = "OK";
    if (!s.actualVerdict) {
      message = "Pending judgement";
    } else if (!verdictMatches) {
      message = `Expected ${s.expectedVerdict}, got ${s.actualVerdict}`;
    } else if (tightHeadroom) {
      const pct = Math.round(((s.maxRunTimeMs ?? 0) / timeLimitMs) * 100);
      message = `Tight headroom: ${s.maxRunTimeMs}ms (${pct}% of ${timeLimitMs}ms TL)`;
    }

    return {
      id: s.id,
      name: s.name,
      expectedVerdict: s.expectedVerdict,
      actualVerdict: s.actualVerdict,
      maxRunTimeMs: s.maxRunTimeMs,
      verdictMatches,
      tightHeadroom,
      ok: verdictMatches,
      message,
    };
  });

  return {
    allPassed: results.length > 0 && results.every((r) => r.ok),
    hasWarnings: results.some((r) => r.tightHeadroom),
    results,
  };
}

/**
 * Bounded singleflight + TTL in-memory fanout cache with generation-guarded invalidation.
 * Ensures N concurrent contestant polls trigger only 1 upstream DOMjudge call while
 * preventing stale in-flight responses from poisoning the cache after a mutation.
 */
export class IcpcFanoutCache {
  private readonly entries = new Map<string, { value: unknown; cachedAt: number; expiresAt: number }>();
  private readonly inflight = new Map<
    string,
    { promise: Promise<unknown>; invalidated: boolean; cappedTtlMs: number | null }
  >();
  private readonly now: () => number;
  private readonly maxEntries: number;

  constructor(opts?: { now?: () => number; maxEntries?: number }) {
    this.now = opts?.now ?? (() => Date.now());
    this.maxEntries = Math.max(1, opts?.maxEntries ?? 500);
  }

  private evictIfNeeded(nowMs: number): void {
    if (this.entries.size < this.maxEntries) return;
    for (const [k, v] of this.entries) {
      if (v.expiresAt <= nowMs) this.entries.delete(k);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  async getOrLoad<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    if (ttlMs <= 0) return loader();

    const t = this.now();
    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > t) {
      return cached.value as T;
    }

    const existing = this.inflight.get(key);
    if (existing) {
      return existing.promise as Promise<T>;
    }

    const token = {
      promise: null as unknown as Promise<T>,
      invalidated: false,
      cappedTtlMs: null as number | null,
    };
    const promise = loader()
      .then((value) => {
        if (!token.invalidated) {
          const effectiveTtl = token.cappedTtlMs !== null ? Math.min(ttlMs, token.cappedTtlMs) : ttlMs;
          if (effectiveTtl > 0) {
            const nowMs = this.now();
            this.evictIfNeeded(nowMs);
            this.entries.set(key, { value, cachedAt: nowMs, expiresAt: nowMs + effectiveTtl });
          }
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === token) {
          this.inflight.delete(key);
        }
      });
    token.promise = promise;

    this.inflight.set(key, token);
    return promise;
  }

  invalidatePrefix(prefix: string): void {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
    for (const [key, token] of this.inflight) {
      if (key.startsWith(prefix)) {
        token.invalidated = true;
        this.inflight.delete(key);
      }
    }
  }

  /**
   * Soft-expire cached entries on high-frequency contestant writes (e.g. submit, clarification)
   * WITHOUT breaking in-flight singleflight coalescing. Any already-running upstream fetch stays
   * coalesced for concurrent callers and gets a short capped TTL (default 500ms) so burst writes
   * never trigger overlapping parallel DOMjudge scans. When `minAgeMs > 0`, recently fetched
   * entries are clamped to expire at `cachedAt + minAgeMs` rather than deleted immediately,
   * preventing submission-burst stampedes on DOMjudge PHP-FPM.
   */
  softExpirePrefix(prefix: string, inflightCapTtlMs = 500, minAgeMs = 0): void {
    const nowMs = this.now();
    for (const [key, entry] of this.entries) {
      if (!key.startsWith(prefix)) continue;
      if (minAgeMs > 0 && nowMs - entry.cachedAt < minAgeMs) {
        entry.expiresAt = Math.min(entry.expiresAt, entry.cachedAt + minAgeMs);
      } else {
        this.entries.delete(key);
      }
    }
    for (const [key, token] of this.inflight) {
      if (key.startsWith(prefix)) {
        token.cappedTtlMs =
          token.cappedTtlMs === null ? inflightCapTtlMs : Math.min(token.cappedTtlMs, inflightCapTtlMs);
      }
    }
  }

  clear(): void {
    for (const token of this.inflight.values()) {
      token.invalidated = true;
    }
    this.entries.clear();
    this.inflight.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export function getMissingDomjudgeEnvVars(): string[] {
  const missing: string[] = [];
  if (!process.env.DOMJUDGE_API_URL?.trim()) missing.push("DOMJUDGE_API_URL");
  if (!process.env.DOMJUDGE_API_USER?.trim()) missing.push("DOMJUDGE_API_USER");
  if (!process.env.DOMJUDGE_API_PASS?.trim()) missing.push("DOMJUDGE_API_PASS");
  return missing;
}

export function describeDomjudgeConfigError(): string {
  const missing = getMissingDomjudgeEnvVars();
  if (missing.length > 0) {
    return `DOMjudge is not configured on this server (missing ${missing.join(", ")}). Set them as runtime env vars in Coolify and redeploy Arena.`;
  }
  return "DOMjudge is not configured (set DOMJUDGE_API_URL, DOMJUDGE_API_USER, DOMJUDGE_API_PASS).";
}

export function getDomjudgeConfig(): DomjudgeConfig | null {
  const baseUrl = process.env.DOMJUDGE_API_URL?.trim();
  const username = process.env.DOMJUDGE_API_USER?.trim();
  const password = process.env.DOMJUDGE_API_PASS?.trim();
  if (!baseUrl || !username || !password) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), username, password };
}

type FetchFn = typeof fetch;

const RETRYABLE_HTTP_STATUS = new Set([429, 502, 503, 504]);

/**
 * Typed CLICS v4 / DOMjudge 8.3 REST client with built-in singleflight fanout cache.
 * Callers must treat cached array/object returns as immutable.
 */
export class DomjudgeClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: FetchFn;
  private readonly getRetries: number;
  private readonly retryBaseDelayMs: number;
  readonly cache: IcpcFanoutCache;

  constructor(
    config: DomjudgeConfig,
    opts?: {
      fetchFn?: FetchFn;
      cache?: IcpcFanoutCache;
      getRetries?: number;
      retryBaseDelayMs?: number;
    },
  ) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.authHeader = `Basic ${Buffer.from(`${config.username}:${config.password}`).toString("base64")}`;
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.fetchFn = opts?.fetchFn ?? fetch;
    this.cache = opts?.cache ?? new IcpcFanoutCache();
    this.getRetries = Math.max(0, Math.min(3, opts?.getRetries ?? 1));
    this.retryBaseDelayMs = Math.max(0, opts?.retryBaseDelayMs ?? 150);
  }

  private async request<T>(
    path: string,
    init?: RequestInit & { responseType?: "json" | "text" | "bytes"; timeoutMs?: number },
  ): Promise<T> {
    const method = (init?.method ?? "GET").toUpperCase();
    const timeoutMs = init?.timeoutMs ?? this.timeoutMs;
    const maxAttempts = method === "GET" && timeoutMs > 3_000 ? 1 + this.getRetries : 1;

    let lastErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0 && this.retryBaseDelayMs > 0) {
        const jitter = Math.round(Math.random() * 80);
        await new Promise((r) => setTimeout(r, this.retryBaseDelayMs * attempt + jitter));
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const externalSignal = init?.signal ?? undefined;
      const combinedSignal = externalSignal
        ? AbortSignal.any([controller.signal, externalSignal])
        : controller.signal;

      try {
        const headers = new Headers(init?.headers);
        headers.set("Authorization", this.authHeader);
        if (!headers.has("Accept") && init?.responseType !== "bytes") {
          headers.set("Accept", "application/json");
        }

        const res = await this.fetchFn(`${this.baseUrl}${path}`, {
          ...init,
          headers,
          signal: combinedSignal,
        });

        if (!res.ok) {
          const body = await res.text().catch(() => "");
          const err = new DomjudgeApiError(res.status, path, body);
          if (attempt + 1 < maxAttempts && RETRYABLE_HTTP_STATUS.has(res.status)) {
            lastErr = err;
            continue;
          }
          throw err;
        }

        if (init?.responseType === "bytes") {
          return new Uint8Array(await res.arrayBuffer()) as unknown as T;
        }
        if (init?.responseType === "text") {
          return (await res.text()) as unknown as T;
        }
        if (res.status === 204) {
          return undefined as unknown as T;
        }
        return (await res.json()) as T;
      } catch (err) {
        if (controller.signal.aborted || externalSignal?.aborted) {
          throw err;
        }
        if (err instanceof DomjudgeApiError && !RETRYABLE_HTTP_STATUS.has(err.status)) {
          throw err;
        }
        lastErr = err;
        if (attempt + 1 >= maxAttempts) throw err;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr;
  }

  // --- Health & Judgehosts ---

  /**
   * Probe DOMjudge via the CCS-standard API info endpoint (`GET /api/v4/info`),
   * returning both the DOMjudge release version and the CCS specification version
   * (e.g. `2023-06` on DOMjudge 9.0.x, `2026-01` on DOMjudge 10+).
   */
  async ping(timeoutMs?: number): Promise<{
    ok: boolean;
    apiVersion?: string;
    domjudgeVersion?: string;
    ccsVersion?: string;
  }> {
    const data = await this.request<{
      version?: string;
      provider?: { name?: string; version?: string };
      domjudge?: { apiversion?: string | number; domjudge_version?: string };
    }>("/info", { timeoutMs });
    return {
      ok: true,
      apiVersion: data.domjudge?.apiversion != null ? String(data.domjudge.apiversion) : undefined,
      domjudgeVersion: data.provider?.version ?? data.domjudge?.domjudge_version,
      ccsVersion: data.version,
    };
  }

  async getJudgehosts(timeoutMs?: number): Promise<DomjudgeJudgehost[]> {
    return this.request<DomjudgeJudgehost[]>("/judgehosts", { timeoutMs });
  }

  async getJudgehostsCached(ttlMs = 3_000, timeoutMs = 2_500): Promise<DomjudgeJudgehost[]> {
    return this.cache.getOrLoad("judgehosts", ttlMs, () => this.getJudgehosts(timeoutMs));
  }

  /** Enable or disable a judgehost via `PUT /api/v4/judgehosts/{hostname}` (form-urlencoded). */
  async setJudgehostEnabled(hostname: string, enabled: boolean): Promise<DomjudgeJudgehost[]> {
    const body = new URLSearchParams({ enabled: enabled ? "true" : "false" });
    return this.request<DomjudgeJudgehost[]>(`/judgehosts/${encodeSegment(hostname)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
  }

  // --- Contests ---

  async listContests(timeoutMs?: number): Promise<ClicsContest[]> {
    return this.request<ClicsContest[]>("/contests", { timeoutMs });
  }

  async getContest(contestId: string, timeoutMs?: number): Promise<ClicsContest> {
    return this.request<ClicsContest>(`/contests/${encodeSegment(contestId)}`, { timeoutMs });
  }

  async getContestCached(contestId: string, ttlMs = 10_000, timeoutMs = 3_000): Promise<ClicsContest> {
    return this.cache.getOrLoad(`c:${contestId}:meta`, ttlMs, () => this.getContest(contestId, timeoutMs));
  }

  async getContestState(contestId: string, timeoutMs?: number): Promise<ClicsContestState> {
    return this.request<ClicsContestState>(`/contests/${encodeSegment(contestId)}/state`, { timeoutMs });
  }

  /**
   * DOMjudge 9.0 requires `application/x-www-form-urlencoded` with `id` matching the contest external ID
   * and forbids sending `start_time` and `scoreboard_thaw_time` in the same request.
   */
  private async patchContest(
    contestId: string,
    fields: Record<string, string>,
    opts?: { force?: boolean; invalidateSuffix?: string },
  ): Promise<void> {
    const body = new URLSearchParams({ id: contestId, ...fields });
    if (opts?.force) body.set("force", "true");
    await this.request<unknown>(`/contests/${encodeSegment(contestId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    this.cache.invalidatePrefix(`c:${contestId}:${opts?.invalidateSuffix ?? ""}`);
  }

  async updateContestStartTime(
    contestId: string,
    startTimeIso: string,
    opts?: { force?: boolean },
  ): Promise<void> {
    await this.patchContest(contestId, { start_time: startTimeIso }, { force: opts?.force });
  }

  async thawContestScoreboard(
    contestId: string,
    thawTimeIso: string,
    opts?: { force?: boolean },
  ): Promise<void> {
    await this.patchContest(
      contestId,
      { scoreboard_thaw_time: thawTimeIso },
      { force: opts?.force, invalidateSuffix: "scoreboard" },
    );
  }

  /**
   * Create a new contest in DOMjudge via `POST /api/v4/contests` (ICPC CCS `contest.yaml`).
   * Returns the created DOMjudge contest ID.
   */
  async createContest(params: {
    id: string;
    name: string;
    formalName?: string;
    startsAt: Date;
    endsAt: Date;
    freezeBeforeEndMs?: number;
    penaltyTimeMin?: number;
  }): Promise<string> {
    const yaml = buildContestYaml(params);
    const form = new FormData();
    form.append("yaml", new Blob([yaml], { type: "application/x-yaml" }), "contest.yaml");

    const res = await this.request<string | { id?: string }>("/contests", {
      method: "POST",
      body: form,
    });
    const createdId =
      typeof res === "string"
        ? res.trim()
        : typeof res?.id === "string"
          ? res.id.trim()
          : "";
    if (!createdId) {
      throw new Error("DOMjudge created the contest but returned an empty contest ID.");
    }
    return createdId;
  }

  async listLanguages(contestId: string, timeoutMs?: number): Promise<ClicsLanguage[]> {
    return this.request<ClicsLanguage[]>(`/contests/${encodeSegment(contestId)}/languages`, { timeoutMs });
  }

  // --- Problems ---

  async listProblems(contestId: string): Promise<ClicsProblem[]> {
    return this.request<ClicsProblem[]>(`/contests/${encodeSegment(contestId)}/problems`);
  }

  async listProblemsCached(contestId: string, ttlMs = 15_000): Promise<readonly ClicsProblem[]> {
    return this.cache.getOrLoad(`c:${contestId}:problems`, ttlMs, () => this.listProblems(contestId));
  }

  async uploadProblemZip(
    contestId: string,
    zipBytes: Uint8Array,
    opts?: { problemId?: string; filename?: string; timeoutMs?: number },
  ): Promise<{ problem_id: string; messages?: unknown }> {
    const form = new FormData();
    const part: BlobPart =
      zipBytes.buffer instanceof ArrayBuffer && zipBytes.byteOffset === 0 && zipBytes.byteLength === zipBytes.buffer.byteLength
        ? zipBytes.buffer
        : zipBytes.slice();
    const blob = new Blob([part], { type: "application/zip" });
    form.append("zip", blob, opts?.filename ?? "problem.zip");
    if (opts?.problemId) {
      form.append("problem", opts.problemId);
    }

    const res = await this.request<{ problem_id: string; messages?: unknown }>(
      `/contests/${encodeSegment(contestId)}/problems`,
      { method: "POST", body: form, timeoutMs: opts?.timeoutMs ?? 120_000 },
    );
    this.cache.invalidatePrefix(`c:${contestId}:`);
    return res;
  }

  /**
   * Streams a CDP problem `.zip` directly from disk to DOMjudge via `fs.openAsBlob`
   * so large packages (50–200 MB) do not duplicate archive bytes on the Node.js heap.
   */
  async uploadProblemZipFile(
    contestId: string,
    zipFilePath: string,
    opts?: { problemId?: string; filename?: string; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ problem_id: string; messages?: unknown }> {
    const { openAsBlob } = await import("node:fs");
    const form = new FormData();
    const blob = await openAsBlob(zipFilePath, { type: "application/zip" });
    form.append("zip", blob, opts?.filename ?? "problem.zip");
    if (opts?.problemId) {
      form.append("problem", opts.problemId);
    }

    const res = await this.request<{ problem_id: string; messages?: unknown }>(
      `/contests/${encodeSegment(contestId)}/problems`,
      { method: "POST", body: form, timeoutMs: opts?.timeoutMs ?? 180_000, signal: opts?.signal },
    );
    this.cache.invalidatePrefix(`c:${contestId}:`);
    return res;
  }

  async unlinkProblem(contestId: string, problemId: string): Promise<void> {
    await this.request<void>(
      `/contests/${encodeSegment(contestId)}/problems/${encodeSegment(problemId)}`,
      { method: "DELETE" },
    );
    this.cache.invalidatePrefix(`c:${contestId}:`);
  }

  async getProblemStatementPdf(contestId: string, problemId: string): Promise<Uint8Array> {
    return this.request<Uint8Array>(
      `/contests/${encodeSegment(contestId)}/problems/${encodeSegment(problemId)}/statement`,
      { headers: { Accept: "application/pdf" }, responseType: "bytes" },
    );
  }

  // --- Teams & Groups ---

  async listGroups(contestId: string): Promise<Array<{ id: string; name: string; hidden?: boolean }>> {
    return this.request<Array<{ id: string; name: string; hidden?: boolean }>>(
      `/contests/${encodeSegment(contestId)}/groups`,
    );
  }

  async listTeams(contestId: string): Promise<ClicsTeam[]> {
    return this.request<ClicsTeam[]>(`/contests/${encodeSegment(contestId)}/teams`);
  }

  async upsertTeam(
    contestId: string,
    team: {
      id?: string;
      name: string;
      display_name?: string;
      group_ids?: string[];
      organization_id?: string | null;
      location?: { description?: string | null } | null;
    },
  ): Promise<ClicsTeam> {
    const cid = encodeSegment(contestId);
    const id = team.id?.trim() || domjudgeTeamExternalId(team.name);
    const res = await this.request<ClicsTeam>(`/contests/${cid}/teams`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...team, id }),
    });
    this.cache.invalidatePrefix(`c:${contestId}:scoreboard`);
    return res;
  }

  // --- Submissions & Judgements ---

  async submitSolution(
    contestId: string,
    params: { problemId: string; languageId: string; code: string; filename: string; teamId?: string },
  ): Promise<ClicsSubmission> {
    const form = new FormData();
    form.append("problem_id", params.problemId);
    form.append("language_id", params.languageId);
    if (params.teamId) {
      form.append("team_id", params.teamId);
    }
    const blob = new Blob([params.code], { type: "text/plain" });
    form.append("code[]", blob, params.filename);

    const res = await this.request<ClicsSubmission>(
      `/contests/${encodeSegment(contestId)}/submissions`,
      { method: "POST", body: form },
    );
    // Keep a 1.5s coalescing floor so burst submissions don't stampede DOMjudge GET /submissions.
    // The submitting team receives its new PENDING submission directly from POST /submit.
    this.cache.softExpirePrefix(`c:${contestId}:submissions`, 1_500, 1_500);
    return res;
  }

  async getSubmission(contestId: string, submissionId: string, timeoutMs?: number): Promise<ClicsSubmission> {
    return this.request<ClicsSubmission>(
      `/contests/${encodeSegment(contestId)}/submissions/${encodeSegment(submissionId)}`,
      { timeoutMs },
    );
  }

  async listSubmissions(contestId: string): Promise<ClicsSubmission[]> {
    return this.request<ClicsSubmission[]>(`/contests/${encodeSegment(contestId)}/submissions`);
  }

  async listSubmissionsCached(contestId: string, ttlMs = 3_000): Promise<readonly ClicsSubmission[]> {
    return this.cache.getOrLoad(`c:${contestId}:submissions`, ttlMs, () => this.listSubmissions(contestId));
  }

  async getSubmissionSourceCode(contestId: string, submissionId: string): Promise<DecodedSubmissionFile[]> {
    const raw = await this.request<ClicsSubmissionSourceCode[]>(
      `/contests/${encodeSegment(contestId)}/submissions/${encodeSegment(submissionId)}/source-code`,
    );
    return raw.map((f) => ({
      id: f.id,
      filename: f.filename,
      source: Buffer.from(f.source ?? "", "base64").toString("utf8"),
    }));
  }

  async listJudgements(contestId: string): Promise<ClicsJudgement[]> {
    return this.request<ClicsJudgement[]>(`/contests/${encodeSegment(contestId)}/judgements`);
  }

  async listJudgementsCached(contestId: string, ttlMs = 3_000): Promise<readonly ClicsJudgement[]> {
    return this.cache.getOrLoad(`c:${contestId}:judgements`, ttlMs, () => this.listJudgements(contestId));
  }

  async listJudgementsForSubmission(
    contestId: string,
    submissionId: string,
    timeoutMs?: number,
  ): Promise<ClicsJudgement[]> {
    return this.request<ClicsJudgement[]>(
      `/contests/${encodeSegment(contestId)}/judgements?submission_id=${encodeURIComponent(submissionId)}`,
      timeoutMs !== undefined ? { timeoutMs } : undefined,
    );
  }

  async listRunsForJudgement(contestId: string, judgementId: string): Promise<ClicsRun[]> {
    return this.request<ClicsRun[]>(
      `/contests/${encodeSegment(contestId)}/runs?judging_id=${encodeURIComponent(judgementId)}`,
    );
  }

  // --- Clarifications ---

  async listClarifications(contestId: string): Promise<ClicsClarification[]> {
    return this.request<ClicsClarification[]>(`/contests/${encodeSegment(contestId)}/clarifications`);
  }

  async listClarificationsCached(contestId: string, ttlMs = 4_000): Promise<readonly ClicsClarification[]> {
    return this.cache.getOrLoad(`c:${contestId}:clarifications`, ttlMs, () => this.listClarifications(contestId));
  }

  async createClarification(
    contestId: string,
    payload: {
      text: string;
      problem_id?: string | null;
      from_team_id?: string | null;
      to_team_id?: string | null;
      reply_to_id?: string | null;
    },
  ): Promise<ClicsClarification> {
    const res = await this.request<ClicsClarification>(
      `/contests/${encodeSegment(contestId)}/clarifications`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    this.cache.softExpirePrefix(`c:${contestId}:clarifications`);
    return res;
  }

  // --- Scoreboard ---

  async getScoreboard(contestId: string, opts?: { publicOnly?: boolean }): Promise<ClicsScoreboard> {
    const qs = opts?.publicOnly ? "?public=true" : "";
    return this.request<ClicsScoreboard>(`/contests/${encodeSegment(contestId)}/scoreboard${qs}`);
  }

  async getScoreboardCached(
    contestId: string,
    opts?: { publicOnly?: boolean; ttlMs?: number },
  ): Promise<Readonly<ClicsScoreboard>> {
    const key = `c:${contestId}:scoreboard:${opts?.publicOnly ? "pub" : "all"}`;
    return this.cache.getOrLoad(key, opts?.ttlMs ?? 3_000, () => this.getScoreboard(contestId, opts));
  }

  /**
   * Fetch the full non-streaming CLICS Event Feed (NDJSON) for the official ICPC Tools Resolver.
   * Defaults to `strict=true` so DOMjudge-only extension fields do not trip strict CCS consumers.
   */
  async getEventFeedSnapshot(
    contestId: string,
    opts?: { timeoutMs?: number; strict?: boolean },
  ): Promise<string> {
    const timeoutMs = opts?.timeoutMs ?? 20_000;
    const strict = opts?.strict ?? true;
    const qs = strict ? "stream=false&strict=true" : "stream=false";
    return this.request<string>(`/contests/${encodeSegment(contestId)}/event-feed?${qs}`, {
      headers: { Accept: "application/x-ndjson, application/json" },
      responseType: "text",
      timeoutMs,
    });
  }

  /** Bust all cached submissions, judgements, scoreboards, and clarifications for a contest. */
  invalidateContestCache(contestId: string): void {
    this.cache.invalidatePrefix(`c:${contestId}:`);
  }
}

/** Format lab/seat into a CCS `location` object for DOMjudge team sync, or `undefined` if unset. */
export function formatDomjudgeTeamLocation(
  lab: string | null | undefined,
  seat: string | null | undefined,
): { description: string } | undefined {
  const parts = [lab?.trim(), seat?.trim()].filter((v): v is string => Boolean(v));
  return parts.length > 0 ? { description: parts.join(" · ") } : undefined;
}

/** Build a DOMjudge-safe external team ID (`[a-z0-9_-]`, max 36 chars, never empty). */
export function domjudgeTeamExternalId(label: string, uniqueSeed?: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, uniqueSeed ? 24 : 36);
  const suffix = uniqueSeed
    ? uniqueSeed.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 8)
    : "";
  if (slug && suffix) return `${slug}-${suffix}`;
  if (slug) return slug;
  if (suffix) return `team-${suffix}`;
  return "team";
}

/** Format a millisecond duration as `H:MM:SS` for DOMjudge `contest.yaml`. */
export function formatDurationHms(durationMs: number): string {
  const totalSec = Math.max(60, Math.round(durationMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Build a safe ICPC CCS `contest.yaml` payload for `POST /api/v4/contests`.
 * Uses JSON-quoted YAML double-quoted scalars to prevent YAML injection from titles.
 */
export function buildContestYaml(params: {
  id: string;
  name: string;
  formalName?: string;
  startsAt: Date;
  endsAt: Date;
  freezeBeforeEndMs?: number;
  penaltyTimeMin?: number;
}): string {
  const safeId = params.id
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36) || "contest";
  const safeName = params.name.replace(/[\r\n]+/g, " ").trim() || safeId;
  const safeFormal = (params.formalName ?? safeName).replace(/[\r\n]+/g, " ").trim() || safeName;
  const durationMs = Math.max(60_000, params.endsAt.getTime() - params.startsAt.getTime());
  const penalty = Math.max(0, Math.min(120, Math.round(params.penaltyTimeMin ?? 20)));

  // DOMjudge parses `start_time` with PHP `DateTime::ISO8601` (`Y-m-d\TH:i:sO`), which rejects `.000` milliseconds.
  const startTimeIso = params.startsAt.toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const lines = [
    `id: ${safeId}`,
    `name: ${JSON.stringify(safeName)}`,
    `formal_name: ${JSON.stringify(safeFormal)}`,
    `start_time: ${JSON.stringify(startTimeIso)}`,
    `duration: ${formatDurationHms(durationMs)}`,
    `penalty_time: ${penalty}`,
  ];
  if (params.freezeBeforeEndMs && params.freezeBeforeEndMs > 0 && params.freezeBeforeEndMs < durationMs) {
    lines.push(`scoreboard_freeze_duration: ${formatDurationHms(params.freezeBeforeEndMs)}`);
  }
  return `${lines.join("\n")}\n`;
}

const globalForDomjudge = globalThis as typeof globalThis & {
  __pxlDomjudgeClient?: { sig: string; client: DomjudgeClient } | null;
};

/** Singleton DOMjudge client for Arena server routes (shared across Next.js standalone chunks via globalThis). */
export function getDomjudgeClient(): DomjudgeClient | null {
  const cfg = getDomjudgeConfig();
  if (!cfg) {
    globalForDomjudge.__pxlDomjudgeClient = null;
    return null;
  }
  const sig = `${cfg.baseUrl}|${cfg.username}|${cfg.password}`;
  let current = globalForDomjudge.__pxlDomjudgeClient;
  if (!current || current.sig !== sig) {
    current = { sig, client: new DomjudgeClient(cfg) };
    globalForDomjudge.__pxlDomjudgeClient = current;
  }
  return current.client;
}

export const JURY_VERIFY_TEAM_NAME = "PXL Jury Verification";

/**
 * Resolve or create a hidden System/Jury verification team in DOMjudge so model-solution
 * verification and integration canary probes never appear on public scoreboards or trigger balloons.
 */
export async function resolveOrCreateJuryTeamId(
  dj: DomjudgeClient,
  djContestId: string,
): Promise<string> {
  const [teams, groups] = await Promise.all([
    dj.listTeams(djContestId),
    dj.listGroups(djContestId),
  ]);
  const hiddenGroupIds = new Set(groups.filter((g) => g.hidden).map((g) => g.id));
  const existing = teams.find(
    (t) =>
      (t.id === "pxl-jury-verify" ||
        t.name === JURY_VERIFY_TEAM_NAME ||
        t.display_name === JURY_VERIFY_TEAM_NAME ||
        /^(domjudge|jury|system)$/i.test(t.name.trim())) &&
      (t.group_ids ?? []).some((gid) => hiddenGroupIds.has(gid)),
  );
  if (existing) return existing.id;

  const hiddenGroup =
    groups.find((g) => g.hidden && /system|jury|observer/i.test(g.name)) ??
    groups.find((g) => g.hidden);
  if (!hiddenGroup) {
    throw new Error(
      "No hidden System/Jury group found in DOMjudge. Refusing to create a visible verification team on the public scoreboard.",
    );
  }
  const created = await dj.upsertTeam(djContestId, {
    id: "pxl-jury-verify",
    name: JURY_VERIFY_TEAM_NAME,
    display_name: JURY_VERIFY_TEAM_NAME,
    group_ids: [hiddenGroup.id],
  });
  return created.id;
}
