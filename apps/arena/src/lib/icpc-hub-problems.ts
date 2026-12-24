// Pure rules for the ICPC Contest Hub problem list:
// freeze-safe solve count aggregation, layout/sort persistence parsers,
// status filtering, deterministic sorting, and per-problem clarification counts.

import type { IcpcBalloonStatus, IcpcProblemVerdict } from "@pxl/ide-protocol/icpc";

export type ProblemLayoutMode = "vertical" | "cards" | "split";
export type ProblemSortMode = "letter" | "solves_desc" | "solves_asc" | "unsolved_first";
export type ProblemFilterMode = "all" | "unsolved" | "attempted" | "solved";
export type ProblemPersonalVerdict = IcpcProblemVerdict;
export type ProblemBalloonStatus = IcpcBalloonStatus;

export type ProblemSolveStats = {
  solvedCount: number;
  attemptedCount: number;
};

export type ScoreboardRowLike = {
  problems: ReadonlyArray<{
    letter: string;
    solved: boolean;
    attempts: number;
    pending: number;
  }>;
};

export type SortableHubProblem = {
  id: string;
  letter: string;
  title: string;
  solvedCount?: number | null;
  attemptedCount?: number | null;
};

export type ClarLike = {
  fromJudge: boolean;
  isBroadcast: boolean;
  problemLetter: string | null;
};

/**
 * Aggregate per-problem solve and attempt counts strictly from already-computed
 * scoreboard rows (so freeze cutoffs, hybrid manual reviews, disqualifications,
 * and contest end boundaries are 100% identical to the official Scoreboard tab).
 */
export function computeProblemSolveStats(
  rows: ReadonlyArray<ScoreboardRowLike>,
  problems: ReadonlyArray<{ id: string; letter: string }>,
): Record<string, ProblemSolveStats> {
  const byLetter = new Map<string, ProblemSolveStats>();
  for (const p of problems) {
    byLetter.set(p.letter, { solvedCount: 0, attemptedCount: 0 });
  }

  for (const row of rows) {
    for (const cell of row.problems) {
      const bucket = byLetter.get(cell.letter);
      if (!bucket) continue;
      if (cell.solved) bucket.solvedCount += 1;
      if (cell.solved || cell.attempts > 0 || cell.pending > 0) {
        bucket.attemptedCount += 1;
      }
    }
  }

  const out: Record<string, ProblemSolveStats> = {};
  for (const p of problems) {
    out[p.id] = byLetter.get(p.letter) ?? { solvedCount: 0, attemptedCount: 0 };
  }
  return out;
}

/**
 * Enforce contest access rules on sort selection: when overall solve counts are
 * unavailable or disabled (e.g., `allowScoreboard === false`), never sort by
 * solve counts — fall back cleanly to problem letter order.
 */
export function effectiveProblemSort(
  requested: ProblemSortMode,
  allowSolveCounts: boolean,
): ProblemSortMode {
  if (!allowSolveCounts && (requested === "solves_desc" || requested === "solves_asc")) {
    return "letter";
  }
  return requested;
}

function compareLetters(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function unsolvedPriority(verdict: ProblemPersonalVerdict | undefined): number {
  if (verdict === "PENDING") return 0;
  if (verdict === "ATTEMPTED") return 1;
  if (verdict === "AC") return 3;
  return 2;
}

/**
 * Filter and deterministically sort hub problems without mutating the input array.
 * Solve-count sorts tie-break by letter ascending and respect `allowSolveCounts`
 * so frozen or hidden scoreboards never leak hidden information.
 */
export function filterAndSortHubProblems<T extends SortableHubProblem>(
  problems: ReadonlyArray<T>,
  opts: {
    verdicts: Readonly<Record<string, ProblemPersonalVerdict | undefined>>;
    filter: ProblemFilterMode;
    sort: ProblemSortMode;
    allowSolveCounts: boolean;
    query?: string;
  },
): T[] {
  const q = opts.query?.trim().toLowerCase() ?? "";

  const filtered = problems.filter((p) => {
    const status = opts.verdicts[p.id];
    if (opts.filter === "solved" && status !== "AC") return false;
    if (opts.filter === "unsolved" && status === "AC") return false;
    if (opts.filter === "attempted" && status !== "ATTEMPTED" && status !== "PENDING") return false;
    if (q) {
      const hay = `${p.letter} ${p.title}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const activeSort = effectiveProblemSort(opts.sort, opts.allowSolveCounts);
  const sorted = [...filtered];

  sorted.sort((a, b) => {
    if (activeSort === "solves_desc") {
      const diff = (b.solvedCount ?? 0) - (a.solvedCount ?? 0);
      return diff !== 0 ? diff : compareLetters(a.letter, b.letter);
    }
    if (activeSort === "solves_asc") {
      const diff = (a.solvedCount ?? 0) - (b.solvedCount ?? 0);
      return diff !== 0 ? diff : compareLetters(a.letter, b.letter);
    }
    if (activeSort === "unsolved_first") {
      const diff = unsolvedPriority(opts.verdicts[a.id]) - unsolvedPriority(opts.verdicts[b.id]);
      return diff !== 0 ? diff : compareLetters(a.letter, b.letter);
    }
    return compareLetters(a.letter, b.letter);
  });

  return sorted;
}

/** Count judge broadcast clarifications tagged with each problem letter. */
export function countProblemClarBroadcasts(
  clars: ReadonlyArray<ClarLike>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const c of clars) {
    if (!c.fromJudge || !c.isBroadcast || !c.problemLetter) continue;
    const key = c.problemLetter.toUpperCase();
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function parseProblemLayout(raw: string | null | undefined): ProblemLayoutMode {
  if (raw === "vertical" || raw === "cards" || raw === "split") return raw;
  return "vertical";
}

export function parseProblemSort(raw: string | null | undefined): ProblemSortMode {
  if (raw === "letter" || raw === "solves_desc" || raw === "solves_asc" || raw === "unsolved_first") {
    return raw;
  }
  return "letter";
}
