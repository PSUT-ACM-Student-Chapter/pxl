import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ATTENDANCE_TOKEN_TTL_MS,
  attendanceActionUrl,
  buildAttendanceUserMaps,
  collectAttendanceLookupKeys,
  computeAttendanceStats,
  makeAttendanceToken,
  resolveResponseAttendanceTargets,
  verifyAttendanceToken,
  type RawAttendanceResponseRow,
} from "./form-attendance";
import type { FormSchema } from "./form-schema";

process.env.APP_SECRET = "0123456789abcdef0123456789abcdef";

const TEAM_SCHEMA: FormSchema = {
  version: 1,
  sections: [
    {
      id: "s1",
      title: "Team Registration",
      afterAction: "submit",
      questions: [
        { id: "q_tname", type: "short_text", label: "Team Name", required: true },
        { id: "q_m1_email", type: "email", label: "Member 1 Email", required: true, prefill: "email" },
        { id: "q_m1_sid", type: "short_text", label: "Member 1 Student ID", required: true, prefill: "student_id" },
        { id: "q_m2_sid", type: "short_text", label: "Member 2 Student ID", required: false },
        { id: "q_m3_email", type: "email", label: "Member 3 Email", required: false },
        { id: "q_m3_sid", type: "short_text", label: "Member 3 Student ID", required: false },
      ],
    },
  ],
};

test("attendance tokens round-trip, preserve email/name, and reject tampering or expiry", () => {
  const now = 1_750_000_000_000;
  const tok = makeAttendanceToken(
    {
      formId: "form-1",
      responseId: "resp-1",
      email: "  AHM20241012@STD.PSUT.EDU.JO ",
      name: "Ahmad",
    },
    now,
  );

  const verified = verifyAttendanceToken(tok, now + 1000);
  assert.deepEqual(verified, {
    formId: "form-1",
    responseId: "resp-1",
    email: "ahm20241012@std.psut.edu.jo",
    name: "Ahmad",
  });

  // Tampered signature or payload
  assert.equal(verifyAttendanceToken(`${tok}x`, now + 1000), null);
  assert.equal(verifyAttendanceToken(`x${tok}`, now + 1000), null);
  assert.equal(verifyAttendanceToken("invalid", now + 1000), null);

  // Expired after TTL
  assert.equal(verifyAttendanceToken(tok, now + ATTENDANCE_TOKEN_TTL_MS + 2000), null);

  // Action URL format
  const url = attendanceActionUrl("cook-the-code", tok, "confirmed");
  assert.ok(url.startsWith("/forms/cook-the-code/attendance?token="));
  assert.ok(url.endsWith("&choice=confirmed"));
});

test("collectAttendanceLookupKeys and resolveResponseAttendanceTargets resolve form emails and student IDs without duplicates", () => {
  const responses = [
    {
      id: "r1",
      userId: "u1",
      userName: "Ahmad",
      userEmail: "ahm20241001@std.psut.edu.jo",
      partySize: 3,
      teamName: "ByteMe",
      answers: {
        q_tname: "ByteMe",
        q_m1_email: "ahm20241001@std.psut.edu.jo",
        q_m1_sid: "20241001",
        q_m2_sid: "20241002", // no email entered — must be figured out via Arena users!
        q_m3_email: "ext.partner@gmail.com",
        q_m3_sid: "20249999", // unknown external student ID
      },
    },
  ];

  const keys = collectAttendanceLookupKeys(TEAM_SCHEMA, responses);
  assert.deepEqual(keys.userIds, ["u1"]);
  assert.ok(keys.emails.includes("ahm20241001@std.psut.edu.jo"));
  assert.ok(keys.emails.includes("ext.partner@gmail.com"));
  assert.ok(keys.studentIds.includes("20241001"));
  assert.ok(keys.studentIds.includes("20241002"));
  assert.ok(keys.studentIds.includes("20249999"));

  const userMaps = buildAttendanceUserMaps([
    { id: "u1", name: "Ahmad", email: "ahm20241001@std.psut.edu.jo", studentId: "20241001" },
    { id: "u2", name: "Lina", email: "lin20241002@std.psut.edu.jo", studentId: null }, // derived from email!
  ]);

  const resolved = resolveResponseAttendanceTargets(TEAM_SCHEMA, responses[0], userMaps);
  assert.equal(resolved.displayLabel, "ByteMe");
  assert.equal(resolved.isTeam, true);
  assert.equal(resolved.partySize, 3);
  assert.deepEqual(
    resolved.recipients.map((r) => ({ email: r.email, source: r.source, name: r.name })),
    [
      { email: "ahm20241001@std.psut.edu.jo", source: "account", name: "Ahmad" },
      { email: "ext.partner@gmail.com", source: "form", name: null },
      { email: "lin20241002@std.psut.edu.jo", source: "student_id", name: "Lina" },
    ],
  );
  // 20249999 had no matching Arena account and wasn't embedded in any email
  assert.deepEqual(resolved.unresolvedStudentIds, ["20249999"]);
});

