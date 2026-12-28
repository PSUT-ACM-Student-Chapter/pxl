import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runPythonInBrowser } from "./pyodide-runner";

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

describe("pyodide-runner worker lifecycle", () => {
  it("resolves to time-limit (not null) when execution exceeds timeout after ready", async (t) => {
    MockWorker.instances = [];
    const origWorker = globalThis.Worker;
    globalThis.Worker = MockWorker as unknown as typeof Worker;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const promise = runPythonInBrowser("while True: pass", "", "42");
      const w = MockWorker.instances.at(-1);
      assert.ok(w);
      const req = w.posted[0] as { id: number };
      w.emit("message", { data: { id: req.id, type: "ready" } });

      // Advance past LIMITS.runSeconds * 1000 + 1500ms
      t.mock.timers.tick(7_000);
      const res = await promise;
      assert.ok(res && res.ok);
      assert.equal(res.runs.length, 1);
      assert.equal(res.runs[0].verdict, "time-limit");
      assert.equal(res.runs[0].exitCode, 124);
      assert.equal(res.runs[0].expected, "42");
      assert.equal(w.terminated, true);
    } finally {
      t.mock.timers.reset();
      globalThis.Worker = origWorker;
    }
  });
});
