import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  contestStageDecks,
  db,
  icpcContests,
  icpcTeams,
  minidivPlayers,
  minidivs,
  teamMembers,
  teams,
  tournamentMatches,
  tournamentPlayers,
  tournaments,
  users,
} from "@/db";
import type { currentUser } from "./auth";
import { baseUrl } from "./base-url";
import { deliveryBadge, problemSourceBadge } from "./contests-unified-rules";
import { hasAnyIcpcPermission } from "./icpc";
import { computeCachedContestScoreboard, getEffectiveContestState } from "./icpc-control-plane";
import { formatParticipantModeLabel, normalizeParticipantMode as normalizeIcpcParticipantMode } from "./icpc-registration";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { policyForUser, type ArenaPolicy } from "./policy";
import type { ArenaFeatureKey } from "./policy-catalog";
import {
  clampRevealCount,
  isStageDrawLocked,
  MAX_STAGE_REVEAL_COUNT,
  normalizeCustomSlides,
  type StageContestKind,
  type StageContestSnapshot,
  type StageCustomSlide,
  type StagePodiumEntry,
} from "./stage-mode-rules";
import {
  computeSwissStandings,
  normalizeTierConfig,
  resolveStudentTier,
  resolveTeamTier,
  roundLabel,
  tierLabelFor,
  type TournamentDifficulty,
} from "./tournament-engine";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StageViewer = Awaited<ReturnType<typeof currentUser>>;

export type StageLoadResult = {
  snapshot: StageContestSnapshot;
  canManage: boolean;
};

export type ResolvedContestRef =
  | { kind: "tournament"; id: string; title: string; createdBy: string | null; createdAt: Date; drawSeed: string | null; status: string }
  | { kind: "icpc"; id: string; title: string; slug: string; status: string; createdAt: Date }
  | { kind: "minidiv"; id: string; title: string; hostId: string; status: string; createdAt: Date };

type CachedStageSnapshot = Omit<StageContestSnapshot, "joinUrl">;

const STAGE_CACHE_TTL_MS = 4_000;
const stageSnapshotCache = getGlobalTtlCache<CachedStageSnapshot | null>("stage:snapshot", 64);
const stageRefCache = getGlobalTtlCache<ResolvedContestRef | null>("stage:ref", 128);

export function featureKeyForStageKind(kind: StageContestKind): ArenaFeatureKey {
  if (kind === "icpc") return "icpc";
  if (kind === "minidiv") return "minidiv";
  return "tournaments";
}

function deterministicFallbackSeed(kind: StageContestKind, id: string, createdAt: Date): string {
  return createHash("sha256")
    .update(`pxl-stage:${kind}:${id}:${createdAt.toISOString()}`)
    .digest("hex")
    .slice(0, 16);
}

function effectiveInitialSeed(ref: ResolvedContestRef): string {
  if (ref.kind === "tournament" && ref.drawSeed) return ref.drawSeed;
  return deterministicFallbackSeed(ref.kind, ref.id, ref.createdAt);
}

export function invalidateStageSnapshotCache(contestId: string) {
  stageSnapshotCache.delete(`${contestId}:mgr`);
  stageSnapshotCache.delete(`${contestId}:pub`);
  stageRefCache.delete(contestId);
}

async function queryStageContestRef(id: string): Promise<ResolvedContestRef | null> {
  if (!UUID_RE.test(id)) return null;
  const [[tourney], [icpc], [md]] = await Promise.all([
    db
      .select({
        id: tournaments.id,
        title: tournaments.title,
        createdBy: tournaments.createdBy,
        createdAt: tournaments.createdAt,
        drawSeed: tournaments.drawSeed,
        status: tournaments.status,
      })
      .from(tournaments)
      .where(eq(tournaments.id, id))
      .limit(1),
    db
      .select({
        id: icpcContests.id,
        title: icpcContests.title,
        slug: icpcContests.slug,
        status: icpcContests.status,
        createdAt: icpcContests.createdAt,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, id))
      .limit(1),
    db
      .select({
        id: minidivs.id,
        title: minidivs.title,
        hostId: minidivs.hostId,
        status: minidivs.status,
        createdAt: minidivs.createdAt,
      })
      .from(minidivs)
      .where(eq(minidivs.id, id))
      .limit(1),
  ]);

  if (tourney) return { kind: "tournament", ...tourney };
  if (icpc) return { kind: "icpc", ...icpc };
  if (md) return { kind: "minidiv", ...md };
  return null;
}

