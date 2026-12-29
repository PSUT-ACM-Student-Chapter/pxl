// Pure, client-and-server-safe ICPC live analytics engine:
// submission timeline bucketing, problem difficulty/anomaly stats,
// judging latency percentiles, team operations radar, and CSV export.

export type AnalyticsSubmissionEvent = {
  id: string;
  minuteOffset: number;
  problemId: string;
  problemLetter: string;
  teamId: string;
  teamName: string;
  verdict: string;
  language: string;
  waitMs: number | null;
  judgeMs: number | null;
};

export type AnalyticsProblemAnomaly = "zero_ac_high_attempts" | "ce_spike" | "tle_spike";

export type AnalyticsProblemSummary = {
  problemId: string;
  letter: string;
  title: string;
  totalSubs: number;
  attemptedTeams: number;
  solvedTeams: number;
  acRatePct: number;
  firstBloodTeam: string | null;
  firstBloodMin: number | null;
  avgAttemptsToAc: number | null;
  topFailureVerdict: string | null;
  verdictCounts: Record<string, number>;
  anomaly: AnalyticsProblemAnomaly | null;
};

export type AnalyticsLatencySummary = {
  measuredCount: number;
  avgWaitMs: number | null;
  p50WaitMs: number | null;
  p95WaitMs: number | null;
  avgJudgeMs: number | null;
  p50JudgeMs: number | null;
  p95JudgeMs: number | null;
};

export type AnalyticsTeamRadarItem = {
  teamId: string;
  teamName: string;
  lab: string | null;
  seat: string | null;
  kind: "offline" | "zero_subs" | "stuck_loop";
  detail: string;
  severity: "warn" | "info";
};

export type TimelineBucket = {
  startMin: number;
  endMin: number;
  label: string;
  total: number;
  ac: number;
  wa: number;
  tle: number;
  ce: number;
  rte: number;
  other: number;
  activeTeams: number;
};

export type TimelineOptions = {
  scope: "total" | "problem" | "team";
  problemId?: string;
  teamId?: string;
  startMin: number;
  endMin: number;
  bucketMin: 5 | 10 | 15 | 30;
  mode: "interval" | "cumulative";
};

export type TimelineKpis = {
  totalSubs: number;
  acSubs: number;
  acRatePct: number;
  peakPerMin: number;
  uniqueTeams: number;
  verdictBreakdown: Record<string, number>;
};

export type TimelineResult = {
  buckets: TimelineBucket[];
  kpis: TimelineKpis;
};

export type AnalyticsLanguageStat = {
  language: string;
  count: number;
  pct: number;
};

export type AnalyticsTotals = {
  totalSubs: number;
  totalAc: number;
  uniqueActiveTeams: number;
  totalTeams: number;
};

export type ContestAnalyticsSummary = {
  latency: AnalyticsLatencySummary;
  problems: AnalyticsProblemSummary[];
  languages: AnalyticsLanguageStat[];
  verdicts: Record<string, number>;
  radar: AnalyticsTeamRadarItem[];
  totals: AnalyticsTotals;
};

export type AnalyticsTeamInfo = {
  id: string;
  name: string;
  lab: string | null;
  seat: string | null;
  lastSeenAtMs: number | null;
  isDisqualified?: boolean;
};

export type AnalyticsProblemInfo = {
  id: string;
  letter: string;
  title: string;
  balloonColor?: string | null;
};

export type ContestAnalyticsSummaryInput = {
  events: readonly AnalyticsSubmissionEvent[];
  problems: readonly AnalyticsProblemInfo[];
  teams: readonly AnalyticsTeamInfo[];
  contestStatus: string;
  elapsedMin: number;
  nowMs: number;
};

export type AnalyticsContestMeta = {
  id: string;
  slug: string;
  title: string;
  status: string;
  startsAt: string;
  endsAt: string;
  durationMin: number;
  elapsedMin: number;
  freezeMinutesBeforeEnd: number;
};

export type AnalyticsApiPayload = {
  ok: true;
  generatedAtMs: number;
  contest: AnalyticsContestMeta;
  teams: AnalyticsTeamInfo[];
  problems: AnalyticsProblemInfo[];
  events: AnalyticsSubmissionEvent[];
  totalEventsCount?: number;
  eventsTruncated?: boolean;
  summary: ContestAnalyticsSummary;
  domjudgeError?: string | null;
};

