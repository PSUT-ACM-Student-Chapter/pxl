"use client";

import { LIMITS, type RunOutput, type RunResult, sameOutput } from "./ide";

// Runs Python 3 directly in the visitor's browser using Pyodide (CPython WASM)
// inside a dedicated same-origin Web Worker (/pyodide-worker.js).
// Using a same-origin worker ensures the Service Worker controls its CDN fetches
// and serves cached Pyodide WASM/stdlib assets when completely offline.
// Calling worker.terminate() enforces the 5 s time limit even on infinite loops.

const PYODIDE_WORKER_URL = "/pyodide-worker.js";
const PYODIDE_COLD_LOAD_MS = 25_000;

let worker: Worker | null = null;
let workerWarm = false;
let reqId = 0;
const activeWaiters = new Map<Worker, Set<() => void>>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(PYODIDE_WORKER_URL);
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

/**
 * Execute Python 3 in a browser Web Worker. Returns `null` if Pyodide cannot
 * be loaded (e.g. blocked CDN, or offline before first cache), so the caller
 * can fall back to the server runner or show an offline hint.
 */
export async function runPythonInBrowser(code: string, stdin: string, expected?: string): Promise<RunResult | null> {
  if (typeof Worker === "undefined") return null;
  const id = ++reqId;
  let w: Worker;
  try {
    w = getWorker();
  } catch {
    return null;
  }
  const timeoutMs = LIMITS.runSeconds * 1000;

  return new Promise<RunResult | null>((resolve) => {
    let settled = false;
    let execTimer: ReturnType<typeof setTimeout> | null = null;
    let initTimer: ReturnType<typeof setTimeout> | null = null;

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
      if (execTimer) clearTimeout(execTimer);
      if (initTimer) clearTimeout(initTimer);
      unregister();
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
    };

    const startExecTimer = () => {
      if (execTimer) clearTimeout(execTimer);
      execTimer = setTimeout(() => {
        finish({
          ok: true,
          compile: "",
          runs: [
            {
              stdout: "",
              stderr: "",
              exitCode: 124,
              ms: timeoutMs,
              verdict: "time-limit",
              truncated: false,
              expected,
            },
          ],
        });
        resetWorker(w);
      }, timeoutMs + 1500);
    };

    if (workerWarm) {
      startExecTimer();
    } else {
      initTimer = setTimeout(() => {
        finish(null);
        resetWorker(w);
      }, PYODIDE_COLD_LOAD_MS);
    }

    const onMessage = (e: MessageEvent) => {
      if (e.data?.id !== id || settled) return;
      if (e.data.type === "ready") {
        workerWarm = true;
        if (initTimer) {
          clearTimeout(initTimer);
          initTimer = null;
        }
        startExecTimer();
        return;
      }
      if (!e.data.ok) {
        finish(null);
        resetWorker(w);
        return;
      }
      workerWarm = true;
      const { exitCode, stdout, truncated, stderr, ms } = e.data as {
        exitCode: number;
        stdout: string;
        truncated: boolean;
        stderr: string;
        ms: number;
      };
      let verdict: RunOutput["verdict"] = exitCode !== 0 ? "runtime-error" : "ok";
      if (verdict === "ok" && expected !== undefined) verdict = sameOutput(stdout, expected) ? "accepted" : "wrong-answer";
      finish({
        ok: true,
        compile: "",
        runs: [{ stdout, stderr, exitCode, ms, verdict, truncated, expected }],
      });
    };

    const onError = () => {
      finish(null);
      resetWorker(w);
    };

    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    w.postMessage({ id, code, stdin, maxOut: LIMITS.outputChars });
  });
}