/** Resolve which contest table a UUID belongs to (4s coalesced cache for read paths, fresh for writes). */
export async function resolveStageContestRef(id: string, opts?: { fresh?: boolean }): Promise<ResolvedContestRef | null> {
  if (!UUID_RE.test(id)) return null;
  if (opts?.fresh) return queryStageContestRef(id);
  return stageRefCache.getOrLoad(id, STAGE_CACHE_TTL_MS, () => queryStageContestRef(id), (v) => v !== null);
}

/** Check whether the viewer can manage Stage Mode slides & live draw reveals, reusing a pre-evaluated ArenaPolicy when available. */
export async function canManageStageContest(
  ref: ResolvedContestRef,
  viewer: StageViewer,
  preloadedPolicy?: ArenaPolicy,
): Promise<boolean> {
  if (!viewer) return false;
  if (viewer.isAdmin) return true;
  if (ref.kind === "tournament") {
    if (ref.createdBy && ref.createdBy === viewer.id) return true;
    const policy = preloadedPolicy ?? (await policyForUser(viewer));
    return policy.can("tournaments.manage");
  }
  if (ref.kind === "icpc") {
    return hasAnyIcpcPermission(viewer, ["icpc.manage", "icpc.judge"], ref.id);
  }
  if (ref.hostId === viewer.id) return true;
  const policy = preloadedPolicy ?? (await policyForUser(viewer));
  return policy.can("club.games");
}

function formatDurationMinutes(min: number): string {
  if (min >= 60) {
    const h = Math.floor(min / 60);
    const rem = min % 60;
    return rem ? `${h}h ${rem}m` : `${h} hour${h === 1 ? "" : "s"}`;
  }
  return `${min} min`;
}

async function loadDeckRow(kind: StageContestKind, contestId: string) {
  const [deck] = await db
    .select({
      drawSeed: contestStageDecks.drawSeed,
      drawRevealCount: contestStageDecks.drawRevealCount,
      customSlides: contestStageDecks.customSlides,
    })
    .from(contestStageDecks)
    .where(and(eq(contestStageDecks.contestKind, kind), eq(contestStageDecks.contestId, contestId)))
    .limit(1);
  return deck ?? null;
}

