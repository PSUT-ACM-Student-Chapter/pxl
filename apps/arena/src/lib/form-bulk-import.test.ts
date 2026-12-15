import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  autoMapSheetHeaders,
  buildEntryAddedNotification,
  buildImportRecordsFromSheet,
  buildImportTemplateCsv,
  detectDelimiter,
  extractEntryEmails,
  extractEntryStudentIds,
  parseDelimitedSheet,
} from "./form-bulk-import";
import type { FormSchema } from "./form-schema";

const SAMPLE_SCHEMA: FormSchema = {
  version: 1,
  sections: [
    {
      id: "sec_1",
      title: "Registration",
      afterAction: "continue",
      questions: [
        { id: "q_team", type: "short_text", label: "Team Name", required: true },
        { id: "q_email", type: "email", label: "Captain Email", required: true },
        { id: "q_year", type: "number", label: "Graduation Year", required: false },
        {
          id: "q_tracks",
          type: "multiple_choice",
          label: "Preferred Tracks",
          required: false,
          options: [
            { id: "o1", label: "Graphs" },
            { id: "o2", label: "DP" },
            { id: "o3", label: "Math, Geometry" },
          ],
        },
      ],
    },
  ],
};

describe("parseDelimitedSheet", () => {
  it("detects TSV from Google Sheets copy-paste and handles quoted CSV with commas/newlines", () => {
    assert.equal(detectDelimiter("Team Name\tCaptain Email\nAlpha\ta@b.com"), "\t");
    assert.equal(detectDelimiter("Team Name,Captain Email\nAlpha,a@b.com"), ",");
    assert.equal(detectDelimiter("Team Name;Captain Email\nAlpha;a@b.com"), ";");

    const parsed = parseDelimitedSheet(
      '\uFEFF"Team Name","Captain Email","Notes"\r\n"Team ""One""",alice@std.psut.edu.jo,"Line 1\nLine 2"\r\n,,\r\n',
    );
    assert.equal(parsed.delimiter, ",");
    assert.deepEqual(parsed.headers, ["Team Name", "Captain Email", "Notes"]);
    assert.equal(parsed.rows.length, 1);
    assert.deepEqual(parsed.rows[0], ['Team "One"', "alice@std.psut.edu.jo", "Line 1\nLine 2"]);
  });
});

describe("autoMapSheetHeaders & buildImportRecordsFromSheet", () => {
  it("auto-maps exact, normalized, respondent, and unambiguous fuzzy headers", () => {
    const questions = SAMPLE_SCHEMA.sections[0].questions;
    const mapping = autoMapSheetHeaders(
      ["Respondent Name", "Team Name *", "Captain Email", "Graduation Year", "Preferred Tracks", "Extra Unused"],
      questions,
    );

    assert.deepEqual(mapping, [
      { kind: "respondent_name" },
      { kind: "question", questionId: "q_team" },
      { kind: "question", questionId: "q_email" },
      { kind: "question", questionId: "q_year" },
      { kind: "question", questionId: "q_tracks" },
      { kind: "ignore" },
    ]);

    const { records, skippedBlank } = buildImportRecordsFromSheet(
      [
        ["Alice", "Binary Stars", "20230001@std.psut.edu.jo", "2027", "Graphs, DP", "ignored"],
        ["", "", "", "", "", "only ignored"],
        ["Bob", "Solo Wave", "20230002@std.psut.edu.jo", "2026", "Math, Geometry", ""],
      ],
      mapping,
      SAMPLE_SCHEMA,
    );

    assert.equal(skippedBlank, 1);
    assert.equal(records.length, 2);
    assert.equal(records[0].respondentName, "Alice");
    assert.equal(records[0].respondentEmail, "20230001@std.psut.edu.jo");
    assert.deepEqual(records[0].answers, {
      q_team: "Binary Stars",
      q_email: "20230001@std.psut.edu.jo",
      q_year: 2027,
      q_tracks: ["Graphs", "DP"],
    });
    // Preserves exact option label containing a comma without splitting it.
    assert.deepEqual(records[1].answers.q_tracks, ["Math, Geometry"]);
  });

  it("generates a UTF-8 BOM CSV template with respondent and question columns", () => {
    const csv = buildImportTemplateCsv(SAMPLE_SCHEMA.sections[0].questions);
    assert.ok(csv.startsWith("\uFEFF"));
    assert.equal(
      csv.slice(1).trim(),
      "Respondent Name,Respondent Email,Team Name,Captain Email,Graduation Year,Preferred Tracks",
    );
  });

  it("handles spaces before quoted CSV fields, extra columns, Email Address question precedence, and combined comma-containing options", () => {
    const parsed = parseDelimitedSheet('Name, "Team", Extra\nAlice, "Bob, Jr.", Val, TrailingExtra');
    assert.equal(parsed.headers.length, 4);
    assert.deepEqual(parsed.rows[0], ["Alice", "Bob, Jr.", "Val", "TrailingExtra"]);

    const schemaWithEmailAddress: FormSchema = {
      version: 1,
      sections: [
        {
          id: "s1",
          title: "S",
          afterAction: "continue",
          questions: [
            { id: "q_email_addr", type: "email", label: "Email Address", required: true },
            ...SAMPLE_SCHEMA.sections[0].questions,
          ],
        },
      ],
    };

    const map = autoMapSheetHeaders(["Email Address", "Preferred Tracks", "Respondent Email"], schemaWithEmailAddress.sections[0].questions);
    assert.deepEqual(map, [
      { kind: "question", questionId: "q_email_addr" },
      { kind: "question", questionId: "q_tracks" },
      { kind: "respondent_email" },
    ]);

    const { records } = buildImportRecordsFromSheet(
      [["alice@std.psut.edu.jo", "Graphs, Math, Geometry", "not-an-email"]],
      map,
      schemaWithEmailAddress,
    );
    assert.equal(records.length, 1);
    assert.deepEqual(records[0].answers.q_tracks, ["Graphs", "Math, Geometry"]);
    // Invalid explicit respondentEmail is ignored and falls back to the valid email answer.
    assert.equal(records[0].respondentEmail, "alice@std.psut.edu.jo");
  });
});

