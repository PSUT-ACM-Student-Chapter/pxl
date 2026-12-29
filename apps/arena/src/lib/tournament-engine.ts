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

export type TournamentSeedBy = "cf" | "arena";

export function normalizeSeedBy(raw: unknown): TournamentSeedBy {
  return raw === "arena" ? "arena" : "cf";
}

export type SeedCandidate = {
  userId: string;
  /** Codeforces rating (also used as fallback when `seedBy === "arena"` and player is Arena-unrated). */
  rating: number | null;
  /** PXL Arena rating (used when `seedBy === "arena"`). */
  arenaRating?: number | null;
  registeredAt: Date;
};

export type SeededPlayer = SeedCandidate & { seed: number; effectiveRating: number };

/** Resolve effective seeding rating for a candidate given `seedBy` ("cf" or "arena" with CF fallback). */
export function resolveEffectiveSeedRating(
  candidate: { rating: number | null; arenaRating?: number | null },
  seedBy: TournamentSeedBy = "cf",
): number {
  if (seedBy === "arena" && candidate.arenaRating != null && candidate.arenaRating > 0) {
    return candidate.arenaRating;
  }
  return candidate.rating != null && candidate.rating > 0 ? candidate.rating : 0;
}

/**
 * Derive a team entry's `{ rating, arenaRating }` from its roster without granting an
 * unearned Arena-rated tie-break when the team's highest rating came from a CF fallback.
 */
export function resolveTeamSeedRatings(
  members: ReadonlyArray<{ rating: number | null; arenaRating?: number | null }>,
): { rating: number | null; arenaRating: number | null } {
  if (!members.length) return { rating: null, arenaRating: null };
  let maxCf = 0;
  let maxEffectiveArena = 0;
  let maxFromArena = false;
  for (const m of members) {
    const cf = m.rating != null && m.rating > 0 ? m.rating : 0;
    if (cf > maxCf) maxCf = cf;
    const hasArena = m.arenaRating != null && m.arenaRating > 0;
    const eff = hasArena ? m.arenaRating! : cf;
    if (eff > maxEffectiveArena || (eff === maxEffectiveArena && hasArena)) {
      maxEffectiveArena = eff;
      maxFromArena = hasArena;
    }
  }
  return {
    rating: maxCf > 0 ? maxCf : null,
    arenaRating: maxFromArena && maxEffectiveArena > 0 ? maxEffectiveArena : null,
  };
}

/**
 * Auto-seed players by rating descending (unrated at bottom), with deterministic tie-breaking:
 * 1. Effective rating descending (`arenaRating` with CF fallback when `seedBy === "arena"`, else CF rating)
 * 2. When `seedBy === "arena"`, Arena-rated players edge out CF-fallback players on an exact rating tie
 * 3. Earlier registration timestamp ascending
 * 4. Canonical `userId` ASCII ascending
 */
export function seedPlayers(players: SeedCandidate[], seedBy: TournamentSeedBy = "cf"): SeededPlayer[] {
  return [...players]
    .sort((a, b) => {
      const ra = resolveEffectiveSeedRating(a, seedBy);
      const rb = resolveEffectiveSeedRating(b, seedBy);
      if (rb !== ra) return rb - ra;
      if (seedBy === "arena") {
        const hasA = a.arenaRating != null && a.arenaRating > 0 ? 1 : 0;
        const hasB = b.arenaRating != null && b.arenaRating > 0 ? 1 : 0;
        if (hasB !== hasA) return hasB - hasA;
      }
      const timeDiff = a.registeredAt.getTime() - b.registeredAt.getTime();
      if (timeDiff !== 0) return timeDiff;
      return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
    })
    .map((p, i) => ({ ...p, seed: i + 1, effectiveRating: resolveEffectiveSeedRating(p, seedBy) }));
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

// ---------------------------------------------------------------------------
// Configurable Student Tiers, Solo/Team Modes, Smart Randomization & Seats
// ---------------------------------------------------------------------------

export type TournamentParticipantMode = "solo" | "team";
export type TournamentSeedingMode = "seeded" | "random" | "pot_balanced";
export type TournamentProblemRule = "tier_matrix" | "round_escalating";
export type TeamTierDerivation = "max" | "avg";

export type TournamentTierConfig = {
  easyLabel: string;
  mediumLabel: string;
  hardLabel: string;
  publicVisible: boolean;
  problemRule: TournamentProblemRule;
  teamTierDerivation: TeamTierDerivation;
};

export const DEFAULT_TIER_CONFIG: TournamentTierConfig = {
  easyLabel: "Easy",
  mediumLabel: "Medium",
  hardLabel: "Hard",
  publicVisible: true,
  problemRule: "tier_matrix",
  teamTierDerivation: "max",
};

export const TIER_LABEL_PRESETS: ReadonlyArray<{
  id: string;
  name: string;
  easyLabel: string;
  mediumLabel: string;
  hardLabel: string;
}> = [
  { id: "default", name: "Easy / Medium / Hard", easyLabel: "Easy", mediumLabel: "Medium", hardLabel: "Hard" },
  { id: "divs", name: "Div 3 / Div 2 / Div 1", easyLabel: "Div 3", mediumLabel: "Div 2", hardLabel: "Div 1" },
  { id: "medals", name: "Bronze / Silver / Gold", easyLabel: "Bronze", mediumLabel: "Silver", hardLabel: "Gold" },
  { id: "cats", name: "Bo / Socks / Whiskers", easyLabel: "Bo", mediumLabel: "Socks", hardLabel: "Whiskers" },
];

export const MAX_COHORT_TAGS = 6;
export const MAX_COHORT_TAG_LEN = 24;

export function normalizeSkillTier(raw: unknown): TournamentDifficulty | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  return v === "easy" || v === "medium" || v === "hard" ? v : null;
}