test("computeAttendanceStats counts responses and participant headcount accurately", () => {
  const stats = computeAttendanceStats([
    { attendanceStatus: "confirmed", partySize: 3 },
    { attendanceStatus: "pending", partySize: 2 },
    { attendanceStatus: "declined", partySize: 1 },
    { attendanceStatus: null, partySize: 3 },
  ]);
  assert.deepEqual(stats, {
    total: 4,
    confirmed: 1,
    declined: 1,
    pending: 1,
    notSent: 1,
    totalUsers: 9,
    confirmedUsers: 3,
    declinedUsers: 1,
    pendingUsers: 2,
    notSentUsers: 3,
  });
});

test("resolveResponseAttendanceTargets skips banned users and synthetic .local test emails", async () => {
  const { attendanceStatusBadge } = await import("./form-attendance");
  const userMaps = buildAttendanceUserMaps([
    { id: "u-banned", name: "Banned User", email: "ban20240001@std.psut.edu.jo", studentId: "20240001", banned: true },
    { id: "u-ok", name: "Valid User", email: "val20240002@std.psut.edu.jo", studentId: "20240002", banned: false },
  ]);

  const resolved = resolveResponseAttendanceTargets(
    TEAM_SCHEMA,
    {
      id: "r-test",
      userId: "u-test",
      userEmail: "test+abc@test.arena.local",
      isTestAccount: true,
      answers: {
        q_m1_email: "ban20240001@std.psut.edu.jo",
        q_m2_sid: "20240002",
        q_m3_email: "fake@test.arena.local",
      },
    },
    userMaps,
  );

  assert.deepEqual(
    resolved.recipients.map((r) => r.email),
    ["val20240002@std.psut.edu.jo"],
  );

  assert.equal(attendanceStatusBadge(null, 0).label, "— NOT SENT");
  assert.equal(attendanceStatusBadge(null, 2).label, "— RESET");
  assert.equal(attendanceStatusBadge("confirmed", 1).label, "✓ CONFIRMED");

  const { sanitizeReplyToEmail } = await import("./notify-rules");
  assert.equal(sanitizeReplyToEmail("acm@psut.edu.jo"), "acm@psut.edu.jo");
  assert.equal(sanitizeReplyToEmail("أحمد@std.psut.edu.jo"), null);
  assert.equal(sanitizeReplyToEmail("user@foo!bar.12"), null);
  assert.equal(sanitizeReplyToEmail("user@-bad.com"), null);
  assert.equal(sanitizeReplyToEmail("test@test.arena.local"), null);
});

