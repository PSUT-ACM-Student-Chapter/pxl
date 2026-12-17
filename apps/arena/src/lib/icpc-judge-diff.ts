// Pure helpers for Judge Console: line-by-line submission diff, previous attempt lookup,
// per-problem queue counts, and reusable previous judge answers.

export type DiffLine = {
  kind: "same" | "add" | "del";
  oldLine: number | null;
  newLine: number | null;
  text: string;
};

export type LineDiffResult = {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  identical: boolean;
  truncated: boolean;
};

const MAX_LCS_LINES = 500;

/**
 * Compute a clean line-by-line diff between a team's previous submission and current submission.
 * Uses classic LCS DP for files up to 500 lines each, and falls back to a bounded prefix/suffix
 * diff if either file is larger so the UI stays instant.
 */
export function computeLineDiff(previousText: string, currentText: string): LineDiffResult {
  const normPrev = previousText.replace(/\r\n/g, "\n");
  const normCurr = currentText.replace(/\r\n/g, "\n");
  if (normPrev === normCurr) {
    const raw = normCurr.length === 0 ? [] : normCurr.split("\n");
    return {
      lines: raw.map((text, idx) => ({
        kind: "same",
        oldLine: idx + 1,
        newLine: idx + 1,
        text,
      })),
      addedCount: 0,
      removedCount: 0,
      unchangedCount: raw.length,
      identical: true,
      truncated: false,
    };
  }

  const a = normPrev.length === 0 ? [] : normPrev.split("\n");
  const b = normCurr.length === 0 ? [] : normCurr.split("\n");

  // Trim common prefix and suffix first to shrink the DP matrix dramatically.
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i++) {
    lines.push({ kind: "same", oldLine: i + 1, newLine: i + 1, text: a[i] });
  }

  let addedCount = 0;
  let removedCount = 0;
  let truncated = false;

  if (midA.length <= MAX_LCS_LINES && midB.length <= MAX_LCS_LINES) {
    const m = midA.length;
    const n = midB.length;
    const width = n + 1;
    const dp = new Uint16Array((m + 1) * width);

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * width + j] = dp[(i + 1) * width + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * width + j];
          const right = dp[i * width + (j + 1)];
          dp[i * width + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        lines.push({
          kind: "same",
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          text: midA[i],
        });
        i++;
        j++;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
        lines.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
        removedCount++;
        i++;
      } else {
        lines.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
        addedCount++;
        j++;
      }
    }
    while (i < m) {
      lines.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
      removedCount++;
      i++;
    }
    while (j < n) {
      lines.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
      addedCount++;
      j++;
    }
  } else {
    // Bounded fallback for very large changed regions
    truncated = true;
    const capA = Math.min(midA.length, MAX_LCS_LINES);
    const capB = Math.min(midB.length, MAX_LCS_LINES);
    for (let i = 0; i < capA; i++) {
      lines.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
      removedCount++;
    }
    for (let j = 0; j < capB; j++) {
      lines.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
      addedCount++;
    }
  }

  for (let s = 0; s < suffix; s++) {
    const oldIdx = a.length - suffix + s;
    const newIdx = b.length - suffix + s;
    lines.push({ kind: "same", oldLine: oldIdx + 1, newLine: newIdx + 1, text: a[oldIdx] });
  }

  const unchangedCount = lines.length - addedCount - removedCount;
  return {
    lines,
    addedCount,
    removedCount,
    unchangedCount,
    identical: addedCount === 0 && removedCount === 0,
    truncated,
  };
}

/** Collapse long unchanged hunks so judges focus immediately on what changed between attempts. */
export type DiffDisplayEntry =
  | { kind: "line"; line: DiffLine }
  | { kind: "collapsed"; hiddenCount: number };

export function compactDiffLines(lines: readonly DiffLine[], contextRadius = 3): DiffDisplayEntry[] {
  const changedIdx: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind !== "same") changedIdx.push(i);
  }
  if (changedIdx.length === 0) {
    return lines.slice(0, 12).map((line) => ({ kind: "line", line }));
  }

  const keep = new Uint8Array(lines.length);
  for (const idx of changedIdx) {
    const start = Math.max(0, idx - contextRadius);
    const end = Math.min(lines.length - 1, idx + contextRadius);
    for (let k = start; k <= end; k++) keep[k] = 1;
  }

  const out: DiffDisplayEntry[] = [];
  let hidden = 0;
  for (let i = 0; i < lines.length; i++) {
    if (keep[i]) {
      if (hidden > 0) {
        out.push({ kind: "collapsed", hiddenCount: hidden });
        hidden = 0;
      }
      out.push({ kind: "line", line: lines[i] });
    } else {
      hidden++;
    }
  }
  if (hidden > 0) {
    out.push({ kind: "collapsed", hiddenCount: hidden });
  }
  return out;
}

export type SubmissionSummaryLike = {
  id: string;
  teamId?: string | null;
  teamName: string;
  problemLetter: string;
  time?: string | null;
  contestTime: string;
  verdict: string;
};

const DIGITS_ONLY_RE = /^\d+$/;

function parseNumericId(id: string): number | null {
  return DIGITS_ONLY_RE.test(id) ? Number(id) : null;
}

/**
 * Find the immediately preceding submission by the same team on the same problem.
 */
