// Pure ICPC Closing-Ceremony Resolver state machine, synthetic freeze helper,
// medal awards calculator, and rehearsal demo generator.

import type { IcpcCeremonyConfig, SpecialPrizeAccent } from "./icpc-ceremony";

export type ResolverProblem = {
  id: string;
  letter: string;
  title?: string;
  balloonColor: string;
};

export type ResolverCellInput = {
  letter: string;
  solved: boolean;
  attempts: number;
  pending: number;
  time: number | null;
  firstToSolve: boolean;
};

export type ResolverRowInput = {
  rank: number;
  teamId: string;
  teamName: string;
  affiliation: string | null;
  category?: "official" | "unofficial" | "guest";
  members?: string[];
  solved: number;
  penalty: number;
  problems: ResolverCellInput[];
};

export type ResolverRevealState =
  | "normal"
  | "pending"
  | "highlighting"
  | "revealed_ac"
  | "revealed_wa";

export type ResolverCell = ResolverCellInput & {
  revealState: ResolverRevealState;
};

export type ResolverRow = Omit<ResolverRowInput, "problems"> & {
  problems: ResolverCell[];
  finalized: boolean;
};

export type ResolverEvent =
  | {
      kind: "highlight";
      teamId: string;
      teamName: string;
      letter: string;
    }
  | {
      kind: "reveal";
      teamId: string;
      teamName: string;
      letter: string;
      solved: boolean;
      firstToSolve: boolean;
      oldRank: number;
      newRank: number;
      rankDelta: number;
    }
  | {
      kind: "finalize_team";
      teamId: string;
      teamName: string;
      category?: "official" | "unofficial" | "guest";
      finalRank: number;
    }
  | {
      kind: "done";
    };

export type ResolverPhase = "ready" | "highlighting" | "done";

export type ResolverState = {
  rows: ResolverRow[];
  focusIndex: number;
  phase: ResolverPhase;
  activeCellLetter: string | null;
  lastEvent: ResolverEvent | null;
  stepCount: number;
  pendingRemaining: number;
};

export type MedalConfig = {
  enabled: boolean;
  gold: number;
  silver: number;
  bronze: number;
};

export type MedalTier = "gold" | "silver" | "bronze" | null;

const PENALTY_PER_WRONG_MIN = 20;

export function sortAndRankRows<
  T extends { solved: number; penalty: number; teamName: string; rank: number; category?: "official" | "unofficial" | "guest" },
>(rows: readonly T[]): T[] {
  const sorted = [...rows].sort((a, b) => {
    if (b.solved !== a.solved) return b.solved - a.solved;
    if (a.penalty !== b.penalty) return a.penalty - b.penalty;
    return a.teamName.localeCompare(b.teamName);
  });

  let officialSeen = 0;
  let lastRank = 0;
  let lastSolved = -1;
  let lastPenalty = -1;
  return sorted.map((row) => {
    if (row.category && row.category !== "official") {
      return { ...row, rank: 0 };
    }
    officialSeen++;
    if (row.solved !== lastSolved || row.penalty !== lastPenalty) {
      lastRank = officialSeen;
      lastSolved = row.solved;
      lastPenalty = row.penalty;
    }
    return { ...row, rank: lastRank };
  });
}

function countPendingCells(rows: readonly ResolverRow[]): number {
  let count = 0;
  for (const r of rows) {
    for (const c of r.problems) {
      if (c.pending > 0 && !c.solved) count++;
    }
  }
  return count;
}

/**
 * Initialize the Resolver state from the frozen scoreboard snapshot.
 * Focus starts at the bottom-most row and walks upward to rank 1.
 */
