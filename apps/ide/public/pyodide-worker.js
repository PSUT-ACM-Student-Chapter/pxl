/* global importScripts, loadPyodide */
// Same-origin Web Worker for in-browser Python 3 execution (Pyodide WASM).
// Hosted at /pyodide-worker.js so the PXL IDE Service Worker controls its
// fetches to jsDelivr and serves cached Pyodide files when completely offline.

const PYODIDE_INDEX = "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/";

let pyodideReady = null;

async function ensurePyodide() {
  if (!pyodideReady) {
    try {
      importScripts(`${PYODIDE_INDEX}pyodide.js`);
      pyodideReady = loadPyodide({ indexURL: PYODIDE_INDEX });
      await pyodideReady;
    } catch (err) {
      pyodideReady = null;
      throw err;
    }
  }
  return pyodideReady;
}

self.onmessage = async (e) => {
  const { id, code, stdin, maxOut } = e.data;
  try {
    const py = await ensurePyodide();
    self.postMessage({ id, type: "ready" });
    const start = performance.now();
    py.globals.set("__pxl_code", code);
    py.globals.set("__pxl_in", stdin);
    py.globals.set("__pxl_max", maxOut);
    const res = py.runPython(`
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
`);
    const [exitCode, stdout, truncated, stderr] = res.toJs();
    res.destroy();
    const ms = Math.round(performance.now() - start);
    self.postMessage({ id, type: "result", ok: true, exitCode, stdout, truncated, stderr, ms });
  } catch (err) {
    self.postMessage({ id, type: "result", ok: false, initError: String(err) });
  }
};
