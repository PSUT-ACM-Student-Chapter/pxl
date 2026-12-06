import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildRoundAnalysis, classifyDivision, shortContestName } from "./round-analysis";

describe("classifyDivision", () => {
  it("classifies standard Codeforces contest titles", () => {
    assert.equal(classifyDivision("Codeforces Round 1139 (Div. 2)"), "Div. 2");
    assert.equal(classifyDivision("Codeforces Round 1010 (Div. 1, Unrated)"), "Div. 1");
    assert.equal(classifyDivision("Codeforces Round 999 (Div. 1 + Div. 2)"), "Div. 1+2");
    assert.equal(classifyDivision("Codeforces Round 1005 (Div. 3)"), "Div. 3");
    assert.equal(classifyDivision("Codeforces Round 1001 (Div. 4)"), "Div. 4");
    assert.equal(classifyDivision("Educational Codeforces Round 176 (Rated for Div. 2)"), "Edu");
    assert.equal(classifyDivision("Codeforces Global Round 28"), "Global");
    assert.equal(classifyDivision("Hello 2026"), "Other");
  });
});

describe("shortContestName", () => {
  it("produces compact labels for charts", () => {
    assert.equal(shortContestName("Codeforces Round 1139 (Div. 2)"), "CF #1139 (D2)");
    assert.equal(shortContestName("Educational Codeforces Round 176 (Rated for Div. 2)"), "Edu #176");
    assert.equal(shortContestName("Codeforces Global Round 28"), "Global #28");
  });
});

describe("buildRoundAnalysis", () => {
  it("handles empty input gracefully", () => {
    const res = buildRoundAnalysis({ ratings: [], contests: [], solves: [], liveEvents: [], problems: [] });
    assert.equal(res.summary.rounds, 0);
    assert.equal(res.recentUpsolves.length, 0);
    assert.equal(res.funnel.length, 0);
  });

  it("computes divisions, member form, participant-only upsolves, funnel (ignoring post-AC WAs), highlights, tiers, and promotions", () => {
    const t1 = Date.UTC(2026, 9, 1, 17, 0, 0);
    const t2 = Date.UTC(2026, 9, 8, 17, 0, 0);

    const res = buildRoundAnalysis({
      ratings: [
        { userId: "u1", handle: "alice", contestId: 2001, contestName: "Codeforces Round 1100 (Div. 2)", rank: 500, oldRating: 1580, newRating: 1620, at: t1 },
        { userId: "u2", handle: "bob", contestId: 2001, contestName: "Codeforces Round 1100 (Div. 2)", rank: 2500, oldRating: 1220, newRating: 1180, at: t1 },
        // Negative starting rating losing more points: must NOT count as a promotion
        { userId: "u3", handle: "neg", contestId: 2001, contestName: "Codeforces Round 1100 (Div. 2)", rank: 8000, oldRating: -10, newRating: -40, at: t1 },
        { userId: "u1", handle: "alice", contestId: 2002, contestName: "Codeforces Round 1101 (Div. 3)", rank: 200, oldRating: 1620, newRating: 1670, at: t2 },
      ],
      contests: [
        { contestId: 2001, endsAt: t1 - 30 * 60_000 },
        { contestId: 2002, endsAt: t2 - 30 * 60_000 },
      ],
      solves: [
        // In-contest solve (before endsAt): must NOT count as upsolve
        { userId: "u1", contestId: 2001, solvedAt: t1 - 60 * 60_000 },
        // Post-contest upsolve by participant u2
        { userId: "u2", contestId: 2001, solvedAt: t1 + 3600_000 },
        // Post-contest practice solve by non-participant u2 on contest 2002: must NOT inflate upsolves
        { userId: "u2", contestId: 2002, solvedAt: t2 + 3600_000 },
      ],
      liveEvents: [
        { userId: "u1", contestId: 2001, problemIndex: "A", verdict: "OK" },
        // Post-AC wrong resubmission by u1: must NOT inflate avgWrongBeforeAc
        { userId: "u1", contestId: 2001, problemIndex: "A", verdict: "WRONG_ANSWER" },
        { userId: "u2", contestId: 2001, problemIndex: "A", verdict: "WRONG_ANSWER" },
        { userId: "u2", contestId: 2001, problemIndex: "A", verdict: "OK" },
        { userId: "u1", contestId: 2001, problemIndex: "B", verdict: "OK" },
        { userId: "u2", contestId: 2001, problemIndex: "B", verdict: "WRONG_ANSWER" },
      ],
      problems: [
        { contestId: 2001, index: "A", rating: 800, tags: ["greedy"] },
        { contestId: 2001, index: "B", rating: 1200, tags: ["dp", "greedy"] },
        { contestId: 2001, index: "C", rating: 1600, tags: ["dp"] },
      ],
    });

    assert.equal(res.summary.rounds, 2);
    assert.equal(res.summary.uniqueMembers, 3);
    assert.equal(res.summary.participations, 4);
    assert.equal(res.summary.promotions, 1); // only alice 1580 -> 1620 (not neg -10 -> -40)
    assert.equal(res.summary.drops, 1); // bob 1220 -> 1180
    assert.equal(res.summary.totalUpsolves, 1); // non-participant solve on 2002 excluded
    assert.equal(res.summary.liveSweptRounds, 1);

    assert.equal(res.recentUpsolves.length, 2);
    assert.equal(res.recentUpsolves[0].contestId, 2002); // newest first
    assert.equal(res.recentUpsolves[0].upsolves, 0);
    assert.equal(res.recentUpsolves[1].contestId, 2001);
    assert.equal(res.recentUpsolves[1].upsolves, 1);

    assert.equal(res.divisions.length, 2);
    assert.equal(res.divisions[0].division, "Div. 2");
    assert.equal(res.divisions[1].division, "Div. 3");

    assert.equal(res.members[0].handle, "alice");
    assert.equal(res.members[0].totalDelta, 90);
    assert.equal(res.members.find((m) => m.handle === "bob")?.upsolves, 1);

    const slotA = res.funnel.find((f) => f.slot === "A");
    const slotB = res.funnel.find((f) => f.slot === "B");
    const slotC = res.funnel.find((f) => f.slot === "C");
    assert.equal(slotA?.solveRate, 100);
    assert.equal(slotA?.avgWrongBeforeAc, 0.5); // post-AC WA ignored
    assert.equal(slotB?.solveRate, 50);
    assert.equal(slotC?.solveRate, 0);

    assert.equal(res.highlights.peakTurnout?.count, 3);
    assert.equal(res.highlights.bestPlace?.rank, 200);
    assert.equal(res.highlights.ironman?.handle, "alice");
    assert.equal(res.recentPromotions.length, 1);
    assert.equal(res.recentPromotions[0].handle, "alice");
    assert.equal(res.recentPromotions[0].to, "Expert");
    assert.ok(res.tiers.some((t) => t.tier === "Pupil" && t.upsolveRate === 100));
  });
});