/** Lean tournament snapshot query for Stage Mode (skips duels, problem bank, and viewer eligibility). */
async function buildTournamentStageSnapshot(
  tournamentId: string,
  canManage: boolean,
): Promise<CachedStageSnapshot | null> {
  const [[t], deck] = await Promise.all([
    db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1),
    loadDeckRow("tournament", tournamentId),
  ]);
  if (!t) return null;
  if (t.status === "draft" && !canManage) return null;

  const tierConfig = normalizeTierConfig(t.tierConfig);
  const showTiers = tierConfig.publicVisible || canManage;
  const cutoffs = { easyMaxRating: t.easyMaxRating, mediumMaxRating: t.mediumMaxRating };

  const [playerRows, matchRows] = await Promise.all([
    db
      .select({
        userId: tournamentPlayers.userId,
        seed: tournamentPlayers.seed,
        ratingAtReg: tournamentPlayers.ratingAtReg,
        points: tournamentPlayers.points,
        buchholz: tournamentPlayers.buchholz,
        tierOverride: tournamentPlayers.tierOverride,
        teamId: tournamentPlayers.teamId,
        seatLabel: tournamentPlayers.seatLabel,
        rosterUserIds: tournamentPlayers.rosterUserIds,
        registeredAt: tournamentPlayers.registeredAt,
        handle: users.cfHandle,
        name: users.name,
        cfRating: users.cfRating,
        skillTier: users.skillTier,
      })
      .from(tournamentPlayers)
      .innerJoin(users, eq(users.id, tournamentPlayers.userId))
      .where(eq(tournamentPlayers.tournamentId, tournamentId))
      .orderBy(
        sql`${tournamentPlayers.seed} asc nulls last`,
        desc(tournamentPlayers.points),
        desc(tournamentPlayers.buchholz),
        asc(tournamentPlayers.registeredAt),
      ),
    db
      .select({
        id: tournamentMatches.id,
        round: tournamentMatches.round,
        slot: tournamentMatches.slot,
        status: tournamentMatches.status,
        difficulty: tournamentMatches.difficulty,
        playerAId: tournamentMatches.playerAId,
        playerBId: tournamentMatches.playerBId,
        winnerId: tournamentMatches.winnerId,
        isDraw: tournamentMatches.isDraw,
        seatA: tournamentMatches.seatA,
        seatB: tournamentMatches.seatB,
      })
      .from(tournamentMatches)
      .where(eq(tournamentMatches.tournamentId, tournamentId))
      .orderBy(asc(tournamentMatches.round), asc(tournamentMatches.slot)),
  ]);

  const teamIds = [...new Set(playerRows.map((p) => p.teamId).filter((x): x is string => Boolean(x)))];
  const frozenUserIds = [...new Set(playerRows.flatMap((p) => (p.teamId ? p.rosterUserIds : [])))];
  const fallbackTeamIds = playerRows
    .filter((p) => p.teamId && p.rosterUserIds.length === 0)
    .map((p) => p.teamId as string);

  const [teamRows, frozenUserRows, fallbackRosterRows] = await Promise.all([
    teamIds.length
      ? db.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, teamIds))
      : Promise.resolve([]),
    frozenUserIds.length
      ? db
          .select({ id: users.id, cfRating: users.cfRating, skillTier: users.skillTier })
          .from(users)
          .where(inArray(users.id, frozenUserIds))
      : Promise.resolve([]),
    fallbackTeamIds.length
      ? db
          .select({ teamId: teamMembers.teamId, cfRating: users.cfRating, skillTier: users.skillTier })
          .from(teamMembers)
          .innerJoin(users, eq(users.id, teamMembers.userId))
          .where(inArray(teamMembers.teamId, fallbackTeamIds))
      : Promise.resolve([]),
  ]);

  const teamNameById = new Map(teamRows.map((tr) => [tr.id, tr.name]));
  const frozenUserById = new Map(frozenUserRows.map((u) => [u.id, u]));
  const fallbackByTeam = new Map<string, Array<{ clubTier: TournamentDifficulty | null; rating: number | null }>>();
  for (const m of fallbackRosterRows) {
    const list = fallbackByTeam.get(m.teamId) ?? [];
    list.push({ clubTier: m.skillTier, rating: m.cfRating });
    fallbackByTeam.set(m.teamId, list);
  }

  const playerMap = new Map(
    playerRows.map((p) => {
      const teamName = p.teamId ? teamNameById.get(p.teamId) ?? null : null;
      const members = p.teamId
        ? p.rosterUserIds.length > 0
          ? p.rosterUserIds
              .map((uid) => frozenUserById.get(uid))
              .filter((u): u is NonNullable<typeof u> => Boolean(u))
              .map((u) => ({ clubTier: u.skillTier, rating: u.cfRating }))
          : (fallbackByTeam.get(p.teamId) ?? [])
        : [];
      const resolved = p.teamId
        ? resolveTeamTier({
            override: p.tierOverride,
            members,
            derivation: tierConfig.teamTierDerivation,
            cutoffs,
          })
        : resolveStudentTier({
            override: p.tierOverride,
            clubTier: p.skillTier,
            rating: p.ratingAtReg || p.cfRating || null,
            cutoffs,
          });
      const visibleTier = showTiers ? resolved.tier : null;
      const label = teamName ?? p.handle ?? p.name ?? "Player";
      return [
        p.userId,
        {
          id: p.userId,
          label,
          sublabel: teamName ? `${members.length} members` : (p.ratingAtReg || p.cfRating) ? `CF ${p.ratingAtReg || p.cfRating}` : "Unrated",
          seed: p.seed,
          rating: p.ratingAtReg || p.cfRating || null,
          tierLabel: visibleTier ? tierLabelFor(visibleTier, tierConfig) : null,
          tierKey: visibleTier,
          seatLabel: p.seatLabel,
          isChampion: Boolean(t.status === "finished" && t.winnerId === p.userId),
        },
      ] as const;
    }),
  );

  const drawSeed = t.drawSeed || deck?.drawSeed || deterministicFallbackSeed("tournament", t.id, t.createdAt);

  const round1Matches = matchRows
    .filter((m) => m.round === 1 && m.playerAId && m.playerBId)
    .map((m) => {
      const pA = playerMap.get(m.playerAId!);
      const pB = playerMap.get(m.playerBId!);
      const visibleDiff = showTiers || tierConfig.problemRule !== "tier_matrix" ? m.difficulty : null;
      return {
        id: m.id,
        roundLabel: roundLabel(m.round, t.totalRounds || 1, t.format),
        labelA: pA?.label ?? "TBD",
        labelB: pB?.label ?? "TBD",
        seedA: pA?.seed ?? null,
        seedB: pB?.seed ?? null,
        seatA: m.seatA,
        seatB: m.seatB,
        tierLabel: visibleDiff ? tierLabelFor(visibleDiff, tierConfig) : null,
      };
    });

  const podium: StagePodiumEntry[] = [];
  if (t.status === "finished") {
    if (t.format === "swiss" && playerRows.length > 0) {
      const standings = computeSwissStandings(
        playerRows.map((p) => ({ userId: p.userId, seed: p.seed ?? 999 })),
        matchRows,
      );
      for (const s of standings.slice(0, 3)) {
        podium.push({
          rank: s.rank,
          label: playerMap.get(s.userId)?.label ?? "Player",
          metric: `${(s.points / 2).toFixed(s.points % 2 ? 1 : 0)} pts`,
        });
      }
    } else if (t.winnerId) {
      const winnerLabel = playerMap.get(t.winnerId)?.label;
      if (winnerLabel) podium.push({ rank: 1, label: winnerLabel, metric: "Champion" });
      const finalMatch = [...matchRows].sort((a, b) => b.round - a.round)[0];
      if (finalMatch?.winnerId && finalMatch.playerAId && finalMatch.playerBId) {
        const runnerId = finalMatch.winnerId === finalMatch.playerAId ? finalMatch.playerBId : finalMatch.playerAId;
        const runnerLabel = playerMap.get(runnerId)?.label;
        if (runnerLabel) podium.push({ rank: 2, label: runnerLabel, metric: "Finalist" });
      }
    }
  }

  const seedingLabel =
    t.seedingMode === "random"
      ? "Pure Random"
      : t.seedingMode === "pot_balanced"
        ? "Pot-Balanced (by tier)"
        : "Seeded by rating";
  const sourceLabel = problemSourceBadge(t.problemSource).label;
  const deliveryLabel = deliveryBadge(t.deliveryMode).label;

  const rules = [
    {
      label: "Format",
      value: t.format === "swiss" ? `Swiss · ${t.swissRounds ?? t.totalRounds ?? 4} rounds` : "Single-Elimination Knockout",
      detail: `${t.participantMode === "team" ? "Team vs Team" : "Solo 1v1"} · up to ${t.maxPlayers}`,
    },
    {
      label: "Match Length",
      value: formatDurationMinutes(t.matchDurationMin),
      detail: `Problems: ${sourceLabel}`,
    },
    {
      label: "Draw & Seeding",
      value: seedingLabel,
      detail:
        tierConfig.problemRule === "round_escalating"
          ? "Difficulty escalates each round"
          : showTiers
            ? `${tierLabelFor("easy", tierConfig)} / ${tierLabelFor("medium", tierConfig)} / ${tierLabelFor("hard", tierConfig)}`
            : "Adaptive difficulty per match",
    },
    {
      label: "Venue & Mode",
      value: deliveryLabel,
      detail: t.venue || (t.deliveryMode === "online" ? "Compete from anywhere on PXL Arena" : "Check seat assignments on stage"),
    },
  ];

  const joinPath = `/tournaments/${t.id}`;
  return {
    kind: "tournament",
    id: t.id,
    title: t.title,
    description: t.description || null,
    status: t.status,
    deliveryMode: t.deliveryMode,
    venue: t.venue,
    startsAtIso: t.startsAt?.toISOString() ?? null,
    endsAtIso: null,
    joinPath,
    shortCode: null,
    liveActionUrl: joinPath,
    liveActionLabel: "Open Live Bracket",
    secondaryActionUrl: "/contests",
    secondaryActionLabel: "All Contests",
    registeredCount: playerRows.length,
    maxParticipants: t.maxPlayers,
    participantNoun: t.participantMode === "team" ? "teams" : "players",
    rules,
    participants: [...playerMap.values()],
    lockedMatchups: round1Matches,
    podium,
    drawSeed,
    drawLocked: isStageDrawLocked({ kind: "tournament", status: t.status, hasLockedSeed: Boolean(t.drawSeed) }),
    drawModeLabel: seedingLabel,
    drawRevealCount: deck?.drawRevealCount ?? 0,
    customSlides: normalizeCustomSlides(deck?.customSlides ?? []),
  };
}

