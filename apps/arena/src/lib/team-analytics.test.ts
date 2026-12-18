import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildActivityHeatmap,
  buildSharedCfRounds,
  buildWeeklyVelocity,
  classifyMomentum,
  computeManagerSummary,
  computeReadinessScore,
  computeSingleTeamAnalysis,
  detectMultiTeamConflicts,
  mapWeeklyVelocityBuckets,
  ratingBalanceLabel,
  ratingTierLabel,
  type ManagerTeamRow,
} from "./team-analytics";

describe("team-analytics pure helpers", () => {
  it("classifies rating balance spread accurately", () => {
    assert.equal(ratingBalanceLabel(null, 1), "Unrated");
    assert.equal(ratingBalanceLabel(150, 1), "Unrated");
    assert.equal(ratingBalanceLabel(180, 3), "Balanced");
    assert.equal(ratingBalanceLabel(350, 3), "Moderate gap");
    assert.equal(ratingBalanceLabel(600, 3), "Wide gap");
  });

  it("maps average rating to tiers", () => {
    assert.equal(ratingTierLabel(null), "Unrated");
    assert.equal(ratingTierLabel(1150), "< 1200");
    assert.equal(ratingTierLabel(1450), "1200–1599");
    assert.equal(ratingTierLabel(1750), "1600–1899");
    assert.equal(ratingTierLabel(2050), "1900+");
  });

  it("computes readiness score with floor at 0", () => {
    assert.equal(
      computeReadinessScore({
        isFull: true,
        missingCf: false,
        hasExternal: false,
        hasCoach: true,
        overdueCoaching: false,
        inactive14d: false,
        multiTeamConflict: false,
      }),
      100,
    );
    assert.equal(
      computeReadinessScore({
        isFull: false,
        missingCf: true,
        hasExternal: true,
        hasCoach: false,
        overdueCoaching: true,
        inactive14d: true,
        multiTeamConflict: true,
      }),
      0,
    );
  });
});

describe("computeSingleTeamAnalysis", () => {
  const now = new Date("2026-12-18T12:00:00Z");

  it("aggregates team strength, unique/overlap solves, topics, specialists, and deltas", () => {
    const res = computeSingleTeamAnalysis({
      now,
      windowDays: 30,
      coaching: {
        coaches: [{ id: "c1", name: "Coach Ali", cfHandle: "ali" }],
        openTasks: 2,
        overdueTasks: 1,
        doneTasks: 3,
        totalTasks: 6,
        completionPct: 50,
        doneGoals: 1,
        totalGoals: 2,
        activeIdeRooms: 1,
      },
      members: [
        {
          userId: "u1",
          name: "Alice",
          cfHandle: "alice_cf",
          role: "captain",
          isExternal: false,
          cfRating: 1650,
          cfMaxRating: 1700,
          batch: 2023,
        },
        {
          userId: "u2",
          name: "Bob",
          cfHandle: "bob_cf",
          role: "member",
          isExternal: false,
          cfRating: 1450,
          cfMaxRating: 1500,
          batch: 2024,
        },
        {
          userId: null,
          name: "Charlie",
          cfHandle: null,
          role: "member",
          isExternal: true,
          cfRating: null,
          cfMaxRating: null,
          batch: null,
        },
      ],
      solves: [
        // Both Alice and Bob solved 1000A (overlap!)
        {
          userId: "u1",
          problemKey: "1000A",
          problemRating: 1500,
          tags: ["dp", "greedy"],
          solvedAt: new Date("2026-12-10T10:00:00Z"),
        },
        {
          userId: "u2",
          problemKey: "1000A",
          problemRating: 1500,
          tags: ["dp", "greedy"],
          solvedAt: new Date("2026-12-11T10:00:00Z"),
        },
        // Alice solved 1000B (harder, dp + graphs)
        {
          userId: "u1",
          problemKey: "1000B",
          problemRating: 1900,
          tags: ["dp", "graphs"],
          solvedAt: new Date("2026-12-15T10:00:00Z"),
        },
        // Outside 30d window — should be excluded
        {
          userId: "u1",
          problemKey: "900Z",
          problemRating: 2100,
          tags: ["math"],
          solvedAt: new Date("2026-10-01T10:00:00Z"),
        },
      ],
      ratingChanges: [
        {
          userId: "u1",
          oldRating: 1600,
          newRating: 1650,
          ratingUpdateTime: new Date("2026-12-05T10:00:00Z"),
        },
        {
          userId: "u2",
          oldRating: 1470,
          newRating: 1450,
          ratingUpdateTime: new Date("2026-11-01T10:00:00Z"), // in 90d, outside 30d
        },
      ],
    });

    assert.equal(res.strength.avgRating, 1550);
    assert.equal(res.strength.ratingSpread, 200);
    assert.equal(res.strength.balanceLabel, "Balanced");
    assert.equal(res.strength.externalCount, 1);
    assert.equal(res.strength.ratingDelta30d, 50);
    assert.equal(res.strength.ratingDelta90d, 30);

    assert.equal(res.solves.totalSolves, 3);
    assert.equal(res.solves.uniqueProblems, 2);
    assert.equal(res.solves.overlapProblems, 1);
    assert.equal(res.solves.overlapRatePct, 50);
    assert.equal(res.solves.hardestSolveRating, 1900);
    assert.equal(res.solves.avgProblemRating, 1700);

    // Top tag should be dp with 2 unique solves, specialist Alice (2 solves)
    assert.equal(res.topics.topTags[0]?.tag, "dp");
    assert.equal(res.topics.topTags[0]?.uniqueSolves, 2);
    assert.equal(res.topics.topTags[0]?.specialistName, "Alice");
    assert.equal(res.topics.topTags[0]?.specialistCount, 2);

    // Weak core topics should have 0 solves (e.g., binary search / bitmasks)
    assert.equal(res.topics.weakCoreTopics[0]?.uniqueSolves, 0);

    // Per-member stats
    const alice = res.members.find((m) => m.userId === "u1")!;
    assert.equal(alice.solvesInWindow, 2);
    assert.equal(alice.hardestRating, 1900);
    assert.equal(alice.ratingDelta30d, 50);
    const charlie = res.members.find((m) => m.isExternal)!;
    assert.equal(charlie.solvesInWindow, 0);
  });
});

