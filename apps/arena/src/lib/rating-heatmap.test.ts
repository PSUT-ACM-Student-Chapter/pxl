import assert from "node:assert/strict";
import test from "node:test";
import {
  availableYears,
  buildHeatmapColumns,
  buildRatingPerDay,
  ratingHeatTier,
  ROLLING_WEEKS,
} from "./rating-heatmap";

test("ratingHeatTier maps empty, unrated, and every Codeforces rating boundary", () => {
  assert.equal(ratingHeatTier(undefined).id, "empty");
  assert.equal(ratingHeatTier({ count: 0, maxRating: null }).id, "empty");
  assert.equal(ratingHeatTier({ count: 2, maxRating: null }).id, "unrated");

  assert.equal(ratingHeatTier({ count: 1, maxRating: 800 }).id, "newbie");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 1199 }).id, "newbie");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 1200 }).id, "pupil");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 1399 }).id, "pupil");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 1400 }).id, "specialist");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 1599 }).id, "specialist");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 1600 }).id, "expert");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 1899 }).id, "expert");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 1900 }).id, "cm");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 2099 }).id, "cm");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 2100 }).id, "master");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 2399 }).id, "master");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 2400 }).id, "gm");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 2599 }).id, "gm");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 2600 }).id, "igm");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 2999 }).id, "igm");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 3000 }).id, "lgm");
  assert.equal(ratingHeatTier({ count: 1, maxRating: 3500 }).id, "lgm");
});

test("buildRatingPerDay keeps max rating per Amman day and preserves unrated-only days", () => {
  // 2026-03-10T21:30:00Z is 2026-03-11 00:30 in Asia/Amman (UTC+3)
  const map = buildRatingPerDay([
    { solvedAt: new Date("2026-03-10T10:00:00Z"), problemRating: 1200 },
    { solvedAt: new Date("2026-03-10T12:00:00Z"), problemRating: 1900 },
    { solvedAt: new Date("2026-03-10T14:00:00Z"), problemRating: null },
    { solvedAt: new Date("2026-03-10T16:00:00Z"), problemRating: 1400 },
    { solvedAt: new Date("2026-03-10T21:30:00Z"), problemRating: null },
    { solvedAt: new Date("2026-03-11T05:00:00Z"), problemRating: null },
  ]);

  assert.deepEqual(map.get("2026-03-10"), { count: 4, maxRating: 1900 });
  assert.deepEqual(map.get("2026-03-11"), { count: 2, maxRating: null });
});

test("availableYears returns unique years sorted descending", () => {
  assert.deepEqual(availableYears(["2023-05-01", "2026-01-02", "2024-12-31", "2024-02-01"]), [2026, 2024, 2023]);
  assert.deepEqual(availableYears([]), []);
});

test("buildHeatmapColumns builds 53-week rolling grid and full leap-year calendar grid", () => {
  const perDay = new Map([
    ["2024-02-29", { count: 2, maxRating: 2400 }],
    ["2026-12-02", { count: 1, maxRating: 1600 }],
  ]);

  const rolling = buildHeatmapColumns(perDay, "2026-12-02", "last");
  assert.equal(rolling.length, ROLLING_WEEKS);
  const visibleRolling = rolling.flat().filter((c) => !c.hidden);
  assert.equal(visibleRolling[visibleRolling.length - 1].key, "2026-12-02");
  assert.equal(visibleRolling[visibleRolling.length - 1].maxRating, 1600);

  const y2024 = buildHeatmapColumns(perDay, "2026-12-02", 2024);
  const visible2024 = y2024.flat().filter((c) => !c.hidden);
  assert.equal(visible2024.length, 366); // 2024 is a leap year
  assert.equal(visible2024[0].key, "2024-01-01");
  assert.equal(visible2024[visible2024.length - 1].key, "2024-12-31");
  assert.equal(visible2024.find((c) => c.key === "2024-02-29")?.maxRating, 2400);
});
