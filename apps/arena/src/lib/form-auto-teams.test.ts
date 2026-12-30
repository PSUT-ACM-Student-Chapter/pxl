import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractArenaTeamDraftsFromForm,
  isTeamStructuredForm,
  resolveRosterMembers,
} from "./form-auto-teams";
import { sanitizeAdminEditedAnswers, type FormSchema } from "./form-schema";

const TEAM_FORM_SCHEMA: FormSchema = {
  version: 1,
  teamFinder: {
    enabled: true,
    teamSize: 3,
    allowedSizes: [2, 3],
  },
  sections: [
    {
      id: "sec_1",
      title: "Team Registration",
      afterAction: "continue",
      questions: [
        { id: "q_team_name", type: "short_text", label: "Team Name", required: true },
        { id: "q_m1_name", type: "short_text", label: "Member 1 Full Name", required: true, prefill: "full_name" },
        { id: "q_m1_email", type: "email", label: "Member 1 Email", required: true, prefill: "email" },
        { id: "q_m1_cf", type: "short_text", label: "Member 1 CF Handle", required: false, prefill: "cf_handle" },
        { id: "q_m2_name", type: "short_text", label: "Member 2 Full Name", required: false },
        { id: "q_m2_email", type: "email", label: "Member 2 Email", required: false },
        { id: "q_m2_sid", type: "short_text", label: "Member 2 Student ID", required: false },
        { id: "q_m3_name", type: "short_text", label: "Member 3 Full Name", required: false },
        { id: "q_m3_email", type: "email", label: "Member 3 Email", required: false },
        { id: "q_m3_cf", type: "short_text", label: "Member 3 CF Handle", required: false },
      ],
    },
  ],
};

describe("extractArenaTeamDraftsFromForm", () => {
  it("extracts multi-member teams and skips solo respondents", () => {
    const res = extractArenaTeamDraftsFromForm({
      schema: TEAM_FORM_SCHEMA,
      formTitle: "PCPC 2026 Qualification",
      formedTeams: [],
      responses: [
        {
          id: "resp-team",
          userId: "u-1",
          accountName: "Alice",
          accountEmail: "20230001@std.psut.edu.jo",
          accountHandle: "alice_cf",
          answers: {
            q_team_name: "Binary Bananas",
            q_m1_name: "Alice",
            q_m1_email: "20230001@std.psut.edu.jo",
            q_m1_cf: "alice_cf",
            q_m2_name: "Bob External",
            q_m2_email: "20230002@std.psut.edu.jo",
            q_m3_name: "Carol",
            q_m3_email: "20230003@std.psut.edu.jo",
            q_m3_cf: "@carol_cf",
          },
        },
        {
          id: "resp-solo",
          userId: "u-9",
          accountName: "Solo Sam",
          accountEmail: "20230009@std.psut.edu.jo",
          answers: {
            q_team_name: "Sam Solo",
            q_m1_name: "Solo Sam",
            q_m1_email: "20230009@std.psut.edu.jo",
          },
        },
      ],
    });

    assert.equal(res.drafts.length, 1);
    assert.equal(res.skippedSolo, 1);
    assert.equal(res.skippedExisting, 0);

    const team = res.drafts[0];
    assert.equal(team.name, "Binary Bananas");
    assert.equal(team.contestLabel, "PCPC 2026 Qualification");
    assert.equal(team.sourceKind, "response");
    assert.equal(team.sourceResponseId, "resp-team");
    assert.equal(team.members.length, 3);
    assert.equal(team.members[0].userId, "u-1");
    assert.equal(team.members[1].studentId, "20230002");
    assert.equal(team.members[2].cfHandle, "carol_cf");
  });

  it("skips already-synced responses idempotently", () => {
    const res = extractArenaTeamDraftsFromForm({
      schema: TEAM_FORM_SCHEMA,
      formTitle: "PCPC 2026",
      formedTeams: [],
      alreadySyncedResponseIds: new Set(["resp-1"]),
      responses: [
        {
          id: "resp-1",
          userId: "u-1",
          accountName: "Alice",
          accountEmail: "20230001@std.psut.edu.jo",
          answers: {
            q_team_name: "Already Synced",
            q_m1_name: "Alice",
            q_m1_email: "20230001@std.psut.edu.jo",
            q_m2_name: "Bob",
            q_m2_email: "20230002@std.psut.edu.jo",
          },
        },
      ],
    });

    assert.equal(res.drafts.length, 0);
    assert.equal(res.skippedExisting, 1);
    assert.equal(res.skippedSolo, 0);
  });

  it("claims responses of locked Connect teams and only creates drafts for unlinked ones", () => {
    const res = extractArenaTeamDraftsFromForm({
      schema: TEAM_FORM_SCHEMA,
      formTitle: "JCPC 2026",
      formedTeams: [
        {
          id: "ft-linked",
          name: "Linked Trio",
          arenaTeamId: "arena-team-1",
          membersSnapshot: [
            { userId: "u-1", name: "Alice", email: "20230001@std.psut.edu.jo", handle: "alice", rating: 1500, batch: 2023, tracks: [] },
            { userId: "u-2", name: "Bob", email: "20230002@std.psut.edu.jo", handle: "bob", rating: 1400, batch: 2023, tracks: [] },
          ],
        },
        {
          id: "ft-unlinked",
          name: "Unlinked Duo",
          note: "Paired by committee",
          arenaTeamId: null,
          membersSnapshot: [
            { userId: "u-3", name: "Carol", email: "20230003@std.psut.edu.jo", handle: "carol", rating: 1300, batch: 2023, tracks: [] },
            { userId: null, name: "Dana External", email: "20230004@std.psut.edu.jo", handle: null, rating: null, batch: 2023, tracks: [] },
          ],
        },
      ],
      responses: [
        {
          id: "resp-u1",
          userId: "u-1",
          accountName: "Alice",
          accountEmail: "20230001@std.psut.edu.jo",
          answers: {
            q_team_name: "Old Alice Team",
            q_m1_name: "Alice",
            q_m1_email: "20230001@std.psut.edu.jo",
            q_m2_name: "Bob",
            q_m2_email: "20230002@std.psut.edu.jo",
          },
        },
        {
          id: "resp-u3",
          userId: "u-3",
          accountName: "Carol",
          accountEmail: "20230003@std.psut.edu.jo",
          answers: { q_m1_name: "Carol", q_m1_email: "20230003@std.psut.edu.jo" },
        },
      ],
    });

    assert.equal(res.skippedExisting, 1);
    assert.equal(res.drafts.length, 1);
    assert.equal(res.drafts[0].sourceKind, "form_team");
    assert.equal(res.drafts[0].sourceFormTeamId, "ft-unlinked");
    assert.equal(res.drafts[0].members.length, 2);
  });
});