export const MAX_ANALYTICS_EVENTS = 25_000;
export const MAX_ANALYTICS_WAIT_MS = 3_600_000;
export const MAX_ANALYTICS_JUDGE_MS = 600_000;

const VALID_BUCKET_MINS = new Set<number>([5, 10, 15, 30]);
const MAX_TIMELINE_BUCKETS = 120;
const OFFLINE_THRESHOLD_MS = 15 * 60_000;
const ZERO_SUBS_ELAPSED_MIN = 45;
const STUCK_NON_AC_THRESHOLD = 5;
const STUCK_CE_THRESHOLD = 3;
const MAX_RADAR_ITEMS = 30;
const IN_FLIGHT_VERDICTS = new Set(["PENDING", "QUEUED", "RUNNING", "AWAITING_REVIEW"]);
const CSV_FORMULA_PREFIX_RE = /^(?:[=+\-@|\t\r\n]|[\t\r\n ]+[=+\-@|])/;

function normalizeVerdict(verdict: string | null | undefined): string {
  const clean = verdict?.trim().toUpperCase();
  return clean || "UNKNOWN";
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return Math.round(sorted[0]);
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return Math.round(sorted[lo]);
  const frac = idx - lo;
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * frac);
}

function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return Math.round(sum / values.length);
}

/**
 * Bucket submission events into a timeline with KPIs.
 * Supports total / per-problem / per-team scoping and interval or cumulative aggregation.
 */
export function buildSubmissionTimeline(
  events: readonly AnalyticsSubmissionEvent[],
  opts: TimelineOptions,
): TimelineResult {
  const baseBucketMin = VALID_BUCKET_MINS.has(opts.bucketMin) ? opts.bucketMin : 10;
  const startMin = Number.isFinite(opts.startMin) ? Math.max(0, Math.floor(opts.startMin)) : 0;
  const rawEndMin = Number.isFinite(opts.endMin) ? Math.floor(opts.endMin) : startMin + baseBucketMin;
  const endMin = rawEndMin > startMin ? rawEndMin : startMin + baseBucketMin;

  const span = endMin - startMin;
  const step = Math.ceil(span / baseBucketMin) > MAX_TIMELINE_BUCKETS
    ? Math.ceil(span / MAX_TIMELINE_BUCKETS)
    : baseBucketMin;
  const bucketCount = Math.min(MAX_TIMELINE_BUCKETS, Math.max(1, Math.ceil(span / step)));

  const rawBuckets: Array<TimelineBucket & { teamIds: Set<string> }> = [];
  for (let i = 0; i < bucketCount; i++) {
    const bStart = startMin + i * step;
    const bEnd = i === bucketCount - 1 ? endMin : Math.min(endMin, bStart + step);
    rawBuckets.push({
      startMin: bStart,
      endMin: bEnd,
      label: `${bStart}-${bEnd}m`,
      total: 0,
      ac: 0,
      wa: 0,
      tle: 0,
      ce: 0,
      rte: 0,
      other: 0,
      activeTeams: 0,
      teamIds: new Set<string>(),
    });
  }

  const verdictBreakdown: Record<string, number> = {};
  const allTeams = new Set<string>();
  let totalSubs = 0;
  let acSubs = 0;

  const scopeMatches = (ev: AnalyticsSubmissionEvent): boolean => {
    if (opts.scope === "problem") {
      return Boolean(opts.problemId) && ev.problemId === opts.problemId;
    }
    if (opts.scope === "team") {
      return Boolean(opts.teamId) && ev.teamId === opts.teamId;
    }
    return true;
  };

  for (const ev of events) {
    if (!scopeMatches(ev)) continue;
    if (!Number.isFinite(ev.minuteOffset)) continue;
    if (ev.minuteOffset < startMin || ev.minuteOffset > endMin) continue;

    const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ev.minuteOffset - startMin) / step)));
    const bucket = rawBuckets[idx];
    const v = normalizeVerdict(ev.verdict);

    bucket.total++;
    if (v === "AC") {
      bucket.ac++;
      acSubs++;
    } else if (v === "WA") {
      bucket.wa++;
    } else if (v === "TLE") {
      bucket.tle++;
    } else if (v === "CE") {
      bucket.ce++;
    } else if (v === "RTE") {
      bucket.rte++;
    } else {
      bucket.other++;
    }

    if (ev.teamId) {
      bucket.teamIds.add(ev.teamId);
      allTeams.add(ev.teamId);
    }

    totalSubs++;
    verdictBreakdown[v] = (verdictBreakdown[v] ?? 0) + 1;
  }

  let peakPerMin = 0;
  for (const b of rawBuckets) {
    const width = Math.max(1, b.endMin - b.startMin);
    const rate = b.total / width;
    if (rate > peakPerMin) peakPerMin = rate;
  }

  let buckets: TimelineBucket[];
  if (opts.mode === "cumulative") {
    let runTotal = 0;
    let runAc = 0;
    let runWa = 0;
    let runTle = 0;
    let runCe = 0;
    let runRte = 0;
    let runOther = 0;
    const runningTeams = new Set<string>();

    buckets = rawBuckets.map((b) => {
      runTotal += b.total;
      runAc += b.ac;
      runWa += b.wa;
      runTle += b.tle;
      runCe += b.ce;
      runRte += b.rte;
      runOther += b.other;
      for (const tid of b.teamIds) runningTeams.add(tid);

      return {
        startMin: b.startMin,
        endMin: b.endMin,
        label: b.label,
        total: runTotal,
        ac: runAc,
        wa: runWa,
        tle: runTle,
        ce: runCe,
        rte: runRte,
        other: runOther,
        activeTeams: runningTeams.size,
      };
    });
  } else {
    buckets = rawBuckets.map((b) => ({
      startMin: b.startMin,
      endMin: b.endMin,
      label: b.label,
      total: b.total,
      ac: b.ac,
      wa: b.wa,
      tle: b.tle,
      ce: b.ce,
      rte: b.rte,
      other: b.other,
      activeTeams: b.teamIds.size,
    }));
  }

  return {
    buckets,
    kpis: {
      totalSubs,
      acSubs,
      acRatePct: totalSubs > 0 ? round1((acSubs / totalSubs) * 100) : 0,
      peakPerMin: round2(peakPerMin),
      uniqueTeams: allTeams.size,
      verdictBreakdown,
    },
  };
}

