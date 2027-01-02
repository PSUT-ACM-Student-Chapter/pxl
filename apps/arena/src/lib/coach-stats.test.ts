import assert from "node:assert/strict";
import test from "node:test";
import { activity, assignmentState, blockProblem, byBlock, blockReport, blockState, assignmentSummary, computeCoachLoads, contestRulesProblem, DEFAULT_COACH_CAPACITY_CONFIG, formatLoadBreakdown, goalProgress, HARD_MAX_CAPACITY, normalizeCoachCapacityConfig, parseProblem, RULE_NAMES, treeRoots, weakTopics, wouldCycle, parseProblemList, submissionRow, failingTest, contestsTaken, peakBefore, ruleResult, decidingProblems, ruleDeadline, type ContestTaken, traineeFlags, sortTrainees, type TraineeRow, roadmap, hintState, submissionUrl, assignmentUrl, frameWindow, frameNumbers, chartRows, type ChartItem, sessionCheck, sessionTotal, solveTimeByRating, traineeNeighbors, traineeHref, classifyContestType, matchesLetterTarget, ruleConformance, conformanceByDivision, upsolveByLetter, type EvaluatedRuleContest, isLink, parseAssignment } from "./coach-stats";

test("wouldCycle: no coaching yourself or anyone above you", () => {
  // a coaches b, b coaches c.
  const coachOf = new Map([
    ["b", "a"],
    ["c", "b"],
  ]);
  assert.equal(wouldCycle(coachOf, "a", "a"), true);
  assert.equal(wouldCycle(coachOf, "c", "b"), true);
  assert.equal(wouldCycle(coachOf, "c", "a"), true);
  assert.equal(wouldCycle(coachOf, "a", "c"), false);
  assert.equal(wouldCycle(coachOf, "c", "d"), false);
  assert.equal(wouldCycle(coachOf, "d", "a"), false);
});

test("wouldCycle: stops on a loop already in the data", () => {
  const coachOf = new Map([
    ["x", "y"],
    ["y", "x"],
  ]);
  assert.equal(wouldCycle(coachOf, "x", "z"), false);
});

test("weakTopics: the worst critical or practice topics, at most 3", () => {
  const at = new Date("2026-01-01");
  const solves = (tag: string, solo: number, helped: number) => [
    ...Array.from({ length: solo }, () => ({ rating: 1200, tags: [tag], help: false, solvedAt: at })),
    ...Array.from({ length: helped }, () => ({ rating: 1300, tags: [tag], help: true, solvedAt: at })),
  ];
  const list = [...solves("dp", 1, 4), ...solves("graphs", 2, 2), ...solves("math", 5, 0), ...solves("trees", 3, 2), ...solves("greedy", 0, 2), ...solves("strings", 2, 3)];
  // greedy has too few to judge; math is strong.
  assert.deepEqual(weakTopics(list), ["dp", "strings", "graphs"]);
  assert.deepEqual(weakTopics([]), []);
});

test("treeRoots: coaches nobody coaches, with their trainees below", () => {
  const pairs = [
    { coachId: "a", traineeId: "b" },
    { coachId: "b", traineeId: "c" },
    { coachId: "x", traineeId: "y" },
  ];
  const { roots, trainees } = treeRoots(pairs);
  assert.deepEqual(roots, ["a", "x"]);
  assert.deepEqual(trainees.get("a"), ["b"]);
  assert.deepEqual(trainees.get("b"), ["c"]);
  assert.equal(trainees.get("c"), undefined);
});

test("parseProblem: IDs, problemset, contest, gym links, and 'Name | link or ID'", () => {
  assert.deepEqual(parseProblem("1950A"), { key: "1950-A", contestId: 1950, index: "A", gym: false, group: null, name: null });
  assert.equal(parseProblem(" 1950 c2 ")?.key, "1950-C2");
  assert.equal(parseProblem("1950-B")?.key, "1950-B");
  assert.equal(parseProblem("1950/B")?.key, "1950-B");
  assert.equal(parseProblem("https://codeforces.com/problemset/problem/1950/D")?.key, "1950-D");
  assert.equal(parseProblem("codeforces.com/contest/1950/problem/E?locale=en")?.key, "1950-E");
  assert.equal(parseProblem("https://m1.codeforces.com/contest/1950/problem/F1")?.key, "1950-F1");
  assert.deepEqual(parseProblem("https://codeforces.com/gym/104114/problem/K"), { key: "104114-K", contestId: 104114, index: "K", gym: true, group: null, name: null });
  assert.deepEqual(parseProblem("Problem name | https://codeforces.com/contest/2287/problem/C"), {
    key: "2287-C",
    contestId: 2287,
    index: "C",
    gym: false,
    group: null,
    name: "Problem name",
  });
  assert.deepEqual(parseProblem("A | B | 104114K"), { key: "104114-K", contestId: 104114, index: "K", gym: true, group: null, name: "A | B" });
  assert.equal(parseProblem("Problem name | not-a-link"), null);
  assert.equal(parseProblem("https://codeforces.com/contest/1950"), null);
  assert.equal(parseProblem("https://example.com/problemset/problem/1950/A"), null);
  assert.equal(parseProblem("hello"), null);
  assert.equal(parseProblem(""), null);
});

test("parseProblem: group links keep the group code (any scheme, mirror, query or hash)", () => {
  assert.deepEqual(parseProblem("https://codeforces.com/group/MWSDmqGsZm/contest/512345/problem/A"), { key: "512345-A", contestId: 512345, index: "A", gym: true, group: "MWSDmqGsZm", name: null });
  assert.deepEqual(parseProblem("Group Problem | https://codeforces.com/group/MWSDmqGsZm/contest/512345/problem/A"), { key: "512345-A", contestId: 512345, index: "A", gym: true, group: "MWSDmqGsZm", name: "Group Problem" });
  assert.equal(parseProblem("codeforces.com/group/MWSDmqGsZm/contest/512345/problem/c2")?.key, "512345-C2");
  assert.equal(parseProblem("https://m1.codeforces.com/group/MWSDmqGsZm/contest/512345/problem/B?locale=en")?.group, "MWSDmqGsZm");
  assert.equal(parseProblem("https://codeforces.com/group/MWSDmqGsZm/contest/512345/problem/B#statement")?.key, "512345-B");
  assert.equal(parseProblem("https://codeforces.com/group/a_b-C9/contest/512345/problem/D")?.group, "a_b-C9");
  assert.equal(parseProblem("https://codeforces.com/group/MWSDmqGsZm/contest/512345"), null);
  assert.equal(parseProblem("https://codeforces.com/group/MWSDmqGsZm"), null);
});

test("assignmentUrl: group problems open under their group, others like cf.problemUrl", () => {
  assert.equal(assignmentUrl({ problemKey: "512345-A", groupCode: "MWSDmqGsZm" }), "https://codeforces.com/group/MWSDmqGsZm/contest/512345/problem/A");
  assert.equal(assignmentUrl({ problemKey: "104114-K", groupCode: null }), "https://codeforces.com/gym/104114/problem/K");
  assert.equal(assignmentUrl({ problemKey: "1950-C2", groupCode: null }), "https://codeforces.com/problemset/problem/1950/C2");
});

test("parseAssignment: problems as parseProblem reads them, any other http(s) link as itself, never plain text", () => {
  const p = parseAssignment("https://codeforces.com/contest/2292/problem/D");
  assert.deepEqual([p?.key, p?.typedId, p?.label], ["2292-D", false, "2292D"], "a Codeforces link keeps its problem key");
  assert.equal(parseAssignment("codeforces.com/contest/2292/problem/D")?.typedId, false);
  for (const id of ["2292D", " 2292 d ", "2292/D", "Name | 2292-D"]) assert.deepEqual([parseAssignment(id)?.key, parseAssignment(id)?.typedId], ["2292-D", true], id);
  const named = parseAssignment("Frogs | https://atcoder.jp/contests/dp/tasks/dp_a");
  assert.deepEqual([named?.key, named?.name, named?.label], ["https://atcoder.jp/contests/dp/tasks/dp_a", "Frogs", "Frogs"]);
  assert.deepEqual([parseAssignment("https://cses.fi/problemset/task/1640")?.name, parseAssignment("https://cses.fi/problemset/task/1640")?.fallbackName], [null, "cses.fi · 1640"]);
  assert.equal(parseAssignment("https://codeforces.com/contest/1950")?.key, "https://codeforces.com/contest/1950", "a contest page is only a link");
  for (const bad of ["hello", "A1950", "", "Name |", "javascript:alert(1)", "ftp://example.com/a", "https://", "https://example.com/a b", `https://example.com/${"a".repeat(300)}`]) assert.equal(parseAssignment(bad), null, bad.slice(0, 40));
});

