import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildGhostDatExport,
  mapGhostVerdict,
  parseContestTimeSec,
} from "./icpc-ghost-export";

describe("icpc-ghost-export", () => {
  it("parses CLICS contest_time strings into signed integer seconds", () => {
    assert.equal(parseContestTimeSec("0:00:44.123"), 44);
    assert.equal(parseContestTimeSec("3:34:53.000"), 12893);
    assert.equal(parseContestTimeSec("-0:05:10.500"), -310);
    assert.equal(parseContestTimeSec("bad"), null);
    assert.equal(parseContestTimeSec(null), null);
  });

  it("maps DOMjudge verdicts to OK, CE, RJ, and skips pending", () => {
    assert.equal(mapGhostVerdict("AC"), "OK");
    assert.equal(mapGhostVerdict("CE"), "CE");
    assert.equal(mapGhostVerdict("WA"), "RJ");
    assert.equal(mapGhostVerdict("TLE"), "RJ");
    assert.equal(mapGhostVerdict("RTE"), "RJ");
    assert.equal(mapGhostVerdict("PENDING"), null);
    assert.equal(mapGhostVerdict(null), null);
  });

  it("produces a valid Codeforces / PC2 Ghost .dat file matching the standard schema", () => {
    const dat = buildGhostDatExport({
      contestTitle: 'PSUT "Winter" 2026',
      durationMin: 215,
      problems: [
        { letter: "B", title: "Trees, Graphs" },
        { letter: "A", title: "Warmup" },
      ],
      teams: [
        { teamKey: "dj-2", name: "Beta, Squad" },
        { teamKey: "dj-1", name: "Alpha" },
      ],
      submissions: [
        // Pre-contest test submission -> ignored
        { id: "0", teamKey: "dj-1", problemLetter: "A", timeSec: -10, verdict: "AC" },
        // Pending -> ignored
        { id: "5", teamKey: "dj-1", problemLetter: "B", timeSec: 500, verdict: null },
        // Chronologically out-of-order input -> sorted by timeSec
        { id: "3", teamKey: "dj-1", problemLetter: "A", timeSec: 137, verdict: "AC" },
        { id: "1", teamKey: "dj-1", problemLetter: "A", timeSec: 101, verdict: "CE" },
        // Post-AC submission on same problem -> ignored
        { id: "4", teamKey: "dj-1", problemLetter: "A", timeSec: 200, verdict: "WA" },
        // Beta WA then AC
        { id: "2", teamKey: "dj-2", problemLetter: "B", timeSec: 120, verdict: "TLE" },
        { id: "6", teamKey: "dj-2", problemLetter: "B", timeSec: 400, verdict: "AC" },
        // After contest end (215*60 = 12900) -> ignored
        { id: "7", teamKey: "dj-2", problemLetter: "A", timeSec: 13000, verdict: "AC" },
      ],
    });

    const lines = dat.trimEnd().split("\n");
    assert.equal(lines[0], "\x1a");
    assert.equal(lines[1], '@contest "PSUT Winter 2026"');
    assert.equal(lines[2], "@contlen 215");
    assert.equal(lines[3], "@problems 2");
    assert.equal(lines[4], "@teams 2");
    assert.equal(lines[5], "@submissions 4");
    assert.equal(lines[6], "@p A,Warmup,20,0");
    assert.equal(lines[7], "@p B,Trees Graphs,20,0");
    assert.equal(lines[8], "@t 1,0,1,Alpha");
    assert.equal(lines[9], "@t 2,0,1,Beta Squad");
    assert.equal(lines[10], "@s 1,A,1,101,CE");
    assert.equal(lines[11], "@s 2,B,1,120,RJ");
    assert.equal(lines[12], "@s 1,A,2,137,OK");
    assert.equal(lines[13], "@s 2,B,2,400,OK");
  });

  it("falls back cleanly when contest, problem, or team names contain only punctuation", () => {
    const dat = buildGhostDatExport({
      contestTitle: '"""',
      durationMin: 60,
      problems: [{ letter: "A", title: ",,," }],
      teams: [{ teamKey: "t1", name: ",,,\n" }],
      submissions: [],
    });
    const lines = dat.trimEnd().split("\n");
    assert.equal(lines[1], '@contest "ICPC Contest"');
    assert.equal(lines[6], "@p A,Problem A,20,0");
    assert.equal(lines[7], "@t 1,0,1,Team 1");
  });
});