describe("resolveRosterMembers", () => {
  it("splits Arena users and external (non-Arena) teammates cleanly", () => {
    const roster = resolveRosterMembers(
      [
        { userId: "u-1", name: "Alice", email: "20230001@std.psut.edu.jo", studentId: "20230001", cfHandle: "alice" },
        { userId: null, name: "Bob By Handle", email: null, studentId: null, cfHandle: "BOB_CF" },
        { userId: null, name: "External Eve", email: "20239999@std.psut.edu.jo", studentId: "20239999", cfHandle: "eve_ext" },
      ],
      [
        { id: "u-1", email: "20230001@std.psut.edu.jo", studentId: "20230001", cfHandle: "alice" },
        { id: "u-2", email: "20230002@std.psut.edu.jo", studentId: "20230002", cfHandle: "bob_cf" },
      ],
    );

    assert.deepEqual(roster.arenaUserIds, ["u-1", "u-2"]);
    assert.equal(roster.externalMembers.length, 1);
    assert.deepEqual(roster.externalMembers[0], {
      name: "External Eve",
      email: "20239999@std.psut.edu.jo",
      studentId: "20239999",
      cfHandle: "eve_ext",
      role: "member",
    });
  });

  it("assigns captain role to first external member when a team has 0 Arena users", () => {
    const roster = resolveRosterMembers(
      [
        { userId: null, name: "Ext One", email: "20240001@std.psut.edu.jo", studentId: "20240001", cfHandle: null },
        { userId: null, name: "Ext Two", email: "20240002@std.psut.edu.jo", studentId: "20240002", cfHandle: null },
      ],
      [],
    );

    assert.deepEqual(roster.arenaUserIds, []);
    assert.equal(roster.externalMembers.length, 2);
    assert.equal(roster.externalMembers[0].role, "captain");
    assert.equal(roster.externalMembers[1].role, "member");
  });
});

describe("isTeamStructuredForm", () => {
  it("detects team-structured vs individual forms", () => {
    assert.equal(isTeamStructuredForm(TEAM_FORM_SCHEMA), true);
    assert.equal(
      isTeamStructuredForm({
        version: 1,
        sections: [
          {
            id: "s1",
            title: "RSVP",
            afterAction: "continue",
            questions: [
              { id: "q1", type: "short_text", label: "Full Name", required: true },
              { id: "q2", type: "single_choice", label: "Attending?", required: true, options: [{ id: "o1", label: "Yes" }] },
            ],
          },
        ],
      }),
      false,
    );
  });
});

