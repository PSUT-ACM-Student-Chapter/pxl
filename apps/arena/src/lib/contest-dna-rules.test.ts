import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSubmission } from "./cf";
import { classifyDivision, computeDivisionStats, computeSubmissionDna } from "./contest-dna-rules";

test("classifyDivision maps Codeforces round names into clean division buckets", () => {
  assert.equal(classifyDivision("Educational Codeforces Round 181 (Rated for Div. 2)"), "Educational");
  assert.equal(classifyDivision("Codeforces Round 1087 (Div. 2)"), "Div. 2");
  assert.equal(classifyDivision("Codeforces Round 1138 (Div. 3)"), "Div. 3");
  assert.equal(classifyDivision("Codeforces Round 999 (Div. 1 + Div. 2)"), "Div. 1 + 2 / Global");
  assert.equal(classifyDivision("Codeforces Global Round 27"), "Div. 1 + 2 / Global");
});

test("computeDivisionStats calculates best rank and per-division averages", () => {
  const { bestRank, divisions } = computeDivisionStats([
    { contestId: 1, contestName: "Codeforces Round 100 (Div. 2)", rank: 500, oldRating: 1400, newRating: 1460 },
    { contestId: 2, contestName: "Codeforces Round 101 (Div. 2)", rank: 900, oldRating: 1460, newRating: 1440 },
    { contestId: 3, contestName: "Educational Round 50", rank: 310, oldRating: 1440, newRating: 1510 },
  ]);
  assert.equal(bestRank?.rank, 310);
  const div2 = divisions.find((d) => d.division === "Div. 2");
  assert.equal(div2?.rounds, 2);
  assert.equal(div2?.avgDelta, 20);
  assert.equal(div2?.bestDelta, 60);
});

test("computeSubmissionDna computes speeds, teams, upsolve rate, verdicts, and languages", () => {
  const subs: CfSubmission[] = [
    {
      id: 1,
      contestId: 100,
      creationTimeSeconds: 1000,
      relativeTimeSeconds: 600,
      problem: { contestId: 100, index: "A", name: "A", type: "PROGRAMMING", rating: 800, tags: [] },
      author: { participantType: "CONTESTANT", members: [{ handle: "sara" }] },
      programmingLanguage: "GNU C++20 (64)",
      verdict: "OK",
      passedTestCount: 10,
    },
    {
      id: 2,
      contestId: 100,
      creationTimeSeconds: 2000,
      relativeTimeSeconds: 1800,
      problem: { contestId: 100, index: "B", name: "B", type: "PROGRAMMING", rating: 1200, tags: [] },
      author: { participantType: "CONTESTANT", members: [{ handle: "sara" }] },
      programmingLanguage: "GNU C++20 (64)",
      verdict: "WRONG_ANSWER",
      passedTestCount: 1,
    },
    {
      id: 3,
      contestId: 100,
      creationTimeSeconds: 9000,
      relativeTimeSeconds: 2147483647,
      problem: { contestId: 100, index: "B", name: "B", type: "PROGRAMMING", rating: 1200, tags: [] },
      author: { participantType: "PRACTICE", members: [{ handle: "sara" }] },
      programmingLanguage: "GNU C++20 (64)",
      verdict: "OK",
      passedTestCount: 25,
    },
    {
      id: 4,
      contestId: 104000,
      creationTimeSeconds: 12000,
      relativeTimeSeconds: 900,
      problem: { contestId: 104000, index: "C", name: "C", type: "PROGRAMMING", tags: [] },
      author: { participantType: "VIRTUAL", teamName: "PSUT-Alpha", members: [{ handle: "sara" }, { handle: "omar" }, { handle: "tareq" }] },
      programmingLanguage: "PyPy 3-64",
      verdict: "TIME_LIMIT_EXCEEDED",
      passedTestCount: 8,
    },
  ];
  const dna = computeSubmissionDna("sara", subs);
  assert.deepEqual(dna.speeds, [{ rating: 800, medianMin: 10, n: 1 }]);
  assert.equal(dna.teamContests, 1);
  assert.equal(dna.distinctTeams, 1);
  assert.deepEqual(dna.teammates, [{ handle: "omar", contests: 1 }, { handle: "tareq", contests: 1 }]);
  assert.deepEqual(dna.upsolve, { missed: 1, upsolved: 1, rate: 100 });
  assert.equal(dna.verdicts.waEarly, 1);
  assert.equal(dna.verdicts.tle, 1);
  assert.equal(dna.languages[0].name, "C++");
});
