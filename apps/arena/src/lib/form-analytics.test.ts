import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAnalyticsClipboardSummary,
  computeFormAnalytics,
  extractBatchFromStudentId,
  parsePartySizeHint,
  type AnalyticsResponseInput,
} from "./form-analytics";
import { FORM_TEMPLATES, type FormSchema } from "./form-schema";

function makeResponse(
  id: string,
  overrides: Partial<AnalyticsResponseInput> = {},
): AnalyticsResponseInput {
  return {
    id,
    submittedIso: "2026-12-03T10:00:00.000Z",
    submittedDay: "2026-12-03",
    accountHandle: `user_${id}`,
    accountName: `User ${id}`,
    accountEmail: `${id}@std.psut.edu.jo`,
    userRating: null,
    answers: {},
    ...overrides,
  };
}

test("parsePartySizeHint extracts team sizes from numbers and labels", () => {
  assert.equal(parsePartySizeHint(3), 3);
  assert.equal(parsePartySizeHint("2"), 2);
  assert.equal(parsePartySizeHint("Solo (You will be paired up)"), 1);
  assert.equal(parsePartySizeHint("Team of 2"), 2);
  assert.equal(parsePartySizeHint("Team of 3"), 3);
  assert.equal(parsePartySizeHint("4 members"), 4);
  assert.equal(parsePartySizeHint("Pair"), 2);
  assert.equal(parsePartySizeHint("Trio"), 3);
  assert.equal(parsePartySizeHint("20240123"), null);
  assert.equal(parsePartySizeHint(""), null);
});

