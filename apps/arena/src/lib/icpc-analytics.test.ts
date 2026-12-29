import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildContestAnalyticsSummary,
  buildNativeAnalyticsEvents,
  buildSubmissionTimeline,
  escapeCsvCell,
  formatAnalyticsCsv,
  MAX_ANALYTICS_EVENTS,
  type AnalyticsProblemInfo,
  type AnalyticsSubmissionEvent,
  type AnalyticsTeamInfo,
  type NativeAnalyticsSubmissionRow,
} from "./icpc-analytics";

function makeEvent(overrides: Partial<AnalyticsSubmissionEvent> = {}): AnalyticsSubmissionEvent {
  return {
    id: overrides.id ?? "sub-1",
    minuteOffset: overrides.minuteOffset ?? 5,
    problemId: overrides.problemId ?? "prob-a",
    problemLetter: overrides.problemLetter ?? "A",
    teamId: overrides.teamId ?? "team-1",
    teamName: overrides.teamName ?? "Alpha",
    verdict: overrides.verdict ?? "AC",
    language: overrides.language ?? "cpp",
    waitMs: overrides.waitMs !== undefined ? overrides.waitMs : 200,
    judgeMs: overrides.judgeMs !== undefined ? overrides.judgeMs : 450,
  };
}

describe("buildSubmissionTimeline", () => {
  it("handles empty events with zeroed buckets and KPIs", () => {
    const res = buildSubmissionTimeline([], {
      scope: "total",
      startMin: 0,
      endMin: 30,
      bucketMin: 10,
      mode: "interval",
    });

    assert.equal(res.buckets.length, 3);
    assert.deepEqual(
      res.buckets.map((b) => [b.startMin, b.endMin, b.label, b.total, b.activeTeams]),
      [
        [0, 10, "0-10m", 0, 0],
        [10, 20, "10-20m", 0, 0],
        [20, 30, "20-30m", 0, 0],
      ],
    );
    assert.deepEqual(res.kpis, {
      totalSubs: 0,
      acSubs: 0,
      acRatePct: 0,
      peakPerMin: 0,
      uniqueTeams: 0,
      verdictBreakdown: {},
    });
  });

  it("buckets verdicts, active teams, boundary endMin, and KPIs in interval mode", () => {
    const events: AnalyticsSubmissionEvent[] = [
      makeEvent({ id: "1", minuteOffset: 2, teamId: "t1", verdict: "AC" }),
      makeEvent({ id: "2", minuteOffset: 4, teamId: "t2", verdict: "WA" }),
      makeEvent({ id: "3", minuteOffset: 9, teamId: "t1", verdict: "tle" }),
      makeEvent({ id: "4", minuteOffset: 10, teamId: "t2", verdict: "CE" }),
      makeEvent({ id: "5", minuteOffset: 15, teamId: "t3", verdict: "RTE" }),
      makeEvent({ id: "6", minuteOffset: 20, teamId: "t3", verdict: "MLE" }), // boundary == endMin
      makeEvent({ id: "7", minuteOffset: 25, teamId: "t4", verdict: "AC" }), // out of range
    ];

    const res = buildSubmissionTimeline(events, {
      scope: "total",
      startMin: 0,
      endMin: 20,
      bucketMin: 10,
      mode: "interval",
    });

    assert.equal(res.buckets.length, 2);
    assert.deepEqual(res.buckets[0], {
      startMin: 0,
      endMin: 10,
      label: "0-10m",
      total: 3,
      ac: 1,
      wa: 1,
      tle: 1,
      ce: 0,
      rte: 0,
      other: 0,
      activeTeams: 2,
    });
    assert.deepEqual(res.buckets[1], {
      startMin: 10,
      endMin: 20,
      label: "10-20m",
      total: 3,
      ac: 0,
      wa: 0,
      tle: 0,
      ce: 1,
      rte: 1,
      other: 1,
      activeTeams: 2,
    });

    assert.equal(res.kpis.totalSubs, 6);
    assert.equal(res.kpis.acSubs, 1);
    assert.equal(res.kpis.acRatePct, 16.7);
    assert.equal(res.kpis.peakPerMin, 0.3);
    assert.equal(res.kpis.uniqueTeams, 3);
    assert.deepEqual(res.kpis.verdictBreakdown, {
      AC: 1,
      WA: 1,
      TLE: 1,
      CE: 1,
      RTE: 1,
      MLE: 1,
    });
  });

  it("accumulates counts and running unique activeTeams in cumulative mode without double-counting", () => {
    const events: AnalyticsSubmissionEvent[] = [
      makeEvent({ id: "1", minuteOffset: 1, teamId: "t1", verdict: "WA" }),
      makeEvent({ id: "2", minuteOffset: 2, teamId: "t2", verdict: "AC" }),
      makeEvent({ id: "3", minuteOffset: 12, teamId: "t1", verdict: "AC" }), // returning team t1
      makeEvent({ id: "4", minuteOffset: 25, teamId: "t3", verdict: "CE" }), // new team t3
    ];

    const res = buildSubmissionTimeline(events, {
      scope: "total",
      startMin: 0,
      endMin: 30,
      bucketMin: 10,
      mode: "cumulative",
    });

    assert.equal(res.buckets.length, 3);
    assert.equal(res.buckets[0].total, 2);
    assert.equal(res.buckets[0].activeTeams, 2);

    assert.equal(res.buckets[1].total, 3);
    assert.equal(res.buckets[1].ac, 2);
    assert.equal(res.buckets[1].wa, 1);
    assert.equal(res.buckets[1].activeTeams, 2); // t1 + t2, NOT 3

    assert.equal(res.buckets[2].total, 4);
    assert.equal(res.buckets[2].ce, 1);
    assert.equal(res.buckets[2].activeTeams, 3); // t1 + t2 + t3

    // peakPerMin reflects interval peak (2 subs in 10 min = 0.2), not cumulative total
    assert.equal(res.kpis.peakPerMin, 0.2);
  });

  it("filters by problem and team scope cleanly", () => {
    const events: AnalyticsSubmissionEvent[] = [
      makeEvent({ id: "1", problemId: "pA", teamId: "t1", verdict: "AC", minuteOffset: 3 }),
      makeEvent({ id: "2", problemId: "pB", teamId: "t1", verdict: "WA", minuteOffset: 6 }),
      makeEvent({ id: "3", problemId: "pA", teamId: "t2", verdict: "TLE", minuteOffset: 12 }),
    ];

    const byProblem = buildSubmissionTimeline(events, {
      scope: "problem",
      problemId: "pA",
      startMin: 0,
      endMin: 20,
      bucketMin: 10,
      mode: "interval",
    });
    assert.equal(byProblem.kpis.totalSubs, 2);
    assert.equal(byProblem.kpis.uniqueTeams, 2);

    const byTeam = buildSubmissionTimeline(events, {
      scope: "team",
      teamId: "t1",
      startMin: 0,
      endMin: 20,
      bucketMin: 10,
      mode: "interval",
    });
    assert.equal(byTeam.kpis.totalSubs, 2);
    assert.equal(byTeam.kpis.uniqueTeams, 1);

    const missingId = buildSubmissionTimeline(events, {
      scope: "problem",
      startMin: 0,
      endMin: 20,
      bucketMin: 10,
      mode: "interval",
    });
    assert.equal(missingId.kpis.totalSubs, 0);
  });

  it("clamps invalid startMin/endMin and caps buckets to at most 120", () => {
    const reversed = buildSubmissionTimeline([makeEvent({ minuteOffset: 50 })], {
      scope: "total",
      startMin: 50,
      endMin: 20,
      bucketMin: 15,
      mode: "interval",
    });
    assert.equal(reversed.buckets.length, 1);
    assert.equal(reversed.buckets[0].startMin, 50);
    assert.equal(reversed.buckets[0].endMin, 65);
    assert.equal(reversed.buckets[0].total, 1);

    const huge = buildSubmissionTimeline([makeEvent({ minuteOffset: 1995 })], {
      scope: "total",
      startMin: -10,
      endMin: 2000,
      bucketMin: 5,
      mode: "interval",
    });
    assert.ok(huge.buckets.length <= 120);
    assert.equal(huge.buckets[0].startMin, 0);
    assert.equal(huge.buckets[huge.buckets.length - 1].endMin, 2000);
    assert.equal(huge.kpis.totalSubs, 1);
  });
});

