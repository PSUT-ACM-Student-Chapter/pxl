import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildJsonContestExport,
  buildXmlContestExport,
  canAccessIcpcExport,
  DEFAULT_ICPC_EXPORT_POLICY,
  filterExportTeams,
  normalizeEmailList,
  parseIcpcExportPolicy,
  type ExportTeamInput,
} from "./icpc-export-formats";

const sampleTeams: ExportTeamInput[] = [
  {
    id: "t1",
    teamKey: "dj-1",
    name: "Official <Alpha>",
    affiliation: "PSUT",
    category: "official",
    isDisqualified: false,
  },
  {
    id: "t2",
    teamKey: "dj-2",
    name: "Unofficial Alumni",
    affiliation: "PSUT",
    category: "unofficial",
    isDisqualified: false,
  },
  {
    id: "t3",
    teamKey: "dj-3",
    name: "Guest Team",
    affiliation: "JU",
    category: "guest",
    isDisqualified: false,
  },
  {
    id: "t4",
    teamKey: "dj-4",
    name: "DQ Team",
    affiliation: null,
    category: "official",
    isDisqualified: true,
  },
];

describe("icpc-export-formats", () => {
  it("evaluates customizable export permissions safely and blocks non-staff while running/frozen", () => {
    const policy = {
      ...DEFAULT_ICPC_EXPORT_POLICY,
      allowJudges: true,
      allowBalloonRunners: false,
      allowParticipantsAfterEnd: true,
      allowPublicAfterEnd: false,
      grantedUserEmails: ["coach@psut.edu.jo"],
    };

    // Admin always allowed
    assert.equal(
      canAccessIcpcExport(policy, {
        isAdmin: true,
        isJudge: false,
        isBalloonRunner: false,
        isParticipant: false,
        userEmail: null,
        contestStatus: "running",
        isFrozen: true,
      }),
      true,
    );

    // Explicitly granted email allowed
    assert.equal(
      canAccessIcpcExport(policy, {
        isAdmin: false,
        isJudge: false,
        isBalloonRunner: false,
        isParticipant: false,
        userEmail: "COACH@PSUT.EDU.JO",
        contestStatus: "running",
        isFrozen: true,
      }),
      true,
    );

    // Balloon runner blocked when disabled
    assert.equal(
      canAccessIcpcExport(policy, {
        isAdmin: false,
        isJudge: false,
        isBalloonRunner: true,
        isParticipant: false,
        userEmail: "runner@psut.edu.jo",
        contestStatus: "ended",
        isFrozen: false,
      }),
      false,
    );

    // Balloon runner STILL blocked during Blind Hour / running even when allowBalloonRunners is enabled
    const runnerPolicy = { ...policy, allowBalloonRunners: true };
    assert.equal(
      canAccessIcpcExport(runnerPolicy, {
        isAdmin: false,
        isJudge: false,
        isBalloonRunner: true,
        isParticipant: false,
        userEmail: "runner@psut.edu.jo",
        contestStatus: "running",
        isFrozen: true,
      }),
      false,
    );
    assert.equal(
      canAccessIcpcExport(runnerPolicy, {
        isAdmin: false,
        isJudge: false,
        isBalloonRunner: true,
        isParticipant: false,
        userEmail: "runner@psut.edu.jo",
        contestStatus: "ended",
        isFrozen: true,
      }),
      false,
    );
    assert.equal(
      canAccessIcpcExport(runnerPolicy, {
        isAdmin: false,
        isJudge: false,
        isBalloonRunner: true,
        isParticipant: false,
        userEmail: "runner@psut.edu.jo",
        contestStatus: "ended",
        isFrozen: false,
      }),
      true,
    );

    // Participant blocked while frozen even if contest ended
    assert.equal(
      canAccessIcpcExport(policy, {
        isAdmin: false,
        isJudge: false,
        isBalloonRunner: false,
        isParticipant: true,
        userEmail: "team@std.psut.edu.jo",
        contestStatus: "ended",
        isFrozen: true,
      }),
      false,
    );

    // Participant allowed once ended AND unfrozen
    assert.equal(
      canAccessIcpcExport(policy, {
        isAdmin: false,
        isJudge: false,
        isBalloonRunner: false,
        isParticipant: true,
        userEmail: "team@std.psut.edu.jo",
        contestStatus: "ended",
        isFrozen: false,
      }),
      true,
    );
  });

  it("filters official, unofficial, guest, and disqualified teams according to options", () => {
    const officialOnly = filterExportTeams(sampleTeams, {
      includeUnofficial: false,
      includeGuests: false,
      includeDisqualified: false,
    });
    assert.deepEqual(
      officialOnly.map((t) => t.id),
      ["t1"],
    );

    const withUnofficialAndGuest = filterExportTeams(sampleTeams, {
      includeUnofficial: true,
      includeGuests: true,
      includeDisqualified: false,
    });
    assert.deepEqual(
      withUnofficialAndGuest.map((t) => t.id),
      ["t1", "t2", "t3"],
    );

    const all = filterExportTeams(sampleTeams, {
      includeUnofficial: true,
      includeGuests: true,
      includeDisqualified: true,
    });
    assert.equal(all.length, 4);
  });

  it("normalizes email lists and round-trips export policy JSON", () => {
    assert.deepEqual(
      normalizeEmailList("Coach@PSUT.edu.jo, bad-email\ncoach@psut.edu.jo; mc@acm.org"),
      ["coach@psut.edu.jo", "mc@acm.org"],
    );
    assert.deepEqual(normalizeEmailList(null), []);
    assert.deepEqual(normalizeEmailList(undefined), []);
    const parsed = parseIcpcExportPolicy(
      JSON.stringify({ allowJudges: false, allowPublicAfterEnd: true, grantedUserEmails: ["A@B.CO"] }),
    );
    assert.equal(parsed.allowJudges, false);
    assert.equal(parsed.allowPublicAfterEnd, true);
    assert.deepEqual(parsed.grantedUserEmails, ["a@b.co"]);
  });

  it("serializes structured JSON and properly escaped ICPC XML exports (stripping illegal XML 1.0 control chars)", () => {
    const input = {
      contestSlug: "winter-2026",
      contestTitle: 'PSUT & Friends\u0000\u000B "2026"',
      status: "ended",
      isFrozen: false,
      startsAtIso: "2026-12-12T08:00:00.000Z",
      endsAtIso: "2026-12-12T13:00:00.000Z",
      durationMin: 300,
      filters: { includeUnofficial: true, includeGuests: false, includeDisqualified: false },
      problems: [{ letter: "A", title: "A & B <Warmup>" }],
      teams: sampleTeams.slice(0, 2),
      standings: [
        {
          rank: 1,
          teamKey: "dj-1",
          teamName: "Official <Alpha>",
          affiliation: "PSUT",
          category: "official" as const,
          isDisqualified: false,
          solved: 1,
          penalty: 25,
        },
      ],
      submissions: [
        { id: "10", teamKey: "dj-1", problemLetter: "A", timeSec: 1500, verdict: "AC" },
        { id: "11", teamKey: "dj-2", problemLetter: "A", timeSec: 1600, verdict: "WA" },
      ],
      exportedAtIso: "2026-12-12T13:05:00.000Z",
    };

    const jsonStr = buildJsonContestExport(input);
    const parsed = JSON.parse(jsonStr);
    assert.equal(parsed.schema, "pxl-icpc-export/v1");
    assert.equal(parsed.teams.length, 2);
    assert.equal(parsed.submissions.length, 2);
    assert.equal(parsed.submissions[0].result, "OK");

    const xml = buildXmlContestExport(input);
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes("<title>PSUT &amp; Friends &quot;2026&quot;</title>"));
    assert.equal(xml.includes("\u0000"), false);
    assert.equal(xml.includes("\u000B"), false);
    assert.ok(xml.includes("<name>Official &lt;Alpha&gt;</name>"));
    assert.ok(xml.includes("<category>unofficial</category>"));
    assert.ok(xml.includes("<solved>true</solved>"));
    assert.ok(xml.includes("<penalty>true</penalty>"));
  });
});
