import assert from "node:assert/strict";
import { test } from "node:test";
import { pickSeason, seasonOf } from "./season";

test("seasons follow Amman's months", () => {
  assert.equal(seasonOf(Date.parse("2026-10-27T12:00:00Z")), "fall");
  assert.equal(seasonOf(Date.parse("2026-12-01T12:00:00Z")), "winter");
  assert.equal(seasonOf(Date.parse("2027-02-28T12:00:00Z")), "winter");
  assert.equal(seasonOf(Date.parse("2027-04-10T12:00:00Z")), "spring");
  assert.equal(seasonOf(Date.parse("2027-07-10T12:00:00Z")), "summer");
  // 23:30 UTC on Nov 30 is already Dec 1 in Amman.
  assert.equal(seasonOf(Date.parse("2026-11-30T23:30:00Z")), "winter");
});

test("the cookie can switch the effects off or preview a season", () => {
  const oct = Date.parse("2026-10-27T12:00:00Z");
  assert.equal(pickSeason(undefined, oct), "fall");
  assert.equal(pickSeason("off", oct), "off");
  assert.equal(pickSeason("winter", oct), "winter");
  assert.equal(pickSeason("junk", oct), "fall");
});
