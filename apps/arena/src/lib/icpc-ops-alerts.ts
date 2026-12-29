// Pure ICPC live-operations health, DOMjudge pressure/stuck alerting,
// problem anomaly detection, SLA aging, and canned clarification helpers.

export type DomjudgeAlertSeverity = "critical" | "warning";

export type DomjudgeOpsAlert = {
  code:
    | "domjudge_unconfigured"
    | "domjudge_down"
    | "no_active_judgehosts"
    | "judgehosts_degraded"
    | "submissions_stuck"
    | "queue_approaching_limit"
    | "telemetry_degraded";
  severity: DomjudgeAlertSeverity;
  title: string;
  detail: string;
};

export type DomjudgeLiveTelemetryInput = {
  configured: boolean;
  ok: boolean;
  hostsOk: boolean;
  activeJudgehosts: number;
  totalJudgehosts: number;
  pendingSubmissions: number;
  oldestPendingSec: number;
  contestStatus: string;
  telemetryError?: boolean;
  domjudgeContestLinked?: boolean;
};

export type DomjudgePressure = "ok" | "tight" | "critical";

export function formatDeskLabel(lab: string | null | undefined, seat: string | null | undefined): string | null {
  const cleanLab = lab?.trim() || "";
  const cleanSeat = seat?.trim() || "";
  if (cleanLab && cleanSeat) {
    const lowerLab = cleanLab.toLowerCase();
    const lowerSeat = cleanSeat.toLowerCase();
    // Avoid redundant "Lab 301 / Lab 301-04" when seat already begins with the lab name
    if (
      lowerSeat === lowerLab ||
      (lowerSeat.startsWith(lowerLab) && /^[\s\-_/:.]/.test(cleanSeat.slice(cleanLab.length)))
    ) {
      return cleanSeat;
    }
    return `${cleanLab} / ${cleanSeat}`;
  }
  if (cleanLab) return cleanLab;
  if (cleanSeat) return cleanSeat;
  return null;
}

/** Combine lab/seat and team name into a compact runner-friendly label (e.g. "301-04 / Team Alpha"). */
export function formatSeatWithTeam(
  lab: string | null | undefined,
  seat: string | null | undefined,
  teamName: string | null | undefined,
): string {
  const desk = formatDeskLabel(lab, seat);
  const cleanTeam = teamName?.trim() || "";
  if (desk && cleanTeam) return `${desk} · ${cleanTeam}`;
  return desk || cleanTeam || "Unassigned";
}

/**
 * Evaluate live DOMjudge telemetry into actionable alerts for admins and judges:
 * detects backend downtime, offline/missing judgehosts, stuck submissions,
 * queue saturation approaching limits, and partial telemetry failures.
 */
export function evaluateDomjudgeOpsAlerts(input: DomjudgeLiveTelemetryInput): {
  pressure: DomjudgePressure;
  alerts: DomjudgeOpsAlert[];
} {
  const alerts: DomjudgeOpsAlert[] = [];
  const isRunning = input.contestStatus === "running";

  if (!input.configured) {
    alerts.push({
      code: "domjudge_unconfigured",
      severity: isRunning ? "critical" : "warning",
      title: "DOMjudge is not configured",
      detail: "Missing DOMJUDGE_API_URL/USER/PASS credentials. Submissions and clarifications cannot be judged.",
    });
    return { pressure: isRunning ? "critical" : "tight", alerts };
  }

  if (input.domjudgeContestLinked === false) {
    return { pressure: "ok", alerts };
  }

  if (!input.ok) {
    alerts.push({
      code: "domjudge_down",
      severity: isRunning ? "critical" : "warning",
      title: "DOMjudge unreachable or failing",
      detail: "Arena cannot reach the DOMjudge API. Check pxl-domjudge container health and network connectivity.",
    });
    return { pressure: isRunning ? "critical" : "tight", alerts };
  }

  if (input.hostsOk) {
    if (input.activeJudgehosts <= 0) {
      alerts.push({
        code: "no_active_judgehosts",
        severity: isRunning ? "critical" : "warning",
        title: "0 active judgehosts online",
        detail:
          input.totalJudgehosts > 0
            ? `All ${input.totalJudgehosts} registered judgehost(s) are offline or disabled. Submissions will sit in PENDING until a host comes back.`
            : "No judgehosts have polled DOMjudge yet. Start or enable at least one judgehost.",
      });
    } else if (input.totalJudgehosts > 1 && input.activeJudgehosts < input.totalJudgehosts) {
      const offline = input.totalJudgehosts - input.activeJudgehosts;
      alerts.push({
        code: "judgehosts_degraded",
        severity: "warning",
        title: `${offline} of ${input.totalJudgehosts} judgehosts offline`,
        detail: `Only ${input.activeJudgehosts}/${input.totalJudgehosts} judgehosts are active. Capacity is reduced if a submission burst hits.`,
      });
    }
  }

  if (isRunning) {
    if (input.oldestPendingSec >= 60) {
      alerts.push({
        code: "submissions_stuck",
        severity: "critical",
        title: `Submissions stuck in queue (${input.oldestPendingSec}s)`,
        detail: `${input.pendingSubmissions} pending submission(s), oldest waiting ${input.oldestPendingSec}s. A judgehost may be frozen, OOM-killed, or deadlocked.`,
      });
    } else if (input.oldestPendingSec >= 20) {
      alerts.push({
        code: "submissions_stuck",
        severity: "warning",
        title: `Judging latency rising (${input.oldestPendingSec}s wait)`,
        detail: `${input.pendingSubmissions} pending submission(s), oldest waiting ${input.oldestPendingSec}s. Watch judgehost load.`,
      });
    }

    if (input.pendingSubmissions >= 20) {
      alerts.push({
        code: "queue_approaching_limit",
        severity: "critical",
        title: `Judge queue overloaded (${input.pendingSubmissions} pending)`,
        detail: "DOMjudge queue is critically backed up. Spin up burst judgehosts or check for infinite-loop/slow testdata.",
      });
    } else if (input.pendingSubmissions >= 8) {
      alerts.push({
        code: "queue_approaching_limit",
        severity: "warning",
        title: `Judge queue building up (${input.pendingSubmissions} pending)`,
        detail: "Submission queue is approaching capacity. Consider preparing burst judgehosts.",
      });
    }
  }

  if (input.telemetryError) {
    alerts.push({
      code: "telemetry_degraded",
      severity: "warning",
      title: "Partial DOMjudge telemetry failure",
      detail: "One or more DOMjudge status endpoints timed out or errored. Auto-retrying.",
    });
  }

  const hasCritical = alerts.some((a) => a.severity === "critical");
  const hasWarning = alerts.some((a) => a.severity === "warning");
  const pressure: DomjudgePressure = hasCritical ? "critical" : hasWarning ? "tight" : "ok";
  return { pressure, alerts };
}