export function createResolverState(frozenRows: readonly ResolverRowInput[]): ResolverState {
  const mapped: ResolverRow[] = frozenRows.map((row) => ({
    rank: row.rank,
    teamId: row.teamId,
    teamName: row.teamName,
    affiliation: row.affiliation,
    category: row.category,
    members: row.members,
    solved: row.solved,
    penalty: row.penalty,
    finalized: false,
    problems: row.problems.map((cell) => ({
      ...cell,
      revealState: !cell.solved && cell.pending > 0 ? "pending" : "normal",
    })),
  }));

  const ranked = sortAndRankRows(mapped);
  return {
    rows: ranked,
    focusIndex: ranked.length - 1,
    phase: ranked.length === 0 ? "done" : "ready",
    activeCellLetter: null,
    lastEvent: null,
    stepCount: 0,
    pendingRemaining: countPendingCells(ranked),
  };
}

/**
 * Advance the ICPC Resolver by one stage beat:
 *  1. If the focused team has a pending cell and we aren't highlighting it yet,
 *     highlight the leftmost pending cell (suspense beat).
 *  2. If we are highlighting that cell, reveal its true final outcome, recompute
 *     solved/penalty, re-sort standings, and emit a reveal event. If the team
 *     climbs up, focusIndex stays at the bottom slot so we continue bottom-up.
 *  3. If the focused team has no pending cells left, finalize it and move focusIndex up.
 */
export function stepResolver(
  state: ResolverState,
  finalRows: readonly ResolverRowInput[],
): ResolverState {
  if (state.phase === "done" || state.focusIndex < 0 || state.focusIndex >= state.rows.length) {
    return state.phase === "done"
      ? state
      : { ...state, phase: "done", activeCellLetter: null, lastEvent: { kind: "done" } };
  }

  const finalByTeam = new Map(finalRows.map((r) => [r.teamId, r]));
  const focusRow = state.rows[state.focusIndex];
  const pendingCell = focusRow.problems.find((c) => !c.solved && c.pending > 0);

  // Beat 1: Highlight the leftmost pending cell on the focused team
  if (pendingCell && state.phase !== "highlighting") {
    const nextRows = state.rows.map((row, idx) => {
      if (idx !== state.focusIndex) return row;
      return {
        ...row,
        problems: row.problems.map((c) =>
          c.letter === pendingCell.letter ? { ...c, revealState: "highlighting" as const } : c,
        ),
      };
    });
    return {
      ...state,
      rows: nextRows,
      phase: "highlighting",
      activeCellLetter: pendingCell.letter,
      lastEvent: {
        kind: "highlight",
        teamId: focusRow.teamId,
        teamName: focusRow.teamName,
        letter: pendingCell.letter,
      },
      stepCount: state.stepCount + 1,
    };
  }

  // Beat 2: Reveal the highlighted pending cell
  if (pendingCell && state.phase === "highlighting") {
    const targetLetter = state.activeCellLetter ?? pendingCell.letter;
    const finalTeam = finalByTeam.get(focusRow.teamId);
    const finalCell = finalTeam?.problems.find((c) => c.letter === targetLetter);

    const isSolved = Boolean(finalCell?.solved);
    const resolvedAttempts = finalCell ? finalCell.attempts : pendingCell.attempts + pendingCell.pending;
    const resolvedTime = finalCell ? finalCell.time : null;
    const resolvedFirst = Boolean(finalCell?.firstToSolve);

    const updatedProblems: ResolverCell[] = focusRow.problems.map((c) => {
      if (c.letter !== targetLetter) return c;
      return {
        ...c,
        solved: isSolved,
        attempts: resolvedAttempts,
        pending: 0,
        time: resolvedTime,
        firstToSolve: resolvedFirst,
        revealState: isSolved ? ("revealed_ac" as const) : ("revealed_wa" as const),
      };
    });

    const remainingForTeam = updatedProblems.filter((c) => !c.solved && c.pending > 0).length;

    let nextSolved = focusRow.solved + (isSolved ? 1 : 0);
    let nextPenalty = focusRow.penalty;
    if (isSolved && resolvedTime !== null) {
      nextPenalty += resolvedTime + PENALTY_PER_WRONG_MIN * Math.max(0, resolvedAttempts - 1);
    }

    // Snap to exact DOMjudge final totals once all pending cells for this team are revealed
    // (preserves custom penalty_time or admin penaltyAdjustmentMin with 100% accuracy).
    if (remainingForTeam === 0 && finalTeam) {
      nextSolved = finalTeam.solved;
      nextPenalty = finalTeam.penalty;
    }

    const oldRank = focusRow.rank;
    const updatedRows = state.rows.map((row, idx) =>
      idx === state.focusIndex
        ? { ...row, solved: nextSolved, penalty: nextPenalty, problems: updatedProblems }
        : row,
    );
    const ranked = sortAndRankRows(updatedRows);
    const newRow = ranked.find((r) => r.teamId === focusRow.teamId)!;
    const newRank = newRow.rank;
    const rankDelta = oldRank > 0 && newRank > 0 ? oldRank - newRank : 0;

    return {
      rows: ranked,
      focusIndex: state.focusIndex,
      phase: "ready",
      activeCellLetter: null,
      lastEvent: {
        kind: "reveal",
        teamId: focusRow.teamId,
        teamName: focusRow.teamName,
        letter: targetLetter,
        solved: isSolved,
        firstToSolve: resolvedFirst,
        oldRank,
        newRank,
        rankDelta,
      },
      stepCount: state.stepCount + 1,
      pendingRemaining: countPendingCells(ranked),
    };
  }

  // Beat 3: No pending cells left on focused team — finalize it and move upward
  const finalizedRows = state.rows.map((row, idx) =>
    idx === state.focusIndex ? { ...row, finalized: true } : row,
  );
  const nextFocus = state.focusIndex - 1;
  const isDone = nextFocus < 0;

  return {
    rows: finalizedRows,
    focusIndex: nextFocus,
    phase: isDone ? "done" : "ready",
    activeCellLetter: null,
    lastEvent: isDone
      ? { kind: "done" }
      : {
          kind: "finalize_team",
          teamId: focusRow.teamId,
          teamName: focusRow.teamName,
          category: focusRow.category,
          finalRank: focusRow.rank,
        },
    stepCount: state.stepCount + 1,
    pendingRemaining: countPendingCells(finalizedRows),
  };
}

