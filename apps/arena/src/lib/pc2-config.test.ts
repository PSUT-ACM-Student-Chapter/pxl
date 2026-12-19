import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPc2AccountsTsv,
  buildPc2CdpFiles,
  buildPc2ContestYaml,
  buildPc2Ini,
  buildPc2ProblemsetYaml,
  buildPc2RosterRows,
  classifyPc2HealthResponse,
  DEFAULT_PC2_INI_FIELDS,
  pc2IniFilename,
  resolvePc2Url,
} from "./pc2-config";

describe("resolvePc2Url", () => {
  it("accepts https URLs, strips trailing slashes, and rejects unsafe schemes", () => {
    assert.equal(resolvePc2Url("https://pc2.psutacm.com/"), "https://pc2.psutacm.com");
    assert.equal(resolvePc2Url("https://pc2.psutacm.com/sub///"), "https://pc2.psutacm.com/sub");
    assert.equal(resolvePc2Url("javascript:alert(1)"), null);
    assert.equal(resolvePc2Url("http://pc2.psutacm.com"), null);
    assert.equal(resolvePc2Url("   "), null);
    assert.equal(resolvePc2Url(undefined), null);
  });

  it("allows http://localhost in non-production only", () => {
    const prev = process.env.NODE_ENV;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "development";
      assert.equal(resolvePc2Url("http://localhost:8080/"), "http://localhost:8080");
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      assert.equal(resolvePc2Url("http://localhost:8080/"), null);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prev;
    }
  });
});

describe("buildPc2Ini", () => {
  it("generates a WTI pc2v9.ini with scoreboard credentials and LF endings", () => {
    const ini = buildPc2Ini("wti", {
      ...DEFAULT_PC2_INI_FIELDS,
      scoreboardAccount: "scoreboard1",
      scoreboardPassword: "secret-pass",
    });

    assert.equal(
      ini,
      [
        "[client]",
        "server=pc2-server:50002",
        "",
        "[server]",
        "wtiport=8080",
        "wtiwsName=/websocket",
        "wtiscoreboardaccount=scoreboard1",
        "wtiscoreboardpassword=secret-pass",
        "",
      ].join("\n"),
    );
    assert.equal(ini.includes("\r"), false);
  });

  it("omits scoreboard credentials for server pc2v9.ini", () => {
    const ini = buildPc2Ini("server", {
      ...DEFAULT_PC2_INI_FIELDS,
      scoreboardPassword: "should-not-appear",
    });

    assert.equal(ini.includes("wtiscoreboardaccount"), false);
    assert.equal(ini.includes("should-not-appear"), false);
    assert.equal(ini.includes("wtiport=8080"), true);
  });

  it("strips newlines/CR from values and ignores section headers even after lone CR", () => {
    const ini = buildPc2Ini("wti", {
      ...DEFAULT_PC2_INI_FIELDS,
      server: "pc2-server:50002\r\ninjected=1",
      scoreboardAccount: "scoreboard2",
      scoreboardPassword: "pw",
      extraServerLines: "maxFileSize=102400\r[evil]\n# comment",
    });

    assert.equal(ini.includes("server=pc2-server:50002injected=1"), true);
    assert.equal(ini.includes("maxFileSize=102400"), true);
    assert.equal(ini.includes("[evil]"), false);
    assert.equal(ini.includes("# comment"), true);
    assert.equal(ini.includes("\r"), false);
  });

  it("returns expected override filenames", () => {
    assert.equal(pc2IniFilename("wti"), "wti.pc2v9.ini");
    assert.equal(pc2IniFilename("server"), "server.pc2v9.ini");
  });
});

describe("buildPc2AccountsTsv & buildPc2RosterRows", () => {
  it("disables login on filler scoreboard slots so only target scoreboard2 can log in", () => {
    const rows = buildPc2RosterRows({
      teams: [{ name: "PSUT\tEagles\n", password: "pass1", group: "Official" }],
      scoreboardAccount: "scoreboard2",
      scoreboardPassword: "sb-secret",
      judgeCount: 1,
      judgePassword: "j-secret",
    });

    const tsv = buildPc2AccountsTsv(rows);
    const lines = tsv.trim().split("\n");
    assert.equal(lines[0], "site\taccount\tdisplayname\tpassword\tgroup\tpermdisplay\tpermlogin");
    assert.equal(lines[1], "1\tteam1\tPSUT Eagles\tpass1\tOfficial\ttrue\ttrue");
    assert.equal(lines[2], "1\tjudge1\tJudge 1\tj-secret\t\tfalse\ttrue");
    assert.equal(lines[3], "1\tscoreboard1\tScoreboard 1\tdisabled-slot-1\t\tfalse\tfalse");
    assert.equal(lines[4], "1\tscoreboard2\tScoreboard 2\tsb-secret\t\tfalse\ttrue");
  });
});

