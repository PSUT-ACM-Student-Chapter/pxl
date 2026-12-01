import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isMainRound, parseUpcoming, ratedRange } from "./atcoder-parse";

// A saved copy of https://atcoder.jp/contests/ (12 Oct 2026).
const html = readFileSync(new URL("./__fixtures__/atcoder-contests.html", import.meta.url), "utf8");

test("parses only the upcoming table, with times and durations", () => {
  const list = parseUpcoming(html);
  assert.ok(list.length >= 4);
  const abc = list.find((c) => c.id === "abc480")!;
  assert.equal(abc.name, "AtCoder Beginner Contest 480");
  assert.equal(abc.kind, "ABC");
  assert.equal(new Date(abc.start).toISOString(), "2026-10-17T12:00:00.000Z"); // 21:00 JST
  assert.equal(abc.durationSec, 100 * 60);
  // Long heuristic contests: "240:00" hours:minutes.
  assert.equal(list.find((c) => c.id === "ahc074")!.durationSec, 240 * 3600);
  // Recent / permanent contests further down the page are not included.
  assert.equal(list.some((c) => c.id === "abc479"), false);
});

test("rated ranges read naturally", () => {
  assert.equal(ratedRange("- 1999"), "≤ 1999");
  assert.equal(ratedRange("2000 - "), "≥ 2000");
  assert.equal(ratedRange("1600 - 2999"), "1600–2999");
  assert.equal(ratedRange("All"), "All");
  assert.equal(ratedRange(" "), "-");
});

test("only ABC, ARC and AGC are listed", () => {
  assert.deepEqual(parseUpcoming(html).filter(isMainRound).map((c) => c.kind), ["ABC", "ARC", "AGC"]);
});