export function normalizeParticipantMode(raw: unknown): TournamentParticipantMode {
  return raw === "team" ? "team" : "solo";
}

export function normalizeSeedingMode(raw: unknown): TournamentSeedingMode {
  if (raw === "random" || raw === "pot_balanced") return raw;
  return "seeded";
}

function cleanTierLabel(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const s = raw.replace(/\s+/g, " ").trim().slice(0, 24);
  return s || fallback;
}

export function normalizeTierConfig(raw: unknown): TournamentTierConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    easyLabel: cleanTierLabel(obj.easyLabel, DEFAULT_TIER_CONFIG.easyLabel),
    mediumLabel: cleanTierLabel(obj.mediumLabel, DEFAULT_TIER_CONFIG.mediumLabel),
    hardLabel: cleanTierLabel(obj.hardLabel, DEFAULT_TIER_CONFIG.hardLabel),
    publicVisible: typeof obj.publicVisible === "boolean" ? obj.publicVisible : DEFAULT_TIER_CONFIG.publicVisible,
    problemRule: obj.problemRule === "round_escalating" ? "round_escalating" : "tier_matrix",
    teamTierDerivation: obj.teamTierDerivation === "avg" ? "avg" : "max",
  };
}

export function tierLabelFor(tier: TournamentDifficulty, config?: Partial<TournamentTierConfig> | null): string {
  const cfg = normalizeTierConfig(config);
  if (tier === "easy") return cfg.easyLabel;
  if (tier === "hard") return cfg.hardLabel;
  return cfg.mediumLabel;
}

export function normalizeCohortTags(raw: string | readonly string[] | null | undefined): string[] {
  if (!raw) return [];
  const items = typeof raw === "string" ? raw.slice(0, 512).split(/[,;\n]+/) : raw;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = String(item).replace(/\s+/g, " ").trim().slice(0, MAX_COHORT_TAG_LEN);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_COHORT_TAGS) break;
  }
  return out;
}

export type TierResolutionSource = "override" | "club_tag" | "rating";

export type ResolvedTier = {
  tier: TournamentDifficulty;
  source: TierResolutionSource;
};

const TIER_RANK: Record<TournamentDifficulty, number> = { easy: 0, medium: 1, hard: 2 };
const RANK_TIER: readonly TournamentDifficulty[] = ["easy", "medium", "hard"];

/**
 * Resolve a student's skill tier in strict precedence order:
 * 1. Per-event manual organizer override
 * 2. Club-wide skill tag set by committee/trainers
 * 3. Auto-bucket from CF/Arena rating cutoffs (unrated -> 800)
 */
export function resolveStudentTier(input: {
  override?: TournamentDifficulty | null;
  clubTier?: TournamentDifficulty | null;
  rating?: number | null;
  cutoffs: { easyMaxRating: number; mediumMaxRating: number };
}): ResolvedTier {
  if (input.override) return { tier: input.override, source: "override" };
  if (input.clubTier) return { tier: input.clubTier, source: "club_tag" };
  const effective = input.rating && input.rating > 0 ? input.rating : 800;
  if (effective < input.cutoffs.easyMaxRating) return { tier: "easy", source: "rating" };
  if (effective < input.cutoffs.mediumMaxRating) return { tier: "medium", source: "rating" };
  return { tier: "hard", source: "rating" };
}

/**
 * Resolve a team's skill tier: manual override wins; otherwise derived from roster
 * via "max" (strongest member) or "avg" (rounded average of member tier ranks).
 */
