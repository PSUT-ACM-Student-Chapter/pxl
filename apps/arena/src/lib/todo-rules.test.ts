import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SORT, examBadge, examCountdown, formatSort, linkLabel, parseEstimate, parseLinks, parseSort, type Priority, reminderAt, reminderDue, sortBlocks, timeLeft } from "./todo-rules";

// Amman is UTC+3 all year.
const at = (iso: string) => new Date(`${iso}+03:00`);
const block = (name: string, priority: Priority, examAt: string | null, created = "2026-12-01T00:00") => ({ name, priority, examAt: examAt ? at(examAt) : null, createdAt: at(created) });
const names = (bs: { name: string }[]) => bs.map((b) => b.name);
const NOW = at("2026-12-02T12:00");

const mid1 = block("mid1 tomorrow low", "low", "2026-12-03T10:00");
const mid2 = block("mid2 next week high", "high", "2026-12-09T10:00");
const quiz = block("quiz tomorrow high", "high", "2026-12-03T10:00");
const notes = block("undated medium", "medium", null);
const extra = block("undated high", "high", null);
const all = [notes, mid2, extra, mid1, quiz];

test("sort: default is soonest exam first, then high priority first; undated last by priority", () => {
  assert.deepEqual(names(sortBlocks(all, DEFAULT_SORT, NOW)), ["quiz tomorrow high", "mid1 tomorrow low", "mid2 next week high", "undated high", "undated medium"]);
});

test("sort: every combination of first key and directions", () => {
  const run = (v: string) => names(sortBlocks(all, parseSort(v), NOW));
  assert.deepEqual(run("date-desc,priority-desc"), ["mid2 next week high", "quiz tomorrow high", "mid1 tomorrow low", "undated high", "undated medium"]);
  assert.deepEqual(run("date-asc,priority-asc"), ["mid1 tomorrow low", "quiz tomorrow high", "mid2 next week high", "undated medium", "undated high"]);
  assert.deepEqual(run("priority-desc,date-asc"), ["quiz tomorrow high", "mid2 next week high", "mid1 tomorrow low", "undated high", "undated medium"]);
  assert.deepEqual(run("priority-desc,date-desc"), ["mid2 next week high", "quiz tomorrow high", "mid1 tomorrow low", "undated high", "undated medium"]);
  assert.deepEqual(run("priority-asc,date-asc"), ["mid1 tomorrow low", "quiz tomorrow high", "mid2 next week high", "undated medium", "undated high"]);
});

test("sort: an exam that's over goes below upcoming ones (but above undated), whatever the sort", () => {
  const over = block("mid0 yesterday high", "high", "2026-12-01T10:00");
  for (const v of ["date-asc,priority-desc", "priority-desc,date-asc", "date-desc,priority-asc"]) {
    const order = names(sortBlocks([over, ...all], parseSort(v), NOW));
    assert.equal(order.indexOf("mid0 yesterday high"), 3, v);
  }
});

test("sort: ties fall back to the order blocks were made", () => {
  const a = block("a", "low", null, "2026-12-01T00:00");
  const b = block("b", "low", null, "2026-12-01T01:00");
  assert.deepEqual(names(sortBlocks([b, a], DEFAULT_SORT, NOW)), ["a", "b"]);
});

test("sort setting round-trips and bad values fall back to the default", () => {
  for (const v of ["date-asc,priority-desc", "priority-asc,date-desc"]) assert.equal(formatSort(parseSort(v)), v);
  for (const v of [null, "", "date-asc,date-desc", "date-up,priority-desc", "drop table"]) assert.deepEqual(parseSort(v), DEFAULT_SORT);
});

test("badge: TODAY and TOMORROW follow Amman calendar days, OVER once it starts", () => {
  const now = at("2026-12-02T23:30");
  assert.equal(examBadge(at("2026-12-02T23:50"), now), "today");
  assert.equal(examBadge(at("2026-12-03T00:10"), now), "tomorrow"); // 40 minutes away, but tomorrow in Amman
  assert.equal(examBadge(at("2026-12-03T23:59"), now), "tomorrow");
  assert.equal(examBadge(at("2026-12-04T00:00"), now), null);
  assert.equal(examBadge(at("2026-12-02T23:00"), now), "over");
  assert.equal(examBadge(null, now), null);
  assert.equal(examCountdown(at("2026-12-09T10:00"), now), "in 7 days");
  assert.equal(examCountdown(at("2026-12-03T10:00"), now), "tomorrow");
});

test("time left counts open tasks' estimates and says how many have none", () => {
  const r = timeLeft([
    { status: "todo", estimateMin: 90 },
    { status: "doing", estimateMin: 30 },
    { status: "todo", estimateMin: null },
    { status: "done", estimateMin: 600 },
    { status: "done", estimateMin: null },
  ]);
  assert.deepEqual(r, { open: 3, done: 2, minutes: 120, unestimated: 1 });
});

test("reminder: 09:00 Amman the day before, for two hours, and never after the exam", () => {
  const exam = at("2026-12-10T10:00");
  assert.equal(reminderAt(exam).toISOString(), at("2026-12-09T09:00").toISOString());
  assert.equal(reminderDue(exam, at("2026-12-09T08:59")), false);
  assert.equal(reminderDue(exam, at("2026-12-09T09:00")), true);
  assert.equal(reminderDue(exam, at("2026-12-09T10:59")), true);
  assert.equal(reminderDue(exam, at("2026-12-09T11:00")), false); // set or moved too late: no reminder
  // An exam just after midnight: the reminder is still the morning before.
  assert.equal(reminderAt(at("2026-12-10T00:30")).toISOString(), at("2026-12-09T09:00").toISOString());
});

test("links: Name | url or a bare url, http(s) only", () => {
  assert.deepEqual(parseLinks("Lecture 3 | https://youtu.be/x\n\n  https://example.com/a  \nA | B | http://x.io"), {
    links: ["Lecture 3 | https://youtu.be/x", "https://example.com/a", "A | B | http://x.io"],
  });
  for (const bad of ["javascript:alert(1)", "Name | data:text/html,hi", "ftp://x", "just words", "Name | "]) assert.ok("error" in parseLinks(bad), bad);
  assert.ok("error" in parseLinks(Array.from({ length: 21 }, (_, i) => `https://x.io/${i}`).join("\n")));
  assert.ok("error" in parseLinks(`https://x.io/${"a".repeat(2000)}`));
  assert.equal(linkLabel("Lecture 3 | https://youtu.be/x"), "Lecture 3");
  assert.equal(linkLabel("https://www.youtube.com/watch?v=1"), "www.youtube.com");
});

test("estimate: minutes or hours, within 1 to 6000 minutes", () => {
  assert.equal(parseEstimate(""), null);
  assert.equal(parseEstimate("90"), 90);
  assert.equal(parseEstimate("45m"), 45);
  assert.equal(parseEstimate("2h"), 120);
  assert.equal(parseEstimate("1h 30m"), 90);
  assert.equal(parseEstimate("1.5h"), 90);
  for (const bad of ["0", "abc", "h", "-5", "6001", "1h 30x"]) assert.equal(parseEstimate(bad), undefined, bad);
});
