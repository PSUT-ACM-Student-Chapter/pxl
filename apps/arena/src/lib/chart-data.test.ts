import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlot } from "../app/api/graph/[kind]/plot";
import { extremes, gitgudDeltas, performances, ratingBands, solveCurve, solveSpeeds, thin } from "./chart-data";

test("performance undoes the new-account boosts, then old + 4 × delta", () => {
  // A new account: 0 → 400 → 700 (boosted). Corrected: 1400 → 1300, 1300 → 1250.
  const perf = performances([
    { at: 1, oldRating: 0, newRating: 400 },
    { at: 2, oldRating: 400, newRating: 700 },
  ]);
  assert.deepEqual(perf.map((p) => p.perf), [1400 + 4 * (1300 - 1400), 1300 + 4 * (1250 - 1300)]);
  // An old account starting at 1500: the first round's old rating is 0 in the API.
  assert.deepEqual(performances([{ at: 1, oldRating: 0, newRating: 1650 }, { at: 2, oldRating: 1650, newRating: 1700 }]).map((p) => p.perf), [1500 + 4 * 150, 1650 + 4 * 50]);
});

test("extremes: hardest solved and easiest unsolved per round", () => {
  const ratings = new Map([[10, new Map([["A", 800], ["B", 1200], ["C", 1600]])]]);
  const subs = [
    { contestId: 10, index: "A", rating: 800, ok: true, relative: 300 },
    { contestId: 10, index: "B", rating: 1200, ok: true, relative: 1500 },
    { contestId: 10, index: "C", rating: 1600, ok: false, relative: 5000 },
  ];
  assert.deepEqual(extremes([{ contestId: 10, at: 99 }, { contestId: 11, at: 100 }], ratings, subs), [{ at: 99, maxSolved: 1200, minUnsolved: 1600 }]);
});

test("solve speed: minutes since the previous accepted problem, subproblems carried over", () => {
  const speeds = solveSpeeds([
    { contestId: 1, index: "A", rating: 800, ok: true, relative: 600 },
    { contestId: 1, index: "A", rating: 800, ok: true, relative: 700 }, // resubmission: ignored
    { contestId: 1, index: "B", rating: 1200, ok: false, relative: 900 },
    { contestId: 1, index: "B", rating: 1200, ok: true, relative: 1800 },
    { contestId: 1, index: "E1", rating: 1600, ok: true, relative: 2400 },
    { contestId: 1, index: "E2", rating: 1900, ok: true, relative: 3000 },
    { contestId: 2, index: "A", rating: 800, ok: true, relative: 1200 },
  ]);
  assert.deepEqual(speeds, [
    { rating: 800, minutes: 15, n: 2 },
    { rating: 1200, minutes: 20, n: 1 },
    { rating: 1600, minutes: 10, n: 1 },
    { rating: 1900, minutes: 20, n: 1 },
  ]);
});

test("solve curve, gitgud deltas, rating bands and thinning", () => {
  const day = 86400_000;
  assert.deepEqual(solveCurve([2 * day + 5, day + 1, day + 2]), [{ at: day, total: 2 }, { at: 2 * day, total: 3 }]);
  const deltas = gitgudDeltas([{ problemRating: 1500, ratingAtRoll: 1400 }, { problemRating: 2500, ratingAtRoll: 1400 }, { problemRating: 800, ratingAtRoll: null }]);
  assert.equal(deltas.find((d) => d.delta === 100)?.n, 1);
  assert.equal(deltas.find((d) => d.delta === 500)?.n, 1); // capped at +500
  assert.equal(deltas.find((d) => d.delta === 0)?.n, 1);
  assert.deepEqual(ratingBands([1210, 1290, 1450, null]), [{ band: 1200, n: 2 }, { band: 1300, n: 0 }, { band: 1400, n: 1 }]);
  assert.deepEqual(thin([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4), [1, 4, 7, 10]);
});

test("buildPlot emits pure-geometry SVG (no <text>) and separates overlapping labels", () => {
  const layout = buildPlot({
    zero: true,
    yStep: 100,
    xLabel: "Global place",
    yLabel: "Rating Δ",
    xTicks: [{ at: 100, label: "#100" }, { at: 500, label: "#500" }],
    series: [{ points: [[100, 120], [105, 122], [500, -80]], color: "#0085ca" }],
    labels: [
      { x: 100, y: 120, text: "alice_psut", color: "#008000" },
      { x: 105, y: 122, text: "bob_psut", color: "#03a89e" },
    ],
  });
  assert.equal(layout.svg.includes("<text"), false);
  assert.equal(layout.labels.length, 2);
  const [a, b] = layout.labels;
  const separated = Math.abs(a.x - b.x) > 30 || Math.abs(a.y - b.y) >= 20;
  assert.equal(separated, true);
  assert.ok(layout.yTicks.length >= 2);
  assert.equal(layout.xTicks.length, 2);
});
