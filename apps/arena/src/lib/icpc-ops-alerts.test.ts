import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyzeProblemHealth,
  evaluateDomjudgeOpsAlerts,
  formatDeskLabel,
  formatSeatWithTeam,
  formatWaitingAge,
} from "./icpc-ops-alerts";

describe("formatDeskLabel", () => {
  it("formats lab and seat cleanly and avoids duplicating lab prefix", () => {
    assert.equal(formatDeskLabel("Lab 301", "PC-04"), "Lab 301 / PC-04");
    assert.equal(formatDeskLabel("Lab 301", "301-04"), "Lab 301 / 301-04");
    assert.equal(formatDeskLabel("Lab 301", "Lab 301-04"), "Lab 301-04");
    assert.equal(formatDeskLabel("Lab 301", "lab 301 / 04"), "lab 301 / 04");
    assert.equal(formatDeskLabel("Lab 301", null), "Lab 301");
    assert.equal(formatDeskLabel("", "PC-04"), "PC-04");
    assert.equal(formatDeskLabel("  ", null), null);
  });

  it("combines lab, seat, and team name with formatSeatWithTeam", () => {
    assert.equal(formatSeatWithTeam("Lab 301", "301-04", "Team Alpha"), "Lab 301 / 301-04 · Team Alpha");
    assert.equal(formatSeatWithTeam("Lab 301", "Lab 301-04", "Team Alpha"), "Lab 301-04 · Team Alpha");
    assert.equal(formatSeatWithTeam(null, null, "Team Alpha"), "Team Alpha");
  });
});

describe("evaluateDomjudgeOpsAlerts", () => {
  const healthyBase = {
    configured: true,
    ok: true,
    hostsOk: true,
    activeJudgehosts: 2,
    totalJudgehosts: 2,
    pendingSubmissions: 1,
    oldestPendingSec: 3,
    contestStatus: "running",
    telemetryError: false,
    domjudgeContestLinked: true,
  };

  it("reports ok with zero alerts when healthy", () => {
    const res = evaluateDomjudgeOpsAlerts(healthyBase);
    assert.equal(res.pressure, "ok");
    assert.equal(res.alerts.length, 0);
  });

  it("fires critical alert when DOMjudge is down during running contest", () => {
    const res = evaluateDomjudgeOpsAlerts({ ...healthyBase, ok: false });
    assert.equal(res.pressure, "critical");
    assert.equal(res.alerts[0]?.code, "domjudge_down");
    assert.equal(res.alerts[0]?.severity, "critical");
  });

  it("fires critical alert when 0 judgehosts are active during running contest", () => {
    const res = evaluateDomjudgeOpsAlerts({ ...healthyBase, activeJudgehosts: 0, totalJudgehosts: 2 });
    assert.equal(res.pressure, "critical");
    assert.ok(res.alerts.some((a) => a.code === "no_active_judgehosts" && a.severity === "critical"));
  });

  it("fires warning when some judgehosts are offline", () => {
    const res = evaluateDomjudgeOpsAlerts({ ...healthyBase, activeJudgehosts: 1, totalJudgehosts: 3 });
    assert.equal(res.pressure, "tight");
    assert.ok(res.alerts.some((a) => a.code === "judgehosts_degraded" && a.severity === "warning"));
  });

  it("fires warning at 8 pending / 20s wait and critical at 20 pending / 60s stuck", () => {
    const tight = evaluateDomjudgeOpsAlerts({
      ...healthyBase,
      pendingSubmissions: 10,
      oldestPendingSec: 25,
    });
    assert.equal(tight.pressure, "tight");
    assert.ok(tight.alerts.some((a) => a.code === "queue_approaching_limit" && a.severity === "warning"));
    assert.ok(tight.alerts.some((a) => a.code === "submissions_stuck" && a.severity === "warning"));

    const crit = evaluateDomjudgeOpsAlerts({
      ...healthyBase,
      pendingSubmissions: 22,
      oldestPendingSec: 75,
    });
    assert.equal(crit.pressure, "critical");
    assert.ok(crit.alerts.some((a) => a.code === "queue_approaching_limit" && a.severity === "critical"));
    assert.ok(crit.alerts.some((a) => a.code === "submissions_stuck" && a.severity === "critical"));
  });
  it("downgrades non-running contests to warning and suppresses queue alerts", () => {
    const sched = evaluateDomjudgeOpsAlerts({
      ...healthyBase,
      contestStatus: "scheduled",
      activeJudgehosts: 0,
      pendingSubmissions: 25,
      oldestPendingSec: 90,
    });
    assert.equal(sched.pressure, "tight");
    assert.ok(sched.alerts.every((a) => a.severity === "warning"));
    assert.ok(!sched.alerts.some((a) => a.code === "submissions_stuck" || a.code === "queue_approaching_limit"));
  });
});

