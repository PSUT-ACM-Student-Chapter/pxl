// Pure tournament algorithms (no DB or network): URL parsing for CF/Gym/Group
// problems, auto-seeding by CF rating, Knockout bracket generation with byes,
// Swiss pairing + Buchholz standings, and adaptive Easy/Medium/Hard matching.

export type TournamentFormat = "knockout" | "swiss";
export type TournamentDifficulty = "easy" | "medium" | "hard";

export type ParsedTournamentProblem = {
  problemKey: string;
  contestId: number;
  problemIndex: string;
  problemUrl: string;
  groupCode: string | null;
  isGym: boolean;
};

/**
 * Parse a Codeforces problemset, contest, public Gym, or private Group/Polygon
 * mashup URL (or short key like "1950C" / "104114-K") into normalized fields.
 */
export function parseTournamentProblemInput(raw: string): ParsedTournamentProblem | null {
  const s = raw.trim();
  if (!s) return null;

  // Private CF Group / Polygon mashup:
  // https://codeforces.com/group/<groupCode>/contest/<contestId>/problem/<index>
  const groupMatch =
    /^(?:https?:\/\/)?(?:[\w-]+\.)?codeforces\.com\/group\/([A-Za-z0-9_-]+)\/contest\/(\d+)\/problem\/([A-Za-z]\d?)(?:[/?#].*)?$/i.exec(s);
  if (groupMatch) {
    const groupCode = groupMatch[1];
    const contestId = Number(groupMatch[2]);
    const problemIndex = groupMatch[3].toUpperCase();
    return {
      problemKey: `${contestId}-${problemIndex}`,
      contestId,
      problemIndex,
      problemUrl: `https://codeforces.com/group/${groupCode}/contest/${contestId}/problem/${problemIndex}`,
      groupCode,
      isGym: true,
    };
  }

  // Standard CF problemset / contest / public gym URL:
  const linkMatch =
    /^(?:https?:\/\/)?(?:[\w-]+\.)?codeforces\.com\/(problemset\/problem|contest|gym)\/(\d+)(?:\/problem)?\/([A-Za-z]\d?)(?:[/?#].*)?$/i.exec(s);
  if (linkMatch) {
    const kind = linkMatch[1].toLowerCase();
    const contestId = Number(linkMatch[2]);
    const problemIndex = linkMatch[3].toUpperCase();
    const isGym = kind === "gym" || contestId >= 100000;
    const problemUrl = isGym
      ? `https://codeforces.com/gym/${contestId}/problem/${problemIndex}`
      : `https://codeforces.com/problemset/problem/${contestId}/${problemIndex}`;
    return {
      problemKey: `${contestId}-${problemIndex}`,
      contestId,
      problemIndex,
      problemUrl,
      groupCode: null,
      isGym,
    };
  }

  // Short ID: "1950C", "1950-C", "104114K", "104114-K"
  const shortMatch = /^(\d+)[-\s/]?([A-Za-z]\d?)$/.exec(s);
  if (shortMatch) {
    const contestId = Number(shortMatch[1]);
    const problemIndex = shortMatch[2].toUpperCase();
    const isGym = contestId >= 100000;
    const problemUrl = isGym
      ? `https://codeforces.com/gym/${contestId}/problem/${problemIndex}`
      : `https://codeforces.com/problemset/problem/${contestId}/${problemIndex}`;
    return {
      problemKey: `${contestId}-${problemIndex}`,
      contestId,
      problemIndex,
      problemUrl,
      groupCode: null,
      isGym,
    };
  }

  return null;
}

export type SeedCandidate = {
  userId: string;
  rating: number | null;
  registeredAt: Date;
};

export type SeededPlayer = SeedCandidate & { seed: number; effectiveRating: number };

/** Auto-seed players by Codeforces rating descending (unrated at bottom), ties by earlier registration. */
export function seedPlayers(players: SeedCandidate[]): SeededPlayer[] {
  return [...players]
    .sort((a, b) => {
      const ra = a.rating ?? 0;
      const rb = b.rating ?? 0;
      if (rb !== ra) return rb - ra;
      return a.registeredAt.getTime() - b.registeredAt.getTime();
    })
    .map((p, i) => ({ ...p, seed: i + 1, effectiveRating: p.rating ?? 0 }));
}

/** Next power of 2 >= n (clamped to at least 2, up to 32). */
export function bracketSizeFor(playerCount: number): number {
  let size = 2;
  while (size < playerCount && size < 32) size *= 2;
  return size;
}

/**
 * Standard tournament seeding order so Seed #1 and #2 can only meet in the Final,
 * #1-#4 in the Semifinals, etc.
 * Examples:
 * - 4  → [1, 4, 2, 3]
 * - 8  → [1, 8, 4, 5, 2, 7, 3, 6]
 * - 16 → [1, 16, 8, 9, 4, 13, 5, 12, 2, 15, 7, 10, 3, 14, 6, 11]
 */
export function knockoutSeedOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const nextSize = order.length * 2;
    const next: number[] = [];
    for (const seed of order) {
      next.push(seed, nextSize + 1 - seed);
    }
    order = next;
  }
  return order;
}

export type GeneratedKnockoutMatch = {
  round: number;
  slot: number;
  playerAId: string | null;
  playerBId: string | null;
  winnerId: string | null;
  status: "pending" | "scheduled" | "bye";
  nextRound: number | null;
  nextSlotIndex: number | null;
  nextSide: "a" | "b" | null;
};

/**
 * Build the entire single-elimination Knockout bracket tree for `seeded` players.
 * Top seeds receive Round 1 byes when player count is not a power of 2, and
 * those bye winners are immediately placed into their Round 2 slots.
 */
export function buildKnockoutBracket(seeded: SeededPlayer[]): {
  bracketSize: number;
  totalRounds: number;
  matches: GeneratedKnockoutMatch[];
} {
  const bracketSize = bracketSizeFor(seeded.length);
  const totalRounds = Math.round(Math.log2(bracketSize));
  const seedOrder = knockoutSeedOrder(bracketSize);
  const bySeed = new Map(seeded.map((p) => [p.seed, p.userId]));

  // Create empty grid for all rounds.
  const grid: GeneratedKnockoutMatch[][] = [];
  for (let r = 1; r <= totalRounds; r++) {
    const count = bracketSize / 2 ** r;
    const roundMatches: GeneratedKnockoutMatch[] = [];
    for (let slot = 0; slot < count; slot++) {
      roundMatches.push({
        round: r,
        slot,
        playerAId: null,
        playerBId: null,
        winnerId: null,
        status: "pending",
        nextRound: r < totalRounds ? r + 1 : null,
        nextSlotIndex: r < totalRounds ? Math.floor(slot / 2) : null,
        nextSide: r < totalRounds ? (slot % 2 === 0 ? "a" : "b") : null,
      });
    }
    grid.push(roundMatches);
  }

  // Populate Round 1 from standard seed pairings and auto-advance byes into Round 2.
  const r1 = grid[0];
  for (let slot = 0; slot < r1.length; slot++) {
    const seedA = seedOrder[slot * 2];
    const seedB = seedOrder[slot * 2 + 1];
    const pA = bySeed.get(seedA) ?? null;
    const pB = bySeed.get(seedB) ?? null;
    const m = r1[slot];
    m.playerAId = pA;
    m.playerBId = pB;
    if (pA && pB) {
      m.status = "scheduled";
    } else if (pA || pB) {
      const winner = pA ?? pB!;
      m.winnerId = winner;
      m.status = "bye";
      if (m.nextRound && m.nextSlotIndex !== null && m.nextSide) {
        const nextMatch = grid[m.nextRound - 1][m.nextSlotIndex];
        if (m.nextSide === "a") nextMatch.playerAId = winner;
        else nextMatch.playerBId = winner;
        if (nextMatch.playerAId && nextMatch.playerBId) {
          nextMatch.status = "scheduled";
        }
      }
    }
  }

  return { bracketSize, totalRounds, matches: grid.flat() };
}

export type SwissPlayerState = {
  userId: string;
  seed: number;
  points: number; // half-points (win = 2, draw = 1, loss = 0)
  buchholz: number;
};

export type SwissHistoryMatch = {
  playerAId: string | null;
  playerBId: string | null;
  winnerId: string | null;
  isDraw: boolean;
  status: string;
};

export type SwissPairing = {
  slot: number;
  playerAId: string;
  playerBId: string | null; // null = bye
};

/**
 * Pair a Swiss round: sort by (points desc, buchholz desc, seed asc),
 * assign a bye to the lowest-ranked player without a prior bye if odd,
 * and pair remaining players avoiding rematches via backtracking.
 */
export function pairSwissRound(players: SwissPlayerState[], history: SwissHistoryMatch[]): SwissPairing[] {
  const ordered = [...players].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.buchholz !== a.buchholz) return b.buchholz - a.buchholz;
    return a.seed - b.seed;
  });

  const played = new Set<string>();
  const hadBye = new Set<string>();
  for (const m of history) {
    if (m.playerAId && m.playerBId) {
      played.add(`${m.playerAId}:${m.playerBId}`);
      played.add(`${m.playerBId}:${m.playerAId}`);
    } else if (m.status === "bye" && (m.playerAId || m.playerBId)) {
      hadBye.add((m.playerAId ?? m.playerBId)!);
    }
  }

  const pool = [...ordered];
  let byePlayer: SwissPlayerState | null = null;
  if (pool.length % 2 === 1) {
    // Lowest-ranked player who hasn't received a bye yet.
    let idx = -1;
    for (let i = pool.length - 1; i >= 0; i--) {
      if (!hadBye.has(pool[i].userId)) {
        idx = i;
        break;
      }
    }
    if (idx === -1) idx = pool.length - 1;
    byePlayer = pool.splice(idx, 1)[0];
  }

  // Backtracking pairer with a step cap: first try strict no-rematch, then allow rematches if unavoidable.
  function runSolve(allowRematch: boolean) {
    let steps = 0;
    function solve(remaining: SwissPlayerState[]): [SwissPlayerState, SwissPlayerState][] | null {
      if (remaining.length === 0) return [];
      if (++steps > 5000) return null;
      const [first, ...rest] = remaining;
      for (let i = 0; i < rest.length; i++) {
        const opp = rest[i];
        if (!allowRematch && played.has(`${first.userId}:${opp.userId}`)) continue;
        const next = [...rest.slice(0, i), ...rest.slice(i + 1)];
        const sub = solve(next);
        if (sub) return [[first, opp], ...sub];
      }
      return null;
    }
    return solve(pool);
  }

  const pairs = runSolve(false) ?? runSolve(true) ?? [];
  const result: SwissPairing[] = pairs.map(([a, b], slot) => ({
    slot,
    playerAId: a.userId,
    playerBId: b.userId,
  }));
  if (byePlayer) {
    result.push({ slot: result.length, playerAId: byePlayer.userId, playerBId: null });
  }
  return result;
}

