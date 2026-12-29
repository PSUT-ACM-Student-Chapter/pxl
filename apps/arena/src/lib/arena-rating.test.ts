import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_ARENA_RATING_CONFIG } from "@pxl/rating";
import {
  buildArenaRatingPublishMessage,
  computeSemesterPodiumCounts,
  extractArenaRatingHighlights,
  extractSoloIcpcStandings,
  extractTournamentMatches,
  formatRatingDelta,
  parseStoredRatingConfig,
  summarizeArenaRatingYear,
  type SoloScoreboardCandidate,
  type TournamentMatchCandidate,
} from "./arena-rating-rules";
import { ARENA_RANK_MILESTONES, FAMILY_BY_ID } from "./badge-catalog";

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

  it("extracts Discord rating highlights (podium, top gainers, Kilo->Mega promotions) and escapes markdown", () => {
    const rows = [
      { userId: "u1", handle: "alice_cp", discordId: "123456789012345678", rank: 1, oldRating: 1410, newRating: 1495, delta: 85 },
      { userId: "u2", handle: "bob*star", discordId: null, rank: 2, oldRating: 1620, newRating: 1660, delta: 40 },
      { userId: "u3", handle: "carol", discordId: "not-a-snowflake", rank: 3, oldRating: null, newRating: 1320, delta: 1320 },
      { userId: "u4", handle: "dave", discordId: null, rank: 4, oldRating: 1500, newRating: 1465, delta: -35 },
    ];
    const h = extractArenaRatingHighlights(rows, "pxl");
    assert.equal(h.totalRated, 4);
    assert.equal(h.gained, 2);
    assert.equal(h.lost, 1);
    assert.deepEqual(h.podium.map((r) => r.userId), ["u1", "u2", "u3"]);
    assert.deepEqual(h.topGainers.map((r) => r.userId), ["u1", "u2"]);
    assert.equal(h.promotions.length, 2);
    assert.equal(h.promotions[0].fromTier, "Mega");
    assert.equal(h.promotions[0].toTier, "Giga");
    assert.equal(h.promotions[1].fromTier, "Kilo");
    assert.equal(h.promotions[1].toTier, "Mega");

    const msg = buildArenaRatingPublishMessage({
      sourceType: "icpc",
      sourceId: "00000000-0000-0000-0000-000000000001",
      title: "Whiskers Round #3",
      contestClass: "whiskers",
      url: "https://arena.psutacm.com/ratings",
      rankLadder: "pxl",
      rows,
    });
    assert.ok(msg);
    assert.ok(msg.content?.includes("alice\\_cp"));
    assert.equal(msg.embeds[0].fields.length, 3);
    assert.ok(msg.embeds[0].description.includes("Class: **Whiskers**"));
    assert.ok(msg.embeds[0].fields[0].value.includes("<@123456789012345678>"));
    assert.ok(!msg.embeds[0].fields[0].value.includes("not-a-snowflake"));
    assert.ok(msg.embeds[0].fields[2].value.includes("Kilo → **Mega**"));

    assert.equal(
      buildArenaRatingPublishMessage({
        sourceType: "tournament",
        sourceId: "t1",
        title: "Empty",
        url: "https://arena.psutacm.com/ratings",
        rows: [],
      }),
      null,
    );
  });

  it("counts completed-semester Top 3 finishes accurately with tie handling and registers Arena badge families", () => {
    const counts = computeSemesterPodiumCounts([
      // Semester 1: tie for 3rd place -> both u3 and u4 get Top 3, u5 does not
      { semesterId: "s1", userId: "u1", rating: 1800, maxRating: 1800, ratedCount: 5 },
      { semesterId: "s1", userId: "u2", rating: 1700, maxRating: 1720, ratedCount: 4 },
      { semesterId: "s1", userId: "u3", rating: 1600, maxRating: 1600, ratedCount: 3 },
      { semesterId: "s1", userId: "u4", rating: 1600, maxRating: 1590, ratedCount: 3 },
      { semesterId: "s1", userId: "u5", rating: 1500, maxRating: 1500, ratedCount: 3 },
      // Semester 2: u1 repeats Top 3, u6 has 0 rated events (ignored)
      { semesterId: "s2", userId: "u1", rating: 1850, maxRating: 1850, ratedCount: 4 },
      { semesterId: "s2", userId: "u5", rating: 1750, maxRating: 1750, ratedCount: 4 },
      { semesterId: "s2", userId: "u2", rating: 1650, maxRating: 1650, ratedCount: 4 },
      { semesterId: "s2", userId: "u6", rating: 2200, maxRating: 2200, ratedCount: 0 },
      // Semester 3: fewer than 3 rated players -> ignored
      { semesterId: "s3", userId: "u5", rating: 1900, maxRating: 1900, ratedCount: 2 },
      { semesterId: "s3", userId: "u2", rating: 1800, maxRating: 1800, ratedCount: 2 },
    ]);

    assert.equal(counts.get("u1"), 2);
    assert.equal(counts.get("u2"), 2);
    assert.equal(counts.get("u3"), 1);
    assert.equal(counts.get("u4"), 1);
    assert.equal(counts.get("u5"), 1);
    assert.equal(counts.get("u6"), undefined);

    // Badge catalog includes Kilo..Peta milestones and Semester Podium alongside existing CF badges
    assert.deepEqual(
      ARENA_RANK_MILESTONES.map((t) => [t.name, t.minRating]),
      [
        ["Kilo", 1250],
        ["Mega", 1450],
        ["Giga", 1650],
        ["Tera", 1850],
        ["Peta", 2050],
      ],
    );
    assert.ok(FAMILY_BY_ID.get("arena-rank"));
    assert.ok(FAMILY_BY_ID.get("arena-semester-podium"));
    assert.ok(FAMILY_BY_ID.get("level-up"));
  });

  it("summarizes yearly Arena Rating peak, net gain, and best mascot class for PXL Rewind", () => {
    assert.equal(summarizeArenaRatingYear([]), null);

    const summary = summarizeArenaRatingYear([
      // Placement round (oldRating: null) should not inflate netGain
      { occurredAt: new Date("2026-03-01T12:00:00Z"), contestClass: "socks", rank: 4, oldRating: null, newRating: 1310, delta: 1310, performance: 1420 },
      { occurredAt: new Date("2026-05-01T12:00:00Z"), contestClass: "whiskers", rank: 2, oldRating: 1310, newRating: 1480, delta: 170, performance: 1690 },
      { occurredAt: new Date("2026-09-01T12:00:00Z"), contestClass: "luna", rank: 6, oldRating: 1480, newRating: 1455, delta: -25, performance: 1610 },
      // Tournament (no mascot class)
      { occurredAt: new Date("2026-10-01T12:00:00Z"), contestClass: null, rank: 1, oldRating: 1455, newRating: 1520, delta: 65, performance: 1750 },
    ]);

    assert.ok(summary);
    assert.equal(summary.eventsPlayed, 4);
    assert.equal(summary.startRating, null);
    assert.equal(summary.endRating, 1520);
    assert.equal(summary.peakRating, 1520);
    assert.equal(summary.peakTier, "Mega");
    assert.equal(summary.netGain, 210); // +170 - 25 + 65
    assert.deepEqual(summary.bestMascotClass, {
      id: "whiskers",
      name: "Whiskers",
      bestPerformance: 1690,
      bestRank: 2,
      events: 1,
    });

    // Deterministic eventId tie-break when two events share the exact same occurredAt
    const sameTs = new Date("2026-06-01T12:00:00Z");
    const tiedOrder = summarizeArenaRatingYear([
      { eventId: "ev-b", occurredAt: sameTs, contestClass: "bo", rank: 1, oldRating: 1400, newRating: 1500, delta: 100, performance: 1650 },
      { eventId: "ev-a", occurredAt: sameTs, contestClass: "bo", rank: 3, oldRating: 1350, newRating: 1400, delta: 50, performance: 1500 },
    ]);
    assert.ok(tiedOrder);
    assert.equal(tiedOrder.startRating, 1350);
    assert.equal(tiedOrder.endRating, 1500);

    // Overlong handle is clipped safely and never produces empty Discord field values
    const longHandleMsg = buildArenaRatingPublishMessage({
      sourceType: "tournament",
      sourceId: "t2",
      title: "Long Name Cup",
      url: "https://arena.psutacm.com/ratings",
      rows: [
        { userId: "u1", handle: "x".repeat(500), rank: 1, oldRating: 1200, newRating: 1300, delta: 100 },
      ],
    });
    assert.ok(longHandleMsg);
    assert.ok(longHandleMsg.embeds[0].fields[0].value.length > 0);
    assert.ok(longHandleMsg.embeds[0].fields[0].value.length <= 1024);

    // Podium boundary: 3-way tie for 1st (1,1,1,4 -> 4th excluded) & 2-way tie for 1st (1,1,3 -> 3rd included)
    const tieBounds = computeSemesterPodiumCounts([
      { semesterId: "s-3way", userId: "a", rating: 1900, maxRating: 1900, ratedCount: 3 },
      { semesterId: "s-3way", userId: "b", rating: 1900, maxRating: 1900, ratedCount: 3 },
      { semesterId: "s-3way", userId: "c", rating: 1900, maxRating: 1900, ratedCount: 3 },
      { semesterId: "s-3way", userId: "d", rating: 1850, maxRating: 1850, ratedCount: 3 },
      { semesterId: "s-2way", userId: "x", rating: 1800, maxRating: 1800, ratedCount: 3 },
      { semesterId: "s-2way", userId: "y", rating: 1800, maxRating: 1800, ratedCount: 3 },
      { semesterId: "s-2way", userId: "z", rating: 1700, maxRating: 1700, ratedCount: 3 },
      { semesterId: "s-2way", userId: "w", rating: 1600, maxRating: 1600, ratedCount: 3 },
    ]);
    assert.equal(tieBounds.get("a"), 1);
    assert.equal(tieBounds.get("b"), 1);
    assert.equal(tieBounds.get("c"), 1);
    assert.equal(tieBounds.get("d"), undefined);
    assert.equal(tieBounds.get("x"), 1);
    assert.equal(tieBounds.get("y"), 1);
    assert.equal(tieBounds.get("z"), 1);
    assert.equal(tieBounds.get("w"), undefined);

    // Placement-only year has netGain=0 and respects non-pxl rankLadder ("cf")
    const placementOnly = summarizeArenaRatingYear(
      [
        { eventId: "ev-1", occurredAt: new Date("2026-04-01T12:00:00Z"), contestClass: "bo", rank: 1, oldRating: null, newRating: 1650, delta: 1650, performance: 1700 },
      ],
      "cf",
    );
    assert.ok(placementOnly);
    assert.equal(placementOnly.netGain, 0);
    assert.equal(placementOnly.peakTier, "Expert");
  });
});
