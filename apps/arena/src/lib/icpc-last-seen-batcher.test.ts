import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IcpcLastSeenBatcher, type LastSeenBatchEntry } from "./icpc-last-seen-batcher";

const TEAM_A = "00000000-0000-4000-8000-000000000001";
const TEAM_B = "00000000-0000-4000-8000-000000000002";
const TEAM_C = "00000000-0000-4000-8000-000000000003";

describe("IcpcLastSeenBatcher", () => {
  it("validates UUIDs, dedupes within cooldown, sorts flushed IDs deterministically, and tears down idle timer", async () => {
    let clock = 100_000;
    const flushed: LastSeenBatchEntry[][] = [];
    const batcher = new IcpcLastSeenBatcher({
      now: () => clock,
      touchCooldownMs: 60_000,
      flushIntervalMs: 30_000,
      earlyFlushSize: 100,
      onFlush: async (batch) => {
        flushed.push(batch);
      },
    });

    try {
      assert.equal(batcher.touch("not-a-uuid", clock), false);
      assert.equal(batcher.hasActiveTimer, false);

      // Enqueue out of order -> flush must sort by UUID to prevent Postgres lock-order deadlocks
      assert.equal(batcher.touch(TEAM_C, clock), true);
      assert.equal(batcher.touch(TEAM_A, clock + 1_000), true);
      assert.equal(batcher.touch(TEAM_A, clock + 5_000), false); // within 60s cooldown
      assert.equal(batcher.dirtySize, 2);
      assert.equal(batcher.hasActiveTimer, true);

      const ok = await batcher.flush();
      assert.equal(ok, true);
      assert.equal(batcher.dirtySize, 0);
      assert.equal(batcher.hasActiveTimer, false);
      assert.equal(flushed.length, 1);
      assert.deepEqual(
        flushed[0].map((e) => e.id),
        [TEAM_A, TEAM_C],
      );

      // After cooldown expires, touching again enqueues cleanly
      clock += 65_000;
      assert.equal(batcher.touch(TEAM_A, clock), true);
      assert.equal(batcher.dirtySize, 1);
    } finally {
      batcher.dispose();
    }
  });

  it("triggers early flush at threshold, backs off on DB failure, and preserves newer timestamps during rollback", async () => {
    let clock = 200_000;
    let shouldFail = true;
    let attempts = 0;
    let errorsLogged = 0;
    const flushed: LastSeenBatchEntry[][] = [];

    const batcher = new IcpcLastSeenBatcher({
      now: () => clock,
      touchCooldownMs: 1_000,
      flushIntervalMs: 30_000,
      earlyFlushSize: 2,
      maxEntries: 10,
      onFlush: async (batch) => {
        attempts++;
        if (shouldFail) {
          // Simulate TEAM_A getting a newer touch while this flush is in-flight
          batcher.touch(TEAM_A, clock + 5_000);
          throw new Error("db pool saturated");
        }
        flushed.push(batch);
      },
      onError: () => {
        errorsLogged++;
      },
    });

    try {
      batcher.touch(TEAM_A, clock);
      batcher.touch(TEAM_B, clock); // hits earlyFlushSize=2 -> triggers flush (fails)
      await new Promise((r) => setTimeout(r, 10));

      assert.equal(attempts, 1);
      assert.equal(errorsLogged, 1);
      assert.equal(batcher.dirtySize, 2);

      // Subsequent touches during 30s backoff must NOT trigger early flush retry storm
      clock += 2_000;
      batcher.touch(TEAM_C, clock);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(attempts, 1);

      // Once DB recovers and flush runs, TEAM_A keeps the newer timestamp (+5_000)
      shouldFail = false;
      clock += 31_000;
      const ok = await batcher.flush();
      assert.equal(ok, true);
      assert.equal(flushed.length, 1);
      const teamAEntry = flushed[0].find((e) => e.id === TEAM_A);
      assert.ok(teamAEntry);
      assert.equal(Date.parse(teamAEntry.ts), 205_000);
    } finally {
      batcher.dispose();
    }
  });
});
