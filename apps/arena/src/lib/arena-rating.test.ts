import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_ARENA_RATING_CONFIG } from "@pxl/rating";
import {
  extractSoloIcpcStandings,
  extractTournamentMatches,
  formatRatingDelta,
  parseStoredRatingConfig,
  type SoloScoreboardCandidate,
  type TournamentMatchCandidate,
} from "./arena-rating-rules";

describe("Arena rating rules & extractors", () => {
  it("extracts Solo ICPC standings, skips 0-submission no-shows, and flags unlinked/multi-member seats", () => {
    const rows: SoloScoreboardCandidate[] = [
      { teamId: "t1", teamName: "Alice", category: "official", isDisqualified: false, rank: 1, solved: 4, penalty: 120, hasSubmission: true, linkedUserIds: ["u1"] },
      { teamId: "t2", teamName: "Bob", category: "official", isDisqualified: false, rank: 2, solved: 3, penalty: 90, hasSubmission: true, linkedUserIds: ["u2"] },
      { teamId: "t3", teamName: "Carol", category: "official", isDisqualified: false, rank: 2, solved: 3, penalty: 90, hasSubmission: true, linkedUserIds: ["u3"] },
      { teamId: "t4", teamName: "Dave", category: "official", isDisqualified: false, rank: 4, solved: 1, penalty: 40, hasSubmission: true, linkedUserIds: ["u4"] },
      // Unofficial senior: excluded quietly
      { teamId: "t5", teamName: "SeniorOOC", category: "unofficial", isDisqualified: false, rank: 0, solved: 5, penalty: 80, hasSubmission: true, linkedUserIds: ["u5"] },
      // Registered but 0 submissions: skipped without hurting rating
      { teamId: "t6", teamName: "NoShow", category: "official", isDisqualified: false, rank: 5, solved: 0, penalty: 0, hasSubmission: false, linkedUserIds: ["u6"] },
      // Unlinked official seat who submitted: flagged
      { teamId: "t7", teamName: "GuestSeat", category: "official", isDisqualified: false, rank: 5, solved: 1, penalty: 60, hasSubmission: true, linkedUserIds: [] },
      // Multi-member official seat: flagged
      { teamId: "t8", teamName: "Duo", category: "official", isDisqualified: false, rank: 5, solved: 2, penalty: 70, hasSubmission: true, linkedUserIds: ["u8a", "u8b"] },
      // Disqualified: excluded
      { teamId: "t9", teamName: "DQ", category: "official", isDisqualified: true, rank: 0, solved: 4, penalty: 50, hasSubmission: true, linkedUserIds: ["u9"] },
    ];

    const res = extractSoloIcpcStandings(rows, DEFAULT_ARENA_RATING_CONFIG);
    assert.equal(res.blockingError, null);
    assert.equal(res.standings.length, 4);
    assert.deepEqual(
      res.standings.map((s) => ({ id: s.entityId, rank: s.rank })),
      [
        { id: "u1", rank: 1 },
        { id: "u2", rank: 2 },
        { id: "u3", rank: 2 },
        { id: "u4", rank: 4 },
      ],
    );
    assert.equal(res.skippedNoSubmissions.length, 1);
    assert.equal(res.skippedNoSubmissions[0].userId, "u6");
    assert.equal(res.unlinkedOfficial.length, 1);
    assert.equal(res.multiMemberOfficial.length, 1);
    // Below recommended 6 (4 >= floor 4) produces a warning, not a block
    assert.ok(res.warnings.some((w) => w.includes("recommended minimum")));
  });

  it("blocks Solo ICPC extraction when fewer than 4 active rated participants exist", () => {
    const rows: SoloScoreboardCandidate[] = [
      { teamId: "t1", teamName: "A", category: "official", isDisqualified: false, rank: 1, solved: 2, penalty: 50, hasSubmission: true, linkedUserIds: ["u1"] },
      { teamId: "t2", teamName: "B", category: "official", isDisqualified: false, rank: 2, solved: 1, penalty: 30, hasSubmission: true, linkedUserIds: ["u2"] },
      { teamId: "t3", teamName: "C", category: "official", isDisqualified: false, rank: 3, solved: 0, penalty: 0, hasSubmission: false, linkedUserIds: ["u3"] },
    ];
    const res = extractSoloIcpcStandings(rows);
    assert.ok(res.blockingError);
  });

  it("extracts played tournament matches chronologically and skips byes and forfeits", () => {
    const t0 = new Date("2026-11-01T12:00:00Z");
    const t1 = new Date("2026-11-01T13:00:00Z");
    const matches: TournamentMatchCandidate[] = [
      { id: "m3", round: 2, slot: 1, status: "finished", playerAId: "u1", playerBId: "u3", winnerId: "u1", isDraw: false, forfeitedBy: null, finishedAt: t1 },
      { id: "m1", round: 1, slot: 1, status: "finished", playerAId: "u1", playerBId: "u2", winnerId: "u1", isDraw: false, forfeitedBy: null, finishedAt: t0 },
      { id: "m2", round: 1, slot: 2, status: "finished", playerAId: "u3", playerBId: "u4", winnerId: null, isDraw: true, forfeitedBy: null, finishedAt: t0 },
      { id: "m4", round: 1, slot: 3, status: "finished", playerAId: "u5", playerBId: "u6", winnerId: "u5", isDraw: false, forfeitedBy: "u6", finishedAt: t0 },
      { id: "m5", round: 1, slot: 4, status: "bye", playerAId: "u7", playerBId: null, winnerId: "u7", isDraw: false, forfeitedBy: null, finishedAt: t0 },
    ];
    const res = extractTournamentMatches(matches);
    assert.equal(res.blockingError, null);
    assert.equal(res.matches.length, 3);
    // Round 1 comes before Round 2
    assert.equal(res.matches[0].round, 1);
    assert.equal(res.matches[1].scoreA, 0.5);
    assert.equal(res.matches[2].round, 2);
    assert.equal(res.skippedForfeits, 1);
    assert.equal(res.skippedByes, 1);
  });

  it("keeps the highest-ranked seat when duplicate seats for a user arrive unsorted", () => {
    const rows: SoloScoreboardCandidate[] = [
      { teamId: "t-low", teamName: "Alice (late)", category: "official", isDisqualified: false, rank: 4, solved: 1, penalty: 120, hasSubmission: true, linkedUserIds: ["u1"] },
      { teamId: "t2", teamName: "Bob", category: "official", isDisqualified: false, rank: 2, solved: 3, penalty: 80, hasSubmission: true, linkedUserIds: ["u2"] },
      { teamId: "t3", teamName: "Carol", category: "official", isDisqualified: false, rank: 3, solved: 2, penalty: 60, hasSubmission: true, linkedUserIds: ["u3"] },
      { teamId: "t4", teamName: "Dave", category: "official", isDisqualified: false, rank: 5, solved: 1, penalty: 150, hasSubmission: true, linkedUserIds: ["u4"] },
      { teamId: "t-high", teamName: "Alice (main)", category: "official", isDisqualified: false, rank: 1, solved: 4, penalty: 90, hasSubmission: true, linkedUserIds: ["u1"] },
    ];
    const res = extractSoloIcpcStandings(rows, DEFAULT_ARENA_RATING_CONFIG);
    assert.equal(res.blockingError, null);
    assert.equal(res.standings.length, 4);
    assert.equal(res.standings[0].entityId, "u1");
    assert.equal(res.standings[0].rank, 1);
    assert.equal(res.standings[0].meta?.solved, 4);
  });

  it("blocks tournament extraction when forfeits reduce active players below 4", () => {
    const t0 = new Date("2026-11-01T12:00:00Z");
    const matches: TournamentMatchCandidate[] = [
      { id: "m1", round: 1, slot: 1, status: "finished", playerAId: "u1", playerBId: "u2", winnerId: "u1", isDraw: false, forfeitedBy: null, finishedAt: t0 },
      { id: "m2", round: 1, slot: 2, status: "finished", playerAId: "u3", playerBId: "u4", winnerId: "u3", isDraw: false, forfeitedBy: "u4", finishedAt: t0 },
      { id: "m3", round: 2, slot: 1, status: "finished", playerAId: "u1", playerBId: "u3", winnerId: "u1", isDraw: false, forfeitedBy: null, finishedAt: t0 },
    ];
    const res = extractTournamentMatches(matches);
    assert.ok(res.blockingError);
    assert.equal(res.skippedForfeits, 1);
  });

  it("parses stored kv config safely and formats rating deltas", () => {
    assert.deepEqual(parseStoredRatingConfig("not-json"), DEFAULT_ARENA_RATING_CONFIG);
    assert.equal(formatRatingDelta(42, null), "NEW");
    assert.equal(formatRatingDelta(42, 1200), "+42");
    assert.equal(formatRatingDelta(-18, 1200), "−18");
    assert.equal(formatRatingDelta(0, 1200), "0");
  });
});