export type SwissStanding = {
  userId: string;
  seed: number;
  points: number;
  buchholz: number;
  wins: number;
  draws: number;
  losses: number;
  rank: number;
};

/** Recompute Swiss points (half-points: win=2, draw=1), Buchholz, and ranks from finished/bye matches. */
export function computeSwissStandings(
  players: { userId: string; seed: number }[],
  matches: SwissHistoryMatch[],
): SwissStanding[] {
  const pts = new Map<string, number>();
  const wins = new Map<string, number>();
  const draws = new Map<string, number>();
  const losses = new Map<string, number>();
  const opps = new Map<string, string[]>();

  for (const p of players) {
    pts.set(p.userId, 0);
    wins.set(p.userId, 0);
    draws.set(p.userId, 0);
    losses.set(p.userId, 0);
    opps.set(p.userId, []);
  }

  for (const m of matches) {
    if (m.status === "bye") {
      const w = m.winnerId ?? m.playerAId ?? m.playerBId;
      if (w && pts.has(w)) {
        pts.set(w, (pts.get(w) ?? 0) + 2);
        wins.set(w, (wins.get(w) ?? 0) + 1);
      }
      continue;
    }
    if (m.status !== "finished" || !m.playerAId || !m.playerBId) continue;
    opps.get(m.playerAId)?.push(m.playerBId);
    opps.get(m.playerBId)?.push(m.playerAId);
    if (m.isDraw || !m.winnerId) {
      pts.set(m.playerAId, (pts.get(m.playerAId) ?? 0) + 1);
      pts.set(m.playerBId, (pts.get(m.playerBId) ?? 0) + 1);
      draws.set(m.playerAId, (draws.get(m.playerAId) ?? 0) + 1);
      draws.set(m.playerBId, (draws.get(m.playerBId) ?? 0) + 1);
    } else if (m.winnerId === m.playerAId) {
      pts.set(m.playerAId, (pts.get(m.playerAId) ?? 0) + 2);
      wins.set(m.playerAId, (wins.get(m.playerAId) ?? 0) + 1);
      losses.set(m.playerBId, (losses.get(m.playerBId) ?? 0) + 1);
    } else if (m.winnerId === m.playerBId) {
      pts.set(m.playerBId, (pts.get(m.playerBId) ?? 0) + 2);
      wins.set(m.playerBId, (wins.get(m.playerBId) ?? 0) + 1);
      losses.set(m.playerAId, (losses.get(m.playerAId) ?? 0) + 1);
    }
  }

  const rows = players.map((p) => {
    const buchholz = (opps.get(p.userId) ?? []).reduce((sum, oppId) => sum + (pts.get(oppId) ?? 0), 0);
    return {
      userId: p.userId,
      seed: p.seed,
      points: pts.get(p.userId) ?? 0,
      buchholz,
      wins: wins.get(p.userId) ?? 0,
      draws: draws.get(p.userId) ?? 0,
      losses: losses.get(p.userId) ?? 0,
      rank: 0,
    };
  });

  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.buchholz !== a.buchholz) return b.buchholz - a.buchholz;
    return a.seed - b.seed;
  });
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  return rows;
}

