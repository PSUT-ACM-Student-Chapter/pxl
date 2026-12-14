import assert from "node:assert/strict";
import test from "node:test";
import { FORM_TEMPLATES, TEAM_FINDER_STATUS_KEY } from "./form-schema";
import {
  buildIcpcDraftsWithFormedTeams,
  buildTeamPrefillAnswers,
  detectFormTeamFieldMap,
  hasTeamPrefillTargets,
  mergeFormedTeamsIntoResponses,
  synthesizeFormedTeamAnswers,
  type FormedTeamInput,
  type MergeableFormResponse,
} from "./form-teams-projection";

const CONTEST_SCHEMA = FORM_TEMPLATES.find((t) => t.id === "contest")!.schema;

const TEAM_ALPHA: FormedTeamInput = {
  id: "team-1",
  name: "Team Alpha",
  note: "Good luck!",
  createdAt: new Date("2026-12-14T08:00:00Z"),
  membersSnapshot: [
    { userId: "u1", name: "Alice One", studentId: "20240001", handle: "alice", rating: 1400, batch: 2024, tracks: [], email: "20240001@std.psut.edu.jo" },
    { userId: "u2", name: "Bob Two", studentId: "20240002", handle: "bob", rating: 1350, batch: 2024, tracks: [], email: "20240002@std.psut.edu.jo" },
    { userId: "u3", name: "Charlie Three", studentId: "20240003", handle: "charlie", rating: 1500, batch: 2024, tracks: [], email: "20240003@std.psut.edu.jo" },
  ],
};

test("detectFormTeamFieldMap detects team name, mode, and 3 member slots on contest template", () => {
  const map = detectFormTeamFieldMap(CONTEST_SCHEMA);
  assert.equal(map.teamNameFieldId, "q_tname");
  assert.equal(map.modeField?.id, "q_mode");
  assert.equal(map.memberSlots.length, 3);
  assert.equal(map.memberSlots[0].nameId, "q_name");
  assert.equal(map.memberSlots[0].studentIdId, "q_sid");
  assert.equal(map.memberSlots[1].nameId, "q_m2_name");
  assert.equal(map.memberSlots[1].studentIdId, "q_m2_sid");
  assert.equal(map.memberSlots[2].nameId, "q_m3_name");
  assert.equal(map.memberSlots[2].studentIdId, "q_m3_sid");
});

test("synthesizeFormedTeamAnswers populates team name, full team mode, and all 3 member slots", () => {
  const leadAnswers = {
    q_mode: "Solo (1 person)",
    q_name: "Alice One",
    q_sid: "20240001",
    q_notes: "Prefers C++",
  };
  const synthesized = synthesizeFormedTeamAnswers(CONTEST_SCHEMA, TEAM_ALPHA, leadAnswers);
  assert.equal(synthesized.q_tname, "Team Alpha");
  assert.ok(String(synthesized.q_mode).includes("3"));
  assert.equal(synthesized.q_name, "Alice One");
  assert.equal(synthesized.q_sid, "20240001");
  assert.equal(synthesized.q_m2_name, "Bob Two");
  assert.equal(synthesized.q_m2_sid, "20240002");
  assert.equal(synthesized.q_m3_name, "Charlie Three");
  assert.equal(synthesized.q_m3_sid, "20240003");
  assert.equal(synthesized.q_notes, "Prefers C++");
  assert.equal(synthesized[TEAM_FINDER_STATUS_KEY], "full");
});