describe("buildPc2CdpFiles", () => {
  it("generates contest.yaml, problemset.yaml, groups.tsv, teams.tsv, and accounts.tsv", () => {
    const files = buildPc2CdpFiles({
      slug: "winter-2026",
      title: "PSUT Winter ICPC 2026",
      startsAt: new Date("2026-12-20T09:00:00.000Z"),
      endsAt: new Date("2026-12-20T14:00:00.000Z"),
      freezeMinutesBeforeEnd: 60,
      teams: [
        { name: "Alpha", password: "p1", category: "official", affiliation: "PSUT" },
        { name: "Beta", password: "p2", category: "unofficial", affiliation: null },
      ],
      problems: [
        { letter: "A", title: "Sum Two", balloonColor: "#3B82F6", balloonLabel: "Blue" },
      ],
      scoreboardAccount: "scoreboard1",
      scoreboardPassword: "sb1",
      judgeCount: 1,
      judgePassword: "j1",
    });

    assert.equal(files.has("config/contest.yaml"), true);
    assert.equal(files.has("config/problemset.yaml"), true);
    assert.equal(files.has("config/groups.tsv"), true);
    assert.equal(files.has("config/teams.tsv"), true);
    assert.equal(files.has("config/accounts.tsv"), true);
    assert.equal(files.has("README.txt"), true);

    const dec = new TextDecoder();
    const contestYaml = dec.decode(files.get("config/contest.yaml"));
    assert.equal(contestYaml.includes("duration: 5:00:00"), true);
    assert.equal(contestYaml.includes("scoreboard-freeze-length: 1:00:00"), true);

    const problemYaml = dec.decode(files.get("config/problemset.yaml"));
    assert.equal(problemYaml.includes('letter: "A"'), true);
    assert.equal(problemYaml.includes('name: "Sum Two"'), true);

    const teamsTsv = dec.decode(files.get("config/teams.tsv"));
    assert.equal(teamsTsv.startsWith("File_Version\t2\n"), true);
    assert.equal(teamsTsv.includes("\tAlpha\tPSUT\t"), true);
  });

  it("formats contest.yaml and problemset.yaml helpers cleanly including empty problemsets", () => {
    const yaml = buildPc2ContestYaml({
      slug: "test",
      title: "Test",
      startsAt: new Date("2026-12-20T09:00:00.000Z"),
      endsAt: new Date("2026-12-20T11:30:00.000Z"),
      freezeMinutesBeforeEnd: 30,
    });
    assert.equal(yaml.includes("duration: 2:30:00"), true);
    assert.equal(yaml.includes("scoreboard-freeze-length: 0:30:00"), true);

    assert.equal(buildPc2ProblemsetYaml([]), "problems: []\n");

    const prob = buildPc2ProblemsetYaml([
      { letter: "b", title: "Graph", balloonColor: "#EF4444", balloonLabel: "Red" },
    ]);
    assert.equal(prob.includes('letter: "B"'), true);
    assert.equal(prob.includes('short-name: "b"'), true);
  });
});

describe("classifyPc2HealthResponse", () => {
  it("treats 401 on admin/files as ONLINE (AUTH) and 503 as DOWN (503)", () => {
    assert.equal(classifyPc2HealthResponse("admin", 401, 42).state, "online");
    assert.equal(classifyPc2HealthResponse("admin", 401, 42).label, "ONLINE (AUTH)");
    assert.equal(classifyPc2HealthResponse("files", 401, 30).state, "online");
    assert.equal(classifyPc2HealthResponse("wti", 401, 30).state, "degraded");
    assert.equal(classifyPc2HealthResponse("wti", 200, 15).state, "online");
    assert.equal(classifyPc2HealthResponse("wti", 503, 12).state, "down");
    assert.equal(classifyPc2HealthResponse("wti", 503, 12).label, "DOWN (503)");
    assert.equal(classifyPc2HealthResponse("wti", null, null).label, "UNREACHABLE");
  });
});