test("contest template: accurately counts registered users, solos, teams of 2, and teams of 3", () => {
  const contest = FORM_TEMPLATES.find((t) => t.id === "contest")!.schema;
  const nowMs = Date.parse("2026-12-04T02:00:00.000Z");

  const responses: AnalyticsResponseInput[] = [
    // Solo 1
    makeResponse("r1", {
      submittedIso: "2026-12-03T12:00:00.000Z",
      submittedDay: "2026-12-03",
      userRating: 1350,
      answers: {
        q_name: "Lina Ahmad",
        q_sid: "20240101",
        q_mode: "Solo (You will be paired up with a team)",
      },
    }),
    // Solo 2
    makeResponse("r2", {
      submittedIso: "2026-12-03T15:00:00.000Z",
      submittedDay: "2026-12-03",
      userRating: 1100,
      answers: {
        q_name: "Zaid Omar",
        q_sid: "20240102",
        q_mode: "Solo (You will be paired up with a team)",
      },
    }),
    // Team of 2
    makeResponse("r3", {
      submittedIso: "2026-12-02T10:00:00.000Z",
      submittedDay: "2026-12-02",
      userRating: 1650,
      answers: {
        q_name: "Sara Khaled",
        q_sid: "20230201",
        q_mode: "Team (2–3 members)",
        q_tname: "DP Wizards",
        q_m2_name: "Omar Ali",
        q_m2_sid: "20230202",
      },
    }),
    // Team of 3
    makeResponse("r4", {
      submittedIso: "2026-12-03T20:00:00.000Z",
      submittedDay: "2026-12-03",
      userRating: 1950,
      answers: {
        q_name: "Tariq Nassar",
        q_sid: "20220301",
        q_mode: "Team (2–3 members)",
        q_tname: "AC Hunters",
        q_m2_name: "Yara Saleh",
        q_m2_sid: "20220302",
        q_m3_name: "Hadi Rami",
        q_m3_sid: "20220303",
      },
    }),
    // Second Team of 3
    makeResponse("r5", {
      submittedIso: "2026-12-04T00:30:00.000Z",
      submittedDay: "2026-12-04",
      userRating: null,
      answers: {
        q_name: "Nour Hasan",
        q_sid: "20240401",
        q_mode: "Team (2–3 members)",
        q_tname: "SegTree Squad",
        q_m2_name: "Rami Fawzi",
        q_m2_sid: "20240402",
        q_m3_name: "Dina Qasem",
        q_m3_sid: "20240403",
      },
    }),
  ];

  const analytics = computeFormAnalytics(contest, responses, { category: "contest", nowMs });

  assert.equal(analytics.hasTeamStructure, true);
  assert.equal(analytics.totalResponses, 5);
  assert.equal(analytics.totalUsers, 10); // 1 + 1 + 2 + 3 + 3
  assert.equal(analytics.soloCount, 2);
  assert.equal(analytics.teamCount, 3);
  assert.equal(analytics.usersInTeams, 8);
  assert.equal(analytics.avgTeamSize, 2.67);
  assert.equal(analytics.avgPartySize, 2);

  const b1 = analytics.sizeBuckets.find((b) => b.size === 1)!;
  const b2 = analytics.sizeBuckets.find((b) => b.size === 2)!;
  const b3 = analytics.sizeBuckets.find((b) => b.size === 3)!;
  assert.equal(b1.responses, 2);
  assert.equal(b1.users, 2);
  assert.equal(b2.responses, 1);
  assert.equal(b2.users, 2);
  assert.equal(b3.responses, 2);
  assert.equal(b3.users, 6);

  // Solo pairing: 2 solos with target size 3 -> 0 full teams + 2 remainder -> 4 projected teams
  assert.deepEqual(analytics.soloPairing, {
    targetSize: 3,
    fullTeams: 0,
    remainder: 2,
    projectedTotalTeams: 4,
  });

  // Conflicts: none
  assert.equal(analytics.conflicts.length, 0);

  // Ratings: 1100, 1350, 1650, 1950 (1 unrated)
  assert.equal(analytics.ratings.ratedCount, 4);
  assert.equal(analytics.ratings.unratedCount, 1);
  assert.equal(analytics.ratings.average, 1513);
  assert.equal(analytics.ratings.median, 1500);
  assert.equal(analytics.ratings.highest, 1950);
  assert.equal(analytics.ratings.lowest, 1100);

  // Last 24h users (nowMs = Dec 4 02:00Z -> r1(1), r2(1), r4(3), r5(3) = 8 users; r3 is Dec 2)
  assert.equal(analytics.last24hUsers, 8);
  assert.equal(analytics.peakDay?.day, "2026-12-03");
  assert.equal(analytics.peakDay?.users, 5);

  // Clipboard summary includes key figures
  const summary = buildAnalyticsClipboardSummary("PSUT Winter Contest", analytics);
  assert.ok(summary.includes("**10**"));
  assert.ok(summary.includes("Teams of 2"));
  assert.ok(summary.includes("Teams of 3"));
});

test("detects duplicate student IDs, duplicate team names, and repeat accounts", () => {
  const contest = FORM_TEMPLATES.find((t) => t.id === "contest")!.schema;
  const responses: AnalyticsResponseInput[] = [
    makeResponse("r1", {
      accountEmail: "dup@std.psut.edu.jo",
      answers: {
        q_name: "Alice",
        q_sid: "20240999",
        q_mode: "Team (2–3 members)",
        q_tname: "Binary Beasts",
        q_m2_name: "Bob",
        q_m2_sid: "20240888",
      },
    }),
    makeResponse("r2", {
      accountEmail: "dup@std.psut.edu.jo",
      answers: {
        q_name: "Charlie",
        q_sid: "20240777",
        q_mode: "Team (2–3 members)",
        q_tname: "binary beasts", // case-insensitive duplicate team name
        q_m2_name: "Bob Again",
        q_m2_sid: " 20240888 ", // duplicate student ID
      },
    }),
  ];

  const analytics = computeFormAnalytics(contest, responses, { category: "contest" });
  const kinds = analytics.conflicts.map((c) => c.kind).sort();
  assert.deepEqual(kinds, ["account", "student_id", "team_name"]);
  assert.deepEqual(analytics.conflictResponseIds.sort(), ["r1", "r2"]);
  assert.equal(analytics.byResponseId.r1.conflictReasons.length, 3);
});

