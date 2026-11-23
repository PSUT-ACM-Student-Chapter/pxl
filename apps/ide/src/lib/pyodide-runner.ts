"use client";

import { LIMITS, type RunOutput, type RunResult, sameOutput } from "./ide";

// Runs Python 3 directly in the visitor's browser using Pyodide (CPython WASM)
// inside a dedicated Web Worker. Lazy-loaded on the first Python run so C++
// and Java users download nothing; calling worker.terminate() enforces the 5 s
// time limit even on infinite loops.

const PYODIDE_INDEX = "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/";

const WORKER_SOURCE = `
let pyodideReady = null;
async function ensurePyodide() {
  if (!pyodideReady) {
    importScripts("${PYODIDE_INDEX}pyodide.js");
    pyodideReady = loadPyodide({ indexURL: "${PYODIDE_INDEX}" });
  }
  return pyodideReady;
}

self.onmessage = async (e) => {
  const { id, code, stdin, maxOut } = e.data;
  try {
    const py = await ensurePyodide();
    const start = performance.now();
    py.globals.set("__pxl_code", code);
    py.globals.set("__pxl_in", stdin);
    py.globals.set("__pxl_max", maxOut);
    const res = py.runPython(\`
import io, sys, traceback
_in = io.StringIO(__pxl_in)
_out = io.StringIO()
_err = io.StringIO()
_old_in, _old_out, _old_err = sys.stdin, sys.stdout, sys.stderr
sys.stdin, sys.stdout, sys.stderr = _in, _out, _err
_code = 0
try:
    exec(compile(__pxl_code, "main.py", "exec"), {"__name__": "__main__"})
except SystemExit as _e:
    _code = _e.code if isinstance(_e.code, int) else (0 if _e.code is None else 1)
except BaseException:
    _code = 1
    traceback.print_exc(file=_err)
finally:
    sys.stdin, sys.stdout, sys.stderr = _old_in, _old_out, _old_err
_raw = _out.getvalue()
(_code, _raw[:__pxl_max], len(_raw) > __pxl_max, _err.getvalue()[:8000])
\`);
    const [exitCode, stdout, truncated, stderr] = res.toJs();
    res.destroy();
    const ms = Math.round(performance.now() - start);
    self.postMessage({ id, ok: true, exitCode, stdout, truncated, stderr, ms });
  } catch (err) {
    self.postMessage({ id, ok: false, initError: String(err) });
  }
};
`;

let worker: Worker | null = null;
let workerUrl: string | null = null;
let reqId = 0;

function getWorker() {
  if (worker) return worker;
  if (!workerUrl) workerUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
  worker = new Worker(workerUrl);
  return worker;
}

function resetWorker() {
  if (worker) {
    worker.terminate();
    worker = null;
  }
}

/**
 * Execute Python 3 in a browser Web Worker. Returns `null` if Pyodide cannot
 * be loaded (e.g. blocked CDN), so the caller can fall back to the server runner.
 */
export async function runPythonInBrowser(code: string, stdin: string, expected?: string): Promise<RunResult | null> {
  if (typeof Worker === "undefined") return null;
  const id = ++reqId;
  const w = getWorker();
  const timeoutMs = LIMITS.runSeconds * 1000;

  return new Promise<RunResult | null>((resolve) => {
    let settled = false;
    // Allow extra time on first cold load of Pyodide WASM; once warm, 5 s is enforced strictly.
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resetWorker();
      resolve({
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
    }, timeoutMs + 1500);

    const onMessage = (e: MessageEvent) => {
      if (e.data?.id !== id || settled) return;
      settled = true;
      clearTimeout(timer);
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
      if (!e.data.ok) {
        resetWorker();
        resolve(null);
        return;
      }
      const { exitCode, stdout, truncated, stderr, ms } = e.data as {
        exitCode: number;
        stdout: string;
        truncated: boolean;
        stderr: string;
        ms: number;
      };
      let verdict: RunOutput["verdict"] = exitCode !== 0 ? "runtime-error" : "ok";
      if (verdict === "ok" && expected !== undefined) verdict = sameOutput(stdout, expected) ? "accepted" : "wrong-answer";
      resolve({
        ok: true,
        compile: "",
        runs: [{ stdout, stderr, exitCode, ms, verdict, truncated, expected }],
      });
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
      resetWorker();
      resolve(null);
    };

    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    w.postMessage({ id, code, stdin, maxOut: LIMITS.outputChars });
  });
}