describe("buildContestAnalyticsSummary", () => {
  const problems: AnalyticsProblemInfo[] = [
    { id: "pB", letter: "B", title: "Binary Search" },
    { id: "pA", letter: "A", title: "A+B" },
    { id: "pC", letter: "C", title: "Compile Trap" },
    { id: "pD", letter: "D", title: "Slow DP" },
  ];

  const teams: AnalyticsTeamInfo[] = [
    { id: "t1", name: "Alpha", lab: "Lab 1", seat: "A1", lastSeenAtMs: 1_000_000 },
    { id: "t2", name: "Beta", lab: "Lab 1", seat: "A2", lastSeenAtMs: 1_000_000 - 20 * 60_000 },
    { id: "t3", name: "Gamma", lab: "Lab 2", seat: "B1", lastSeenAtMs: 1_000_000 - 15 * 60_000 }, // exact 15m -> not offline
  ];

  it("computes latency percentiles, sorted problem stats, first blood, avgAttemptsToAc, languages, and totals", () => {
    const events: AnalyticsSubmissionEvent[] = [
      // Problem A: t1 gets WA then AC (2 attempts) + extra post-AC WA (ignored in avgAttemptsToAc)
      // t2 gets AC on first try (1 attempt, earlier -> first blood)
      makeEvent({ id: "1", minuteOffset: 10, problemId: "pA", problemLetter: "A", teamId: "t1", teamName: "Alpha", verdict: "WA", language: "cpp", waitMs: 100, judgeMs: 200 }),
      makeEvent({ id: "2", minuteOffset: 5, problemId: "pA", problemLetter: "A", teamId: "t2", teamName: "Beta", verdict: "AC", language: "python", waitMs: 200, judgeMs: 400 }),
      makeEvent({ id: "3", minuteOffset: 15, problemId: "pA", problemLetter: "A", teamId: "t1", teamName: "Alpha", verdict: "AC", language: "cpp", waitMs: 300, judgeMs: 600 }),
      makeEvent({ id: "4", minuteOffset: 20, problemId: "pA", problemLetter: "A", teamId: "t1", teamName: "Alpha", verdict: "WA", language: "cpp", waitMs: 400, judgeMs: 800 }),
      // Unmeasured / partial event
      makeEvent({ id: "5", minuteOffset: 25, problemId: "pB", problemLetter: "B", teamId: "t1", teamName: "Alpha", verdict: "PENDING", language: "java", waitMs: 500, judgeMs: null }),
    ];

    const summary = buildContestAnalyticsSummary({
      events,
      problems,
      teams,
      contestStatus: "running",
      elapsedMin: 30,
      nowMs: 1_000_000,
    });

    // Sorted by letter: A, B, C, D
    assert.deepEqual(
      summary.problems.map((p) => p.letter),
      ["A", "B", "C", "D"],
    );

    const probA = summary.problems[0];
    assert.equal(probA.totalSubs, 4);
    assert.equal(probA.attemptedTeams, 2);
    assert.equal(probA.solvedTeams, 2);
    assert.equal(probA.acRatePct, 50);
    assert.equal(probA.firstBloodTeam, "Beta");
    assert.equal(probA.firstBloodMin, 5);
    assert.equal(probA.avgAttemptsToAc, 1.5); // (1 + 2) / 2
    assert.equal(probA.topFailureVerdict, "WA");
    assert.equal(probA.anomaly, null);

    const probB = summary.problems[1];
    assert.equal(probB.topFailureVerdict, null); // PENDING is in-flight, not a failure verdict

    // Latency stats: waits = [100,200,300,400,500], judges = [200,400,600,800]
    assert.equal(summary.latency.measuredCount, 5);
    assert.equal(summary.latency.avgWaitMs, 300);
    assert.equal(summary.latency.p50WaitMs, 300);
    assert.equal(summary.latency.p95WaitMs, 480);
    assert.equal(summary.latency.avgJudgeMs, 500);
    assert.equal(summary.latency.p50JudgeMs, 500);
    assert.equal(summary.latency.p95JudgeMs, 770);

    // Languages sorted desc by count
    assert.deepEqual(summary.languages, [
      { language: "cpp", count: 3, pct: 60 },
      { language: "java", count: 1, pct: 20 },
      { language: "python", count: 1, pct: 20 },
    ]);

    assert.deepEqual(summary.totals, {
      totalSubs: 5,
      totalAc: 2,
      uniqueActiveTeams: 2,
      totalTeams: 3,
    });
  });

  it("flags ce_spike, tle_spike, and zero_ac_high_attempts anomalies", () => {
    const events: AnalyticsSubmissionEvent[] = [];
    // pC: 8 subs, 4 CE (50% >= 40%) -> ce_spike
    for (let i = 0; i < 8; i++) {
      events.push(makeEvent({ id: `c-${i}`, problemId: "pC", problemLetter: "C", verdict: i < 4 ? "CE" : "AC" }));
    }
    // pD: 8 subs, 5 TLE (62.5% >= 50%) -> tle_spike
    for (let i = 0; i < 8; i++) {
      events.push(makeEvent({ id: `d-${i}`, problemId: "pD", problemLetter: "D", verdict: i < 5 ? "TLE" : "WA" }));
    }
    // pB: 10 subs, 0 AC, all WA -> zero_ac_high_attempts
    for (let i = 0; i < 10; i++) {
      events.push(makeEvent({ id: `b-${i}`, problemId: "pB", problemLetter: "B", verdict: "WA" }));
    }

    const summary = buildContestAnalyticsSummary({
      events,
      problems,
      teams,
      contestStatus: "running",
      elapsedMin: 60,
      nowMs: 1_000_000,
    });

    const byLetter = new Map(summary.problems.map((p) => [p.letter, p.anomaly]));
    assert.equal(byLetter.get("A"), null);
    assert.equal(byLetter.get("B"), "zero_ac_high_attempts");
    assert.equal(byLetter.get("C"), "ce_spike");
    assert.equal(byLetter.get("D"), "tle_spike");
  });

  it("detects offline (>15m running), zero_subs (45m+), and stuck_loop (5+ non-AC / 3+ CE), resets on AC, and caps at 30 sorted by severity", () => {
    const nowMs = 10_000_000;
    const manyTeams: AnalyticsTeamInfo[] = [
      { id: "t-offline", name: "Offline Team", lab: "L1", seat: "1", lastSeenAtMs: nowMs - 16 * 60_000 },
      { id: "t-stuck-wa", name: "Stuck WA", lab: "L1", seat: "2", lastSeenAtMs: nowMs - 1 * 60_000 },
      { id: "t-stuck-ce", name: "Stuck CE", lab: "L1", seat: "3", lastSeenAtMs: nowMs - 1 * 60_000 },
      { id: "t-recovered", name: "Recovered", lab: "L1", seat: "4", lastSeenAtMs: nowMs - 1 * 60_000 },
      { id: "t-dq", name: "Disqualified", lab: "L1", seat: "5", lastSeenAtMs: nowMs - 30 * 60_000, isDisqualified: true },
    ];
    // Add 35 silent teams to verify top-30 cap and warn-before-info ordering
    for (let i = 0; i < 35; i++) {
      manyTeams.push({
        id: `t-idle-${i}`,
        name: `Idle ${String(i).padStart(2, "0")}`,
        lab: "L2",
        seat: String(i + 1),
        lastSeenAtMs: nowMs - 2 * 60_000,
      });
    }

    const events: AnalyticsSubmissionEvent[] = [
      // t-stuck-wa: 5 consecutive non-AC on pA
      ...Array.from({ length: 5 }, (_, i) =>
        makeEvent({ id: `wa-${i}`, minuteOffset: 10 + i, problemId: "pA", problemLetter: "A", teamId: "t-stuck-wa", teamName: "Stuck WA", verdict: i % 2 === 0 ? "WA" : "TLE" }),
      ),
      // t-stuck-ce: 3 consecutive CE on pB
      ...Array.from({ length: 3 }, (_, i) =>
        makeEvent({ id: `ce-${i}`, minuteOffset: 20 + i, problemId: "pB", problemLetter: "B", teamId: "t-stuck-ce", teamName: "Stuck CE", verdict: "CE" }),
      ),
      // t-recovered: 5 WAs followed by AC -> should NOT appear as stuck_loop
      ...Array.from({ length: 5 }, (_, i) =>
        makeEvent({ id: `rec-${i}`, minuteOffset: 5 + i, problemId: "pA", problemLetter: "A", teamId: "t-recovered", teamName: "Recovered", verdict: "WA" }),
      ),
      makeEvent({ id: "rec-ac", minuteOffset: 12, problemId: "pA", problemLetter: "A", teamId: "t-recovered", teamName: "Recovered", verdict: "AC" }),
    ];

    const runningSummary = buildContestAnalyticsSummary({
      events,
      problems,
      teams: manyTeams,
      contestStatus: "running",
      elapsedMin: 50,
      nowMs,
    });

    assert.equal(runningSummary.radar.length, 30);
    // All "warn" items come before "info" items
    const firstInfoIdx = runningSummary.radar.findIndex((r) => r.severity === "info");
    assert.ok(firstInfoIdx >= 3);
    assert.ok(runningSummary.radar.slice(0, firstInfoIdx).every((r) => r.severity === "warn"));
    assert.ok(runningSummary.radar.slice(firstInfoIdx).every((r) => r.severity === "info"));

    assert.ok(runningSummary.radar.some((r) => r.teamId === "t-offline" && r.kind === "offline"));
    assert.ok(runningSummary.radar.some((r) => r.teamId === "t-stuck-wa" && r.kind === "stuck_loop"));
    assert.ok(runningSummary.radar.some((r) => r.teamId === "t-stuck-ce" && r.kind === "stuck_loop"));
    assert.ok(!runningSummary.radar.some((r) => r.teamId === "t-recovered" && r.kind === "stuck_loop"));
    assert.ok(!runningSummary.radar.some((r) => r.teamId === "t-dq"));

    // When contest is ended (even with elapsedMin >= 45), neither "offline" nor "zero_subs" radar items fire
    const endedSummary = buildContestAnalyticsSummary({
      events,
      problems,
      teams: manyTeams.slice(0, 4),
      contestStatus: "ended",
      elapsedMin: 180,
      nowMs,
    });
    assert.ok(!endedSummary.radar.some((r) => r.kind === "offline"));
    assert.ok(!endedSummary.radar.some((r) => r.kind === "zero_subs"));
  });

  it("excludes disqualified teams from First Blood, solve counts, and eligible team totals", () => {
    const summary = buildContestAnalyticsSummary({
      events: [
        makeEvent({ id: "1", minuteOffset: 1, problemId: "p1", problemLetter: "A", teamId: "t-dq", teamName: "DQ Team", verdict: "AC" }),
        makeEvent({ id: "2", minuteOffset: 8, problemId: "p1", problemLetter: "A", teamId: "t-ok", teamName: "Valid Team", verdict: "AC" }),
      ],
      problems: [{ id: "p1", letter: "A", title: "Alpha", balloonColor: "#f00" }],
      teams: [
        { id: "t-dq", name: "DQ Team", lab: null, seat: null, lastSeenAtMs: null, isDisqualified: true },
        { id: "t-ok", name: "Valid Team", lab: null, seat: null, lastSeenAtMs: null, isDisqualified: false },
      ],
      contestStatus: "running",
      elapsedMin: 30,
      nowMs: 1_000_000,
    });
    assert.equal(summary.totals.totalTeams, 1);
    assert.equal(summary.totals.totalSubs, 1);
    assert.equal(summary.totals.totalAc, 1);
    assert.equal(summary.verdicts.AC, 1);
    assert.equal(summary.languages[0]?.count, 1);
    assert.equal(summary.problems[0].solvedTeams, 1);
    assert.equal(summary.problems[0].firstBloodTeam, "Valid Team");
    assert.equal(summary.problems[0].firstBloodMin, 8);
  });
});

