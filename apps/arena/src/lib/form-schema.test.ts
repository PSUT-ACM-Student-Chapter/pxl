import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildResponsesExport,
  collectRegisteredIdentifiers,
  computeVisitedSectionIndices,
  describeDeadline,
  detectFlowIssues,
  extractRespondentEmail,
  extractStudentIdFromEmail,
  FORM_TEMPLATES,
  formatEventSchedule,
  formSchemaValidator,
  groupSectionItems,
  isEmailRegisteredInForm,
  isQuestionVisible,
  isValidEmailAddress,
  isValidSlug,
  nextIncrementedTitle,
  prefillAnswersForSchema,
  resolveNextSectionIndex,
  resolveTeamPolicy,
  slugifyFormTitle,
  suggestTeamsFromSeekers,
  summarizeDailyTimeline,
  summarizeQuestion,
  validateSubmission,
  type FormSchema,
} from "./form-schema";

test("all starter templates pass schema validation and have no flow issues", () => {
  for (const tpl of FORM_TEMPLATES) {
    const parsed = formSchemaValidator.safeParse(tpl.schema);
    assert.ok(parsed.success, `Template ${tpl.id} failed: ${parsed.success ? "" : parsed.error.issues[0]?.message}`);
    assert.deepEqual(detectFlowIssues(tpl.schema.sections), [], `Template ${tpl.id} has flow issues`);
  }
});

test("slugifyFormTitle & isValidSlug produce clean URL slugs", () => {
  assert.equal(slugifyFormTitle("Cook the Code: Relay Tournament!"), "cook-the-code-relay-tournament");
  assert.equal(slugifyFormTitle("  ACM Treasure Hunt & Lunch 2026 "), "acm-treasure-hunt-lunch-2026");
  assert.equal(isValidSlug("cook-the-code-2026"), true);
  assert.equal(isValidSlug("-bad"), false);
  assert.equal(isValidSlug("bad_slug"), false);
});

test("block-based Contest template: Solo skips Member 2 & 3, Pair skips Member 3, Full Team validates all 3", () => {
  const contest = FORM_TEMPLATES.find((t) => t.id === "contest")!.schema;

  // Solo path: hides Team Name, Member 2, and Member 3 blocks; strips stale answers
  const soloRes = validateSubmission(contest, {
    q_name: "Lina Ahmad",
    q_sid: "20240111",
    q_mode: "Solo (Looking for a team)",
    q_tname: "Leftover Team",
    q_m2_name: "Ghost Member",
  });
  assert.equal(soloRes.ok, true);
  if (soloRes.ok) {
    assert.deepEqual(soloRes.visitedSectionIds, ["sec_main"]);
    assert.equal("q_tname" in soloRes.answers, false);
    assert.equal("q_m2_name" in soloRes.answers, false);
  }

  // Pair of 2: requires Team Name & Member 2, but NOT Member 3
  const pairValid = validateSubmission(contest, {
    q_name: "Lina Ahmad",
    q_sid: "20240111",
    q_mode: "Team of 2 (Looking for a 3rd)",
    q_tname: "DP Wizards",
    q_m2_name: "Omar Khaled",
    q_m2_sid: "20240222",
  });
  assert.equal(pairValid.ok, true);
  if (pairValid.ok) {
    assert.equal(pairValid.answers.q_tname, "DP Wizards");
    assert.equal("q_m3_name" in pairValid.answers, false);
  }

  // Full Team: requires Member 3 and enforces 8-digit digitsOnly Student ID validation
  const teamInvalid = validateSubmission(contest, {
    q_name: "Lina Ahmad",
    q_sid: "2024011A", // non-digit
    q_mode: "Full Team (3 members)",
    q_tname: "DP Wizards",
    q_m2_name: "Omar Khaled",
    q_m2_sid: "2024", // too short
  });
  assert.equal(teamInvalid.ok, false);
  if (!teamInvalid.ok) {
    assert.ok(teamInvalid.errors.q_sid?.includes("digits"));
    assert.ok(teamInvalid.errors.q_m2_sid?.includes("8"));
    assert.ok(teamInvalid.errors.q_m3_name);
  }

  const teamValid = validateSubmission(contest, {
    q_name: "Lina Ahmad",
    q_sid: "20240111",
    q_mode: "Full Team (3 members)",
    q_tname: "DP Wizards",
    q_m2_name: "Omar Khaled",
    q_m2_sid: "20240222",
    q_m3_name: "Sara Nabil",
    q_m3_sid: "20240333",
  });
  assert.equal(teamValid.ok, true);
});