test("resolveResponseAttendanceTargets attaches userId for Arena accounts and attendanceActionUrl supports omitted choice", () => {
  const userMaps = buildAttendanceUserMaps([
    { id: "u-lead", name: "Lead", email: "lead20240010@std.psut.edu.jo", studentId: "20240010", banned: false },
    { id: "u-mate", name: "Mate", email: "mate20240011@std.psut.edu.jo", studentId: "20240011", banned: false },
  ]);

  const resolved = resolveResponseAttendanceTargets(
    TEAM_SCHEMA,
    {
      id: "r-uid",
      userId: "u-lead",
      userEmail: "lead20240010@std.psut.edu.jo",
      userName: "Lead",
      answers: {
        q_m1_email: "lead20240010@std.psut.edu.jo",
        q_m2_sid: "20240011",
        q_m3_email: "external@gmail.com",
      },
      lockedTeamMembers: [
        { userId: "u-unverified-test", name: "Ghost", email: "ghost@example.com", studentId: null },
      ],
    },
    userMaps,
  );

  const byEmail = new Map(resolved.recipients.map((r) => [r.email, r]));
  assert.equal(byEmail.get("lead20240010@std.psut.edu.jo")?.userId, "u-lead");
  assert.equal(byEmail.get("mate20240011@std.psut.edu.jo")?.userId, "u-mate");
  assert.equal(byEmail.get("external@gmail.com")?.userId, null);
  assert.equal(byEmail.get("ghost@example.com")?.userId, null);

  assert.equal(
    attendanceActionUrl("spring-cpc", "tok123"),
    "/forms/spring-cpc/attendance?token=tok123",
  );
  assert.equal(
    attendanceActionUrl("spring-cpc", "tok123", "confirmed"),
    "/forms/spring-cpc/attendance?token=tok123&choice=confirmed",
  );
});

test("student_id attendance tokens strip PII, enforce 30-min TTL, and validate guardrails", async () => {
  const {
    STUDENT_ID_ATTENDANCE_TOKEN_TTL_MS,
    attendanceShareUrl,
    canStudentIdModeSubmit,
    formatStudentIdRegistrationLabel,
  } = await import("./form-attendance");

  const now = 1_750_000_000_000;
  const tok = makeAttendanceToken(
    {
      formId: "form-1",
      responseId: "resp-1",
      email: "secret20241012@std.psut.edu.jo",
      name: "Secret Name",
      mode: "student_id",
      studentId: "20241012",
    },
    now,
  );

  // Base64 payload must not leak email or name
  const decodedBody = Buffer.from(tok.split(".")[0], "base64url").toString("utf8");
  assert.ok(!decodedBody.includes("secret20241012"));
  assert.ok(!decodedBody.includes("Secret Name"));

  const verified = verifyAttendanceToken(tok, now + 1000);
  assert.deepEqual(verified, {
    formId: "form-1",
    responseId: "resp-1",
    email: "",
    name: null,
    mode: "student_id",
    studentId: "20241012",
  });

  // Expires after 30 minutes
  assert.equal(verifyAttendanceToken(tok, now + STUDENT_ID_ATTENDANCE_TOKEN_TTL_MS + 2000), null);

  // Guardrails: confirm & team member-only decline allowed; full cancellations blocked
  assert.equal(canStudentIdModeSubmit("confirmed", true, null), true);
  assert.equal(canStudentIdModeSubmit("confirmed", false, null), true);
  assert.equal(canStudentIdModeSubmit("declined", true, "member"), true);
  assert.equal(canStudentIdModeSubmit("declined", true, "team"), false);
  assert.equal(canStudentIdModeSubmit("declined", true, null), false);
  assert.equal(canStudentIdModeSubmit("declined", false, null), false);
  assert.equal(canStudentIdModeSubmit("declined", false, "member"), false);

  // Shareable URL & privacy-safe labels
  assert.equal(attendanceShareUrl("spring-cpc"), "/forms/spring-cpc/attendance");
  assert.equal(formatStudentIdRegistrationLabel("ByteMe", true), "ByteMe");
  assert.equal(formatStudentIdRegistrationLabel(null, true), "Registered Team");
  assert.equal(formatStudentIdRegistrationLabel(null, false), "Individual Registration");
});

