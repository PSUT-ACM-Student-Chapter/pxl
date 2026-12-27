import "server-only";
import { desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, icpcContests, icpcTeams, minidivPlayers, minidivs, tournamentPlayers, tournaments, users } from "@/db";
import {
  normalizeDeliveryMode,
  normalizeProblemSource,
  type UnifiedClubContest,
} from "./contests-unified-rules";
import { formatParticipantModeLabel } from "./icpc-registration";
import { resolveIcpcContestStatus } from "./icpc-rules";
import { getGlobalTtlCache } from "./icpc-runtime-cache";

const UNIFIED_CACHE_TTL_MS = 20_000;

type RawUnifiedSnapshot = {
  icpcRows: Array<{
    id: string;
    slug: string;
    title: string;
    status: "draft" | "scheduled" | "running" | "ended" | "archived";
    participantMode: "team" | "solo" | "both";
    startsAt: Date;
    endsAt: Date;
    arenaRated: boolean;
    deliveryMode: "online" | "onsite" | "hybrid";
    venue: string | null;
    problemSource: "polygon" | "codeforces" | "links" | "mixed";
    createdAt: Date;
  }>;
  tourneyRows: Array<{
    id: string;
    title: string;
    format: "knockout" | "swiss";
    status: "draft" | "registration" | "running" | "finished" | "cancelled";
    maxPlayers: number;
    matchDurationMin: number;
    arenaRated: boolean;
    startsAt: Date | null;
    deliveryMode: "online" | "onsite" | "hybrid";
    venue: string | null;
    problemSource: "polygon" | "codeforces" | "links" | "mixed";
    createdAt: Date;
    winnerHandle: string | null;
  }>;
  divRows: Array<{
    id: string;
    title: string;
    status: "lobby" | "running" | "finished" | "cancelled";
    problemCount: number;
    durationMin: number;
    startsAt: Date | null;
    deliveryMode: "online" | "onsite" | "hybrid";
    venue: string | null;
    problemSource: "polygon" | "codeforces" | "links" | "mixed";
    createdAt: Date;
    winnerHandle: string | null;
  }>;
  icpcCountMap: ReadonlyMap<string, number>;
  tourneyCountMap: ReadonlyMap<string, number>;
  divCountMap: ReadonlyMap<string, number>;
};

const unifiedSnapshotCache = getGlobalTtlCache<RawUnifiedSnapshot>("__pxlUnifiedContests", 16);

/** Clear cached `/contests` hub snapshots after any ICPC, Tournament, or Mini Div mutation. */
export function invalidateUnifiedContestsCache(): void {
  unifiedSnapshotCache.clear();
}

function formatDurationMin(totalMin: number): string {
  const m = Math.max(1, Math.round(totalMin));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h ? `${h}h${rem ? ` ${rem}m` : ""}` : `${m}m`;
}

export type UnifiedClubQueryOptions = {
  includeIcpc: boolean;
  includeTournaments: boolean;
  includeMinidivs: boolean;
  canManageIcpc: boolean;
  canManageTournaments?: boolean;
  nowMs: number;
};