test("inline visibility rules (Treasure Hunt): meal & payment only required when joining lunch", () => {
  const event = FORM_TEMPLATES.find((t) => t.id === "event")!.schema;

  const noLunch = validateSubmission(event, {
    q_sname: "Zaid",
    q_ssid: "20230555",
    q_phone: "079 123 4567",
    q_lunch: "No",
    q_meal: "Classic Burger Meal", // hidden -> stripped
  });
  assert.equal(noLunch.ok, true);
  if (noLunch.ok) {
    assert.equal("q_meal" in noLunch.answers, false);
    assert.equal("q_paid" in noLunch.answers, false);
  }

  const yesLunchMissingMeal = validateSubmission(event, {
    q_sname: "Zaid",
    q_ssid: "20230555",
    q_phone: "079 123 4567",
    q_lunch: "Yes!",
  });
  assert.equal(yesLunchMissingMeal.ok, false);
  if (!yesLunchMissingMeal.ok) {
    assert.ok(yesLunchMissingMeal.errors.q_meal);
    assert.ok(yesLunchMissingMeal.errors.q_paid);
  }

  // allowOther lets student type a custom meal
  const yesLunchCustomMeal = validateSubmission(event, {
    q_sname: "Zaid",
    q_ssid: "20230555",
    q_phone: "079 123 4567",
    q_lunch: "Yes!",
    q_meal: "Veggie Wrap",
    q_paid: "Yes",
  });
  assert.equal(yesLunchCustomMeal.ok, true);
  if (yesLunchCustomMeal.ok) {
    assert.equal(yesLunchCustomMeal.answers.q_meal, "Veggie Wrap");
  }
});

test("cycle protection & flow issue detection", () => {
  const cyclic: FormSchema = {
    version: 1,
    sections: [
      { id: "s1", title: "One", afterAction: { goto: "s2" }, questions: [{ id: "q1", type: "short_text", label: "A", required: false }] },
      { id: "s2", title: "Two", afterAction: { goto: "s1" }, questions: [{ id: "q2", type: "short_text", label: "B", required: false }] },
    ],
  };
  assert.deepEqual(computeVisitedSectionIndices(cyclic.sections, {}), [0, 1]);
  assert.equal(resolveNextSectionIndex(cyclic.sections, 0, {}), 1);

  const broken: FormSchema = {
    version: 1,
    sections: [
      {
        id: "s1",
        title: "Start",
        afterAction: { goto: "s1" },
        questions: [
          {
            id: "q1",
            type: "single_choice",
            label: "Pick",
            required: true,
            branchByOption: true,
            options: [{ id: "o1", label: "Go nowhere", next: { goto: "deleted_sec" } }],
          },
        ],
      },
    ],
  };
  const issues = detectFlowIssues(broken.sections);
  assert.equal(issues.length, 2);
});