/** Jump straight to fully revealed final standings. */
export function revealAllResolver(finalRows: readonly ResolverRowInput[]): ResolverState {
  const mapped: ResolverRow[] = finalRows.map((row) => ({
    rank: row.rank,
    teamId: row.teamId,
    teamName: row.teamName,
    affiliation: row.affiliation,
    category: row.category,
    members: row.members,
    solved: row.solved,
    penalty: row.penalty,
    finalized: true,
    problems: row.problems.map((cell) => ({
      ...cell,
      pending: 0,
      revealState: "normal",
    })),
  }));
  const ranked = sortAndRankRows(mapped);
  return {
    rows: ranked,
    focusIndex: -1,
    phase: "done",
    activeCellLetter: null,
    lastEvent: { kind: "done" },
    stepCount: 0,
    pendingRemaining: 0,
  };
}

/**
 * Synthesize a realistic frozen scoreboard from final standings when DOMjudge is already
 * unfrozen (or for stage rehearsal): any problem solved in the last `freezeMinutes` of the
 * contest becomes a pending `?1` cell, and team scores/ranks are recomputed.
 */
export function synthesizeFrozenRows(
  finalRows: readonly ResolverRowInput[],
  contestDurationMin: number,
  freezeMinutes: number,
): ResolverRowInput[] {
  if (!Number.isFinite(freezeMinutes) || freezeMinutes <= 0) {
    return sortAndRankRows(
      finalRows.map((row) => ({
        ...row,
        problems: row.problems.map((cell) => ({ ...cell })),
      })),
    );
  }
  const effectiveFreeze = Math.max(1, Math.min(contestDurationMin, freezeMinutes));
  const cutoffMin = Math.max(0, contestDurationMin - effectiveFreeze);

  const frozen = finalRows.map((row) => {
    let removedSolved = 0;
    let removedPenalty = 0;
    const problems = row.problems.map((cell) => {
      if (cell.solved && cell.time !== null && cell.time >= cutoffMin) {
        removedSolved += 1;
        removedPenalty += cell.time + PENALTY_PER_WRONG_MIN * Math.max(0, cell.attempts - 1);
        return {
          ...cell,
          solved: false,
          attempts: 0,
          pending: 1,
          time: null,
          firstToSolve: false,
        };
      }
      return { ...cell };
    });

    return {
      ...row,
      solved: Math.max(0, row.solved - removedSolved),
      penalty: Math.max(0, row.penalty - removedPenalty),
      problems,
    };
  });

  return sortAndRankRows(frozen);
}