describe("formatAnalyticsCsv", () => {
  it("neutralizes spreadsheet formula prefixes including leading whitespace, newlines, and pipes", () => {
    assert.equal(escapeCsvCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell("+1+2"), "'+1+2");
    assert.equal(escapeCsvCell("-cmd"), "'-cmd");
    assert.equal(escapeCsvCell("@HYPERLINK"), "'@HYPERLINK");
    assert.equal(escapeCsvCell("|calc"), "'|calc");
    assert.equal(escapeCsvCell(" =HYPERLINK(\"x\")"), "\"' =HYPERLINK(\"\"x\"\")\"");
    assert.equal(escapeCsvCell("\n=1+1"), "\"'\n=1+1\"");
    assert.equal(escapeCsvCell("\t=1+1"), "'\t=1+1");
    assert.equal(escapeCsvCell("\r=1+1"), "\"'\r=1+1\"");
    assert.equal(escapeCsvCell('Team "Alpha", Inc.'), '"Team ""Alpha"", Inc."');
    assert.equal(escapeCsvCell("=cmd,\"bad\""), "\"'=cmd,\"\"bad\"\"\"");
    assert.equal(escapeCsvCell(null), "");
  });

  it("formats timeline and problem summaries cleanly for both TimelineResult and TimelineBucket[]", () => {
    const timeline = buildSubmissionTimeline(
      [makeEvent({ id: "1", minuteOffset: 4, verdict: "AC" })],
      { scope: "total", startMin: 0, endMin: 10, bucketMin: 10, mode: "interval" },
    );
    const problems = [
      {
        problemId: "p1",
        letter: "A",
        title: '=Evil "Title", v2',
        totalSubs: 1,
        attemptedTeams: 1,
        solvedTeams: 1,
        acRatePct: 100,
        firstBloodTeam: "@InjectedTeam",
        firstBloodMin: 4,
        avgAttemptsToAc: 1,
        topFailureVerdict: null,
        verdictCounts: { AC: 1 },
        anomaly: null,
      },
    ];

    const csvFromResult = formatAnalyticsCsv(timeline, problems);
    const csvFromArray = formatAnalyticsCsv(timeline.buckets, problems);
    assert.equal(csvFromResult, csvFromArray);
    assert.ok(csvFromResult.includes("0-10m,0,10,1,1,0,0,0,0,0,1"));
    assert.ok(csvFromResult.includes("\"'=Evil \"\"Title\"\", v2\""));
    assert.ok(csvFromResult.includes("'@InjectedTeam"));
  });
});

