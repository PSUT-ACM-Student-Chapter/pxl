import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  autoMapSheetHeaders,
  buildImportRecordsFromSheet,
  buildImportTemplateCsv,
  detectDelimiter,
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