async function loadUnifiedSnapshot(opts: Omit<UnifiedClubQueryOptions, "nowMs">): Promise<RawUnifiedSnapshot> {
  const { includeIcpc, includeTournaments, includeMinidivs, canManageIcpc, canManageTournaments = false } = opts;
  const cacheKey = `${Number(includeIcpc)}:${Number(includeTournaments)}:${Number(includeMinidivs)}:${Number(canManageIcpc)}:${Number(canManageTournaments)}`;

  return unifiedSnapshotCache.getOrLoad(cacheKey, UNIFIED_CACHE_TTL_MS, async () => {
    const [icpcRows, tourneyRows, divRows] = await Promise.all([
      includeIcpc
        ? db
            .select({
              id: icpcContests.id,
              slug: icpcContests.slug,
              title: icpcContests.title,
              status: icpcContests.status,
              participantMode: icpcContests.participantMode,
              startsAt: icpcContests.startsAt,
              endsAt: icpcContests.endsAt,
              arenaRated: icpcContests.arenaRated,
              deliveryMode: icpcContests.deliveryMode,
              venue: icpcContests.venue,
              problemSource: icpcContests.problemSource,
              createdAt: icpcContests.createdAt,
            })
            .from(icpcContests)
            .where(canManageIcpc ? undefined : ne(icpcContests.status, "draft"))
            .orderBy(
              desc(sql`(${icpcContests.status} in ('running', 'scheduled', 'draft'))`),
              desc(icpcContests.startsAt),
            )
            .limit(40)
        : Promise.resolve([]),
      includeTournaments
        ? db
            .select({
              id: tournaments.id,
              title: tournaments.title,
              format: tournaments.format,
              status: tournaments.status,
              maxPlayers: tournaments.maxPlayers,
              matchDurationMin: tournaments.matchDurationMin,
              arenaRated: tournaments.arenaRated,
              startsAt: tournaments.startsAt,
              deliveryMode: tournaments.deliveryMode,
              venue: tournaments.venue,
              problemSource: tournaments.problemSource,
              createdAt: tournaments.createdAt,
              winnerHandle: users.cfHandle,
            })
            .from(tournaments)
            .leftJoin(users, eq(users.id, tournaments.winnerId))
            .where(
              canManageTournaments
                ? ne(tournaments.status, "cancelled")
                : inArray(tournaments.status, ["registration", "running", "finished"]),
            )
            .orderBy(
              desc(sql`(${tournaments.status} in ('running', 'registration', 'draft'))`),
              desc(tournaments.createdAt),
            )
            .limit(40)
        : Promise.resolve([]),
      includeMinidivs
        ? db
            .select({
              id: minidivs.id,
              title: minidivs.title,
              status: minidivs.status,
              problemCount: minidivs.problemCount,
              durationMin: minidivs.durationMin,
              startsAt: minidivs.startsAt,
              deliveryMode: minidivs.deliveryMode,
              venue: minidivs.venue,
              problemSource: minidivs.problemSource,
              createdAt: minidivs.createdAt,
              winnerHandle: users.cfHandle,
            })
            .from(minidivs)
            .leftJoin(users, eq(users.id, minidivs.winnerId))
            .where(ne(minidivs.status, "cancelled"))
            .orderBy(
              desc(sql`(${minidivs.status} in ('running', 'lobby'))`),
              desc(minidivs.createdAt),
            )
            .limit(40)
        : Promise.resolve([]),
    ]);

    const icpcIds = icpcRows.map((r) => r.id);
    const tourneyIds = tourneyRows.map((r) => r.id);
    const divIds = divRows.map((r) => r.id);

    const [icpcCounts, tourneyCounts, divCounts] = await Promise.all([
      icpcIds.length
        ? db
            .select({ id: icpcTeams.contestId, n: sql<number>`count(*)::int` })
            .from(icpcTeams)
            .where(inArray(icpcTeams.contestId, icpcIds))
            .groupBy(icpcTeams.contestId)
        : Promise.resolve([]),
      tourneyIds.length
        ? db
            .select({ id: tournamentPlayers.tournamentId, n: sql<number>`count(*)::int` })
            .from(tournamentPlayers)
            .where(inArray(tournamentPlayers.tournamentId, tourneyIds))
            .groupBy(tournamentPlayers.tournamentId)
        : Promise.resolve([]),
      divIds.length
        ? db
            .select({ id: minidivPlayers.minidivId, n: sql<number>`count(*)::int` })
            .from(minidivPlayers)
            .where(inArray(minidivPlayers.minidivId, divIds))
            .groupBy(minidivPlayers.minidivId)
        : Promise.resolve([]),
    ]);

    return {
      icpcRows,
      tourneyRows,
      divRows,
      icpcCountMap: new Map(icpcCounts.map((c) => [c.id, c.n])),
      tourneyCountMap: new Map(tourneyCounts.map((c) => [c.id, c.n])),
      divCountMap: new Map(divCounts.map((c) => [c.id, c.n])),
    };
  });
}

/**
 * Load recent and upcoming PSUT ICPC contests, Tournaments, and Mini Divs using a
 * 20s singleflight TTL cache so contest-start spikes don't fan out to Postgres.
 */
