import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IDE_DB_FALLBACK_DELAY_MS,
  IDE_DB_FALLBACK_INTERVAL_MS,
  IDE_RATE_BUCKET_MS,
  IDE_RATE_WINDOW_MINUTES,
  IdePublicRunRateLimiter,
  resolveIdeDbFallbackSchedule,
} from "./ide-public-run-rate";

describe("IdePublicRunRateLimiter", () => {
  it("enforces per-visitor and global sliding-window hourly caps and expires old minutes cleanly", () => {
    const limiter = new IdePublicRunRateLimiter();
    const t0 = 60 * 60_000; // aligned to minute 60

    // Consume 3 runs for teamA (cap 3).
    for (let i = 0; i < 3; i++) {
      const res = limiter.tryConsume({
        visitor: "icpc:c1:tA",
        visitorCap: 3,
        globalCap: 5,
        nowMs: t0 + i * 1_000,
      });
      assert.equal(res.allowed, true);
    }

    // 4th run for teamA is blocked by visitor cap.
    const blockedVisitor = limiter.tryConsume({
      visitor: "icpc:c1:tA",
      visitorCap: 3,
      globalCap: 5,
      nowMs: t0 + 10_000,
    });
    assert.deepEqual(blockedVisitor, {
      allowed: false,
      reason: "visitor",
      visitorCount: 3,
      globalCount: 3,
    });

    // teamB can still use the remaining 2 global slots.
    assert.equal(
      limiter.tryConsume({ visitor: "icpc:c1:tB", visitorCap: 3, globalCap: 5, nowMs: t0 + 15_000 }).allowed,
      true,
    );
    assert.equal(
      limiter.tryConsume({ visitor: "icpc:c1:tB", visitorCap: 3, globalCap: 5, nowMs: t0 + 20_000 }).allowed,
      true,
    );

    // Next run for teamC hits global cap (5).
    const blockedGlobal = limiter.tryConsume({
      visitor: "icpc:c1:tC",
      visitorCap: 3,
      globalCap: 5,
      nowMs: t0 + 25_000,
    });
    assert.deepEqual(blockedGlobal, {
      allowed: false,
      reason: "global",
      visitorCount: 0,
      globalCount: 5,
    });

    // After 60 minutes elapse, old buckets expire and both caps recover.
    const tLater = t0 + IDE_RATE_WINDOW_MINUTES * IDE_RATE_BUCKET_MS;
    const recovered = limiter.tryConsume({
      visitor: "icpc:c1:tA",
      visitorCap: 3,
      globalCap: 5,
      nowMs: tLater,
    });
    assert.deepEqual(recovered, {
      allowed: true,
      visitorCount: 1,
      globalCount: 1,
    });
  });

  it("allows unlimitedVisitor to bypass visitorCap while preserving global count across visitor map evictions", () => {
    const limiter = new IdePublicRunRateLimiter({ maxVisitors: 2 });
    const t0 = 100 * 60_000;

    // Unlimited admin bypasses visitorCap=1, still increments global count.
    assert.equal(
      limiter.tryConsume({
        visitor: "admin",
        visitorCap: 1,
        globalCap: 10,
        unlimitedVisitor: true,
        nowMs: t0,
      }).allowed,
      true,
    );
    assert.equal(
      limiter.tryConsume({
        visitor: "admin",
        visitorCap: 1,
        globalCap: 10,
        unlimitedVisitor: true,
        nowMs: t0,
      }).allowed,
      true,
    );

    // Insert 2 more distinct visitors to evict oldest visitor ("admin") from visitorBuckets.
    limiter.tryConsume({ visitor: "v1", visitorCap: 5, globalCap: 10, nowMs: t0 });
    limiter.tryConsume({ visitor: "v2", visitorCap: 5, globalCap: 10, nowMs: t0 });

    assert.equal(limiter.trackedVisitors, 2);
    // Global count MUST still be 4 even after visitor map eviction.
    assert.equal(limiter.getCounts("v2", t0).globalCount, 4);
  });

  it("handles backward clock skew, retains actively blocked visitors in LRU, bypasses globalCap for unlimitedGlobal, and fails closed on NaN/0 caps", () => {
    const limiter = new IdePublicRunRateLimiter({ maxVisitors: 2 });
    const t200 = 200 * IDE_RATE_BUCKET_MS;

    // Record at minute 200, then NTP steps backward to minute 195 -> bucket order must remain sorted so minute 195 expires properly.
    assert.equal(
      limiter.tryConsume({ visitor: "skew", visitorCap: 5, globalCap: 10, nowMs: t200 }).allowed,
      true,
    );
    assert.equal(
      limiter.tryConsume({
        visitor: "skew",
        visitorCap: 5,
        globalCap: 10,
        nowMs: t200 - 5 * IDE_RATE_BUCKET_MS,
      }).allowed,
      true,
    );
    // At minute 255, minute 195 is at cutoff (255 - 60 = 195) and expires, leaving only minute 200 (count = 1).
    assert.equal(limiter.getCounts("skew", 255 * IDE_RATE_BUCKET_MS).visitorCount, 1);

    // LRU retention: saturate "abuser" (cap 1), add "other", then hit abuser again (blocked -> refreshes LRU), then add "new" -> evicts "other", NOT "abuser".
    const lru = new IdePublicRunRateLimiter({ maxVisitors: 2 });
    const t0 = 300 * IDE_RATE_BUCKET_MS;
    assert.equal(lru.tryConsume({ visitor: "abuser", visitorCap: 1, globalCap: 10, nowMs: t0 }).allowed, true);
    assert.equal(lru.tryConsume({ visitor: "other", visitorCap: 5, globalCap: 10, nowMs: t0 }).allowed, true);
    // Blocked retry refreshes "abuser" to MRU.
    assert.equal(lru.tryConsume({ visitor: "abuser", visitorCap: 1, globalCap: 10, nowMs: t0 }).allowed, false);
    assert.equal(lru.tryConsume({ visitor: "new", visitorCap: 5, globalCap: 10, nowMs: t0 }).allowed, true);
    assert.equal(lru.getCounts("abuser", t0).visitorCount, 1);

    // unlimitedGlobal bypasses globalCap even when globalCount >= globalCap.
    assert.equal(
      lru.tryConsume({
        visitor: "admin",
        visitorCap: 1,
        globalCap: 1,
        unlimitedVisitor: true,
        unlimitedGlobal: true,
        nowMs: t0,
      }).allowed,
      true,
    );

    // Fail closed on NaN or non-positive caps.
    assert.equal(
      lru.tryConsume({ visitor: "nan-test", visitorCap: Number.NaN, globalCap: 10, nowMs: t0 }).allowed,
      false,
    );
    assert.equal(
      lru.tryConsume({ visitor: "zero-test", visitorCap: 5, globalCap: 0, nowMs: t0 }).allowed,
      false,
    );
  });
});

describe("resolveIdeDbFallbackSchedule", () => {
  it("disables DB fallback polling when PXL_SINGLE_NODE is truthy", () => {
    assert.deepEqual(resolveIdeDbFallbackSchedule({ PXL_SINGLE_NODE: "1" }), {
      enabled: false,
      initialDelayMs: 0,
      intervalMs: 0,
    });
    assert.deepEqual(resolveIdeDbFallbackSchedule({ PXL_SINGLE_NODE: "true" }), {
      enabled: false,
      initialDelayMs: 0,
      intervalMs: 0,
    });
  });

  it("delays multi-node DB fallback polling to 4.5s so normal <4.5s runs make 0 fallback DB queries", () => {
    assert.deepEqual(resolveIdeDbFallbackSchedule({}), {
      enabled: true,
      initialDelayMs: IDE_DB_FALLBACK_DELAY_MS,
      intervalMs: IDE_DB_FALLBACK_INTERVAL_MS,
    });
    assert.ok(IDE_DB_FALLBACK_DELAY_MS >= 4_000);
  });
});
