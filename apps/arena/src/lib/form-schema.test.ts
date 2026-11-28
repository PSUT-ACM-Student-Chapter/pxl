import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildResponsesExport,
  computeVisitedSectionIndices,
  detectFlowIssues,
  FORM_TEMPLATES,
  formSchemaValidator,
  isQuestionVisible,
  isValidSlug,
  resolveNextSectionIndex,
  slugifyFormTitle,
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

test("section branching (Cook the Code): Solo submits immediately; Team goes to Team Members", () => {
  const contest = FORM_TEMPLATES.find((t) => t.id === "contest")!.schema;

  // Solo path: skips section 1 (Team Members), does NOT require Team Name
  const soloRes = validateSubmission(contest, {
    q_name: "Lina Ahmad",
    q_sid: "20240111",
    q_mode: "Solo (You will be paired up with a team)",
    // Stale answer from a skipped section should be stripped!
    q_tname: "Leftover Team",
  });
  assert.equal(soloRes.ok, true);
  if (soloRes.ok) {
    assert.deepEqual(soloRes.visitedSectionIds, ["sec_main"]);
    assert.equal("q_tname" in soloRes.answers, false);
  }

  // Team path: visits sec_team and requires Team Name & Member 2
  const teamMissing = validateSubmission(contest, {
    q_name: "Lina Ahmad",
    q_sid: "20240111",
    q_mode: "Team (2–3 members)",
  });
  assert.equal(teamMissing.ok, false);
  if (!teamMissing.ok) {
    assert.equal(teamMissing.firstErrorSectionId, "sec_team");
    assert.ok(teamMissing.errors.q_tname);
    assert.ok(teamMissing.errors.q_m2_name);
    assert.equal(teamMissing.errors.q_m3_name, undefined);
  }

  const teamValid = validateSubmission(contest, {
    q_name: "Lina Ahmad",
    q_sid: "20240111",
    q_mode: "Team (2–3 members)",
    q_tname: "DP Wizards",
    q_m2_name: "Omar Khaled",
    q_m2_sid: "20240222",
  });
  assert.equal(teamValid.ok, true);
  if (teamValid.ok) {
    assert.deepEqual(teamValid.visitedSectionIds, ["sec_main", "sec_team"]);
    assert.equal(teamValid.answers.q_tname, "DP Wizards");
  }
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
    { q_mode: "Solo (You will be paired up with a team)" },
    { q_mode: "Solo (You will be paired up with a team)" },
    { q_mode: "Team (2–3 members)" },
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