export function resolveTeamTier(input: {
  override?: TournamentDifficulty | null;
  members: ReadonlyArray<{ clubTier?: TournamentDifficulty | null; rating?: number | null }>;
  derivation: TeamTierDerivation;
  cutoffs: { easyMaxRating: number; mediumMaxRating: number };
}): ResolvedTier {
  if (input.override) return { tier: input.override, source: "override" };
  if (input.members.length === 0) return { tier: "easy", source: "rating" };
  const resolved = input.members.map((m) =>
    resolveStudentTier({ clubTier: m.clubTier, rating: m.rating, cutoffs: input.cutoffs }),
  );
  const anyClubTag = resolved.some((r) => r.source === "club_tag");
  const ranks = resolved.map((r) => TIER_RANK[r.tier]);
  const chosenRank =
    input.derivation === "avg"
      ? Math.round(ranks.reduce((a, b) => a + b, 0) / ranks.length)
      : Math.max(...ranks);
  const clamped = Math.max(0, Math.min(2, chosenRank));
  return { tier: RANK_TIER[clamped], source: anyClubTag ? "club_tag" : "rating" };
}

/** Deterministic PRNG (Mulberry32 seeded via 32-bit FNV-1a) for reproducible draws & Stage Mode replays. */
export function seededRng(seedStr: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let a = (h >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type SmartSeedCandidate = SeedCandidate & {
  tier?: TournamentDifficulty;
};

/**
 * Assign tournament seeds according to the selected draw mode:
 * - "seeded": Rating descending, registration time ascending (classic).
 * - "random": Deterministic Fisher-Yates shuffle driven by `drawSeed`.
 * - "pot_balanced": Partition into 3 tier pots (Hard / Medium / Easy), shuffle within each pot
 *   using `drawSeed`, and assign seeds Hard -> Medium -> Easy so standard bracket folding
 *   keeps top-pot players apart until later rounds while randomizing every matchup.
 */
export function seedParticipants(
  players: readonly SmartSeedCandidate[],
  mode: TournamentSeedingMode,
  drawSeed: string,
  seedBy: TournamentSeedBy = "cf",
): SeededPlayer[] {
  if (mode === "seeded") {
    return seedPlayers([...players], seedBy);
  }
  const canonical = [...players].sort((a, b) => compareAscii(a.userId, b.userId));
  const rng = seededRng(drawSeed || "pxl-default-seed");

  if (mode === "random") {
    return deterministicShuffle(canonical, rng).map((p, i) => ({
      ...p,
      seed: i + 1,
      effectiveRating: resolveEffectiveSeedRating(p, seedBy),
    }));
  }

  // pot_balanced
  const hardPot = deterministicShuffle(
    canonical.filter((p) => p.tier === "hard"),
    rng,
  );
  const mediumPot = deterministicShuffle(
    canonical.filter((p) => p.tier === "medium" || !p.tier),
    rng,
  );
  const easyPot = deterministicShuffle(
    canonical.filter((p) => p.tier === "easy"),
    rng,
  );

  return [...hardPot, ...mediumPot, ...easyPot].map((p, i) => ({
    ...p,
    seed: i + 1,
    effectiveRating: resolveEffectiveSeedRating(p, seedBy),
  }));
}

/**
 * Pick match problem difficulty supporting both:
 * - "tier_matrix": combines resolved player/team tiers (or falls back to rating cutoffs).
 *   Matrix: E+E -> Easy, E+M -> Easy, M+M -> Medium, E+H -> Medium, M+H -> Medium, H+H -> Hard.
 * - "round_escalating": R1 Easy -> Middle rounds Medium -> Final Hard.
 */
export function pickDifficultyForMatchV2(input: {
  tierA?: TournamentDifficulty | null;
  tierB?: TournamentDifficulty | null;
  ratingA?: number | null;
  ratingB?: number | null;
  round: number;
  totalRounds: number;
  rule: TournamentProblemRule;
  cutoffs: { easyMaxRating: number; mediumMaxRating: number };
}): TournamentDifficulty {
  if (input.rule === "round_escalating") {
    const total = Math.max(1, input.totalRounds);
    if (total === 1) return "medium";
    const progress = (Math.max(1, Math.min(total, input.round)) - 1) / (total - 1);
    if (progress < 0.34) return "easy";
    if (progress < 0.85) return "medium";
    return "hard";
  }

  if (input.tierA && input.tierB) {
    const rank = Math.floor((TIER_RANK[input.tierA] + TIER_RANK[input.tierB]) / 2);
    return RANK_TIER[Math.max(0, Math.min(2, rank))];
  }
  return pickDifficultyForMatch(input.ratingA ?? null, input.ratingB ?? null, input.cutoffs);
}

/**
 * Parse compact seat specs like "Lab A-1..24", "Lab 201-01..16", or comma/newline-separated names.
 * Bounded to 128 seats and 4 KB input to prevent memory/ReDoS abuse.
 */
export function parseSeatList(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (label: string) => {
    const clean = label.replace(/\s+/g, " ").trim().slice(0, 32);
    if (!clean || seen.has(clean.toLowerCase()) || out.length >= 128) return;
    seen.add(clean.toLowerCase());
    out.push(clean);
  };

  for (const part of raw.slice(0, 4096).split(/[,;\n]+/)) {
    if (out.length >= 128) break;
    const s = part.trim().slice(0, 80);
    if (!s) continue;
    // Split on ".." to avoid regex backtracking and support numbered room prefixes like "Lab 201-01..24".
    const dots = s.indexOf("..");
    if (dots > 0 && dots < s.length - 2) {
      const left = s.slice(0, dots).trimEnd();
      const right = s.slice(dots + 2).trimStart();
      const lm = /^(.*?)(\d+)$/.exec(left);
      const rm = /^(?:.*?)(\d+)$/.exec(right);
      if (lm && rm) {
        const prefix = lm[1];
        const start = Number(lm[2]);
        const end = Number(rm[1]);
        const padLen = Math.min(lm[2].length, 6);
        if (Number.isInteger(start) && Number.isInteger(end) && end >= start && end - start <= 128) {
          for (let n = start; n <= end && out.length < 128; n++) {
            add(`${prefix}${String(n).padStart(padLen, "0")}`);
          }
          continue;
        }
      }
    }
    add(s);
  }
  return out;
}

export type SeatAssignmentResult = {
  matchSeats: Map<string, { seatA: string; seatB: string }>;
  playerSeats: Map<string, string>;
};

/**
 * Deterministically assign onsite lab seats so opponents in the same match are separated
 * (placed in different halves of the room when seats allow) and the top final-round match(es)
 * consume distinct dedicated stage PCs when provided.
 */
export function randomizeOnsiteSeats(input: {
  matches: ReadonlyArray<{
    id: string;
    round: number;
    slot?: number;
    playerAId: string | null;
    playerBId: string | null;
    status: string;
  }>;
  playerIds: readonly string[];
  seatPool: readonly string[];
  stageSeats?: readonly string[];
  finalRound: number;
  drawSeed: string;
}): SeatAssignmentResult {
  const rng = seededRng(`${input.drawSeed}:seats`);
  const matchSeats = new Map<string, { seatA: string; seatB: string }>();
  const playerSeats = new Map<string, string>();

  const stage = (input.stageSeats ?? []).filter(Boolean);
  if (input.seatPool.length === 0) {
    return { matchSeats, playerSeats };
  }
  const lab = [...input.seatPool];

  // Separate halves of the lab so playerA gets a seat from the left half and playerB from the right half.
  const mid = Math.ceil(lab.length / 2);
  const leftHalf = deterministicShuffle(lab.slice(0, mid), rng);
  const rightHalf = deterministicShuffle(lab.slice(mid), rng);
  const combinedShuffled = deterministicShuffle(lab, rng);

  // Deterministically prioritize latest rounds, then lowest slot (e.g. Board 1 in Swiss final round).
  const activeMatches = input.matches
    .filter((m) => m.playerAId && m.playerBId && (m.status === "live" || m.status === "scheduled"))
    .sort((a, b) => {
      if (b.round !== a.round) return b.round - a.round;
      const sa = a.slot ?? 0;
      const sb = b.slot ?? 0;
      if (sa !== sb) return sa - sb;
      return compareAscii(a.id, b.id);
    });

  let stageIdx = 0;
  let leftIdx = 0;
  let rightIdx = 0;
  let fallbackIdx = 0;
  let overflowCycle = 0;
  const usedSeats = new Set<string>();

  const takeUnused = (pool: string[], startIdx: number): { seat: string | null; nextIdx: number } => {
    let i = startIdx;
    while (i < pool.length) {
      const candidate = pool[i++];
      if (!usedSeats.has(candidate)) {
        usedSeats.add(candidate);
        return { seat: candidate, nextIdx: i };
      }
    }
    return { seat: null, nextIdx: i };
  };

  const nextOverflowSeat = (avoid?: string | null): string => {
    for (let tries = 0; tries < combinedShuffled.length; tries++) {
      const seat = combinedShuffled[overflowCycle % combinedShuffled.length]!;
      overflowCycle++;
      if (!avoid || seat !== avoid || combinedShuffled.length === 1) {
        return seat;
      }
    }
    return combinedShuffled[0]!;
  };

  for (const m of activeMatches) {
    let seatA: string | null = null;
    let seatB: string | null = null;

    if (m.round === input.finalRound && stageIdx + 1 < stage.length) {
      seatA = stage[stageIdx++];
      seatB = stage[stageIdx++];
      usedSeats.add(seatA);
      usedSeats.add(seatB);
    } else {
      const aRes = takeUnused(leftHalf, leftIdx);
      leftIdx = aRes.nextIdx;
      seatA = aRes.seat;

      const bRes = takeUnused(rightHalf, rightIdx);
      rightIdx = bRes.nextIdx;
      seatB = bRes.seat;

      if (!seatA) {
        const fb = takeUnused(combinedShuffled, fallbackIdx);
        fallbackIdx = fb.nextIdx;
        seatA = fb.seat ?? nextOverflowSeat(seatB);
      }
      if (!seatB) {
        const fb = takeUnused(combinedShuffled, fallbackIdx);
        fallbackIdx = fb.nextIdx;
        seatB = fb.seat ?? nextOverflowSeat(seatA);
      }
    }

    matchSeats.set(m.id, { seatA, seatB });
    if (m.playerAId && !playerSeats.has(m.playerAId)) playerSeats.set(m.playerAId, seatA);
    if (m.playerBId && !playerSeats.has(m.playerBId)) playerSeats.set(m.playerBId, seatB);
  }

  // Assign remaining registered players (e.g. bye or pre-lock lobby) deterministically.
  const remainingPlayers = deterministicShuffle(
    [...input.playerIds.filter((pid) => !playerSeats.has(pid))].sort(compareAscii),
    rng,
  );
  for (const pid of remainingPlayers) {
    const fb = takeUnused(combinedShuffled, fallbackIdx);
    fallbackIdx = fb.nextIdx;
    const seat = fb.seat ?? nextOverflowSeat();
    playerSeats.set(pid, seat);
  }

  return { matchSeats, playerSeats };
}

export type MatchViewerAccess = {
  side: "a" | "b" | null;
  entryUserId: string | null;
  teamId: string | null;
  conflict: boolean;
  sameTeamUserIds: Set<string>;
};

/**
 * Pure authorization resolver for solo and team tournament match rooms.
 * When teamAId/teamBId is set, authorization checks strictly against the frozen team roster
 * (never falling back to registrant userId alone) and flags dual-team conflicts.
 */
export function resolveMatchViewerAccess(input: {
  playerAId: string | null;
  playerBId: string | null;
  teamAId: string | null;
  teamBId: string | null;
  rosterA: readonly string[];
  rosterB: readonly string[];
  viewerId: string | null;
}): MatchViewerAccess {
  if (!input.viewerId) {
    return { side: null, entryUserId: null, teamId: null, conflict: false, sameTeamUserIds: new Set() };
  }
  const inA = Boolean(
    input.playerAId && (input.teamAId ? input.rosterA.includes(input.viewerId) : input.playerAId === input.viewerId),
  );
  const inB = Boolean(
    input.playerBId && (input.teamBId ? input.rosterB.includes(input.viewerId) : input.playerBId === input.viewerId),
  );
  if (inA && inB) {
    return { side: null, entryUserId: null, teamId: null, conflict: true, sameTeamUserIds: new Set() };
  }
  if (inA && input.playerAId) {
    return {
      side: "a",
      entryUserId: input.playerAId,
      teamId: input.teamAId,
      conflict: false,
      sameTeamUserIds: new Set(input.teamAId ? input.rosterA : [input.playerAId]),
    };
  }
  if (inB && input.playerBId) {
    return {
      side: "b",
      entryUserId: input.playerBId,
      teamId: input.teamBId,
      conflict: false,
      sameTeamUserIds: new Set(input.teamBId ? input.rosterB : [input.playerBId]),
    };
  }
  return { side: null, entryUserId: null, teamId: null, conflict: false, sameTeamUserIds: new Set() };
}

/** Whether a viewer may read compiler diagnostics for a specific submission in a match room. */
export function canSeeMatchCompileOutput(input: {
  viewerId: string | null;
  isManager: boolean;
  submissionUserId: string;
  access: MatchViewerAccess;
}): boolean {
  if (!input.viewerId) return false;
  if (input.isManager) return true;
  if (input.viewerId === input.submissionUserId) return true;
  if (input.access.conflict || !input.access.teamId) return false;
  return input.access.sameTeamUserIds.has(input.submissionUserId);
}
