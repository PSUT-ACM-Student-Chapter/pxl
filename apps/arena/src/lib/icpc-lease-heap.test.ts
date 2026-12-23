import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LeaseExpirationMinHeap } from "./icpc-lease-heap";

describe("LeaseExpirationMinHeap", () => {
  it("tracks renewals, early completion removals, and exact-millisecond zombie expirations", () => {
    const heap = new LeaseExpirationMinHeap<{ epoch: number }>();

    assert.equal(heap.upsert("job-b", 2000, { epoch: 1 }), true);
    assert.equal(heap.upsert("job-a", 1500, { epoch: 1 }), true); // new root
    assert.equal(heap.upsert("job-c", 3000, { epoch: 1 }), false); // root unchanged
    assert.equal(heap.peek()?.jobId, "job-a");
    assert.equal(heap.size, 3);

    // Renew job-a past job-b -> job-b becomes earliest!
    assert.equal(heap.upsert("job-a", 4500, { epoch: 1 }), true);
    assert.equal(heap.peek()?.jobId, "job-b");
    assert.equal(heap.size, 3); // updated in place, no duplicate

    // Complete job-b early -> job-c becomes earliest!
    assert.equal(heap.remove("job-b"), true);
    assert.equal(heap.remove("job-b"), false);
    assert.equal(heap.peek()?.jobId, "job-c");

    // Nothing expired at 2999ms
    assert.deepEqual(heap.popExpired(2999), []);

    // Exact millisecond 3000ms pops job-c only
    const exp1 = heap.popExpired(3000);
    assert.deepEqual(
      exp1.map((e) => e.jobId),
      ["job-c"],
    );
    assert.equal(heap.size, 1);
    assert.equal(heap.peek()?.jobId, "job-a");

    // 5000ms pops remaining zombie job-a
    const exp2 = heap.popExpired(5000);
    assert.deepEqual(
      exp2.map((e) => e.jobId),
      ["job-a"],
    );
    assert.equal(heap.size, 0);
  });

  it("maintains strict min-heap invariant across 500 randomized upserts & removals", () => {
    const heap = new LeaseExpirationMinHeap<number>();
    const truth = new Map<string, number>();

    let seed = 0x12345678;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };

    for (let step = 0; step < 500; step++) {
      const id = `job-${rand() % 60}`;
      const op = rand() % 10;
      if (op < 7) {
        const dl = 1000 + (rand() % 10_000);
        heap.upsert(id, dl, step);
        truth.set(id, dl);
      } else {
        heap.remove(id);
        truth.delete(id);
      }

      assert.equal(heap.size, truth.size);
      if (truth.size > 0) {
        let minDl = Infinity;
        for (const v of truth.values()) if (v < minDl) minDl = v;
        assert.equal(heap.peek()?.deadlineMs, minDl);
      }
    }

    // Drain everything in non-decreasing deadline order
    const drained = heap.popExpired(Number.MAX_SAFE_INTEGER, 1000);
    assert.equal(drained.length, truth.size);
    for (let i = 1; i < drained.length; i++) {
      assert.ok(drained[i]!.deadlineMs >= drained[i - 1]!.deadlineMs);
    }
  });
});
