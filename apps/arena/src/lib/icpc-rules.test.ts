import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  areIcpcStatementsOpen,
  assignLabSeats,
  computeBalloonAward,
  extractTeamsFromFormResponses,
  generateHumanPasscode,
  generateSequentialUsername,
  normalizePasscodeInput,
  parseLabCapacities,
  parseTeamsCsv,
  resolveIcpcContestStatus,
  slugifyTeamUsername,
} from "./icpc-rules";

describe("username and passcode generation", () => {
  it("slugifies team names into DOMjudge-safe unique usernames", () => {
    const taken = new Set<string>();
    assert.equal(slugifyTeamUsername("Bit Wizards!", taken), "bit-wizards");
    assert.equal(slugifyTeamUsername("Bit Wizards", taken), "bit-wizards-2");
    assert.equal(slugifyTeamUsername("Bit Wizards", taken), "bit-wizards-3");
    assert.equal(slugifyTeamUsername("   !!!  ", taken), "team");
  });

  it("generates sequential prefixed usernames skipping taken ones", () => {
    const taken = new Set(["psut-01", "psut-02"]);
    assert.equal(generateSequentialUsername("PSUT-", 1, taken), "psut-03");
    assert.equal(generateSequentialUsername("PSUT-", 1, taken), "psut-04");
  });

  it("generates unambiguous XXXX-XXXX passcodes without 0/O/1/I/l", () => {
    const code = generateHumanPasscode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  });

  it("normalizes typed passcodes with or without hyphen/spaces", () => {
    assert.equal(normalizePasscodeInput("abcd-2345"), "ABCD-2345");
    assert.equal(normalizePasscodeInput("abcd2345"), "ABCD-2345");
    assert.equal(normalizePasscodeInput("  abcd 2345 "), "ABCD-2345");
    assert.equal(normalizePasscodeInput("custom-pass"), "CUSTOM-PASS");
  });
});

describe("lab and seat capacity allocation", () => {
  it("parses lab capacities and allocates seats sequentially across labs", () => {
    const labs = parseLabCapacities("Lab 301: 2 / 6\nLab 302: 1\n# comment");
    assert.deepEqual(labs, [
      { lab: "Lab 301", pcs: 2, seats: 6 },
      { lab: "Lab 302", pcs: 1, seats: undefined },
    ]);

    const seats = assignLabSeats(4, labs);
    assert.deepEqual(seats, [
      { lab: "Lab 301", seat: "PC-01" },
      { lab: "Lab 301", seat: "PC-02" },
      { lab: "Lab 302", seat: "PC-01" },
      null,
    ]);

    const skipped = assignLabSeats(2, labs, "PC-", new Set(["Lab 301::PC-01"]));
    assert.deepEqual(skipped, [
      { lab: "Lab 301", seat: "PC-02" },
      { lab: "Lab 302", seat: "PC-01" },
    ]);
  });
});