test("findCanonicalEntryForStudentId and findCanonicalEntryForUser match across answers, emails, locked teams, and user lookup", async () => {
  const {
    buildCanonicalAttendanceEntries,
    findCanonicalEntryForStudentId,
    findCanonicalEntryForUser,
  } = await import("./form-attendance");

  const baseRow = {
    userId: null,
    respondentName: null,
    respondentEmail: null,
    userName: null,
    userEmail: null,
    partySize: 1,
    attendanceStatus: null,
    attendanceDeclineScope: null,
    attendanceSentAt: null,
    attendanceSentCount: 0,
    attendanceUpdatedAt: null,
    attendanceActorEmail: null,
    attendanceActorName: null,
    attendanceNote: null,
  };

  const responses: RawAttendanceResponseRow[] = [
    {
      ...baseRow,
      id: "r-solo",
      userId: "u-solo",
      userName: "Solo Student",
      userEmail: "solo@gmail.com",
      answers: { q_m1_email: "solo@gmail.com", q_m1_sid: "20245555" },
    },
    {
      ...baseRow,
      id: "r-team",
      userId: "u-lead",
      userName: "Lead",
      userEmail: "lea20241001@std.psut.edu.jo",
      partySize: 3,
      answers: {
        q_tname: "ByteMe",
        q_m1_email: "lea20241001@std.psut.edu.jo",
        q_m1_sid: "20241001",
        q_m2_sid: "20241002",
        q_m3_email: "mat20241003@std.psut.edu.jo",
      },
    },
  ];

  const { entries } = buildCanonicalAttendanceEntries(TEAM_SCHEMA, responses, []);

  // Match teammate by explicit Student ID field
  assert.equal(findCanonicalEntryForStudentId(TEAM_SCHEMA, entries, "20241002")?.leadRow.id, "r-team");
  // Match teammate by embedded PSUT email Student ID
  assert.equal(findCanonicalEntryForStudentId(TEAM_SCHEMA, entries, "20241003")?.leadRow.id, "r-team");
  // Match by whitespace-padded input
  assert.equal(findCanonicalEntryForStudentId(TEAM_SCHEMA, entries, " 2024 5555 ")?.leadRow.id, "r-solo");
  // Reject invalid ID
  assert.equal(findCanonicalEntryForStudentId(TEAM_SCHEMA, entries, "abc"), null);
  // Match via resolved Arena user (even when email is non-PSUT and form didn't list that ID)
  assert.equal(
    findCanonicalEntryForStudentId(TEAM_SCHEMA, entries, "20249000", {
      id: "u-solo",
      name: "Solo",
      email: "solo@gmail.com",
      studentId: "20249000",
      banned: false,
    })?.leadRow.id,
    "r-solo",
  );
  // Skip banned resolved user
  assert.equal(
    findCanonicalEntryForStudentId(TEAM_SCHEMA, entries, "20249000", {
      id: "u-solo",
      name: "Solo",
      email: "solo@gmail.com",
      studentId: "20249000",
      banned: true,
    }),
    null,
  );

  // Logged-in user lookup by email, userId, or studentId
  assert.equal(
    findCanonicalEntryForUser(TEAM_SCHEMA, entries, {
      id: "u-other",
      email: "mat20241003@std.psut.edu.jo",
      studentId: null,
    })?.leadRow.id,
    "r-team",
  );
  assert.equal(
    findCanonicalEntryForUser(TEAM_SCHEMA, entries, {
      id: "u-other2",
      email: "other@gmail.com",
      studentId: "20241002",
    })?.leadRow.id,
    "r-team",
  );
});

