import "server-only";

import { getIcpcContestProblemsCached, readProblemTestcaseByOrdinal } from "@/lib/icpc";
import { getDomjudgeClient, type DomjudgeClient } from "@/lib/icpc-client";
import { createMemoryLru } from "@/lib/icpc-judge-cache";
import {
  buildJudgeSandboxCacheKey,
  isDomjudgeJudgementFinal,
  mapDomjudgeLanguageToSandbox,
  pickFirstFailingOrdinal,
  shouldPreRunVerdict,
} from "@/lib/icpc-judge-sandbox-policy";
import { getGlobalTtlCache } from "@/lib/icpc-runtime-cache";
import {
  getCachedDomjudgeSubmissionJudgementAndRuns,
  getCachedDomjudgeSubmissionMeta,
  getCachedDomjudgeSubmissionSource,
} from "@/lib/icpc-submissions";
import type { Language } from "@/lib/ide";
import { timedRun } from "@/lib/ide-runner";
import { getPistonConcurrencyGate } from "@/lib/ide-runner-queue";

export type TestcaseRunOutput = {
  ordinal: number;
  ok: boolean;
  verdict: string;
  stdout: string;
  stderr: string;
  compileOutput: string;
  runtimeMs: number | null;
  truncated: boolean;
  error?: string;
};

export type CachedSandboxOutcome =
  | { status: "ok"; data: TestcaseRunOutput }
  | { status: "error"; error: string };

export const JUDGE_SANDBOX_RUN_TTL_MS = 10 * 60_000;
export const judgeSandboxRunCache = getGlobalTtlCache<CachedSandboxOutcome>("icpc:judge-sandbox-run", 96);

export async function runCodeOnTestcase(
  language: Language,
  source: string,
  ordinal: number,
  input: string,
  expectedOutput: string | null,
): Promise<TestcaseRunOutput> {
  try {
    const { result } = await timedRun(language, source, [
      { input, expected: expectedOutput ?? undefined },
    ]);
    if (!result.ok) {
      return {
        ordinal,
        ok: false,
        verdict: "ERROR",
        stdout: "",
        stderr: "",
        compileOutput: "",
        runtimeMs: null,
        truncated: false,
        error: result.error || "Sandbox runner unavailable.",
      };
    }
    const r = result.runs[0];
    return {
      ordinal,
      ok: true,
      verdict: r?.verdict ?? "ok",
      stdout: r?.stdout ?? "",
      stderr: r?.stderr ?? "",
      compileOutput: result.compile ?? "",
      runtimeMs: r?.ms ?? null,
      truncated: Boolean(r?.truncated),
    };
  } catch (err) {
    return {
      ordinal,
      ok: false,
      verdict: "ERROR",
      stdout: "",
      stderr: "",
      compileOutput: "",
      runtimeMs: null,
      truncated: false,
      error: err instanceof Error ? err.message : "Could not execute submission in sandbox.",
    };
  }
}

export async function runOrGetCachedJudgeTestcase(params: {
  djContestId: string;
  contestId: string;
  submissionId: string;
  problemId: string;
  statementVersion: number;
  ordinal: number;
  language: Language;
  source: string;
  force?: boolean;
}): Promise<CachedSandboxOutcome> {
  const runCacheKey = buildJudgeSandboxCacheKey({
    djContestId: params.djContestId,
    contestId: params.contestId,
    submissionId: params.submissionId,
    problemId: params.problemId,
    statementVersion: params.statementVersion,
    ordinal: params.ordinal,
  });
  if (params.force) {
    judgeSandboxRunCache.delete(runCacheKey);
  }
  return judgeSandboxRunCache.getOrLoad(
    runCacheKey,
    JUDGE_SANDBOX_RUN_TTL_MS,
    async (): Promise<CachedSandboxOutcome> => {
      const tc = await readProblemTestcaseByOrdinal(params.contestId, params.problemId, params.ordinal, {
        maxBytes: 256 * 1024,
        versionKey: params.statementVersion,
      });
      if (tc.status === "missing_zip") {
        return { status: "error", error: "Problem package ZIP is not cached on disk." };
      }
      if (tc.status === "missing_testcase") {
        return { status: "error", error: `Testcase #${params.ordinal} not found in problem package.` };
      }
      const data = await runCodeOnTestcase(
        params.language,
        params.source,
        params.ordinal,
        tc.input,
        tc.expectedOutput,
      );
      return { status: "ok", data };
    },
    (val) => val.status === "ok" && val.data.ok,
  );
}