async function buildIcpcStageSnapshot(
  contestId: string,
  canManage: boolean,
): Promise<CachedStageSnapshot | null> {
  const [contest] = await db.select().from(icpcContests).where(eq(icpcContests.id, contestId)).limit(1);
  if (!contest) return null;
  if (contest.status === "draft" && !canManage) return null;

  const [effective, teamRows, deck] = await Promise.all([
    getEffectiveContestState(contest),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        affiliation: icpcTeams.affiliation,
        category: icpcTeams.category,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id))
      .orderBy(asc(icpcTeams.name)),
    loadDeckRow("icpc", contest.id),
  ]);

  const activeTeams = teamRows.filter((tm) => !tm.isDisqualified);
  const pMode = normalizeIcpcParticipantMode(contest.participantMode);
  const durationMin = Math.max(1, Math.round((contest.endsAt.getTime() - contest.startsAt.getTime()) / 60_000));
  const drawSeed = deck?.drawSeed || deterministicFallbackSeed("icpc", contest.id, contest.createdAt);

  // Load podium ONLY if ended/archived AND scoreboard is unfrozen (so projectors never spoil the Closing-Ceremony Resolver!)
  const podium: StagePodiumEntry[] = [];
  if ((effective.status === "ended" || effective.status === "archived") && !effective.isEffectivelyFrozen) {
    const sb = await computeCachedContestScoreboard(contest, effective, {
      publicOnly: true,
      actorTeamId: null,
      scope: "official",
    }).catch(() => null);
    if (sb?.rows?.length) {
      for (const row of sb.rows.slice(0, 3)) {
        podium.push({
          rank: row.rank,
          label: row.teamName,
          metric: `${row.solved} solved · ${row.penalty} pen`,
        });
      }
    }
  }

  const encodedSlug = encodeURIComponent(contest.slug);
  const joinPath = `/c/${encodeURIComponent(contest.shortCode)}`;
  const hubPath = `/icpc/${encodedSlug}`;

  const rules = [
    {
      label: "Format",
      value: `ICPC · ${formatParticipantModeLabel(pMode)}`,
      detail: contest.judgingMode === "manual" ? "Manual review" : "Automatic judging",
    },
    {
      label: "Duration & Freeze",
      value: formatDurationMinutes(durationMin),
      detail:
        contest.freezeMinutesBeforeEnd > 0
          ? `Scoreboard freezes last ${contest.freezeMinutesBeforeEnd} min`
          : "No scoreboard freeze",
    },
    {
      label: "Problems & IDE",
      value: problemSourceBadge(contest.problemSource).label,
      detail: contest.idePolicy === "strict_ide" ? "Strict PXL IDE lockdown" : "Open IDE policy",
    },
    {
      label: "Venue & Access",
      value: deliveryBadge(contest.deliveryMode).label,
      detail: contest.venue || `Quick join: /c/${contest.shortCode}`,
    },
  ];

  return {
    kind: "icpc",
    id: contest.id,
    title: contest.title,
    description: contest.description || null,
    status: effective.status,
    deliveryMode: contest.deliveryMode,
    venue: contest.venue,
    startsAtIso: contest.startsAt.toISOString(),
    endsAtIso: contest.endsAt.toISOString(),
    joinPath,
    shortCode: contest.shortCode,
    liveActionUrl: hubPath,
    liveActionLabel: "Open Live Scoreboard",
    secondaryActionUrl: canManage ? `${hubPath}/resolver` : `${hubPath}/scoreboard`,
    secondaryActionLabel: canManage ? "Launch ICPC Resolver" : "Full Scoreboard",
    registeredCount: activeTeams.length,
    maxParticipants: null,
    participantNoun: pMode === "solo" ? "players" : "teams",
    rules,
    participants: activeTeams.map((tm) => ({
      id: tm.id,
      label: tm.name,
      sublabel: tm.affiliation || (tm.category !== "official" ? tm.category : null),
      seatLabel: [tm.lab, tm.seat].filter(Boolean).join(" / ") || null,
    })),
    lockedMatchups: [],
    podium,
    drawSeed,
    drawLocked: isStageDrawLocked({ kind: "icpc", status: effective.status }),
    drawModeLabel: "Stage Spotlight & Seat Draw",
    drawRevealCount: deck?.drawRevealCount ?? 0,
    customSlides: normalizeCustomSlides(deck?.customSlides ?? []),
  };
}