describe("detectMultiTeamConflicts & computeManagerSummary", () => {
  it("flags same-contest conflicts ahead of cross-contest multi-team members", () => {
    const conflicts = detectMultiTeamConflicts([
      {
        userId: "u1",
        name: "Same Contest Student",
        cfHandle: "sc1",
        studentId: "20230001",
        teamId: "t1",
        teamSlug: "alpha",
        teamName: "Alpha",
        contestLabel: "ICPC 2026",
      },
      {
        userId: "u1",
        name: "Same Contest Student",
        cfHandle: "sc1",
        studentId: "20230001",
        teamId: "t2",
        teamSlug: "beta",
        teamName: "Beta",
        contestLabel: "icpc 2026",
      },
      {
        userId: "u2",
        name: "Cross Contest Student",
        cfHandle: "cc1",
        studentId: "20230002",
        teamId: "t1",
        teamSlug: "alpha",
        teamName: "Alpha",
        contestLabel: "ICPC 2026",
      },
      {
        userId: "u2",
        name: "Cross Contest Student",
        cfHandle: "cc1",
        studentId: "20230002",
        teamId: "t3",
        teamSlug: "gamma",
        teamName: "Gamma",
        contestLabel: "JCPC 2026",
      },
    ]);

    assert.equal(conflicts.length, 2);
    assert.equal(conflicts[0]?.userId, "u1");
    assert.equal(conflicts[0]?.sameContestConflict, true);
    assert.deepEqual(conflicts[0]?.conflictingLabels, ["ICPC 2026"]);
    assert.equal(conflicts[1]?.userId, "u2");
    assert.equal(conflicts[1]?.sameContestConflict, false);
  });

  it("summarizes club-wide team distributions and issue counts", () => {
    const row: ManagerTeamRow = {
      id: "t1",
      name: "Alpha",
      slug: "alpha",
      contestLabel: "ICPC 2026",
      cfTeamName: null,
      visibility: "public",
      archivedAt: null,
      maxSize: 3,
      createdAt: new Date("2026-12-01T00:00:00Z"),
      members: [
        {
          userId: "u1",
          role: "captain",
          name: "Alice",
          email: "20230001@std.psut.edu.jo",
          cfHandle: "alice",
          cfRating: 1600,
          cfMaxRating: 1650,
          batch: 2023,
          studentId: "20230001",
          discordLinked: true,
        },
        {
          userId: "u2",
          role: "member",
          name: "Bob",
          email: "20240002@std.psut.edu.jo",
          cfHandle: null,
          cfRating: null,
          cfMaxRating: null,
          batch: 2024,
          studentId: "20240002",
          discordLinked: false,
        },
      ],
      coaches: [],
      avgRating: 1600,
      maxRating: 1600,
      minRating: 1600,
      combinedRating: 1600,
      ratingSpread: null,
      ratingDelta30d: 25,
      solves14d: 0,
      solves30d: 5,
      uniqueSolves30d: 4,
      hardest30d: 1700,
      lastSolveAt: new Date("2026-12-02T00:00:00Z"),
      openTasks: 0,
      overdueTasks: 2,
      doneTasks: 0,
      topTags: ["dp", "greedy"],
      icpcContestTitles: ["PSUT ICPC 2026"],
      issues: ["incomplete", "missing_cf", "no_coach", "overdue_coaching", "inactive_14d"],
      readinessScore: 20,
    };

    const summary = computeManagerSummary([row], []);
    assert.equal(summary.totalTeams, 1);
    assert.equal(summary.icpcSyncedTeams, 1);
    assert.equal(summary.incompleteTeams, 1);
    assert.equal(summary.uniqueArenaMembers, 2);
    assert.equal(summary.unlinkedCfMembers, 1);
    assert.equal(summary.unlinkedDiscordMembers, 1);
    assert.equal(summary.crossBatchTeams, 1);
    assert.equal(summary.issueCounts.incomplete, 1);
    assert.equal(summary.issueCounts.no_coach, 1);
    assert.equal(summary.issueCounts.overdue_coaching, 1);
    assert.equal(summary.byCoaching.coached, 0);
    assert.equal(summary.byCoaching.uncoached, 1);
    assert.equal(summary.byCoaching.overdue, 0);
    assert.equal(summary.byContestLabel[0]?.label, "ICPC 2026");
  });

  it("handles empty teams, all-time window (0), unrated problems, blank-label conflicts, and conflict scoping", () => {
    const now = new Date("2026-12-18T12:00:00Z");

    // Empty team / 0 solves
    const empty = computeSingleTeamAnalysis({
      members: [],
      solves: [],
      ratingChanges: [],
      windowDays: 30,
      now,
      coaching: null,
    });
    assert.equal(empty.strength.avgRating, null);
    assert.equal(empty.strength.balanceLabel, "Unrated");
    assert.equal(empty.solves.uniqueProblems, 0);
    assert.equal(empty.solves.overlapRatePct, 0);
    assert.equal(empty.velocity.momentum, "Inactive");
    assert.equal(empty.heatmap.days.length, 91);

    // windowDays: 0 includes old solves + handles unrated problems
    const allTime = computeSingleTeamAnalysis({
      members: [
        {
          userId: "u1",
          name: "Solo",
          cfHandle: "solo",
          role: "captain",
          isExternal: false,
          cfRating: null,
          cfMaxRating: null,
          batch: null,
        },
      ],
      solves: [
        {
          userId: "u1",
          problemKey: "100A",
          problemRating: null,
          tags: [],
          solvedAt: new Date("2024-01-01T00:00:00Z"),
        },
      ],
      ratingChanges: [],
      windowDays: 0,
      now,
      coaching: null,
    });
    assert.equal(allTime.solves.uniqueProblems, 1);
    assert.equal(allTime.solves.avgProblemRating, null);
    assert.equal(allTime.solves.difficultyBuckets[4]?.count, 1);

    // Blank / null labels must NOT trigger sameContestConflict
    const blankConflicts = detectMultiTeamConflicts([
      {
        userId: "u9",
        name: "Unlabelled",
        cfHandle: null,
        studentId: null,
        teamId: "t10",
        teamSlug: "t10",
        teamName: "Team 10",
        contestLabel: null,
      },
      {
        userId: "u9",
        name: "Unlabelled",
        cfHandle: null,
        studentId: null,
        teamId: "t11",
        teamSlug: "t11",
        teamName: "Team 11",
        contestLabel: "   ",
      },
    ]);
    assert.equal(blankConflicts.length, 1);
    assert.equal(blankConflicts[0]?.sameContestConflict, false);

    // Summary scopes conflicts strictly to visible rows
    const scoped = computeManagerSummary([], blankConflicts);
    assert.equal(scoped.conflicts.length, 0);
  });
});

