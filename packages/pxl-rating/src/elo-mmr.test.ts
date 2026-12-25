import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkRatedEligibility,
  CONTEST_CLASSES,
  DEFAULT_ARENA_RATING_CONFIG,
  normalizeRatingConfig,
  rateStandingsEvent,
  replayDualTracks,
  replayTrack,
  simulateSampleContest,
  tierDisplayName,
  tierForRating,
  TUNING_PRESETS,
  type CompetitorState,
  type ReplayEventInput,
} from "./index";

describe("@pxl/rating Elo-MMR engine", () => {
  it("produces strictly monotonic performance ratings and symmetric ties in small fields", () => {
    const standings = [
      { entityId: "u1", rank: 1 },
      { entityId: "u2", rank: 2 },
      { entityId: "u3", rank: 2 },
      { entityId: "u4", rank: 4 },
      { entityId: "u5", rank: 5 },
      { entityId: "u6", rank: 6 },
    ];
    const { changes } = rateStandingsEvent(standings, new Map(), {
      weight: 1.0,
      config: DEFAULT_ARENA_RATING_CONFIG,
    });

    assert.equal(changes.length, 6);
    assert.equal(changes[0].performance > changes[1].performance, true);
    // Exact tie yields identical performance and rating
    assert.equal(changes[1].performance, changes[2].performance);
    assert.equal(changes[1].newRating, changes[2].newRating);
    assert.equal(changes[2].performance > changes[3].performance, true);
    assert.equal(changes[3].performance > changes[4].performance, true);
    assert.equal(changes[4].performance > changes[5].performance, true);

    // Exact zero-inflation symmetry on equal priors with untied rankings
    const untied = rateStandingsEvent(
      [1, 2, 3, 4, 5, 6].map((rank) => ({ entityId: `p${rank}`, rank })),
      new Map(),
      { weight: 1.0, config: DEFAULT_ARENA_RATING_CONFIG },
    );
    const avgMu = [...untied.updatedStates.values()].reduce((s, x) => s + x.mu, 0) / 6;
    assert.ok(Math.abs(avgMu - DEFAULT_ARENA_RATING_CONFIG.initialMean) < 0.05);
  });

  it("moves newcomers faster than veterans for identical performance", () => {
    const states = new Map<string, CompetitorState>([
      [
        "vet",
        {
          entityId: "vet",
          mu: 1500,
          sigma: 105,
          ratedCount: 8,
          displayRating: 1494,
          maxRating: 1550,
        },
      ],
    ]);
    const standings = [
      { entityId: "newbie", rank: 1 },
      { entityId: "vet", rank: 1 },
      { entityId: "p3", rank: 3 },
      { entityId: "p4", rank: 4 },
      { entityId: "p5", rank: 5 },
      { entityId: "p6", rank: 6 },
    ];
    const { changes } = rateStandingsEvent(standings, states, { weight: 1.0 });
    const newbie = changes.find((c) => c.entityId === "newbie")!;
    const vet = changes.find((c) => c.entityId === "vet")!;
    assert.equal(newbie.performance, vet.performance);
    assert.ok(newbie.muAfter - newbie.muBefore > (vet.muAfter - vet.muBefore) * 2);
  });

  it("rolls up tournament matches into one event per player and rewards opponent strength", () => {
    // Seed a strong player and a weak player beforehand
    const seedEvent: ReplayEventInput = {
      eventId: "e0",
      semesterId: "s1",
      occurredAt: "2026-10-01T10:00:00Z",
      weight: 1.0,
      payload: {
        kind: "standings",
        standings: [
          { entityId: "strong", rank: 1 },
          { entityId: "midA", rank: 2 },
          { entityId: "midB", rank: 3 },
          { entityId: "weak", rank: 4 },
        ],
      },
    };
    const tourneyEvent: ReplayEventInput = {
      eventId: "t1",
      semesterId: "s1",
      occurredAt: "2026-10-08T10:00:00Z",
      weight: DEFAULT_ARENA_RATING_CONFIG.weights.tournamentMatch,
      payload: {
        kind: "matches",
        matches: [
          // midA loses to strong; midB loses to weak
          { playerAId: "strong", playerBId: "midA", scoreA: 1, round: 1 },
          { playerAId: "weak", playerBId: "midB", scoreA: 1, round: 1 },
          { playerAId: "strong", playerBId: "weak", scoreA: 1, round: 2 },
        ],
      },
    };
    const res = replayTrack([seedEvent, tourneyEvent]);
    const tOut = res.events[1];
    assert.equal(tOut.changes.length, 4);
    const midA = tOut.changes.find((c) => c.entityId === "midA")!;
    const midB = tOut.changes.find((c) => c.entityId === "midB")!;
    // Losing to strong hurts less than losing to weak
    assert.ok(midA.delta > midB.delta);
    // ratedCount bumped by 1 for the whole tournament, not per match
    const strong = tOut.changes.find((c) => c.entityId === "strong")!;
    assert.equal(strong.ratedCountAfter, 2);
    assert.deepEqual(strong.meta, { wins: 2, losses: 0, draws: 0, matches: 2 });
  });

  it("replays All-Time and Semester tracks deterministically and resets per semester", () => {
    const events: ReplayEventInput[] = [
      {
        eventId: "c1",
        semesterId: "fall-2026",
        occurredAt: "2026-10-01T12:00:00Z",
        weight: 1.0,
        payload: {
          kind: "standings",
          standings: [
            { entityId: "alice", rank: 1 },
            { entityId: "bob", rank: 2 },
            { entityId: "carol", rank: 3 },
            { entityId: "dave", rank: 4 },
          ],
        },
      },
      {
        eventId: "c2",
        semesterId: "spring-2027",
        occurredAt: "2027-02-01T12:00:00Z",
        weight: 1.0,
        payload: {
          kind: "standings",
          standings: [
            { entityId: "dave", rank: 1 },
            { entityId: "carol", rank: 2 },
            { entityId: "bob", rank: 3 },
            { entityId: "alice", rank: 4 },
          ],
        },
      },
    ];

    const dual1 = replayDualTracks(events);
    const dual2 = replayDualTracks([...events].reverse());

    // Deterministic regardless of input order
    assert.deepEqual(dual1.allTime.events, dual2.allTime.events);
    assert.equal(dual1.allTime.states.get("alice")?.ratedCount, 2);
    // Spring 2027 starts fresh: dave won its only contest, so dave leads Spring 2027
    const spring = dual1.semesters.get("spring-2027")!;
    assert.equal(spring.states.get("dave")?.ratedCount, 1);
    assert.ok(spring.states.get("dave")!.displayRating > spring.states.get("alice")!.displayRating);
  });

  it("converges cleanly in a 16-player 8-contest club semester simulation", () => {
    const n = 16;
    const trueSkill = Array.from({ length: n }, (_, i) => 1100 + i * 60);
    // Deterministic pseudo-random noise
    let seed = 42;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    const events: ReplayEventInput[] = [];
    for (let round = 0; round < 8; round++) {
      const scored = trueSkill.map((sk, idx) => ({
        entityId: `p${idx}`,
        score: sk + (nextRand() - 0.5) * 260,
      }));
      scored.sort((a, b) => b.score - a.score);
      events.push({
        eventId: `r${round}`,
        semesterId: "sem1",
        occurredAt: new Date(Date.UTC(2026, 9, 1 + round * 7)).toISOString(),
        weight: 1.0,
        payload: {
          kind: "standings",
          standings: scored.map((s, i) => ({ entityId: s.entityId, rank: i + 1 })),
        },
      });
    }

    const res = replayTrack(events);
    const topTrue = res.states.get("p15")!.displayRating;
    const botTrue = res.states.get("p0")!.displayRating;
    assert.ok(topTrue > botTrue + 300, `Expected clear separation: top=${topTrue}, bot=${botTrue}`);
    // Sigma converges near sigmaFloor by round 8
    assert.ok(res.states.get("p8")!.sigma < 130);
  });

  it("handles 200-player open contests quickly and accurately", () => {
    const standings = Array.from({ length: 200 }, (_, i) => ({ entityId: `u${i}`, rank: i + 1 }));
    const t0 = performance.now();
    const { changes } = rateStandingsEvent(standings, new Map(), {
      weight: 1.0,
      config: { ...TUNING_PRESETS.large_open.config, rankLadder: "pxl" },
    });
    const elapsed = performance.now() - t0;
    assert.equal(changes.length, 200);
    assert.ok(changes[0].performance > 2100);
    assert.ok(changes[199].performance < 900);
    assert.ok(elapsed < 500, `Expected <500ms for 200 players, got ${elapsed.toFixed(1)}ms`);
  });

  it("validates configs, rank ladders, eligibility gates, and simulator output", () => {
    const cfg = normalizeRatingConfig({
      preset: "custom",
      rankLadder: "cf",
      initialMean: 99999,
      beta: -50,
      minParticipants: { icpcSolo: 1 },
    });
    assert.equal(cfg.initialMean, 2200);
    assert.equal(cfg.beta, 80);
    assert.equal(cfg.minParticipants.icpcSolo, 4);
    assert.equal(cfg.rankLadder, "cf");

    assert.equal(tierDisplayName(tierForRating(1500, "pxl"), "pxl"), "Mega");
    assert.equal(tierDisplayName(tierForRating(1500, "cf"), "cf"), "Arena Specialist");
    assert.equal(tierDisplayName(tierForRating(null, "pxl"), "pxl"), "Unrated");

    // Socks (< 1400) rejects a 1500 player for rated play; Luna (>= 1400) rejects unrated
    const socksGate = {
      ratedMinRating: CONTEST_CLASSES.socks.defaultMinRating,
      ratedMaxRating: CONTEST_CLASSES.socks.defaultMaxRating,
      allowUnrated: CONTEST_CLASSES.socks.defaultAllowUnrated,
    };
    assert.equal(checkRatedEligibility(1300, socksGate).eligible, true);
    assert.equal(checkRatedEligibility(null, socksGate).eligible, true);
    assert.equal(checkRatedEligibility(1500, socksGate).eligible, false);

    const lunaGate = {
      ratedMinRating: CONTEST_CLASSES.luna.defaultMinRating,
      ratedMaxRating: CONTEST_CLASSES.luna.defaultMaxRating,
      allowUnrated: CONTEST_CLASSES.luna.defaultAllowUnrated,
    };
    assert.equal(checkRatedEligibility(null, lunaGate).eligible, false);
    assert.equal(checkRatedEligibility(1450, lunaGate).eligible, true);

    const sim = simulateSampleContest(DEFAULT_ARENA_RATING_CONFIG);
    assert.equal(sim.length, 6);
    assert.equal(sim[0].role, "newcomer");
    assert.ok(sim[0].performance > sim[5].performance);
  });

  it("defends against NaN weights, NaN ranks, and invalid occurredAt timestamps without poisoning ratings", () => {
    const { changes } = rateStandingsEvent(
      [
        { entityId: "u1", rank: 1 },
        { entityId: "u2", rank: Number.NaN },
        { entityId: "u3", rank: 2 },
        { entityId: "u4", rank: 3 },
      ],
      new Map(),
      { weight: Number.NaN, config: DEFAULT_ARENA_RATING_CONFIG },
    );
    assert.equal(changes.length, 3);
    assert.ok(changes.every((c) => Number.isFinite(c.newRating) && Number.isFinite(c.performance)));

    const replayed = replayTrack([
      {
        eventId: "bad-date",
        semesterId: "s1",
        occurredAt: "not-a-timestamp",
        weight: 1.0,
        payload: {
          kind: "standings",
          standings: [
            { entityId: "u1", rank: 1 },
            { entityId: "u2", rank: 2 },
          ],
        },
      },
      {
        eventId: "good-date",
        semesterId: "s1",
        occurredAt: "2026-10-01T10:00:00Z",
        weight: 1.0,
        payload: {
          kind: "standings",
          standings: [
            { entityId: "u2", rank: 1 },
            { entityId: "u1", rank: 2 },
          ],
        },
      },
    ]);
    assert.equal(replayed.events.length, 2);
    assert.equal(replayed.events[0].eventId, "bad-date");
    assert.ok(Number.isFinite(replayed.states.get("u1")!.displayRating));
  });

  it("honors per-event snapshotted config during normal replay and overrides it on global recompute", () => {
    const conservative = { ...TUNING_PRESETS.conservative.config, rankLadder: "pxl" as const };
    const smallClub = { ...TUNING_PRESETS.small_club.config, rankLadder: "pxl" as const };
    const ev: ReplayEventInput = {
      eventId: "e-snap",
      semesterId: "s1",
      occurredAt: "2026-10-01T12:00:00Z",
      weight: 1.0,
      config: conservative,
      payload: {
        kind: "standings",
        standings: [
          { entityId: "u1", rank: 1 },
          { entityId: "u2", rank: 2 },
          { entityId: "u3", rank: 3 },
          { entityId: "u4", rank: 4 },
        ],
      },
    };
    const snapReplay = replayDualTracks([ev], { defaultConfig: smallClub });
    const overrideReplay = replayDualTracks([ev], { defaultConfig: smallClub, overrideConfig: smallClub });
    const snapGain = snapReplay.allTime.states.get("u1")!.mu - conservative.initialMean;
    const overrideGain = overrideReplay.allTime.states.get("u1")!.mu - smallClub.initialMean;
    // Small-club preset has larger initialSigma (300 vs 220), so overriding yields a bigger move
    assert.ok(overrideGain > snapGain);
  });

  it("handles n < 2, duplicate entityId, and all-tied standings cleanly", () => {
    const solo = rateStandingsEvent([{ entityId: "only", rank: 1 }], new Map(), { weight: 1.0 });
    assert.equal(solo.changes.length, 0);

    const dup = rateStandingsEvent(
      [
        { entityId: "u1", rank: 1 },
        { entityId: "u1", rank: 3 },
        { entityId: "u2", rank: 2 },
      ],
      new Map(),
      { weight: 1.0 },
    );
    assert.equal(dup.changes.length, 2);
    assert.equal(dup.changes[0].entityId, "u1");
    assert.equal(dup.changes[0].rank, 1);

    const allTied = rateStandingsEvent(
      [
        { entityId: "a", rank: 1 },
        { entityId: "b", rank: 1 },
        { entityId: "c", rank: 1 },
        { entityId: "d", rank: 1 },
      ],
      new Map(),
      { weight: 1.0 },
    );
    assert.equal(allTied.changes.length, 4);
    assert.ok(allTied.changes.every((c) => c.newRating === allTied.changes[0].newRating));
  });

  it("preserves maxRating monotonicity after a loss and handles tournament draws", () => {
    const res = replayTrack([
      {
        eventId: "t1",
        semesterId: "s1",
        occurredAt: "2026-10-01T10:00:00Z",
        weight: 0.35,
        payload: {
          kind: "matches",
          matches: [
            { playerAId: "u1", playerBId: "u2", scoreA: 1, round: 1 },
            { playerAId: "u3", playerBId: "u4", scoreA: 0.5, round: 1 },
          ],
        },
      },
      {
        eventId: "t2",
        semesterId: "s1",
        occurredAt: "2026-10-08T10:00:00Z",
        weight: 1.0,
        payload: {
          kind: "standings",
          standings: [
            { entityId: "u2", rank: 1 },
            { entityId: "u3", rank: 2 },
            { entityId: "u4", rank: 3 },
            { entityId: "u1", rank: 4 },
          ],
        },
      },
    ]);
    const drawRow = res.events[0].changes.find((c) => c.entityId === "u3")!;
    assert.deepEqual(drawRow.meta, { wins: 0, losses: 0, draws: 1, matches: 1 });
    const u1AfterWin = res.events[0].changes.find((c) => c.entityId === "u1")!.newRating;
    const u1State = res.states.get("u1")!;
    assert.ok(u1State.displayRating < u1AfterWin);
    assert.equal(u1State.maxRating, u1AfterWin);
  });

  it("enforces exact inclusive rating-band boundaries on Socks and Luna", () => {
    const socksGate = {
      ratedMinRating: CONTEST_CLASSES.socks.defaultMinRating,
      ratedMaxRating: CONTEST_CLASSES.socks.defaultMaxRating,
      allowUnrated: CONTEST_CLASSES.socks.defaultAllowUnrated,
    };
    assert.equal(checkRatedEligibility(1399, socksGate).eligible, true);
    assert.equal(checkRatedEligibility(1400, socksGate).eligible, false);

    const lunaGate = {
      ratedMinRating: CONTEST_CLASSES.luna.defaultMinRating,
      ratedMaxRating: CONTEST_CLASSES.luna.defaultMaxRating,
      allowUnrated: CONTEST_CLASSES.luna.defaultAllowUnrated,
    };
    assert.equal(checkRatedEligibility(1399, lunaGate).eligible, false);
    assert.equal(checkRatedEligibility(1400, lunaGate).eligible, true);
  });
});