describe("extractEntryEmails", () => {
  it("collects and deduplicates valid emails from respondent/linked metadata and all email questions", () => {
    const teamSchema: FormSchema = {
      version: 1,
      sections: [
        {
          id: "s1",
          title: "Team",
          afterAction: "continue",
          questions: [
            { id: "q_cap_email", type: "email", label: "Captain Email", required: true },
            { id: "q_m2_email", type: "short_text", label: "Member 2 Email", required: false },
            { id: "q_m3_email", type: "short_text", label: "Member 3 E-mail", required: false },
            { id: "q_notes", type: "short_text", label: "Notes", required: false },
          ],
        },
      ],
    };

    const emails = extractEntryEmails(
      teamSchema,
      {
        q_cap_email: "  ALICE@std.psut.edu.jo ",
        q_m2_email: "bob@gmail.com",
        q_m3_email: "not-an-email",
        q_notes: "ignore@example.com",
      },
      ["alice@std.psut.edu.jo", "charlie@psut.edu.jo", null, "invalid"],
    );

    assert.deepEqual(emails, [
      "alice@std.psut.edu.jo",
      "charlie@psut.edu.jo",
      "bob@gmail.com",
    ]);
  });

  it("returns an empty array when no valid email is present and rejects malformed CSV emails", () => {
    const emails = extractEntryEmails(SAMPLE_SCHEMA, { q_team: "No Email Team", q_email: "" }, [
      null,
      "",
      "alice,bob@gmail.com",
      "foo@bar..com",
      'a"b@example.com',
      ".foo@bar.com",
    ]);
    assert.deepEqual(emails, []);
  });
});

describe("buildEntryAddedNotification", () => {
  it("includes form title, optional event schedule, and optional confirmation message", () => {
    const plain = buildEntryAddedNotification({
      title: "Spring Workshop",
      schema: SAMPLE_SCHEMA,
      confirmationMessage: null,
    });
    assert.equal(plain.title, "You've been added to Spring Workshop");
    assert.ok(plain.body.includes('An organizer has added you to "Spring Workshop" on PXL Arena.'));

    const rich = buildEntryAddedNotification({
      title: "ICPC Qualifiers",
      schema: {
        ...SAMPLE_SCHEMA,
        eventDetails: {
          enabled: true,
          location: "PSUT Lab 1",
          startsAt: "2026-12-20T10:00",
        },
      },
      confirmationMessage: "Bring your university ID!",
    });
    assert.ok(rich.body.includes("Where: PSUT Lab 1"));
    assert.ok(rich.body.includes("Bring your university ID!"));
  });
});

describe("extractEntryStudentIds", () => {
  it("extracts and normalizes student IDs across submitter and teammate fields", () => {
    const sidSchema: FormSchema = {
      version: 1,
      sections: [
        {
          id: "s1",
          title: "Team",
          afterAction: "continue",
          questions: [
            { id: "q_sid1", type: "short_text", label: "Student ID", prefill: "student_id", required: true },
            { id: "q_sid2", type: "short_text", label: "Member 2 University ID", required: false },
            { id: "q_sid3", type: "number", label: "Member 3 SID", required: false },
            { id: "q_other", type: "short_text", label: "Notes", required: false },
          ],
        },
      ],
    };

    const sids = extractEntryStudentIds(sidSchema, {
      q_sid1: "2023-0001",
      q_sid2: "moh20241012",
      q_sid3: 20230001,
      q_other: "20259999",
    });

    assert.deepEqual(sids, ["20230001", "20241012"]);
  });
});