/** Determine the medal tier for a given 1-based rank. */
export function medalForRank(rank: number, config: MedalConfig): MedalTier {
  if (!config.enabled || rank <= 0) return null;
  if (rank <= config.gold) return "gold";
  if (rank <= config.gold + config.silver) return "silver";
  if (rank <= config.gold + config.silver + config.bronze) return "bronze";
  return null;
}

/**
 * Deterministic rehearsal dataset (10 teams, 7 problems, rich last-hour freeze)
 * so organizers can test the Resolver on the hall projector before contest day.
 */
export function buildDemoResolverDataset(): {
  problems: ResolverProblem[];
  frozenRows: ResolverRowInput[];
  finalRows: ResolverRowInput[];
} {
  const problems: ResolverProblem[] = [
    { id: "p-a", letter: "A", title: "Warmup", balloonColor: "#EF4444" },
    { id: "p-b", letter: "B", title: "Binary Search", balloonColor: "#3B82F6" },
    { id: "p-c", letter: "C", title: "Coloring", balloonColor: "#22C55E" },
    { id: "p-d", letter: "D", title: "Dynamic Trees", balloonColor: "#FACC15" },
    { id: "p-e", letter: "E", title: "Euler Tour", balloonColor: "#A855F7" },
    { id: "p-f", letter: "F", title: "Flow Network", balloonColor: "#F97316" },
    { id: "p-g", letter: "G", title: "Geometry", balloonColor: "#EC4899" },
  ];

  const makeRow = (
    teamId: string,
    teamName: string,
    affiliation: string,
    cells: Array<Partial<ResolverCellInput> & { letter: string }>,
  ): ResolverRowInput => {
    const byLetter = new Map(cells.map((c) => [c.letter, c]));
    let solved = 0;
    let penalty = 0;
    const fullCells: ResolverCellInput[] = problems.map((p) => {
      const spec = byLetter.get(p.letter);
      const isSolved = Boolean(spec?.solved);
      const attempts = spec?.attempts ?? (isSolved ? 1 : 0);
      const time = spec?.time ?? null;
      if (isSolved && time !== null) {
        solved++;
        penalty += time + PENALTY_PER_WRONG_MIN * Math.max(0, attempts - 1);
      }
      return {
        letter: p.letter,
        solved: isSolved,
        attempts,
        pending: spec?.pending ?? 0,
        time,
        firstToSolve: Boolean(spec?.firstToSolve),
      };
    });
    return { rank: 0, teamId, teamName, affiliation, solved, penalty, problems: fullCells };
  };

  const finalRows = sortAndRankRows([
    makeRow("t1", "PSUT_SegTree_Enjoyers", "PSUT", [
      { letter: "A", solved: true, attempts: 1, time: 11, firstToSolve: true },
      { letter: "B", solved: true, attempts: 1, time: 34 },
      { letter: "C", solved: true, attempts: 2, time: 78 },
      { letter: "D", solved: true, attempts: 1, time: 145 },
      { letter: "E", solved: true, attempts: 2, time: 255, firstToSolve: true },
      { letter: "F", solved: true, attempts: 1, time: 286, firstToSolve: true },
    ]),
    makeRow("t2", "Amman_Overflow", "PSUT", [
      { letter: "A", solved: true, attempts: 1, time: 14 },
      { letter: "B", solved: true, attempts: 1, time: 29, firstToSolve: true },
      { letter: "C", solved: true, attempts: 1, time: 65, firstToSolve: true },
      { letter: "D", solved: true, attempts: 2, time: 162 },
      { letter: "E", solved: true, attempts: 1, time: 268 },
      { letter: "F", solved: false, attempts: 3 },
    ]),
    makeRow("t3", "Byte_Me_Maybe", "JU", [
      { letter: "A", solved: true, attempts: 1, time: 16 },
      { letter: "B", solved: true, attempts: 2, time: 51 },
      { letter: "C", solved: true, attempts: 1, time: 98 },
      { letter: "D", solved: true, attempts: 1, time: 132, firstToSolve: true },
      { letter: "E", solved: true, attempts: 3, time: 279 },
    ]),
    makeRow("t4", "TLE_On_Test_1", "PSUT", [
      { letter: "A", solved: true, attempts: 1, time: 19 },
      { letter: "B", solved: true, attempts: 1, time: 46 },
      { letter: "C", solved: true, attempts: 2, time: 112 },
      { letter: "D", solved: true, attempts: 2, time: 248 },
      { letter: "F", solved: false, attempts: 2 },
    ]),
    makeRow("t5", "NullPointer_Nomads", "JUST", [
      { letter: "A", solved: true, attempts: 1, time: 22 },
      { letter: "B", solved: true, attempts: 2, time: 67 },
      { letter: "C", solved: true, attempts: 1, time: 121 },
      { letter: "D", solved: true, attempts: 1, time: 271 },
    ]),
    makeRow("t6", "AC_In_My_Head", "PSUT", [
      { letter: "A", solved: true, attempts: 1, time: 18 },
      { letter: "B", solved: true, attempts: 1, time: 54 },
      { letter: "C", solved: true, attempts: 3, time: 252 },
      { letter: "D", solved: false, attempts: 2 },
    ]),
    makeRow("t7", "Bitmask_Bandits", "HTU", [
      { letter: "A", solved: true, attempts: 2, time: 31 },
      { letter: "B", solved: true, attempts: 1, time: 89 },
      { letter: "C", solved: true, attempts: 1, time: 263 },
    ]),
    makeRow("t8", "Runtime_Rascals", "PSUT", [
      { letter: "A", solved: true, attempts: 1, time: 25 },
      { letter: "B", solved: true, attempts: 3, time: 141 },
      { letter: "C", solved: false, attempts: 4 },
    ]),
  ]);

  // Freeze last 60 minutes of a 300-minute contest, plus add a few frozen WA attempts for drama
  const frozenBase = synthesizeFrozenRows(finalRows, 300, 60);
  const frozenRows = frozenBase.map((row) => {
    if (row.teamId === "t2") {
      return {
        ...row,
        problems: row.problems.map((c) => (c.letter === "F" ? { ...c, pending: 2, attempts: 1 } : c)),
      };
    }
    if (row.teamId === "t8") {
      return {
        ...row,
        problems: row.problems.map((c) => (c.letter === "C" ? { ...c, pending: 2, attempts: 2 } : c)),
      };
    }
    return row;
  });

  return { problems, frozenRows, finalRows };
}