/** Shared helper to count pending submissions and oldest pending wait age in seconds. */
export function countPendingSubmissions(
  subs: readonly { id: string; time: string }[],
  latestBySub: ReadonlyMap<string, { verdict: string; startMs: number }>,
  nowMs: number,
): { pendingSubmissions: number; oldestPendingSec: number } {
  let pendingSubmissions = 0;
  let oldestPendingSec = 0;
  for (const s of subs) {
    const j = latestBySub.get(s.id);
    if (!j || j.verdict === "PENDING") {
      pendingSubmissions++;
      const subMs = Date.parse(s.time);
      const refMs = j && j.startMs > 0 ? Math.max(Number.isFinite(subMs) ? subMs : 0, j.startMs) : subMs;
      if (Number.isFinite(refMs) && refMs > 0) {
        const ageSec = Math.max(0, Math.round((nowMs - refMs) / 1000));
        if (ageSec > oldestPendingSec) oldestPendingSec = ageSec;
      }
    }
  }
  return { pendingSubmissions, oldestPendingSec };
}

export type ProblemHealthInputSubmission = {
  problemLetter: string;
  teamKey: string;
  verdict: string;
};

export type ProblemHealthRow = {
  letter: string;
  title: string;
  totalSubmissions: number;
  acCount: number;
  pendingCount: number;
  ceCount: number;
  rteCount: number;
  tleCount: number;
  waCount: number;
  uniqueTeamsAttempted: number;
  uniqueTeamsSolved: number;
  acRatePct: number;
  anomaly: string | null;
};

export type ProblemHealthAggregateInput = {
  problemLetter: string;
  totalSubmissions: number;
  acCount: number;
  pendingCount: number;
  ceCount: number;
  rteCount: number;
  tleCount: number;
  waCount: number;
  uniqueTeamsAttempted: number;
  uniqueTeamsSolved: number;
};

function buildProblemHealthRow(
  problem: { letter: string; title: string },
  counts: {
    total: number;
    ac: number;
    pending: number;
    ce: number;
    rte: number;
    tle: number;
    wa: number;
    uniqueTeamsAttempted: number;
    uniqueTeamsSolved: number;
  },
): ProblemHealthRow {
  const acRatePct = counts.total > 0 ? Math.round((counts.ac / counts.total) * 100) : 0;

  let anomaly: string | null = null;
  if (counts.pending >= 5) {
    anomaly = `${counts.pending} pending/stuck`;
  } else if (counts.total >= 10 && counts.ac === 0 && counts.tle / counts.total >= 0.6) {
    anomaly = `Heavy TLE spike (${counts.tle}/${counts.total}) — check time limit`;
  } else if (counts.total >= 15 && counts.ac === 0) {
    anomaly = `0 ACs after ${counts.total} attempts — check testdata/statement`;
  } else if (counts.total >= 8 && (counts.ce + counts.rte) / counts.total >= 0.5) {
    anomaly = `High CE/RTE rate (${counts.ce + counts.rte}/${counts.total})`;
  }

  return {
    letter: problem.letter,
    title: problem.title,
    totalSubmissions: counts.total,
    acCount: counts.ac,
    pendingCount: counts.pending,
    ceCount: counts.ce,
    rteCount: counts.rte,
    tleCount: counts.tle,
    waCount: counts.wa,
    uniqueTeamsAttempted: counts.uniqueTeamsAttempted,
    uniqueTeamsSolved: counts.uniqueTeamsSolved,
    acRatePct,
    anomaly,
  };
}