test("number, email, scale and multiple_choice validation + visibility operators", () => {
  const schema: FormSchema = {
    version: 1,
    sections: [
      {
        id: "s1",
        title: "",
        afterAction: "submit",
        questions: [
          { id: "q_num", type: "number", label: "Age", required: true, min: 16, max: 35, integerOnly: true },
          { id: "q_email", type: "email", label: "Email", required: true },
          { id: "q_scale", type: "linear_scale", label: "Level", required: true, min: 1, max: 5 },
          {
            id: "q_multi",
            type: "multiple_choice",
            label: "Tracks",
            required: true,
            options: [
              { id: "o1", label: "CP" },
              { id: "o2", label: "Events" },
            ],
          },
          {
            id: "q_followup",
            type: "short_text",
            label: "CF Handle",
            required: true,
            visibilityRule: { questionId: "q_multi", operator: "includes", value: "CP" },
          },
        ],
      },
    ],
  };

  assert.equal(isQuestionVisible(schema.sections[0].questions[4], { q_multi: ["Events"] }), false);
  assert.equal(isQuestionVisible(schema.sections[0].questions[4], { q_multi: ["Events", "CP"] }), true);

  const bad = validateSubmission(schema, {
    q_num: "20.5",
    q_email: "not-an-email",
    q_scale: 9,
    q_multi: ["Unknown"],
  });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.ok(bad.errors.q_num);
    assert.ok(bad.errors.q_email);
    assert.ok(bad.errors.q_scale);
    assert.ok(bad.errors.q_multi);
  }

  const good = validateSubmission(schema, {
    q_num: "20",
    q_email: "student@std.psut.edu.jo",
    q_scale: "4",
    q_multi: ["CP", "Events"],
    q_followup: "tourist",
  });
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.equal(good.answers.q_num, 20);
    assert.equal(good.answers.q_scale, 4);
    assert.deepEqual(good.answers.q_multi, ["CP", "Events"]);
  }
});

test("summarizeQuestion aggregates choices, scales and text answers", () => {
  const qChoice = FORM_TEMPLATES[1].schema.sections[0].questions[2];
  const sChoice = summarizeQuestion(qChoice, [
    { q_mode: "Solo (Looking for a team)" },
    { q_mode: "Solo (Looking for a team)" },
    { q_mode: "Full Team (3 members)" },
  ]);
  assert.equal(sChoice.kind, "choices");
  if (sChoice.kind === "choices") {
    assert.equal(sChoice.total, 3);
    assert.equal(sChoice.counts[0].count, 2);
    assert.equal(sChoice.counts[0].pct, 67);
  }

  const qScale = FORM_TEMPLATES[3].schema.sections[0].questions[4];
  const sScale = summarizeQuestion(qScale, [{ q_exp: 2 }, { q_exp: 4 }, { q_exp: 5 }]);
  assert.equal(sScale.kind, "scale");
  if (sScale.kind === "scale") {
    assert.equal(sScale.total, 3);
    assert.equal(sScale.average, 3.7);
  }

  const sNum = summarizeQuestion(
    { id: "q_age", type: "number", label: "Age", required: true },
    [{ q_age: 19 }, { q_age: 22 }, { q_age: 20 }, { q_age: 21 }],
  );
  assert.equal(sNum.kind, "number");
  if (sNum.kind === "number") {
    assert.equal(sNum.min, 19);
    assert.equal(sNum.max, 22);
    assert.equal(sNum.average, 20.5);
    assert.equal(sNum.median, 20.5);
  }
});

test("buildResponsesExport produces formula-safe CSV and Google Sheets TSV", () => {
  const qs = [{ id: "q1", type: "short_text" as const, label: "Team Name", required: true }];
  const rows = [
    {
      submittedAt: "2026-11-23T12:00:00.000Z",
      accountHandle: "tourist",
      accountName: "Gennady",
      accountEmail: "g@std.psut.edu.jo",
      answers: { q1: "=HYPERLINK(\"evil\")\nline2" },
    },
  ];

  const csv = buildResponsesExport(qs, rows, ",");
  assert.ok(csv.includes(`"'=HYPERLINK(""evil"")\nline2"`));

  const tsv = buildResponsesExport(qs, rows, "\t");
  assert.ok(tsv.includes("Submitted At\tHandle\tName\tEmail\tTeam Name"));
  assert.ok(tsv.includes(`'=HYPERLINK("evil") line2`));
});

