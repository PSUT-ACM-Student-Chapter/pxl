import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFunnel, buildTimeBuckets, deltaPct, parseAnalyticsRange, pct } from "./analytics-math";

test("parseAnalyticsRange defaults to 30d and accepts valid ranges", () => {
  assert.equal(parseAnalyticsRange("7d"), "7d");
  assert.equal(parseAnalyticsRange("30d"), "30d");
  assert.equal(parseAnalyticsRange("90d"), "90d");
  assert.equal(parseAnalyticsRange("6m"), "6m");
  assert.equal(parseAnalyticsRange("all"), "all");
  assert.equal(parseAnalyticsRange("invalid"), "30d");
  assert.equal(parseAnalyticsRange(undefined), "30d");
});

test("pct and deltaPct handle zero denominators safely", () => {
  assert.equal(pct(0, 0), 0);
  assert.equal(pct(3, 4), 75);
  assert.equal(deltaPct(10, 0), null);
  assert.equal(deltaPct(0, 0), 0);
  assert.equal(deltaPct(15, 10), 50);
  assert.equal(deltaPct(5, 10), -50);
});

test("buildFunnel computes share of total and step-to-step conversion", () => {
  const funnel = buildFunnel([
    { id: "signed", label: "Signed up", count: 100 },
    { id: "verified", label: "Verified CF", count: 80 },
    { id: "solved", label: "Solved ≥1", count: 60 },
    { id: "active", label: "Active 30d", count: 30 },
  ]);
  assert.deepEqual(
    funnel.map((s) => ({ pct: s.pctOfTotal, conv: s.conversionFromPrev })),
    [
      { pct: 100, conv: null },
      { pct: 80, conv: 80 },
      { pct: 60, conv: 75 },
      { pct: 30, conv: 50 },
    ],
  );
});

test("buildTimeBuckets produces contiguous buckets with expected counts per duration", () => {
  const now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const cases: [Parameters<typeof buildTimeBuckets>[0], number][] = [
    ["7d", 7],
    ["30d", 15],
    ["90d", 13],
    ["6m", 26],
    ["all", 12],
  ];
  for (const [range, expected] of cases) {
    const { buckets } = buildTimeBuckets(range, now);
    assert.equal(buckets.length, expected);
    for (let i = 1; i < buckets.length; i++) {
      assert.equal(buckets[i].startMs, buckets[i - 1].endMs, `${range} buckets must be contiguous`);
    }
  }
});