test("mergeFormedTeamsIntoResponses consolidates 3 solo responses into 1 canonical team row", () => {
  const responses: MergeableFormResponse[] = [
    { id: "r1", userId: "u1", accountName: "Alice One", accountEmail: "20240001@std.psut.edu.jo", answers: { q_mode: "Solo (1 person)", q_name: "Alice One", q_sid: "20240001" } },
    { id: "r2", userId: "u2", accountName: "Bob Two", accountEmail: "20240002@std.psut.edu.jo", answers: { q_mode: "Solo (1 person)", q_name: "Bob Two", q_sid: "20240002" } },
    { id: "r3", userId: "u3", accountName: "Charlie Three", accountEmail: "20240003@std.psut.edu.jo", answers: { q_mode: "Solo (1 person)", q_name: "Charlie Three", q_sid: "20240003" } },
    { id: "r4", userId: "u4", accountName: "Dana Four", accountEmail: "20240004@std.psut.edu.jo", answers: { q_mode: "Solo (1 person)", q_name: "Dana Four", q_sid: "20240004" } },
  ];

  const merged = mergeFormedTeamsIntoResponses(
    CONTEST_SCHEMA,
    responses,
    [TEAM_ALPHA],
    (team, answers, lead) => ({
      id: lead?.id ?? `team:${team.id}`,
      userId: lead?.userId ?? null,
      accountName: team.name,
      accountEmail: lead?.accountEmail ?? null,
      answers,
    }),
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, "r1");
  assert.equal(merged[0].answers.q_tname, "Team Alpha");
  assert.equal(merged[0].answers.q_m2_name, "Bob Two");
  assert.equal(merged[0].answers.q_m3_name, "Charlie Three");
  assert.equal(merged[1].id, "r4");
});

test("buildIcpcDraftsWithFormedTeams emits 1 multi-member draft per locked team and excludes individual solos", () => {
  const responses = [
    { id: "r1", userId: "u1", respondentName: "Alice One", respondentEmail: "20240001@std.psut.edu.jo", answers: { q_name: "Alice One" } },
    { id: "r2", userId: "u2", respondentName: "Bob Two", respondentEmail: "20240002@std.psut.edu.jo", answers: { q_name: "Bob Two" } },
    { id: "r4", userId: "u4", respondentName: "Dana Four", respondentEmail: "20240004@std.psut.edu.jo", answers: { q_name: "Dana Four" } },
  ];

  const { remainingResponses, formedTeamDrafts } = buildIcpcDraftsWithFormedTeams({
    responses,
    formedTeams: [TEAM_ALPHA],
    mapping: { teamNameFieldId: "q_team_name" },
    alreadyImportedResponseIds: new Set(),
    existingTeamNames: new Set(),
  });

  assert.equal(remainingResponses.length, 1);
  assert.equal(remainingResponses[0].id, "r4");
  assert.equal(formedTeamDrafts.length, 1);
  assert.equal(formedTeamDrafts[0].sourceResponseId, "r1");
  assert.equal(formedTeamDrafts[0].name, "Team Alpha");
  assert.equal(formedTeamDrafts[0].members.length, 3);
  assert.deepEqual(
    formedTeamDrafts[0].members.map((m) => m.userId),
    ["u1", "u2", "u3"],
  );
});

test("synthesizeFormedTeamAnswers clears stale teammate fields when new member lacks studentId/handle", () => {
  const leadAnswers = {
    q_mode: "Pair (2)",
    q_name: "Alice One",
    q_sid: "20240001",
    q_m2_name: "Old Partner",
    q_m2_sid: "20249999",
  };
  const teamNoSid: FormedTeamInput = {
    id: "team-2",
    name: "Team Beta",
    createdAt: new Date("2026-12-14T08:00:00Z"),
    membersSnapshot: [
      { userId: "u1", name: "Alice One", studentId: "20240001", handle: "alice", rating: 1400, batch: 2024, tracks: [], email: null },
      { userId: "u5", name: "New Partner", studentId: null, handle: null, rating: null, batch: null, tracks: [], email: null },
    ],
  };
  const synthesized = synthesizeFormedTeamAnswers(CONTEST_SCHEMA, teamNoSid, leadAnswers);
  assert.equal(synthesized.q_m2_name, "New Partner");
  assert.equal(synthesized.q_m2_sid, undefined);
});