async function buildMinidivStageSnapshot(minidivId: string): Promise<CachedStageSnapshot | null> {
  const [[md], playerRows, deck] = await Promise.all([
    db.select().from(minidivs).where(eq(minidivs.id, minidivId)).limit(1),
    db
      .select({
        userId: minidivPlayers.userId,
        cfHandle: users.cfHandle,
        name: users.name,
        cfRating: users.cfRating,
      })
      .from(minidivPlayers)
      .innerJoin(users, eq(users.id, minidivPlayers.userId))
      .where(eq(minidivPlayers.minidivId, minidivId))
      .orderBy(asc(minidivPlayers.joinedAt)),
    loadDeckRow("minidiv", minidivId),
  ]);
  if (!md) return null;

  const drawSeed = deck?.drawSeed || deterministicFallbackSeed("minidiv", md.id, md.createdAt);
  const podium: StagePodiumEntry[] = [];
  if (md.status === "finished" && md.winnerId) {
    const winner = playerRows.find((p) => p.userId === md.winnerId);
    if (winner) {
      podium.push({ rank: 1, label: winner.cfHandle ?? winner.name, metric: "Mini Div Winner" });
    }
  }

  const isPolygon = md.problemSource === "polygon";
  const joinPath = `/minidiv/${md.id}`;
  const rules = [
    {
      label: "Format",
      value: `Mini Div · ${md.problemCount} problems`,
      detail: isPolygon ? "ICPC-style speed round on PXL Native Judge" : "ICPC-style speed round on Codeforces",
    },
    {
      label: "Duration",
      value: formatDurationMinutes(md.durationMin),
      detail: isPolygon ? "Curated Problem Vault set" : md.tag ? `Topic focus: ${md.tag}` : "Mixed Codeforces pool",
    },
    {
      label: "Problem Picking",
      value: problemSourceBadge(md.problemSource).label,
      detail: isPolygon
        ? "Polygon packages judged natively on pxl-worker"
        : `Rating offset: ${md.ratingOffset >= 0 ? `+${md.ratingOffset}` : md.ratingOffset} from lobby avg`,
    },
    {
      label: "Venue & Mode",
      value: deliveryBadge(md.deliveryMode).label,
      detail: md.venue || "Join lobby before kickoff",
    },
  ];

  return {
    kind: "minidiv",
    id: md.id,
    title: md.title,
    description: null,
    status: md.status,
    deliveryMode: md.deliveryMode,
    venue: md.venue,
    startsAtIso: md.startsAt?.toISOString() ?? null,
    endsAtIso: md.endsAt?.toISOString() ?? null,
    joinPath,
    shortCode: null,
    liveActionUrl: joinPath,
    liveActionLabel: "Open Mini Div Room",
    secondaryActionUrl: "/contests",
    secondaryActionLabel: "All Contests",
    registeredCount: playerRows.length,
    maxParticipants: null,
    participantNoun: "players",
    rules,
    participants: playerRows.map((p) => ({
      id: p.userId,
      label: p.cfHandle ?? p.name,
      sublabel: p.cfRating ? `CF ${p.cfRating}` : "Unrated",
      rating: p.cfRating,
      isChampion: Boolean(md.status === "finished" && md.winnerId === p.userId),
    })),
    lockedMatchups: [],
    podium,
    drawSeed,
    drawLocked: isStageDrawLocked({ kind: "minidiv", status: md.status }),
    drawModeLabel: "Spotlight & Matchup Draw",
    drawRevealCount: deck?.drawRevealCount ?? 0,
    customSlides: normalizeCustomSlides(deck?.customSlides ?? []),
  };
}