export function findPreviousTeamSubmission<T extends SubmissionSummaryLike>(
  submissions: readonly T[],
  current: T,
): T | null {
  if (!current.problemLetter || current.problemLetter === "?") return null;
  const currentMs = current.time ? Date.parse(current.time) : Number.NaN;
  const currentNumId = parseNumericId(current.id);

  const sameTeamAndProblem = submissions.filter((s) => {
    if (s.id === current.id) return false;
    if (s.problemLetter !== current.problemLetter) return false;
    if (current.teamId && s.teamId) return s.teamId === current.teamId;
    return s.teamName === current.teamName;
  });

  const earlier = sameTeamAndProblem.filter((s) => {
    const ms = s.time ? Date.parse(s.time) : Number.NaN;
    if (Number.isFinite(ms) && Number.isFinite(currentMs) && ms !== currentMs) {
      return ms < currentMs;
    }
    const numId = parseNumericId(s.id);
    if (numId !== null && currentNumId !== null) {
      return numId < currentNumId;
    }
    return s.id.localeCompare(current.id, undefined, { numeric: true }) < 0;
  });

  if (earlier.length === 0) return null;
  earlier.sort((a, b) => {
    const bMs = b.time ? Date.parse(b.time) : 0;
    const aMs = a.time ? Date.parse(a.time) : 0;
    const msDiff = (Number.isFinite(bMs) ? bMs : 0) - (Number.isFinite(aMs) ? aMs : 0);
    if (msDiff !== 0) return msDiff;
    const bNum = parseNumericId(b.id);
    const aNum = parseNumericId(a.id);
    if (bNum !== null && aNum !== null) return bNum - aNum;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });
  return earlier[0] ?? null;
}

export type ClarThreadLike = {
  id: string;
  kind: "question" | "broadcast" | "direct";
  problemLetter: string | null;
  text: string;
  time: string;
  replies: Array<{ id: string; text: string; time: string; isBroadcast: boolean }>;
};

export type ReusableJudgeAnswer = {
  text: string;
  isBroadcast: boolean;
  sourceCount: number;
  latestTime: string;
};

/**
 * Collect distinct judge answers previously sent on the same problem (or general)
 * so judges can reuse an exact answer in 1 click when multiple teams ask the same question.
 * Excludes proactive private 1-to-1 direct messages (`kind === "direct"`) to avoid
 * leaking team-specific messages across teams, and skips built-in preset strings.
 */
export function collectPreviousAnswersForProblem(
  threads: readonly ClarThreadLike[],
  problemLetter: string | null,
  excludeThreadId?: string | null,
  options?: { limit?: number; excludeTexts?: readonly string[] },
): ReusableJudgeAnswer[] {
  const limit = options?.limit ?? 8;
  const excludedNorm = new Set(
    (options?.excludeTexts ?? []).map((t) => t.trim().toLowerCase().replace(/\s+/g, " ")),
  );
  const byNorm = new Map<string, ReusableJudgeAnswer>();

  const record = (rawText: string, isBroadcast: boolean, time: string) => {
    const text = rawText.trim();
    if (text.length < 2) return;
    const norm = text.toLowerCase().replace(/\s+/g, " ");
    if (excludedNorm.has(norm)) return;
    const existing = byNorm.get(norm);
    if (existing) {
      existing.sourceCount++;
      existing.isBroadcast = existing.isBroadcast || isBroadcast;
      if ((Date.parse(time) || 0) > (Date.parse(existing.latestTime) || 0)) {
        existing.latestTime = time;
        existing.text = text;
      }
    } else {
      byNorm.set(norm, { text, isBroadcast, sourceCount: 1, latestTime: time });
    }
  };

  for (const t of threads) {
    if (excludeThreadId && t.id === excludeThreadId) continue;
    if ((t.problemLetter ?? null) !== (problemLetter ?? null)) continue;
    // Never surface proactive private 1-to-1 messages sent to a specific team
    if (t.kind === "direct") continue;
    if (t.kind === "broadcast") {
      record(t.text, true, t.time);
    }
    for (const r of t.replies) {
      record(r.text, r.isBroadcast, r.time);
    }
  }

  return Array.from(byNorm.values())
    .sort((a, b) => {
      if (a.isBroadcast !== b.isBroadcast) return a.isBroadcast ? -1 : 1;
      if (b.sourceCount !== a.sourceCount) return b.sourceCount - a.sourceCount;
      return (Date.parse(b.latestTime) || 0) - (Date.parse(a.latestTime) || 0);
    })
    .slice(0, limit);
}

export type ProblemQueueCount = {
  key: string; // problem letter or "GENERAL"
  total: number;
  needsAction: number;
};

/** Summarize total & needs-action counts per problem letter (plus General clarifications). */
export function computeProblemQueueCounts(
  items: ReadonlyArray<{ problemLetter: string | null; needsAction: boolean }>,
  problemLetters: readonly string[],
): ProblemQueueCount[] {
  const map = new Map<string, ProblemQueueCount>();
  for (const letter of problemLetters) {
    map.set(letter, { key: letter, total: 0, needsAction: 0 });
  }
  const general: ProblemQueueCount = { key: "GENERAL", total: 0, needsAction: 0 };

  for (const item of items) {
    if (!item.problemLetter) {
      general.total++;
      if (item.needsAction) general.needsAction++;
      continue;
    }
    let entry = map.get(item.problemLetter);
    if (!entry) {
      entry = { key: item.problemLetter, total: 0, needsAction: 0 };
      map.set(item.problemLetter, entry);
    }
    entry.total++;
    if (item.needsAction) entry.needsAction++;
  }

  const ordered = Array.from(map.values());
  if (general.total > 0) ordered.push(general);
  return ordered;
}
