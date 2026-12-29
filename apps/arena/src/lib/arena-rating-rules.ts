import {
  CONTEST_CLASSES,
  CONTEST_CLASS_ORDER,
  DEFAULT_ARENA_RATING_CONFIG,
  HARD_MIN_PARTICIPANTS,
  getRankTiers,
  normalizeRatingConfig,
  tierForRating,
  type ArenaRatingConfig,
  type ContestClassId,
  type MatchOutcomeInput,
  type RankLadderPresetId,
  type RankedStanding,
} from "@pxl/rating";
import { md } from "./discord-md";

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

// ---------------------------------------------------------------------------
// Ecosystem Helpers: Discord Highlights, Semester Podium Badges & PXL Rewind
// ---------------------------------------------------------------------------

export type ArenaRatingChangeHighlightRow = {
  userId: string;
  handle: string;
  discordId?: string | null;
  rank: number;
  oldRating: number | null;
  newRating: number;
  delta: number;
};

export type ArenaTierPromotion = {
  userId: string;
  handle: string;
  discordId?: string | null;
  fromTier: string;
  toTier: string;
  oldRating: number;
  newRating: number;
  delta: number;
};

export type ArenaRatingPublishHighlights = {
  totalRated: number;
  gained: number;
  lost: number;
  podium: ArenaRatingChangeHighlightRow[];
  topGainers: ArenaRatingChangeHighlightRow[];
  promotions: ArenaTierPromotion[];
};

/**
 * Extract podium, biggest gainers, and tier promotions (e.g. Kilo -> Mega)
 * for a published Arena Rating event.
 */
export function extractArenaRatingHighlights(
  rows: ReadonlyArray<ArenaRatingChangeHighlightRow>,
  rankLadder: RankLadderPresetId = "pxl",
): ArenaRatingPublishHighlights {
  const tiers = getRankTiers(rankLadder);
  const tierIndexById = new Map(tiers.map((t, i) => [t.id, i]));

  let gained = 0;
  let lost = 0;
  const promotions: ArenaTierPromotion[] = [];

  for (const r of rows) {
    if (r.oldRating != null) {
      if (r.delta > 0) gained += 1;
      else if (r.delta < 0) lost += 1;
      const prevTier = tierForRating(r.oldRating, rankLadder);
      const nextTier = tierForRating(r.newRating, rankLadder);
      if (
        prevTier &&
        nextTier &&
        (tierIndexById.get(nextTier.id) ?? -1) > (tierIndexById.get(prevTier.id) ?? -1)
      ) {
        promotions.push({
          userId: r.userId,
          handle: r.handle,
          discordId: r.discordId,
          fromTier: prevTier.name,
          toTier: nextTier.name,
          oldRating: r.oldRating,
          newRating: r.newRating,
          delta: r.delta,
        });
      }
    }
  }

  promotions.sort((a, b) => {
    if (b.newRating !== a.newRating) return b.newRating - a.newRating;
    if (b.delta !== a.delta) return b.delta - a.delta;
    return a.handle.localeCompare(b.handle);
  });

  const podium = [...rows]
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (b.newRating !== a.newRating) return b.newRating - a.newRating;
      return a.handle.localeCompare(b.handle);
    })
    .slice(0, 3);

  const topGainers = rows
    .filter((r) => r.oldRating != null && r.delta > 0)
    .sort((a, b) => {
      if (b.delta !== a.delta) return b.delta - a.delta;
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.handle.localeCompare(b.handle);
    })
    .slice(0, 3);

  return {
    totalRated: rows.length,
    gained,
    lost,
    podium,
    topGainers,
    promotions,
  };
}

export type ArenaRatingPublishNotice = {
  sourceType: "icpc" | "tournament";
  sourceId: string;
  title: string;
  contestClass?: string | null;
  url: string;
  rankLadder?: RankLadderPresetId;
  rows: ReadonlyArray<ArenaRatingChangeHighlightRow>;
};

export type ArenaRatingDiscordMessage = {
  content?: string;
  embeds: Array<{
    title: string;
    url?: string;
    color: number;
    description: string;
    fields: Array<{ name: string; value: string }>;
    footer: { text: string };
  }>;
};

function capDiscordFieldLines(lines: string[], maxChars = 1000): string {
  if (!lines.length) return "";
  let out = "";
  let used = 0;
  for (const line of lines) {
    const next = out ? `${out}\n${line}` : line;
    if (next.length > maxChars) break;
    out = next;
    used += 1;
  }
  if (!out) {
    out = lines[0].slice(0, Math.min(maxChars, 1024));
    used = 1;
  }
  const rest = lines.length - used;
  if (rest > 0) {
    const suffix = `\n…and ${rest} more`;
    if (out.length + suffix.length <= 1024) out += suffix;
  }
  return out;
}

