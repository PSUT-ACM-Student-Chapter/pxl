import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AsyncSemaphore, BoundedQueryCache, claimRefreshCooldown, runWithConcurrencyLimit } from "./query-cache";

describe("BoundedQueryCache", () => {
  it("serves cached entries within TTL and recomputes after expiry", async () => {
    let now = 1_000;
    let calls = 0;
    const cache = new BoundedQueryCache({ maxEntries: 10, defaultTtlMs: 5_000 });

    const first = await cache.getOrCompute("k1", async () => ++calls, { nowMs: () => now });
    assert.equal(first.value, 1);
    assert.equal(first.cached, false);

    now += 2_000;
    const second = await cache.getOrCompute("k1", async () => ++calls, { nowMs: () => now });
    assert.equal(second.value, 1);
    assert.equal(second.cached, true);
    assert.equal(calls, 1);

    now += 4_000; // past 5_000ms TTL
    const third = await cache.getOrCompute("k1", async () => ++calls, { nowMs: () => now });
    assert.equal(third.value, 2);
    assert.equal(third.cached, false);
    assert.equal(calls, 2);
  });

  it("evicts least-recently-used entries when maxEntries is exceeded", async () => {
    const now = 1_000;
    const cache = new BoundedQueryCache({ maxEntries: 2, defaultTtlMs: 60_000 });

    await cache.getOrCompute("a", async () => "A", { nowMs: () => now });
    await cache.getOrCompute("b", async () => "B", { nowMs: () => now });
    // Touch "a" so "b" becomes LRU.
    await cache.getOrCompute("a", async () => "A2", { nowMs: () => now });
    // Insert "c" -> should evict "b".
    await cache.getOrCompute("c", async () => "C", { nowMs: () => now });

    let bCalls = 0;
    const b = await cache.getOrCompute("b", async () => `B-${++bCalls}`, { nowMs: () => now });
    assert.equal(b.cached, false);
    assert.equal(bCalls, 1);
    assert.equal(cache.stats().entries, 2);
  });

  it("deduplicates concurrent in-flight computations and skips caching rejected/non-cacheable values", async () => {
    let calls = 0;
    const cache = new BoundedQueryCache({ maxEntries: 10, defaultTtlMs: 60_000 });

    const [r1, r2] = await Promise.all([
      cache.getOrCompute("same", async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 15));
        return { ok: true, n: calls };
      }),
      cache.getOrCompute("same", async () => {
        calls++;
        return { ok: true, n: 99 };
      }),
    ]);

    assert.equal(calls, 1);
    assert.equal(r1.value.n, 1);
    assert.equal(r2.value.n, 1);
    assert.equal(r2.cached, true);

    // Non-cacheable error result is never cached
    let errCalls = 0;
    const e1 = await cache.getOrCompute(
      "err-key",
      async () => ({ ok: false, n: ++errCalls }),
      { shouldCache: (v) => v.ok },
    );
    const e2 = await cache.getOrCompute(
      "err-key",
      async () => ({ ok: false, n: ++errCalls }),
      { shouldCache: (v) => v.ok },
    );
    assert.equal(e1.value.n, 1);
    assert.equal(e2.value.n, 2);
    assert.equal(e2.cached, false);
  });

  it("supports bypassCache to force fresh computation and update the cache", async () => {
    let calls = 0;
    const cache = new BoundedQueryCache({ maxEntries: 10, defaultTtlMs: 60_000 });
    await cache.getOrCompute("x", async () => ++calls);
    const refreshed = await cache.getOrCompute("x", async () => ++calls, { bypassCache: true });
    assert.equal(refreshed.value, 2);
    assert.equal(refreshed.cached, false);
    const after = await cache.getOrCompute("x", async () => ++calls);
    assert.equal(after.value, 2);
    assert.equal(after.cached, true);
  });
});

describe("runWithConcurrencyLimit", () => {
  it("caps parallel executions to the specified concurrency limit while preserving order", async () => {
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 8 }, (_, idx) => async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return idx * 10;
    });

    const results = await runWithConcurrencyLimit(tasks, 3);
    assert.deepEqual(results, [0, 10, 20, 30, 40, 50, 60, 70]);
    assert.ok(peak <= 3, `Expected peak concurrency <= 3, got ${peak}`);
  });
});

describe("AsyncSemaphore & claimRefreshCooldown", () => {
  it("never exceeds maxConcurrent even when queued waiters hand off under bursts", async () => {
    const sem = new AsyncSemaphore(2);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        sem.run(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, (i % 3) * 5 + 5));
          active--;
          return i;
        }),
      ),
    );
    assert.equal(active, 0);
    assert.ok(peak <= 2, `Expected peak <= 2, got ${peak}`);
  });

  it("enforces per-key cooldown windows for forced refreshes", () => {
    const key = `test-cooldown-${Date.now()}`;
    const first = claimRefreshCooldown(key, 5_000);
    assert.equal(first.allowed, true);
    const second = claimRefreshCooldown(key, 5_000);
    assert.equal(second.allowed, false);
    if (!second.allowed) {
      assert.ok(second.retryAfterSec >= 1);
    }
  });
});