test("supports custom 4-member teams and team-size selector forms", () => {
  const quadSchema: FormSchema = {
    version: 1,
    sections: [
      {
        id: "s1",
        title: "Team Registration",
        afterAction: "submit",
        questions: [
          { id: "q_name", type: "short_text", label: "Full Name", required: true },
          { id: "q_m2", type: "short_text", label: "Member 2 Name", required: false },
          { id: "q_m3", type: "short_text", label: "Member 3 Name", required: false },
          { id: "q_m4", type: "short_text", label: "Member 4 Name", required: false },
        ],
      },
    ],
  };

  const quadAnalytics = computeFormAnalytics(quadSchema, [
    makeResponse("r1", { answers: { q_name: "A", q_m2: "B", q_m3: "C", q_m4: "D" } }),
  ]);
  assert.equal(quadAnalytics.totalUsers, 4);
  assert.equal(quadAnalytics.sizeBuckets.find((b) => b.size === 4)?.responses, 1);

  const selectorSchema: FormSchema = {
    version: 1,
    sections: [
      {
        id: "s1",
        title: "Register",
        afterAction: "submit",
        questions: [
          { id: "q_name", type: "short_text", label: "Full Name", required: true },
          {
            id: "q_size",
            type: "single_choice",
            label: "Team Size",
            required: true,
            options: [
              { id: "o1", label: "Solo" },
              { id: "o2", label: "Team of 2" },
              { id: "o3", label: "Team of 3" },
            ],
          },
        ],
      },
    ],
  };

  const selAnalytics = computeFormAnalytics(selectorSchema, [
    makeResponse("r1", { answers: { q_name: "A", q_size: "Team of 3" } }),
    makeResponse("r2", { answers: { q_name: "B", q_size: "Team of 2" } }),
  ]);
  assert.equal(selAnalytics.hasTeamStructure, true);
  assert.equal(selAnalytics.totalUsers, 5);
  assert.equal(selAnalytics.teamCount, 2);
});

test("non-team forms keep hasTeamStructure=false and handle empty responses cleanly", () => {
  const membership = FORM_TEMPLATES.find((t) => t.id === "membership")!.schema;
  const empty = computeFormAnalytics(membership, [], { category: "membership" });
  assert.equal(empty.hasTeamStructure, false);
  assert.equal(empty.totalResponses, 0);
  assert.equal(empty.totalUsers, 0);
  assert.equal(empty.avgPartySize, null);
  assert.equal(empty.soloPairing, null);

  const filled = computeFormAnalytics(
    membership,
    [
      makeResponse("r1", { answers: { q_mname: "Lina", q_msid: "20240101" } }),
      makeResponse("r2", { answers: { q_mname: "Omar", q_msid: "20240102" } }),
    ],
    { category: "membership" },
  );
  assert.equal(filled.hasTeamStructure, false);
  assert.equal(filled.totalUsers, 2);
  assert.equal(filled.totalResponses, 2);
});