describe("analyzeProblemHealth", () => {
  const problems = [
    { letter: "A", title: "Easy" },
    { letter: "B", title: "Broken" },
    { letter: "C", title: "Tight TL" },
  ];

  it("computes counts and flags anomalies (including TLE spike at 15+ attempts)", () => {
    const subs = [
      { problemLetter: "A", teamKey: "t1", verdict: "AC" },
      { problemLetter: "A", teamKey: "t2", verdict: "WA" },
      ...Array.from({ length: 15 }, (_, i) => ({
        problemLetter: "B",
        teamKey: `t${i}`,
        verdict: "WA",
      })),
      ...Array.from({ length: 16 }, (_, i) => ({
        problemLetter: "C",
        teamKey: `t${i}`,
        verdict: "TLE",
      })),
    ];
    const rows = analyzeProblemHealth(problems, subs);
    assert.equal(rows[0].acCount, 1);
    assert.equal(rows[0].anomaly, null);
    assert.ok(rows[1].anomaly?.includes("0 ACs"));
    assert.ok(rows[2].anomaly?.includes("TLE spike"));
  });

  it("buildProblemHealthFromAggregates produces identical output to analyzeProblemHealth", async () => {
    const { buildProblemHealthFromAggregates } = await import("./icpc-ops-alerts");
    const problems = [
      { letter: "A", title: "Easy" },
      { letter: "B", title: "Broken" },
      { letter: "C", title: "Tight TL" },
      { letter: "D", title: "Untouched" },
    ];
    const subs = [
      { problemLetter: "A", teamKey: "t1", verdict: "AC" },
      { problemLetter: "A", teamKey: "t1", verdict: "WA" },
      ...Array.from({ length: 16 }, (_, i) => ({
        problemLetter: "B",
        teamKey: `t${i}`,
        verdict: "WA",
      })),
      ...Array.from({ length: 10 }, (_, i) => ({
        problemLetter: "C",
        teamKey: `t${i}`,
        verdict: "TLE",
      })),
    ];
    const fromRaw = analyzeProblemHealth(problems, subs);
    const fromSqlAgg = buildProblemHealthFromAggregates(problems, [
      {
        problemLetter: "A",
        totalSubmissions: 2,
        acCount: 1,
        pendingCount: 0,
        ceCount: 0,
        rteCount: 0,
        tleCount: 0,
        waCount: 1,
        uniqueTeamsAttempted: 1,
        uniqueTeamsSolved: 1,
      },
      {
        problemLetter: "B",
        totalSubmissions: 16,
        acCount: 0,
        pendingCount: 0,
        ceCount: 0,
        rteCount: 0,
        tleCount: 0,
        waCount: 16,
        uniqueTeamsAttempted: 16,
        uniqueTeamsSolved: 0,
      },
      {
        problemLetter: "C",
        totalSubmissions: 10,
        acCount: 0,
        pendingCount: 0,
        ceCount: 0,
        rteCount: 0,
        tleCount: 10,
        waCount: 0,
        uniqueTeamsAttempted: 10,
        uniqueTeamsSolved: 0,
      },
    ]);
    assert.deepEqual(fromSqlAgg, fromRaw);
  });
});

describe("formatWaitingAge", () => {
  it("classifies waiting severity accurately", () => {
    const now = Date.parse("2026-12-12T10:10:00Z");
    assert.deepEqual(formatWaitingAge("2026-12-12T10:09:30Z", now), { label: "<1m", severity: "normal" });
    assert.deepEqual(formatWaitingAge("2026-12-12T10:06:30Z", now), { label: "3m", severity: "warn" });
    assert.deepEqual(formatWaitingAge("2026-12-12T10:04:00Z", now), { label: "6m", severity: "urgent" });
  });
});