/**
 * Build ProblemHealthRow[] directly from SQL `GROUP BY problem_id` aggregate rows
 * (avoids loading 10,000+ raw submission rows into Node RAM).
 */
export function buildProblemHealthFromAggregates(
  problems: readonly { letter: string; title: string }[],
  aggregates: readonly ProblemHealthAggregateInput[],
): ProblemHealthRow[] {
  const byLetter = new Map(aggregates.map((a) => [a.problemLetter, a]));
  return problems.map((p) => {
    const agg = byLetter.get(p.letter);
    return buildProblemHealthRow(p, {
      total: agg?.totalSubmissions ?? 0,
      ac: agg?.acCount ?? 0,
      pending: agg?.pendingCount ?? 0,
      ce: agg?.ceCount ?? 0,
      rte: agg?.rteCount ?? 0,
      tle: agg?.tleCount ?? 0,
      wa: agg?.waCount ?? 0,
      uniqueTeamsAttempted: agg?.uniqueTeamsAttempted ?? 0,
      uniqueTeamsSolved: agg?.uniqueTeamsSolved ?? 0,
    });
  });
}

/**
 * Summarize per-problem submission health and flag contest-day anomalies
 * (e.g., 0 ACs after many attempts, high CE/RTE rate, heavy TLE spike, or stuck pending runs).
 */
export function analyzeProblemHealth(
  problems: readonly { letter: string; title: string }[],
  submissions: readonly ProblemHealthInputSubmission[],
): ProblemHealthRow[] {
  const byLetter = new Map<
    string,
    {
      total: number;
      ac: number;
      pending: number;
      ce: number;
      rte: number;
      tle: number;
      wa: number;
      attemptedTeams: Set<string>;
      solvedTeams: Set<string>;
    }
  >();

  for (const p of problems) {
    byLetter.set(p.letter, {
      total: 0,
      ac: 0,
      pending: 0,
      ce: 0,
      rte: 0,
      tle: 0,
      wa: 0,
      attemptedTeams: new Set(),
      solvedTeams: new Set(),
    });
  }

  for (const s of submissions) {
    const bucket = byLetter.get(s.problemLetter);
    if (!bucket) continue;
    bucket.total++;
    bucket.attemptedTeams.add(s.teamKey);
    const v = s.verdict.toUpperCase();
    if (v === "AC") {
      bucket.ac++;
      bucket.solvedTeams.add(s.teamKey);
    } else if (v === "PENDING" || v === "QUEUED" || v === "RUNNING") {
      bucket.pending++;
    } else if (v === "CE") {
      bucket.ce++;
    } else if (v === "RTE") {
      bucket.rte++;
    } else if (v === "TLE") {
      bucket.tle++;
    } else if (v === "WA") {
      bucket.wa++;
    }
  }

  return problems.map((p) => {
    const b = byLetter.get(p.letter)!;
    return buildProblemHealthRow(p, {
      total: b.total,
      ac: b.ac,
      pending: b.pending,
      ce: b.ce,
      rte: b.rte,
      tle: b.tle,
      wa: b.wa,
      uniqueTeamsAttempted: b.attemptedTeams.size,
      uniqueTeamsSolved: b.solvedTeams.size,
    });
  });
}

export type WaitingSeverity = "normal" | "warn" | "urgent";

export function formatWaitingAge(isoTime: string, nowMs: number): { label: string; severity: WaitingSeverity } | null {
  const ts = Date.parse(isoTime);
  if (!Number.isFinite(ts)) return null;
  const elapsedSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  const mins = Math.floor(elapsedSec / 60);
  const label =
    elapsedSec < 60
      ? "<1m"
      : mins < 60
        ? `${mins}m`
        : `${Math.floor(mins / 60)}h ${mins % 60}m`;
  const severity: WaitingSeverity = mins >= 5 ? "urgent" : mins >= 3 ? "warn" : "normal";
  return { label, severity };
}

export const CANNED_CLAR_REPLIES: ReadonlyArray<{ label: string; text: string }> = [
  { label: "No response", text: "No response, read the problem statement carefully." },
  { label: "Yes", text: "Yes." },
  { label: "No", text: "No." },
  { label: "Re-read constraints", text: "Please re-read the input/output format and constraints carefully." },
  { label: "See broadcast", text: "Answered in a broadcast announcement to all teams." },
];