/**
 * Pure Discord message & embed builder for published Arena Rating events
 * (podium, top gainers, and tier promotions like Kilo -> Mega).
 */
export function buildArenaRatingPublishMessage(
  input: ArenaRatingPublishNotice,
): ArenaRatingDiscordMessage | null {
  if (!input.rows.length) return null;
  const ladder = input.rankLadder ?? "pxl";
  const h = extractArenaRatingHighlights(input.rows, ladder);
  const medals = ["🥇", "🥈", "🥉"];
  const clipHandle = (raw: string) => md(raw.replace(/\s+/g, " ").trim().slice(0, 64) || "member");
  const mention = (discordId?: string | null) =>
    discordId && /^\d{17,21}$/.test(discordId) ? ` <@${discordId}>` : "";

  const podiumLines = h.podium.map((r, i) => {
    const prefix = medals[i] ?? `#${r.rank}`;
    const deltaStr = formatRatingDelta(r.delta, r.oldRating);
    return `${prefix} **${clipHandle(r.handle)}**${mention(r.discordId)} · **${r.newRating}** (\`${deltaStr}\`)`;
  });

  const gainerLines = h.topGainers.map(
    (r) =>
      `\`+${r.delta}\` **${clipHandle(r.handle)}** · ${r.oldRating} → **${r.newRating}** (#${r.rank})`,
  );

  const promoLines = h.promotions.map(
    (p) =>
      `🎉 **${clipHandle(p.handle)}**${mention(p.discordId)} ${p.fromTier} → **${p.toTier}** · ${p.oldRating} → ${p.newRating} (\`+${p.delta}\`)`,
  );

  const classLabel =
    input.contestClass && input.contestClass in CONTEST_CLASSES
      ? CONTEST_CLASSES[input.contestClass as ContestClassId].name
      : null;

  const summaryBits = [
    `**${h.totalRated}** rated participant${h.totalRated === 1 ? "" : "s"}`,
    h.gained > 0 || h.lost > 0 ? `**${h.gained}** gained · **${h.lost}** dropped` : null,
    classLabel ? `Class: **${classLabel}**` : null,
  ].filter(Boolean);

  const fields: Array<{ name: string; value: string }> = [];
  if (podiumLines.length) {
    fields.push({ name: "🏆 Podium", value: capDiscordFieldLines(podiumLines) });
  }
  if (gainerLines.length) {
    fields.push({ name: "🚀 Top Gainers", value: capDiscordFieldLines(gainerLines) });
  }
  if (promoLines.length) {
    fields.push({
      name: `🎉 Tier Promotions (${promoLines.length})`,
      value: capDiscordFieldLines(promoLines),
    });
  }

  const safeTitle = input.title.replace(/\s+/g, " ").trim().slice(0, 200);
  const content = h.promotions.length
    ? `🎉 PXL Arena Ratings published for **${md(safeTitle)}** — congrats to ${h.promotions
        .slice(0, 5)
        .map((p) => `**${clipHandle(p.handle)}**`)
        .join(", ")}${h.promotions.length > 5 ? ` and ${h.promotions.length - 5} more` : ""} on their tier promotion${h.promotions.length === 1 ? "" : "s"}!`
    : undefined;

  return {
    content,
    embeds: [
      {
        title: `${h.promotions.length ? "🎉" : "📊"} Arena Ratings · ${safeTitle}`,
        url: input.url,
        // phosphor green on promotions, ACM blue otherwise
        color: h.promotions.length ? 0x22c55e : 0x1d4ed8,
        description: summaryBits.join(" · "),
        fields,
        footer: {
          text:
            input.sourceType === "icpc"
              ? "PXL Arena Ratings · Solo ICPC · Full standings on /ratings"
              : "PXL Arena Ratings · Tournament · Full standings on /ratings",
        },
      },
    ],
  };
}

export type CompletedSemesterRatingRow = {
  semesterId: string;
  userId: string;
  rating: number;
  maxRating: number;
  ratedCount: number;
};

/**
 * Count how many completed semesters each member finished Top 3 on the Arena Rating leaderboard.
 * Uses standard competition ranking (1, 1, 3) on `rating` descending so exact rating ties
 * for 3rd place are treated fairly, and requires at least 3 rated members in the semester.
 */
