import test from "node:test";
import assert from "node:assert/strict";
import {
  bracketSizeFor,
  buildKnockoutBracket,
  canSeeMatchCompileOutput,
  checkEligibility,
  computeSwissStandings,
  knockoutSeedOrder,
  normalizeCohortTags,
  normalizeSeedBy,
  normalizeTierConfig,
  pairSwissRound,
  parseSeatList,
  parseTournamentProblemInput,
  pickDifficultyForMatch,
  pickDifficultyForMatchV2,
  randomizeOnsiteSeats,
  resolveEffectiveSeedRating,
  resolveMatchViewerAccess,
  resolveStudentTier,
  resolveTeamSeedRatings,
  resolveTeamTier,
  roundLabel,
  seedParticipants,
  seedPlayers,
  tierLabelFor,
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

test("resolveStudentTier & resolveTeamTier follow strict precedence (override -> club tag -> rating)", () => {
  const cutoffs = { easyMaxRating: 1200, mediumMaxRating: 1600 };

  assert.deepEqual(resolveStudentTier({ override: "hard", clubTier: "easy", rating: 900, cutoffs }), {
    tier: "hard",
    source: "override",
  });
  assert.deepEqual(resolveStudentTier({ override: null, clubTier: "medium", rating: 900, cutoffs }), {
    tier: "medium",
    source: "club_tag",
  });
  assert.deepEqual(resolveStudentTier({ override: null, clubTier: null, rating: null, cutoffs }), {
    tier: "easy",
    source: "rating",
  });
  assert.deepEqual(resolveStudentTier({ override: null, clubTier: null, rating: 1750, cutoffs }), {
    tier: "hard",
    source: "rating",
  });

  // Team derivation: max vs avg + override
  const members = [
    { clubTier: "easy" as const, rating: 900 },
    { clubTier: null, rating: 1300 },
    { clubTier: "hard" as const, rating: 1800 },
  ];
  assert.equal(resolveTeamTier({ members, derivation: "max", cutoffs }).tier, "hard");
  assert.equal(resolveTeamTier({ members, derivation: "avg", cutoffs }).tier, "medium");
  assert.deepEqual(resolveTeamTier({ override: "easy", members, derivation: "max", cutoffs }), {
    tier: "easy",
    source: "override",
  });
});

test("normalizeTierConfig, tierLabelFor, and normalizeCohortTags clamp & default cleanly", () => {
  const cfg = normalizeTierConfig({ easyLabel: "Div 3", mediumLabel: "  ", hardLabel: "Div 1", publicVisible: false, problemRule: "round_escalating" });
  assert.equal(cfg.easyLabel, "Div 3");
  assert.equal(cfg.mediumLabel, "Medium");
  assert.equal(cfg.hardLabel, "Div 1");
  assert.equal(cfg.publicVisible, false);
  assert.equal(cfg.problemRule, "round_escalating");
  assert.equal(tierLabelFor("easy", cfg), "Div 3");
  assert.deepEqual(normalizeCohortTags("Freshman, Track A, freshman, ICPC Squad"), ["Freshman", "Track A", "ICPC Squad"]);
});

test("seedParticipants supports deterministic random and pot_balanced seeding", () => {
  const base = [
    { userId: "h1", rating: 1900, registeredAt: new Date(1), tier: "hard" as const },
    { userId: "h2", rating: 1800, registeredAt: new Date(2), tier: "hard" as const },
    { userId: "m1", rating: 1400, registeredAt: new Date(3), tier: "medium" as const },
    { userId: "m2", rating: 1300, registeredAt: new Date(4), tier: "medium" as const },
    { userId: "e1", rating: 900, registeredAt: new Date(5), tier: "easy" as const },
    { userId: "e2", rating: 800, registeredAt: new Date(6), tier: "easy" as const },
  ];

  const rA = seedParticipants(base, "random", "seed-xyz");
  const rB = seedParticipants([...base].reverse(), "random", "seed-xyz");
  assert.deepEqual(
    rA.map((p) => p.userId),
    rB.map((p) => p.userId),
  );

  const pb = seedParticipants(base, "pot_balanced", "seed-xyz");
  // Hard pot occupies seeds 1-2, Medium 3-4, Easy 5-6
  assert.deepEqual(new Set(pb.slice(0, 2).map((p) => p.userId)), new Set(["h1", "h2"]));
  assert.deepEqual(new Set(pb.slice(2, 4).map((p) => p.userId)), new Set(["m1", "m2"]));
  assert.deepEqual(new Set(pb.slice(4, 6).map((p) => p.userId)), new Set(["e1", "e2"]));
});

test("pickDifficultyForMatchV2 handles tier_matrix and round_escalating", () => {
  const cutoffs = { easyMaxRating: 1200, mediumMaxRating: 1600 };
  assert.equal(
    pickDifficultyForMatchV2({ tierA: "easy", tierB: "easy", round: 1, totalRounds: 3, rule: "tier_matrix", cutoffs }),
    "easy",
  );
  assert.equal(
    pickDifficultyForMatchV2({ tierA: "easy", tierB: "hard", round: 1, totalRounds: 3, rule: "tier_matrix", cutoffs }),
    "medium",
  );
  assert.equal(
    pickDifficultyForMatchV2({ tierA: "hard", tierB: "hard", round: 1, totalRounds: 3, rule: "tier_matrix", cutoffs }),
    "hard",
  );

  assert.equal(
    pickDifficultyForMatchV2({ round: 1, totalRounds: 3, rule: "round_escalating", cutoffs }),
    "easy",
  );
  assert.equal(
    pickDifficultyForMatchV2({ round: 2, totalRounds: 3, rule: "round_escalating", cutoffs }),
    "medium",
  );
  assert.equal(
    pickDifficultyForMatchV2({ round: 3, totalRounds: 3, rule: "round_escalating", cutoffs }),
    "hard",
  );
});

test("parseSeatList and randomizeOnsiteSeats separate opponents, handle numbered room prefixes, and consume distinct stage PCs", () => {
  const seats = parseSeatList("Lab A-01..06");
  assert.deepEqual(seats, ["Lab A-01", "Lab A-02", "Lab A-03", "Lab A-04", "Lab A-05", "Lab A-06"]);
  assert.deepEqual(parseSeatList("Lab 201-01..03"), ["Lab 201-01", "Lab 201-02", "Lab 201-03"]);

  const assigned = randomizeOnsiteSeats({
    matches: [
      { id: "m1", round: 1, slot: 0, playerAId: "u1", playerBId: "u2", status: "scheduled" },
      { id: "m2", round: 2, slot: 0, playerAId: "u3", playerBId: "u4", status: "live" },
      { id: "m3", round: 2, slot: 1, playerAId: "u6", playerBId: "u7", status: "live" },
    ],
    playerIds: ["u1", "u2", "u3", "u4", "u5", "u6", "u7"],
    seatPool: seats,
    stageSeats: ["Stage-1", "Stage-2"],
    finalRound: 2,
    drawSeed: "onsite-2026",
  });

  // Only Board 1 of the final round consumes Stage-1 / Stage-2; Board 2 gets distinct lab seats!
  assert.deepEqual(assigned.matchSeats.get("m2"), { seatA: "Stage-1", seatB: "Stage-2" });
  const m3Seats = assigned.matchSeats.get("m3")!;
  assert.notEqual(m3Seats.seatA, "Stage-1");
  assert.notEqual(m3Seats.seatB, "Stage-2");
  // Opponents in m1 get seats from opposite halves (01..03 vs 04..06)
  const m1Seats = assigned.matchSeats.get("m1")!;
  assert.ok(["Lab A-01", "Lab A-02", "Lab A-03"].includes(m1Seats.seatA));
  assert.ok(["Lab A-04", "Lab A-05", "Lab A-06"].includes(m1Seats.seatB));
  // Remaining lobby player gets a seat too
  assert.ok(assigned.playerSeats.has("u5"));
});

test("randomizeOnsiteSeats handles empty pool safely and never assigns identical seats to opponents in overflow", () => {
  const empty = randomizeOnsiteSeats({
    matches: [{ id: "m1", round: 1, slot: 0, playerAId: "u1", playerBId: "u2", status: "live" }],
    playerIds: ["u1", "u2"],
    seatPool: [],
    finalRound: 1,
    drawSeed: "empty-pool",
  });
  assert.equal(empty.matchSeats.size, 0);
  assert.equal(empty.playerSeats.size, 0);

  // Small 2-PC lab with 3 concurrent matches -> every match must still separate seatA !== seatB
  const tight = randomizeOnsiteSeats({
    matches: [
      { id: "m1", round: 1, slot: 0, playerAId: "u1", playerBId: "u2", status: "live" },
      { id: "m2", round: 1, slot: 1, playerAId: "u3", playerBId: "u4", status: "live" },
      { id: "m3", round: 1, slot: 2, playerAId: "u5", playerBId: "u6", status: "live" },
    ],
    playerIds: ["u1", "u2", "u3", "u4", "u5", "u6"],
    seatPool: ["PC-1", "PC-2"],
    finalRound: 2,
    drawSeed: "tight-lab",
  });
  for (const [, pair] of tight.matchSeats.entries()) {
    assert.notEqual(pair.seatA, pair.seatB);
  }
});

test("pickDifficultyForMatchV2 covers round_escalating across 1-5 rounds and asymmetric tier_matrix pairs", () => {
  const cutoffs = { easyMaxRating: 1200, mediumMaxRating: 1600 };
  assert.equal(pickDifficultyForMatchV2({ tierA: "easy", tierB: "medium", round: 1, totalRounds: 3, rule: "tier_matrix", cutoffs }), "easy");
  assert.equal(pickDifficultyForMatchV2({ tierA: "medium", tierB: "hard", round: 1, totalRounds: 3, rule: "tier_matrix", cutoffs }), "medium");
  assert.equal(pickDifficultyForMatchV2({ round: 1, totalRounds: 1, rule: "round_escalating", cutoffs }), "medium");
  assert.equal(pickDifficultyForMatchV2({ round: 1, totalRounds: 2, rule: "round_escalating", cutoffs }), "easy");
  assert.equal(pickDifficultyForMatchV2({ round: 2, totalRounds: 2, rule: "round_escalating", cutoffs }), "hard");
  assert.equal(pickDifficultyForMatchV2({ round: 1, totalRounds: 4, rule: "round_escalating", cutoffs }), "easy");
  assert.equal(pickDifficultyForMatchV2({ round: 3, totalRounds: 4, rule: "round_escalating", cutoffs }), "medium");
  assert.equal(pickDifficultyForMatchV2({ round: 4, totalRounds: 4, rule: "round_escalating", cutoffs }), "hard");
  assert.equal(pickDifficultyForMatchV2({ round: 1, totalRounds: 5, rule: "round_escalating", cutoffs }), "easy");
  assert.equal(pickDifficultyForMatchV2({ round: 3, totalRounds: 5, rule: "round_escalating", cutoffs }), "medium");
  assert.equal(pickDifficultyForMatchV2({ round: 5, totalRounds: 5, rule: "round_escalating", cutoffs }), "hard");
});

test("resolveMatchViewerAccess and canSeeMatchCompileOutput enforce frozen rosters, conflict refusal, and opponent redaction", () => {
  const teamMatch = {
    playerAId: "capA",
    playerBId: "capB",
    teamAId: "teamA",
    teamBId: "teamB",
    rosterA: ["capA", "mateA"],
    rosterB: ["capB", "mateB"],
  };

  // Frozen teammate gets side A access and can see teammate compileOutput, NOT opponent's
  const mateAAccess = resolveMatchViewerAccess({ ...teamMatch, viewerId: "mateA" });
  assert.equal(mateAAccess.side, "a");
  assert.equal(mateAAccess.entryUserId, "capA");
  assert.equal(mateAAccess.conflict, false);
  assert.equal(canSeeMatchCompileOutput({ viewerId: "mateA", isManager: false, submissionUserId: "capA", access: mateAAccess }), true);
  assert.equal(canSeeMatchCompileOutput({ viewerId: "mateA", isManager: false, submissionUserId: "mateB", access: mateAAccess }), false);

  // Mid-match ringer not in frozen roster gets denied completely
  const ringerAccess = resolveMatchViewerAccess({ ...teamMatch, viewerId: "ringer" });
  assert.equal(ringerAccess.side, null);
  assert.equal(ringerAccess.entryUserId, null);
  assert.equal(canSeeMatchCompileOutput({ viewerId: "ringer", isManager: false, submissionUserId: "capA", access: ringerAccess }), false);

  // Former registrant removed from frozen roster gets denied even though playerAId === "capA"
  const formerRegAccess = resolveMatchViewerAccess({
    ...teamMatch,
    rosterA: ["mateA"],
    viewerId: "capA",
  });
  assert.equal(formerRegAccess.side, null);
  assert.equal(formerRegAccess.entryUserId, null);

  // Dual-team conflict refuses submission and teammate compileOutput
  const conflictAccess = resolveMatchViewerAccess({
    ...teamMatch,
    rosterB: ["capB", "mateA"],
    viewerId: "mateA",
  });
  assert.equal(conflictAccess.conflict, true);
  assert.equal(conflictAccess.side, null);
  assert.equal(canSeeMatchCompileOutput({ viewerId: "mateA", isManager: false, submissionUserId: "capA", access: conflictAccess }), false);
  assert.equal(canSeeMatchCompileOutput({ viewerId: "mateA", isManager: true, submissionUserId: "capA", access: conflictAccess }), true);
});

test("seedPlayers & seedParticipants: Arena Rating seeding with CF fallback and deterministic tie-breaking", () => {
  assert.equal(normalizeSeedBy("arena"), "arena");
  assert.equal(normalizeSeedBy("cf"), "cf");
  assert.equal(normalizeSeedBy("unknown"), "cf");

  assert.equal(resolveEffectiveSeedRating({ rating: 1700, arenaRating: 1550 }, "arena"), 1550);
  assert.equal(resolveEffectiveSeedRating({ rating: 1700, arenaRating: null }, "arena"), 1700);
  assert.equal(resolveEffectiveSeedRating({ rating: 1700, arenaRating: 1550 }, "cf"), 1700);
  assert.equal(resolveEffectiveSeedRating({ rating: null, arenaRating: null }, "arena"), 0);

  const sameTime = new Date("2026-12-01T10:00:00Z");
  const earlier = new Date("2026-12-01T09:00:00Z");
  const candidates = [
    // Arena-unrated, CF 1500 (falls back to CF 1500)
    { userId: "u-cf-fallback", rating: 1500, arenaRating: null, registeredAt: earlier },
    // Arena-rated 1500 (beats CF-fallback 1500 on exact rating tie)
    { userId: "u-arena-1500", rating: 1200, arenaRating: 1500, registeredAt: sameTime },
    // Arena-rated 1750 (top seed in Arena mode even though CF is lower than u-cf-high)
    { userId: "u-arena-top", rating: 1400, arenaRating: 1750, registeredAt: sameTime },
    // Arena-unrated, CF 1650 (falls back to CF 1650 -> seed #2)
    { userId: "u-cf-high", rating: 1650, arenaRating: null, registeredAt: sameTime },
    // Exact tie on Arena rating & timestamp -> deterministic userId ASCII tie-break
    { userId: "u-tie-b", rating: 1100, arenaRating: 1300, registeredAt: sameTime },
    { userId: "u-tie-a", rating: 1100, arenaRating: 1300, registeredAt: sameTime },
  ];

  const arenaSeeded = seedParticipants(candidates, "seeded", "draw-1", "arena");
  assert.deepEqual(
    arenaSeeded.map((s) => [s.userId, s.seed, s.effectiveRating]),
    [
      ["u-arena-top", 1, 1750],
      ["u-cf-high", 2, 1650],
      ["u-arena-1500", 3, 1500],
      ["u-cf-fallback", 4, 1500],
      ["u-tie-a", 5, 1300],
      ["u-tie-b", 6, 1300],
    ],
  );

  // CF mode ignores arenaRating and uses CF rating with deterministic tie-breaking
  const cfSeeded = seedPlayers(candidates, "cf");
  assert.equal(cfSeeded[0].userId, "u-cf-high");
  assert.equal(cfSeeded[0].effectiveRating, 1650);
  assert.equal(cfSeeded[1].userId, "u-cf-fallback");
  assert.equal(cfSeeded[1].effectiveRating, 1500);

  // Team roster where max comes from CF fallback (1900) over a lower Arena-rated teammate (1100)
  // must NOT get arenaRating=1900 (no unearned Arena tie-break advantage)
  const mixedTeam = resolveTeamSeedRatings([
    { rating: 1000, arenaRating: 1100 },
    { rating: 1900, arenaRating: null },
  ]);
  assert.deepEqual(mixedTeam, { rating: 1900, arenaRating: null });

  // Team roster where highest effective rating comes from Arena preserves arenaRating
  const arenaLedTeam = resolveTeamSeedRatings([
    { rating: 1500, arenaRating: 1900 },
    { rating: 1700, arenaRating: null },
  ]);
  assert.deepEqual(arenaLedTeam, { rating: 1700, arenaRating: 1900 });

  // random & pot_balanced modes preserve Arena rating (with CF fallback) in effectiveRating
  const randomArena = seedParticipants(candidates, "random", "draw-2", "arena");
  const potArena = seedParticipants(
    candidates.map((c, i) => ({ ...c, tier: i < 2 ? "hard" : i < 4 ? "medium" : "easy" })),
    "pot_balanced",
    "draw-2",
    "arena",
  );
  for (const res of [randomArena, potArena]) {
    const byId = new Map(res.map((r) => [r.userId, r.effectiveRating]));
    assert.equal(byId.get("u-arena-top"), 1750);
    assert.equal(byId.get("u-cf-high"), 1650);
  }
});