export type ResolverTeamMeta = {
  id: string;
  name: string;
  affiliation: string | null;
  category: "official" | "unofficial" | "guest";
  domjudgeTeamId: string | null;
  penaltyAdjustmentMin: number;
  isDisqualified: boolean;
  members?: string[];
};

export type ResolverProblemMeta = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  domjudgeProblemId: string | null;
};

export type DomjudgeScoreboardRowLike = {
  rank: number;
  team_id: string;
  score: { num_solved: number; total_time: number };
  problems: Array<{
    problem_id: string;
    num_judged: number;
    num_pending: number;
    solved: boolean;
    time?: number;
    first_to_solve?: boolean;
  }>;
};

/**
 * Map DOMjudge CLICS scoreboard rows into ResolverRowInput, strictly scoped to teams
 * registered in THIS contest (ignoring DOMjudge teams from other contests / built-in
 * teams and disqualified teams).
 */
export function mapContestScoreboardRows(
  boardRows: readonly DomjudgeScoreboardRowLike[],
  problems: readonly ResolverProblemMeta[],
  teamByDjId: ReadonlyMap<string, ResolverTeamMeta>,
): ResolverRowInput[] {
  const rows: ResolverRowInput[] = [];

  for (const r of boardRows) {
    const team = teamByDjId.get(r.team_id);
    if (!team || team.isDisqualified) continue;
    const byDjProbId = new Map(r.problems.map((p) => [p.problem_id, p]));
    const adj = team.penaltyAdjustmentMin ?? 0;

    rows.push({
      rank: r.rank,
      teamId: team.id,
      teamName: team.name,
      affiliation: team.affiliation,
      category: team.category,
      members: team.members,
      solved: r.score.num_solved,
      penalty: Math.max(0, r.score.total_time + adj),
      problems: problems.map((prob) => {
        const cell = prob.domjudgeProblemId ? byDjProbId.get(prob.domjudgeProblemId) : undefined;
        return {
          letter: prob.letter,
          solved: Boolean(cell?.solved),
          attempts: cell?.num_judged ?? 0,
          pending: cell?.num_pending ?? 0,
          time: cell?.time ?? null,
          firstToSolve: Boolean(cell?.first_to_solve),
        };
      }),
    });
  }

  return sortAndRankRows(rows);
}