/**
 * Compute full contest analytics summary: judging latency percentiles, per-problem difficulty & anomalies,
 * language and verdict breakdowns, live team operations radar, and headline totals.
 */
export function buildContestAnalyticsSummary(input: ContestAnalyticsSummaryInput): ContestAnalyticsSummary {
  const { problems, teams, contestStatus, elapsedMin, nowMs } = input;

  // Preserve chronological order by minuteOffset while keeping input order on ties.
  const orderedEvents = input.events
    .map((ev, index) => ({ ev, index }))
    .sort((a, b) => a.ev.minuteOffset - b.ev.minuteOffset || a.index - b.index)
    .map((entry) => entry.ev);

  // 1. Latency, language, verdict, and global totals
  const waitSamples: number[] = [];
  const judgeSamples: number[] = [];
  let measuredCount = 0;

  const languageCounts = new Map<string, number>();
  const verdicts: Record<string, number> = {};
  const activeTeamIds = new Set<string>();
  const teamEventCount = new Map<string, number>();
  let totalAc = 0;

  // Per-problem state
  const sortedProblems = [...problems].sort((a, b) =>
    a.letter.localeCompare(b.letter, undefined, { numeric: true }),
  );
  type ProblemAcc = {
    info: AnalyticsProblemInfo;
    totalSubs: number;
    acCount: number;
    ceCount: number;
    tleCount: number;
    attemptedTeams: Set<string>;
    solvedTeams: Set<string>;
    firstBloodTeam: string | null;
    firstBloodMin: number | null;
    attemptsBeforeAc: Map<string, number>;
    verdictCounts: Record<string, number>;
  };
  const problemMap = new Map<string, ProblemAcc>();
  for (const p of sortedProblems) {
    problemMap.set(p.id, {
      info: p,
      totalSubs: 0,
      acCount: 0,
      ceCount: 0,
      tleCount: 0,
      attemptedTeams: new Set<string>(),
      solvedTeams: new Set<string>(),
      firstBloodTeam: null,
      firstBloodMin: null,
      attemptsBeforeAc: new Map<string, number>(),
      verdictCounts: {},
    });
  }

  // Per-(team, problem) trailing failure streaks for stuck-loop radar
  type StreakState = {
    teamId: string;
    problemLetter: string;
    nonAcStreak: number;
    ceStreak: number;
  };
  const streaks = new Map<string, StreakState>();

  const teamById = new Map(teams.map((t) => [t.id, t]));
  const disqualifiedTeamIds = new Set(teams.filter((t) => t.isDisqualified).map((t) => t.id));
  const eligibleTotalTeams = teams.length - disqualifiedTeamIds.size;
  let eligibleSubs = 0;

  for (const ev of orderedEvents) {
    const hasWait = ev.waitMs !== null && Number.isFinite(ev.waitMs) && ev.waitMs >= 0;
    const hasJudge = ev.judgeMs !== null && Number.isFinite(ev.judgeMs) && ev.judgeMs >= 0;
    if (hasWait) waitSamples.push(ev.waitMs!);
    if (hasJudge) judgeSamples.push(ev.judgeMs!);
    if (hasWait || hasJudge) measuredCount++;

    const isDq = Boolean(ev.teamId && disqualifiedTeamIds.has(ev.teamId));
    if (isDq) continue;

    eligibleSubs++;
    const v = normalizeVerdict(ev.verdict);
    verdicts[v] = (verdicts[v] ?? 0) + 1;

    const lang = ev.language.trim() || "unknown";
    languageCounts.set(lang, (languageCounts.get(lang) ?? 0) + 1);

    if (v === "AC") totalAc++;

    if (ev.teamId) {
      activeTeamIds.add(ev.teamId);
      teamEventCount.set(ev.teamId, (teamEventCount.get(ev.teamId) ?? 0) + 1);
    }

    const pAcc = problemMap.get(ev.problemId);
    if (pAcc) {
      pAcc.totalSubs++;
      pAcc.verdictCounts[v] = (pAcc.verdictCounts[v] ?? 0) + 1;
      if (ev.teamId) pAcc.attemptedTeams.add(ev.teamId);

      if (v === "CE") pAcc.ceCount++;
      else if (v === "TLE") pAcc.tleCount++;

      if (v === "AC") {
        pAcc.acCount++;
        if (ev.teamId && !pAcc.solvedTeams.has(ev.teamId)) {
          pAcc.solvedTeams.add(ev.teamId);
          pAcc.attemptsBeforeAc.set(ev.teamId, (pAcc.attemptsBeforeAc.get(ev.teamId) ?? 0) + 1);
        }
        if (pAcc.firstBloodMin === null || ev.minuteOffset < pAcc.firstBloodMin) {
          pAcc.firstBloodMin = ev.minuteOffset;
          pAcc.firstBloodTeam = ev.teamName;
        }
      } else if (ev.teamId && !pAcc.solvedTeams.has(ev.teamId)) {
        pAcc.attemptsBeforeAc.set(ev.teamId, (pAcc.attemptsBeforeAc.get(ev.teamId) ?? 0) + 1);
      }
    }

    if (ev.teamId && ev.problemId && !IN_FLIGHT_VERDICTS.has(v)) {
      const key = `${ev.teamId}:${ev.problemId}`;
      let st = streaks.get(key);
      if (!st) {
        st = {
          teamId: ev.teamId,
          problemLetter: pAcc?.info.letter ?? ev.problemLetter,
          nonAcStreak: 0,
          ceStreak: 0,
        };
        streaks.set(key, st);
      }
      if (v === "AC") {
        st.nonAcStreak = 0;
        st.ceStreak = 0;
      } else {
        st.nonAcStreak++;
        st.ceStreak = v === "CE" ? st.ceStreak + 1 : 0;
      }
    }
  }

  waitSamples.sort((a, b) => a - b);
  judgeSamples.sort((a, b) => a - b);

  const latency: AnalyticsLatencySummary = {
    measuredCount,
    avgWaitMs: average(waitSamples),
    p50WaitMs: percentile(waitSamples, 50),
    p95WaitMs: percentile(waitSamples, 95),
    avgJudgeMs: average(judgeSamples),
    p50JudgeMs: percentile(judgeSamples, 50),
    p95JudgeMs: percentile(judgeSamples, 95),
  };

  // 2. Per-problem summaries
  const problemSummaries: AnalyticsProblemSummary[] = sortedProblems.map((p) => {
    const acc = problemMap.get(p.id)!;
    const acRatePct = acc.totalSubs > 0 ? round1((acc.acCount / acc.totalSubs) * 100) : 0;

    let avgAttemptsToAc: number | null = null;
    if (acc.solvedTeams.size > 0) {
      let attemptSum = 0;
      for (const tid of acc.solvedTeams) {
        attemptSum += acc.attemptsBeforeAc.get(tid) ?? 1;
      }
      avgAttemptsToAc = round1(attemptSum / acc.solvedTeams.size);
    }

    let topFailureVerdict: string | null = null;
    let topFailureCount = 0;
    for (const [verdict, count] of Object.entries(acc.verdictCounts)) {
      if (verdict === "AC" || IN_FLIGHT_VERDICTS.has(verdict)) continue;
      if (
        count > topFailureCount ||
        (count === topFailureCount && topFailureVerdict !== null && verdict.localeCompare(topFailureVerdict) < 0)
      ) {
        topFailureCount = count;
        topFailureVerdict = verdict;
      }
    }

    let anomaly: AnalyticsProblemAnomaly | null = null;
    if (acc.totalSubs >= 8 && acc.ceCount / acc.totalSubs >= 0.4) {
      anomaly = "ce_spike";
    } else if (acc.totalSubs >= 8 && acc.tleCount / acc.totalSubs >= 0.5) {
      anomaly = "tle_spike";
    } else if (acc.totalSubs >= 10 && acc.acCount === 0) {
      anomaly = "zero_ac_high_attempts";
    }

    return {
      problemId: p.id,
      letter: p.letter,
      title: p.title,
      totalSubs: acc.totalSubs,
      attemptedTeams: acc.attemptedTeams.size,
      solvedTeams: acc.solvedTeams.size,
      acRatePct,
      firstBloodTeam: acc.firstBloodTeam,
      firstBloodMin: acc.firstBloodMin,
      avgAttemptsToAc,
      topFailureVerdict,
      verdictCounts: acc.verdictCounts,
      anomaly,
    };
  });

  // 3. Languages breakdown
  const totalSubs = eligibleSubs;
  const languages: AnalyticsLanguageStat[] = [...languageCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([language, count]) => ({
      language,
      count,
      pct: totalSubs > 0 ? round1((count / totalSubs) * 100) : 0,
    }));

  // 4. Live Team Operations Radar
  const radarItems: AnalyticsTeamRadarItem[] = [];
  const isRunning = contestStatus === "running";

  for (const team of teams) {
    if (team.isDisqualified) continue;

    if (isRunning && team.lastSeenAtMs !== null && Number.isFinite(team.lastSeenAtMs)) {
      const ageMs = nowMs - team.lastSeenAtMs;
      if (ageMs > OFFLINE_THRESHOLD_MS) {
        const offlineMin = Math.floor(ageMs / 60_000);
        radarItems.push({
          teamId: team.id,
          teamName: team.name,
          lab: team.lab,
          seat: team.seat,
          kind: "offline",
          detail: `Offline for ${offlineMin}m`,
          severity: "warn",
        });
      }
    }

    if (isRunning && elapsedMin >= ZERO_SUBS_ELAPSED_MIN && (teamEventCount.get(team.id) ?? 0) === 0) {
      radarItems.push({
        teamId: team.id,
        teamName: team.name,
        lab: team.lab,
        seat: team.seat,
        kind: "zero_subs",
        detail: `0 submissions after ${Math.floor(elapsedMin)}m`,
        severity: "info",
      });
    }
  }

  for (const st of streaks.values()) {
    const team = teamById.get(st.teamId);
    if (!team || team.isDisqualified) continue;

    if (st.ceStreak >= STUCK_CE_THRESHOLD) {
      radarItems.push({
        teamId: team.id,
        teamName: team.name,
        lab: team.lab,
        seat: team.seat,
        kind: "stuck_loop",
        detail: `${st.ceStreak} consecutive CE on Problem ${st.problemLetter}`,
        severity: "warn",
      });
    } else if (st.nonAcStreak >= STUCK_NON_AC_THRESHOLD) {
      radarItems.push({
        teamId: team.id,
        teamName: team.name,
        lab: team.lab,
        seat: team.seat,
        kind: "stuck_loop",
        detail: `${st.nonAcStreak} consecutive non-AC on Problem ${st.problemLetter}`,
        severity: "warn",
      });
    }
  }

  const severityOrder: Record<AnalyticsTeamRadarItem["severity"], number> = { warn: 0, info: 1 };
  const kindOrder: Record<AnalyticsTeamRadarItem["kind"], number> = {
    stuck_loop: 0,
    offline: 1,
    zero_subs: 2,
  };
  radarItems.sort(
    (a, b) =>
      severityOrder[a.severity] - severityOrder[b.severity] ||
      kindOrder[a.kind] - kindOrder[b.kind] ||
      a.teamName.localeCompare(b.teamName),
  );

  return {
    latency,
    problems: problemSummaries,
    languages,
    verdicts,
    radar: radarItems.slice(0, MAX_RADAR_ITEMS),
    totals: {
      totalSubs,
      totalAc,
      uniqueActiveTeams: activeTeamIds.size,
      totalTeams: eligibleTotalTeams,
    },
  };
}