test("a plain link opens as itself; problem keys aren't links", () => {
  const url = "https://atcoder.jp/contests/abc-300/tasks/a";
  assert.equal(isLink(url), true);
  assert.equal(isLink("1950-A"), false);
  assert.equal(assignmentUrl({ problemKey: url, groupCode: null }), url);
});

test("parseProblemList: plain links keep their commas, and still separate from what's around them", () => {
  const keys = (text: string) => parseProblemList(text).map((x) => x.problem?.key ?? null);
  assert.deepEqual(keys("https://example.com/a,b;c"), ["https://example.com/a,b;c"]);
  assert.deepEqual(keys("1950A https://example.com/a,b, 1950B"), ["1950-A", "https://example.com/a,b", "1950-B"]);
  assert.deepEqual(keys("https://example.com/a,https://example.com/b https://example.com/a"), ["https://example.com/a", "https://example.com/b"], "no repeats");
  assert.deepEqual(keys("https://codeforces.com/contest/1950/problem/A,1950B"), ["1950-A", "1950-B"], "as before");
  assert.deepEqual(keys("1950A,1950 B;nope"), ["1950-A", "1950-B", null]);
  assert.deepEqual(keys("Read this, then solve | https://example.com/a,b"), ["https://example.com/a,b"]);
});

test("parseProblemList: a group link mixed with an ID and a gym link", () => {
  const list = parseProblemList("1950A, https://codeforces.com/group/MWSDmqGsZm/contest/512345/problem/A\nhttps://codeforces.com/gym/104114/problem/K");
  assert.deepEqual(list.map((x) => [x.problem?.key, x.problem?.group]), [["1950-A", null], ["512345-A", "MWSDmqGsZm"], ["104114-K", null]]);
});

test("assignmentState: done once solved (even before it was assigned), else overdue past the due time", () => {
  const now = new Date("2026-11-14T12:00:00Z");
  const past = new Date("2026-11-10T00:00:00Z");
  const later = new Date("2026-11-20T00:00:00Z");
  assert.equal(assignmentState({ dueAt: null, solvedAt: new Date("2025-01-01") }, now), "done");
  assert.equal(assignmentState({ dueAt: past, solvedAt: new Date("2026-11-12") }, now), "done");
  assert.equal(assignmentState({ dueAt: past, solvedAt: null }, now), "overdue");
  assert.equal(assignmentState({ dueAt: later, solvedAt: null }, now), "open");
  assert.equal(assignmentState({ dueAt: null, solvedAt: null }, now), "open");
});

test("assignmentSummary: counts each state", () => {
  const now = new Date("2026-11-14T12:00:00Z");
  const list = [
    { dueAt: null, solvedAt: now },
    { dueAt: new Date("2026-11-01"), solvedAt: null },
    { dueAt: null, solvedAt: null },
    { dueAt: null, solvedAt: null },
  ];
  assert.deepEqual(assignmentSummary(list, now), { total: 4, done: 1, open: 2, overdue: 1 });
  assert.deepEqual(assignmentSummary([], now), { total: 0, done: 0, open: 0, overdue: 0 });
});

test("goalProgress: rating from the rating when it was set, solves since then, custom ticked by hand", () => {
  const none = { ratingThen: null, ratingNow: null, solvesSince: 0 };
  const rating = { kind: "rating" as const, target: 1600, doneAt: null };
  assert.deepEqual(goalProgress(rating, { ratingThen: 1200, ratingNow: 1400, solvesSince: 0 }), { done: false, from: 1200, now: 1400, target: 1600, fraction: 0.5 });
  assert.deepEqual(goalProgress(rating, { ratingThen: 1200, ratingNow: 1100, solvesSince: 0 }).fraction, 0, "a drop isn't negative");
  assert.equal(goalProgress(rating, { ratingThen: 1200, ratingNow: 1650, solvesSince: 0 }).done, true);
  assert.equal(goalProgress(rating, { ratingThen: 1200, ratingNow: 1650, solvesSince: 0 }).fraction, 1);
  assert.deepEqual(goalProgress(rating, { ratingThen: null, ratingNow: 1300, solvesSince: 0 }).from, 1300, "no history: from today's rating");
  assert.deepEqual(goalProgress(rating, none), { done: false, from: 0, now: 0, target: 1600, fraction: 0 }, "unrated");
  assert.equal(goalProgress(rating, { ratingThen: 1700, ratingNow: 1700, solvesSince: 0 }).done, true, "already there");
  assert.equal(goalProgress(rating, { ratingThen: 1700, ratingNow: 1500, solvesSince: 0 }).fraction, 0, "set above the target, then dropped below it");

  const solves = { kind: "solves" as const, target: 20, doneAt: null };
  assert.deepEqual(goalProgress(solves, { ...none, solvesSince: 5 }), { done: false, from: 0, now: 5, target: 20, fraction: 0.25 });
  assert.equal(goalProgress(solves, { ...none, solvesSince: 25 }).done, true);

  const tle = { kind: "tle" as const, target: 62, doneAt: null };
  assert.deepEqual(goalProgress(tle, { ...none, tleSolved: 31 }), { done: false, from: 0, now: 31, target: 62, fraction: 0.5 });
  assert.deepEqual(goalProgress(tle, { ...none, tleSolved: 62 }), { done: true, from: 0, now: 62, target: 62, fraction: 1 });
  assert.equal(goalProgress({ kind: "tle", target: 20, doneAt: null }, { ...none, tleSolved: 25 }).done, true);

  assert.equal(goalProgress({ kind: "custom", target: null, doneAt: null }, none).done, false);
  assert.deepEqual(goalProgress({ kind: "custom", target: null, doneAt: new Date() }, none), { done: true, from: 0, now: 1, target: 1, fraction: 1 });
});

