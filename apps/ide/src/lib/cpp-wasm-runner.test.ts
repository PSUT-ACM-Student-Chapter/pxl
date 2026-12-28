import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCppWasmRunResult,
  buildPartialTimeoutResult,
  readPreferLocalCpp,
  runCppInBrowser,
  warmOfflineCppCompiler,
  writePreferLocalCpp,
} from "./cpp-wasm-runner";

type Listener = (ev: unknown) => void;

class MockWorker {
  static instances: MockWorker[] = [];
  private listeners = new Map<string, Set<Listener>>();
  posted: unknown[] = [];
  terminated = false;

  constructor(public readonly url: string) {
    MockWorker.instances.push(this);
  }

  addEventListener(type: string, fn: Listener) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
  }

  postMessage(msg: unknown) {
    this.posted.push(msg);
  }

  terminate() {
    this.terminated = true;
  }

  emit(type: string, ev: unknown) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      fn(ev);
    }
  }
}

describe("cpp-wasm-runner", () => {
  it("maps compile errors to a compile-error RunResult", () => {
    const res = buildCppWasmRunResult({
      ok: true,
      compileError: true,
      compile: "main.cpp:3:5: error: expected ';' after expression",
    });
    assert.ok(res && res.ok);
    assert.equal(res.compile, "main.cpp:3:5: error: expected ';' after expression");
    assert.equal(res.runs.length, 1);
    assert.equal(res.runs[0].verdict, "compile-error");
  });

  it("maps accepted, wrong-answer, and runtime-error runs accurately", () => {
    const res = buildCppWasmRunResult({
      ok: true,
      compileError: false,
      runs: [
        { stdout: "1 2 3\n", stderr: "", exitCode: 0, ms: 6, truncated: false, expected: "1 2 3" },
        { stdout: "1 2 4\n", stderr: "", exitCode: 0, ms: 5, truncated: false, expected: "1 2 3" },
        { stdout: "", stderr: "abort", exitCode: 134, ms: 2, truncated: false, expected: "ok" },
      ],
    });
    assert.ok(res && res.ok);
    assert.equal(res.compile, "");
    assert.deepEqual(
      res.runs.map((r) => r.verdict),
      ["accepted", "wrong-answer", "runtime-error"],
    );
  });

  it("preserves prior passing test cases when a later test case hits time-limit", () => {
    const res = buildPartialTimeoutResult(
      [{ stdout: "42\n", stderr: "", exitCode: 0, ms: 9, truncated: false, expected: "42" }],
      [
        { input: "1", expected: "42" },
        { input: "2", expected: "99" },
        { input: "3", expected: "100" },
      ],
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.runs.length, 3);
    assert.equal(res.runs[0].verdict, "accepted");
    assert.equal(res.runs[0].stdout, "42\n");
    assert.equal(res.runs[1].verdict, "time-limit");
    assert.equal(res.runs[1].exitCode, 124);
    assert.equal(res.runs[1].expected, "99");
    assert.equal(res.runs[2].verdict, "time-limit");
    assert.equal(res.runs[2].expected, "100");
  });

  it("returns null on worker init failure so callers can surface fallback/offline hint", () => {
    assert.equal(buildCppWasmRunResult({ ok: false, initError: "offline" }), null);
  });

  it("round-trips prefer-local-cpp preference in storage", () => {
    const map = new Map<string, string>();
    const store = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
    assert.equal(readPreferLocalCpp(store), false);
    writePreferLocalCpp(true, store);
    assert.equal(readPreferLocalCpp(store), true);
    writePreferLocalCpp(false, store);
    assert.equal(readPreferLocalCpp(store), false);
  });

  it("preserves compile timeout, per-test TLE, and warm worker error messages", async (t) => {
    MockWorker.instances = [];
    const origWorker = globalThis.Worker;
    globalThis.Worker = MockWorker as unknown as typeof Worker;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      // 1. warmOfflineCppCompiler error preserves specific error message (not "interrupted")
      const warmPromise = warmOfflineCppCompiler();
      const w1 = MockWorker.instances.at(-1);
      assert.ok(w1);
      const warmReq = w1.posted[0] as { id: number };
      w1.emit("message", { data: { id: warmReq.id, type: "warmed", ok: false, error: "CDN offline" } });
      const warmRes = await warmPromise;
      assert.equal(warmRes.ok, false);
      assert.equal(warmRes.error, "CDN offline");
      assert.equal(w1.terminated, true);

      // 2. Compile timeout resolves to compile-error RunResult (not null)
      const compilePromise = runCppInBrowser("int main(){}", [{ input: "" }]);
      const w2 = MockWorker.instances.at(-1);
      assert.ok(w2);
      const compileReq = w2.posted[0] as { id: number };
      w2.emit("message", { data: { id: compileReq.id, type: "ready" } });
      t.mock.timers.tick(26_000);
      const compileRes = await compilePromise;
      assert.ok(compileRes && compileRes.ok);
      assert.equal(compileRes.runs[0].verdict, "compile-error");
      assert.match(compileRes.compile, /timed out/i);
      assert.equal(w2.terminated, true);

      // 3. Per-test TLE preserves test #1 accepted and marks test #2 time-limit (not null)
      const tlePromise = runCppInBrowser("int main(){}", [
        { input: "1", expected: "10" },
        { input: "2", expected: "20" },
      ]);
      const w3 = MockWorker.instances.at(-1);
      assert.ok(w3);
      const tleReq = w3.posted[0] as { id: number };
      w3.emit("message", { data: { id: tleReq.id, type: "ready" } });
      w3.emit("message", { data: { id: tleReq.id, type: "compiled" } });
      w3.emit("message", {
        data: {
          id: tleReq.id,
          type: "test-result",
          run: { stdout: "10\n", stderr: "", exitCode: 0, ms: 4, truncated: false, expected: "10" },
        },
      });
      t.mock.timers.tick(7_000);
      const tleRes = await tlePromise;
      assert.ok(tleRes && tleRes.ok);
      assert.deepEqual(
        tleRes.runs.map((r) => r.verdict),
        ["accepted", "time-limit"],
      );
      assert.equal(w3.terminated, true);
    } finally {
      t.mock.timers.reset();
      globalThis.Worker = origWorker;
    }
  });
});