test("isSameAttendanceActor matches across email/login and student_id modes, locked teams take priority, and malformed tokens are rejected", async () => {
  const {
    buildCanonicalAttendanceEntries,
    findCanonicalEntryForStudentId,
    findCanonicalEntryForUser,
    isSameAttendanceActor,
  } = await import("./form-attendance");

  // Cross-mode actor matching: Student ID -> PSUT email & vice versa
  assert.equal(
    isSameAttendanceActor(
      { email: null, name: "Student ID 20241001" },
      { email: "lea20241001@std.psut.edu.jo", name: "Lead" },
    ),
    true,
  );
  assert.equal(
    isSameAttendanceActor(
      { email: "lea20241001@std.psut.edu.jo", name: "Lead" },
      { email: null, name: "Student ID 20241001", studentId: "20241001" },
    ),
    true,
  );
  assert.equal(
    isSameAttendanceActor(
      { email: null, name: "Student ID 20241001" },
      { email: "mat20241002@std.psut.edu.jo", name: "Mate" },
    ),
    false,
  );

  // Malformed student_id tokens (missing studentId or unknown mode) must be rejected
  const missingSidToken = makeAttendanceToken({
    formId: "form-1",
    responseId: "resp-1",
    email: "",
    mode: "student_id",
    studentId: "",
  });
  assert.equal(verifyAttendanceToken(missingSidToken), null);

  // Locked-team entry takes priority over an earlier solo row, and test accounts are skipped for userId/userEmail matching
  const baseRow = {
    userId: null,
    respondentName: null,
    respondentEmail: null,
    userName: null,
    userEmail: null,
    partySize: 1,
    attendanceStatus: null,
    attendanceDeclineScope: null,
    attendanceSentAt: null,
    attendanceSentCount: 0,
    attendanceUpdatedAt: null,
    attendanceActorEmail: null,
    attendanceActorName: null,
    attendanceNote: null,
  };
  const { entries } = buildCanonicalAttendanceEntries(
    TEAM_SCHEMA,
    [
      {
        ...baseRow,
        id: "r-test",
        userId: "u-test",
        userEmail: "tes20247777@std.psut.edu.jo",
        userTestExpiresAt: new Date(Date.now() + 60_000),
        answers: {},
      },
      {
        ...baseRow,
        id: "r-solo-first",
        userId: "u-1",
        userEmail: "one20241111@std.psut.edu.jo",
        answers: { q_m1_sid: "20241111" },
      },
      {
        ...baseRow,
        id: "r-locked-lead",
        userId: "u-2",
        userEmail: "two20242222@std.psut.edu.jo",
        answers: { q_m1_sid: "20242222" },
      },
    ],
    [
      {
        id: "team-1",
        name: "Locked Squad",
        createdAt: new Date(0),
        membersSnapshot: [
          {
            userId: "u-2",
            name: "Two",
            email: "two20242222@std.psut.edu.jo",
            studentId: "20242222",
            handle: null,
            rating: null,
            batch: null,
            tracks: [],
          },
          {
            userId: "u-3",
            name: "Three",
            email: "thr20241111@std.psut.edu.jo",
            studentId: "20241111",
            handle: null,
            rating: null,
            batch: null,
            tracks: [],
          },
        ],
      },
    ],
  );

  // Test account response must not match via userEmail/userId
  assert.equal(findCanonicalEntryForStudentId(TEAM_SCHEMA, entries, "20247777"), null);
  // Locked team must win over the earlier solo row (both by Student ID and by signed-in userId/email + studentId)
  assert.equal(findCanonicalEntryForStudentId(TEAM_SCHEMA, entries, "20241111")?.leadRow.id, "r-locked-lead");
  assert.equal(
    findCanonicalEntryForUser(TEAM_SCHEMA, entries, {
      id: "u-1",
      email: "one20241111@std.psut.edu.jo",
      studentId: "20241111",
    })?.leadRow.id,
    "r-locked-lead",
  );
});

test("effectiveAttendancePartySize and computeAttendanceStats drop member count on 1-member-out", async () => {
  const { effectiveAttendancePartySize, isResponseDeclined } = await import("./form-attendance");

  assert.equal(isResponseDeclined({ attendanceStatus: "declined" }), true);
  assert.equal(isResponseDeclined({ attendanceStatus: "confirmed" }), false);
  assert.equal(isResponseDeclined({ attendanceStatus: null }), false);

  assert.equal(effectiveAttendancePartySize(3, "confirmed", null), 3);
  assert.equal(effectiveAttendancePartySize(3, "confirmed", "member"), 2);
  assert.equal(effectiveAttendancePartySize(2, "pending", "member"), 1);
  assert.equal(effectiveAttendancePartySize(1, "pending", "member"), 1);
  assert.equal(effectiveAttendancePartySize(3, "declined", "team"), 0);

  const stats = computeAttendanceStats([
    { attendanceStatus: "confirmed", attendanceDeclineScope: "member", partySize: 3 },
    { attendanceStatus: "pending", attendanceDeclineScope: "member", partySize: 2 },
    { attendanceStatus: "declined", attendanceDeclineScope: "team", partySize: 3 },
    { attendanceStatus: "confirmed", attendanceDeclineScope: null, partySize: 2 },
  ]);
  assert.deepEqual(stats, {
    total: 4,
    confirmed: 2,
    declined: 1,
    pending: 1,
    notSent: 0,
    totalUsers: 10,
    confirmedUsers: 4, // (3 - 1) + 2
    declinedUsers: 5, // 3 whole-team + 1 from confirmed trio + 1 from pending pair
    pendingUsers: 1, // (2 - 1)
    notSentUsers: 0,
  });
});