test("activity: Amman weeks and months, days since the last solve", () => {
  // Saturday 14 Nov 2026, 12:00 Amman (UTC+3); the week started Sunday 8 Nov.
  const now = new Date("2026-11-14T09:00:00Z");
  const s = (at: string, rating: number | null, help: boolean | null = null) => ({ solvedAt: new Date(at), rating, help });
  const list = [
    s("2026-11-07T21:30:00Z", 1200, true), // Sunday 8 Nov 00:30 in Amman: this week, not last
    s("2026-11-10T10:00:00Z", 1400),
    s("2026-11-01T10:00:00Z", 1000, false),
    s("2026-10-15T10:00:00Z", null),
    s("2026-01-10T10:00:00Z", 2000, true), // over 90 days ago, and before the 6 months
  ];
  const a = activity(list, now);
  assert.equal(a.weeks.length, 12);
  assert.deepEqual(a.weeks.at(-1), { week: "2026-11-08", count: 2 });
  assert.deepEqual(a.weeks.at(-2), { week: "2026-11-01", count: 1 });
  assert.equal(a.months.length, 6);
  assert.deepEqual(a.months.map((m) => m.month), ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
  assert.deepEqual(a.months.at(-1), { month: "2026-11", count: 3, avg: 1200 });
  assert.deepEqual(a.months.at(-2), { month: "2026-10", count: 1, avg: null }, "unrated solves count but have no rating");
  assert.equal(a.daysSinceLast, 4);
  assert.equal(a.perDay.get("2026-11-08"), 1);
  assert.deepEqual(a.ratingPerDay.get("2026-11-08"), { count: 1, maxRating: 1200 });
  assert.deepEqual(a.ratingPerDay.get("2026-10-15"), { count: 1, maxRating: null });
  assert.equal(a.buckets.get(1400), 1);
  assert.equal(a.unrated, 1);

  const none = activity([], now);
  assert.equal(none.daysSinceLast, null);
  assert.equal(none.ratingPerDay.size, 0);
});

test("blockState: upcoming before its first day, active through its last day, past after", () => {
  const b = { startsOn: "2026-11-01", endsOn: "2026-11-14" };
  assert.equal(blockState(b, "2026-10-31"), "upcoming");
  assert.equal(blockState(b, "2026-11-01"), "active");
  assert.equal(blockState(b, "2026-11-14"), "active");
  assert.equal(blockState(b, "2026-11-15"), "past");
});

test("blockProblem: flexible lengths (1 to 365 days), real dates, overlapping blocks allowed", () => {
  const others = [{ id: "a", name: "Constructive & Heavy Implementation", startsOn: "2026-11-01", endsOn: "2026-11-14" }];
  assert.equal(blockProblem({ startsOn: "2026-11-15", endsOn: "2026-11-28" }, others), null, "14 days, right after");
  assert.equal(blockProblem({ startsOn: "2026-11-15", endsOn: "2026-11-21" }, others), null, "7-day sprint allowed");
  assert.equal(blockProblem({ startsOn: "2026-11-15", endsOn: "2026-11-15" }, others), null, "1-day block allowed");
  assert.equal(blockProblem({ startsOn: "2026-11-15", endsOn: "2027-01-15" }, others), null, "2-month block allowed");
  assert.equal(blockProblem({ startsOn: "2026-11-05", endsOn: "2026-11-20" }, others), null, "overlapping another block is allowed");
  assert.equal(blockProblem({ id: "a", startsOn: "2026-11-02", endsOn: "2026-11-16" }, others), null, "re-dating a block works");
  assert.match(blockProblem({ startsOn: "2026-11-15", endsOn: "2026-11-14" }, others)!, /on or after/);
  assert.match(blockProblem({ startsOn: "2026-01-01", endsOn: "2027-01-02" }, others)!, /up to 365 days/);
  assert.match(blockProblem({ startsOn: "2026-02-30", endsOn: "2026-03-20" }, others)!, /start and an end/);
  assert.match(blockProblem({ startsOn: "", endsOn: "2026-03-20" }, others)!, /start and an end/);
});

test("blockReport: the block's set, its solves and rating move, against the same length just before", () => {
  const b = { startsOn: "2026-11-01", endsOn: "2026-11-14" };
  const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+03:00`);
  const r = blockReport(b, at("2026-11-20"), {
    set: [{ solvedAt: at("2026-11-03") }, { solvedAt: at("2026-10-01") }, { solvedAt: null }],
    solves: [
      { solvedAt: at("2026-11-02"), rating: 1400 },
      { solvedAt: at("2026-11-14", 23), rating: 1600 },
      { solvedAt: at("2026-11-15", 1), rating: 2000 }, // after the block
      { solvedAt: at("2026-10-20"), rating: 1200 },
      { solvedAt: at("2026-10-25"), rating: null },
      { solvedAt: at("2026-10-10"), rating: 900 }, // before the period before
    ],
    history: [
      { at: at("2026-10-15"), newRating: 1300 },
      { at: at("2026-10-28"), newRating: 1350 },
      { at: at("2026-11-10"), newRating: 1420 },
    ],
  });
  assert.deepEqual(r, {
    done: 2,
    total: 3,
    final: true,
    during: { solves: 2, avg: 1500, ratingChange: 70 },
    before: { solves: 2, avg: 1200, ratingChange: 50 },
  });
});

test("blockReport: an active block compares its days so far; no rating yet means no rating change", () => {
  const b = { startsOn: "2026-11-01", endsOn: "2026-11-14" };
  const r = blockReport(b, new Date("2026-11-04T22:00:00Z"), { set: [], solves: [{ solvedAt: new Date("2026-10-30T10:00:00Z"), rating: 1000 }], history: [] });
  assert.equal(r.final, false);
  assert.deepEqual(r.during, { solves: 0, avg: null, ratingChange: null });
  assert.deepEqual(r.before, { solves: 1, avg: 1000, ratingChange: null }, "the 4 days before");
});

test("submissionUrl: contest, gym and group submissions; none without an id", () => {
  assert.equal(submissionUrl("1950-B", 255000000), "https://codeforces.com/contest/1950/submission/255000000");
  assert.equal(submissionUrl("104000-C", 7), "https://codeforces.com/gym/104000/submission/7");
  assert.equal(submissionUrl("599990-A", 7, "MWSDmqGsZm"), "https://codeforces.com/group/MWSDmqGsZm/contest/599990/submission/7");
  assert.equal(submissionUrl("1950-B", null), null);
  assert.equal(submissionUrl("1950-B", 0), null);
});

test("parseProblemList: IDs or links by line, comma or space; says which didn't parse; no repeats", () => {
  const r = parseProblemList("1950A, 1950 B\nhttps://codeforces.com/contest/1950/problem/C 1950A nonsense\n\n2000/E");
  assert.deepEqual(r.map((x) => x.problem?.key ?? `bad:${x.input}`), ["1950-A", "1950-B", "1950-C", "bad:nonsense", "2000-E"]);
});

test("parseProblemList: 'Name | link or ID' lines keep spaces, commas and earlier pipes in the name", () => {
  const r = parseProblemList([
    "Problem name | https://codeforces.com/contest/2287/problem/C",
    "A, B, and C | https://codeforces.com/gym/104114/problem/K",
    "Left | Right | 1950A",
    "Duplicate | 2287C",
    "Broken | not-a-link",
  ].join("\n"));
  assert.deepEqual(
    r.map((x) => (x.problem ? [x.problem.key, x.problem.name] : [`bad:${x.input}`, null])),
    [
      ["2287-C", "Problem name"],
      ["104114-K", "A, B, and C"],
      ["1950-A", "Left | Right"],
      ["bad:Broken | not-a-link", null],
    ],
  );
});

test("byBlock: the active block first, then upcoming ones, then past ones newest first, then no block", () => {
  const blocks = [
    { id: "jan", startsOn: "2026-01-01", endsOn: "2026-01-14" },
    { id: "feb", startsOn: "2026-02-01", endsOn: "2026-02-14" },
    { id: "mar", startsOn: "2026-03-01", endsOn: "2026-03-14" },
    { id: "apr", startsOn: "2026-04-01", endsOn: "2026-04-14" },
    { id: "may", startsOn: "2026-05-01", endsOn: "2026-05-14" },
  ];
  const items = [{ n: 1, blockId: "jan" }, { n: 2, blockId: null }, { n: 3, blockId: "mar" }, { n: 4, blockId: "feb" }, { n: 5, blockId: "jan" }];
  const groups = byBlock(items, blocks, "2026-03-05");
  assert.deepEqual(
    groups.map((g) => [g.block?.id ?? "none", g.state, g.items.map((i) => i.n)]),
    [["mar", "active", [3]], ["apr", "upcoming", []], ["may", "upcoming", []], ["feb", "past", [4]], ["jan", "past", [1, 5]], ["none", null, [2]]],
  );
  assert.deepEqual(byBlock(items, [], "2026-03-05").map((g) => g.block), [null], "no blocks: one list, as before");
  assert.deepEqual(byBlock([], blocks.slice(0, 1), "2026-03-05").map((g) => g.block?.id ?? "none"), ["jan"], "no empty no-block group");
});

test("submissionRow: judged submissions only; relative time only when it was a contest participation", () => {
  const sub = (o: object) => ({
    id: 9, contestId: 1950, creationTimeSeconds: 1_700_000_000, relativeTimeSeconds: 600, passedTestCount: 4, verdict: "WRONG_ANSWER",
    problem: { contestId: 1950, index: "B", name: "B", type: "PROGRAMMING", tags: [] },
    author: { participantType: "CONTESTANT", members: [{ handle: "x" }] },
    ...o,
  });
  assert.deepEqual(submissionRow("u", sub({})), {
    submissionId: 9, userId: "u", contestId: 1950, problemKey: "1950-B", verdict: "WRONG_ANSWER", passedTests: 4,
    participantType: "CONTESTANT", relativeSec: 600, at: new Date(1_700_000_000_000),
  });
  assert.equal(submissionRow("u", sub({ author: { participantType: "VIRTUAL", members: [] } }))?.relativeSec, 600);
  assert.equal(submissionRow("u", sub({ relativeTimeSeconds: 2147483647, author: { participantType: "PRACTICE", members: [] } }))?.relativeSec, null);
  assert.equal(submissionRow("u", sub({ verdict: "TESTING" })), null, "not judged yet");
  assert.equal(submissionRow("u", sub({ verdict: undefined })), null, "in queue");
  assert.equal(submissionRow("u", sub({ problem: { index: "A", name: "A", type: "PROGRAMMING", tags: [] } })), null, "no contest");
});

test("failingTest: the first test it failed, only for verdicts a test rejected", () => {
  assert.equal(failingTest("WRONG_ANSWER", 4), 5);
  assert.equal(failingTest("TIME_LIMIT_EXCEEDED", 0), 1);
  assert.equal(failingTest("OK", 40), null);
  assert.equal(failingTest("COMPILATION_ERROR", 0), null);
  assert.equal(failingTest("SKIPPED", 12), null);
});

test("contestsTaken: live contests only (contestant or out of competition), started since the rule was on", () => {
  const at = (s: string) => new Date(s);
  const contests = [
    { id: 1, startsAt: at("2026-11-01T14:35:00Z"), durationSec: 7200 },
    { id: 2, startsAt: at("2026-11-05T14:35:00Z"), durationSec: 7200 },
    { id: 3, startsAt: at("2026-11-08T14:35:00Z"), durationSec: 9000 },
    { id: 4, startsAt: at("2026-11-09T14:35:00Z"), durationSec: 7200 },
  ];
  const subs = [
    { contestId: 1, problemKey: "1-A", participantType: "CONTESTANT" }, // before the rule
    { contestId: 2, problemKey: "2-B", participantType: "VIRTUAL" },
    { contestId: 3, problemKey: "3-A", participantType: "OUT_OF_COMPETITION" },
    { contestId: 3, problemKey: "3-C", participantType: "PRACTICE" }, // after the contest: not tried during it
    { contestId: 4, problemKey: "4-A", participantType: "CONTESTANT" },
    { contestId: 5, problemKey: "5-A", participantType: "CONTESTANT" }, // contest we don't know
  ];
  const problems = [
    { key: "3-A", contestId: 3, rating: 1200 },
    { key: "3-B", contestId: 3, rating: null },
    { key: "3-C", contestId: 3, rating: 1900 },
    { key: "4-A", contestId: 4, rating: 800 },
  ];
  const solves = [
    { problemKey: "3-A", solvedAt: at("2026-11-08T15:00:00Z") },
    { problemKey: "3-C", solvedAt: at("2026-11-10T10:00:00Z") },
  ];
  const taken = contestsTaken({ subs, contests, problems, solves }, at("2026-11-03T00:00:00Z"));
  assert.deepEqual(taken.map((c) => c.contestId), [3, 4], "virtual, practice-only and old contests don't count");
  assert.deepEqual(taken[0], {
    contestId: 3,
    startsAt: at("2026-11-08T14:35:00Z"),
    endsAt: at("2026-11-08T17:05:00Z"),
    problems: [
      { key: "3-A", rating: 1200, tried: true, solvedAt: at("2026-11-08T15:00:00Z") },
      { key: "3-B", rating: null, tried: false, solvedAt: null },
      { key: "3-C", rating: 1900, tried: false, solvedAt: at("2026-11-10T10:00:00Z") },
    ],
  });
  assert.deepEqual(contestsTaken({ subs, contests, problems, solves }, at("2026-11-08T14:35:00Z")).map((c) => c.contestId), [3, 4], "a contest starting the moment it's switched on counts");
});

test("peakBefore: the highest rating before the contest started; 800 if unrated then", () => {
  const history = [
    { at: new Date("2026-01-01T00:00:00Z"), newRating: 1400 },
    { at: new Date("2026-02-01T00:00:00Z"), newRating: 1300 },
    { at: new Date("2026-03-01T00:00:00Z"), newRating: 1600 },
  ];
  assert.equal(peakBefore(history, new Date("2026-02-15T00:00:00Z")), 1400, "the peak, not the latest");
  assert.equal(peakBefore(history, new Date("2026-03-01T00:00:00Z")), 1400, "a change at the start itself is from later");
  assert.equal(peakBefore(history, new Date("2025-12-01T00:00:00Z")), 800);
  assert.equal(peakBefore([], new Date("2026-02-15T00:00:00Z")), 800);
  assert.equal(peakBefore([{ at: new Date("2026-01-01T00:00:00Z"), newRating: 500 }], new Date("2026-02-15T00:00:00Z")), 800, "a low first rating never lowers the bar");
});

const DAY = 86400_000;
const ended = new Date("2026-11-08T17:05:00Z");
const after = (days: number) => new Date(ended.getTime() + days * DAY);
const contest = (problems: Partial<ContestTaken["problems"][number]>[]): ContestTaken => ({
  contestId: 3,
  startsAt: new Date(ended.getTime() - 2 * 3600_000),
  endsAt: ended,
  problems: problems.map((p, i) => ({ key: `3-${"ABCDEF"[i]}`, rating: 1500, tried: false, solvedAt: null, ...p })),
});

test("ruleResult, stretch: enough problems at peak + offset solved in time; OPEN until the deadline", () => {
  const stretch = { rule: "stretch" as const, count: 1, offset: 100, days: 7 };
  const hard = (solvedAt: Date | null) => contest([{ rating: 1500, solvedAt }, { rating: 1400, solvedAt: after(0) }]);
  assert.equal(ruleResult(stretch, hard(after(3)), 1400, after(4)), "pass");
  assert.equal(ruleResult(stretch, hard(after(-0.05)), 1400, ended), "pass", "solved during the contest");
  assert.equal(ruleResult(stretch, hard(null), 1400, after(6)), "open");
  assert.equal(ruleResult(stretch, hard(null), 1400, after(7)), "fail", "the window ended");
  assert.equal(ruleResult(stretch, hard(after(8)), 1400, after(9)), "fail", "solved too late");
  assert.equal(ruleResult(stretch, contest([{ rating: 1500, solvedAt: after(3) }, { rating: 1600 }]), 1450, after(9)), "fail", "below this peak's bar: the 1600 was the one to solve");
  assert.equal(ruleResult(stretch, hard(after(3)), 1450, after(9)), "none", "nothing in it reaches the bar: not judged");
  assert.equal(ruleResult({ ...stretch, count: 2 }, hard(null), 1400, after(1)), "none", "fewer problems reach the bar than it asks for");
  assert.equal(ruleResult(stretch, contest([{ rating: 1400 }, { rating: null }]), 1400, after(1)), "open", "an unrated problem may still reach it");
  assert.equal(ruleResult(stretch, contest([{ rating: 1400 }, { rating: null }]), 1400, after(7)), "none", "still unrated when the window closes: ignored, so nothing reaches it");
  assert.equal(ruleResult({ ...stretch, count: 2 }, contest([{ rating: 1600, solvedAt: after(1) }, { rating: 1500, solvedAt: after(2) }]), 1400, after(2)), "pass");
  assert.equal(ruleResult({ ...stretch, count: 2 }, contest([{ rating: 1600, solvedAt: after(1) }, { rating: 1700 }, { rating: null, solvedAt: after(2) }]), 1400, after(8)), "fail", "an unrated problem doesn't count");
});

test("ruleResult, minimum: every problem tried during the contest up to peak + offset solved in time", () => {
  const minimum = { rule: "minimum" as const, count: 1, offset: 0, days: 7 };
  const easy = (solvedAt: Date | null) => contest([{ rating: 1200, tried: true, solvedAt }, { rating: 1300, tried: false }, { rating: 1900, tried: true }]);
  assert.equal(ruleResult(minimum, easy(after(2)), 1400, after(3)), "pass", "not tried, or above the bar: doesn't matter");
  assert.equal(ruleResult(minimum, easy(null), 1400, after(3)), "open");
  assert.equal(ruleResult(minimum, easy(null), 1400, after(7)), "fail");
  assert.equal(ruleResult(minimum, easy(after(7.5)), 1400, after(8)), "fail", "solved too late");
  assert.equal(ruleResult(minimum, contest([{ rating: null, tried: true }]), 1400, after(8)), "pass", "an unrated problem doesn't count");
  assert.equal(ruleResult(minimum, contest([{ rating: null, tried: true }, { rating: 1200, tried: true, solvedAt: after(0) }]), 1400, after(0.5)), "open", "not rated yet: its rating may still bring it in");
  assert.equal(ruleResult({ ...minimum, offset: -300 }, easy(null), 1400, after(8)), "pass", "1200 is above 1400 − 300");
});

test("decidingProblems and ruleDeadline: what the RULES tab lists for a contest", () => {
  const c = contest([
    { rating: 1200, tried: true, solvedAt: after(1) },
    { rating: 1500, tried: true },
    { rating: 1700 },
    { rating: null, tried: true },
    { rating: null },
  ]);
  const keys = (rule: "stretch" | "minimum", offset: number) => decidingProblems({ rule, count: 1, offset, days: 7 }, c, 1400).map((p) => p.key);
  assert.deepEqual(keys("stretch", 100), ["3-B", "3-C"], "rated at or above the bar, tried or not");
  assert.deepEqual(keys("minimum", 0), ["3-A", "3-D"], "tried, at or below the bar, and tried ones still unrated");
  assert.deepEqual(keys("minimum", 100), ["3-A", "3-B", "3-D"]);
  assert.deepEqual(ruleDeadline({ count: 1, offset: 0, days: 7 }, c), after(7));
});

test("classifyContestType: all Codeforces divisions, educational, div 1+2, global, and other", () => {
  assert.equal(classifyContestType("Educational Codeforces Round 181 (Rated for Div. 2)"), "edu");
  assert.equal(classifyContestType("Codeforces Global Round 27"), "global");
  assert.equal(classifyContestType("Codeforces Round 999 (Div. 1 + Div. 2)"), "div12");
  assert.equal(classifyContestType("Codeforces Round 999 (Div. 1 + 2)"), "div12");
  assert.equal(classifyContestType("Codeforces Round 1087 (Div. 1)"), "div1");
  assert.equal(classifyContestType("Codeforces Round 1087 (Div. 2)"), "div2");
  assert.equal(classifyContestType("Codeforces Round 1138 (Div. 3)"), "div3");
  assert.equal(classifyContestType("Codeforces Round 1140 (Div. 4)"), "div4");
  assert.equal(classifyContestType("Kotlin Heroes: Episode 11"), null);
});

test("matchesLetterTarget: upTo (A..target) and atLeast (target..H), includes easy split X1, skips hard split X2/X3", () => {
  assert.equal(matchesLetterTarget("2000-A", "C", "upTo"), true);
  assert.equal(matchesLetterTarget("2000-C", "C", "upTo"), true);
  assert.equal(matchesLetterTarget("2000-C1", "C", "upTo"), true, "easy split version counts");
  assert.equal(matchesLetterTarget("2000-C2", "C", "upTo"), false, "hard split version skipped");
  assert.equal(matchesLetterTarget("2000-B2", "C", "upTo"), false, "hard split version skipped even before target");
  assert.equal(matchesLetterTarget("2000-D", "C", "upTo"), false, "past target letter");
  assert.equal(matchesLetterTarget("2000-C", "D", "atLeast"), false, "before target letter");
  assert.equal(matchesLetterTarget("2000-D1", "D", "atLeast"), true, "at target easy split");
  assert.equal(matchesLetterTarget("2000-D2", "D", "atLeast"), false, "hard split skipped in atLeast too");
  assert.equal(matchesLetterTarget("2000-E", "D", "atLeast"), true, "past target letter");
});

test("ruleResult and decidingProblems, By Letter mode: minimum (A..target) and stretch (target..H) without waiting for ratings", () => {
  const minRule = { rule: "minimum" as const, count: 1, offset: 0, days: 7, targets: { div2: "C" as const, global: "B" as const } };
  const stretchRule = { rule: "stretch" as const, count: 1, offset: 0, days: 7, targets: { div2: "D" as const } };
  const mk = (name: string, probs: { key: string; solvedAt?: Date | null }[]): ContestTaken => ({
    contestId: 2000,
    name,
    startsAt: new Date(ended.getTime() - 7200_000),
    endsAt: ended,
    problems: probs.map((p) => ({ key: p.key, rating: null, tried: false, solvedAt: p.solvedAt ?? null })),
  });
  const div2 = mk("Codeforces Round 1000 (Div. 2)", [
    { key: "2000-A", solvedAt: after(-0.05) },
    { key: "2000-B", solvedAt: after(1) },
    { key: "2000-C1", solvedAt: after(2) },
    { key: "2000-C2", solvedAt: null },
    { key: "2000-D", solvedAt: after(3) },
    { key: "2000-E", solvedAt: null },
  ]);
  assert.deepEqual(decidingProblems(minRule, div2, 1400).map((p) => p.key), ["2000-A", "2000-B", "2000-C1"]);
  assert.equal(ruleResult(minRule, div2, 1400, after(2)), "pass", "minimum passes right away without ratings, ignoring C2 and D");
  assert.deepEqual(decidingProblems(stretchRule, div2, 1400).map((p) => p.key), ["2000-D", "2000-E"]);
  assert.equal(ruleResult(stretchRule, div2, 1400, after(3)), "pass", "stretch passes when at least count problem(s) at D+ solved");
  const missingC1 = mk("Codeforces Round 1000 (Div. 2)", [
    { key: "2000-A", solvedAt: after(-0.05) },
    { key: "2000-B", solvedAt: after(1) },
    { key: "2000-C1", solvedAt: null },
    { key: "2000-D", solvedAt: null },
  ]);
  assert.equal(ruleResult(minRule, missingC1, 1400, after(3)), "open");
  assert.equal(ruleResult(minRule, missingC1, 1400, after(7)), "fail");
  assert.equal(ruleResult(stretchRule, missingC1, 1400, after(7)), "fail");
  const div3 = mk("Codeforces Round 1001 (Div. 3)", [{ key: "2001-A", solvedAt: null }]);
  assert.equal(ruleResult(minRule, div3, 1400, after(10)), "none", "unconfigured division is not judged");
});

test("ruleConformance, conformanceByDivision, and upsolveByLetter: accurate stats and breakdowns", () => {
  const mk = (
    contestId: number,
    name: string,
    contestType: EvaluatedRuleContest["contestType"],
    targetLetter: EvaluatedRuleContest["targetLetter"],
    endsAt: Date,
    result: EvaluatedRuleContest["result"],
    problems: EvaluatedRuleContest["problems"],
  ): EvaluatedRuleContest => ({
    contestId,
    name,
    contestType,
    targetLetter,
    endsAt,
    deadline: new Date(endsAt.getTime() + 7 * 86400_000),
    result,
    problems,
  });

  const c1End = new Date("2026-04-01T18:00:00Z");
  const c2End = new Date("2026-04-05T18:00:00Z");
  const c3End = new Date("2026-04-10T18:00:00Z");
  const d = (base: Date, days: number) => new Date(base.getTime() + days * 86400_000);

  const list: EvaluatedRuleContest[] = [
    // Newest first, like ruleResults returns
    mk(3, "CF Round 3 (Div. 2)", "div2", "C", c3End, "open", [
      { key: "3-A", rating: 800, solvedAt: d(c3End, -0.05), inTime: true },
      { key: "3-B", rating: 1100, solvedAt: null, inTime: false },
    ]),
    mk(2, "CF Round 2 (Div. 2)", "div2", "C", c2End, "pass", [
      { key: "2-A", rating: 800, solvedAt: d(c2End, -0.05), inTime: true },
      { key: "2-B", rating: 1100, solvedAt: d(c2End, 2), inTime: true },
    ]),
    mk(1, "CF Global Round 1", "global", "B", c1End, "fail", [
      { key: "1-A", rating: 800, solvedAt: d(c1End, -0.05), inTime: true },
      { key: "1-B", rating: 1300, solvedAt: d(c1End, 9), inTime: false },
    ]),
  ];

  const conf = ruleConformance(list);
  assert.equal(conf.passed, 1);
  assert.equal(conf.failed, 1);
  assert.equal(conf.open, 1);
  assert.equal(conf.settled, 2);
  assert.equal(conf.rate, 0.5);
  assert.equal(conf.streak, 1, "open contest at end doesn't break streak");
  assert.equal(conf.avgTurnaroundDays, 2);
  assert.deepEqual(conf.timeline.map((t) => [t.contestId, t.result]), [[1, "fail"], [2, "pass"], [3, "open"]], "oldest first");

  const divs = conformanceByDivision(list, { div2: "C", global: "B" });
  assert.deepEqual(
    divs.map((x) => [x.type, x.passed, x.failed, x.open, x.rate]),
    [["div2", 1, 0, 1, 1], ["global", 0, 1, 0, 0]],
  );

  const letters = upsolveByLetter(list);
  assert.deepEqual(letters.totals, { inContest: 3, upsolvedOnTime: 1, upsolvedLate: 1, unsolved: 1, total: 6 });
  assert.deepEqual(
    letters.rows.map((r) => [r.letter, r.inContest, r.upsolvedOnTime, r.upsolvedLate, r.unsolved]),
    [["A", 3, 0, 0, 0], ["B", 0, 1, 1, 1]],
  );
});

test("traineeFlags: a week without a solve, none in 14 days, anything overdue, any rule failure", () => {
  const ok: TraineeRow = { trainee: "a", coach: "c", daysSince: 6, solves14: 1, overdue: 0, fails: 0, block: null };
  assert.deepEqual(traineeFlags(ok), { last: false, solves: false, overdue: false, fails: false });
  assert.deepEqual(traineeFlags({ ...ok, daysSince: 7, solves14: 0, overdue: 1, fails: 2 }), { last: true, solves: true, overdue: true, fails: true });
  assert.equal(traineeFlags({ ...ok, daysSince: null }).last, true, "never solved anything");
});

test("sortTrainees: each column worst first, handles A–Z, the most flags by default", () => {
  const row = (trainee: string, r: Partial<TraineeRow>): TraineeRow => ({ trainee, coach: "c", daysSince: 1, solves14: 3, overdue: 0, fails: 0, block: null, ...r });
  const rows = [
    row("b", { coach: "z", daysSince: 3, solves14: 0, block: { done: 1, total: 2 } }),
    row("a", { coach: null, daysSince: null, overdue: 2, fails: 1 }),
    row("C", { coach: "y", daysSince: 9, solves14: 5, fails: 3, block: { done: 0, total: 4 } }),
    row("d", { block: { done: 3, total: 3 } }),
  ];
  const order = (sort: string) => sortTrainees(rows, sort).map((r) => r.trainee);
  assert.deepEqual(order("trainee"), ["a", "b", "C", "d"]);
  assert.deepEqual(order("coach"), ["d", "C", "b", "a"], "c, y, z, then a deleted coach");
  assert.deepEqual(order("last"), ["a", "C", "b", "d"], "never solved comes first");
  assert.deepEqual(order("solves"), ["b", "a", "d", "C"], "fewest first; ties by handle");
  assert.deepEqual(order("overdue"), ["a", "b", "C", "d"]);
  assert.deepEqual(order("fails"), ["C", "a", "b", "d"]);
  assert.deepEqual(order("block"), ["C", "b", "d", "a"], "least done first, no block last");
  assert.deepEqual(order("anything else"), ["a", "C", "b", "d"], "a: 3 flags, C: 2, b: 1, d: none");
});

test("roadmap: the active block, overdue, the next problem, open rule windows and the next block, in order", () => {
  const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+03:00`);
  const now = at("2026-11-10");
  const blocks = [
    { id: "dp", name: "DP", startsOn: "2026-11-01", endsOn: "2026-11-14" },
    { id: "old", name: "Old", startsOn: "2026-10-01", endsOn: "2026-10-14" },
    { id: "late", name: "Later", startsOn: "2026-12-01", endsOn: "2026-12-14" },
    { id: "soon", name: "Soon", startsOn: "2026-11-15", endsOn: "2026-11-28" },
  ];
  const a = (id: string, r: { blockId?: string | null; dueAt?: Date | null; solvedAt?: Date | null; assignedAt?: Date }) => ({ id, blockId: null, dueAt: null, solvedAt: null, assignedAt: at("2026-11-01"), ...r });
  const set = [
    a("done", { blockId: "dp", solvedAt: at("2026-11-05") }),
    a("late2", { blockId: "dp", dueAt: at("2026-11-09") }),
    a("late1", { dueAt: at("2026-11-08") }),
    a("nodue-new", { blockId: "dp", assignedAt: at("2026-11-05") }),
    a("nodue-old", { assignedAt: at("2026-11-02") }),
    a("due-far", { dueAt: at("2026-11-20") }),
    a("due-near", { dueAt: at("2026-11-12") }),
  ];
  const c = (contestId: number, result: "pass" | "fail" | "open" | "none", deadline: Date, inTime: boolean[]) => ({ contestId, result, deadline, problems: inTime.map((t, i) => ({ key: `${contestId}-${i}`, inTime: t })) });
  const rules = [
    { rule: "stretch" as const, count: 2, contests: [c(1, "open", at("2026-11-15"), [true, false, false]), c(2, "pass", at("2026-11-12"), [true, true]), c(3, "none", at("2026-11-13"), [])] },
    { rule: "minimum" as const, count: 1, contests: [c(4, "open", at("2026-11-11"), [true, false, false]), c(5, "fail", at("2026-11-09"), [false]), c(6, "open", at("2026-11-10"), [true, true])] },
  ];
  const r = roadmap({ blocks, set, rules }, now);
  assert.deepEqual(r.active && { id: r.active.block.id, daysLeft: r.active.daysLeft, done: r.active.done, total: r.active.total }, { id: "dp", daysLeft: 5, done: 1, total: 3 }, "the 10th through the 14th");
  assert.deepEqual(r.overdue.map((x) => x.id), ["late1", "late2"], "most overdue first");
  assert.equal(r.next?.id, "due-near", "earliest due first");
  assert.deepEqual(r.windows.map((w) => [w.contestId, w.rule, w.left]), [[4, "minimum", 2], [1, "stretch", 1]], "only OPEN ones with something left, closing soonest first");
  assert.equal(r.upcoming?.id, "soon");
});

