import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeRatingDelta,
  daysSinceSignupBucket,
  queryLenBucket,
  ratingBand,
  shouldEmitCfSolveEvent,
} from "./analytics-context";

test("daysSinceSignupBucket buckets account tenure cleanly", () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  assert.equal(daysSinceSignupBucket(new Date(now - 3600_000), now), "<1d");
  assert.equal(daysSinceSignupBucket(new Date(now - 3 * 86_400_000), now), "1-7d");
  assert.equal(daysSinceSignupBucket(new Date(now - 20 * 86_400_000), now), "8-30d");
  assert.equal(daysSinceSignupBucket(new Date(now - 60 * 86_400_000), now), "31-90d");
  assert.equal(daysSinceSignupBucket(new Date(now - 120 * 86_400_000), now), "90d+");
  assert.equal(daysSinceSignupBucket(null, now), undefined);
});

test("rating and query-length buckets handle edge cases", () => {
  assert.equal(ratingBand(null), "unrated");
  assert.equal(ratingBand(0), "unrated");
  assert.equal(ratingBand(1100), "<1200");
  assert.equal(ratingBand(1400), "1200-1599");
  assert.equal(ratingBand(1800), "1600-1999");
  assert.equal(ratingBand(2200), "2000+");

  assert.equal(computeRatingDelta(1500, 1340), 200);
  assert.equal(computeRatingDelta(1200, 1400), -200);
  assert.equal(computeRatingDelta(null, 1400), undefined);
  assert.equal(computeRatingDelta(1400, 0), undefined);

  assert.equal(queryLenBucket(2), "1-2");
  assert.equal(queryLenBucket(5), "3-5");
  assert.equal(queryLenBucket(10), "6-12");
  assert.equal(queryLenBucket(20), "13+");
});

test("shouldEmitCfSolveEvent blocks historical backfill before verification or older than 7d", () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const verifiedTwoDaysAgo = new Date(now - 2 * 86_400_000);
  const verifiedMonthAgo = new Date(now - 30 * 86_400_000);

  // New user verified 2 days ago: 5-day-old solve is blocked (before verification)
  assert.equal(shouldEmitCfSolveEvent(new Date(now - 5 * 86_400_000), verifiedTwoDaysAgo, now), false);
  // Solve 1 hour ago is emitted
  assert.equal(shouldEmitCfSolveEvent(new Date(now - 3600_000), verifiedTwoDaysAgo, now), true);
  // Veteran verified 30 days ago: 10-day-old late backfill is blocked (>7d), 3-day-old solve is emitted
  assert.equal(shouldEmitCfSolveEvent(new Date(now - 10 * 86_400_000), verifiedMonthAgo, now), false);
  assert.equal(shouldEmitCfSolveEvent(new Date(now - 3 * 86_400_000), verifiedMonthAgo, now), true);
});
