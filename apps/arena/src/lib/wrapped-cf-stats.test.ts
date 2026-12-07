import assert from "node:assert/strict";
import test from "node:test";
import type { CfRatingChange, CfSubmission } from "./cf";
import { normalizeLang, rankNameFor, summarizeCfYear, yearBounds } from "./wrapped-cf-stats";

function mkSub(overrides: Partial<CfSubmission> & { id: number; sec: number; key?: string }): CfSubmission {
  const [cStr, idx] = (overrides.key ?? "2000-A").split("-");
  const contestId = overrides.contestId ?? Number(cStr);
  return {
    id: overrides.id,
    contestId,
    creationTimeSeconds: overrides.sec,
    relativeTimeSeconds: overrides.relativeTimeSeconds ?? 600,
    problem: overrides.problem ?? {
      contestId,
      index: idx || "A",
      name: `Problem ${idx || "A"}`,
      type: "PROGRAMMING",
      rating: 1200,
      tags: ["implementation"],
    },
    author: overrides.author ?? {
      participantType: "PRACTICE",
      members: [{ handle: "Alice" }],
    },
    programmingLanguage: overrides.programmingLanguage ?? "GNU C++20 (64)",
    verdict: overrides.verdict ?? "OK",
    passedTestCount: overrides.passedTestCount ?? 10,
  };
}

test("normalizeLang maps Codeforces compiler strings cleanly", () => {
  assert.equal(normalizeLang("GNU C++20 (64)"), "C++");
  assert.equal(normalizeLang("PyPy 3-64"), "Python");
  assert.equal(normalizeLang("Java 21 64bit"), "Java");
  assert.equal(normalizeLang("Rust 2021"), "Rust");
  assert.equal(normalizeLang(undefined), "Other");
});

test("rankNameFor matches Codeforces rating tiers", () => {
  assert.equal(rankNameFor(900), "Newbie");
  assert.equal(rankNameFor(1200), "Pupil");
  assert.equal(rankNameFor(1450), "Specialist");
  assert.equal(rankNameFor(1600), "Expert");
  assert.equal(rankNameFor(2100), "Master");
});

