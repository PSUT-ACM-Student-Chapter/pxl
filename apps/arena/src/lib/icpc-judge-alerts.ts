// Pure helpers for the ICPC Judge Console: backlog/bulk queue alerting and semantic verdict styling.

export const DEFAULT_BULK_BACKLOG_THRESHOLD = 5;
export const DEFAULT_STALE_WAIT_MS = 120_000; // 2 minutes

export type JudgeQueueItem = {
  id: string;
  time?: string | null;
};

export type JudgeBacklogSummary = {
  totalCount: number;
  awaitingCount: number;
  unclaimedCount: number;
  oldestWaitMs: number;
  oldestSubmissionId: string | null;
  isBulkAlert: boolean;
  isStaleAlert: boolean;
  shouldAlert: boolean;
};

export function computeJudgeBacklog(opts: {
  awaitingReview: readonly JudgeQueueItem[];
  unclaimedClars: readonly JudgeQueueItem[];
  nowMs: number;
  bulkThreshold?: number;
  staleMs?: number;
}): JudgeBacklogSummary {
  const bulkThreshold = opts.bulkThreshold ?? DEFAULT_BULK_BACKLOG_THRESHOLD;
  const staleMs = opts.staleMs ?? DEFAULT_STALE_WAIT_MS;

  const awaitingCount = opts.awaitingReview.length;
  const unclaimedCount = opts.unclaimedClars.length;
  const totalCount = awaitingCount + unclaimedCount;

  let oldestWaitMs = 0;
  let oldestSubWaitMs = -1;
  let oldestSubmissionId: string | null = null;

  for (const sub of opts.awaitingReview) {
    const t = sub.time ? Date.parse(sub.time) : Number.NaN;
    const wait = Number.isFinite(t) ? Math.max(0, opts.nowMs - t) : 0;
    if (wait > oldestWaitMs) oldestWaitMs = wait;
    // When timestamps are equal/absent, newest-first arrays mean later items are older.
    if (wait >= oldestSubWaitMs) {
      oldestSubWaitMs = wait;
      oldestSubmissionId = sub.id;
    }
  }

  for (const clar of opts.unclaimedClars) {
    const t = clar.time ? Date.parse(clar.time) : Number.NaN;
    const wait = Number.isFinite(t) ? Math.max(0, opts.nowMs - t) : 0;
    if (wait > oldestWaitMs) oldestWaitMs = wait;
  }

  const isBulkAlert = totalCount >= bulkThreshold;
  const isStaleAlert = totalCount > 0 && oldestWaitMs >= staleMs;

  return {
    totalCount,
    awaitingCount,
    unclaimedCount,
    oldestWaitMs,
    oldestSubmissionId,
    isBulkAlert,
    isStaleAlert,
    shouldAlert: isBulkAlert || isStaleAlert,
  };
}

export function formatWaitDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

/** Semantic Tailwind badge classes for verdicts & testcase runs (works in both light & dark mode). */
export function judgeVerdictBadgeClass(verdict: string): string {
  const v = verdict.trim().toUpperCase();
  if (v === "AC") {
    return "border-emerald-500/70 bg-emerald-500/20 text-emerald-800 dark:text-emerald-200";
  }
  if (v === "PENDING" || v === "AWAITING_REVIEW" || v === "QUEUED" || v === "RUNNING" || v === "CASE") {
    return "border-violet-500/70 bg-violet-500/20 text-violet-800 dark:text-violet-200";
  }
  if (v === "TLE" || v === "MLE") {
    return "border-amber-500/70 bg-amber-500/20 text-amber-800 dark:text-amber-200";
  }
  if (v === "RTE" || v === "RE" || v === "CE" || v === "PE") {
    return "border-fuchsia-500/70 bg-fuchsia-500/20 text-fuchsia-800 dark:text-fuchsia-200";
  }
  // WA / ERROR / other wrong verdicts
  return "border-rose-500/70 bg-rose-500/20 text-rose-800 dark:text-rose-200";
}

/** Semantic button classes for the two-step manual verdict picker. */
export function manualVerdictButtonClass(verdict: string, selected: boolean): string {
  const v = verdict.trim().toUpperCase();
  if (v === "AC") {
    return selected
      ? "border-emerald-700 bg-emerald-600 text-white ring-2 ring-emerald-400"
      : "border-emerald-500/70 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/25";
  }
  if (v === "TLE" || v === "MLE") {
    return selected
      ? "border-amber-700 bg-amber-600 text-white ring-2 ring-amber-400"
      : "border-amber-500/70 bg-amber-500/15 text-amber-800 dark:text-amber-200 hover:bg-amber-500/25";
  }
  if (v === "RTE" || v === "RE" || v === "CE" || v === "PE") {
    return selected
      ? "border-fuchsia-700 bg-fuchsia-600 text-white ring-2 ring-fuchsia-400"
      : "border-fuchsia-500/70 bg-fuchsia-500/15 text-fuchsia-800 dark:text-fuchsia-200 hover:bg-fuchsia-500/25";
  }
  // WA
  return selected
    ? "border-rose-700 bg-rose-600 text-white ring-2 ring-rose-400"
    : "border-rose-500/70 bg-rose-500/15 text-rose-800 dark:text-rose-200 hover:bg-rose-500/25";
}