describe("buildNativeAnalyticsEvents & 12k-submission scaling", () => {
  it("converts Native submission + judgement rows, filters pre-contest/jury rows, and computes wait/judge latencies", () => {
    const startsAtMs = Date.parse("2026-12-29T08:00:00.000Z");
    const teams: AnalyticsTeamInfo[] = [
      { id: "t1", name: "PSUT Alpha", lab: "Lab 1", seat: "A1", lastSeenAtMs: startsAtMs + 60_000 },
      { id: "t2", name: "PSUT Beta", lab: "Lab 2", seat: "B2", lastSeenAtMs: startsAtMs + 60_000 },
    ];
    const problems: AnalyticsProblemInfo[] = [
      { id: "pA", letter: "A", title: "Alpha" },
      { id: "pB", letter: "B", title: "Beta" },
    ];
    const rows: NativeAnalyticsSubmissionRow[] = [
      // Pre-contest test run -> excluded
      {
        id: "sub-0",
        problemId: "pA",
        teamId: "t1",
        language: "cpp",
        submittedAtMs: startsAtMs - 5_000,
        effectiveVerdict: "AC",
        maxRunTimeMs: 100,
        judgedAtMs: startsAtMs - 4_000,
        judgementCpuMs: 100,
      },
      // Jury / non-team run -> excluded
      {
        id: "sub-jury",
        problemId: "pA",
        teamId: null,
        language: "cpp",
        submittedAtMs: startsAtMs + 10_000,
        effectiveVerdict: "AC",
        maxRunTimeMs: 50,
        judgedAtMs: startsAtMs + 10_500,
        judgementCpuMs: 50,
      },
      // Normal judged submission: turnaround 1200ms, cpu 300ms -> waitMs 900, judgeMs 300
      {
        id: "sub-2",
        problemId: "pB",
        teamId: "t2",
        language: "python",
        submittedAtMs: startsAtMs + 125_000,
        effectiveVerdict: "WA",
        maxRunTimeMs: 300,
        judgedAtMs: startsAtMs + 126_200,
        judgementCpuMs: 300,
      },
      // Earlier minute-0 AC with memoized fast turnaround (10ms turnaround, 150ms cpu -> judgeMs 150, waitMs 0)
      {
        id: "sub-1",
        problemId: "pA",
        teamId: "t1",
        language: "cpp",
        submittedAtMs: startsAtMs + 20_000,
        effectiveVerdict: "AC",
        maxRunTimeMs: 150,
        judgedAtMs: startsAtMs + 20_010,
        judgementCpuMs: 150,
      },
      // Still pending submission -> waitMs null, judgeMs null
      {
        id: "sub-3",
        problemId: "pB",
        teamId: "t1",
        language: "java",
        submittedAtMs: startsAtMs + 240_000,
        effectiveVerdict: "PENDING",
        maxRunTimeMs: null,
        judgedAtMs: null,
        judgementCpuMs: null,
      },
      // Late rejudge (attemptEpoch = 2, judged 2 hours later) -> waitMs MUST be null so percentiles aren't poisoned
      {
        id: "sub-4",
        problemId: "pB",
        teamId: "t2",
        language: "cpp",
        submittedAtMs: startsAtMs + 300_000,
        effectiveVerdict: "AC",
        maxRunTimeMs: 220,
        judgedAtMs: startsAtMs + 7_500_000,
        judgementCpuMs: 220,
        attemptEpoch: 2,
      },
      // Post-contest upsolving submission (> endsAtMs) -> excluded
      {
        id: "sub-upsolve",
        problemId: "pA",
        teamId: "t2",
        language: "cpp",
        submittedAtMs: startsAtMs + 301 * 60_000,
        effectiveVerdict: "AC",
        maxRunTimeMs: 50,
        judgedAtMs: startsAtMs + 301 * 60_000 + 200,
        judgementCpuMs: 50,
        attemptEpoch: 1,
      },
    ];

    const endsAtMs = startsAtMs + 300 * 60_000;
    const events = buildNativeAnalyticsEvents({ rows, teams, problems, startsAtMs, endsAtMs });
    assert.deepEqual(
      events.map((e) => e.id),
      ["sub-1", "sub-2", "sub-3", "sub-4"],
    );
    assert.deepEqual(events[0], {
      id: "sub-1",
      minuteOffset: 0,
      problemId: "pA",
      problemLetter: "A",
      teamId: "t1",
      teamName: "PSUT Alpha",
      verdict: "AC",
      language: "cpp",
      waitMs: 0,
      judgeMs: 150,
    });
    assert.equal(events[1]?.waitMs, 900);
    assert.equal(events[1]?.judgeMs, 300);
    assert.equal(events[1]?.minuteOffset, 2);
    assert.equal(events[2]?.waitMs, null);
    assert.equal(events[2]?.judgeMs, null);
    assert.equal(events[3]?.waitMs, null);
    assert.equal(events[3]?.judgeMs, 220);
  });

  it("summarizes a 12,000-submission (300 teams x 13 problems x 5h) native dataset accurately without truncation", () => {
    assert.ok(MAX_ANALYTICS_EVENTS >= 12_000);
    const startsAtMs = Date.parse("2026-12-29T08:00:00.000Z");
    const nowMs = startsAtMs + 300 * 60_000;

    const teams: AnalyticsTeamInfo[] = Array.from({ length: 300 }, (_, i) => ({
      id: `t-${i}`,
      name: `Team ${i + 1}`,
      lab: `Lab ${(i % 6) + 1}`,
      seat: `S${i + 1}`,
      lastSeenAtMs: nowMs - 60_000,
    }));
    const letters = "ABCDEFGHIJKLM";
    const problems: AnalyticsProblemInfo[] = Array.from(letters, (letter, i) => ({
      id: `p-${i}`,
      letter,
      title: `Problem ${letter}`,
    }));

    const verdicts = ["WA", "TLE", "AC", "WA", "RTE", "CE"] as const;
    const langs = ["cpp", "cpp", "cpp", "python", "java"] as const;
    const rows: NativeAnalyticsSubmissionRow[] = [];
    let expectedAc = 0;
    for (let i = 0; i < 12_000; i++) {
      const verdict = verdicts[i % verdicts.length];
      if (verdict === "AC") expectedAc += 1;
      const subMs = startsAtMs + Math.floor((i / 12_000) * 300 * 60_000);
      rows.push({
        id: `sub-${String(i).padStart(5, "0")}`,
        problemId: problems[i % problems.length].id,
        teamId: teams[i % teams.length].id,
        language: langs[i % langs.length],
        submittedAtMs: subMs,
        effectiveVerdict: verdict,
        maxRunTimeMs: 120 + (i % 500),
        judgedAtMs: subMs + 800 + (i % 1_500),
        judgementCpuMs: 120 + (i % 500),
      });
    }

    const t0 = performance.now();
    const events = buildNativeAnalyticsEvents({ rows, teams, problems, startsAtMs });
    const summary = buildContestAnalyticsSummary({
      events,
      problems,
      teams,
      contestStatus: "running",
      elapsedMin: 300,
      nowMs,
    });
    const elapsedMs = performance.now() - t0;

    assert.equal(events.length, 12_000);
    assert.equal(summary.totals.totalSubs, 12_000);
    assert.equal(summary.totals.totalAc, expectedAc);
    assert.equal(summary.totals.uniqueActiveTeams, 300);
    assert.equal(summary.problems.length, 13);
    assert.equal(summary.latency.measuredCount, 12_000);
    assert.ok(summary.latency.p95WaitMs !== null && summary.latency.p95WaitMs >= 0);
    assert.ok(elapsedMs < 500, `12k native analytics took too long: ${elapsedMs.toFixed(1)}ms`);
  });
});
