import {
  DEFAULT_ARENA_RATING_CONFIG,
  HARD_MIN_PARTICIPANTS,
  normalizeRatingConfig,
  type ArenaRatingConfig,
  type MatchOutcomeInput,
  type RankedStanding,
} from "@pxl/rating";

export type SoloScoreboardCandidate = {
  teamId: string;
  teamName: string;
  category: "official" | "unofficial" | "guest";
  isDisqualified: boolean;
  rank: number;
  solved: number;
  penalty: number;
  hasSubmission: boolean;
  linkedUserIds: string[];
};

export type SoloExtractionResult = {
  standings: RankedStanding[];
  skippedNoSubmissions: Array<{ teamId: string; teamName: string; userId: string }>;
  unlinkedOfficial: Array<{ teamId: string; teamName: string }>;
  multiMemberOfficial: Array<{ teamId: string; teamName: string; memberCount: number }>;
  warnings: string[];
  blockingError: string | null;
};

/**
 * Pure extractor for Solo ICPC contests:
 * - Only `official` and non-disqualified seats participate in rated standings.
 * - Seats must map to exactly 1 linked Arena userId (warns on unlinked or multi-member seats).
 * - 0-submission registrants are skipped so absent registrants do not lose rating.
 * - Re-computes clean 1-indexed competition ranks (preserving ties on solved + penalty)
 *   across the eligible rated set.
 */
export function extractSoloIcpcStandings(
  rows: ReadonlyArray<SoloScoreboardCandidate>,
  config: ArenaRatingConfig = DEFAULT_ARENA_RATING_CONFIG,
): SoloExtractionResult {
  const skippedNoSubmissions: SoloExtractionResult["skippedNoSubmissions"] = [];
  const unlinkedOfficial: SoloExtractionResult["unlinkedOfficial"] = [];
  const multiMemberOfficial: SoloExtractionResult["multiMemberOfficial"] = [];
  const warnings: string[] = [];

  const rawEligible: Array<{
    userId: string;
    teamId: string;
    teamName: string;
    solved: number;
    penalty: number;
    origRank: number;
  }> = [];

  for (const row of rows) {
    if (row.category !== "official" || row.isDisqualified) continue;
    const uniqueUsers = [...new Set(row.linkedUserIds.filter(Boolean))];
    if (uniqueUsers.length === 0) {
      if (row.hasSubmission) {
        unlinkedOfficial.push({ teamId: row.teamId, teamName: row.teamName });
      }
      continue;
    }
    if (uniqueUsers.length > 1) {
      multiMemberOfficial.push({ teamId: row.teamId, teamName: row.teamName, memberCount: uniqueUsers.length });
      continue;
    }
    const userId = uniqueUsers[0];
    if (!row.hasSubmission) {
      skippedNoSubmissions.push({ teamId: row.teamId, teamName: row.teamName, userId });
      continue;
    }
    rawEligible.push({
      userId,
      teamId: row.teamId,
      teamName: row.teamName,
      solved: row.solved,
      penalty: row.penalty,
      origRank: row.rank,
    });
  }

  rawEligible.sort((a, b) => {
    if (b.solved !== a.solved) return b.solved - a.solved;
    if (a.penalty !== b.penalty) return a.penalty - b.penalty;
    if (a.origRank !== b.origRank) return a.origRank - b.origRank;
    return a.userId.localeCompare(b.userId);
  });

  const seenUsers = new Set<string>();
  const eligible: typeof rawEligible = [];
  for (const row of rawEligible) {
    if (seenUsers.has(row.userId)) {
      warnings.push(`Duplicate official seat found for a participant; keeping highest-ranked seat only.`);
      continue;
    }
    seenUsers.add(row.userId);
    eligible.push(row);
  }

  const standings: RankedStanding[] = [];
  for (let i = 0; i < eligible.length; i++) {
    const cur = eligible[i];
    const prev = i > 0 ? eligible[i - 1] : null;
    const rank = prev && prev.solved === cur.solved && prev.penalty === cur.penalty ? standings[i - 1].rank : i + 1;
    standings.push({
      entityId: cur.userId,
      rank,
      meta: { solved: cur.solved, penalty: cur.penalty },
    });
  }

  if (unlinkedOfficial.length > 0) {
    warnings.push(
      `${unlinkedOfficial.length} official seat${unlinkedOfficial.length === 1 ? " is" : "s are"} not linked to an Arena account and will be excluded until linked.`,
    );
  }
  if (multiMemberOfficial.length > 0) {
    warnings.push(
      `${multiMemberOfficial.length} official seat${multiMemberOfficial.length === 1 ? " has" : "s have"} multiple linked members and cannot be rated in Solo mode.`,
    );
  }

  let blockingError: string | null = null;
  if (standings.length < HARD_MIN_PARTICIPANTS) {
    blockingError = `At least ${HARD_MIN_PARTICIPANTS} active rated participants with submissions are required (found ${standings.length}).`;
  } else if (standings.length < config.minParticipants.icpcSolo) {
    warnings.push(
      `Only ${standings.length} active rated participants (recommended minimum is ${config.minParticipants.icpcSolo}). You can still publish since it meets the hard floor of ${HARD_MIN_PARTICIPANTS}.`,
    );
  }

  return { standings, skippedNoSubmissions, unlinkedOfficial, multiMemberOfficial, warnings, blockingError };
}

