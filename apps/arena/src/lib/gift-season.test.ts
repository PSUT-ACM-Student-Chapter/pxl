import assert from "node:assert/strict";
import { test } from "node:test";
import { giftSeason, isDecember } from "./gift-season";

// Noon in Amman (UTC+3) on the given day.
const on = (day: string) => new Date(`${day}T09:00:00Z`);

test("the gift pile: hidden most of the year, a countdown from Nov 28, open all December", () => {
  assert.deepEqual(giftSeason(on("2026-11-05")), { show: false, open: false, daysLeft: 0 });
  assert.deepEqual(giftSeason(on("2026-11-27")), { show: false, open: false, daysLeft: 0 });
  assert.deepEqual(giftSeason(on("2026-11-28")), { show: true, open: false, daysLeft: 3 });
  assert.deepEqual(giftSeason(on("2026-11-30")), { show: true, open: false, daysLeft: 1 });
  assert.deepEqual(giftSeason(on("2026-12-01")), { show: true, open: true, daysLeft: 0 });
  assert.deepEqual(giftSeason(on("2026-12-31")), { show: true, open: true, daysLeft: 0 });
  assert.deepEqual(giftSeason(on("2027-01-01")), { show: false, open: false, daysLeft: 0 });
  assert.equal(isDecember(on("2026-12-10")), true);
  assert.equal(isDecember(on("2026-11-30")), false);
});