export async function listUnifiedClubContests(opts: UnifiedClubQueryOptions): Promise<UnifiedClubContest[]> {
  const { nowMs, canManageIcpc, ...cacheOpts } = opts;
  const { icpcRows, tourneyRows, divRows, icpcCountMap, tourneyCountMap, divCountMap } =
    await loadUnifiedSnapshot({ ...cacheOpts, canManageIcpc });

  const items: UnifiedClubContest[] = [];

  for (const c of icpcRows) {
    const effective = resolveIcpcContestStatus(c.status, c.startsAt, c.endsAt, nowMs);
    const isLive = effective === "running";
    const isActive = effective === "draft" || effective === "scheduled" || effective === "running";
    const durationMin = Math.max(1, Math.round((c.endsAt.getTime() - c.startsAt.getTime()) / 60_000));
    const teamsN = icpcCountMap.get(c.id) ?? 0;
    const modeLabel = formatParticipantModeLabel(c.participantMode);
    const slugEncoded = encodeURIComponent(c.slug);
    const hubHref = `/icpc/${slugEncoded}`;

    items.push({
      key: `icpc:${c.id}`,
      kind: "icpc",
      id: c.id,
      title: c.title,
      status: effective,
      isLive,
      isActive,
      deliveryMode: normalizeDeliveryMode(c.deliveryMode, "onsite"),
      venue: c.venue,
      problemSource: normalizeProblemSource(c.problemSource, "polygon"),
      startsAtMs: c.startsAt.getTime(),
      sortTimeMs: c.startsAt.getTime(),
      meta: `${formatDurationMin(durationMin)} · ${modeLabel}${teamsN > 0 ? ` · ${teamsN} registered` : ""}`,
      href: hubHref,
      primaryCta: isLive ? "Enter ▶" : isActive ? "Open hub" : "Scoreboard",
      primaryVariant: isLive ? "danger" : isActive ? "primary" : "secondary",
      secondaryHref: canManageIcpc ? `/icpc/${slugEncoded}/admin` : undefined,
      secondaryLabel: canManageIcpc ? "Studio" : undefined,
      extraBadges: [
        ...(effective === "draft" ? [{ label: "Draft", tone: "neutral" as const }] : []),
        ...(c.arenaRated ? [{ label: "Rated", tone: "info" as const }] : []),
      ],
    });
  }

  for (const t of tourneyRows) {
    const isLive = t.status === "running";
    const isDraft = t.status === "draft";
    const isActive = isDraft || t.status === "registration" || isLive;
    const playersN = tourneyCountMap.get(t.id) ?? 0;
    const formatLabel = t.format === "swiss" ? "Swiss" : "Knockout";
    const href = `/tournaments/${t.id}`;

    items.push({
      key: `tournament:${t.id}`,
      kind: "tournament",
      id: t.id,
      title: t.title,
      status: t.status,
      isLive,
      isActive,
      deliveryMode: normalizeDeliveryMode(t.deliveryMode, "online"),
      venue: t.venue,
      problemSource: normalizeProblemSource(t.problemSource, "codeforces"),
      startsAtMs: t.startsAt ? t.startsAt.getTime() : null,
      sortTimeMs: t.startsAt ? t.startsAt.getTime() : t.createdAt.getTime(),
      meta: `${formatLabel} · ${playersN}/${t.maxPlayers} players · ${t.matchDurationMin}m matches${t.winnerHandle ? ` · 🏆 ${t.winnerHandle}` : ""}`,
      href,
      primaryCta: isLive
        ? "Live bracket ▶"
        : t.status === "registration"
          ? "Join bracket"
          : isDraft
            ? "Setup"
            : "Results",
      primaryVariant: isLive ? "danger" : t.status === "registration" ? "primary" : "secondary",
      extraBadges: [
        ...(isDraft ? [{ label: "Draft", tone: "neutral" as const }] : []),
        ...(t.status === "registration" ? [{ label: "Open", tone: "warning" as const }] : []),
        ...(t.arenaRated ? [{ label: "Rated", tone: "info" as const }] : []),
      ],
    });
  }

  for (const d of divRows) {
    const isLive = d.status === "running";
    const isActive = d.status === "lobby" || isLive;
    const playersN = divCountMap.get(d.id) ?? 0;
    const href = `/minidiv/${d.id}`;

    items.push({
      key: `minidiv:${d.id}`,
      kind: "minidiv",
      id: d.id,
      title: d.title,
      status: d.status,
      isLive,
      isActive,
      deliveryMode: normalizeDeliveryMode(d.deliveryMode, "online"),
      venue: d.venue,
      problemSource: normalizeProblemSource(d.problemSource, "codeforces"),
      startsAtMs: d.startsAt ? d.startsAt.getTime() : null,
      sortTimeMs: d.startsAt ? d.startsAt.getTime() : d.createdAt.getTime(),
      meta: `${d.problemCount} problems · ${formatDurationMin(d.durationMin)} · ${playersN} player${playersN === 1 ? "" : "s"}${d.winnerHandle ? ` · 🏆 ${d.winnerHandle}` : ""}`,
      href,
      primaryCta: isLive ? "Standings ▶" : d.status === "lobby" ? "Join lobby ▶" : "Results",
      primaryVariant: isLive ? "danger" : d.status === "lobby" ? "primary" : "secondary",
    });
  }

  return items;
}