/**
 * Load live Stage Mode snapshot for any Tournament, ICPC Contest, or Mini Div.
 * Read-only, single-policy-evaluated, globalThis TTL+singleflight cached, and privacy-safe:
 * - Evaluates `policyForUser(viewer)` once for both feature visibility and manager auth.
 * - Computes request-scoped `baseUrl()` outside the shared cache so origins are never cross-request poisoned.
 * - Draft ICPC/Tournament contests return null to non-managers; hidden tiers stay redacted.
 */
export async function loadContestStageData(id: string, viewer: StageViewer): Promise<StageLoadResult | null> {
  const [ref, policy, origin] = await Promise.all([
    resolveStageContestRef(id),
    policyForUser(viewer),
    baseUrl(),
  ]);
  if (!ref) return null;

  if (!policy.feature(featureKeyForStageKind(ref.kind)).visible) return null;
  const canManage = await canManageStageContest(ref, viewer, policy);
  if ((ref.kind === "icpc" || ref.kind === "tournament") && ref.status === "draft" && !canManage) {
    return null;
  }

  const key = `${ref.id}:${canManage ? "mgr" : "pub"}`;
  const cached = await stageSnapshotCache.getOrLoad(
    key,
    STAGE_CACHE_TTL_MS,
    () => {
      if (ref.kind === "tournament") return buildTournamentStageSnapshot(ref.id, canManage);
      if (ref.kind === "icpc") return buildIcpcStageSnapshot(ref.id, canManage);
      return buildMinidivStageSnapshot(ref.id);
    },
    (val) => val !== null,
  );
  if (!cached) return null;

  return {
    canManage,
    snapshot: {
      ...cached,
      joinUrl: `${origin}${cached.joinPath}`,
    },
  };
}