test("summarizeCfYear extracts teams, persistence, heartbreak, verdicts, first-try sniper, and rating rollercoaster", () => {
  const { startMs } = yearBounds(2026);
  const day = (d: number, hour = 12) => Math.floor(startMs / 1000) + d * 86400 + hour * 3600;

  const subs: CfSubmission[] = [
    // Problem 2000-A: 1st try AC in live contest (fast clutch)
    mkSub({
      id: 1,
      sec: day(5, 22),
      key: "2000-A",
      relativeTimeSeconds: 185,
      author: { participantType: "CONTESTANT", members: [{ handle: "Alice" }] },
      problem: { contestId: 2000, index: "A", name: "Warmup", type: "PROGRAMMING", rating: 800, tags: ["greedy"] },
    }),
    // Problem 2000-C: 3 wrong attempts (including Test 42 heartbreak!) then AC 10 days later
    mkSub({
      id: 2,
      sec: day(6, 14),
      key: "2000-C",
      verdict: "WRONG_ANSWER",
      passedTestCount: 4,
      problem: { contestId: 2000, index: "C", name: "Tree Boss", type: "PROGRAMMING", rating: 1700, tags: ["dp", "trees"] },
    }),
    mkSub({
      id: 3,
      sec: day(7, 14),
      key: "2000-C",
      verdict: "TIME_LIMIT_EXCEEDED",
      passedTestCount: 42,
      problem: { contestId: 2000, index: "C", name: "Tree Boss", type: "PROGRAMMING", rating: 1700, tags: ["dp", "trees"] },
    }),
    mkSub({
      id: 4,
      sec: day(8, 14),
      key: "2000-C",
      verdict: "WRONG_ANSWER",
      passedTestCount: 18,
      problem: { contestId: 2000, index: "C", name: "Tree Boss", type: "PROGRAMMING", rating: 1700, tags: ["dp", "trees"] },
    }),
    mkSub({
      id: 5,
      sec: day(16, 23),
      key: "2000-C",
      verdict: "OK",
      passedTestCount: 55,
      problem: { contestId: 2000, index: "C", name: "Tree Boss", type: "PROGRAMMING", rating: 1700, tags: ["dp", "trees"] },
    }),
    // ICPC Team virtual solve with Bob & Carol
    mkSub({
      id: 6,
      sec: day(20, 18),
      key: "104500-B",
      programmingLanguage: "PyPy 3-64",
      author: {
        participantType: "VIRTUAL",
        teamName: "PSUT Pixel",
        members: [{ handle: "Alice" }, { handle: "Bob" }, { handle: "Carol" }],
      },
      problem: { contestId: 104500, index: "B", name: "Teamwork", type: "PROGRAMMING", rating: 1500, tags: ["graphs"] },
    }),
    // Submission from 2025 (must be ignored in 2026 totals)
    mkSub({
      id: 0,
      sec: Math.floor(startMs / 1000) - 86400 * 5,
      key: "1999-A",
      verdict: "OK",
    }),
  ];

  const rc: CfRatingChange[] = [
    { contestId: 2000, contestName: "CF Round 1000 (Div. 2)", rank: 850, oldRating: 1320, newRating: 1455, ratingUpdateTimeSeconds: day(5, 23) },
    { contestId: 2005, contestName: "CF Round 1005 (Div. 2)", rank: 420, oldRating: 1455, newRating: 1612, ratingUpdateTimeSeconds: day(30, 23) },
  ];

  const res = summarizeCfYear("Alice", 2026, subs, rc, { handle: "Alice", rating: 1612, maxRating: 1612, rank: "expert" });

  assert.equal(res.uniqueSolves, 3);
  assert.equal(res.totalSubmissions, 6);
  assert.equal(res.firstTrySolves, 2); // 2000-A and 104500-B
  assert.equal(res.firstTryRate, 67);
  assert.equal(res.mostPersistent?.key, "2000-C");
  assert.equal(res.mostPersistent?.wrongAttempts, 3);
  assert.equal(res.mostPersistent?.spanDays, 10);
  assert.equal(res.heartbreak?.key, "2000-C");
  assert.equal(res.heartbreak?.passedTests, 42);
  assert.equal(res.heartbreak?.verdict, "TIME_LIMIT_EXCEEDED");
  assert.equal(res.hardestSolve?.key, "2000-C");
  assert.equal(res.teams.length, 1);
  assert.equal(res.teams[0].teamName, "PSUT Pixel");
  assert.deepEqual(res.teams[0].teammates, ["Bob", "Carol"]);
  assert.equal(res.topTeammates.length, 2);
  assert.equal(res.fastestContestSolve?.seconds, 185);
  assert.equal(res.ratingStart, 1320);
  assert.equal(res.ratingEnd, 1612);
  assert.equal(res.ratingDelta, 292);
  assert.equal(res.rankUps.length, 2);
  assert.equal(res.rankUps[0].to, "Specialist");
  assert.equal(res.rankUps[1].to, "Expert");
  assert.equal(res.topLanguages[0].lang, "C++");
});

test("summarizeCfYear merges teams with identical members under different names and ignores PRACTICE for contests", () => {
  const { startMs } = yearBounds(2026);
  const day = (d: number, hour = 12) => Math.floor(startMs / 1000) + d * 86400 + hour * 3600;
  const roster = [{ handle: "Alice" }, { handle: "Bob" }, { handle: "Carol" }];

  const subs: CfSubmission[] = [
    mkSub({
      id: 1,
      sec: day(10),
      key: "104500-A",
      author: { participantType: "VIRTUAL", teamName: "PSUT Falcons", members: roster },
    }),
    mkSub({
      id: 2,
      sec: day(20),
      key: "104501-A",
      author: { participantType: "VIRTUAL", teamName: "Falcons V2", members: roster },
    }),
    mkSub({
      id: 3,
      sec: day(30),
      key: "104502-B",
      author: { participantType: "CONTESTANT", teamName: "Falcons V2", members: [...roster].reverse() },
    }),
    // Practice upsolve in a different contest should NOT add a 4th team contest
    mkSub({
      id: 4,
      sec: day(40),
      key: "104599-C",
      author: { participantType: "PRACTICE", teamName: "Falcons V2", members: roster },
    }),
  ];

  const res = summarizeCfYear("Alice", 2026, subs, [], { handle: "Alice" });
  assert.equal(res.teams.length, 1);
  assert.equal(res.teams[0].teamName, "Falcons V2");
  assert.deepEqual(res.teams[0].teammates, ["Bob", "Carol"]);
  assert.equal(res.teams[0].contests, 3);
  assert.equal(res.teams[0].solves, 3);
});