test("roadmap: no due dates means the oldest problem next; empty when there's nothing", () => {
  const now = new Date("2026-11-10T09:00:00Z");
  const a = (id: string, assignedAt: string) => ({ id, blockId: null, dueAt: null, solvedAt: null, assignedAt: new Date(assignedAt) });
  assert.equal(roadmap({ blocks: [], set: [a("new", "2026-11-05"), a("old", "2026-11-02")], rules: [] }, now).next?.id, "old");
  assert.deepEqual(roadmap({ blocks: [{ id: "x", name: "X", startsOn: "2026-10-01", endsOn: "2026-10-14" }], set: [], rules: [] }, now), {
    active: null,
    activeBlocks: [],
    overdue: [],
    next: null,
    upNext: [],
    windows: [],
    upcoming: null,
    upcomingBlocks: [],
  });
  assert.equal(roadmap({ blocks: [{ id: "x", name: "X", startsOn: "2026-11-01", endsOn: "2026-11-10" }], set: [], rules: [] }, now).active?.daysLeft, 1, "its last day");
});

test("roadmap: supports multiple overlapping active blocks sorted by soonest end date", () => {
  const now = new Date("2026-11-10T09:00:00Z");
  const blocks = [
    { id: "long", name: "Constructive & Heavy Implementation", startsOn: "2026-11-01", endsOn: "2026-11-30" },
    { id: "sprint", name: "Graphs Sprint", startsOn: "2026-11-08", endsOn: "2026-11-14" },
  ];
  const set = [
    { id: "p1", blockId: "long", dueAt: null, solvedAt: new Date("2026-11-09T10:00:00Z"), assignedAt: new Date("2026-11-01T10:00:00Z") },
    { id: "p2", blockId: "sprint", dueAt: null, solvedAt: null, assignedAt: new Date("2026-11-08T10:00:00Z") },
  ];
  const r = roadmap({ blocks, set, rules: [] }, now);
  assert.deepEqual(
    r.activeBlocks.map((x) => ({ id: x.block.id, done: x.done, total: x.total })),
    [
      { id: "sprint", done: 0, total: 1 },
      { id: "long", done: 1, total: 1 },
    ],
  );
  assert.equal(r.active?.block.id, "sprint");
  assert.deepEqual([...RULE_NAMES], ["minimum", "stretch"], "Bare Minimum comes before Stretch");
});