export type TournamentMatchCandidate = {
  id: string;
  round: number;
  slot: number;
  status: string;
  playerAId: string | null;
  playerBId: string | null;
  winnerId: string | null;
  isDraw: boolean;
  forfeitedBy: string | null;
  finishedAt: Date | null;
};

export type TournamentExtractionResult = {
  matches: MatchOutcomeInput[];
  activePlayerIds: string[];
  skippedForfeits: number;
  skippedByes: number;
  warnings: string[];
  blockingError: string | null;
};

/**
 * Pure extractor for Tournaments (Knockout & Swiss):
 * - Chronologically extracts finished matches that were actually played.
 * - Excludes byes and forfeits/walkovers so unplayed wins never distort ratings.
 */
export function extractTournamentMatches(
  rawMatches: ReadonlyArray<TournamentMatchCandidate>,
  config: ArenaRatingConfig = DEFAULT_ARENA_RATING_CONFIG,
): TournamentExtractionResult {
  const warnings: string[] = [];
  let skippedForfeits = 0;
  let skippedByes = 0;

  const played = [...rawMatches]
    .sort((a, b) => {
      if (a.round !== b.round) return a.round - b.round;
      const ta = a.finishedAt ? a.finishedAt.getTime() : 0;
      const tb = b.finishedAt ? b.finishedAt.getTime() : 0;
      if (ta !== tb) return ta - tb;
      return a.slot - b.slot;
    })
    .filter((m) => {
      if (m.status === "bye" || !m.playerAId || !m.playerBId) {
        if (m.status === "bye") skippedByes += 1;
        return false;
      }
      if (m.status !== "finished") return false;
      if (m.forfeitedBy) {
        skippedForfeits += 1;
        return false;
      }
      return m.isDraw || m.winnerId === m.playerAId || m.winnerId === m.playerBId;
    });

  const activeSet = new Set<string>();
  const matches: MatchOutcomeInput[] = played.map((m) => {
    const a = m.playerAId!;
    const b = m.playerBId!;
    activeSet.add(a);
    activeSet.add(b);
    const scoreA: 0 | 0.5 | 1 = m.isDraw ? 0.5 : m.winnerId === a ? 1 : 0;
    return {
      playerAId: a,
      playerBId: b,
      scoreA,
      round: m.round,
      finishedAt: m.finishedAt?.toISOString(),
    };
  });

  const activePlayerIds = [...activeSet];
  const minPlayers = Math.max(HARD_MIN_PARTICIPANTS, config.minParticipants.tournament);
  let blockingError: string | null = null;

  if (activePlayerIds.length < HARD_MIN_PARTICIPANTS || matches.length === 0) {
    blockingError = `At least ${HARD_MIN_PARTICIPANTS} active players with played matches are required (found ${activePlayerIds.length}).`;
  } else if (activePlayerIds.length < minPlayers) {
    warnings.push(
      `Only ${activePlayerIds.length} active players played non-forfeit matches (recommended minimum is ${minPlayers}).`,
    );
  }

  if (skippedForfeits > 0) {
    warnings.push(`${skippedForfeits} forfeited match${skippedForfeits === 1 ? " was" : "es were"} excluded from rating calculations.`);
  }

  return { matches, activePlayerIds, skippedForfeits, skippedByes, warnings, blockingError };
}

/** Parse a stored JSON string from `kv` into a validated `ArenaRatingConfig`. */
export function parseStoredRatingConfig(rawJson: string | null | undefined): ArenaRatingConfig {
  if (!rawJson) return normalizeRatingConfig(DEFAULT_ARENA_RATING_CONFIG);
  try {
    return normalizeRatingConfig(JSON.parse(rawJson));
  } catch {
    return normalizeRatingConfig(DEFAULT_ARENA_RATING_CONFIG);
  }
}

/** Format a signed rating delta cleanly ("+42", "−18", "0", or "NEW" for a first rated event). */
export function formatRatingDelta(delta: number, oldRating: number | null): string {
  if (oldRating == null) return "NEW";
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `−${Math.abs(delta)}`;
  return "0";
}
