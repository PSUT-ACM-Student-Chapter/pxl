import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildIcpcRegistrationFormTemplate,
  evaluateParticipantModeChange,
  extractFormFieldsFromSchema,
  filterDuplicateMemberDrafts,
  formatParticipantModeLabel,
  isDraftAllowedForParticipantMode,
  normalizeParticipantMode,
  normalizeRegistrationMode,
  resolveContestRegistrationMapping,
  supportsSoloSelfRegister,
} from "./icpc-registration";
import { extractTeamsFromFormResponses } from "./icpc-rules";

describe("icpc-registration format & mode guards", () => {
  it("normalizes participant and registration modes safely", () => {
    assert.equal(normalizeParticipantMode("team"), "team");
    assert.equal(normalizeParticipantMode("solo"), "solo");
    assert.equal(normalizeParticipantMode("both"), "both");
    assert.equal(normalizeParticipantMode("weird"), "team");
    assert.equal(normalizeRegistrationMode("self_register"), "self_register");
    assert.equal(normalizeRegistrationMode("anything"), "staff_managed");
    assert.equal(formatParticipantModeLabel("team"), "Team");
    assert.equal(formatParticipantModeLabel("solo"), "Solo");
    assert.equal(formatParticipantModeLabel("both"), "Team & Solo");
  });

  it("allows widening to Both while blocking unsafe narrowing or post-start edits", () => {
    // Widening from team or solo -> both is allowed when scheduled with 0 submissions
    assert.equal(
      evaluateParticipantModeChange({
        currentMode: "team",
        nextMode: "both",
        contestStatus: "scheduled",
        totalTeams: 5,
        soloTeamCount: 0,
        multiMemberTeamCount: 5,
        submissionCount: 0,
      }).ok,
      true,
    );
    assert.equal(
      evaluateParticipantModeChange({
        currentMode: "solo",
        nextMode: "both",
        contestStatus: "draft",
        totalTeams: 4,
        soloTeamCount: 4,
        multiMemberTeamCount: 0,
        submissionCount: 0,
      }).ok,
      true,
    );

    // Narrowing with 0 conflicting entries is allowed before start
    assert.equal(
      evaluateParticipantModeChange({
        currentMode: "both",
        nextMode: "solo",
        contestStatus: "scheduled",
        totalTeams: 2,
        soloTeamCount: 2,
        multiMemberTeamCount: 0,
        submissionCount: 0,
      }).ok,
      true,
    );
    assert.equal(
      evaluateParticipantModeChange({
        currentMode: "both",
        nextMode: "team",
        contestStatus: "draft",
        totalTeams: 2,
        soloTeamCount: 0,
        multiMemberTeamCount: 2,
        submissionCount: 0,
      }).ok,
      true,
    );

    // Narrowing with conflicting teams is blocked
    const narrowToSolo = evaluateParticipantModeChange({
      currentMode: "both",
      nextMode: "solo",
      contestStatus: "scheduled",
      totalTeams: 3,
      soloTeamCount: 2,
      multiMemberTeamCount: 1,
      submissionCount: 0,
    });
    assert.equal(narrowToSolo.ok, false);

    const narrowToTeam = evaluateParticipantModeChange({
      currentMode: "both",
      nextMode: "team",
      contestStatus: "scheduled",
      totalTeams: 3,
      soloTeamCount: 1,
      multiMemberTeamCount: 2,
      submissionCount: 0,
    });
    assert.equal(narrowToTeam.ok, false);

    // Blocked once running, ended, archived, or when submissions exist
    for (const status of ["running", "ended", "archived"]) {
      assert.equal(
        evaluateParticipantModeChange({
          currentMode: "team",
          nextMode: "both",
          contestStatus: status,
          totalTeams: 0,
          soloTeamCount: 0,
          multiMemberTeamCount: 0,
          submissionCount: 0,
        }).ok,
        false,
      );
    }
    assert.equal(
      evaluateParticipantModeChange({
        currentMode: "team",
        nextMode: "both",
        contestStatus: "scheduled",
        totalTeams: 1,
        soloTeamCount: 0,
        multiMemberTeamCount: 1,
        submissionCount: 1,
      }).ok,
      false,
    );
  });

  it("evaluates 1-click solo self-register availability across formats", () => {
    assert.equal(supportsSoloSelfRegister("solo", "self_register", false), true);
    assert.equal(supportsSoloSelfRegister("solo", "self_register", true), false);
    assert.equal(supportsSoloSelfRegister("both", "self_register", true), true);
    assert.equal(supportsSoloSelfRegister("both", "self_register", false), true);
    assert.equal(supportsSoloSelfRegister("team", "self_register", false), false);
    assert.equal(supportsSoloSelfRegister("solo", "staff_managed", false), false);
  });

  it("builds zero-mapping Team, Solo, and Mixed templates and enforces participant-mode draft filtering", () => {
    // Midnight Amman check (21:00Z = 00:00 Asia/Amman) verifies 24:xx -> 00:xx normalization
    const teamTpl = buildIcpcRegistrationFormTemplate({
      contestTitle: "PSUT Winter ICPC",
      contestSlug: "winter-icpc",
      startsAtIso: "2026-12-30T21:00:00.000Z",
      participantMode: "team",
    });
    assert.equal(teamTpl.schema.teamFinder?.enabled, true);
    assert.equal(teamTpl.schema.eventDetails?.startsAt, "2026-12-31T00:00");
    const teamMap = resolveContestRegistrationMapping(teamTpl.schema);
    assert.equal(teamMap.teamNameFieldId, "q_tname");
    assert.deepEqual(teamMap.memberNameFieldIds, ["q_name", "q_m2_name", "q_m3_name"]);
    assert.deepEqual(teamMap.memberStudentIdFieldIds, ["q_sid", "q_m2_sid", "q_m3_sid"]);

    const extractedTeamResponses = extractTeamsFromFormResponses(
      [
        {
          id: "resp-1",
          userId: "u1",
          respondentName: "Alice",
          respondentEmail: "ali20241001@std.psut.edu.jo",
          answers: {
            q_name: "Alice",
            q_sid: "20241001",
            q_mode: "Team of 2 (Looking for a 3rd)",
            q_tname: "PSUT Rockets",
            q_m2_name: "Bob",
            q_m2_sid: "20241002",
          },
        },
        {
          id: "resp-looking",
          userId: "u9",
          respondentName: "Omar",
          respondentEmail: "oma20241099@std.psut.edu.jo",
          answers: {
            q_name: "Omar",
            q_sid: "20241099",
            q_mode: "Solo (Looking for a team)",
          },
        },
      ],
      teamMap,
    );
    assert.equal(extractedTeamResponses.length, 2);
    // Team-only format must skip 1-member "Looking for a team" drafts until locked into a real team
    const allowedInTeamMode = extractedTeamResponses.filter((d) =>
      isDraftAllowedForParticipantMode(d, "team"),
    );
    assert.equal(allowedInTeamMode.length, 1);
    assert.equal(allowedInTeamMode[0]?.name, "PSUT Rockets");
    assert.equal(allowedInTeamMode[0]?.members.length, 2);

    const soloTpl = buildIcpcRegistrationFormTemplate({
      contestTitle: "PXL Solo #4",
      contestSlug: "solo-4",
      startsAtIso: "2026-12-30T09:00:00.000Z",
      participantMode: "solo",
    });
    const soloMap = resolveContestRegistrationMapping(soloTpl.schema);
    assert.equal(soloMap.teamNameFieldId, "q_name");
    const extractedSolo = extractTeamsFromFormResponses(
      [
        {
          id: "resp-2",
          userId: "u2",
          respondentName: "Sara",
          respondentEmail: "sar20241009@std.psut.edu.jo",
          answers: { q_name: "Sara", q_sid: "20241009" },
        },
      ],
      soloMap,
    );
    assert.equal(extractedSolo.length, 1);
    assert.equal(extractedSolo[0]?.name, "Sara");
    assert.equal(extractedSolo[0]?.members[0]?.studentId, "20241009");
    assert.equal(isDraftAllowedForParticipantMode(extractedSolo[0], "solo"), true);
    assert.equal(isDraftAllowedForParticipantMode(allowedInTeamMode[0], "solo"), false);

    // Mixed ("both") format allows both solo entries and multi-member teams
    const bothTpl = buildIcpcRegistrationFormTemplate({
      contestTitle: "PSUT Open Round",
      contestSlug: "open-round",
      startsAtIso: "2026-12-30T09:00:00.000Z",
      participantMode: "both",
    });
    const bothMap = resolveContestRegistrationMapping(bothTpl.schema);
    const extractedBoth = extractTeamsFromFormResponses(
      [
        {
          id: "resp-b1",
          userId: "u3",
          respondentName: "Lina",
          respondentEmail: "lin20241010@std.psut.edu.jo",
          answers: {
            q_name: "Lina",
            q_sid: "20241010",
            q_mode: "Solo (Competing Solo)",
          },
        },
        {
          id: "resp-b2",
          userId: "u4",
          respondentName: "Zaid",
          respondentEmail: "zai20241011@std.psut.edu.jo",
          answers: {
            q_name: "Zaid",
            q_sid: "20241011",
            q_mode: "Full Team (3 members)",
            q_tname: "Binary Wolves",
            q_m2_name: "Nour",
            q_m2_sid: "20241012",
            q_m3_name: "Rami",
            q_m3_sid: "20241013",
          },
        },
      ],
      bothMap,
    );
    assert.equal(extractedBoth.length, 2);
    assert.equal(
      extractedBoth.filter((d) => isDraftAllowedForParticipantMode(d, "both")).length,
      2,
    );
    assert.equal(extractedBoth[0]?.members.length, 1);
    assert.equal(extractedBoth[1]?.members.length, 3);
  });

  it("blocks duplicate solo+team and intra-batch member registrations across userId, studentId, and email", () => {
    const existing = [
      { userId: "u-solo", studentId: null, email: "ali20241001@std.psut.edu.jo" },
      { userId: null, studentId: "20241055", email: null },
    ];
    const res = filterDuplicateMemberDrafts(
      [
        // Conflicts by email-derived studentId (existing email -> 20241001)
        {
          name: "Dup By Derived SID",
          affiliation: null,
          category: "official",
          lab: null,
          seat: null,
          members: [{ displayName: "Ali", email: null, studentId: "20241001" }],
        },
        // Conflicts by case-insensitive email
        {
          name: "Dup By Email Case",
          affiliation: null,
          category: "official",
          lab: null,
          seat: null,
          members: [{ displayName: "Ali", email: "ALI20241001@STD.PSUT.EDU.JO", studentId: null }],
        },
        // Conflicts by studentId
        {
          name: "Dup By SID",
          affiliation: null,
          category: "official",
          lab: null,
          seat: null,
          members: [{ displayName: "Mona", email: null, studentId: "20241055" }],
        },
        // Valid new team
        {
          name: "Fresh Team",
          affiliation: null,
          category: "official",
          lab: null,
          seat: null,
          members: [
            { displayName: "Hadi", email: "had20242001@std.psut.edu.jo", studentId: "20242001", userId: "u-hadi" },
            { displayName: "Tala", email: "tal20242002@std.psut.edu.jo", studentId: "20242002" },
          ],
        },
        // Intra-batch conflict: Tala appears again in a second draft
        {
          name: "Intra Batch Dup",
          affiliation: null,
          category: "official",
          lab: null,
          seat: null,
          members: [{ displayName: "Tala", email: "TAL20242002@std.psut.edu.jo", studentId: null }],
        },
      ],
      existing,
    );
    assert.equal(res.safeDrafts.length, 1);
    assert.equal(res.safeDrafts[0]?.name, "Fresh Team");
    assert.equal(res.skippedDuplicateMembers, 4);
  });

  it("extracts fields from legacy flat fields schema shape", () => {
    const fields = extractFormFieldsFromSchema({
      fields: [
        { id: "f1", label: "Team Name" },
        { id: "f2", title: "Member 1" },
        { id: "f3" },
        { label: "missing id" },
      ],
    });
    assert.deepEqual(fields, [
      { id: "f1", label: "Team Name" },
      { id: "f2", label: "Member 1" },
      { id: "f3", label: "f3" },
    ]);
  });
});
