// Browser-safe Live AC Ticker helpers for the ICPC Projector Scoreboard.

export type TickerProblemInput = {
  letter: string;
  balloonColor: string;
};

export type TickerCellInput = {
  letter: string;
  solved: boolean;
  time: number | null;
  firstToSolve: boolean;
};

export type TickerRowInput = {
  teamId: string;
  teamName: string;
  problems: readonly TickerCellInput[];
};

export type LiveAcTickerItem = {
  key: string;
  teamId: string;
  teamName: string;
  letter: string;
  balloonColor: string;
  time: number;
  firstToSolve: boolean;
  isNew: boolean;
};

/**
 * Extract the most recent solved problems across the scoreboard for the Live AC Ticker,
 * sorted newest-minute first (then first-to-solve, then team name).
 */
export function extractRecentSolves(
  rows: readonly TickerRowInput[],
  problems: readonly TickerProblemInput[],
  freshKeys: ReadonlySet<string> = new Set(),
  limit = 14,
): LiveAcTickerItem[] {
  const colorByLetter = new Map(problems.map((p) => [p.letter, p.balloonColor]));
  const items: LiveAcTickerItem[] = [];

  for (const row of rows) {
    for (const cell of row.problems) {
      if (!cell.solved || cell.time === null) continue;
      const key = `${row.teamId}:${cell.letter}`;
      items.push({
        key,
        teamId: row.teamId,
        teamName: row.teamName,
        letter: cell.letter,
        balloonColor: colorByLetter.get(cell.letter) ?? "#22C55E",
        time: cell.time,
        firstToSolve: cell.firstToSolve,
        isNew: freshKeys.has(key),
      });
    }
  }

  items.sort((a, b) => {
    if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
    if (b.time !== a.time) return b.time - a.time;
    if (a.firstToSolve !== b.firstToSolve) return a.firstToSolve ? -1 : 1;
    if (a.letter !== b.letter) return a.letter.localeCompare(b.letter);
    return a.teamName.localeCompare(b.teamName);
  });

  return items.slice(0, Math.max(0, limit));
}

/**
 * Compare a previous set of known solved keys (`teamId:letter`) against the latest scoreboard
 * rows and return newly arrived solve keys.
 */
export function detectNewScoreboardSolves(
  knownSolvedKeys: ReadonlySet<string>,
  nextRows: readonly TickerRowInput[],
): string[] {
  const fresh: string[] = [];
  for (const row of nextRows) {
    for (const cell of row.problems) {
      if (!cell.solved || cell.time === null) continue;
      const key = `${row.teamId}:${cell.letter}`;
      if (!knownSolvedKeys.has(key)) {
        fresh.push(key);
      }
    }
  }
  return fresh;
}