test("hintState: each hint unlocks its minutes after the one before, the first after START; nothing before START", () => {
  const start = new Date("2026-11-20T10:00:00Z");
  const hints = [{ afterMin: 10 }, { afterMin: 30 }, { afterMin: 1440 }];
  const at = (min: number) => new Date(start.getTime() + min * 60_000);
  const s = hintState(start, hints, at(40));
  assert.deepEqual(s.map((h) => h.unlocksAt), [at(10), at(40), at(1480)]);
  assert.deepEqual(s.map((h) => h.unlocked), [true, true, false], "the second unlocks on the minute");
  assert.deepEqual(hintState(start, hints, at(9.99)).map((h) => h.unlocked), [false, false, false]);
  assert.deepEqual(hintState(null, hints, at(5000)), hints.map(() => ({ unlocksAt: null, unlocked: false })), "not started");
  assert.deepEqual(hintState(start, [], at(40)), []);
});

test("frameWindow: each frame and the period of the same length just before it", () => {
  const now = new Date("2026-11-20T09:00:00Z"); // 12:00 in Amman (UTC+3)
  const iso = (w: ReturnType<typeof frameWindow>) => w && [w.from.toISOString(), w.to.toISOString(), w.prevFrom.toISOString()];
  assert.deepEqual(iso(frameWindow("7d", now, {})), ["2026-11-13T21:00:00.000Z", now.toISOString(), "2026-11-07T09:00:00.000Z"], "the last 7 Amman days, today included");
  assert.equal(frameWindow("90d", now, {})?.from.toISOString(), "2026-08-22T21:00:00.000Z");
  const start = new Date("2026-11-10T09:00:00Z");
  assert.deepEqual(iso(frameWindow("pair", now, { pairStart: start })), [start.toISOString(), now.toISOString(), "2026-10-31T09:00:00.000Z"]);
  assert.equal(frameWindow("pair", now, { pairStart: null }), null, "no coach");
  const block = { startsOn: "2026-11-15", endsOn: "2026-11-28" };
  assert.deepEqual(iso(frameWindow("block", now, { block })), ["2026-11-14T21:00:00.000Z", now.toISOString(), "2026-11-09T09:00:00.000Z"], "up to now while it runs");
  const pastBlock = { startsOn: "2026-11-01", endsOn: "2026-11-08" };
  assert.deepEqual(iso(frameWindow("block", now, { block: pastBlock })), ["2026-10-31T21:00:00.000Z", "2026-11-08T21:00:00.000Z", "2026-10-23T21:00:00.000Z"], "past block capped at endsOn");
  assert.equal(frameWindow("block", now, { block: { startsOn: "2026-11-21", endsOn: "2026-11-28" } }), null, "upcoming block returns null");
  assert.equal(frameWindow("block", now, { block: null }), null, "no active block");
  assert.equal(frameWindow("nope", now, {}), null);
});