export function computeSemesterPodiumCounts(
  rows: ReadonlyArray<CompletedSemesterRatingRow>,
): Map<string, number> {
  const bySemester = new Map<string, CompletedSemesterRatingRow[]>();
  for (const r of rows) {
    if (r.ratedCount <= 0) continue;
    const list = bySemester.get(r.semesterId);
    if (list) list.push(r);
    else bySemester.set(r.semesterId, [r]);
  }

  const counts = new Map<string, number>();
  for (const list of bySemester.values()) {
    if (list.length < 3) continue;
    list.sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      if (b.maxRating !== a.maxRating) return b.maxRating - a.maxRating;
      if (b.ratedCount !== a.ratedCount) return b.ratedCount - a.ratedCount;
      return a.userId.localeCompare(b.userId);
    });
    let prevRating: number | null = null;
    let rank = 0;
    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      if (prevRating === null || cur.rating !== prevRating) {
        rank = i + 1;
        prevRating = cur.rating;
      }
      if (rank > 3) break;
      counts.set(cur.userId, (counts.get(cur.userId) ?? 0) + 1);
    }
  }
  return counts;
}

export type ArenaRatingYearEventRow = {
  eventId?: string;
  occurredAt: Date;
  contestClass: string | null;
  rank: number;
  oldRating: number | null;
  newRating: number;
  delta: number;
  performance: number;
};

export type ArenaRatingYearSummaryData = {
  eventsPlayed: number;
  startRating: number | null;
  endRating: number;
  peakRating: number;
  netGain: number;
  peakTier: string;
  bestMascotClass: {
    id: ContestClassId;
    name: string;
    bestPerformance: number;
    bestRank: number;
    events: number;
  } | null;
};

/**
 * Summarize a member's Arena Rating arc for PXL Rewind / Wrapped:
 * yearly peak rating & tier, net rating gain across finalized events, and best mascot class performance.
 */
export function summarizeArenaRatingYear(
  rows: ReadonlyArray<ArenaRatingYearEventRow>,
  rankLadder: RankLadderPresetId = "pxl",
): ArenaRatingYearSummaryData | null {
  if (!rows.length) return null;
  const ordered = [...rows].sort((a, b) => {
    const dt = a.occurredAt.getTime() - b.occurredAt.getTime();
    if (dt !== 0) return dt;
    const ia = a.eventId ?? "";
    const ib = b.eventId ?? "";
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });

  let peakRating = ordered[0].newRating;
  let netGain = 0;

  const classStats = new Map<
    ContestClassId,
    { bestPerformance: number; bestRank: number; events: number }
  >();

  for (const r of ordered) {
    if (r.newRating > peakRating) peakRating = r.newRating;
    // Only sum deltas after the player's initial placement so net gain reflects actual climbs/drops
    // (or if every event in the year is a placement, netGain stays 0).
    if (r.oldRating != null) netGain += r.delta;
    if (r.contestClass && r.contestClass in CONTEST_CLASSES) {
      const id = r.contestClass as ContestClassId;
      const cur = classStats.get(id);
      if (!cur) {
        classStats.set(id, { bestPerformance: r.performance, bestRank: r.rank, events: 1 });
      } else {
        cur.events += 1;
        if (
          r.performance > cur.bestPerformance ||
          (r.performance === cur.bestPerformance && r.rank < cur.bestRank)
        ) {
          cur.bestPerformance = r.performance;
          cur.bestRank = r.rank;
        }
      }
    }
  }

  let bestMascotClass: ArenaRatingYearSummaryData["bestMascotClass"] = null;
  const classOrderIdx = new Map(CONTEST_CLASS_ORDER.map((id, i) => [id, i]));
  for (const [id, stat] of classStats) {
    if (
      !bestMascotClass ||
      stat.bestPerformance > bestMascotClass.bestPerformance ||
      (stat.bestPerformance === bestMascotClass.bestPerformance && stat.bestRank < bestMascotClass.bestRank) ||
      (stat.bestPerformance === bestMascotClass.bestPerformance &&
        stat.bestRank === bestMascotClass.bestRank &&
        stat.events > bestMascotClass.events) ||
      (stat.bestPerformance === bestMascotClass.bestPerformance &&
        stat.bestRank === bestMascotClass.bestRank &&
        stat.events === bestMascotClass.events &&
        (classOrderIdx.get(id) ?? 99) < (classOrderIdx.get(bestMascotClass.id) ?? 99))
    ) {
      bestMascotClass = {
        id,
        name: CONTEST_CLASSES[id].name,
        bestPerformance: stat.bestPerformance,
        bestRank: stat.bestRank,
        events: stat.events,
      };
    }
  }

  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const peakTier = tierForRating(peakRating, rankLadder)?.name ?? "Bit";

  return {
    eventsPlayed: ordered.length,
    startRating: first.oldRating,
    endRating: last.newRating,
    peakRating,
    netGain,
    peakTier,
    bestMascotClass,
  };
}
