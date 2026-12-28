import assert from "node:assert/strict";
import { test } from "node:test";
import { ammanClock, formatRemaining, formatShift, length, newRounds, reminderCopy, reminderPlan, RESCHEDULE_RESET_MS, type Round, roundEvent, todaysRounds } from "./contest-reminders";

const NOW = Date.parse("2026-10-26T12:00:00Z");
const H = 3600_000;
const round = (key: string, inHours: number, name = key): Round => ({
  key,
  site: "Codeforces",
  name,
  start: NOW + inHours * H,
  durationSec: 8100,
  url: `https://codeforces.com/contests/${key}`,
  registerUrl: `https://codeforces.com/contestRegistration/${key}`,
});

test("new rounds are announced once, and rounds starting together share a post", () => {
  const all = [round("2279", 72, "Div. 1"), round("2280", 72, "Div. 2"), round("2278", 30), round("old", -1)];
  const due = newRounds(all, NOW, new Set());
  assert.deepEqual(due.map((g) => g.rounds.map((r) => r.key)), [["2278"], ["2279", "2280"]]);
  assert.deepEqual(newRounds(all, NOW, new Set(["2278", "2279", "2280"])), []);
});

test("the digest lists rounds later today in Amman, soonest first", () => {
  // NOW is 15:00 in Amman: 5h later is 20:00 today; 11h later is 02:00 tomorrow.
  const all = [round("b", 6), round("a", 5), round("tomorrow", 11), round("later", 30), round("past", -2)];
  assert.deepEqual(todaysRounds(all, NOW).map((r) => r.key), ["a", "b"]);
});

test("an evening sync doesn't call tomorrow's round today", () => {
  // The real case: the sync ran at 18:04 Amman on 3 Nov; the Educational round starts 4 Nov 17:35 Amman (23.5h later).
  const evening = Date.parse("2026-11-03T15:04:00Z");
  const edu = { ...round("edu196", 0), start: Date.parse("2026-11-04T14:35:00Z") };
  assert.deepEqual(todaysRounds([edu], evening), []);
  // The next morning it is today's round.
  assert.deepEqual(todaysRounds([edu], Date.parse("2026-11-04T00:10:00Z")).map((r) => r.key), ["edu196"]);
});

test("Amman day and hour", () => {
  assert.deepEqual(ammanClock(Date.parse("2026-10-26T01:00:00Z")), { day: "2026-10-26", hour: 4 });
  assert.deepEqual(ammanClock(Date.parse("2026-10-25T22:30:00Z")), { day: "2026-10-26", hour: 1 });
});

test("a round as a Discord event", () => {
  const e = roundEvent(round("2278", 30, "Codeforces Round 1131 (Div. 3)"));
  assert.equal(e.entity_type, 3);
  assert.equal(e.scheduled_start_time, new Date(NOW + 30 * H).toISOString());
  assert.equal(e.scheduled_end_time, new Date(NOW + 30 * H + 8100_000).toISOString());
  assert.equal(e.entity_metadata.location, "https://codeforces.com/contests/2278");
  assert.match(e.description, /Register: https:\/\/codeforces.com\/contestRegistration\/2278/);
});

test("the 1-hour reminder sleeps, posts, or stops", () => {
  assert.deepEqual(reminderPlan(round("a", 5), NOW), { kind: "sleep", until: NOW + 4 * H });
  // Moved earlier: sleeps to the new time; already inside the hour: posts now.
  assert.deepEqual(reminderPlan(round("a", 1.5), NOW), { kind: "sleep", until: NOW + 0.5 * H });
  assert.deepEqual(reminderPlan(round("a", 1), NOW), { kind: "post" });
  assert.deepEqual(reminderPlan(round("a", 0.25), NOW), { kind: "post" });
  assert.deepEqual(reminderPlan(round("a", -0.1), NOW), { kind: "stop" });
  assert.deepEqual(reminderPlan(undefined, NOW), { kind: "stop" });
});

test("lengths read naturally", () => {
  assert.equal(length(7200), "2h");
  assert.equal(length(8100), "2h 15m");
  assert.equal(length(14 * 86400), "14 days");
});