/**
 * Classify a match into Easy / Medium / Hard based on the two players' ratings.
 * Unrated players (0 or null) are treated as 800 so freshmen match into Easy.
 */
export function pickDifficultyForMatch(
  ratingA: number | null,
  ratingB: number | null,
  cutoffs: { easyMaxRating: number; mediumMaxRating: number },
): TournamentDifficulty {
  const a = ratingA && ratingA > 0 ? ratingA : 800;
  const b = ratingB && ratingB > 0 ? ratingB : 800;
  const avg = Math.round((a + b) / 2);
  if (avg < cutoffs.easyMaxRating) return "easy";
  if (avg < cutoffs.mediumMaxRating) return "medium";
  return "hard";
}

/** Human-readable round label ("Quarterfinals", "Semifinals", "Final", or "Round N"). */
export function roundLabel(round: number, totalRounds: number, format: TournamentFormat): string {
  if (format === "swiss") return `Round ${round}`;
  const remaining = totalRounds - round;
  if (remaining === 0) return "Final";
  if (remaining === 1) return "Semifinals";
  if (remaining === 2) return "Quarterfinals";
  return `Round ${round}`;
}

/** Check whether a player's Codeforces rating meets a bracket's eligibility gates. */
export function checkEligibility(
  user: { cfRating: number | null; cfMaxRating: number | null },
  gate: { minRating: number | null; maxRating: number | null; allowUnrated: boolean },
): { ok: true } | { ok: false; reason: string } {
  const rating = user.cfMaxRating ?? user.cfRating;
  if (rating == null || rating === 0) {
    if (!gate.allowUnrated) return { ok: false, reason: "This bracket requires a rated Codeforces account." };
    return { ok: true };
  }
  if (gate.minRating != null && rating < gate.minRating) {
    return { ok: false, reason: `Requires a Codeforces rating of at least ${gate.minRating} (yours is ${rating}).` };
  }
  if (gate.maxRating != null && rating > gate.maxRating) {
    return { ok: false, reason: `This bracket is capped at ${gate.maxRating} max rating (yours is ${rating}).` };
  }
  return { ok: true };
}
