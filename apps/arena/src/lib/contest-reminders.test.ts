import assert from "node:assert/strict";
import { test } from "node:test";
import { doneKeys, dueReminders, length, type Round, stageOf } from "./contest-reminders";

const NOW = Date.parse("2026-10-26T12:00:00Z");
const H = 3600_000;
const round = (key: string, inHours: number, name = key): Round => ({
  key,
  site: "Codeforces",
  name,
  start: NOW + inHours * H,
  durationSec: 7200,
  url: `https://codeforces.com/contest/${key}`,
  registerUrl: `https://codeforces.com/contestRegistration/${key}`,
});

test("each round is in one stage at a time", () => {
  assert.equal(stageOf(round("a", 72), NOW), "new");
  assert.equal(stageOf(round("a", 23), NOW), "day");
  assert.equal(stageOf(round("a", 1.2), NOW), "hour");
  assert.equal(stageOf(round("a", 0.5), NOW), "hour");
  assert.equal(stageOf(round("a", -0.1), NOW), null);
});

test("announcements, then the day before, then the hour before, never twice", () => {
  const r = round("2112", 50);
  let done = new Set<string>();
  assert.deepEqual(dueReminders([r], NOW, done).map((g) => g.stage), ["new"]);
  done = new Set(doneKeys("new", r));
  assert.deepEqual(dueReminders([r], NOW, done), []);
  assert.deepEqual(dueReminders([r], NOW + 27 * H, done).map((g) => g.stage), ["day"]);
  done = new Set([...done, ...doneKeys("day", r)]);
  assert.deepEqual(dueReminders([r], NOW + 49.5 * H, done).map((g) => g.stage), ["hour"]);
  done = new Set([...done, ...doneKeys("hour", r)]);
  assert.deepEqual(dueReminders([r], NOW + 49.8 * H, done), []);
});

test("a round first seen late gets only its current post", () => {
  const late = round("9", 20);
  const due = dueReminders([late], NOW, new Set());
  assert.deepEqual(due.map((g) => g.stage), ["day"]);
  assert.deepEqual(doneKeys("day", late), ["new:9", "day:9"]);
});

test("rounds starting together share one post", () => {
  const due = dueReminders([round("2113", 0.9, "Div. 1"), round("2114", 0.9, "Div. 2"), round("2120", 30)], NOW, new Set());
  assert.equal(due.length, 2);
  assert.deepEqual(due[0].rounds.map((r) => r.name), ["Div. 1", "Div. 2"]);
  assert.equal(due[0].stage, "hour");
});

test("lengths read naturally", () => {
  assert.equal(length(7200), "2h");
  assert.equal(length(8100), "2h 15m");
  assert.equal(length(5400), "1h 30m");
  assert.equal(length(14 * 86400), "14 days");
});