const M = 60_000;

test("formatRemaining handles 1-hour jitter, minutes, sub-minute, and fallback", () => {
  assert.equal(formatRemaining(62 * M), "1 hour");
  assert.equal(formatRemaining(60 * M), "1 hour");
  assert.equal(formatRemaining(58 * M), "1 hour");
  assert.equal(formatRemaining(55 * M), "1 hour");
  assert.equal(formatRemaining(45 * M), "45 minutes");
  assert.equal(formatRemaining(1 * M), "1 minute");
  assert.equal(formatRemaining(20_000), "less than a minute");
  assert.equal(formatRemaining(0), "less than a minute");
  assert.equal(formatRemaining(90 * M), "1h 30m");
});

test("formatShift handles minutes and hours without negative signs", () => {
  assert.equal(formatShift(10 * M), "10 minutes");
  assert.equal(formatShift(1 * M), "1 minute");
  assert.equal(formatShift(75 * M), "1h 15m");
  assert.equal(formatShift(-15 * M), "15 minutes");
});

test("reminderCopy builds initial reminders for on-time, late cron, and plural rounds", () => {
  assert.deepEqual(reminderCopy({ sites: "Codeforces", start: NOW + 60 * M, now: NOW, plural: false }), {
    kind: "initial",
    title: "🚨 Starting in 1 hour on Codeforces",
    content: "A round starts in 1 hour!",
    ping: true,
  });
  assert.deepEqual(reminderCopy({ sites: "Codeforces", start: NOW + 35 * M, now: NOW, plural: false }), {
    kind: "initial",
    title: "🚨 Starting in 35 minutes on Codeforces",
    content: "A round starts in 35 minutes!",
    ping: true,
  });
  assert.deepEqual(reminderCopy({ sites: "Codeforces", start: NOW + 60 * M, now: NOW, plural: true }), {
    kind: "initial",
    title: "🚨 Starting in 1 hour on Codeforces",
    content: "Rounds start in 1 hour!",
    ping: true,
  });
});

test("reminderCopy marks delayed rounds without re-pinging", () => {
  const prev = NOW + 10 * M;
  assert.deepEqual(reminderCopy({ sites: "Codeforces", start: prev + 10 * M, now: NOW, previousStart: prev, plural: false }), {
    kind: "delayed",
    title: "⏳ Delayed by 10 minutes on Codeforces",
    content: "A round on Codeforces got delayed by 10 minutes.",
    ping: false,
  });
  assert.deepEqual(reminderCopy({ sites: "Codeforces", start: prev + 1 * M, now: NOW, previousStart: prev, plural: true }), {
    kind: "delayed",
    title: "⏳ Delayed by 1 minute on Codeforces",
    content: "Rounds on Codeforces got delayed by 1 minute.",
    ping: false,
  });
  assert.deepEqual(reminderCopy({ sites: "Codeforces", start: prev + 75 * M, now: NOW, previousStart: prev, plural: false }), {
    kind: "delayed",
    title: "⏳ Delayed by 1h 15m on Codeforces",
    content: "A round on Codeforces got delayed by 1h 15m.",
    ping: false,
  });
});

test("reminderCopy marks moved-earlier rounds without negative sign or ping", () => {
  const prev = NOW + 45 * M;
  assert.deepEqual(reminderCopy({ sites: "Codeforces", start: prev - 15 * M, now: NOW, previousStart: prev, plural: false }), {
    kind: "moved_earlier",
    title: "⏰ Moved 15 minutes earlier on Codeforces",
    content: "A round on Codeforces moved 15 minutes earlier.",
    ping: false,
  });
});

test("reminderCopy resets to an initial reminder after a large postponement (> 3h)", () => {
  const prev = NOW - 24 * H;
  const start = NOW + 60 * M;
  assert.ok(Math.abs(start - prev) > RESCHEDULE_RESET_MS);
  assert.deepEqual(reminderCopy({ sites: "Codeforces", start, now: NOW, previousStart: prev, plural: false }), {
    kind: "initial",
    title: "🚨 Starting in 1 hour on Codeforces",
    content: "A round starts in 1 hour!",
    ping: true,
  });
});
