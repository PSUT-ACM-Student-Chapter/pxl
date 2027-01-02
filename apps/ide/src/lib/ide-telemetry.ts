// Pure, privacy-safe IDE session timing, activity, bucketing, and copy-detection helpers.
// Zero source code, stdin/stdout, or PII is ever stored or emitted.

export const IDE_IDLE_CUTOFF_MS = 120_000; // 2-minute idle cutoff tailored for competitive programming thinking.

export type CodeLinesBucket = "<20" | "20-60" | "61-150" | "150+";
export type FileCountBucket = "1" | "2-5" | "6+";
export type IdeMode = "solo" | "collab" | "contest_mode" | "icpc_cockpit";
export type IdeEntrySource =
  | "blank"
  | "returning_local"
  | "share_hash"
  | "collab_room"
  | "contest_mode"
  | "icpc_cockpit"
  | "from_arena"
  | "from_extension";

export function codeLinesBucket(code: string): CodeLinesBucket {
  if (!code) return "<20";
  let lines = 1;
  for (let i = 0; i < code.length; i++) {
    if (code.charCodeAt(i) === 10) lines++;
  }
  if (lines < 20) return "<20";
  if (lines <= 60) return "20-60";
  if (lines <= 150) return "61-150";
  return "150+";
}

export function fileCountBucket(count: number): FileCountBucket {
  if (count <= 1) return "1";
  if (count <= 5) return "2-5";
  return "6+";
}

/**
 * True when a copy event likely represents copying a solution out to submit (e.g. to Codeforces):
 * at least 5 lines OR at least half the current file (minimum 40 chars).
 */
export function isSubstantialCodeCopy(copiedText: string, totalCodeLen: number): boolean {
  const trimmed = copiedText.trim();
  const len = trimmed.length;
  if (len === 0) return false;
  let lines = 1;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed.charCodeAt(i) === 10) lines++;
  }
  if (lines >= 5) return true;
  if (totalCodeLen > 0 && len >= Math.max(40, Math.floor(totalCodeLen * 0.5))) return true;
  return false;
}

/** Match an existing workspace file by sanitized base name (case-insensitive) without overwriting it. */
export function findMatchingProblemFile<T extends { id: string; name: string }>(
  files: readonly T[],
  targetBaseName: string,
): T | undefined {
  const norm = targetBaseName.trim().toLowerCase();
  if (!norm) return undefined;
  return files.find((f) => f.name.trim().toLowerCase() === norm);
}

export type IdeRunTimingProps = {
  time_since_open_sec: number;
  active_sec_before_run: number;
  sec_since_prev_run?: number;
  run_index_in_session: number;
};

export type IdeSessionSummaryMetrics = {
  active_duration_sec: number;
  total_duration_sec: number;
  runs_count: number;
  edits_occurred: boolean;
  hit_zero_runs: boolean;
  last_outcome?: string;
  copied_code: boolean;
  files_opened_count: number;
};

export type IdeSessionTracker = {
  recordActivity: (nowMs?: number) => void;
  setVisible: (visible: boolean, nowMs?: number) => void;
  getActiveSec: (nowMs?: number) => number;
  getTotalSec: (nowMs?: number) => number;
  markFirstEdit: (nowMs?: number) => { isFirst: boolean; timeToFirstEditSec: number };
  recordRun: (nowMs: number, outcome: string) => IdeRunTimingProps;
  markCopied: (nowMs?: number) => void;
  recordFileOpened: (fileId: string) => void;
  getLastOutcome: () => string | undefined;
  getRunCount: () => number;
  getSummary: (nowMs?: number) => IdeSessionSummaryMetrics;
};

export function createIdeSessionTracker(
  openedAtMs: number = Date.now(),
  idleCutoffMs: number = IDE_IDLE_CUTOFF_MS,
): IdeSessionTracker {
  let activeMs = 0;
  let lastActivityMs = openedAtMs;
  let visible = true;
  let firstEditRecorded = false;
  let runsCount = 0;
  let lastRunAtMs: number | null = null;
  let lastOutcome: string | undefined;
  let copiedCode = false;
  const openedFiles = new Set<string>();

  function accrue(nowMs: number) {
    if (!visible) return;
    const delta = Math.max(0, nowMs - lastActivityMs);
    if (delta > 0) {
      activeMs += Math.min(delta, idleCutoffMs);
      lastActivityMs = nowMs;
    }
  }

  return {
    recordActivity(nowMs = Date.now()) {
      accrue(nowMs);
      lastActivityMs = Math.max(lastActivityMs, nowMs);
    },
    setVisible(nextVisible: boolean, nowMs = Date.now()) {
      if (visible && !nextVisible) {
        accrue(nowMs);
      } else if (!visible && nextVisible) {
        lastActivityMs = nowMs;
      }
      visible = nextVisible;
    },
    getActiveSec(nowMs = Date.now()) {
      const pending = visible ? Math.min(Math.max(0, nowMs - lastActivityMs), idleCutoffMs) : 0;
      return Math.round((activeMs + pending) / 1000);
    },
    getTotalSec(nowMs = Date.now()) {
      return Math.max(0, Math.round((nowMs - openedAtMs) / 1000));
    },
    markFirstEdit(nowMs = Date.now()) {
      accrue(nowMs);
      if (firstEditRecorded) {
        return { isFirst: false, timeToFirstEditSec: 0 };
      }
      firstEditRecorded = true;
      return {
        isFirst: true,
        timeToFirstEditSec: Math.max(0, Math.round((nowMs - openedAtMs) / 1000)),
      };
    },
    recordRun(nowMs: number, outcome: string): IdeRunTimingProps {
      accrue(nowMs);
      runsCount += 1;
      const secSincePrev =
        lastRunAtMs !== null ? Math.max(0, Math.round((nowMs - lastRunAtMs) / 1000)) : undefined;
      lastRunAtMs = nowMs;
      lastOutcome = outcome;
      return {
        time_since_open_sec: Math.max(0, Math.round((nowMs - openedAtMs) / 1000)),
        active_sec_before_run: Math.round(activeMs / 1000),
        ...(secSincePrev !== undefined ? { sec_since_prev_run: secSincePrev } : {}),
        run_index_in_session: runsCount,
      };
    },
    markCopied(nowMs = Date.now()) {
      accrue(nowMs);
      copiedCode = true;
    },
    recordFileOpened(fileId: string) {
      if (fileId) openedFiles.add(fileId);
    },
    getLastOutcome() {
      return lastOutcome;
    },
    getRunCount() {
      return runsCount;
    },
    getSummary(nowMs = Date.now()): IdeSessionSummaryMetrics {
      accrue(nowMs);
      return {
        active_duration_sec: Math.round(activeMs / 1000),
        total_duration_sec: Math.max(0, Math.round((nowMs - openedAtMs) / 1000)),
        runs_count: runsCount,
        edits_occurred: firstEditRecorded,
        hit_zero_runs: runsCount === 0,
        ...(lastOutcome ? { last_outcome: lastOutcome } : {}),
        copied_code: copiedCode,
        files_opened_count: Math.max(1, openedFiles.size),
      };
    },
  };
}
