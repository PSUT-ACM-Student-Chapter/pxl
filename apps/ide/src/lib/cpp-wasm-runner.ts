"use client";

import { LIMITS, type RunOutput, type RunResult, sameOutput } from "./ide";

// In-browser C++20 compiler & runner via Clang 22 WebAssembly (/clang-worker.js).
// Lazy-loaded on demand (when offline, when Arena + fallback runners are unreachable,
// when the user clicks "Cache offline C++", or when "Run C++ in browser" is enabled).
// Assets (~28 MB) are cached in CacheStorage (`pxl-ide-clang-v1`) and the precompiled
// `<bits/stdc++.h>` header (`bits_stdc.pch`) is cached in IndexedDB for ~4x faster compiles.

export const CLANG_WORKER_URL = "/clang-worker.js";
export const CLANG_CACHE_NAME = "pxl-ide-clang-v1";
export const CLANG_PKG_BASE = "https://cdn.jsdelivr.net/npm/@live-codes/clang-wasm@0.3.0/";
export const PREFER_LOCAL_CPP_KEY = "pxl-ide:prefer-local-cpp";

const REQUIRED_CLANG_CACHE_PATHS = [
  `${CLANG_PKG_BASE}dist/clang-wasm-toolchain.global.js`,
  `${CLANG_PKG_BASE}assets/bin/clang.wasm.gz`,
  `${CLANG_PKG_BASE}assets/bin/lld.wasm.gz`,
  `${CLANG_PKG_BASE}assets/bin/sysroot.tar.gz`,
];

const COLD_INIT_ONLINE_MS = 90_000;
const COLD_INIT_OFFLINE_MS = 15_000;
const COMPILE_TIMEOUT_MS = 25_000;

export type CppWarmProgress = {
  stage: "downloading" | "pch" | "ready";
  fraction: number;
};

export type CppWorkerRawRun = {
  stdout: string;
  stderr: string;
  exitCode: number;
  ms: number;
  truncated: boolean;
  expected?: string;
};

export type CppWorkerResultPayload = {
  ok: boolean;
  compileError?: boolean;
  compile?: string;
  compileMs?: number;
  runs?: CppWorkerRawRun[];
  initError?: string;
};

type WarmResult = { ok: boolean; hasPch?: boolean; error?: string };

let worker: Worker | null = null;
let workerWarm = false;
let reqId = 0;
let activeWarmPromise: Promise<WarmResult> | null = null;
const activeWaiters = new Map<Worker, Set<() => void>>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(CLANG_WORKER_URL);
  activeWaiters.set(worker, new Set());
  return worker;
}

function registerWaiter(w: Worker, onAbort: () => void): () => void {
  let set = activeWaiters.get(w);
  if (!set) {
    set = new Set();
    activeWaiters.set(w, set);
  }
  set.add(onAbort);
  return () => {
    set?.delete(onAbort);
  };
}

/** Terminate `target` if it is still the active worker and cleanly abort all waiters attached to it. */
function resetWorker(target: Worker) {
  if (worker === target) {
    worker = null;
    workerWarm = false;
  }
  const waiters = activeWaiters.get(target);
  activeWaiters.delete(target);
  try {
    target.terminate();
  } catch {
    // ignore
  }
  if (waiters) {
    for (const abort of waiters) abort();
  }
}

export function readPreferLocalCpp(storage?: Pick<Storage, "getItem"> | null): boolean {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    return store?.getItem(PREFER_LOCAL_CPP_KEY) === "1";
  } catch {
    return false;
  }
}

export function writePreferLocalCpp(
  enabled: boolean,
  storage?: Pick<Storage, "setItem" | "removeItem"> | null,
): void {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    if (!store) return;
    if (enabled) store.setItem(PREFER_LOCAL_CPP_KEY, "1");
    else store.removeItem(PREFER_LOCAL_CPP_KEY);
  } catch {
    // ignore storage errors
  }
}

/** Check whether the core Clang 22 WASM toolchain files are already present in CacheStorage. */
export async function isOfflineCppCached(): Promise<boolean> {
  if (workerWarm) return true;
  if (typeof caches === "undefined") return false;
  try {
    const cache = await caches.open(CLANG_CACHE_NAME);
    const hits = await Promise.all(REQUIRED_CLANG_CACHE_PATHS.map((url) => cache.match(new Request(url))));
    return hits.every(Boolean);
  } catch {
    return false;
  }
}