test("frameWindow: custom dates are whole Amman days, never past now, and must make sense", () => {
  const now = new Date("2026-11-20T09:00:00Z");
  const w = frameWindow("custom", now, { from: "2026-11-01", to: "2026-11-10" });
  assert.deepEqual(w && [w.from.toISOString(), w.to.toISOString(), w.prevFrom.toISOString()], ["2026-10-31T21:00:00.000Z", "2026-11-10T21:00:00.000Z", "2026-10-21T21:00:00.000Z"]);
  assert.equal(frameWindow("custom", now, { from: "2026-11-18", to: "2026-12-31" })?.to.getTime(), now.getTime());
  assert.equal(frameWindow("custom", now, { from: "2026-11-10", to: "2026-11-10" })?.to.toISOString(), "2026-11-10T21:00:00.000Z", "one day");
  for (const [from, to] of [["2026-11-10", "2026-11-01"], ["2026-11-21", "2026-11-30"], ["11/01/2026", "2026-11-10"], ["2026-11-01", undefined]])
    assert.equal(frameWindow("custom", now, { from, to }), null, `${from} – ${to}`);
});

test("frameNumbers: solves, average rating, help share and rating change inside [from, to)", () => {
  const at = (s: string) => new Date(s);
  const list = [
    { solvedAt: at("2026-11-01T10:00:00Z"), rating: 1200, help: false },
    { solvedAt: at("2026-11-02T10:00:00Z"), rating: 1500, help: true },
    { solvedAt: at("2026-11-03T10:00:00Z"), rating: null, help: null },
    { solvedAt: at("2026-11-05T00:00:00Z"), rating: 3000, help: true }, // the end is excluded
  ];
  const history = [
    { at: at("2026-11-02T18:00:00Z"), oldRating: 1400, newRating: 1450 },
    { at: at("2026-11-04T18:00:00Z"), oldRating: 1450, newRating: 1420 },
    { at: at("2026-10-01T18:00:00Z"), oldRating: 1000, newRating: 1400 },
  ];
  assert.deepEqual(frameNumbers(list, history, at("2026-11-01T00:00:00Z"), at("2026-11-05T00:00:00Z")), { solves: 3, avg: 1350, helpShare: 1 / 3, ratingChange: 20 });
  assert.deepEqual(frameNumbers(list, history, at("2026-12-01"), at("2026-12-02")), { solves: 0, avg: null, helpShare: null, ratingChange: null });
});

