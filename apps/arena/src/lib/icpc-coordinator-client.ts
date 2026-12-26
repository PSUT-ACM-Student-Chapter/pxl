import { timingSafeEqual } from "node:crypto";

export type CoordinatorConfig = {
  baseUrl: string;
  secret: string;
};

export type CoordinatorTicket = {
  jobId: string;
  kind: "submission" | "shadow_testcase" | "ide_run";
  contestId?: string | null;
  submissionId?: string | null;
  problemId?: string | null;
  manifestSha256?: string | null;
  sourceSha256?: string | null;
  teamId?: string | null;
  priority: number;
  requiredPool: "reference" | "official" | "ide" | "emergency" | "any";
  attemptEpoch?: number;
  enqueuedAtMs?: number;
};

export type CoordinatorClaimedTicket = CoordinatorTicket & {
  attemptEpoch: number;
  leaseTtlMs: number;
  leaseExpiresAtMs: number;
  hardDeadlineAtMs: number;
  queuedDepthAfter: number;
};

const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 15_000;
const PUSH_TIMEOUT_MS = 800;
const CLAIM_TIMEOUT_MS = 4_500;

type CircuitState = {
  consecutiveFailures: number;
  openUntilMs: number;
};

const globalForCoordinator = globalThis as typeof globalThis & {
  __pxlCoordinatorCircuit?: CircuitState;
};

function getCircuit(): CircuitState {
  return (globalForCoordinator.__pxlCoordinatorCircuit ??= {
    consecutiveFailures: 0,
    openUntilMs: 0,
  });
}

export function resetCoordinatorCircuitForTests(): void {
  const c = getCircuit();
  c.consecutiveFailures = 0;
  c.openUntilMs = 0;
}

/**
 * Parses and validates opt-in coordinator configuration from environment variables.
 * Strictly returns `null` when unset or invalid so default Postgres-only deployments incur
 * zero allocations, zero timers, and zero network calls.
 */
export function parseCoordinatorConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): CoordinatorConfig | null {
  const rawUrl = env.PXL_COORDINATOR_URL?.trim() ?? "";
  const secret = env.PXL_COORDINATOR_SECRET?.trim() ?? "";
  if (!rawUrl || secret.length < 16) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;

  const baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  return { baseUrl, secret };
}

export function isCoordinatorEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return parseCoordinatorConfig(env) !== null;
}

/**
 * Constant-time verification of the shared coordinator secret for Arena's sliding-window
 * recovery endpoint (`GET /api/judge-workers/coordinator/pending`).
 * Compares UTF-8 byte lengths (not UTF-16 string lengths) before calling timingSafeEqual so
 * multi-byte characters cannot trigger a RangeError length oracle.
 */
export function verifyCoordinatorSecret(
  presented: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  const exp = expected?.trim() ?? "";
  const got = presented?.trim() ?? "";
  const expBuf = Buffer.from(exp, "utf8");
  const gotBuf = Buffer.from(got, "utf8");
  if (expBuf.length < 16 || gotBuf.length !== expBuf.length) return false;
  return timingSafeEqual(gotBuf, expBuf);
}

function extractCoordinatorBearer(request: Request): string | null {
  const auth = request.headers.get("authorization")?.trim() ?? "";
  if (auth.length > 7 && auth.slice(0, 7).toLowerCase() === "bearer ") {
    return auth.slice(7).trim() || null;
  }
  return request.headers.get("x-pxl-coordinator-secret")?.trim() || null;
}