/** Upsert custom organizer slides for a contest's Stage Mode deck (preserving effective draw seed on first insert). */
export async function saveStageCustomSlides(
  ref: ResolvedContestRef,
  userId: string,
  slides: StageCustomSlide[],
): Promise<StageCustomSlide[]> {
  const clean = normalizeCustomSlides(slides);
  const initialSeed = effectiveInitialSeed(ref);
  await db
    .insert(contestStageDecks)
    .values({
      contestKind: ref.kind,
      contestId: ref.id,
      drawSeed: initialSeed,
      drawRevealCount: 0,
      customSlides: clean,
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [contestStageDecks.contestKind, contestStageDecks.contestId],
      set: {
        customSlides: clean,
        updatedBy: userId,
        updatedAt: new Date(),
      },
    });
  invalidateStageSnapshotCache(ref.id);
  return clean;
}

/** Persist the live draw reveal index (preserving effective draw seed on first insert, bounded by server ceiling). */
export async function setStageRevealCount(
  ref: ResolvedContestRef,
  userId: string,
  revealCount: number,
  maxCards = MAX_STAGE_REVEAL_COUNT,
): Promise<number> {
  const safeMax = Number.isFinite(maxCards)
    ? Math.max(1, Math.min(MAX_STAGE_REVEAL_COUNT, Math.floor(maxCards)))
    : MAX_STAGE_REVEAL_COUNT;
  const cleanCount = clampRevealCount(revealCount, safeMax);
  const initialSeed = effectiveInitialSeed(ref);
  await db
    .insert(contestStageDecks)
    .values({
      contestKind: ref.kind,
      contestId: ref.id,
      drawSeed: initialSeed,
      drawRevealCount: cleanCount,
      customSlides: [],
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [contestStageDecks.contestKind, contestStageDecks.contestId],
      set: {
        drawRevealCount: cleanCount,
        updatedBy: userId,
        updatedAt: new Date(),
      },
    });
  invalidateStageSnapshotCache(ref.id);
  return cleanCount;
}