test("chartRows: each count by each grouping", () => {
  const item = (o: Partial<ChartItem>): ChartItem => ({ at: new Date("2026-11-10T10:00:00Z"), verdict: "OK", contestId: 1, relativeSec: null, passedTests: 0, rating: null, tags: [], help: null, ...o });
  const submissions = [
    item({ verdict: "WRONG_ANSWER", passedTests: 2, contestId: 2, relativeSec: 600, rating: 1450, tags: ["dp", "greedy"] }),
    item({ verdict: "WRONG_ANSWER", passedTests: 2, contestId: 2, relativeSec: 2000, rating: 1450, tags: ["dp", "greedy"] }),
    item({ verdict: "TIME_LIMIT_EXCEEDED", passedTests: 10, contestId: 2, relativeSec: 2400, rating: 1450, tags: ["dp", "greedy"] }),
    item({ verdict: "OK", passedTests: 30, contestId: 2, relativeSec: 3000, rating: 1450, tags: ["dp", "greedy"] }),
    item({ verdict: "COMPILATION_ERROR", contestId: 10, rating: 1999, at: new Date("2026-11-01T10:00:00Z") }),
  ];
  const solves = [
    item({ rating: 1450, tags: ["dp", "greedy"], help: true, contestId: 2, relativeSec: 3000 }),
    item({ rating: 1900, tags: ["dp"], help: false, contestId: 10, at: new Date("2026-11-01T10:00:00Z") }),
    item({ rating: null, tags: [], help: null, contestId: 10, at: new Date("2026-11-01T10:00:00Z") }),
  ];
  const data = { submissions, solves };
  const rows = (count: Parameters<typeof chartRows>[0], by: Parameters<typeof chartRows>[1]) => chartRows(count, by, data).map((r) => [r.label, r.value]);
  assert.deepEqual(rows("submissions", "verdict"), [["WRONG_ANSWER", 2], ["COMPILATION_ERROR", 1], ["OK", 1], ["TIME_LIMIT_EXCEEDED", 1]], "most first");
  assert.deepEqual(rows("rejected", "test"), [["test 3", 2], ["test 11", 1]], "compile errors aren't tries; in test order");
  assert.deepEqual(rows("submissions", "minute"), [["0′", 1], ["30′", 3], ["practice", 1]]);
  assert.deepEqual(rows("rejected", "minute"), [["0′", 1], ["30′", 2]], "30-minute steps into the contest");
  assert.deepEqual(rows("solves", "tag"), [["dp", 2], ["greedy", 1], ["no tags", 1]]);
  assert.deepEqual(rows("solves", "rating"), [["1400", 1], ["1900", 1], ["unrated", 1]], "bands of 100");
  assert.deepEqual(rows("rating", "contest"), [["2", 1450], ["10", 1900]], "average rating of the rated solves; contests in order");
  assert.deepEqual(rows("help", "week"), [["2026-11-01", 0], ["2026-11-08", 100]], "percent that needed help, weeks from Sunday");
  assert.deepEqual(chartRows("solves", "verdict", { submissions: [], solves: [] }), []);
});

test("chartRows: at most 20 bars, the biggest or the latest", () => {
  const solves = Array.from({ length: 25 }, (_, i) => ({ at: new Date("2026-11-10T10:00:00Z"), verdict: "OK", contestId: i + 1, relativeSec: null, passedTests: 0, rating: null, tags: [`t${i}`], help: null }));
  solves.push({ ...solves[0], contestId: 1, tags: ["t0"] });
  assert.equal(chartRows("solves", "contest", { submissions: [], solves }).at(0)?.label, "6");
  assert.equal(chartRows("solves", "contest", { submissions: [], solves }).length, 20);
  assert.equal(chartRows("solves", "tag", { submissions: [], solves }).at(0)?.label, "t0");
});

test("sessionCheck: DM at 4 h, stop 1 h after an unanswered DM, no Discord stops at 4 h, a solve stops it", () => {
  const start = new Date("2026-11-20T10:00:00Z");
  const at = (h: number) => new Date(start.getTime() + h * 3600_000);
  const running = { startedAt: start, checkSentAt: null };
  const discord = { discord: true, solvedAt: null };
  assert.deepEqual(sessionCheck(running, at(3.9), discord), { kind: "none" });
  assert.deepEqual(sessionCheck(running, at(4.2), discord), { kind: "dm", round: 1 }, "4 h in: ask");
  const asked = { startedAt: start, checkSentAt: at(4.2) };
  assert.deepEqual(sessionCheck(asked, at(5), discord), { kind: "none" }, "under 1 h to answer");
  assert.deepEqual(sessionCheck(asked, at(5.2), discord), { kind: "stop", at: at(4.2), auto: true }, "unanswered: ended when asked");
  // Answering clears checkSentAt; round 1's kv claim keeps it from being asked twice, round 2 comes at 8 h.
  assert.deepEqual(sessionCheck(running, at(5.2), discord), { kind: "dm", round: 1 });
  assert.deepEqual(sessionCheck(running, at(8.1), discord), { kind: "dm", round: 2 });
  const noDiscord = { discord: false, solvedAt: null };
  assert.deepEqual(sessionCheck(running, at(3.9), noDiscord), { kind: "none" });
  assert.deepEqual(sessionCheck(running, at(4.4), noDiscord), { kind: "stop", at: at(4), auto: true }, "no Discord: ended at 4 h");
  assert.deepEqual(sessionCheck(running, at(2), { discord: true, solvedAt: at(1.5) }), { kind: "stop", at: at(1.5), auto: false }, "solved: ended at the solve");
  assert.deepEqual(sessionCheck(asked, at(5.5), { discord: true, solvedAt: at(4.5) }), { kind: "stop", at: at(4.5), auto: false }, "a solve beats the unanswered DM");
  assert.deepEqual(sessionCheck(running, at(2), { discord: true, solvedAt: at(-1) }), { kind: "stop", at: start, auto: false }, "solved before it started: no time");
});

test("sessionTotal: ended sessions plus the running one up to now", () => {
  const t = (m: number) => new Date(Date.UTC(2026, 10, 20, 10, m));
  assert.equal(sessionTotal([], t(0)), 0);
  assert.equal(sessionTotal([{ startedAt: t(0), endedAt: t(30) }, { startedAt: t(40), endedAt: null }], t(50)), 40 * 60_000);
});

test("solveTimeByRating: median study minutes per 100-rating band, unrated and untimed left out", () => {
  const m = (min: number) => min * 60_000;
  assert.deepEqual(
    solveTimeByRating([
      { rating: 1450, ms: m(30) },
      { rating: 1400, ms: m(10) },
      { rating: 1499, ms: m(50) },
      { rating: 800, ms: m(20) },
      { rating: 800, ms: m(41) },
      { rating: null, ms: m(99) },
      { rating: 1200, ms: 0 },
    ]),
    [
      { band: 800, minutes: 31, n: 2 },
      { band: 1400, minutes: 30, n: 3 },
    ],
  );
  assert.deepEqual(solveTimeByRating([]), []);
});

