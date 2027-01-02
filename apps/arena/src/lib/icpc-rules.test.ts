import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  areIcpcStatementsOpen,
  assignLabSeats,
  computeBalloonAward,
  computeContestScoreboard,
  computeManualScoreboard,
  extractTeamsFromFormResponses,
  formatIcpcContestDbError,
  generateContestShortCode,
  generateHumanPasscode,
  generateSequentialUsername,
  hasAnyManualJudgingProblem,
  isPenaltyExcludedVerdict,
  normalizePasscodeInput,
  normalizeStudentId,
  parseLabCapacities,
  parseTeamsCsv,
  resolveEffectiveVerdict,
  resolveIcpcContestStatus,
  resolveProblemJudgingMode,
  resolveUniqueContestShortCode,
  slugifyTeamUsername,
  suggestFormImportMapping,
  summarizeContestJudgingModes,
  type IcpcManualVerdict,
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

  it("generates short contest codes while preserving trailing numbers when truncated", () => {
    assert.equal(generateContestShortCode("testing-round-4"), "TESTING4");
    assert.equal(generateContestShortCode("testing-round-12"), "TESTIN12");
    assert.equal(generateContestShortCode("psut-winter-2026"), "PSUT2026");
    assert.equal(generateContestShortCode("psut26"), "PSUT26");
    assert.equal(generateContestShortCode("icpc-finals"), "ICPCFINA");
    assert.equal(generateContestShortCode("round-12345"), "ROUND123");
    assert.match(generateContestShortCode("a"), /^ICPC\d{3}$/);
  });

  it("deduplicates auto-generated contest short codes against existing ones", () => {
    const taken = new Set(["TESTINGR", "testing4"]);
    assert.equal(resolveUniqueContestShortCode("testing-round-4", taken), "TESTING2");
    assert.equal(resolveUniqueContestShortCode("testing-round-5", taken), "TESTING5");
    const takenMany = new Set(["ICPCFINA", "ICPCFIN2", "ICPCFIN3"]);
    assert.equal(resolveUniqueContestShortCode("icpc-finals", takenMany), "ICPCFIN4");
  });

  it("formats Drizzle/Postgres contest constraint errors without leaking raw SQL", () => {
    const rawSqlErr = Object.assign(
      new Error('Failed query: insert into "icpc_contests" ... params: secret-projector-key'),
      { cause: { code: "23505", constraint: "icpc_contests_short_code_unique" } },
    );
    const shortCodeMsg = formatIcpcContestDbError(rawSqlErr, "fallback");
    assert.match(shortCodeMsg, /short lab code/i);
    assert.doesNotMatch(shortCodeMsg, /Failed query|secret-projector-key/);

    const slugErr = { cause: { code: "23505", constraint: "icpc_contests_slug_unique" } };
    assert.match(formatIcpcContestDbError(slugErr, "fallback"), /URL slug/i);

    const djErr = { code: "23505", constraint: "icpc_contests_domjudge_contest_id_uidx" };
    assert.match(formatIcpcContestDbError(djErr, "fallback"), /DOMjudge/i);

    const unknownErr = new Error('Failed query: insert into "icpc_contests" ... params: secret');
    assert.equal(formatIcpcContestDbError(unknownErr, "Could not create contest."), "Could not create contest.");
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

  it("links submitter Arena account and teammate Student IDs when form collects no emails", () => {
    const drafts = extractTeamsFromFormResponses(
      [
        {
          id: "resp-10",
          userId: "user-1",
          respondentName: "Ahmad",
          respondentEmail: "ahm20241001@std.psut.edu.jo",
          answers: {
            q_team: "Trie Hard",
            q_m1_name: "Ahmad",
            q_m1_sid: "20241001",
            q_m2_name: "Lina",
            q_m2_sid: "20241002",
            q_m3_name: "Zaid",
            q_m3_sid: " 20241003 ",
          },
        },
      ],
      {
        teamNameFieldId: "q_team",
        memberNameFieldIds: ["q_m1_name", "q_m2_name", "q_m3_name"],
        memberStudentIdFieldIds: ["q_m1_sid", "q_m2_sid", "q_m3_sid"],
      },
    );

    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].members.length, 3);
    assert.deepEqual(drafts[0].members[0], {
      displayName: "Ahmad",
      email: "ahm20241001@std.psut.edu.jo",
      studentId: "20241001",
      userId: "user-1",
    });
    assert.deepEqual(drafts[0].members[1], {
      displayName: "Lina",
      email: null,
      studentId: "20241002",
      userId: null,
    });
    assert.deepEqual(drafts[0].members[2], {
      displayName: "Zaid",
      email: null,
      studentId: "20241003",
      userId: null,
    });
  });

  it("falls back to submitter Arena account when only Team Name is mapped, and avoids proxy mislinking", () => {
    const soloDrafts = extractTeamsFromFormResponses(
      [
        {
          id: "resp-solo",
          userId: "user-solo",
          respondentName: "Noor",
          respondentEmail: "noo20231111@std.psut.edu.jo",
          answers: { q_team: "Solo Wolf" },
        },
      ],
      { teamNameFieldId: "q_team" },
    );
    assert.equal(soloDrafts[0].members.length, 1);
    assert.equal(soloDrafts[0].members[0].userId, "user-solo");
    assert.equal(soloDrafts[0].members[0].studentId, "20231111");

    // Proxy submission: submitter's Student ID conflicts with Member 1's Student ID -> do not mislink userId.
    const proxyDrafts = extractTeamsFromFormResponses(
      [
        {
          id: "resp-proxy",
          userId: "user-admin",
          respondentName: "Organizer",
          respondentEmail: "org20210001@std.psut.edu.jo",
          answers: { q_team: "Other Team", q_m1_name: "Student A", q_m1_sid: "20249999" },
        },
        {
          // Non-PSUT coach email (respondentSid === null) submitting for a student with a Student ID
          id: "resp-coach-proxy",
          userId: "user-coach",
          respondentName: "Coach",
          respondentEmail: "coach@psut.edu.jo",
          answers: { q_team: "Coached Team", q_m1_name: "Student B", q_m1_sid: "20248888" },
        },
      ],
      {
        teamNameFieldId: "q_team",
        memberNameFieldIds: ["q_m1_name"],
        memberStudentIdFieldIds: ["q_m1_sid"],
      },
    );
    assert.equal(proxyDrafts[0].members[0].userId, null);
    assert.equal(proxyDrafts[0].members[0].studentId, "20249999");
    assert.equal(proxyDrafts[1].members[0].userId, null);
    assert.equal(proxyDrafts[1].members[0].email, null);
    assert.equal(proxyDrafts[1].members[0].studentId, "20248888");

    // Slot 1 unmapped/blank while Teammates 2 & 3 are mapped -> submitter is prepended as Member 1.
    const unmappedM1Drafts = extractTeamsFromFormResponses(
      [
        {
          id: "resp-unmapped-m1",
          userId: "user-m1",
          respondentName: "Captain",
          respondentEmail: "cap20241001@std.psut.edu.jo",
          answers: { q_team: "No M1 Fields", q_m2_name: "Teammate 2", q_m2_sid: "20241002" },
        },
      ],
      {
        teamNameFieldId: "q_team",
        memberNameFieldIds: ["", "q_m2_name"],
        memberStudentIdFieldIds: ["", "q_m2_sid"],
      },
    );
    assert.equal(unmappedM1Drafts[0].members.length, 2);
    assert.equal(unmappedM1Drafts[0].members[0].userId, "user-m1");
    assert.equal(unmappedM1Drafts[0].members[0].studentId, "20241001");
    assert.equal(unmappedM1Drafts[0].members[1].displayName, "Teammate 2");
    assert.equal(unmappedM1Drafts[0].members[1].studentId, "20241002");
  });

  it("normalizes student IDs and auto-suggests mappings for standard contest forms", () => {
    assert.equal(normalizeStudentId(" 20241012 "), "20241012");
    assert.equal(normalizeStudentId("abc"), null);
    assert.equal(normalizeStudentId("12345"), null);

    const suggested = suggestFormImportMapping([
      { id: "q_name", label: "Your Info · Full Name", prefill: "full_name" },
      { id: "q_sid", label: "Your Info · University ID", prefill: "student_id" },
      { id: "q_email", label: "Contact Details · University Email", type: "email", prefill: "email" },
      { id: "q_uni", label: "University / Affiliation" },
      { id: "q_tname", label: "Team Name" },
      { id: "q_m2_name", label: "Team Member 2 · Full Name" },
      { id: "q_m2_sid", label: "Team Member 2 · Student ID" },
      { id: "q_m3_name", label: "Team Member 3 · Full Name" },
      { id: "q_m3_sid", label: "Team Member 3 · Student ID" },
    ]);

    assert.equal(suggested.teamNameFieldId, "q_tname");
    assert.equal(suggested.affiliationFieldId, "q_uni");
    assert.deepEqual(suggested.memberNameFieldIds, ["q_name", "q_m2_name", "q_m3_name"]);
    assert.deepEqual(suggested.memberStudentIdFieldIds, ["q_sid", "q_m2_sid", "q_m3_sid"]);
    assert.deepEqual(suggested.memberEmailFieldIds, ["q_email", "", ""]);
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

describe("hybrid judging mode (auto vs auto_manual)", () => {
  it("resolves effective verdicts across auto and auto_manual modes", () => {
    assert.equal(resolveEffectiveVerdict("auto", "WA", null), "WA");
    assert.equal(resolveEffectiveVerdict("auto", "PENDING", null), "PENDING");
    assert.equal(resolveEffectiveVerdict("auto_manual", "PENDING", null), "PENDING");
    assert.equal(resolveEffectiveVerdict("auto_manual", "AC", null), "AWAITING_REVIEW");
    assert.equal(resolveEffectiveVerdict("auto_manual", "WA", null), "AWAITING_REVIEW");
    assert.equal(resolveEffectiveVerdict("auto_manual", "WA", "AC"), "AC");
    assert.equal(resolveEffectiveVerdict("auto_manual", "AC", "WA"), "WA");
  });

  it("computes manual scoreboard with penalties, CE-free rule, pending unreviewed, and freeze cutoff", () => {
    const startMs = Date.parse("2026-12-11T10:00:00Z");
    const freezeMs = Date.parse("2026-12-11T12:00:00Z");
    const problems = [
      { id: "pA", letter: "A", domjudgeProblemId: "dj-a" },
      { id: "pB", letter: "B", domjudgeProblemId: "dj-b" },
    ];
    const teams = [
      { id: "t1", name: "Alpha", affiliation: "PSUT", domjudgeTeamId: "dj-1", penaltyAdjustmentMin: 0, isDisqualified: false },
      { id: "t2", name: "Beta", affiliation: "PSUT", domjudgeTeamId: "dj-2", penaltyAdjustmentMin: 0, isDisqualified: false },
    ];
    const submissions = [
      // Alpha: CE (free), WA (+20), AC at +30m -> penalty 50, first to solve A
      { id: "s1", teamDjId: "dj-1", problemDjId: "dj-a", timeIso: "2026-12-11T10:05:00Z" },
      { id: "s2", teamDjId: "dj-1", problemDjId: "dj-a", timeIso: "2026-12-11T10:15:00Z" },
      { id: "s3", teamDjId: "dj-1", problemDjId: "dj-a", timeIso: "2026-12-11T10:30:00Z" },
      // Alpha: unreviewed submission on B -> pending
      { id: "s4", teamDjId: "dj-1", problemDjId: "dj-b", timeIso: "2026-12-11T11:00:00Z" },
      // Beta: AC on A at +40m (after Alpha), AC on B at +130m (during freeze)
      { id: "s5", teamDjId: "dj-2", problemDjId: "dj-a", timeIso: "2026-12-11T10:40:00Z" },
      { id: "s6", teamDjId: "dj-2", problemDjId: "dj-b", timeIso: "2026-12-11T12:10:00Z" },
    ];
    const manualVerdicts = new Map<string, IcpcManualVerdict>([
      ["s1", "CE"],
      ["s2", "WA"],
      ["s3", "AC"],
      ["s5", "AC"],
      ["s6", "AC"],
    ]);

    const publicBoard = computeManualScoreboard({
      submissions,
      manualVerdicts,
      problems,
      teams,
      contestStartsAtMs: startMs,
      freezeCutoffMs: freezeMs,
      publicOnly: true,
      actorTeamId: "t1",
    });

    // Under freeze, Beta's s6 is pending; both solved 1, Beta has lower penalty (40 vs 50)
    assert.equal(publicBoard[0].teamName, "Beta");
    assert.equal(publicBoard[0].solved, 1);
    assert.equal(publicBoard[0].penalty, 40);
    assert.equal(publicBoard[0].problems[1].pending, 1);
    assert.equal(publicBoard[1].teamName, "Alpha");
    assert.equal(publicBoard[1].penalty, 50);
    assert.equal(publicBoard[1].problems[0].firstToSolve, true);
    assert.equal(publicBoard[1].problems[1].pending, 1);

    // Staff sees unfrozen scoreboard where Beta solved 2
    const staffBoard = computeManualScoreboard({
      submissions,
      manualVerdicts,
      problems,
      teams,
      contestStartsAtMs: startMs,
      freezeCutoffMs: freezeMs,
      publicOnly: false,
      actorTeamId: null,
    });
    assert.equal(staffBoard[0].teamName, "Beta");
    assert.equal(staffBoard[0].solved, 2);
    assert.equal(staffBoard[0].problems[1].solved, true);
  });

  it("preserves earlier unresolved pending count on out-of-order AC and ignores post-contest submissions", () => {
    const startMs = Date.parse("2026-05-01T10:00:00Z");
    const endMs = Date.parse("2026-05-01T15:00:00Z");
    const manualVerdicts = new Map<string, IcpcManualVerdict>([
      ["s2", "AC"],
      ["s3", "AC"],
    ]);
    const rows = computeManualScoreboard({
      submissions: [
        { id: "s1", teamDjId: "t1", problemDjId: "p1", timeIso: "2026-05-01T10:10:00Z" }, // unreviewed
        { id: "s2", teamDjId: "t1", problemDjId: "p1", timeIso: "2026-05-01T10:12:00Z" }, // reviewed AC first
        { id: "s3", teamDjId: "t1", problemDjId: "p2", timeIso: "2026-05-01T15:05:00Z" }, // after contest end
      ],
      manualVerdicts,
      problems: [
        { id: "prob-a", letter: "A", domjudgeProblemId: "p1" },
        { id: "prob-b", letter: "B", domjudgeProblemId: "p2" },
      ],
      teams: [
        { id: "team-1", name: "Alpha", affiliation: null, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "t1" },
      ],
      contestStartsAtMs: startMs,
      contestEndsAtMs: endMs,
      freezeCutoffMs: null,
      publicOnly: true,
      actorTeamId: null,
    });
    assert.equal(rows[0].solved, 1);
    assert.equal(rows[0].problems[0].solved, true);
    assert.equal(rows[0].problems[0].pending, 1);
    assert.equal(rows[0].problems[1].solved, false);
  });

  it("computes unified auto-mode scoreboard with PENDING, CE, extensions, freeze, and DQ exclusion", () => {
    const startMs = Date.parse("2026-05-01T10:00:00Z");
    const extendedEndMs = Date.parse("2026-05-01T15:30:00Z");
    const freezeMs = Date.parse("2026-05-01T14:30:00Z");
    const verdicts = new Map<string, string>([
      ["s1", "CE"],
      ["s2", "WA"],
      ["s3", "AC"],
      ["s4", "RUNNING"],
      ["s5", "AC"],
      ["s6", "AC"],
    ]);
    const rows = computeContestScoreboard({
      submissions: [
        { id: "s1", teamDjId: "t1", problemDjId: "p1", timeIso: "2026-05-01T10:05:00Z" }, // CE -> 0 penalty
        { id: "s2", teamDjId: "t1", problemDjId: "p1", timeIso: "2026-05-01T10:10:00Z" }, // WA -> +20
        { id: "s3", teamDjId: "t1", problemDjId: "p1", timeIso: "2026-05-01T10:20:00Z" }, // AC -> 20 + 20 = 40
        { id: "s4", teamDjId: "t1", problemDjId: "p2", timeIso: "2026-05-01T10:30:00Z" }, // RUNNING -> pending
        { id: "s5", teamDjId: "t1", problemDjId: "p2", timeIso: "2026-05-01T15:10:00Z" }, // Extended window, frozen for public
        { id: "s6", teamDjId: "t2", problemDjId: "p1", timeIso: "2026-05-01T10:01:00Z" }, // DQ team -> hidden & no FTS
      ],
      verdicts,
      problems: [
        { id: "prob-a", letter: "A", domjudgeProblemId: "p1" },
        { id: "prob-b", letter: "B", domjudgeProblemId: "p2" },
      ],
      teams: [
        { id: "team-1", name: "Alpha", affiliation: null, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "t1" },
        { id: "team-2", name: "DQ Squad", affiliation: null, isDisqualified: true, penaltyAdjustmentMin: 0, domjudgeTeamId: "t2" },
      ],
      contestStartsAtMs: startMs,
      contestEndsAtMs: extendedEndMs,
      freezeCutoffMs: freezeMs,
      publicOnly: true,
      actorTeamId: "team-1",
    });

    assert.equal(rows.length, 1);
    assert.equal(rows[0].teamName, "Alpha");
    assert.equal(rows[0].isMe, true);
    assert.equal(rows[0].solved, 1);
    assert.equal(rows[0].penalty, 40);
    assert.equal(rows[0].problems[0].firstToSolve, true);
    assert.equal(rows[0].problems[1].solved, false);
    assert.equal(rows[0].problems[1].pending, 2);
  });

  it("keeps unofficial and guest teams unranked (rank 0), never steals First-to-Solve, and supports scope=official", () => {
    const startMs = Date.parse("2026-12-11T10:00:00Z");
    const teams = [
      { id: "u1", name: "Alumni Unofficial", affiliation: null, category: "unofficial" as const, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "dj-u1" },
      { id: "g1", name: "Guest Uni", affiliation: null, category: "guest" as const, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "dj-g1" },
      { id: "o1", name: "Official One", affiliation: null, category: "official" as const, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "dj-o1" },
      { id: "o2", name: "Official Two", affiliation: null, category: "official" as const, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "dj-o2" },
    ];
    const problems = [
      { id: "pA", letter: "A", domjudgeProblemId: "dj-pA" },
      { id: "pB", letter: "B", domjudgeProblemId: "dj-pB" },
    ];
    const submissions = [
      // Unofficial solves A and B earliest
      { id: "s1", teamDjId: "dj-u1", problemDjId: "dj-pA", timeIso: "2026-12-11T10:05:00Z" },
      { id: "s2", teamDjId: "dj-u1", problemDjId: "dj-pB", timeIso: "2026-12-11T10:10:00Z" },
      // Guest solves A second
      { id: "s3", teamDjId: "dj-g1", problemDjId: "dj-pA", timeIso: "2026-12-11T10:08:00Z" },
      // Official One solves A at 15m -> must still win First-to-Solve!
      { id: "s4", teamDjId: "dj-o1", problemDjId: "dj-pA", timeIso: "2026-12-11T10:15:00Z" },
      // Official Two solves A at 20m
      { id: "s5", teamDjId: "dj-o2", problemDjId: "dj-pA", timeIso: "2026-12-11T10:20:00Z" },
    ];
    const verdicts = new Map<string, string>([
      ["s1", "AC"],
      ["s2", "AC"],
      ["s3", "AC"],
      ["s4", "AC"],
      ["s5", "AC"],
    ]);

    const combined = computeContestScoreboard({
      submissions,
      verdicts,
      problems,
      teams,
      contestStartsAtMs: startMs,
      freezeCutoffMs: null,
      publicOnly: true,
      actorTeamId: null,
      scope: "all",
    });

    // Sorted by score: u1 (2 solved), g1 (1, 8m), o1 (1, 15m), o2 (1, 20m)
    assert.deepEqual(
      combined.map((r) => ({ id: r.teamId, category: r.category, rank: r.rank })),
      [
        { id: "u1", category: "unofficial", rank: 0 },
        { id: "g1", category: "guest", rank: 0 },
        { id: "o1", category: "official", rank: 1 },
        { id: "o2", category: "official", rank: 2 },
      ],
    );
    // Official-only First-to-Solve: neither u1 nor g1 gets firstToSolve on A or B; o1 gets FTS on A
    assert.equal(combined[0].problems[0].firstToSolve, false);
    assert.equal(combined[0].problems[1].firstToSolve, false);
    assert.equal(combined[1].problems[0].firstToSolve, false);
    assert.equal(combined[2].problems[0].firstToSolve, true);
    assert.equal(combined[3].problems[0].firstToSolve, false);

    const officialOnly = computeContestScoreboard({
      submissions,
      verdicts,
      problems,
      teams,
      contestStartsAtMs: startMs,
      freezeCutoffMs: null,
      publicOnly: true,
      actorTeamId: null,
      scope: "official",
    });
    assert.deepEqual(
      officialOnly.map((r) => ({ id: r.teamId, rank: r.rank })),
      [
        { id: "o1", rank: 1 },
        { id: "o2", rank: 2 },
      ],
    );
    assert.equal(officialOnly[0].problems[0].firstToSolve, true);
  });

  it("preserves official tie-rank numbering (1, *, 1, 3) when an unofficial team is interleaved", () => {
    const startMs = Date.parse("2026-12-11T10:00:00Z");
    const teams = [
      { id: "o1", name: "Alpha Official", affiliation: null, category: "official" as const, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "dj-o1" },
      { id: "u1", name: "Beta Unofficial", affiliation: null, category: "unofficial" as const, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "dj-u1" },
      { id: "o2", name: "Gamma Official", affiliation: null, category: "official" as const, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "dj-o2" },
      { id: "o3", name: "Delta Official", affiliation: null, category: "official" as const, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "dj-o3" },
    ];
    const problems = [{ id: "pA", letter: "A", domjudgeProblemId: "dj-pA" }];
    const submissions = [
      { id: "s1", teamDjId: "dj-o1", problemDjId: "dj-pA", timeIso: "2026-12-11T10:10:00Z" },
      { id: "s2", teamDjId: "dj-u1", problemDjId: "dj-pA", timeIso: "2026-12-11T10:10:00Z" },
      { id: "s3", teamDjId: "dj-o2", problemDjId: "dj-pA", timeIso: "2026-12-11T10:10:00Z" },
      { id: "s4", teamDjId: "dj-o3", problemDjId: "dj-pA", timeIso: "2026-12-11T10:25:00Z" },
    ];
    const verdicts = new Map<string, string>([
      ["s1", "AC"],
      ["s2", "AC"],
      ["s3", "AC"],
      ["s4", "AC"],
    ]);

    const rows = computeContestScoreboard({
      submissions,
      verdicts,
      problems,
      teams,
      contestStartsAtMs: startMs,
      freezeCutoffMs: null,
      publicOnly: true,
      actorTeamId: null,
      scope: "all",
    });

    assert.deepEqual(
      rows.map((r) => ({ id: r.teamId, rank: r.rank })),
      [
        { id: "o1", rank: 1 },
        { id: "u1", rank: 0 },
        { id: "o2", rank: 1 },
        { id: "o3", rank: 3 },
      ],
    );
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

describe("per-problem judging mode resolution & summary", () => {
  it("inherits contest default when problem override is null/undefined and honors explicit overrides", () => {
    assert.equal(resolveProblemJudgingMode("auto", null), "auto");
    assert.equal(resolveProblemJudgingMode("auto", undefined), "auto");
    assert.equal(resolveProblemJudgingMode("auto", "auto_manual"), "auto_manual");
    assert.equal(resolveProblemJudgingMode("auto_manual", null), "auto_manual");
    assert.equal(resolveProblemJudgingMode("auto_manual", "auto"), "auto");
    assert.equal(resolveProblemJudgingMode("auto_manual", "auto_manual"), "auto_manual");
  });

  it("summarizes all-auto, all-manual, mixed, and empty problem lists accurately", () => {
    assert.deepEqual(summarizeContestJudgingModes("auto", []), {
      autoCount: 0,
      manualCount: 0,
      pureManualCount: 0,
      hasAuto: true,
      hasManual: false,
      isMixed: false,
      allAuto: true,
      allManual: false,
    });
    assert.deepEqual(summarizeContestJudgingModes("auto_manual", []), {
      autoCount: 0,
      manualCount: 0,
      pureManualCount: 0,
      hasAuto: false,
      hasManual: true,
      isMixed: false,
      allAuto: false,
      allManual: true,
    });
    assert.deepEqual(
      summarizeContestJudgingModes("auto", [
        { judgingMode: null },
        { judgingMode: "auto" },
        { judgingMode: "auto_manual" },
      ]),
      {
        autoCount: 2,
        manualCount: 1,
        pureManualCount: 0,
        hasAuto: true,
        hasManual: true,
        isMixed: true,
        allAuto: false,
        allManual: false,
      },
    );
    assert.deepEqual(
      summarizeContestJudgingModes("auto", [{ judgingMode: "auto_manual" }]),
      {
        autoCount: 0,
        manualCount: 1,
        pureManualCount: 0,
        hasAuto: false,
        hasManual: true,
        isMixed: false,
        allAuto: false,
        allManual: true,
      },
    );
    assert.equal(hasAnyManualJudgingProblem("auto", []), false);
    assert.equal(hasAnyManualJudgingProblem("auto_manual", []), true);
    assert.equal(hasAnyManualJudgingProblem("manual", []), true);
    assert.equal(hasAnyManualJudgingProblem("auto", [{ judgingMode: null }, { judgingMode: "auto" }]), false);
    assert.equal(hasAnyManualJudgingProblem("auto", [{ judgingMode: null }, { judgingMode: "auto_manual" }]), true);
    assert.equal(hasAnyManualJudgingProblem("auto", [{ judgingMode: null }, { judgingMode: "manual" }]), true);
    assert.equal(hasAnyManualJudgingProblem("auto_manual", [{ judgingMode: "auto" }]), false);
  });

  it("resolves mixed-mode verdicts independently per problem and preserves manual_locked after switching to auto", () => {
    const autoProbMode = resolveProblemJudgingMode("auto", null);
    const hybridProbMode = resolveProblemJudgingMode("auto", "auto_manual");
    const pureManualProbMode = resolveProblemJudgingMode("auto", "manual");
    assert.equal(resolveEffectiveVerdict(autoProbMode, "AC", null), "AC");
    assert.equal(resolveEffectiveVerdict(hybridProbMode, "AC", null), "AWAITING_REVIEW");
    assert.equal(resolveEffectiveVerdict(hybridProbMode, "AC", "WA"), "WA");
    assert.equal(resolveEffectiveVerdict(pureManualProbMode, null, null), "AWAITING_REVIEW");
    assert.equal(resolveEffectiveVerdict(pureManualProbMode, null, "AC"), "AC");
    // Live switch back to `auto` keeps finalized human decisions locked, while releasing unlocked auto verdicts:
    assert.equal(resolveEffectiveVerdict("auto", "WA", "AC", "manual_locked"), "AC");
    assert.equal(resolveEffectiveVerdict("auto", "AC", null, "auto"), "AC");
  });

  it("excludes CE and JUDGE_ERROR from wrong-attempt penalty in computeContestScoreboard", () => {
    assert.equal(isPenaltyExcludedVerdict("CE"), true);
    assert.equal(isPenaltyExcludedVerdict("JUDGE_ERROR"), true);
    assert.equal(isPenaltyExcludedVerdict("JE"), true);
    assert.equal(isPenaltyExcludedVerdict("WA"), false);
    assert.equal(isPenaltyExcludedVerdict("TLE"), false);

    const startMs = Date.parse("2026-05-01T10:00:00Z");
    const endMs = Date.parse("2026-05-01T15:00:00Z");
    const rows = computeContestScoreboard({
      submissions: [
        { id: "s1", teamDjId: "t1", problemDjId: "p1", timeIso: "2026-05-01T10:05:00Z" },
        { id: "s2", teamDjId: "t1", problemDjId: "p1", timeIso: "2026-05-01T10:10:00Z" },
        { id: "s3", teamDjId: "t1", problemDjId: "p1", timeIso: "2026-05-01T10:15:00Z" },
      ],
      verdicts: new Map([
        ["s1", "JUDGE_ERROR"],
        ["s2", "CE"],
        ["s3", "AC"],
      ]),
      problems: [{ id: "prob-a", letter: "A", domjudgeProblemId: "p1" }],
      teams: [
        { id: "team-1", name: "Alpha", affiliation: null, isDisqualified: false, penaltyAdjustmentMin: 0, domjudgeTeamId: "t1" },
      ],
      contestStartsAtMs: startMs,
      contestEndsAtMs: endMs,
      freezeCutoffMs: null,
      publicOnly: true,
      actorTeamId: null,
    });
    assert.equal(rows[0].solved, 1);
    assert.equal(rows[0].penalty, 15);
    assert.equal(rows[0].problems[0].attempts, 1);
  });
});


