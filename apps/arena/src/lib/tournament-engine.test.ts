import test from "node:test";
import assert from "node:assert/strict";
import {
  bracketSizeFor,
  buildKnockoutBracket,
  checkEligibility,
  computeSwissStandings,
  knockoutSeedOrder,
  pairSwissRound,
  parseTournamentProblemInput,
  pickDifficultyForMatch,
  roundLabel,
  seedPlayers,
} from "./tournament-engine";

test("parseTournamentProblemInput: problemset, contest, public gym, private group/polygon, and short keys", () => {
  assert.deepEqual(parseTournamentProblemInput("1950C"), {
    problemKey: "1950-C",
    contestId: 1950,
    problemIndex: "C",
    problemUrl: "https://codeforces.com/problemset/problem/1950/C",
    groupCode: null,
    isGym: false,
  });

  assert.deepEqual(parseTournamentProblemInput("https://codeforces.com/contest/1950/problem/d1"), {
    problemKey: "1950-D1",
    contestId: 1950,
    problemIndex: "D1",
    problemUrl: "https://codeforces.com/problemset/problem/1950/D1",
    groupCode: null,
    isGym: false,
  });

  assert.deepEqual(parseTournamentProblemInput("https://codeforces.com/gym/104114/problem/K"), {
    problemKey: "104114-K",
    contestId: 104114,
    problemIndex: "K",
    problemUrl: "https://codeforces.com/gym/104114/problem/K",
    groupCode: null,
    isGym: true,
  });

  assert.deepEqual(parseTournamentProblemInput("https://codeforces.com/group/psutACM99/contest/512345/problem/B"), {
    problemKey: "512345-B",
    contestId: 512345,
    problemIndex: "B",
    problemUrl: "https://codeforces.com/group/psutACM99/contest/512345/problem/B",
    groupCode: "psutACM99",
    isGym: true,
  });

  assert.equal(parseTournamentProblemInput("not-a-problem"), null);
});

test("seedPlayers: sorts by rating desc, unrated at bottom, ties by earlier registration", () => {
  const t1 = new Date("2026-01-01T10:00:00Z");
  const t2 = new Date("2026-01-01T11:00:00Z");
  const seeded = seedPlayers([
    { userId: "unrated", rating: null, registeredAt: t1 },
    { userId: "mid-late", rating: 1400, registeredAt: t2 },
    { userId: "top", rating: 2100, registeredAt: t2 },
    { userId: "mid-early", rating: 1400, registeredAt: t1 },
  ]);
  assert.deepEqual(
    seeded.map((p) => [p.userId, p.seed]),
    [
      ["top", 1],
      ["mid-early", 2],
      ["mid-late", 3],
      ["unrated", 4],
    ],
  );
});

test("knockoutSeedOrder: places #1 and #2 in opposite halves", () => {
  assert.deepEqual(knockoutSeedOrder(4), [1, 4, 2, 3]);
  assert.deepEqual(knockoutSeedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.equal(bracketSizeFor(6), 8);
  assert.equal(bracketSizeFor(11), 16);
});

test("buildKnockoutBracket: 6 players -> 8-slot bracket with 2 top-seed byes auto-advanced to R2", () => {
  const players = seedPlayers(
    Array.from({ length: 6 }, (_, i) => ({
      userId: `u${i + 1}`,
      rating: 2000 - i * 100,
      registeredAt: new Date(1000 + i),
    })),
  );
  const { bracketSize, totalRounds, matches } = buildKnockoutBracket(players);
  assert.equal(bracketSize, 8);
  assert.equal(totalRounds, 3);
  assert.equal(matches.length, 7); // 4 + 2 + 1

  const r1 = matches.filter((m) => m.round === 1);
  // Seed #1 (u1) vs empty -> bye; Seed #2 (u2) vs empty -> bye.
  const byes = r1.filter((m) => m.status === "bye");
  assert.equal(byes.length, 2);
  assert.deepEqual(byes.map((m) => m.winnerId).sort(), ["u1", "u2"]);

  // Both u1 and u2 should already be placed into Round 2 slots.
  const r2 = matches.filter((m) => m.round === 2);
  assert.equal(r2[0].playerAId, "u1");
  assert.equal(r2[1].playerAId, "u2");
});

test("pairSwissRound & computeSwissStandings: avoids rematches, assigns bye to lowest, computes Buchholz", () => {
  const players = [
    { userId: "a", seed: 1, points: 2, buchholz: 0 },
    { userId: "b", seed: 2, points: 2, buchholz: 0 },
    { userId: "c", seed: 3, points: 0, buchholz: 2 },
    { userId: "d", seed: 4, points: 0, buchholz: 2 },
    { userId: "e", seed: 5, points: 2, buchholz: 0 },
  ];
  const r1 = [
    { playerAId: "a", playerBId: "c", winnerId: "a", isDraw: false, status: "finished" },
    { playerAId: "b", playerBId: "d", winnerId: "b", isDraw: false, status: "finished" },
    { playerAId: "e", playerBId: null, winnerId: "e", isDraw: false, status: "bye" },
  ];

  const r2 = pairSwissRound(players, r1);
  assert.equal(r2.length, 3);
  const bye = r2.find((p) => p.playerBId === null);
  assert.ok(bye);
  // e already had a bye, so lowest without a bye (d) gets the bye.
  assert.equal(bye.playerAId, "d");

  // No rematches from r1.
  for (const p of r2) {
    if (!p.playerBId) continue;
    assert.ok(!(p.playerAId === "a" && p.playerBId === "c"));
    assert.ok(!(p.playerAId === "b" && p.playerBId === "d"));
  }

  const standings = computeSwissStandings(
    players.map((p) => ({ userId: p.userId, seed: p.seed })),
    r1,
  );
  assert.equal(standings[0].points, 2);
  assert.equal(standings.find((s) => s.userId === "c")?.buchholz, 2);
});

test("pickDifficultyForMatch: classifies Easy/Medium/Hard from average player rating", () => {
  const cutoffs = { easyMaxRating: 1200, mediumMaxRating: 1600 };
  assert.equal(pickDifficultyForMatch(900, 1000, cutoffs), "easy");
  assert.equal(pickDifficultyForMatch(null, 1000, cutoffs), "easy"); // unrated treated as 800
  assert.equal(pickDifficultyForMatch(1200, 1400, cutoffs), "medium");
  assert.equal(pickDifficultyForMatch(1600, 1900, cutoffs), "hard");
});

test("checkEligibility & roundLabel", () => {
  const div2 = { minRating: null, maxRating: 1200, allowUnrated: true };
  assert.deepEqual(checkEligibility({ cfRating: null, cfMaxRating: null }, div2), { ok: true });
  assert.deepEqual(checkEligibility({ cfRating: 1100, cfMaxRating: 1180 }, div2), { ok: true });
  assert.equal(checkEligibility({ cfRating: 1100, cfMaxRating: 1350 }, div2).ok, false);

  assert.equal(roundLabel(1, 3, "knockout"), "Quarterfinals");
  assert.equal(roundLabel(2, 3, "knockout"), "Semifinals");
  assert.equal(roundLabel(3, 3, "knockout"), "Final");
  assert.equal(roundLabel(2, 5, "swiss"), "Round 2");
});