export type CeremonySlide =
  | {
      id: string;
      kind: "special_prize";
      title: string;
      subtitle: string | null;
      accent: SpecialPrizeAccent;
      winnerTeamId: string | null;
      winnerName: string;
      affiliation: string | null;
      members: string[];
      detail: string | null;
      balloonColor: string | null;
      problemLetter: string | null;
    }
  | {
      id: string;
      kind: "medal";
      tier: "gold" | "silver" | "bronze";
      rank: number;
      isChampion: boolean;
      teamId: string;
      teamName: string;
      affiliation: string | null;
      members: string[];
      solved: number;
      penalty: number;
    };

export type CeremonyTeamLookup = {
  id: string;
  name: string;
  affiliation: string | null;
  members?: string[];
};

/**
 * Build the ordered closing-ceremony award slideshow:
 *  1. One dedicated slide per resolved Special Prize (First Blood, First-to-Solve, Custom).
 *  2. One dedicated slide per medalist, ordered bottom-up (Bronze -> Silver -> Gold -> #1 Champion).
 */
export function buildCeremonySlides(
  finalRows: readonly ResolverRowInput[],
  problems: readonly ResolverProblem[],
  ceremony: IcpcCeremonyConfig,
  contestTeams: readonly CeremonyTeamLookup[] = [],
): CeremonySlide[] {
  const ranked = sortAndRankRows(finalRows);
  const officialRanked = ranked.filter((r) => !r.category || r.category === "official");
  const slides: CeremonySlide[] = [];
  const rowByTeamId = new Map(ranked.map((r) => [r.teamId, r]));
  const teamLookupById = new Map(contestTeams.map((t) => [t.id, t]));
  const problemByLetter = new Map(problems.map((p) => [p.letter.toUpperCase(), p]));

  if (ceremony.showSpecialPrizeSlides) {
    for (const prize of ceremony.specialPrizes) {
      if (prize.kind === "first_blood") {
        let best: {
          row: ResolverRowInput;
          letter: string;
          time: number;
          firstToSolve: boolean;
        } | null = null;
        for (const row of officialRanked) {
          for (const cell of row.problems) {
            if (!cell.solved || cell.time === null) continue;
            if (
              !best ||
              cell.time < best.time ||
              (cell.time === best.time && cell.firstToSolve && !best.firstToSolve)
            ) {
              best = { row, letter: cell.letter, time: cell.time, firstToSolve: cell.firstToSolve };
            }
          }
        }
        if (!best) continue;
        const prob = problemByLetter.get(best.letter.toUpperCase());
        slides.push({
          id: `prize:${prize.id}`,
          kind: "special_prize",
          title: prize.title,
          subtitle: prize.subtitle,
          accent: prize.accent,
          winnerTeamId: best.row.teamId,
          winnerName: best.row.teamName,
          affiliation: best.row.affiliation,
          members: best.row.members ?? [],
          detail: `Problem ${best.letter}${prob?.title ? ` (${prob.title})` : ""} · solved at ${best.time}m`,
          balloonColor: prob?.balloonColor ?? null,
          problemLetter: best.letter,
        });
      } else if (prize.kind === "first_to_solve") {
        const targetLetter = prize.problemLetter?.toUpperCase() ?? "";
        if (!targetLetter) continue;
        const prob = problemByLetter.get(targetLetter);
        let winner: { row: ResolverRowInput; time: number | null } | null = null;
        for (const row of officialRanked) {
          const cell = row.problems.find((c) => c.letter.toUpperCase() === targetLetter && c.solved);
          if (!cell) continue;
          if (cell.firstToSolve) {
            winner = { row, time: cell.time };
            break;
          }
          if (
            !winner ||
            (cell.time !== null && (winner.time === null || cell.time < winner.time))
          ) {
            winner = { row, time: cell.time };
          }
        }
        if (!winner) continue;
        slides.push({
          id: `prize:${prize.id}`,
          kind: "special_prize",
          title: prize.title,
          subtitle: prize.subtitle,
          accent: prize.accent,
          winnerTeamId: winner.row.teamId,
          winnerName: winner.row.teamName,
          affiliation: winner.row.affiliation,
          members: winner.row.members ?? [],
          detail: `Problem ${targetLetter}${prob?.title ? ` (${prob.title})` : ""}${winner.time !== null ? ` · ${winner.time}m` : ""}`,
          balloonColor: prob?.balloonColor ?? null,
          problemLetter: targetLetter,
        });
      } else {
        const rowMatch = prize.teamId ? rowByTeamId.get(prize.teamId) : undefined;
        const teamMatch = prize.teamId ? teamLookupById.get(prize.teamId) : undefined;
        const winnerName =
          rowMatch?.teamName ?? teamMatch?.name ?? prize.winnerName?.trim() ?? "";
        if (!winnerName) continue;
        slides.push({
          id: `prize:${prize.id}`,
          kind: "special_prize",
          title: prize.title,
          subtitle: prize.subtitle,
          accent: prize.accent,
          winnerTeamId: rowMatch?.teamId ?? teamMatch?.id ?? null,
          winnerName,
          affiliation: rowMatch?.affiliation ?? teamMatch?.affiliation ?? null,
          members: rowMatch?.members ?? teamMatch?.members ?? [],
          detail: rowMatch
            ? `${rowMatch.rank > 0 ? `Rank #${rowMatch.rank}` : rowMatch.category === "guest" ? "Guest" : "Unofficial"} · ${rowMatch.solved} solved · ${rowMatch.penalty} penalty`
            : null,
          balloonColor: null,
          problemLetter: null,
        });
      }
    }
  }

  if (ceremony.medals.enabled && ceremony.showMedalSlides) {
    const medalRows: Array<{ row: ResolverRowInput; tier: "gold" | "silver" | "bronze" }> = [];
    for (const row of officialRanked) {
      const tier = medalForRank(row.rank, ceremony.medals);
      if (tier) medalRows.push({ row, tier });
    }
    // Present medalists bottom-up so #1 Champion is the grand finale!
    for (let i = medalRows.length - 1; i >= 0; i--) {
      const { row, tier } = medalRows[i];
      slides.push({
        id: `medal:${row.teamId}`,
        kind: "medal",
        tier,
        rank: row.rank,
        isChampion: row.rank === 1,
        teamId: row.teamId,
        teamName: row.teamName,
        affiliation: row.affiliation,
        members: row.members ?? [],
        solved: row.solved,
        penalty: row.penalty,
      });
    }
  }

  return slides;
}

/**
 * Return all ceremony slides (special prizes first, then medal) belonging to a team
 * so the Resolver can present them live the moment that team locks during resolution.
 */
export function slidesForTeam(
  slides: readonly CeremonySlide[],
  teamId: string,
): CeremonySlide[] {
  return slides.filter((s) =>
    s.kind === "medal" ? s.teamId === teamId : s.winnerTeamId === teamId,
  );
}