test("computes Arena account tenure, batch distribution, and activity/readiness insights", () => {
  assert.equal(extractBatchFromStudentId("20240123"), 2024);
  assert.equal(extractBatchFromStudentId("20220555"), 2022);
  assert.equal(extractBatchFromStudentId("abc"), null);

  const contest = FORM_TEMPLATES.find((t) => t.id === "contest")!.schema;
  const nowMs = Date.parse("2026-12-04T00:00:00.000Z");
  const daysAgoIso = (d: number) => new Date(nowMs - d * 24 * 60 * 60 * 1000).toISOString();

  const analytics = computeFormAnalytics(
    contest,
    [
      makeResponse("r1", {
        userCreatedAtIso: daysAgoIso(2), // Brand new (< 7d)
        userLastSolvedIso: daysAgoIso(1), // Solved this week
        userDiscordLinked: true,
        answers: {
          q_name: "Lina",
          q_sid: "20250101",
          q_mode: "Solo (You will be paired up with a team)",
        },
      }),
      makeResponse("r2", {
        userCreatedAtIso: daysAgoIso(15), // New (7-30d)
        userLastSolvedIso: daysAgoIso(20), // Solved this month
        userDiscordLinked: false,
        accountHandle: null,
        answers: {
          q_name: "Sara",
          q_sid: "20240201",
          q_mode: "Team (2–3 members)",
          q_tname: "DP Duo",
          q_m2_name: "Omar",
          q_m2_sid: "20240202",
        },
      }),
      makeResponse("r3", {
        userCreatedAtIso: daysAgoIso(240), // Veteran (6mo+)
        userLastSolvedIso: null, // No solves yet
        userDiscordLinked: true,
        answers: {
          q_name: "Tariq",
          q_sid: "20220301",
          q_mode: "Solo (You will be paired up with a team)",
        },
      }),
    ],
    { category: "contest", nowMs },
  );

  // Tenure: 2 new (< 30d), 1 returning
  assert.equal(analytics.tenure.trackedCount, 3);
  assert.equal(analytics.tenure.newCount, 2);
  assert.equal(analytics.tenure.returningCount, 1);
  assert.equal(analytics.tenure.medianAgeLabel, "15d");

  // Batches: 2025 (1), 2024 (2 including teammate), 2022 (1) -> 4 identified, top = 2024
  assert.equal(analytics.batches.knownCount, 4);
  assert.equal(analytics.batches.topBatch, "2024");
  assert.equal(analytics.batches.distinctCount, 3);

  // Readiness: 3 signed-in, 2 CF linked (67%), 2 Discord linked (67%), 2 active30d (67%)
  assert.equal(analytics.readiness.signedInCount, 3);
  assert.equal(analytics.readiness.cfLinkedCount, 2);
  assert.equal(analytics.readiness.discordLinkedCount, 2);
  assert.equal(analytics.readiness.active30dCount, 2);
});

test("drops team member count by 1 when attendanceDeclineScope is member", () => {
  const contest = FORM_TEMPLATES.find((t) => t.id === "contest")!.schema;
  const analytics = computeFormAnalytics(
    contest,
    [
      makeResponse("r-trio-out", {
        attendanceStatus: "confirmed",
        attendanceDeclineScope: "member",
        answers: {
          q_name: "Alice",
          q_sid: "20240001",
          q_mode: "Team (2–3 members)",
          q_tname: "ByteForce",
          q_m2_name: "Bob",
          q_m2_sid: "20240002",
          q_m3_name: "Charlie",
          q_m3_sid: "20240003",
        },
      }),
      makeResponse("r-pair-out", {
        attendanceStatus: "pending",
        attendanceDeclineScope: "member",
        answers: {
          q_name: "Dana",
          q_sid: "20240004",
          q_mode: "Team (2–3 members)",
          q_tname: "TwoBits",
          q_m2_name: "Eli",
          q_m2_sid: "20240005",
        },
      }),
      makeResponse("r-trio-full", {
        attendanceStatus: "confirmed",
        attendanceDeclineScope: null,
        answers: {
          q_name: "Farah",
          q_sid: "20240006",
          q_mode: "Team (2–3 members)",
          q_tname: "TriCore",
          q_m2_name: "Ghaith",
          q_m2_sid: "20240007",
          q_m3_name: "Hala",
          q_m3_sid: "20240008",
        },
      }),
    ],
    { category: "contest" },
  );

  // Trio with 1 out -> 2, Pair with 1 out -> 1, Full trio -> 3 => total 6 users
  assert.equal(analytics.totalResponses, 3);
  assert.equal(analytics.totalUsers, 6);
  assert.equal(analytics.byResponseId["r-trio-out"].partySize, 2);
  assert.equal(analytics.byResponseId["r-trio-out"].registeredPartySize, 3);
  assert.equal(analytics.byResponseId["r-trio-out"].memberOut, true);
  assert.equal(analytics.byResponseId["r-pair-out"].partySize, 1);
  assert.equal(analytics.byResponseId["r-pair-out"].registeredPartySize, 2);
  assert.equal(analytics.byResponseId["r-pair-out"].memberOut, true);
  assert.equal(analytics.byResponseId["r-trio-full"].partySize, 3);
  assert.equal(analytics.byResponseId["r-trio-full"].memberOut, false);
});