describe("form and CSV team importers", () => {
  it("extracts teams from Arena form responses and skips already imported IDs", () => {
    const drafts = extractTeamsFromFormResponses(
      [
        {
          id: "resp-1",
          respondentName: "Ali",
          respondentEmail: "ali@psut.edu.jo",
          answers: { q_team: "DP Masters", q_aff: "PSUT", q_cat: "Official", q_m1: "Ali", q_e1: "ALI@PSUT.EDU.JO" },
        },
        {
          id: "resp-2",
          respondentName: "Sara",
          respondentEmail: "sara@guest.org",
          answers: { q_team: "External Stars", q_aff: "JU", q_cat: "Guest" },
        },
      ],
      {
        teamNameFieldId: "q_team",
        affiliationFieldId: "q_aff",
        categoryFieldId: "q_cat",
        memberNameFieldIds: ["q_m1"],
        memberEmailFieldIds: ["q_e1"],
      },
      new Set(["resp-2"]),
    );

    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].name, "DP Masters");
    assert.equal(drafts[0].members[0].email, "ali@psut.edu.jo");
  });

  it("parses quoted CSV teams with UTF-8 BOM and header skipping", () => {
    const drafts = parseTeamsCsv(
      `\uFEFFTeam Name,Affiliation,Category,Lab,Seat,Member 1,Email 1\n"AC,DC",PSUT,Official,Lab 301,PC-05,Omar,omar@psut.edu.jo`,
    );
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].name, "AC,DC");
    assert.equal(drafts[0].lab, "Lab 301");
    assert.equal(drafts[0].seat, "PC-05");
    assert.equal(drafts[0].members[0].displayName, "Omar");
  });

  it("parses tab-separated (Sheets/Excel), semicolon-separated, and single-line team names", () => {
    const tsv = parseTeamsCsv("Team Name\tAffiliation\tCategory\tLab\tSeat\nBit Wizards\tPSUT\tOfficial\tLab 302\tPC-09");
    assert.equal(tsv.length, 1);
    assert.equal(tsv[0].name, "Bit Wizards");
    assert.equal(tsv[0].lab, "Lab 302");
    assert.equal(tsv[0].seat, "PC-09");

    const semi = parseTeamsCsv("DP Kings;PSUT;Guest;Lab 301;PC-02");
    assert.equal(semi.length, 1);
    assert.equal(semi[0].name, "DP Kings");
    assert.equal(semi[0].category, "guest");

    const single = parseTeamsCsv("Team");
    assert.equal(single.length, 1);
    assert.equal(single[0].name, "Team");
  });
});

describe("computeBalloonAward", () => {
  it("awards First Blood (3), First to Solve (2), and regular AC (1)", () => {
    const rules = {
      regularCount: 1,
      firstProblemSolveCount: 2,
      firstProblemBadge: "First to Solve",
      firstEverSolveCount: 3,
      firstEverBadge: "First Blood",
    };
    assert.deepEqual(computeBalloonAward(rules, { isFirstSolve: true, isFirstEverSolve: true }), {
      balloonCount: 3,
      prizeLabel: "First Blood",
    });
    assert.deepEqual(computeBalloonAward(rules, { isFirstSolve: true, isFirstEverSolve: false }), {
      balloonCount: 2,
      prizeLabel: "First to Solve",
    });
    assert.deepEqual(computeBalloonAward(rules, { isFirstSolve: false, isFirstEverSolve: false }), {
      balloonCount: 1,
      prizeLabel: null,
    });
  });
});

describe("contest status time sync & statement visibility", () => {
  const start = Date.parse("2026-12-11T10:00:00Z");
  const end = Date.parse("2026-12-11T15:00:00Z");
  const before = start - 60_000;
  const during = start + 60_000;
  const after = end + 60_000;

  it("auto-transitions scheduled -> running -> ended based on clock", () => {
    assert.equal(resolveIcpcContestStatus("scheduled", start, end, before), "scheduled");
    assert.equal(resolveIcpcContestStatus("scheduled", start, end, start), "running");
    assert.equal(resolveIcpcContestStatus("scheduled", start, end, during), "running");
    assert.equal(resolveIcpcContestStatus("scheduled", start, end, after), "ended");
    assert.equal(resolveIcpcContestStatus("running", start, end, during), "running");
    assert.equal(resolveIcpcContestStatus("running", start, end, after), "ended");
  });

  it("never auto-transitions draft or archived contests", () => {
    assert.equal(resolveIcpcContestStatus("draft", start, end, during), "draft");
    assert.equal(resolveIcpcContestStatus("draft", start, end, after), "draft");
    assert.equal(resolveIcpcContestStatus("archived", start, end, before), "archived");
  });

  it("keeps statements locked before start time and unlocks once running/ended", () => {
    assert.equal(areIcpcStatementsOpen("draft", start, end, during), false);
    assert.equal(areIcpcStatementsOpen("scheduled", start, end, before), false);
    assert.equal(areIcpcStatementsOpen("running", start, end, before), false);
    assert.equal(areIcpcStatementsOpen("scheduled", start, end, start), true);
    assert.equal(areIcpcStatementsOpen("running", start, end, during), true);
    assert.equal(areIcpcStatementsOpen("ended", start, end, before), true);
    assert.equal(areIcpcStatementsOpen("archived", start, end, before), true);
  });
});