describe("sanitizeAdminEditedAnswers", () => {
  it("preserves internal keys, coerces types, omits blanks, and drops unknown fields", () => {
    const schema: FormSchema = {
      version: 1,
      sections: [
        {
          id: "s1",
          title: "Main",
          afterAction: "continue",
          questions: [
            { id: "q_text", type: "short_text", label: "Team", required: true },
            { id: "q_num", type: "number", label: "Year", required: false },
            { id: "q_multi", type: "multiple_choice", label: "Tracks", required: false, options: [{ id: "o1", label: "A" }, { id: "o2", label: "B" }] },
            { id: "q_cleared", type: "short_text", label: "Notes", required: false },
          ],
        },
      ],
    };

    const sanitized = sanitizeAdminEditedAnswers(
      schema,
      {
        q_text: "  Updated Team  ",
        q_num: "2026",
        q_multi: ["A", "  ", "A", "B"],
        q_cleared: "   ",
        q_unknown: "should be dropped",
      },
      { _team_finder_status: "full", q_cleared: "old note" },
    );

    assert.deepEqual(sanitized, {
      _team_finder_status: "full",
      q_text: "Updated Team",
      q_num: 2026,
      q_multi: ["A", "B"],
    });
  });
});

describe("adversarial edge cases", () => {
  it("ignores placeholder tokens like N/A or '-' in optional teammate fields", () => {
    const res = extractArenaTeamDraftsFromForm({
      schema: TEAM_FORM_SCHEMA,
      formTitle: "PCPC 2026",
      formedTeams: [],
      responses: [
        {
          id: "resp-na",
          userId: "u-1",
          accountName: "Alice",
          accountEmail: "20230001@std.psut.edu.jo",
          answers: {
            q_m1_name: "Alice",
            q_m1_email: "20230001@std.psut.edu.jo",
            q_m2_name: "N/A",
            q_m3_name: "-",
          },
        },
      ],
    });
    assert.equal(res.drafts.length, 0);
    assert.equal(res.skippedSolo, 1);
  });

  it("never leaks raw email or student ID into public external member names", () => {
    const roster = resolveRosterMembers(
      [
        { userId: null, name: "20239999@std.psut.edu.jo", email: "20239999@std.psut.edu.jo", studentId: "20239999", cfHandle: null },
        { userId: null, name: "20238888", email: null, studentId: "20238888", cfHandle: "handle_ok" },
      ],
      [],
    );
    assert.equal(roster.externalMembers[0].name, "External Member");
    assert.equal(roster.externalMembers[1].name, "handle_ok");
  });

  it("filters declined responses and locked teams using latest status on allowMultiple forms", async () => {
    const { filterActiveForArenaTeamSync } = await import("./form-auto-teams");
    const responses = [
      // Older declined response for u1, followed by newer confirmed response (allowMultiple)
      { id: "r1", userId: "u1", userEmail: "u1@std.psut.edu.jo", respondentEmail: null, attendanceStatus: "declined" },
      { id: "r2", userId: "u1", userEmail: "u1@std.psut.edu.jo", respondentEmail: null, attendanceStatus: "confirmed" },
      // u2 declined (latest)
      { id: "r3", userId: "u2", userEmail: "u2@std.psut.edu.jo", respondentEmail: null, attendanceStatus: "declined" },
      // email-only respondent declined
      { id: "r4", userId: null, userEmail: null, respondentEmail: "Guest@STD.PSUT.EDU.JO", attendanceStatus: "declined" },
      // active response
      { id: "r5", userId: "u3", userEmail: "u3@std.psut.edu.jo", respondentEmail: null, attendanceStatus: null },
    ];
    const formedTeams = [
      { id: "t-keep-multi", membersSnapshot: [{ userId: "u1", email: "u1@std.psut.edu.jo" }, { userId: "u3", email: "u3@std.psut.edu.jo" }] },
      { id: "t-drop-user", membersSnapshot: [{ userId: "u2", email: "u2@std.psut.edu.jo" }, { userId: "u3", email: "u3@std.psut.edu.jo" }] },
      { id: "t-drop-email", membersSnapshot: [{ userId: null, email: "guest@std.psut.edu.jo" }, { userId: "u3", email: "u3@std.psut.edu.jo" }] },
    ];

    const { activeResponses, activeFormedTeams } = filterActiveForArenaTeamSync(responses, formedTeams);
    assert.deepEqual(
      activeResponses.map((r) => r.id),
      ["r2", "r5"],
    );
    assert.deepEqual(
      activeFormedTeams.map((t) => t.id),
      ["t-keep-multi"],
    );
  });

  it("matches members by prior cfHandleAliases while prioritizing active cfHandle", () => {
    const roster = resolveRosterMembers(
      [
        { userId: null, name: "Renamed", email: null, studentId: null, cfHandle: "Old_Alice" },
        { userId: null, name: "Reclaimed", email: null, studentId: null, cfHandle: "SharedHandle" },
      ],
      [
        {
          id: "u-alice",
          email: "alice@std.psut.edu.jo",
          studentId: null,
          cfHandle: "New_Alice",
          cfHandleAliases: ["old_alice", "sharedhandle"],
        },
        {
          id: "u-bob",
          email: "bob@std.psut.edu.jo",
          studentId: null,
          cfHandle: "SharedHandle",
        },
      ],
    );
    assert.deepEqual(roster.arenaUserIds, ["u-alice", "u-bob"]);
    assert.equal(roster.externalMembers.length, 0);
  });
});
