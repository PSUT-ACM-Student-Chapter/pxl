import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PistonConcurrencyGate, RunnerQueueError } from "./ide-runner-queue";

describe("PistonConcurrencyGate", () => {
  it("caps concurrent executions and drains queued callers in FIFO order", async () => {
    const gate = new PistonConcurrencyGate({ maxConcurrency: 2, maxQueue: 10, queueTimeoutMs: 5_000 });
    let active = 0;
    let peak = 0;
    const order: number[] = [];

    const jobs = [1, 2, 3, 4, 5].map((id) =>
      gate.run(async () => {
        active++;
        peak = Math.max(peak, active);
        order.push(id);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        return id * 10;
      }),
    );

    const results = await Promise.all(jobs);
    assert.deepEqual(results, [10, 20, 30, 40, 50]);
    assert.equal(peak, 2);
    assert.deepEqual(order, [1, 2, 3, 4, 5]);
    assert.equal(gate.stats().active, 0);
    assert.equal(gate.stats().queued, 0);
  });

  it("fails fast with QUEUE_FULL when queued waiters exceed maxQueue", async () => {
    const gate = new PistonConcurrencyGate({ maxConcurrency: 1, maxQueue: 1, queueTimeoutMs: 5_000 });
    let releaseFirst!: () => void;
    const first = gate.run(() => new Promise<string>((r) => { releaseFirst = () => r("first"); }));
    const second = gate.run(async () => "second");

    await assert.rejects(
      () => gate.run(async () => "third"),
      (err: unknown) => err instanceof RunnerQueueError && err.code === "QUEUE_FULL",
    );

    releaseFirst();
    assert.equal(await first, "first");
    assert.equal(await second, "second");
    assert.equal(gate.stats().active, 0);
  });

  it("rejects queued waiter with QUEUE_TIMEOUT and still releases active slot cleanly", async () => {
    const gate = new PistonConcurrencyGate({ maxConcurrency: 1, maxQueue: 5, queueTimeoutMs: 500 });
    let releaseFirst!: () => void;
    const first = gate.run(() => new Promise<string>((r) => { releaseFirst = () => r("first"); }));

    await assert.rejects(
      () => gate.run(async () => "timed-out"),
      (err: unknown) => err instanceof RunnerQueueError && err.code === "QUEUE_TIMEOUT",
    );

    releaseFirst();
    assert.equal(await first, "first");
    assert.equal(await gate.run(async () => "recovered"), "recovered");
    assert.equal(gate.stats().active, 0);
    assert.equal(gate.stats().queued, 0);
  });

  it("releases slots even when the wrapped function throws", async () => {
    const gate = new PistonConcurrencyGate({ maxConcurrency: 1, maxQueue: 5, queueTimeoutMs: 5_000 });
    await assert.rejects(() =>
      gate.run(async () => {
        throw new Error("boom");
      }),
    );
    assert.equal(gate.stats().active, 0);
    assert.equal(await gate.run(async () => "ok"), "ok");
  });
});
