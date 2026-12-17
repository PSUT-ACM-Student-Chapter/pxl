import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  collectPreviousAnswersForProblem,
  compactDiffLines,
  computeLineDiff,
  computeProblemQueueCounts,
  findPreviousTeamSubmission,
} from "./icpc-judge-diff";

describe("computeLineDiff & compactDiffLines", () => {
  it("detects identical files cleanly", () => {
    const res = computeLineDiff("int a = 1;\nint b = 2;", "int a = 1;\r\nint b = 2;");
    assert.equal(res.identical, true);
    assert.equal(res.addedCount, 0);
    assert.equal(res.removedCount, 0);
    assert.equal(res.unchangedCount, 2);
  });

  it("computes added, removed, and unchanged lines accurately", () => {
    const prev = ["int main() {", "  int x = 1;", "  cout << x;", "}"].join("\n");
    const curr = ["int main() {", "  long long x = 1;", "  cout << x << '\\n';", "}"].join("\n");
    const res = computeLineDiff(prev, curr);
    assert.equal(res.identical, false);
    assert.equal(res.removedCount, 2);
    assert.equal(res.addedCount, 2);
    assert.equal(res.unchangedCount, 2);
    assert.equal(res.lines[0].kind, "same");
    assert.equal(res.lines[res.lines.length - 1].kind, "same");
  });

  it("collapses long unchanged spans around changes", () => {
    const prev = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
    const currLines = Array.from({ length: 30 }, (_, i) => (i === 15 ? "CHANGED LINE 16" : `line ${i + 1}`));
    const diff = computeLineDiff(prev, currLines.join("\n"));
    const compact = compactDiffLines(diff.lines, 2);
    assert.equal(compact[0].kind, "collapsed");
    assert.equal(compact[compact.length - 1].kind, "collapsed");
    assert.ok(compact.some((e) => e.kind === "line" && e.line.kind === "add"));
  });
});

describe("findPreviousTeamSubmission", () => {
  const subs = [
    { id: "101", teamId: "t1", teamName: "Alpha", problemLetter: "A", time: "2026-05-01T10:05:00Z", contestTime: "00:05", verdict: "WA" },
    { id: "104", teamId: "t1", teamName: "Alpha", problemLetter: "A", time: "2026-05-01T10:12:00Z", contestTime: "00:12", verdict: "TLE" },
    { id: "105", teamId: "t2", teamName: "Beta", problemLetter: "A", time: "2026-05-01T10:15:00Z", contestTime: "00:15", verdict: "AC" },
    { id: "108", teamId: "t1", teamName: "Alpha", problemLetter: "B", time: "2026-05-01T10:16:00Z", contestTime: "00:16", verdict: "WA" },
    { id: "110", teamId: "t1", teamName: "Alpha", problemLetter: "A", time: "2026-05-01T10:20:00Z", contestTime: "00:20", verdict: "AC" },
  ];

  it("returns the immediately preceding submission for the same team and problem", () => {
    const prev = findPreviousTeamSubmission(subs, subs[4]);
    assert.equal(prev?.id, "104");
  });

  it("returns null for a team's first attempt or unlinked '?' problem, and handles alphanumeric IDs", () => {
    assert.equal(findPreviousTeamSubmission(subs, subs[0]), null);
    assert.equal(findPreviousTeamSubmission(subs, subs[3]), null);
    const unlinked = { id: "120", teamId: "t1", teamName: "Alpha", problemLetter: "?", time: null, contestTime: "00:30", verdict: "WA" };
    assert.equal(findPreviousTeamSubmission([...subs, unlinked], unlinked), null);
    const alphaSubs = [
      { id: "sub-2", teamId: "t1", teamName: "Alpha", problemLetter: "C", time: null, contestTime: "00:10", verdict: "WA" },
      { id: "sub-10", teamId: "t1", teamName: "Alpha", problemLetter: "C", time: null, contestTime: "00:20", verdict: "AC" },
    ];
    assert.equal(findPreviousTeamSubmission(alphaSubs, alphaSubs[1])?.id, "sub-2");
  });
});

describe("collectPreviousAnswersForProblem", () => {
  it("deduplicates same-problem answers, excludes private direct messages and built-in presets", () => {
    const threads = [
      {
        id: "c1",
        kind: "question" as const,
        problemLetter: "C",
        text: "Can N be 0?",
        time: "2026-05-01T10:10:00Z",
        replies: [
          { id: "r1", text: "Yes, N can be 0.", time: "2026-05-01T10:11:00Z", isBroadcast: false },
          { id: "r1b", text: "No comment.", time: "2026-05-01T10:11:30Z", isBroadcast: false },
        ],
      },
      {
        id: "c2",
        kind: "question" as const,
        problemLetter: "C",
        text: "Is N=0 allowed?",
        time: "2026-05-01T10:12:00Z",
        replies: [{ id: "r2", text: "Yes, N can be 0.", time: "2026-05-01T10:13:00Z", isBroadcast: true }],
      },
      {
        id: "c-direct",
        kind: "direct" as const,
        problemLetter: "C",
        text: "Private warning to Team Alpha at desk B4",
        time: "2026-05-01T10:14:00Z",
        replies: [],
      },
      {
        id: "c3",
        kind: "question" as const,
        problemLetter: "D",
        text: "Graph connected?",
        time: "2026-05-01T10:14:00Z",
        replies: [{ id: "r3", text: "Not necessarily.", time: "2026-05-01T10:15:00Z", isBroadcast: false }],
      },
    ];

    const res = collectPreviousAnswersForProblem(threads, "C", "c-active", {
      excludeTexts: ["No comment."],
    });
    assert.equal(res.length, 1);
    assert.equal(res[0].text, "Yes, N can be 0.");
    assert.equal(res[0].sourceCount, 2);
    assert.equal(res[0].isBroadcast, true);
  });
});

describe("computeProblemQueueCounts", () => {
  it("aggregates total and needsAction counts per problem and General", () => {
    const res = computeProblemQueueCounts(
      [
        { problemLetter: "A", needsAction: true },
        { problemLetter: "A", needsAction: false },
        { problemLetter: "B", needsAction: false },
        { problemLetter: null, needsAction: true },
      ],
      ["A", "B", "C"],
    );
    assert.deepEqual(res, [
      { key: "A", total: 2, needsAction: 1 },
      { key: "B", total: 1, needsAction: 0 },
      { key: "C", total: 0, needsAction: 0 },
      { key: "GENERAL", total: 1, needsAction: 1 },
    ]);
  });
});