/** Escape a single CSV cell safely against quote breaking and spreadsheet formula injection. */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (CSV_FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(cells: ReadonlyArray<string | number | null | undefined>): string {
  return cells.map((c) => escapeCsvCell(c)).join(",");
}

/**
 * Format timeline buckets and problem analytics summaries into a CSV-injection-safe CSV string.
 */
export function formatAnalyticsCsv(
  timeline: readonly TimelineBucket[] | { buckets: readonly TimelineBucket[] },
  problems: readonly AnalyticsProblemSummary[],
): string {
  const buckets = "buckets" in timeline ? timeline.buckets : timeline;
  const lines: string[] = [];

  lines.push(csvRow(["Timeline"]));
  lines.push(
    csvRow([
      "Bucket",
      "Start Min",
      "End Min",
      "Total",
      "AC",
      "WA",
      "TLE",
      "CE",
      "RTE",
      "Other",
      "Active Teams",
    ]),
  );
  for (const b of buckets) {
    lines.push(
      csvRow([
        b.label,
        b.startMin,
        b.endMin,
        b.total,
        b.ac,
        b.wa,
        b.tle,
        b.ce,
        b.rte,
        b.other,
        b.activeTeams,
      ]),
    );
  }

  lines.push("");
  lines.push(csvRow(["Problems"]));
  lines.push(
    csvRow([
      "Letter",
      "Title",
      "Total Subs",
      "Attempted Teams",
      "Solved Teams",
      "AC Rate %",
      "First Blood Team",
      "First Blood Min",
      "Avg Attempts to AC",
      "Top Failure Verdict",
      "Anomaly",
    ]),
  );
  for (const p of problems) {
    lines.push(
      csvRow([
        p.letter,
        p.title,
        p.totalSubs,
        p.attemptedTeams,
        p.solvedTeams,
        p.acRatePct,
        p.firstBloodTeam,
        p.firstBloodMin,
        p.avgAttemptsToAc,
        p.topFailureVerdict,
        p.anomaly,
      ]),
    );
  }

  return lines.join("\n");
}

export type NativeAnalyticsSubmissionRow = {
  id: string;
  problemId: string;
  teamId: string | null;
  language: string;
  submittedAtMs: number;
  effectiveVerdict: string;
  maxRunTimeMs: number | null;
  judgedAtMs: number | null;
  judgementCpuMs: number | null;
  attemptEpoch?: number | null;
};

const MAX_NEGATIVE_CLOCK_SKEW_MS = 5_000;

function clampLatencyMs(value: number, maxMs: number): number {
  return Math.min(maxMs, Math.max(0, Math.round(value)));
}

/**
 * Convert compact Native PXL submission + judgement scalar rows into chronologically sorted
 * `AnalyticsSubmissionEvent[]`.
 * - Excludes jury/non-team runs, pre-contest test runs (`< startsAtMs`), and post-contest upsolving (`> endsAtMs`).
 * - Omits `waitMs` for rejudges (`attemptEpoch > 1`) so late rejudges cannot poison queue-wait percentiles.
 * - Uses `judgementCpuMs ?? maxRunTimeMs` (peak testcase CPU) as the execution estimate; turnaround minus CPU
 *   approximates queue + compile + multi-case overhead.
 */
export function buildNativeAnalyticsEvents(params: {
  rows: readonly NativeAnalyticsSubmissionRow[];
  teams: readonly AnalyticsTeamInfo[];
  problems: readonly AnalyticsProblemInfo[];
  startsAtMs: number;
  endsAtMs?: number;
}): AnalyticsSubmissionEvent[] {
  const teamById = new Map<string, AnalyticsTeamInfo>();
  for (const t of params.teams) teamById.set(t.id, t);
  const probById = new Map<string, AnalyticsProblemInfo>();
  for (const p of params.problems) probById.set(p.id, p);

  const hasEndBound = typeof params.endsAtMs === "number" && Number.isFinite(params.endsAtMs);
  const endsAtMs = hasEndBound ? params.endsAtMs! : Infinity;

  const events: AnalyticsSubmissionEvent[] = [];
  const subTimes: number[] = [];
  let alreadySorted = true;
  let prevSubMs = -Infinity;
  let prevId = "";

  for (const row of params.rows) {
    if (!row.teamId) continue;
    const team = teamById.get(row.teamId);
    if (!team) continue;
    if (!Number.isFinite(row.submittedAtMs) || row.submittedAtMs < params.startsAtMs) continue;
    if (row.submittedAtMs > endsAtMs) continue;

    const prob = probById.get(row.problemId);
    const minuteOffset = Math.max(0, Math.floor((row.submittedAtMs - params.startsAtMs) / 60_000));

    let judgeMs: number | null = null;
    let waitMs: number | null = null;
    const rawCpu = row.judgementCpuMs ?? row.maxRunTimeMs;
    if (typeof rawCpu === "number" && Number.isFinite(rawCpu) && rawCpu >= 0) {
      judgeMs = clampLatencyMs(rawCpu, MAX_ANALYTICS_JUDGE_MS);
    }
    const isRejudge = typeof row.attemptEpoch === "number" && row.attemptEpoch > 1;
    if (
      !isRejudge &&
      typeof row.judgedAtMs === "number" &&
      Number.isFinite(row.judgedAtMs) &&
      row.judgedAtMs >= row.submittedAtMs - MAX_NEGATIVE_CLOCK_SKEW_MS
    ) {
      const totalTurnaroundMs = Math.max(0, row.judgedAtMs - row.submittedAtMs);
      const execMs = judgeMs ?? 0;
      waitMs = clampLatencyMs(Math.max(0, totalTurnaroundMs - execMs), MAX_ANALYTICS_WAIT_MS);
    }

    if (
      alreadySorted &&
      (row.submittedAtMs < prevSubMs || (row.submittedAtMs === prevSubMs && row.id < prevId))
    ) {
      alreadySorted = false;
    }
    prevSubMs = row.submittedAtMs;
    prevId = row.id;

    subTimes.push(row.submittedAtMs);
    events.push({
      id: row.id,
      minuteOffset,
      problemId: prob?.id ?? row.problemId,
      problemLetter: prob?.letter ?? "?",
      teamId: team.id,
      teamName: team.name,
      verdict: row.effectiveVerdict || "PENDING",
      language: row.language,
      waitMs,
      judgeMs,
    });
  }

  if (alreadySorted) return events;

  const order = Array.from({ length: events.length }, (_, i) => i);
  order.sort((a, b) => {
    const dt = subTimes[a] - subTimes[b];
    if (dt !== 0) return dt;
    return events[a].id < events[b].id ? -1 : events[a].id > events[b].id ? 1 : 0;
  });
  return order.map((idx) => events[idx]);
}