test("summarizeDailyTimeline sorts days and counts submissions per day", () => {
  const out = summarizeDailyTimeline(["2026-11-22", "2026-11-20", "2026-11-22", "2026-11-21"]);
  assert.deepEqual(out, [
    { day: "2026-11-20", count: 1 },
    { day: "2026-11-21", count: 1 },
    { day: "2026-11-22", count: 2 },
  ]);
});

test("extractStudentIdFromEmail extracts PSUT student ID digits from @std.psut.edu.jo emails", () => {
  assert.equal(extractStudentIdFromEmail("moh20241012@std.psut.edu.jo"), "20241012");
  assert.equal(extractStudentIdFromEmail("  ABC20210005@STD.PSUT.EDU.JO "), "20210005");
  assert.equal(extractStudentIdFromEmail("abc202410123@std.psut.edu.jo"), "202410123");
  assert.equal(extractStudentIdFromEmail("moh20241012@gmail.com"), null);
  assert.equal(extractStudentIdFromEmail("coach@std.psut.edu.jo"), null);
  assert.equal(extractStudentIdFromEmail(null), null);
});

test("collectRegisteredIdentifiers & isEmailRegisteredInForm match teammates by student ID and email", () => {
  const schema: FormSchema = {
    version: 1,
    sections: [
      {
        id: "s1",
        title: "Team",
        afterAction: "submit",
        questions: [
          { id: "q_sid", type: "short_text", label: "Student ID", required: true, prefill: "student_id" },
          { id: "q_m2_sid", type: "short_text", label: "Member 2 Student ID", required: false, digitsOnly: true, uniqueAcrossResponses: true },
          { id: "q_custom_sid", type: "short_text", label: "Teammate 3 University ID", required: false },
          { id: "q_m4_sid", type: "short_text", label: "Member 4 Student ID", required: false },
          { id: "q_mate_email", type: "email", label: "Teammate Email", required: false },
          {
            id: "q_pref",
            type: "single_choice",
            label: "Prefer email updates?",
            required: false,
            options: [
              { id: "o_yes", label: "Yes" },
              { id: "o_no", label: "No" },
            ],
          },
        ],
      },
    ],
  };

  const registered = collectRegisteredIdentifiers(schema, [
    {
      userId: "user-submitter",
      answers: {
        q_sid: "20240111",
        q_m2_sid: " 20240222 ",
        q_custom_sid: "lmn20230333",
        q_m4_sid: "2022-0444",
        q_mate_email: "External@Example.com",
        q_pref: "Yes",
      },
      respondentEmail: "abc20240111@std.psut.edu.jo",
    },
  ]);

  // Direct submitter & teammates matched via 3-letter prefix + student ID in PSUT email
  assert.equal(isEmailRegisteredInForm("abc20240111@std.psut.edu.jo", registered), true);
  assert.equal(isEmailRegisteredInForm("xyz20240222@std.psut.edu.jo", registered), true);
  assert.equal(isEmailRegisteredInForm("  LMN20230333@STD.PSUT.EDU.JO ", registered), true);
  assert.equal(isEmailRegisteredInForm("stu20220444@std.psut.edu.jo", registered), true);
  // Matched by direct email field (case-insensitive)
  assert.equal(isEmailRegisteredInForm("external@example.com", registered), true);
  // Direct userId recorded
  assert.equal(registered.userIds.has("user-submitter"), true);
  // Unrelated students remain unregistered
  assert.equal(isEmailRegisteredInForm("def20249999@std.psut.edu.jo", registered), false);
  assert.equal(isEmailRegisteredInForm(null, registered), false);
});

