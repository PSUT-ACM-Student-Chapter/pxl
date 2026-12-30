import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildHiitCohortBreakdowns,
  buildHiitDayDiagnostics,
  computeHiitImpactMetrics,
  hiitRatingTierFor,
  medianNumber,
  roundPct,
} from "./hiit-analytics-rules";

describe("hiit-analytics-rules primitives", () => {
  it("buckets Codeforces ratings into consistent tiers", () => {
    assert.equal(hiitRatingTierFor(null), "unrated");
    assert.equal(hiitRatingTierFor(0), "unrated");
    assert.equal(hiitRatingTierFor(1199), "under_1200");
    assert.equal(hiitRatingTierFor(1200), "1200_1399");
    assert.equal(hiitRatingTierFor(1399), "1200_1399");
    assert.equal(hiitRatingTierFor(1400), "1400_plus");
    assert.equal(hiitRatingTierFor(2100), "1400_plus");
  });

  it("computes medianNumber and clamped roundPct safely", () => {
    assert.equal(medianNumber([]), null);
    assert.equal(medianNumber([5]), 5);
    assert.equal(medianNumber([3, 1, 2]), 2);
    assert.equal(medianNumber([1, 2, 3, 4]), 2.5);
    assert.equal(roundPct(0, 0), 0);
    assert.equal(roundPct(3, 4), 75);
    assert.equal(roundPct(15, 10), 100);
  });
});

describe("computeHiitImpactMetrics", () => {
  it("computes before/during/after weekly solve-rate lift and CF rating delta for >=3-day cohort", () => {
    const res = computeHiitImpactMetrics({
      unlockedCount: 14,
      campaignElapsedDays: 14,
      afterElapsedDays: 28,
      rows: [
        // Excluded from >=3-day cohort
        { userId: "u-drop", daysSolved: 1, beforeSolves28d: 40, duringSolves: 2, afterSolves28d: 0, ratingDelta: -50 },
        // Active cohort (2 members):
        // before avg = (8/4 + 12/4)/2 = (2 + 3)/2 = 2.5 solves/wk
        // during avg = (10/2 + 14/2)/2 = (5 + 7)/2 = 6.0 solves/wk (+140%)
        // after avg = (12/4 + 16/4)/2 = (3 + 4)/2 = 3.5 solves/wk (+40%)
        { userId: "u1", daysSolved: 10, beforeSolves28d: 8, duringSolves: 10, afterSolves28d: 12, ratingDelta: 80 },
        { userId: "u2", daysSolved: 5, beforeSolves28d: 12, duringSolves: 14, afterSolves28d: 16, ratingDelta: 20 },
      ],
    });
    assert.equal(res.cohortMinDays, 3);
    assert.equal(res.cohortSize, 2);
    assert.equal(res.duringReady, true);
    assert.equal(res.afterReady, true);
    assert.equal(res.beforeWeeklyAvg, 2.5);
    assert.equal(res.duringWeeklyAvg, 6);
    assert.equal(res.afterWeeklyAvg, 3.5);
    assert.equal(res.liftDuringPct, 140);
    assert.equal(res.liftAfterPct, 40);
    assert.equal(res.ratedSampleSize, 2);
    assert.equal(res.avgRatingDelta, 50);
    assert.equal(res.medianRatingDelta, 50);
    assert.equal(res.improvedRatingCount, 2);
  });

  it("suppresses during/after weekly averages when windows have not elapsed enough", () => {
    const res = computeHiitImpactMetrics({
      unlockedCount: 2,
      campaignElapsedDays: 2,
      afterElapsedDays: 0,
      rows: [{ userId: "u1", daysSolved: 2, beforeSolves28d: 4, duringSolves: 4, afterSolves28d: 0, ratingDelta: null }],
    });
    assert.equal(res.cohortMinDays, 2);
    assert.equal(res.cohortSize, 1);
    assert.equal(res.duringReady, false);
    assert.equal(res.afterReady, false);
    assert.equal(res.beforeWeeklyAvg, 1);
    assert.equal(res.duringWeeklyAvg, null);
    assert.equal(res.afterWeeklyAvg, null);
    assert.equal(res.ratedSampleSize, 0);
  });
});

describe("buildHiitCohortBreakdowns", () => {
  it("aggregates participants by PSUT batch and CF rating tier", () => {
    const { byBatch, byRatingTier } = buildHiitCohortBreakdowns(
      [
        { userId: "u1", batch: 2024, rating: 1100, solvedDays: 8, onTimeDays: 6, usedIde: true },
        { userId: "u2", batch: 2024, rating: 1450, solvedDays: 10, onTimeDays: 10, usedIde: false },
        { userId: "u3", batch: 2023, rating: null, solvedDays: 0, onTimeDays: 0, usedIde: false },
      ],
      10,
    );

    assert.equal(byBatch.length, 2);
    assert.equal(byBatch[0].label, "Batch 2024");
    assert.equal(byBatch[0].participants, 2);
    assert.equal(byBatch[0].solvers, 2);
    assert.equal(byBatch[0].avgDaysSolved, 9);
    assert.equal(byBatch[0].onTimePct, 89); // 16/18
    assert.equal(byBatch[0].highCompletionPct, 100); // both >= 7
    assert.equal(byBatch[0].ideAdoptionPct, 50);

    assert.equal(byBatch[1].label, "Batch 2023");
    assert.equal(byBatch[1].solvers, 0);
    assert.deepEqual(byRatingTier.map((t) => t.key), ["unrated", "under_1200", "1400_plus"]);
  });
});

describe("buildHiitDayDiagnostics", () => {
  it("computes solve rate, on-time %, median wrong tries, hints, editorial, and IDE share", () => {
    const rows = buildHiitDayDiagnostics(
      [
        {
          dayId: "d1",
          dayNumber: 1,
          day: "2026-03-01",
          title: "Two Pointers",
          rating: 1200,
          topic: "two pointers",
          hasHints: true,
          hasEditorial: true,
          hasCfKey: true,
          solvers: 20,
          onTimeSolvers: 15,
          wrongTries: [0, 1, 2, 5],
          hintsOpenedUsers: 6,
          editorialOpenedUsers: 4,
          ideUsers: 10,
        },
        {
          dayId: "d2",
          dayNumber: 2,
          day: "2026-03-02",
          title: "External Link",
          rating: null,
          topic: null,
          hasHints: false,
          hasEditorial: false,
          hasCfKey: false,
          solvers: 10,
          onTimeSolvers: 10,
          wrongTries: [],
          hintsOpenedUsers: 0,
          editorialOpenedUsers: 0,
          ideUsers: 0,
        },
      ],
      40,
    );

    assert.equal(rows[0].solveRatePct, 50);
    assert.equal(rows[0].onTimePct, 75);
    assert.equal(rows[0].upsolvedSolvers, 5);
    assert.equal(rows[0].medianWrongTries, 1.5);
    assert.equal(rows[0].hintOpenPct, 30);
    assert.equal(rows[0].editorialOpenPct, 20);
    assert.equal(rows[0].idePct, 50);

    assert.equal(rows[1].hintOpenPct, null);
    assert.equal(rows[1].editorialOpenPct, null);
    assert.equal(rows[1].idePct, null);
    assert.equal(rows[1].medianWrongTries, null);
  });
});