function mapRawRunToOutput(r: CppWorkerRawRun): RunOutput & { expected?: string } {
  let verdict: RunOutput["verdict"] = r.exitCode !== 0 ? "runtime-error" : "ok";
  if (verdict === "ok" && r.expected !== undefined) {
    verdict = sameOutput(r.stdout, r.expected) ? "accepted" : "wrong-answer";
  }
  return {
    stdout: r.stdout,
    stderr: r.stderr,
    exitCode: r.exitCode,
    ms: r.ms,
    verdict,
    truncated: r.truncated,
    ...(r.expected !== undefined ? { expected: r.expected } : {}),
  };
}

/** Convert raw worker compile/run output into the IDE's standard `RunResult` shape. */
export function buildCppWasmRunResult(payload: CppWorkerResultPayload): RunResult | null {
  if (!payload.ok) return null;
  if (payload.compileError) {
    const compile = (payload.compile || "Compilation failed.").slice(0, 12_000);
    return {
      ok: true,
      compile,
      runs: [
        {
          stdout: "",
          stderr: "",
          exitCode: 1,
          ms: 0,
          verdict: "compile-error",
          truncated: false,
        },
      ],
    };
  }

  const rawRuns = Array.isArray(payload.runs) ? payload.runs : [];
  return { ok: true, compile: "", runs: rawRuns.map(mapRawRunToOutput) };
}

/** Build a partial `RunResult` when test case #k hits the per-test time limit, preserving earlier completed runs. */
export function buildPartialTimeoutResult(
  completedRuns: ReadonlyArray<CppWorkerRawRun>,
  allInputs: ReadonlyArray<{ input: string; expected?: string }>,
): RunResult {
  const runs: (RunOutput & { expected?: string })[] = completedRuns.map(mapRawRunToOutput);
  for (let i = completedRuns.length; i < allInputs.length; i++) {
    const tc = allInputs[i];
    runs.push({
      stdout: "",
      stderr: "",
      exitCode: 124,
      ms: LIMITS.runSeconds * 1000,
      verdict: "time-limit",
      truncated: false,
      ...(tc.expected !== undefined ? { expected: tc.expected } : {}),
    });
  }
  return { ok: true, compile: "", runs };
}

/** Pre-download & cache Clang 22 WASM + precompiled `<bits/stdc++.h>` PCH for instant offline C++. */
export async function warmOfflineCppCompiler(
  onProgress?: (p: CppWarmProgress) => void,
): Promise<WarmResult> {
  if (typeof Worker === "undefined") {
    return { ok: false, error: "Web Workers are not supported in this browser." };
  }
  if (activeWarmPromise) return activeWarmPromise;

  const id = ++reqId;
  let w: Worker;
  try {
    w = getWorker();
  } catch (err) {
    return { ok: false, error: String(err) };
  }

  activeWarmPromise = new Promise<WarmResult>((resolve) => {
    let settled = false;
    const finish = (res: WarmResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: "Timed out while downloading offline C++ compiler." });
      resetWorker(w);
    }, COLD_INIT_ONLINE_MS);

    const unregister = registerWaiter(w, () => {
      finish({ ok: false, error: "Offline C++ setup was interrupted." });
    });

    const cleanup = () => {
      clearTimeout(timer);
      unregister();
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
    };

    const onMessage = (e: MessageEvent) => {
      if (settled) return;
      if (e.data?.type === "progress") {
        onProgress?.({ stage: e.data.stage, fraction: e.data.fraction });
        return;
      }
      if (e.data?.id !== id || e.data.type !== "warmed") return;
      if (e.data.ok) {
        workerWarm = true;
        finish({ ok: true, hasPch: Boolean(e.data.hasPch) });
      } else {
        finish({ ok: false, error: String(e.data.error || "Failed to cache offline C++ compiler.") });
        resetWorker(w);
      }
    };

    const onError = () => {
      finish({ ok: false, error: "Offline C++ worker failed to start." });
      resetWorker(w);
    };

    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    w.postMessage({ id, action: "warm" });
  }).finally(() => {
    activeWarmPromise = null;
  });

  return activeWarmPromise;
}