test("prefillAnswersForSchema populates name, student ID, email, and CF handle without touching non-prefill fields", () => {
  const schema: FormSchema = {
    version: 1,
    sections: [
      {
        id: "s1",
        title: "",
        afterAction: "submit",
        questions: [
          { id: "q_name", type: "short_text", label: "Full Name", required: true, prefill: "full_name" },
          { id: "q_sid", type: "short_text", label: "Student ID", required: true, prefill: "student_id" },
          { id: "q_email", type: "email", label: "Email", required: true, prefill: "email" },
          { id: "q_cf", type: "short_text", label: "CF", required: false, prefill: "cf_handle" },
          { id: "q_mate", type: "short_text", label: "Teammate Name", required: false },
        ],
      },
    ],
  };

  const { answers, prefilledIds } = prefillAnswersForSchema(schema, {
    name: "Mohammad Ahmad",
    email: "moh20241012@std.psut.edu.jo",
    handle: "pxl_coder",
  });

  assert.deepEqual(answers, {
    q_name: "Mohammad Ahmad",
    q_sid: "20241012",
    q_email: "moh20241012@std.psut.edu.jo",
    q_cf: "pxl_coder",
  });
  assert.equal(prefilledIds.has("q_name"), true);
  assert.equal(prefilledIds.has("q_sid"), true);
  assert.equal(prefilledIds.has("q_mate"), false);
});

test("formatEventSchedule formats enabled event details and returns null when disabled", () => {
  assert.equal(formatEventSchedule({ enabled: false, startsAt: "2026-12-05T14:00", location: "Lab 1" }), null);

  const sameDay = formatEventSchedule({
    enabled: true,
    startsAt: "2026-12-05T14:00",
    endsAt: "2026-12-05T16:30",
    showTime: true,
    location: "IT Building · Lab 204",
  });
  assert.ok(sameDay?.when?.includes("14:00"));
  assert.ok(sameDay?.when?.includes("16:30"));
  assert.equal(sameDay?.location, "IT Building · Lab 204");

  const dateOnly = formatEventSchedule({
    enabled: true,
    startsAt: "2026-12-05",
    showTime: false,
  });
  assert.ok(dateOnly?.when?.includes("2026"));
  assert.equal(dateOnly?.location, null);
});

test("describeDeadline classifies normal, soon, urgent, and closed deadlines", () => {
  const now = new Date("2026-12-01T12:00:00+03:00");
  assert.equal(describeDeadline(new Date("2026-12-05T12:00:00+03:00"), now)?.urgency, "normal");
  assert.equal(describeDeadline(new Date("2026-12-02T06:00:00+03:00"), now)?.urgency, "soon");
  assert.equal(describeDeadline(new Date("2026-12-01T15:00:00+03:00"), now)?.urgency, "urgent");
  assert.equal(describeDeadline(new Date("2026-12-01T11:00:00+03:00"), now)?.urgency, "closed");
});

test("groupSectionItems groups consecutive block questions and nextIncrementedTitle increments numbers", () => {
  const items = groupSectionItems({
    id: "s1",
    title: "Team",
    afterAction: "submit",
    blocks: [{ id: "b1", title: "Team Member 2" }],
    questions: [
      { id: "q0", type: "short_text", label: "Team Name", required: true },
      { id: "q1", type: "short_text", label: "Full Name", required: true, blockId: "b1" },
      { id: "q2", type: "short_text", label: "Student ID", required: true, blockId: "b1" },
    ],
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].kind, "question");
  assert.equal(items[1].kind, "block");
  if (items[1].kind === "block") {
    assert.equal(items[1].questions.length, 2);
  }

  assert.equal(nextIncrementedTitle("Team Member 2"), "Team Member 3");
  assert.equal(nextIncrementedTitle("Contact Details"), "Contact Details (Copy)");
});

test("suggestTeamsFromSeekers matches pairs with closest-rated solo and groups remaining solos", () => {
  const suggestions = suggestTeamsFromSeekers(
    [
      { responseId: "r1", userId: "u1", name: "Pair A", handle: "pairA", rating: 1500, email: null, status: "need_1", teamName: "Alpha" },
      { responseId: "r2", userId: "u2", name: "Solo High", handle: "s1", rating: 1520, email: null, status: "solo" },
      { responseId: "r3", userId: "u3", name: "Solo Mid1", handle: "s2", rating: 1100, email: null, status: "solo" },
      { responseId: "r4", userId: "u4", name: "Solo Mid2", handle: "s3", rating: 1050, email: null, status: "solo" },
      { responseId: "r5", userId: "u5", name: "Solo Mid3", handle: "s4", rating: 1000, email: null, status: "solo" },
    ],
    3,
  );
  assert.equal(suggestions.length, 2);
  assert.equal(suggestions[0].label, "Alpha + 1");
  assert.deepEqual(suggestions[0].members.map((m) => m.name), ["Pair A", "Solo High"]);
  assert.equal(suggestions[1].members.length, 3);
});

