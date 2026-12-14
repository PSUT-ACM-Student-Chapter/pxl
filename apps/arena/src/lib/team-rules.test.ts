import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTeamsCsvByMember,
  buildTeamsCsvByTeam,
  csvCell,
  escapeLike,
  isUuid,
  normalizeIdeRoomId,
  normalizeJoinCode,
  parseIdeRoomTitle,
  parseTeamInput,
  slugifyTeamName,
  type TeamExportRow,
} from "./team-rules";

describe("team-rules", () => {
  it("slugifies team names cleanly", () => {
    assert.equal(slugifyTeamName("PSUT Dragons! 2026"), "psut-dragons-2026");
    assert.equal(slugifyTeamName("   ---   "), "team");
    assert.equal(slugifyTeamName("Café Bîtmask"), "cafe-bitmask");
  });

  it("normalizes join codes, IDE room ids, UUIDs, and LIKE patterns", () => {
    assert.equal(normalizeJoinCode(" ab-12_cd "), "AB12CD");
    assert.equal(normalizeIdeRoomId("tm-dragons-a1b2"), "tm-dragons-a1b2");
    assert.equal(normalizeIdeRoomId("ab"), "");
    assert.equal(normalizeIdeRoomId("room/../../etc"), "roometc");
    assert.equal(isUuid("550e8400-e29b-41d4-a716-446655440000"), true);
    assert.equal(isUuid("not-a-uuid"), false);
    assert.equal(escapeLike("100%_done\\x"), "100\\%\\_done\\\\x");
  });

  it("validates team creation input", () => {
    const ok = parseTeamInput({
      name: "  Byte   Me ",
      contestLabel: "PCPC 2026",
      cfTeamName: "ByteMe_PSUT",
      bio: "Aiming for ACPC",
      maxSize: "3",
      visibility: "private",
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.data.name, "Byte Me");
      assert.equal(ok.data.maxSize, 3);
      assert.equal(ok.data.visibility, "private");
    }

    assert.equal(parseTeamInput({ name: "A" }).ok, false);
    assert.equal(parseTeamInput({ name: "Valid", maxSize: 1 }).ok, false);
    assert.equal(parseTeamInput({ name: "Valid", maxSize: 6 }).ok, false);
    assert.equal(parseTeamInput({ name: "Valid", visibility: "secret" }).ok, false);
  });

  it("validates IDE room titles", () => {
    assert.deepEqual(parseIdeRoomTitle("  PCPC Practice #1 "), { ok: true, title: "PCPC Practice #1" });
    assert.equal(parseIdeRoomTitle("x").ok, false);
  });

  it("neutralizes CSV formula injection and quotes commas", () => {
    assert.equal(csvCell("=CMD()"), "'=CMD()");
    assert.equal(csvCell("+1234"), "'+1234");
    assert.equal(csvCell('Hello, "World"'), '"Hello, ""World"""');
  });

  it("builds by-team and by-member CSV exports with auto-extracted student IDs", () => {
    const sample: TeamExportRow[] = [
      {
        name: "PSUT Trio",
        slug: "psut-trio",
        contestLabel: "PCPC 2026",
        cfTeamName: "PSUT_Trio",
        visibility: "public",
        archivedAt: null,
        maxSize: 3,
        createdAt: new Date("2026-12-01T00:00:00Z"),
        members: [
          {
            role: "member",
            name: "Sara Zaid",
            email: "sar20230456@std.psut.edu.jo",
            cfHandle: "sara_cp",
            cfRating: 1520,
            batch: 2023,
            discordLinked: false,
          },
          {
            role: "captain",
            name: "Ahmad Ali",
            email: "ahm20241012@std.psut.edu.jo",
            cfHandle: "ahmad_cf",
            cfRating: 1750,
            batch: 2024,
            discordLinked: true,
          },
        ],
      },
    ];

    const byTeam = buildTeamsCsvByTeam(sample);
    const teamLines = byTeam.trim().split("\r\n");
    assert.equal(teamLines.length, 2);
    assert.match(teamLines[0], /Member 1 Student ID/);
    assert.match(teamLines[0], /Member 3 CF Handle/);
    // Captain is sorted first
    assert.match(teamLines[1], /PSUT Trio,PCPC 2026,active,public,PSUT_Trio,2,3,captain,Ahmad Ali,ahm20241012@std\.psut\.edu\.jo,20241012,ahmad_cf,1750,2024,member,Sara Zaid,sar20230456@std\.psut\.edu\.jo,20230456,sara_cp,1520,2023,,,,,,,/);

    const byMember = buildTeamsCsvByMember(sample);
    const memberLines = byMember.trim().split("\r\n");
    assert.equal(memberLines.length, 3);
    assert.match(memberLines[1], /PSUT Trio,PCPC 2026,active,public,captain,Ahmad Ali,ahm20241012@std\.psut\.edu\.jo,20241012,ahmad_cf,1750,2024,yes/);
    assert.match(memberLines[2], /PSUT Trio,PCPC 2026,active,public,member,Sara Zaid,sar20230456@std\.psut\.edu\.jo,20230456,sara_cp,1520,2023,no/);
  });
});
