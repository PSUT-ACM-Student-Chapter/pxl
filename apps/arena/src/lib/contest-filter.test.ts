import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contestHideReason,
  DEFAULT_CONTEST_FILTER,
  isContestHidden,
  normalizeContestFilter,
  parsePatternsText,
} from "./contest-filter";

test("default filter hides contests longer than 4h and unrated/kotlin/mirror/testing/april fools/practice titles", () => {
  assert.equal(isContestHidden({ name: "Codeforces Round 1000 (Div. 2)", durationSec: 2 * 3600 }, DEFAULT_CONTEST_FILTER), false);
  assert.equal(isContestHidden({ name: "AtCoder Beginner Contest 400", durationSec: 100 * 60 }, DEFAULT_CONTEST_FILTER), false);
  assert.equal(isContestHidden({ name: "AtCoder Heuristic Contest 050", durationSec: 4 * 3600 }, DEFAULT_CONTEST_FILTER), false);
  assert.equal(isContestHidden({ name: "ICPC Regional (5h)", durationSec: 5 * 3600 }, DEFAULT_CONTEST_FILTER), true);
  assert.equal(contestHideReason({ name: "ICPC Regional (5h)", durationSec: 5 * 3600 }, DEFAULT_CONTEST_FILTER), "longer than 4h");

  assert.equal(isContestHidden({ name: "Codeforces Round 1001 (Div. 2, Unrated)", durationSec: 2 * 3600 }, DEFAULT_CONTEST_FILTER), true);
  assert.equal(contestHideReason({ name: "Codeforces Round 1001 (Div. 2, Unrated)", durationSec: 2 * 3600 }, DEFAULT_CONTEST_FILTER), 'matches "unrated"');

  assert.equal(isContestHidden({ name: "Kotlin Heroes: Episode 12", durationSec: 2.5 * 3600 }, DEFAULT_CONTEST_FILTER), true);
  assert.equal(contestHideReason({ name: "Kotlin Heroes: Episode 12", durationSec: 2.5 * 3600 }, DEFAULT_CONTEST_FILTER), 'matches "kotlin"');

  assert.equal(isContestHidden({ name: "April Fools Day Contest 2026", durationSec: 2 * 3600 }, DEFAULT_CONTEST_FILTER), true);
  assert.equal(isContestHidden({ name: "Testing Round 20", durationSec: 2 * 3600 }, DEFAULT_CONTEST_FILTER), true);
  // Float boundary: 0.57 * 3600 is 2051.9999999999995 in IEEE 754; exact 2052s must not be hidden.
  assert.equal(isContestHidden({ name: "Exact Round", durationSec: 2052 }, { maxDurationHours: 0.57, ignorePatterns: [], allowedIds: [] }), false);
});

test("null maxDurationHours disables duration check", () => {
  const filter = { maxDurationHours: null, ignorePatterns: ["april fools"], allowedIds: [] };
  assert.equal(isContestHidden({ name: "Marathon 7 days", durationSec: 7 * 86400 }, filter), false);
  assert.equal(isContestHidden({ name: "April Fools Day Contest 2027", durationSec: 2 * 3600 }, filter), true);
});

test("allowedIds overrides both duration and title pattern hiding", () => {
  const filter = { ...DEFAULT_CONTEST_FILTER, allowedIds: ["cf:2100", "ac:abc400"] };
  assert.equal(isContestHidden({ key: "cf:2100", name: "Kotlin Heroes: Episode 12", durationSec: 7 * 86400 }, filter), false);
  assert.equal(contestHideReason({ key: "cf:2100", name: "Kotlin Heroes: Episode 12", durationSec: 7 * 86400 }, filter), null);
  assert.equal(isContestHidden({ key: "cf:2101", name: "Kotlin Heroes: Episode 12", durationSec: 7 * 86400 }, filter), true);
});

test("parsePatternsText trims, drops blanks, and deduplicates case-insensitively", () => {
  assert.deepEqual(
    parsePatternsText("  unrated \n\nKOTLIN\nkotlin\n  April Fools  \r\n"),
    ["unrated", "KOTLIN", "April Fools"],
  );
});

test("normalizeContestFilter handles invalid, empty, and out-of-range values", () => {
  assert.deepEqual(normalizeContestFilter(null), DEFAULT_CONTEST_FILTER);
  assert.deepEqual(normalizeContestFilter({ maxDurationHours: null, ignorePatterns: [] }), {
    maxDurationHours: null,
    ignorePatterns: [],
    allowedIds: [],
  });
  assert.deepEqual(normalizeContestFilter({ maxDurationHours: 999, ignorePatterns: ["  test ", "TEST"], allowedIds: ["cf:123", "bad", "cf:123", "ac:abc400"] }), {
    maxDurationHours: 168,
    ignorePatterns: ["test"],
    allowedIds: ["cf:123", "ac:abc400"],
  });
  assert.deepEqual(normalizeContestFilter({ maxDurationHours: 0, ignorePatterns: ["a"] }), {
    maxDurationHours: null,
    ignorePatterns: ["a"],
    allowedIds: [],
  });
});