// ---------------------------------------------------------------------------
// Bounded background pre-runner (concurrency = 1, yields when Piston is busy)
// ---------------------------------------------------------------------------

type PistonPreRunTask = {
  key: string;
  run: () => Promise<void>;
  resolve: () => void;
};

type PreRunQueueState = {
  active: boolean;
  pistonQueue: PistonPreRunTask[];
  inFlightKeys: Set<string>;
  activeDomjudgeWaiters: number;
  cooldownUntilMs: ReturnType<typeof createMemoryLru<number>>;
  contestPreWarmLastMs: ReturnType<typeof createMemoryLru<number>>;
};

const MAX_PRE_RUN_QUEUE = 12;
const MAX_DOMJUDGE_WAITERS = 8;
const TERMINAL_COOLDOWN_MS = 4 * 60_000;
const TRANSIENT_COOLDOWN_MS = 15_000;
const CONTEST_PREWARM_MIN_INTERVAL_MS = 5_000;
const DOMJUDGE_WAIT_DELAYS_MS = [1_200, 1_500, 2_000, 2_500, 3_000, 3_500];

const globalForPreRun = globalThis as typeof globalThis & {
  __pxlJudgePreRunQueue?: PreRunQueueState;
};

function getPreRunState(): PreRunQueueState {
  if (!globalForPreRun.__pxlJudgePreRunQueue) {
    globalForPreRun.__pxlJudgePreRunQueue = {
      active: false,
      pistonQueue: [],
      inFlightKeys: new Set(),
      activeDomjudgeWaiters: 0,
      cooldownUntilMs: createMemoryLru<number>(256),
      contestPreWarmLastMs: createMemoryLru<number>(64),
    };
  }
  return globalForPreRun.__pxlJudgePreRunQueue;
}

function setCooldown(state: PreRunQueueState, key: string, ttlMs: number): void {
  state.cooldownUntilMs.set(key, Date.now() + ttlMs);
}