/** Generate a fresh draw seed and reset reveal count (enforces isStageDrawLocked across all 3 contest kinds). */
export async function rerollStageDrawSeed(
  ref: ResolvedContestRef,
  userId: string,
): Promise<{ ok: true; drawSeed: string } | { ok: false; error: string }> {
  const lockedErr = "This contest's draw is already locked. Use Rehearsal mode to preview without changing results.";
  if (ref.kind === "tournament") {
    const [t] = await db
      .select({ status: tournaments.status, drawSeed: tournaments.drawSeed })
      .from(tournaments)
      .where(eq(tournaments.id, ref.id))
      .limit(1);
    if (t && isStageDrawLocked({ kind: "tournament", status: t.status, hasLockedSeed: Boolean(t.drawSeed) })) {
      return { ok: false, error: lockedErr };
    }
  } else if (ref.kind === "icpc") {
    const [contest] = await db.select().from(icpcContests).where(eq(icpcContests.id, ref.id)).limit(1);
    if (contest) {
      const effective = await getEffectiveContestState(contest);
      if (isStageDrawLocked({ kind: "icpc", status: effective.status })) {
        return { ok: false, error: lockedErr };
      }
    }
  } else {
    const [md] = await db
      .select({ status: minidivs.status })
      .from(minidivs)
      .where(eq(minidivs.id, ref.id))
      .limit(1);
    if (md && isStageDrawLocked({ kind: "minidiv", status: md.status })) {
      return { ok: false, error: lockedErr };
    }
  }

  const nextSeed = randomBytes(8).toString("hex");
  await db
    .insert(contestStageDecks)
    .values({
      contestKind: ref.kind,
      contestId: ref.id,
      drawSeed: nextSeed,
      drawRevealCount: 0,
      customSlides: [],
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [contestStageDecks.contestKind, contestStageDecks.contestId],
      set: {
        drawSeed: nextSeed,
        drawRevealCount: 0,
        updatedBy: userId,
        updatedAt: new Date(),
      },
    });
  invalidateStageSnapshotCache(ref.id);
  return { ok: true, drawSeed: nextSeed };
}