describe("team-analytics v2 (velocity, quality, shared rounds, heatmap)", () => {
  const now = new Date("2026-12-18T12:00:00Z");

  it("classifies momentum and builds 8-week velocity buckets", () => {
    assert.equal(classifyMomentum(0, 0), "Inactive");
    assert.equal(classifyMomentum(0, 5), "Cooling");
    assert.equal(classifyMomentum(4, 0), "Rising");
    assert.equal(classifyMomentum(12, 8), "Rising");
    assert.equal(classifyMomentum(5, 10), "Cooling");
    assert.equal(classifyMomentum(10, 10), "Steady");

    const vel = buildWeeklyVelocity(
      [
        { problemKey: "1A", solvedAt: new Date("2026-12-17T10:00:00Z") },
        { problemKey: "1A", solvedAt: new Date("2026-12-17T11:00:00Z") }, // duplicate unique problem
        { problemKey: "1B", solvedAt: new Date("2026-12-16T10:00:00Z") },
      ],
      now,
      8,
    );
    assert.equal(vel.weeks.length, 8);
    assert.equal(vel.weeks[7]?.uniqueSolves, 2);
    assert.equal(vel.weeks[7]?.totalSolves, 3);
    assert.equal(vel.momentum, "Rising");
  });

  it("computes stretch solves, solo/hint ratio, wrong tries, shared CF rounds, and heatmap streaks", () => {
    const res = computeSingleTeamAnalysis({
      now,
      windowDays: 30,
      coaching: null,
      members: [
        {
          userId: "u1",
          name: "Alice",
          cfHandle: "alice",
          role: "captain",
          isExternal: false,
          cfRating: 1500,
          cfMaxRating: 1550,
          batch: 2023,
        },
        {
          userId: "u2",
          name: "Bob",
          cfHandle: "bob",
          role: "member",
          isExternal: false,
          cfRating: 1300,
          cfMaxRating: 1350,
          batch: 2024,
        },
      ],
      solves: [
        {
          userId: "u1",
          problemKey: "2000A",
          problemRating: 1600, // stretch (>= 1500)
          tags: ["dp"],
          solvedAt: new Date("2026-12-18T09:00:00Z"),
          help: false,
        },
        {
          userId: "u2",
          problemKey: "2000B",
          problemRating: 1200, // not stretch (< 1300)
          tags: ["greedy"],
          solvedAt: new Date("2026-12-17T09:00:00Z"),
          help: true,
        },
      ],
      tries: [
        { userId: "u1", problemKey: "2000A", wrong: 4 },
        { userId: "u2", problemKey: "2000B", wrong: 0 },
      ],
      ratingChanges: [
        {
          userId: "u1",
          contestId: 2050,
          contestName: "Codeforces Round 999",
          rank: 420,
          oldRating: 1470,
          newRating: 1500,
          ratingUpdateTime: new Date("2026-12-10T15:00:00Z"),
        },
        {
          userId: "u2",
          contestId: 2050,
          contestName: "Codeforces Round 999",
          rank: 910,
          oldRating: 1290,
          newRating: 1300,
          ratingUpdateTime: new Date("2026-12-10T15:00:00Z"),
        },
      ],
    });

    assert.equal(res.quality.stretchSolves, 1);
    assert.equal(res.quality.stretchRatePct, 50);
    assert.equal(res.quality.soloSolves, 1);
    assert.equal(res.quality.hintSolves, 1);
    assert.equal(res.quality.soloRatePct, 50);
    assert.equal(res.quality.avgWrongBeforeAc, 2);
    assert.equal(res.quality.struggledSolves, 1);

    assert.equal(res.contests.sharedCfRounds.length, 1);
    assert.equal(res.contests.sharedCfRounds[0]?.bestRank, 420);
    assert.equal(res.contests.sharedCfRounds[0]?.netDelta, 40);

    const hm = buildActivityHeatmap(
      [
        { problemKey: "2000A", solvedAt: new Date("2026-12-18T09:00:00Z") },
        { problemKey: "2000B", solvedAt: new Date("2026-12-17T09:00:00Z") },
      ],
      now,
      91,
    );
    assert.equal(hm.activeDays90d, 2);
    assert.equal(hm.currentStreakDays, 2);
    assert.equal(hm.longestStreak90d, 2);

    // Single-participant rounds are ignored by buildSharedCfRounds
    const soloRound = buildSharedCfRounds(
      [
        {
          userId: "u1",
          contestId: 2051,
          contestName: "Solo Round",
          rank: 100,
          oldRating: 1500,
          newRating: 1520,
          ratingUpdateTime: new Date("2026-12-12T15:00:00Z"),
        },
      ],
      new Map([
        [
          "u1",
          {
            userId: "u1",
            name: "Alice",
            cfHandle: "alice",
            role: "captain",
            isExternal: false,
            cfRating: 1500,
            cfMaxRating: 1550,
            batch: 2023,
          },
        ],
      ]),
    );
    assert.equal(soloRound.length, 0);
  });

  it("includes 35-85d solves in velocity/heatmap while excluding them from 30d quality/solves, and handles fallbacks", () => {
    const res = computeSingleTeamAnalysis({
      now,
      windowDays: 30,
      coaching: null,
      members: [
        {
          userId: "u1",
          name: "Rated",
          cfHandle: "rated",
          role: "captain",
          isExternal: false,
          cfRating: 1400,
          cfMaxRating: 1450,
          batch: 2023,
        },
        {
          userId: "u2",
          name: "Unrated",
          cfHandle: "unrated",
          role: "member",
          isExternal: false,
          cfRating: null,
          cfMaxRating: null,
          batch: 2024,
        },
      ],
      solves: [
        // 45 days ago: outside 30d solves/quality, inside 8w velocity & 90d heatmap
        {
          userId: "u1",
          problemKey: "1500A",
          problemRating: 1600,
          tags: ["dp"],
          solvedAt: new Date("2026-11-03T10:00:00Z"),
          help: null,
        },
        // 5 days ago by unrated member: falls back to team avgRating (1400), help=null counts as solo, no tries row
        {
          userId: "u2",
          problemKey: "1500B",
          problemRating: 1500,
          tags: ["math"],
          solvedAt: new Date("2026-12-13T10:00:00Z"),
          help: null,
        },
      ],
      tries: [],
      ratingChanges: [],
    });

    assert.equal(res.solves.uniqueProblems, 1);
    assert.equal(res.quality.stretchSolves, 1);
    assert.equal(res.quality.stretchRatePct, 100);
    assert.equal(res.quality.soloSolves, 1);
    assert.equal(res.quality.avgWrongBeforeAc, null);
    assert.equal(res.heatmap.activeDays90d, 2);
    assert.equal(res.velocity.prev4w, 1);
    assert.equal(res.velocity.recent4w, 1);

    const emptyVel = buildWeeklyVelocity([], now, 8);
    assert.equal(emptyVel.momentum, "Inactive");
    const emptyHm = buildActivityHeatmap([], now, 91);
    assert.equal(emptyHm.activeDays90d, 0);
    assert.equal(emptyHm.currentStreakDays, 0);

    // SQL weekly bucket mapper fills missing weeks with 0 and preserves exact uniqueSolves
    const mapped = mapWeeklyVelocityBuckets(
      [
        { bucket: 0, uniqueSolves: 5, totalSolves: 7 },
        { bucket: 7, uniqueSolves: 9, totalSolves: 12 },
      ],
      "2026-10-24",
      8,
    );
    assert.equal(mapped.length, 8);
    assert.equal(mapped[0]?.uniqueSolves, 5);
    assert.equal(mapped[3]?.uniqueSolves, 0);
    assert.equal(mapped[7]?.uniqueSolves, 9);

    // Exact wrong=3 threshold via joined solve.wrong counts as struggled; wrong=2 does not
    const thresholdRes = computeSingleTeamAnalysis({
      now,
      windowDays: 30,
      coaching: null,
      members: [
        {
          userId: "u1",
          name: "A",
          cfHandle: "a",
          role: "captain",
          isExternal: false,
          cfRating: 1400,
          cfMaxRating: 1400,
          batch: 2023,
        },
      ],
      solves: [
        {
          userId: "u1",
          problemKey: "1A",
          problemRating: 1400,
          tags: [],
          solvedAt: new Date("2026-12-17T10:00:00Z"),
          wrong: 3,
        },
        {
          userId: "u1",
          problemKey: "1B",
          problemRating: 1400,
          tags: [],
          solvedAt: new Date("2026-12-16T10:00:00Z"),
          wrong: 2,
        },
      ],
      ratingChanges: [],
    });
    assert.equal(thresholdRes.quality.struggledSolves, 1);
    assert.equal(thresholdRes.quality.avgWrongBeforeAc, 2.5);
  });
});