test("resolveTeamPolicy supports pairs or trios allowed while disallowing solo", () => {
  const policy = resolveTeamPolicy({
    enabled: true,
    allowedSizes: [2, 3],
    allowSoloSearch: false,
    allowPairSearch: true,
  });
  assert.deepEqual(policy.allowedSizes, [2, 3]);
  assert.equal(policy.soloAllowedToCompete, false);
  assert.equal(policy.pairAllowedToCompete, true);
  assert.equal(policy.trioAllowedToCompete, true);
  assert.equal(policy.allowSoloSearch, false);
  assert.equal(policy.allowPairSearch, true);
  assert.equal(policy.summary, "Pairs (2) or Trios (3) allowed · Solo not allowed");
});

test("buildResponsesExport includes Assigned Team columns only when formed teams exist", () => {
  const qs = [{ id: "q1", type: "short_text" as const, label: "Name", required: true }];
  const withoutTeams = buildResponsesExport(qs, [
    { submittedAt: "2026-12-12T10:00:00.000Z", accountHandle: "zaid", accountName: "Zaid", accountEmail: "z@psut.edu.jo", answers: { q1: "Zaid" } },
  ]);
  assert.ok(!withoutTeams.includes("Assigned Team"));

  const withTeams = buildResponsesExport(qs, [
    {
      submittedAt: "2026-12-12T10:00:00.000Z",
      accountHandle: "zaid",
      accountName: "Zaid",
      accountEmail: "z@psut.edu.jo",
      answers: { q1: "Zaid" },
      assignedTeam: "Team Alpha",
      assignedTeammates: "Sara (20240222), Omar (20240333)",
    },
  ]);
  assert.ok(withTeams.includes('"Assigned Team","Assigned Teammates"'));
  assert.ok(withTeams.includes('"Team Alpha","Sara (20240222), Omar (20240333)"'));
});

test("isValidEmailAddress validates trimmed email strings", () => {
  assert.equal(isValidEmailAddress("student@std.psut.edu.jo"), true);
  assert.equal(isValidEmailAddress("  Guest@Example.COM  "), true);
  assert.equal(isValidEmailAddress(""), false);
  assert.equal(isValidEmailAddress("not-an-email"), false);
  assert.equal(isValidEmailAddress("a@b"), false);
  assert.equal(isValidEmailAddress(`${"a".repeat(250)}@b.co`), false);
});

test("extractRespondentEmail prefers explicit guestEmail, falls back to email question, or returns null", () => {
  const schemaWithEmail: FormSchema = {
    version: 1,
    sections: [
      {
        id: "s1",
        title: "",
        afterAction: "submit",
        questions: [
          { id: "q_name", type: "short_text", label: "Name", required: true },
          { id: "q_email", type: "email", label: "Email", required: false },
        ],
      },
    ],
  };

  assert.equal(
    extractRespondentEmail(schemaWithEmail, { q_email: "  FromForm@Example.COM " }, "  Explicit@Example.COM "),
    "explicit@example.com",
  );
  assert.equal(
    extractRespondentEmail(schemaWithEmail, { q_email: "  FromForm@Example.COM " }, null),
    "fromform@example.com",
  );
  assert.equal(extractRespondentEmail(schemaWithEmail, { q_name: "Alice" }, ""), null);
  assert.equal(extractRespondentEmail(schemaWithEmail, { q_email: "bad-email" }, "also-bad"), null);
});