/**
 * Compile and run C++20 directly in a browser Web Worker using Clang 22 WASM.
 * Compiles once and executes every test case in `inputs` with a per-test 5 s time limit.
 * Returns `null` if the toolchain cannot be loaded (e.g. offline before first cache).
 */
export async function runCppInBrowser(
  code: string,
  inputs: ReadonlyArray<{ input: string; expected?: string }>,
  opts?: { onProgress?: (p: CppWarmProgress) => void },
): Promise<RunResult | null> {
  if (typeof Worker === "undefined") return null;
  const boundedInputs = (inputs.length > 0 ? inputs : [{ input: "" }]).slice(0, LIMITS.tests);
  const id = ++reqId;
  let w: Worker;
  try {
    w = getWorker();
  } catch {
    return null;
  }

  const perTestTimeoutMs = LIMITS.runSeconds * 1000 + 1500;
  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;

  return new Promise<RunResult | null>((resolve) => {
    let settled = false;
    let initTimer: ReturnType<typeof setTimeout> | null = null;
    let compileTimer: ReturnType<typeof setTimeout> | null = null;
    let execTimer: ReturnType<typeof setTimeout> | null = null;
    const completedRuns: CppWorkerRawRun[] = [];

    const finish = (res: RunResult | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    const unregister = registerWaiter(w, () => {
      finish(null);
    });

    const cleanup = () => {
      if (initTimer) clearTimeout(initTimer);
      if (compileTimer) clearTimeout(compileTimer);
      if (execTimer) clearTimeout(execTimer);
      unregister();
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
    };

    const startCompileTimer = () => {
      if (compileTimer) clearTimeout(compileTimer);
      compileTimer = setTimeout(() => {
        finish({
          ok: true,
          compile: "Compilation timed out in the browser.",
          runs: [
            {
              stdout: "",
              stderr: "",
              exitCode: 1,
              ms: 0,
              verdict: "compile-error",
              truncated: false,
            },
          ],
        });
        resetWorker(w);
      }, COMPILE_TIMEOUT_MS);
    };

    const resetPerTestExecTimer = () => {
      if (compileTimer) {
        clearTimeout(compileTimer);
        compileTimer = null;
      }
      if (execTimer) clearTimeout(execTimer);
      execTimer = setTimeout(() => {
        finish(buildPartialTimeoutResult(completedRuns, boundedInputs));
        resetWorker(w);
      }, perTestTimeoutMs);
    };

    if (workerWarm) {
      startCompileTimer();
    } else {
      initTimer = setTimeout(() => {
        finish(null);
        resetWorker(w);
      }, isOffline ? COLD_INIT_OFFLINE_MS : COLD_INIT_ONLINE_MS);
    }

    const onMessage = (e: MessageEvent) => {
      if (settled) return;
      if (e.data?.type === "progress") {
        opts?.onProgress?.({ stage: e.data.stage, fraction: e.data.fraction });
        return;
      }
      if (e.data?.id !== id) return;
      if (e.data.type === "ready") {
        workerWarm = true;
        if (initTimer) {
          clearTimeout(initTimer);
          initTimer = null;
        }
        startCompileTimer();
        return;
      }
      if (e.data.type === "compiled") {
        resetPerTestExecTimer();
        return;
      }
      if (e.data.type === "test-result" && e.data.run) {
        completedRuns.push(e.data.run as CppWorkerRawRun);
        if (completedRuns.length < boundedInputs.length) {
          resetPerTestExecTimer();
        }
        return;
      }
      if (e.data.type !== "result") return;
      if (!e.data.ok) {
        finish(null);
        resetWorker(w);
        return;
      }
      workerWarm = true;
      finish(buildCppWasmRunResult(e.data as CppWorkerResultPayload));
    };

    const onError = () => {
      finish(null);
      resetWorker(w);
    };

    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    w.postMessage({
      id,
      action: "run",
      code,
      inputs: boundedInputs,
      maxOut: LIMITS.outputChars,
    });
  });
}