test("buildIcpcDraftsWithFormedTeams deduplicates by team name, reports skipped teams, and maps category", () => {
  const responses = [
    { id: "r1", userId: "u1", respondentName: "Alice One", respondentEmail: "20240001@std.psut.edu.jo", answers: { q_cat: "Unofficial" } },
  ];

  // 1. Existing team name prevents duplicate even when member submits later
  const dupByName = buildIcpcDraftsWithFormedTeams({
    responses,
    formedTeams: [TEAM_ALPHA],
    mapping: { teamNameFieldId: "q_tname", categoryFieldId: "q_cat" },
    alreadyImportedResponseIds: new Set(),
    existingTeamNames: new Set(["team alpha"]),
  });
  assert.equal(dupByName.formedTeamDrafts.length, 0);
  assert.equal(dupByName.skippedLockedTeamNames.length, 0);

  // 2. Member previously imported as solo -> surfaces skippedLockedTeamNames
  const prevSolo = buildIcpcDraftsWithFormedTeams({
    responses,
    formedTeams: [TEAM_ALPHA],
    mapping: { teamNameFieldId: "q_tname", categoryFieldId: "q_cat" },
    alreadyImportedResponseIds: new Set(["r1"]),
    existingTeamNames: new Set(["alice one"]),
  });
  assert.equal(prevSolo.formedTeamDrafts.length, 0);
  assert.deepEqual(prevSolo.skippedLockedTeamNames, ["Team Alpha"]);

  // 3. Maps category from categoryFieldId
  const withCat = buildIcpcDraftsWithFormedTeams({
    responses,
    formedTeams: [TEAM_ALPHA],
    mapping: { teamNameFieldId: "q_tname", categoryFieldId: "q_cat" },
    alreadyImportedResponseIds: new Set(),
    existingTeamNames: new Set(),
  });
  assert.equal(withCat.formedTeamDrafts[0].category, "unofficial");
});

test("hasTeamPrefillTargets & buildTeamPrefillAnswers: fills viewer in slot 1, teammates in 2..N, and clears unused slots", () => {
  assert.equal(hasTeamPrefillTargets(CONTEST_SCHEMA), true);
  assert.equal(
    hasTeamPrefillTargets({
      version: 1,
      sections: [
        {
          id: "s1",
          title: "Feedback",
          afterAction: "submit",
          questions: [{ id: "q1", type: "short_text", label: "Comments", required: false }],
        },
      ],
    }),
    false,
  );

  const patch = buildTeamPrefillAnswers(
    CONTEST_SCHEMA,
    {
      id: "t1",
      slug: "psut-dragons",
      name: "PSUT Dragons",
      contestLabel: "PCPC 2026",
      members: [
        {
          userId: "u1",
          name: "Sara Captain",
          email: "20230101@std.psut.edu.jo",
          studentId: "20230101",
          cfHandle: "sara_cp",
          role: "captain",
        },
        {
          userId: "u2",
          name: "Omar Member",
          email: "20230202@std.psut.edu.jo",
          studentId: "20230202",
          cfHandle: "omar_h",
          role: "member",
        },
      ],
    },
    "u2", // Viewer is Omar -> Omar goes to slot 1, Sara goes to slot 2, slot 3 cleared!
  );

  const map = detectFormTeamFieldMap(CONTEST_SCHEMA);
  assert.equal(patch[map.teamNameFieldId!], "PSUT Dragons");
  assert.equal(patch[map.memberSlots[0].nameId!], "Omar Member");
  assert.equal(patch[map.memberSlots[0].studentIdId!], "20230202");
  if (map.memberSlots[0].emailId) {
    assert.equal(patch[map.memberSlots[0].emailId], "20230202@std.psut.edu.jo");
  }
  if (map.memberSlots[0].handleId) {
    assert.equal(patch[map.memberSlots[0].handleId], "omar_h");
  }
  assert.equal(patch[map.memberSlots[1].nameId!], "Sara Captain");
  assert.equal(patch[map.memberSlots[1].studentIdId!], "20230101");
  if (map.memberSlots[1].emailId) {
    assert.equal(patch[map.memberSlots[1].emailId], "20230101@std.psut.edu.jo");
  }
  if (map.memberSlots[2]?.nameId) {
    assert.equal(patch[map.memberSlots[2].nameId], "");
  }

  // Switching to a member without studentId/cfHandle must clear those fields instead of leaving stale values.
  const clearPatch = buildTeamPrefillAnswers(
    CONTEST_SCHEMA,
    {
      id: "t2",
      slug: "coaches",
      name: "Coaches",
      contestLabel: null,
      members: [
        { userId: "u1", name: "Sara", email: "sara@gmail.com", studentId: null, cfHandle: null, role: "captain" },
      ],
    },
    "u1",
  );
  if (map.memberSlots[0].studentIdId) assert.equal(clearPatch[map.memberSlots[0].studentIdId], "");
  if (map.memberSlots[0].handleId) assert.equal(clearPatch[map.memberSlots[0].handleId], "");
});
