import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONTEST_RUN_COOLDOWN_MS,
  getIdeContestFairnessGuard,
  hasTimeoutOrOom,
  IdeContestFairnessGuard,
  INFLIGHT_ERROR_MESSAGE,
  INFLIGHT_RETRY_AFTER_SEC,
  INFLIGHT_TTL_MS,
  TLE_BACKOFF_ERROR_MESSAGE,
  TLE_BACKOFF_MS,
  TLE_WINDOW_MS,
  type RunResultLike,
} from "./ide-contest-fairness";

const CLEAN_RUN: RunResultLike = {
  ok: true,
  runs: [{ verdict: "accepted", exitCode: 0 }],
};

const TLE_RUN: RunResultLike = {
  ok: true,
  runs: [
    { verdict: "accepted", exitCode: 0 },
    { verdict: "time-limit", exitCode: 124 },
  ],
};

const OOM_RUN: RunResultLike = {
  ok: true,
  runs: [{ verdict: "runtime-error", exitCode: 137 }],
};

const INFRA_ERROR_RUN: RunResultLike = { ok: false };

describe("ide-contest-fairness", () => {
  it("detects TLE and OOM (exit 137) outcomes accurately", () => {
    assert.equal(hasTimeoutOrOom(CLEAN_RUN), false);
    assert.equal(
      hasTimeoutOrOom({ ok: true, runs: [{ verdict: "runtime-error", exitCode: 1 }] }),
      false,
    );
    assert.equal(
      hasTimeoutOrOom({ ok: true, runs: [{ verdict: "compile-error", exitCode: 1 }] }),
      false,
    );
    assert.equal(hasTimeoutOrOom(INFRA_ERROR_RUN), false);
    assert.equal(hasTimeoutOrOom(TLE_RUN), true);
    assert.equal(hasTimeoutOrOom(OOM_RUN), true);
  });

  it("enforces max 1 active in-flight run per visitor, TTL safety expiry, and token-safe release", () => {
    let clock = 10_000;
    const guard = new IdeContestFairnessGuard({ now: () => clock });

    const first = guard.acquire("team-a");
    assert.equal(first.ok, true);

    // Same visitor is blocked while in-flight
    const overlapCheck = guard.check("team-a");
    assert.deepEqual(overlapCheck, {
      ok: false,
      reason: "in-flight",
      retryAfterSec: INFLIGHT_RETRY_AFTER_SEC,
      message: INFLIGHT_ERROR_MESSAGE,
    });

    const overlapAcquire = guard.acquire("team-a");
    assert.deepEqual(overlapAcquire, overlapCheck);

    // Another visitor is completely independent
    const other = guard.acquire("team-b");
    assert.equal(other.ok, true);
    if (other.ok) {
      assert.equal(guard.release("team-b", other.token), true);
    }

    // Just before TTL safety expiry, still blocked
    clock += INFLIGHT_TTL_MS - 1;
    const stillBlocked = guard.acquire("team-a");
    assert.equal(stillBlocked.ok, false);
    if (!stillBlocked.ok) assert.equal(stillBlocked.reason, "in-flight");

    // Past TTL safety expiry (hard-killed request), a new run can acquire
    clock += 1;
    const second = guard.acquire("team-a");
    assert.equal(second.ok, true);

    // Stale release from the first run MUST NOT clear the second run's active slot or apply cooldown
    if (first.ok && second.ok) {
      assert.equal(guard.release("team-a", first.token, { result: TLE_RUN }), false);
      const stillInflight = guard.check("team-a");
      assert.equal(stillInflight?.reason, "in-flight");

      // Releasing with the current token succeeds and frees the in-flight slot
      assert.equal(guard.release("team-a", second.token, { applyCooldown: false }), true);
      assert.equal(guard.check("team-a"), null);
    }
  });

  it("enforces the 2-second per-visitor cooldown between consecutive runs", () => {
    let clock = 50_000;
    const guard = new IdeContestFairnessGuard({ now: () => clock });

    const run1 = guard.acquire("team-a");
    assert.equal(run1.ok, true);

    // Run executes for 800ms, then completes
    clock += 800;
    if (run1.ok) {
      assert.equal(guard.release("team-a", run1.token, { result: CLEAN_RUN }), true);
    }

    // Immediate retry is rejected with Retry-After: 2
    const tooSoon = guard.acquire("team-a");
    assert.equal(tooSoon.ok, false);
    if (!tooSoon.ok) {
      assert.equal(tooSoon.reason, "cooldown");
      assert.equal(tooSoon.retryAfterSec, 2);
      assert.ok(tooSoon.message.length > 0);
    }

    // 1.1s later -> Retry-After: 1
    clock += 1_100;
    const almostReady = guard.check("team-a");
    assert.equal(almostReady?.reason, "cooldown");
    assert.equal(almostReady?.retryAfterSec, 1);

    // At exactly +2000ms from release -> allowed again
    clock += CONTEST_RUN_COOLDOWN_MS - 1_100;
    const run2 = guard.acquire("team-a");
    assert.equal(run2.ok, true);
    if (run2.ok) {
      guard.release("team-a", run2.token, { result: CLEAN_RUN });
    }
  });

  it("applies 15s backoff after 3 TLE/OOM runs within 60s and resets on a clean run", () => {
    let clock = 100_000;
    const guard = new IdeContestFairnessGuard({ now: () => clock });

    const completeRun = (visitor: string, result: RunResultLike) => {
      const slot = guard.acquire(visitor);
      assert.equal(slot.ok, true, `expected acquire to succeed at t=${clock}`);
      if (slot.ok) {
        assert.equal(guard.release(visitor, slot.token, { result }), true);
      }
    };

    // Hit #1 (TLE) and Hit #2 (OOM exit 137) -> no 15s backoff yet
    completeRun("team-loop", TLE_RUN);
    clock += CONTEST_RUN_COOLDOWN_MS;
    completeRun("team-loop", OOM_RUN);

    // After 2s cooldown, visitor is still allowed to run
    clock += CONTEST_RUN_COOLDOWN_MS;
    assert.equal(guard.check("team-loop"), null);

    // Infrastructure error does NOT trigger backoff or reset the streak
    completeRun("team-loop", INFRA_ERROR_RUN);
    clock += CONTEST_RUN_COOLDOWN_MS;
    assert.equal(guard.check("team-loop"), null);

    // Hit #3 (TLE) within 60s -> triggers 15s backoff (takes precedence over 2s cooldown!)
    completeRun("team-loop", TLE_RUN);

    const immediate = guard.acquire("team-loop");
    assert.deepEqual(immediate, {
      ok: false,
      reason: "tle-backoff",
      retryAfterSec: 15,
      message: TLE_BACKOFF_ERROR_MESSAGE,
    });

    // Mid-backoff Retry-After counts down accurately
    clock += 5_200;
    const midBackoff = guard.check("team-loop");
    assert.equal(midBackoff?.reason, "tle-backoff");
    assert.equal(midBackoff?.retryAfterSec, 10);

    // Just before 15s expires -> still blocked with Retry-After: 1
    clock += TLE_BACKOFF_MS - 5_200 - 1;
    const lastMs = guard.check("team-loop");
    assert.equal(lastMs?.reason, "tle-backoff");
    assert.equal(lastMs?.retryAfterSec, 1);

    // Backoff expires -> clean run resets consecutive timeout counter
    clock += 1;
    completeRun("team-loop", CLEAN_RUN);
    assert.equal(guard.tleStateSize, 0);

    // After clean reset, 2 new TLEs do NOT trigger backoff
    clock += CONTEST_RUN_COOLDOWN_MS;
    completeRun("team-loop", TLE_RUN);
    clock += CONTEST_RUN_COOLDOWN_MS;
    completeRun("team-loop", OOM_RUN);
    clock += CONTEST_RUN_COOLDOWN_MS;
    assert.equal(guard.check("team-loop"), null);

    // A 3rd TLE after the reset triggers backoff again
    completeRun("team-loop", TLE_RUN);
    const retriggered = guard.check("team-loop");
    assert.equal(retriggered?.reason, "tle-backoff");
    assert.equal(retriggered?.retryAfterSec, 15);
  });

  it("ages TLE/OOM hits out of the 60s sliding window and resets streak on clean run mid-streak", () => {
    let clock = 200_000;
    const guard = new IdeContestFairnessGuard({ now: () => clock });

    // 2 TLEs at t=0 and t=10s
    guard.recordRunResult("team-window", TLE_RUN);
    clock += 10_000;
    guard.recordRunResult("team-window", OOM_RUN);

    // Advance past 60s from the first TLE -> first hit ages out, so a 3rd TLE only makes 2 in window
    clock = 200_000 + TLE_WINDOW_MS;
    const res = guard.recordRunResult("team-window", TLE_RUN);
    assert.equal(res.backedOff, false);
    assert.equal(guard.check("team-window"), null);

    // A clean run resets the 2-hit streak
    guard.recordRunResult("team-window", CLEAN_RUN);
    assert.equal(guard.tleStateSize, 0);

    // Two more TLEs right away still stay under threshold
    assert.equal(guard.recordRunResult("team-window", TLE_RUN).backedOff, false);
    assert.equal(guard.recordRunResult("team-window", TLE_RUN).backedOff, false);
    assert.equal(guard.recordRunResult("team-window", TLE_RUN).backedOff, true);
  });

  it("keeps all internal Maps strictly bounded and prunes expired entries on write", () => {
    let clock = 300_000;
    const maxEntries = 4;
    const guard = new IdeContestFairnessGuard({ maxEntries, now: () => clock });

    // Fill inflight map with 4 live visitors, then add 2 more -> capped at maxEntries (oldest evicted)
    for (let i = 0; i < 6; i++) {
      const res = guard.acquire(`inf-${i}`);
      assert.equal(res.ok, true);
    }
    assert.equal(guard.inflightSize, maxEntries);
    // Oldest entries (inf-0, inf-1) evicted; newest (inf-2..5) still tracked
    assert.equal(guard.check("inf-0"), null);
    assert.equal(guard.check("inf-5")?.reason, "in-flight");

    // Advance past INFLIGHT_TTL_MS -> next write prunes all 4 expired entries before inserting
    clock += INFLIGHT_TTL_MS;
    const freshInf = guard.acquire("inf-fresh");
    assert.equal(freshInf.ok, true);
    assert.equal(guard.inflightSize, 1);

    // Cooldown map stays strictly bounded and prunes expired entries on write
    guard.clear();
    for (let i = 0; i < 6; i++) {
      const slot = guard.acquire(`cd-${i}`);
      assert.equal(slot.ok, true);
      if (slot.ok) guard.release(`cd-${i}`, slot.token);
    }
    assert.equal(guard.cooldownSize, maxEntries);

    clock += CONTEST_RUN_COOLDOWN_MS;
    const cdFresh = guard.acquire("cd-fresh");
    assert.equal(cdFresh.ok, true);
    if (cdFresh.ok) guard.release("cd-fresh", cdFresh.token);
    assert.equal(guard.cooldownSize, 1);

    // TLE state map stays strictly bounded and prunes expired entries on write
    guard.clear();
    for (let i = 0; i < 6; i++) {
      guard.recordRunResult(`tle-${i}`, TLE_RUN);
    }
    assert.equal(guard.tleStateSize, maxEntries);

    clock += TLE_WINDOW_MS;
    guard.recordRunResult("tle-fresh", TLE_RUN);
    assert.equal(guard.tleStateSize, 1);
  });

  it("anchors the shared singleton guard on globalThis", () => {
    const a = getIdeContestFairnessGuard();
    const b = getIdeContestFairnessGuard();
    assert.equal(a, b);
    assert.ok(a instanceof IdeContestFairnessGuard);
  });
});