function isCoolingDown(state: PreRunQueueState, key: string): boolean {
  const until = state.cooldownUntilMs.get(key);
  return until !== undefined && Date.now() < until;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForFinalDomjudgeJudgement(
  dj: DomjudgeClient,
  contestId: string,
  djContestId: string,
  submissionId: string,
  waitForDomjudge: boolean,
) {
  let latestRes = await getCachedDomjudgeSubmissionJudgementAndRuns(dj, contestId, djContestId, submissionId);
  if (!waitForDomjudge || isDomjudgeJudgementFinal(latestRes.latest)) {
    return latestRes;
  }
  for (const delayMs of DOMJUDGE_WAIT_DELAYS_MS) {
    await sleep(delayMs);
    latestRes = await getCachedDomjudgeSubmissionJudgementAndRuns(dj, contestId, djContestId, submissionId);
    if (isDomjudgeJudgementFinal(latestRes.latest)) {
      return latestRes;
    }
  }
  return latestRes;
}

function drainPistonPreRunQueue(): void {
  const state = getPreRunState();
  if (state.active) return;
  state.active = true;
  void (async () => {
    try {
      while (state.pistonQueue.length > 0) {
        const task = state.pistonQueue.shift()!;
        try {
          await task.run();
        } catch {
          // Pre-run is strictly best-effort; manual click in Judge Console remains authoritative.
        } finally {
          task.resolve();
        }
      }
    } finally {
      state.active = false;
      if (state.pistonQueue.length > 0) {
        drainPistonPreRunQueue();
      }
    }
  })();
}

function enqueuePistonTask(key: string, run: () => Promise<void>): Promise<void> {
  const state = getPreRunState();
  return new Promise<void>((resolve) => {
    if (state.pistonQueue.length >= MAX_PRE_RUN_QUEUE) {
      // Drop oldest queued Piston task so newest submissions get priority without unbounded growth.
      const dropped = state.pistonQueue.shift();
      if (dropped) {
        setCooldown(state, dropped.key, TRANSIENT_COOLDOWN_MS);
        dropped.resolve();
      }
    }
    state.pistonQueue.push({ key, run, resolve });
    drainPistonPreRunQueue();
  });
}

/**
 * Enqueue a best-effort background sandbox pre-run for a manual-review submission's first failing testcase.
 * DOMjudge waiting runs outside the concurrency-1 Piston queue so slow/AC submissions never block
 * already-judged submissions, and each caller's promise settles when *this* job completes.
 */
export async function scheduleJudgeSubmissionPreRun(params: {
  contestId: string;
  djContestId: string;
  submissionId: string;
  problemId: string;
  statementVersion: number;
  language?: Language | null;
  source?: string | null;
  waitForDomjudge?: boolean;
}): Promise<void> {
  const cleanSubId = params.submissionId.trim();
  if (!cleanSubId || !params.djContestId) return;

  const dj = getDomjudgeClient();
  if (!dj) return;

  const state = getPreRunState();
  const key = `${params.djContestId}:${params.contestId}:${cleanSubId}`;
  if (state.inFlightKeys.has(key) || isCoolingDown(state, key)) return;

  // Never compete with contestants' live IDE runs when Piston already has queued requests.
  if (getPistonConcurrencyGate().stats().queued >= 2) {
    setCooldown(state, key, TRANSIENT_COOLDOWN_MS);
    return;
  }

  if (params.waitForDomjudge && state.activeDomjudgeWaiters >= MAX_DOMJUDGE_WAITERS) {
    setCooldown(state, key, TRANSIENT_COOLDOWN_MS);
    return;
  }

  state.inFlightKeys.add(key);

  try {
    const countedWaiter = Boolean(params.waitForDomjudge);
    if (countedWaiter) state.activeDomjudgeWaiters++;
    let judgAndRuns;
    try {
      judgAndRuns = await waitForFinalDomjudgeJudgement(
        dj,
        params.contestId,
        params.djContestId,
        cleanSubId,
        countedWaiter,
      );
    } finally {
      if (countedWaiter) state.activeDomjudgeWaiters = Math.max(0, state.activeDomjudgeWaiters - 1);
    }

    if (!isDomjudgeJudgementFinal(judgAndRuns.latest)) {
      setCooldown(state, key, TRANSIENT_COOLDOWN_MS);
      return;
    }

    const verdict = judgAndRuns.latest?.judgement_type_id ?? null;
    if (!shouldPreRunVerdict(verdict)) {
      setCooldown(state, key, TERMINAL_COOLDOWN_MS);
      return;
    }

    const firstFailingOrdinal = pickFirstFailingOrdinal(judgAndRuns.runs, verdict, 1, { skipTle: true });
    if (firstFailingOrdinal == null) {
      setCooldown(state, key, TERMINAL_COOLDOWN_MS);
      return;
    }

    const cacheKey = buildJudgeSandboxCacheKey({
      djContestId: params.djContestId,
      contestId: params.contestId,
      submissionId: cleanSubId,
      problemId: params.problemId,
      statementVersion: params.statementVersion,
      ordinal: firstFailingOrdinal,
    });
    if (judgeSandboxRunCache.get(cacheKey)) {
      setCooldown(state, key, TERMINAL_COOLDOWN_MS);
      return;
    }

    // Re-check Piston load after waiting on DOMjudge.
    if (getPistonConcurrencyGate().stats().queued >= 2) {
      setCooldown(state, key, TRANSIENT_COOLDOWN_MS);
      return;
    }

    let language = params.language ?? null;
    let source = params.source ?? null;
    if (!language || !source) {
      const [rawFiles, subMeta] = await Promise.all([
        getCachedDomjudgeSubmissionSource(dj, params.contestId, params.djContestId, cleanSubId),
        language
          ? Promise.resolve(null)
          : getCachedDomjudgeSubmissionMeta(dj, params.contestId, params.djContestId, cleanSubId).catch(() => null),
      ]);
      if (!language) {
        language = mapDomjudgeLanguageToSandbox(subMeta?.language_id);
      }
      if (!source) {
        source = rawFiles[0]?.source ?? null;
      }
    }
    if (!language || !source) {
      setCooldown(state, key, TERMINAL_COOLDOWN_MS);
      return;
    }

    const resolvedLang = language;
    const resolvedSource = source;
    await enqueuePistonTask(key, async () => {
      if (judgeSandboxRunCache.get(cacheKey)) {
        setCooldown(state, key, TERMINAL_COOLDOWN_MS);
        return;
      }
      if (getPistonConcurrencyGate().stats().queued >= 2) {
        setCooldown(state, key, TRANSIENT_COOLDOWN_MS);
        return;
      }
      await runOrGetCachedJudgeTestcase({
        djContestId: params.djContestId,
        contestId: params.contestId,
        submissionId: cleanSubId,
        problemId: params.problemId,
        statementVersion: params.statementVersion,
        ordinal: firstFailingOrdinal,
        language: resolvedLang,
        source: resolvedSource,
      });
      setCooldown(state, key, TERMINAL_COOLDOWN_MS);
    });
  } catch {
    setCooldown(state, key, TRANSIENT_COOLDOWN_MS);
  } finally {
    state.inFlightKeys.delete(key);
  }
}

/**
 * Opportunistically warm up to 2 unreviewed failing `auto_manual` submissions from the live queue
 * (handles submissions that took longer than the submit-time wait window or survived a restart).
 */
export async function preWarmPendingManualSubmissions(params: {
  contestId: string;
  djContestId: string;
  submissions: ReadonlyArray<{
    id: string;
    problemId?: string | null;
    judgingMode: string;
    manualVerdict?: string | null;
    autoVerdict: string;
  }>;
}): Promise<void> {
  if (!params.djContestId || params.submissions.length === 0) return;

  const state = getPreRunState();
  const nowMs = Date.now();
  const lastPreWarm = state.contestPreWarmLastMs.get(params.contestId) ?? 0;
  if (nowMs - lastPreWarm < CONTEST_PREWARM_MIN_INTERVAL_MS) return;

  const candidates = params.submissions
    .filter((s) => {
      if (!s.problemId || s.judgingMode !== "auto_manual" || s.manualVerdict) return false;
      if (!shouldPreRunVerdict(s.autoVerdict)) return false;
      const key = `${params.djContestId}:${params.contestId}:${s.id.trim()}`;
      return !state.inFlightKeys.has(key) && !isCoolingDown(state, key);
    })
    .slice(0, 2);
  if (candidates.length === 0) return;

  state.contestPreWarmLastMs.set(params.contestId, nowMs);

  const problems = await getIcpcContestProblemsCached(params.contestId);
  const probById = new Map(problems.map((p) => [p.id, p]));

  const runs: Promise<void>[] = [];
  for (const sub of candidates) {
    const prob = sub.problemId ? probById.get(sub.problemId) : null;
    if (!prob) continue;
    runs.push(
      scheduleJudgeSubmissionPreRun({
        contestId: params.contestId,
        djContestId: params.djContestId,
        submissionId: sub.id,
        problemId: prob.id,
        statementVersion: prob.statementVersion,
        waitForDomjudge: false,
      }),
    );
  }
  await Promise.allSettled(runs);
}