export function verifyCoordinatorRequestAuth(
  request: Request,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { configured: boolean; authorized: boolean } {
  const expected = env.PXL_COORDINATOR_SECRET?.trim() ?? "";
  if (Buffer.byteLength(expected, "utf8") < 16) {
    return { configured: false, authorized: false };
  }
  const presented = extractCoordinatorBearer(request);
  return {
    configured: true,
    authorized: verifyCoordinatorSecret(presented, expected),
  };
}

export function isCoordinatorCircuitOpen(nowMs = Date.now()): boolean {
  return getCircuit().openUntilMs > nowMs;
}

function recordCoordinatorSuccess(): void {
  const c = getCircuit();
  c.consecutiveFailures = 0;
  c.openUntilMs = 0;
}

function recordCoordinatorFailure(nowMs = Date.now()): void {
  const c = getCircuit();
  c.consecutiveFailures += 1;
  if (c.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
    c.openUntilMs = nowMs + CIRCUIT_COOLDOWN_MS;
  }
}

async function postCoordinator<T>(
  path: string,
  body: unknown,
  timeoutMs: number,
  opts?: {
    config?: CoordinatorConfig | null;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    signal?: AbortSignal;
  },
): Promise<{ ok: boolean; status: number; data?: T }> {
  const cfg = opts?.config !== undefined ? opts.config : parseCoordinatorConfig();
  if (!cfg) return { ok: false, status: 0 };

  const nowMs = opts?.nowMs ?? Date.now();
  if (isCoordinatorCircuitOpen(nowMs)) {
    return { ok: false, status: 0 };
  }

  const doFetch = opts?.fetchImpl ?? fetch;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = opts?.signal ? AbortSignal.any([timeoutSignal, opts.signal]) : timeoutSignal;
  try {
    const res = await doFetch(`${cfg.baseUrl}${path}`, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.secret}`,
      },
      body: JSON.stringify(body),
      signal: combinedSignal,
    });
    if (res.status >= 500 || res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) {
      void res.body?.cancel().catch(() => {});
      recordCoordinatorFailure(nowMs);
      return { ok: false, status: res.status };
    }
    recordCoordinatorSuccess();
    const data = (await res.json().catch(() => undefined)) as T | undefined;
    return { ok: res.ok, status: res.status, data };
  } catch {
    // Caller-initiated abort (e.g. worker disconnect) should not trip the outage circuit breaker.
    if (!opts?.signal?.aborted) {
      recordCoordinatorFailure(nowMs);
    }
    return { ok: false, status: 0 };
  }
}

/** Shared mapper turning newly inserted judge_jobs rows into tiny metadata-only coordinator tickets. */
export function buildCoordinatorTickets(
  rows: ReadonlyArray<{
    id: string;
    kind?: "submission" | "shadow_testcase" | "ide_run";
    contestId?: string | null;
    submissionId?: string | null;
    problemId?: string | null;
    teamId?: string | null;
    priority?: number;
    requiredPool?: "reference" | "official" | "ide" | "emergency" | "any";
    payloadJson?: unknown;
  }>,
  defaults?: {
    kind?: "submission" | "shadow_testcase" | "ide_run";
    requiredPool?: "reference" | "official" | "ide" | "emergency" | "any";
    limit?: number;
  },
): CoordinatorTicket[] {
  const limit = defaults?.limit ?? 64;
  const out: CoordinatorTicket[] = [];
  for (const j of rows) {
    if (out.length >= limit) break;
    const p = (j.payloadJson ?? {}) as Record<string, unknown>;
    out.push({
      jobId: j.id,
      kind: j.kind ?? defaults?.kind ?? "submission",
      contestId: j.contestId ?? null,
      submissionId: j.submissionId ?? null,
      problemId: j.problemId ?? null,
      manifestSha256: typeof p.manifestSha256 === "string" ? p.manifestSha256 : null,
      sourceSha256: typeof p.sourceSha256 === "string" ? p.sourceSha256 : null,
      teamId: j.teamId ?? null,
      priority: j.priority ?? 0,
      requiredPool: j.requiredPool ?? defaults?.requiredPool ?? "official",
      attemptEpoch: 0,
    });
  }
  return out;
}

/** Fire-and-forget enqueue of a tiny metadata ticket to the external Go coordinator. */
export async function pushCoordinatorTicket(
  ticket: CoordinatorTicket,
  opts?: { config?: CoordinatorConfig | null; fetchImpl?: typeof fetch; nowMs?: number },
): Promise<boolean> {
  const res = await postCoordinator<{ ok?: boolean; enqueued?: boolean }>(
    "/v1/enqueue",
    {
      jobId: ticket.jobId,
      kind: ticket.kind,
      ...(ticket.contestId ? { contestId: ticket.contestId } : {}),
      ...(ticket.submissionId ? { submissionId: ticket.submissionId } : {}),
      ...(ticket.problemId ? { problemId: ticket.problemId } : {}),
      ...(ticket.manifestSha256 ? { manifestSha256: ticket.manifestSha256 } : {}),
      ...(ticket.sourceSha256 ? { sourceSha256: ticket.sourceSha256 } : {}),
      ...(ticket.teamId ? { teamId: ticket.teamId } : {}),
      priority: ticket.priority,
      requiredPool: ticket.requiredPool,
      attemptEpoch: ticket.attemptEpoch ?? 0,
      enqueuedAtMs: ticket.enqueuedAtMs ?? Date.now(),
    },
    PUSH_TIMEOUT_MS,
    opts,
  );
  return res.ok;
}

/**
 * Bounded fire-and-forget batch push for bulk enqueues (rejudge/shadow preview).
 * Caps fan-out concurrency to 4 and at most 64 tickets; any deeper backlog is drained via
 * coordinator's sliding-window Postgres refill so bulk operations never burst-load the VPS.
 */
export async function pushCoordinatorTicketsBatch(
  tickets: CoordinatorTicket[],
  opts?: { config?: CoordinatorConfig | null; fetchImpl?: typeof fetch; nowMs?: number },
): Promise<void> {
  if (tickets.length === 0) return;
  const cfg = opts?.config !== undefined ? opts.config : parseCoordinatorConfig();
  if (!cfg || isCoordinatorCircuitOpen(opts?.nowMs ?? Date.now())) return;
  const slice = tickets.slice(0, 64);
  const CONCURRENCY = 4;
  for (let i = 0; i < slice.length; i += CONCURRENCY) {
    if (isCoordinatorCircuitOpen(opts?.nowMs ?? Date.now())) break;
    await Promise.all(
      slice.slice(i, i + CONCURRENCY).map((t) => pushCoordinatorTicket(t, { ...opts, config: cfg })),
    );
  }
}

/**
 * Bounded fire-and-forget batch ack for canceled/discarded queued jobs.
 * Caps fan-out concurrency to 4 and at most 64 job IDs so bulk cancellations never burst sockets.
 */
export async function ackCoordinatorJobsBatch(
  jobIds: ReadonlyArray<string>,
  opts?: { config?: CoordinatorConfig | null; fetchImpl?: typeof fetch; nowMs?: number },
): Promise<void> {
  if (jobIds.length === 0) return;
  const cfg = opts?.config !== undefined ? opts.config : parseCoordinatorConfig();
  if (!cfg || isCoordinatorCircuitOpen(opts?.nowMs ?? Date.now())) return;
  const slice = jobIds.slice(0, 64);
  const CONCURRENCY = 4;
  for (let i = 0; i < slice.length; i += CONCURRENCY) {
    if (isCoordinatorCircuitOpen(opts?.nowMs ?? Date.now())) break;
    await Promise.all(
      slice.slice(i, i + CONCURRENCY).map((jobId) => ackCoordinatorJob({ jobId, attemptEpoch: 0 }, { ...opts, config: cfg })),
    );
  }
}

/** Optional coordinator claim call returning null on outage so Arena falls back cleanly to Postgres. */
export async function claimCoordinatorTickets(
  req: {
    workerId: string;
    pool: "reference" | "official" | "ide" | "emergency";
    eligiblePools?: Array<"reference" | "official" | "ide" | "emergency" | "any">;
    scopedContestId?: string | null;
    warmProblems?: string[];
    maxJobs?: number;
    waitMs?: number;
  },
  opts?: { config?: CoordinatorConfig | null; fetchImpl?: typeof fetch; nowMs?: number; signal?: AbortSignal },
): Promise<CoordinatorClaimedTicket[] | null> {
  const waitMs = Math.max(0, Math.min(4_000, req.waitMs ?? 0));
  const res = await postCoordinator<{ ok?: boolean; tickets?: CoordinatorClaimedTicket[] }>(
    "/v1/claim",
    {
      workerId: req.workerId,
      pool: req.pool,
      ...(req.eligiblePools && req.eligiblePools.length > 0 ? { eligiblePools: req.eligiblePools } : {}),
      ...(req.scopedContestId ? { scopedContestId: req.scopedContestId } : {}),
      ...(req.warmProblems && req.warmProblems.length > 0 ? { warmProblems: req.warmProblems } : {}),
      maxJobs: req.maxJobs ?? 1,
      waitMs,
    },
    Math.max(CLAIM_TIMEOUT_MS, waitMs + 1_500),
    opts,
  );
  if (!res.ok || !res.data?.ok || !Array.isArray(res.data.tickets)) {
    return null;
  }
  return res.data.tickets;
}

/** Forwards live worker progress heartbeat to the coordinator (no-op when disabled). */
export async function heartbeatCoordinatorJob(
  req: {
    jobId: string;
    workerId: string;
    attemptEpoch: number;
    stage: string;
    progressIndex: number;
    totalCases?: number;
    contestId?: string | null;
  },
  opts?: { config?: CoordinatorConfig | null; fetchImpl?: typeof fetch; nowMs?: number },
): Promise<boolean> {
  const res = await postCoordinator<{ ok?: boolean }>(
    "/v1/heartbeat",
    {
      jobId: req.jobId,
      workerId: req.workerId,
      attemptEpoch: req.attemptEpoch,
      stage: req.stage,
      progressIndex: req.progressIndex,
      ...(req.totalCases ? { totalCases: req.totalCases } : {}),
      ...(req.contestId ? { contestId: req.contestId } : {}),
    },
    PUSH_TIMEOUT_MS,
    opts,
  );
  return res.ok;
}

/** Notifies coordinator that a job reached terminal verdict so its RAM ticket is released. */
export async function ackCoordinatorJob(
  req: { jobId: string; workerId?: string; attemptEpoch: number },
  opts?: { config?: CoordinatorConfig | null; fetchImpl?: typeof fetch; nowMs?: number },
): Promise<boolean> {
  const res = await postCoordinator<{ ok?: boolean }>("/v1/ack", req, PUSH_TIMEOUT_MS, opts);
  return res.ok;
}

/** Notifies coordinator to requeue a failed, released, or reference-escalated job. */
export async function nackCoordinatorJob(
  req: {
    jobId: string;
    workerId: string;
    attemptEpoch: number;
    reason?: string;
    requeuePool?: "reference" | "official" | "ide" | "emergency" | "any";
    release?: boolean;
  },
  opts?: { config?: CoordinatorConfig | null; fetchImpl?: typeof fetch; nowMs?: number },
): Promise<boolean> {
  const res = await postCoordinator<{ ok?: boolean }>("/v1/nack", req, PUSH_TIMEOUT_MS, opts);
  return res.ok;
}