test("traineeNeighbors: wraps around a coach's roster and matches handles case-insensitively", () => {
  assert.equal(traineeNeighbors([], "alice"), null);
  assert.equal(traineeNeighbors(["alice"], "alice"), null);
  assert.equal(traineeNeighbors(["alice", "bob"], "carol"), null);
  assert.deepEqual(traineeNeighbors(["alice", "bob"], "alice"), { index: 0, prev: "bob", next: "bob" });
  assert.deepEqual(traineeNeighbors(["Alice", "bob", "carol"], "alice"), { index: 0, prev: "carol", next: "bob" });
  assert.deepEqual(traineeNeighbors(["Alice", "bob", "carol"], "bob"), { index: 1, prev: "Alice", next: "carol" });
  assert.deepEqual(traineeNeighbors(["Alice", "bob", "carol"], "CAROL"), { index: 2, prev: "bob", next: "Alice" });
});

test("traineeHref: encodes handles and preserves query string", () => {
  assert.equal(traineeHref("alice", "tab=plan"), "/coach/alice?tab=plan");
  assert.equal(traineeHref("a b", "tab=progress&frame=7d"), "/coach/a%20b?tab=progress&frame=7d");
  assert.equal(traineeHref("alice", ""), "/coach/alice");
});

test("normalizeCoachCapacityConfig: falls back to defaults and enforces ordering & bounds", () => {
  assert.deepEqual(normalizeCoachCapacityConfig(null), DEFAULT_COACH_CAPACITY_CONFIG);
  assert.deepEqual(normalizeCoachCapacityConfig({}), DEFAULT_COACH_CAPACITY_CONFIG);
  assert.deepEqual(
    normalizeCoachCapacityConfig({ defaultCapacity: 3, maxSelfCapacity: 8, maxManagerCapacity: 15 }),
    { defaultCapacity: 3, maxSelfCapacity: 8, maxManagerCapacity: 15 },
  );
  // Clamps out-of-range and preserves default <= selfMax <= managerMax
  assert.deepEqual(
    normalizeCoachCapacityConfig({ defaultCapacity: 12, maxSelfCapacity: 9, maxManagerCapacity: 6 }),
    { defaultCapacity: 6, maxSelfCapacity: 6, maxManagerCapacity: 6 },
  );
  assert.deepEqual(
    normalizeCoachCapacityConfig({ defaultCapacity: 0, maxSelfCapacity: -5, maxManagerCapacity: 999 }),
    { defaultCapacity: 1, maxSelfCapacity: 1, maxManagerCapacity: HARD_MAX_CAPACITY },
  );
  // Partial / blank fields still preserve default <= selfMax <= managerMax
  assert.deepEqual(
    normalizeCoachCapacityConfig({ maxManagerCapacity: 3 }),
    { defaultCapacity: 2, maxSelfCapacity: 3, maxManagerCapacity: 3 },
  );
  assert.deepEqual(
    normalizeCoachCapacityConfig({ maxManagerCapacity: 1, maxSelfCapacity: 1 }),
    { defaultCapacity: 1, maxSelfCapacity: 1, maxManagerCapacity: 1 },
  );
  assert.deepEqual(
    normalizeCoachCapacityConfig({ defaultCapacity: "", maxSelfCapacity: "   ", maxManagerCapacity: 8 }),
    { defaultCapacity: 2, maxSelfCapacity: 5, maxManagerCapacity: 8 },
  );
});

test("computeCoachLoads: each active coached team counts as 1 slot alongside solo trainees", () => {
  const loads = computeCoachLoads(
    [
      // Coach A: 1 team of 3 (all linked) + 2 solo trainees => 1 team + 2 solo = 3 slots (5 trainees)
      { coachId: "a", traineeId: "t1" },
      { coachId: "a", traineeId: "t2" },
      { coachId: "a", traineeId: "t3" },
      { coachId: "a", traineeId: "s1" },
      { coachId: "a", traineeId: "s2" },
      // Coach B: pure solo (2 trainees, including 1 deleted user null) => 2 slots
      { coachId: "b", traineeId: "s3" },
      { coachId: "b", traineeId: null },
      // Coach C: 2 teams sharing member m1 (m1, m2, m3 linked) => 2 team slots, 0 solo
      { coachId: "c", traineeId: "m1" },
      { coachId: "c", traineeId: "m2" },
      { coachId: "c", traineeId: "m3" },
      // Coach D: 1 team of 3 where only 2 are linked (3rd has another 1:1 coach) => 1 team slot
      { coachId: "d", traineeId: "d1" },
      { coachId: "d", traineeId: "d2" },
    ],
    [
      { coachId: "a", teamId: "team-a", memberUserId: "t1" },
      { coachId: "a", teamId: "team-a", memberUserId: "t2" },
      { coachId: "a", teamId: "team-a", memberUserId: "t3" },
      { coachId: "c", teamId: "team-c1", memberUserId: "m1" },
      { coachId: "c", teamId: "team-c1", memberUserId: "m2" },
      { coachId: "c", teamId: "team-c2", memberUserId: "m1" },
      { coachId: "c", teamId: "team-c2", memberUserId: "m3" },
      { coachId: "d", teamId: "team-d", memberUserId: "d1" },
      { coachId: "d", teamId: "team-d", memberUserId: "d2" },
      { coachId: "d", teamId: "team-d", memberUserId: "d3" },
      // Coach E: active team with 0 linked solo trainees (e.g. members have no CF handle) => still 1 slot
      { coachId: "e", teamId: "team-e", memberUserId: null },
    ],
  );

  assert.deepEqual(loads.get("a"), { total: 3, solos: 2, teams: 1, trainees: 5 });
  assert.deepEqual(loads.get("b"), { total: 2, solos: 2, teams: 0, trainees: 2 });
  assert.deepEqual(loads.get("c"), { total: 2, solos: 0, teams: 2, trainees: 3 });
  assert.deepEqual(loads.get("d"), { total: 1, solos: 0, teams: 1, trainees: 2 });
  assert.deepEqual(loads.get("e"), { total: 1, solos: 0, teams: 1, trainees: 0 });
});

test("formatLoadBreakdown: summarizes team + solo slots only when coaching teams", () => {
  assert.equal(formatLoadBreakdown({ total: 2, solos: 2, teams: 0, trainees: 2 }), null);
  assert.equal(formatLoadBreakdown({ total: 1, solos: 0, teams: 1, trainees: 3 }), "1 team (3 trainees)");
  assert.equal(formatLoadBreakdown({ total: 3, solos: 2, teams: 1, trainees: 5 }), "1 team + 2 solo (5 trainees)");
  assert.equal(formatLoadBreakdown({ total: 1, solos: 0, teams: 1, trainees: 0 }), "1 team");
});

test("contestRulesProblem: enforces non-empty targets and Stretch strictly above Bare Minimum", () => {
  // Both OFF is always valid.
  assert.equal(
    contestRulesProblem({ mode: "letter", minOn: false, minOffset: 0, minTargets: {}, stretchOn: false, stretchOffset: 0, stretchTargets: {} }),
    null,
  );
  // Letter mode requires targets when enabled.
  assert.match(
    contestRulesProblem({ mode: "letter", minOn: true, minOffset: 0, minTargets: {}, stretchOn: false, stretchOffset: 100, stretchTargets: {} }) ?? "",
    /Bare Minimum/,
  );
  assert.match(
    contestRulesProblem({ mode: "letter", minOn: false, minOffset: 0, minTargets: {}, stretchOn: true, stretchOffset: 100, stretchTargets: {} }) ?? "",
    /Stretch/,
  );
  // Letter mode requires Stretch > Bare Minimum per division when both are ON.
  assert.match(
    contestRulesProblem({
      mode: "letter",
      minOn: true,
      minOffset: 0,
      minTargets: { div2: "C" },
      stretchOn: true,
      stretchOffset: 100,
      stretchTargets: { div2: "C" },
    }) ?? "",
    /Div\. 2.*higher than Bare Minimum/,
  );
  assert.equal(
    contestRulesProblem({
      mode: "letter",
      minOn: true,
      minOffset: 0,
      minTargets: { div2: "C", div3: "D" },
      stretchOn: true,
      stretchOffset: 100,
      stretchTargets: { div2: "D", div3: "E" },
    }),
    null,
  );
  // Rating mode requires Stretch offset > Bare Minimum offset when both are ON.
  assert.match(
    contestRulesProblem({ mode: "rating", minOn: true, minOffset: 100, minTargets: null, stretchOn: true, stretchOffset: 100, stretchTargets: null }) ?? "",
    /higher than Bare Minimum/,
  );
  assert.equal(
    contestRulesProblem({ mode: "rating", minOn: true, minOffset: 0, minTargets: null, stretchOn: true, stretchOffset: 200, stretchTargets: null }),
    null,
  );
  // When only one rule is ON in rating mode, any offset is allowed.
  assert.equal(
    contestRulesProblem({ mode: "rating", minOn: true, minOffset: 500, minTargets: null, stretchOn: false, stretchOffset: 100, stretchTargets: null }),
    null,
  );
});
