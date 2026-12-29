import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, notInArray, sql } from "drizzle-orm";
import { after } from "next/server";
import {
  normalizeRatingConfig,
  replayDualTracks,
  tierDisplayName,
  tierForRating,
  type ArenaRatingConfig,
  type ContestClassId,
  type RatingChangeResult,
  type RatingSourceType,
  type RatingTrack,
  type ReplayEventInput,
  type ReplayEventPayload,
} from "@pxl/rating";
import {
  arenaRatingChanges,
  arenaRatingEvents,
  arenaSemesterRatings,
  db,
  duels,
  icpcContests,
  icpcProblems,
  icpcSubmissionArchives,
  icpcSubmissions,
  icpcTeamMembers,
  icpcTeams,
  semesters,
  tournamentMatches,
  tournaments,
  users,
} from "@/db";
import { logAdmin } from "./admin";
import {
  extractSoloIcpcStandings,
  extractTournamentMatches,
  parseStoredRatingConfig,
  type SoloScoreboardCandidate,
  type TournamentMatchCandidate,
} from "./arena-rating-rules";
import { bustBadgeContext, syncArenaRatingBadges } from "./badges";
import { bustTag, cached } from "./cache";
import { postArenaRatingPublished } from "./discord";
import { notHidden } from "./filters";
import { computeCachedContestScoreboard, getEffectiveContestState } from "./icpc-control-plane";
import { getKv, setKv, tryLock, unlock } from "./kv";
import { allSemesters, currentSemester } from "./semesters";

const CONFIG_KV_KEY = "arena_rating:config";
const REPLAY_LOCK_NAME = "arena-rating-replay";

export type ArenaRatingEventRow = typeof arenaRatingEvents.$inferSelect;
type AdminActor = { id: string; email: string; cfHandle: string | null };

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Config in kv (cached for reads, uncached fresh read for write/replay paths)
// ---------------------------------------------------------------------------

async function loadFreshArenaRatingConfig(): Promise<ArenaRatingConfig> {
  const raw = await getKv(CONFIG_KV_KEY);
  return parseStoredRatingConfig(raw);
}

const loadConfigCached = cached(
  loadFreshArenaRatingConfig,
  ["arena:rating-config"],
  { revalidate: 300, tags: ["arena-ratings"] },
);

export async function getArenaRatingConfig(): Promise<ArenaRatingConfig> {
  return loadConfigCached();
}

export async function saveArenaRatingConfig(
  actor: AdminActor,
  rawConfig: unknown,
): Promise<Result<{ config: ArenaRatingConfig }>> {
  const config = normalizeRatingConfig(rawConfig);
  await setKv(CONFIG_KV_KEY, JSON.stringify(config));
  await logAdmin(actor, "arena_rating.config", "arena_rating:config", `preset=${config.preset}, ladder=${config.rankLadder}`);
  bustTag("arena-ratings");
  bustTag("boards");
  return { ok: true, config };
}

// ---------------------------------------------------------------------------
// Source Extractors (Solo ICPC & Tournaments)
// ---------------------------------------------------------------------------

export type ExtractedEventBundle = {
  sourceType: RatingSourceType;
  sourceId: string;
  title: string;
  contestClass: ContestClassId | null;
  occurredAt: Date;
  semesterId: string;
  weight: number;
  payload: ReplayEventPayload;
  warnings: string[];
  skippedSummary: string | null;
  unlinkedOfficial: Array<{ teamId: string; teamName: string }>;
};

async function resolveSemesterIdForInstant(at: Date): Promise<string> {
  const list = await allSemesters(); // newest startsAt first
  const ms = at.getTime();
  for (const s of list) {
    if (ms >= s.startsAt.getTime() && (!s.endsAt || ms <= s.endsAt.getTime())) {
      return s.id;
    }
  }
  // Fallback for inter-semester breaks: nearest preceding semester, else oldest/current.
  for (const s of list) {
    if (ms >= s.startsAt.getTime()) return s.id;
  }
  const cur = await currentSemester();
  return cur.id;
}

function weightForSource(sourceType: RatingSourceType, config: ArenaRatingConfig): number {
  if (sourceType === "tournament") return config.weights.tournamentMatch;
  if (sourceType === "minidiv") return config.weights.minidiv;
  return config.weights.icpcSolo;
}

export async function extractIcpcSoloEvent(
  contestId: string,
  config: ArenaRatingConfig,
): Promise<Result<{ bundle: ExtractedEventBundle }>> {
  const [contest] = await db.select().from(icpcContests).where(eq(icpcContests.id, contestId));
  if (!contest) return { ok: false, error: "Contest not found." };
  if (contest.participantMode !== "solo") {
    return { ok: false, error: "Only Solo ICPC contests can be rated for Solo Arena Rating." };
  }
  if (!contest.arenaRated) {
    return { ok: false, error: "This contest was not created as an Arena Rated round." };
  }

  const effective = await getEffectiveContestState(contest);

  if (effective.status !== "ended" && effective.status !== "archived") {
    return { ok: false, error: "Wait until the contest has ended before publishing ratings." };
  }
  if (effective.isEffectivelyFrozen) {
    return { ok: false, error: "Unfreeze the scoreboard first so final standings are settled." };
  }

  const [board, teams, members, nativeSubs, archiveSubs, anyProblem] = await Promise.all([
    computeCachedContestScoreboard(contest, effective, {
      publicOnly: false,
      actorTeamId: null,
      scope: "official",
      ttlMs: 0,
    }),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        category: icpcTeams.category,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
    db
      .select({
        teamId: icpcTeamMembers.teamId,
        userId: icpcTeamMembers.userId,
        testExpiresAt: users.testExpiresAt,
      })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .leftJoin(users, eq(icpcTeamMembers.userId, users.id))
      .where(eq(icpcTeams.contestId, contest.id)),
    db
      .selectDistinct({ teamId: icpcSubmissions.teamId })
      .from(icpcSubmissions)
      .where(
        and(
          eq(icpcSubmissions.contestId, contest.id),
          isNotNull(icpcSubmissions.teamId),
          lte(icpcSubmissions.submittedAt, contest.endsAt),
        ),
      ),
    db
      .selectDistinct({ teamId: icpcSubmissionArchives.teamId })
      .from(icpcSubmissionArchives)
      .where(
        and(
          eq(icpcSubmissionArchives.contestId, contest.id),
          lte(icpcSubmissionArchives.submittedAt, contest.endsAt),
        ),
      ),
    db.select({ id: icpcProblems.id }).from(icpcProblems).where(eq(icpcProblems.contestId, contest.id)).limit(1),
  ]);

  if (anyProblem.length === 0) {
    return { ok: false, error: "This contest has no problems." };
  }

  // Block rating publication if any official seat still has pending verdicts.
  const pendingOfficial = board.rows.filter(
    (r) => r.category === "official" && !r.isDisqualified && r.problems.some((c) => c.pending > 0),
  );
  if (pendingOfficial.length > 0) {
    return {
      ok: false,
      error: `${pendingOfficial.length} official seat(s) still have pending submissions. Wait for judging to finish before publishing ratings.`,
    };
  }

  const submittedTeams = new Set<string>();
  for (const r of nativeSubs) if (r.teamId) submittedTeams.add(r.teamId);
  for (const r of archiveSubs) if (r.teamId) submittedTeams.add(r.teamId);

  const usersByTeam = new Map<string, string[]>();
  for (const m of members) {
    // Skip unlinked seats and ephemeral sandbox test accounts.
    if (!m.userId || m.testExpiresAt != null) continue;
    const arr = usersByTeam.get(m.teamId) ?? [];
    arr.push(m.userId);
    usersByTeam.set(m.teamId, arr);
  }

  const teamMeta = new Map(teams.map((t) => [t.id, t]));
  const candidates: SoloScoreboardCandidate[] = board.rows.map((row) => {
    const t = teamMeta.get(row.teamId);
    const cellActivity = row.problems.some((c) => c.solved || c.attempts > 0 || c.pending > 0);
    return {
      teamId: row.teamId,
      teamName: t?.name ?? row.teamName,
      category: t?.category ?? row.category,
      isDisqualified: t?.isDisqualified ?? row.isDisqualified,
      rank: row.rank,
      solved: row.solved,
      penalty: row.penalty,
      hasSubmission: cellActivity || submittedTeams.has(row.teamId),
      linkedUserIds: usersByTeam.get(row.teamId) ?? [],
    };
  });

  const extracted = extractSoloIcpcStandings(candidates, config);
  if (extracted.blockingError) {
    return { ok: false, error: extracted.blockingError };
  }

  const occurredAt = contest.endsAt;
  const semesterId = await resolveSemesterIdForInstant(occurredAt);
  const skippedSummary =
    extracted.skippedNoSubmissions.length > 0
      ? `${extracted.skippedNoSubmissions.length} registered contestant${extracted.skippedNoSubmissions.length === 1 ? " had" : "s had"} 0 submissions and ${extracted.skippedNoSubmissions.length === 1 ? "was" : "were"} skipped.`
      : null;

  return {
    ok: true,
    bundle: {
      sourceType: "icpc",
      sourceId: contest.id,
      title: contest.title,
      contestClass: contest.contestClass ?? "bo",
      occurredAt,
      semesterId,
      weight: config.weights.icpcSolo,
      payload: { kind: "standings", standings: extracted.standings },
      warnings: extracted.warnings,
      skippedSummary,
      unlinkedOfficial: extracted.unlinkedOfficial,
    },
  };
}

export async function extractTournamentEvent(
  tournamentId: string,
  config: ArenaRatingConfig,
): Promise<Result<{ bundle: ExtractedEventBundle }>> {
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId));
  if (!t) return { ok: false, error: "Tournament not found." };
  if (t.participantMode !== "solo") {
    return { ok: false, error: "Team tournaments cannot be Arena Rated." };
  }
  if (!t.arenaRated) {
    return { ok: false, error: "This tournament was not created as Arena Rated." };
  }
  if (t.status !== "finished") {
    return { ok: false, error: "Wait until the tournament has finished before publishing ratings." };
  }

  const matchRows = await db
    .select({
      id: tournamentMatches.id,
      round: tournamentMatches.round,
      slot: tournamentMatches.slot,
      status: tournamentMatches.status,
      playerAId: tournamentMatches.playerAId,
      playerBId: tournamentMatches.playerBId,
      winnerId: tournamentMatches.winnerId,
      isDraw: tournamentMatches.isDraw,
      forfeitedBy: tournamentMatches.forfeitedBy,
      finishedAt: duels.finishedAt,
      scheduledAt: tournamentMatches.scheduledAt,
      createdAt: tournamentMatches.createdAt,
    })
    .from(tournamentMatches)
    .leftJoin(duels, eq(tournamentMatches.duelId, duels.id))
    .where(eq(tournamentMatches.tournamentId, t.id));

  // Filter out ephemeral test accounts from tournament matches.
  const allPlayerIds = [
    ...new Set(matchRows.flatMap((m) => [m.playerAId, m.playerBId]).filter((x): x is string => Boolean(x))),
  ];
  const validUsers = allPlayerIds.length
    ? await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, allPlayerIds), isNull(users.testExpiresAt)))
    : [];
  const validSet = new Set(validUsers.map((u) => u.id));

  const candidates: TournamentMatchCandidate[] = matchRows
    .filter((m) => (!m.playerAId || validSet.has(m.playerAId)) && (!m.playerBId || validSet.has(m.playerBId)))
    .map((m) => ({
      id: m.id,
      round: m.round,
      slot: m.slot,
      status: m.status,
      playerAId: m.playerAId,
      playerBId: m.playerBId,
      winnerId: m.winnerId,
      isDraw: m.isDraw,
      forfeitedBy: m.forfeitedBy,
      finishedAt: m.finishedAt ?? m.scheduledAt ?? m.createdAt,
    }));

  const extracted = extractTournamentMatches(candidates, config);
  if (extracted.blockingError) {
    return { ok: false, error: extracted.blockingError };
  }

  // Compute occurredAt from actually played matches only (never skipped byes/forfeits/unplayed slots).
  let latestMs = t.startsAt?.getTime() ?? t.createdAt.getTime();
  for (const m of extracted.matches) {
    const ms = m.finishedAt ? Date.parse(m.finishedAt) : 0;
    if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
  }
  const occurredAt = new Date(latestMs);
  const semesterId = await resolveSemesterIdForInstant(occurredAt);

  return {
    ok: true,
    bundle: {
      sourceType: "tournament",
      sourceId: t.id,
      title: t.title,
      contestClass: null,
      occurredAt,
      semesterId,
      weight: config.weights.tournamentMatch,
      payload: { kind: "matches", matches: extracted.matches },
      warnings: extracted.warnings,
      skippedSummary:
        extracted.skippedForfeits > 0 || extracted.skippedByes > 0
          ? `Excluded ${extracted.skippedByes} bye(s) and ${extracted.skippedForfeits} forfeit(s).`
          : null,
      unlinkedOfficial: [],
    },
  };
}

// ---------------------------------------------------------------------------
// Deterministic Dual-Track Replay (All-Time + Semester)
// ---------------------------------------------------------------------------

export type PreviewChangeRow = RatingChangeResult & {
  userId: string;
  handle: string | null;
  name: string;
  oldTierName: string;
  newTierName: string;
  tierPromoted: boolean;
};

export type RatingEventPreview = {
  title: string;
  sourceType: RatingSourceType;
  sourceId: string;
  contestClass: ContestClassId | null;
  semesterName: string;
  weight: number;
  warnings: string[];
  skippedSummary: string | null;
  unlinkedOfficial: Array<{ teamId: string; teamName: string }>;
  allTime: PreviewChangeRow[];
  semester: PreviewChangeRow[];
};

function mapChangesWithUsers(
  changes: ReadonlyArray<RatingChangeResult>,
  config: ArenaRatingConfig,
  byId: Map<string, { id: string; cfHandle: string | null; name: string }>,
): PreviewChangeRow[] {
  return changes.map((c) => {
    const u = byId.get(c.entityId);
    const oldTier = tierForRating(c.oldRating, config.rankLadder);
    const newTier = tierForRating(c.newRating, config.rankLadder);
    const tierPromoted = Boolean(oldTier && newTier && newTier.minRating > oldTier.minRating);
    return {
      ...c,
      userId: c.entityId,
      handle: u?.cfHandle ?? null,
      name: u?.name ?? "Member",
      oldTierName: tierDisplayName(oldTier, config.rankLadder),
      newTierName: tierDisplayName(newTier, config.rankLadder),
      tierPromoted,
    };
  });
}

function toReplayInput(row: ArenaRatingEventRow, overrideConfig?: ArenaRatingConfig): ReplayEventInput {
  return {
    eventId: row.id,
    semesterId: row.semesterId,
    occurredAt: row.occurredAt.toISOString(),
    weight: overrideConfig ? weightForSource(row.sourceType, overrideConfig) : row.weight,
    config: overrideConfig ?? normalizeRatingConfig(row.configSnapshot),
    payload: row.participantsSnapshot,
  };
}

/**
 * Preview rating changes for a Solo ICPC contest or Tournament without writing to Postgres.
 */
export async function previewSourceRatingEvent(
  sourceType: "icpc" | "tournament",
  sourceId: string,
): Promise<Result<{ preview: RatingEventPreview; alreadyPublished: boolean; existingStatus: "finalized" | "voided" | null }>> {
  const config = await loadFreshArenaRatingConfig();
  const extracted =
    sourceType === "icpc"
      ? await extractIcpcSoloEvent(sourceId, config)
      : await extractTournamentEvent(sourceId, config);
  if (!extracted.ok) return extracted;
  const { bundle } = extracted;

  const [existingEvents, existingSelf, semRow] = await Promise.all([
    db
      .select()
      .from(arenaRatingEvents)
      .where(and(eq(arenaRatingEvents.scope, "solo"), eq(arenaRatingEvents.status, "finalized")))
      .orderBy(asc(arenaRatingEvents.occurredAt), asc(arenaRatingEvents.id)),
    db
      .select()
      .from(arenaRatingEvents)
      .where(
        and(
          eq(arenaRatingEvents.scope, "solo"),
          eq(arenaRatingEvents.sourceType, sourceType),
          eq(arenaRatingEvents.sourceId, sourceId),
        ),
      ),
    db.select({ name: semesters.name }).from(semesters).where(eq(semesters.id, bundle.semesterId)),
  ]);

  const selfRow = existingSelf[0] ?? null;
  const syntheticId = selfRow?.id ?? "00000000-0000-0000-0000-000000000000";

  const inputs: ReplayEventInput[] = existingEvents
    .filter((e) => e.id !== syntheticId)
    .map((e) => toReplayInput(e));
  inputs.push({
    eventId: syntheticId,
    semesterId: bundle.semesterId,
    occurredAt: bundle.occurredAt.toISOString(),
    weight: bundle.weight,
    config,
    payload: bundle.payload,
  });

  const replayed = replayDualTracks(inputs, { defaultConfig: config });
  const allTimeEv = replayed.allTime.events.find((e) => e.eventId === syntheticId)?.changes ?? [];
  const semEv = replayed.semesters.get(bundle.semesterId)?.events.find((e) => e.eventId === syntheticId)?.changes ?? [];

  const allUserIds = [...new Set([...allTimeEv, ...semEv].map((c) => c.entityId))];
  const userRows = allUserIds.length
    ? await db
        .select({ id: users.id, cfHandle: users.cfHandle, name: users.name })
        .from(users)
        .where(inArray(users.id, allUserIds))
    : [];
  const byId = new Map(userRows.map((u) => [u.id, u]));
  const allTime = mapChangesWithUsers(allTimeEv, config, byId);
  const semester = mapChangesWithUsers(semEv, config, byId);

  return {
    ok: true,
    alreadyPublished: selfRow?.status === "finalized",
    existingStatus: selfRow?.status ?? null,
    preview: {
      title: bundle.title,
      sourceType,
      sourceId,
      contestClass: bundle.contestClass,
      semesterName: semRow[0]?.name ?? "Current Semester",
      weight: bundle.weight,
      warnings: bundle.warnings,
      skippedSummary: bundle.skippedSummary,
      unlinkedOfficial: bundle.unlinkedOfficial,
      allTime,
      semester,
    },
  };
}

/**
 * Replays every finalized Solo event deterministically and writes:
 * - `arena_rating_changes` (both `all_time` and `semester` tracks, skipping deleted user FKs safely)
 * - `arena_semester_ratings`
 * - denormalized `users.arenaRating` / `arenaMaxRating` / `arenaMu` / `arenaSigma` / `arenaRatedCount`
 * Must be called inside a transaction while holding `lock:arena-rating-replay`.
 */
async function persistSoloReplayTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  options?: { overrideConfig?: ArenaRatingConfig },
): Promise<{ eventCount: number; ratedUsers: number }> {
  const defaultConfig = options?.overrideConfig ?? (await loadFreshArenaRatingConfig());

  const finalizedEvents = await tx
    .select()
    .from(arenaRatingEvents)
    .where(and(eq(arenaRatingEvents.scope, "solo"), eq(arenaRatingEvents.status, "finalized")))
    .orderBy(asc(arenaRatingEvents.occurredAt), asc(arenaRatingEvents.id));

  const inputs = finalizedEvents.map((e) => toReplayInput(e, options?.overrideConfig));
  const replayed = replayDualTracks(inputs, {
    defaultConfig,
    overrideConfig: options?.overrideConfig,
  });

  // Collect all referenced entityIds and verify which users still exist so a deleted user
  // in an old JSONB snapshot never bricks future replays with FK 23503.
  const referencedIds = [...replayed.allTime.states.keys()];
  const existingUserSet = new Set<string>();
  for (let i = 0; i < referencedIds.length; i += 500) {
    const chunk = referencedIds.slice(i, i + 500);
    const rows = await tx.select({ id: users.id }).from(users).where(inArray(users.id, chunk));
    for (const r of rows) existingUserSet.add(r.id);
  }

  // 1. Rebuild `arena_rating_changes` for solo events cleanly.
  await tx.execute(sql`
    DELETE FROM arena_rating_changes
    WHERE event_id IN (SELECT id FROM arena_rating_events WHERE scope = 'solo')
  `);

  const changeRows: Array<typeof arenaRatingChanges.$inferInsert> = [];
  for (const ev of replayed.allTime.events) {
    for (const c of ev.changes) {
      if (!existingUserSet.has(c.entityId)) continue;
      changeRows.push({
        eventId: ev.eventId,
        track: "all_time",
        semesterId: null,
        userId: c.entityId,
        teamId: null,
        rank: c.rank,
        oldRating: c.oldRating,
        newRating: c.newRating,
        delta: c.delta,
        performance: c.performance,
        muAfter: c.muAfter,
        sigmaAfter: c.sigmaAfter,
        ratedCountAfter: c.ratedCountAfter,
        meta: c.meta,
      });
    }
  }
  for (const [semId, semRes] of replayed.semesters) {
    for (const ev of semRes.events) {
      for (const c of ev.changes) {
        if (!existingUserSet.has(c.entityId)) continue;
        changeRows.push({
          eventId: ev.eventId,
          track: "semester",
          semesterId: semId,
          userId: c.entityId,
          teamId: null,
          rank: c.rank,
          oldRating: c.oldRating,
          newRating: c.newRating,
          delta: c.delta,
          performance: c.performance,
          muAfter: c.muAfter,
          sigmaAfter: c.sigmaAfter,
          ratedCountAfter: c.ratedCountAfter,
          meta: c.meta,
        });
      }
    }
  }

  for (let i = 0; i < changeRows.length; i += 250) {
    await tx.insert(arenaRatingChanges).values(changeRows.slice(i, i + 250));
  }

  // Batch update rated_count (and config/weight if overrideConfig was applied) in 1 query per 200 events.
  if (finalizedEvents.length > 0) {
    const countByEvent = new Map(replayed.allTime.events.map((ev) => [ev.eventId, ev.changes.length]));
    const nowIso = new Date().toISOString();
    const overrideJson = options?.overrideConfig ? JSON.stringify(options.overrideConfig) : null;
    for (let i = 0; i < finalizedEvents.length; i += 200) {
      const slice = finalizedEvents.slice(i, i + 200);
      if (options?.overrideConfig && overrideJson) {
        const valuesSql = sql.join(
          slice.map((ev) => {
            const w = weightForSource(ev.sourceType, options.overrideConfig!);
            const cnt = countByEvent.get(ev.id) ?? 0;
            return sql`(${ev.id}::uuid, ${cnt}::integer, ${w}::double precision)`;
          }),
          sql`, `,
        );
        await tx.execute(sql`
          UPDATE arena_rating_events AS e
          SET
            rated_count = v.rated_count,
            weight = v.weight,
            config_snapshot = ${overrideJson}::jsonb,
            updated_at = ${nowIso}::timestamptz
          FROM (VALUES ${valuesSql}) AS v(id, rated_count, weight)
          WHERE e.id = v.id
        `);
      } else {
        const valuesSql = sql.join(
          slice.map((ev) => sql`(${ev.id}::uuid, ${countByEvent.get(ev.id) ?? 0}::integer)`),
          sql`, `,
        );
        await tx.execute(sql`
          UPDATE arena_rating_events AS e
          SET
            rated_count = v.rated_count,
            updated_at = ${nowIso}::timestamptz
          FROM (VALUES ${valuesSql}) AS v(id, rated_count)
          WHERE e.id = v.id
        `);
      }
    }
  }

  // 2. Rebuild `arena_semester_ratings`.
  await tx.delete(arenaSemesterRatings);
  const semRows: Array<typeof arenaSemesterRatings.$inferInsert> = [];
  const now = new Date();
  for (const [semId, semRes] of replayed.semesters) {
    for (const [userId, st] of semRes.states) {
      if (st.ratedCount <= 0 || !existingUserSet.has(userId)) continue;
      semRows.push({
        semesterId: semId,
        userId,
        rating: st.displayRating,
        maxRating: st.maxRating,
        mu: st.mu,
        sigma: st.sigma,
        ratedCount: st.ratedCount,
        updatedAt: now,
      });
    }
  }
  for (let i = 0; i < semRows.length; i += 250) {
    await tx.insert(arenaSemesterRatings).values(semRows.slice(i, i + 250));
  }

  // 3. Reset any previously rated user who now has 0 finalized events, then batch-update active users.
  const activeUserIds = [...replayed.allTime.states.entries()]
    .filter(([id, st]) => st.ratedCount > 0 && existingUserSet.has(id))
    .map(([id]) => id);

  if (activeUserIds.length === 0) {
    await tx
      .update(users)
      .set({
        arenaRating: null,
        arenaMaxRating: null,
        arenaMu: null,
        arenaSigma: null,
        arenaRatedCount: 0,
      })
      .where(isNotNull(users.arenaRating));
  } else {
    await tx
      .update(users)
      .set({
        arenaRating: null,
        arenaMaxRating: null,
        arenaMu: null,
        arenaSigma: null,
        arenaRatedCount: 0,
      })
      .where(and(isNotNull(users.arenaRating), notInArray(users.id, activeUserIds)));

    const updates = activeUserIds.map((id) => replayed.allTime.states.get(id)!);
    for (let i = 0; i < updates.length; i += 200) {
      const slice = updates.slice(i, i + 200);
      const valuesSql = sql.join(
        slice.map(
          (st) =>
            sql`(${st.entityId}::uuid, ${st.displayRating}::integer, ${st.maxRating}::integer, ${st.mu}::double precision, ${st.sigma}::double precision, ${st.ratedCount}::integer)`,
        ),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE users AS u
        SET
          arena_rating = v.rating,
          arena_max_rating = v.max_rating,
          arena_mu = v.mu,
          arena_sigma = v.sigma,
          arena_rated_count = v.rated_count
        FROM (VALUES ${valuesSql}) AS v(id, rating, max_rating, mu, sigma, rated_count)
        WHERE u.id = v.id
      `);
    }
  }

  return { eventCount: finalizedEvents.length, ratedUsers: activeUserIds.length };
}

/**
 * Publish or recalculate ratings for a Solo ICPC contest or Tournament.
 */
export async function publishSourceRatingEvent(
  actor: AdminActor,
  sourceType: "icpc" | "tournament",
  sourceId: string,
  opts?: { announceDiscord?: boolean; path?: string },
): Promise<Result<{ eventId: string; ratedCount: number; totalEvents: number; announced: boolean }>> {
  const locked = await tryLock(REPLAY_LOCK_NAME, 60_000);
  if (!locked) return { ok: false, error: "Another rating recalculation is running. Please try again in a few seconds." };

  let published: {
    eventId: string;
    ratedCount: number;
    totalEvents: number;
    title: string;
    contestClass: ContestClassId | null;
    rankLadder: ArenaRatingConfig["rankLadder"];
  };

  try {
    const config = await loadFreshArenaRatingConfig();
    const extracted =
      sourceType === "icpc"
        ? await extractIcpcSoloEvent(sourceId, config)
        : await extractTournamentEvent(sourceId, config);
    if (!extracted.ok) return extracted;
    const { bundle } = extracted;

    const participantCount =
      bundle.payload.kind === "standings"
        ? bundle.payload.standings.length
        : new Set(bundle.payload.matches.flatMap((m) => [m.playerAId, m.playerBId])).size;

    const result = await db.transaction(async (tx) => {
      const [ev] = await tx
        .insert(arenaRatingEvents)
        .values({
          scope: "solo",
          sourceType: bundle.sourceType,
          sourceId: bundle.sourceId,
          semesterId: bundle.semesterId,
          title: bundle.title,
          contestClass: bundle.contestClass,
          weight: bundle.weight,
          occurredAt: bundle.occurredAt,
          status: "finalized",
          configSnapshot: config,
          participantsSnapshot: bundle.payload,
          ratedCount: participantCount,
          publishedBy: actor.id,
          publishedAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [arenaRatingEvents.scope, arenaRatingEvents.sourceType, arenaRatingEvents.sourceId],
          set: {
            semesterId: bundle.semesterId,
            title: bundle.title,
            contestClass: bundle.contestClass,
            weight: bundle.weight,
            occurredAt: bundle.occurredAt,
            status: "finalized",
            configSnapshot: config,
            participantsSnapshot: bundle.payload,
            ratedCount: participantCount,
            publishedBy: actor.id,
            updatedAt: new Date(),
          },
        })
        .returning({ id: arenaRatingEvents.id });

      const replay = await persistSoloReplayTx(tx);
      return { eventId: ev.id, ratedCount: participantCount, totalEvents: replay.eventCount };
    });

    await logAdmin(actor, "arena_rating.publish", `${sourceType}:${sourceId}`, `${bundle.title} (${result.ratedCount} rated)`);
    bustTag("arena-ratings");
    bustTag("boards");
    bustBadgeContext();

    published = {
      ...result,
      title: bundle.title,
      contestClass: bundle.contestClass,
      rankLadder: config.rankLadder,
    };
  } finally {
    await unlock(REPLAY_LOCK_NAME);
  }

  // Run external Discord I/O & targeted badge sync OUTSIDE the global replay lock.
  const changeRows = await db
    .select({
      userId: arenaRatingChanges.userId,
      rank: arenaRatingChanges.rank,
      oldRating: arenaRatingChanges.oldRating,
      newRating: arenaRatingChanges.newRating,
      delta: arenaRatingChanges.delta,
      cfHandle: users.cfHandle,
      name: users.name,
      discordId: users.discordId,
      hidden: users.hidden,
      banned: users.banned,
      testExpiresAt: users.testExpiresAt,
    })
    .from(arenaRatingChanges)
    .innerJoin(users, eq(users.id, arenaRatingChanges.userId))
    .where(and(eq(arenaRatingChanges.eventId, published.eventId), eq(arenaRatingChanges.track, "all_time")));

  const publicChangeRows = changeRows.filter(
    (r): r is typeof r & { userId: string } =>
      Boolean(r.userId) && !r.hidden && !r.banned && r.testExpiresAt == null,
  );

  let announced = false;
  if (opts?.announceDiscord !== false && publicChangeRows.length > 0) {
    announced = await postArenaRatingPublished({
      sourceType,
      sourceId,
      title: published.title,
      contestClass: published.contestClass,
      path: opts?.path ?? (sourceType === "tournament" ? `/tournaments/${sourceId}` : "/ratings"),
      rankLadder: published.rankLadder,
      rows: publicChangeRows.map((r) => ({
        userId: r.userId,
        handle: r.cfHandle || r.name || "member",
        discordId: r.discordId,
        rank: r.rank,
        oldRating: r.oldRating,
        newRating: r.newRating,
        delta: r.delta,
      })),
    }).catch((err) => {
      console.error("[arena-rating] discord announce failed", err);
      return false;
    });
  }

  const ratedUserIds = [...new Set(changeRows.map((r) => r.userId).filter((id): id is string => Boolean(id)))];
  if (ratedUserIds.length > 0) {
    await runInBackground(async () => {
      await syncArenaRatingBadges(ratedUserIds, { includeSemesterPodium: true }).catch((err) => {
        console.error("[arena-rating] badge sync failed", err);
      });
    });
  }

  return {
    ok: true,
    eventId: published.eventId,
    ratedCount: published.ratedCount,
    totalEvents: published.totalEvents,
    announced,
  };
}

async function runInBackground(fn: () => Promise<void>) {
  try {
    after(fn);
  } catch {
    await fn();
  }
}

/**
 * Void a previously published rating event and replay all remaining events cleanly.
 */
export async function voidSourceRatingEvent(
  actor: AdminActor,
  sourceType: "icpc" | "tournament",
  sourceId: string,
): Promise<Result<{ totalEvents: number }>> {
  const locked = await tryLock(REPLAY_LOCK_NAME, 60_000);
  if (!locked) return { ok: false, error: "Another rating recalculation is running. Please try again in a few seconds." };

  try {
    const out = await db.transaction(async (tx) => {
      const updated = await tx
        .update(arenaRatingEvents)
        .set({ status: "voided", updatedAt: new Date() })
        .where(
          and(
            eq(arenaRatingEvents.scope, "solo"),
            eq(arenaRatingEvents.sourceType, sourceType),
            eq(arenaRatingEvents.sourceId, sourceId),
          ),
        )
        .returning({ id: arenaRatingEvents.id, title: arenaRatingEvents.title });
      if (updated.length === 0) return null;
      const replay = await persistSoloReplayTx(tx);
      return { title: updated[0].title, totalEvents: replay.eventCount };
    });
    if (!out) return { ok: false, error: "No published rating event found to void." };

    await logAdmin(actor, "arena_rating.void", `${sourceType}:${sourceId}`, out.title);
    bustTag("arena-ratings");
    bustTag("boards");
    bustBadgeContext();
    return { ok: true, totalEvents: out.totalEvents };
  } finally {
    await unlock(REPLAY_LOCK_NAME);
  }
}

/**
 * Preview & execute global recomputation of all finalized solo events using the current `/admin` config.
 */
export async function previewGlobalRecompute(): Promise<{
  eventCount: number;
  topShifts: Array<{ userId: string; handle: string | null; name: string; oldRating: number; newRating: number; delta: number }>;
}> {
  const config = await loadFreshArenaRatingConfig();
  const finalizedEvents = await db
    .select()
    .from(arenaRatingEvents)
    .where(and(eq(arenaRatingEvents.scope, "solo"), eq(arenaRatingEvents.status, "finalized")))
    .orderBy(asc(arenaRatingEvents.occurredAt), asc(arenaRatingEvents.id));

  if (finalizedEvents.length === 0) return { eventCount: 0, topShifts: [] };

  const replayed = replayDualTracks(
    finalizedEvents.map((e) => toReplayInput(e, config)),
    { defaultConfig: config, overrideConfig: config },
  );

  const userIds = [...replayed.allTime.states.keys()];
  const currentUsers = userIds.length
    ? await db
        .select({ id: users.id, cfHandle: users.cfHandle, name: users.name, arenaRating: users.arenaRating })
        .from(users)
        .where(inArray(users.id, userIds))
    : [];
  const byId = new Map(currentUsers.map((u) => [u.id, u]));

  const shifts = [...replayed.allTime.states.values()]
    .filter((st) => byId.has(st.entityId))
    .map((st) => {
      const u = byId.get(st.entityId)!;
      const oldRating = u.arenaRating ?? st.displayRating;
      const delta = st.displayRating - oldRating;
      return {
        userId: st.entityId,
        handle: u.cfHandle ?? null,
        name: u.name,
        oldRating,
        newRating: st.displayRating,
        delta,
      };
    })
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.newRating - a.newRating)
    .slice(0, 12);

  return { eventCount: finalizedEvents.length, topShifts: shifts };
}

export async function recomputeAllRatingsWithCurrentConfig(
  actor: AdminActor,
): Promise<Result<{ eventCount: number; ratedUsers: number }>> {
  const locked = await tryLock(REPLAY_LOCK_NAME, 90_000);
  if (!locked) return { ok: false, error: "Another rating recalculation is running. Please try again in a few seconds." };

  let res: { eventCount: number; ratedUsers: number };
  try {
    const config = await loadFreshArenaRatingConfig();
    res = await db.transaction(async (tx) => persistSoloReplayTx(tx, { overrideConfig: config }));
    await logAdmin(
      actor,
      "arena_rating.recompute_all",
      "solo",
      `Recomputed ${res.eventCount} event(s), ${res.ratedUsers} member(s) with preset=${config.preset}`,
    );
    bustTag("arena-ratings");
    bustTag("boards");
    bustBadgeContext();
  } finally {
    await unlock(REPLAY_LOCK_NAME);
  }

  if (res.ratedUsers > 0) {
    await runInBackground(async () => {
      const rows = await db
        .select({ id: users.id })
        .from(users)
        .where(isNotNull(users.arenaRating));
      const ids = rows.map((r) => r.id);
      if (ids.length > 0) {
        await syncArenaRatingBadges(ids, {
          includeSemesterPodium: true,
          lockKey: "arena:sync-rating-badges",
        }).catch((err) => {
          console.error("[arena-rating] recompute badge sync failed", err);
        });
      }
    });
  }

  return { ok: true, ...res };
}

// ---------------------------------------------------------------------------
// Read Queries (Event Results, Leaderboard, Profile, Admin Ledger)
// ---------------------------------------------------------------------------

export type PublishedEventChangeRow = {
  userId: string;
  handle: string | null;
  name: string;
  rank: number;
  oldRating: number | null;
  newRating: number;
  delta: number;
  performance: number;
  ratedCountAfter: number;
  meta: Record<string, unknown>;
};

export async function getPublishedSourceRatingChanges(sourceType: "icpc" | "tournament", sourceId: string): Promise<{
  event: ArenaRatingEventRow | null;
  semesterName: string | null;
  allTime: PublishedEventChangeRow[];
  semester: PublishedEventChangeRow[];
}> {
  const [ev] = await db
    .select()
    .from(arenaRatingEvents)
    .where(
      and(
        eq(arenaRatingEvents.scope, "solo"),
        eq(arenaRatingEvents.sourceType, sourceType),
        eq(arenaRatingEvents.sourceId, sourceId),
      ),
    );
  if (!ev) return { event: null, semesterName: null, allTime: [], semester: [] };

  const [semRow, rows] = await Promise.all([
    db.select({ name: semesters.name }).from(semesters).where(eq(semesters.id, ev.semesterId)),
    db
      .select({
        track: arenaRatingChanges.track,
        userId: arenaRatingChanges.userId,
        rank: arenaRatingChanges.rank,
        oldRating: arenaRatingChanges.oldRating,
        newRating: arenaRatingChanges.newRating,
        delta: arenaRatingChanges.delta,
        performance: arenaRatingChanges.performance,
        ratedCountAfter: arenaRatingChanges.ratedCountAfter,
        meta: arenaRatingChanges.meta,
        handle: users.cfHandle,
        name: users.name,
      })
      .from(arenaRatingChanges)
      .innerJoin(users, eq(arenaRatingChanges.userId, users.id))
      .where(and(eq(arenaRatingChanges.eventId, ev.id), notHidden))
      .orderBy(asc(arenaRatingChanges.rank), desc(arenaRatingChanges.newRating)),
  ]);

  const toRow = (r: (typeof rows)[number]): PublishedEventChangeRow => ({
    userId: r.userId!,
    handle: r.handle,
    name: r.name,
    rank: r.rank,
    oldRating: r.oldRating,
    newRating: r.newRating,
    delta: r.delta,
    performance: r.performance,
    ratedCountAfter: r.ratedCountAfter,
    meta: (r.meta ?? {}) as Record<string, unknown>,
  });

  return {
    event: ev,
    semesterName: semRow[0]?.name ?? null,
    allTime: rows.filter((r) => r.track === "all_time").map(toRow),
    semester: rows.filter((r) => r.track === "semester").map(toRow),
  };
}

export type ArenaBoardRow = {
  rank: number;
  userId: string;
  handle: string | null;
  name: string;
  avatar: string | null;
  batch: number | null;
  rating: number;
  maxRating: number;
  ratedCount: number;
  lastDelta: number | null;
  lastOldRating: number | null;
  provisional: boolean;
};

/** Fetch only the single most-recent rating change per user via Postgres DISTINCT ON (O(users), not O(users * events)). */
async function latestChangesByUser(
  track: RatingTrack,
  semesterId: string | null,
  userIds: string[],
): Promise<Map<string, { delta: number; oldRating: number | null }>> {
  const out = new Map<string, { delta: number; oldRating: number | null }>();
  if (userIds.length === 0) return out;
  const semFilter = track === "semester" && semesterId ? sql`AND arc.semester_id = ${semesterId}::uuid` : sql``;
  for (let i = 0; i < userIds.length; i += 500) {
    const chunk = userIds.slice(i, i + 500);
    const idList = sql.join(chunk.map((id) => sql`${id}::uuid`), sql`, `);
    const rows = await db.execute<{ user_id: string; delta: number; old_rating: number | null }>(sql`
      SELECT DISTINCT ON (arc.user_id)
        arc.user_id,
        arc.delta,
        arc.old_rating
      FROM arena_rating_changes arc
      INNER JOIN arena_rating_events are ON are.id = arc.event_id
      WHERE arc.track = ${track}
        AND are.status = 'finalized'
        ${semFilter}
        AND arc.user_id IN (${idList})
      ORDER BY arc.user_id, are.occurred_at DESC, are.id DESC
    `);
    for (const r of rows) {
      out.set(r.user_id, { delta: Number(r.delta), oldRating: r.old_rating == null ? null : Number(r.old_rating) });
    }
  }
  return out;
}

const loadArenaLeaderboardCached = cached(
  async (track: RatingTrack, semesterId: string, batch: number, hideProvisional: boolean) => {
    const config = await getArenaRatingConfig();
    const minRated = hideProvisional ? config.provisionalCount : 1;
    const batchFilter = batch > 0 ? eq(users.batch, batch) : undefined;

    if (track === "semester" && semesterId) {
      const semRows = await db
        .select({
          userId: users.id,
          handle: users.cfHandle,
          name: users.name,
          avatar: users.cfAvatar,
          batch: users.batch,
          rating: arenaSemesterRatings.rating,
          maxRating: arenaSemesterRatings.maxRating,
          ratedCount: arenaSemesterRatings.ratedCount,
        })
        .from(arenaSemesterRatings)
        .innerJoin(users, eq(arenaSemesterRatings.userId, users.id))
        .where(
          and(
            eq(arenaSemesterRatings.semesterId, semesterId),
            notHidden,
            batchFilter,
            sql`${arenaSemesterRatings.ratedCount} >= ${minRated}`,
          ),
        )
        .orderBy(desc(arenaSemesterRatings.rating), desc(arenaSemesterRatings.maxRating), asc(users.name));

      const lastByUser = await latestChangesByUser(
        "semester",
        semesterId,
        semRows.map((r) => r.userId),
      );

      return {
        config,
        rows: semRows.map((r, i) => {
          const last = lastByUser.get(r.userId);
          return {
            rank: i + 1,
            userId: r.userId,
            handle: r.handle,
            name: r.name,
            avatar: r.avatar,
            batch: r.batch,
            rating: r.rating,
            maxRating: r.maxRating,
            ratedCount: r.ratedCount,
            lastDelta: last ? last.delta : null,
            lastOldRating: last ? last.oldRating : null,
            provisional: r.ratedCount < config.provisionalCount,
          };
        }),
      };
    }

    const allRows = await db
      .select({
        userId: users.id,
        handle: users.cfHandle,
        name: users.name,
        avatar: users.cfAvatar,
        batch: users.batch,
        rating: users.arenaRating,
        maxRating: users.arenaMaxRating,
        ratedCount: users.arenaRatedCount,
      })
      .from(users)
      .where(
        and(
          notHidden,
          isNotNull(users.arenaRating),
          batchFilter,
          sql`${users.arenaRatedCount} >= ${minRated}`,
        ),
      )
      .orderBy(desc(users.arenaRating), desc(users.arenaMaxRating), asc(users.name));

    const lastByUser = await latestChangesByUser(
      "all_time",
      null,
      allRows.map((r) => r.userId),
    );

    return {
      config,
      rows: allRows.map((r, i) => {
        const last = lastByUser.get(r.userId);
        return {
          rank: i + 1,
          userId: r.userId,
          handle: r.handle,
          name: r.name,
          avatar: r.avatar,
          batch: r.batch,
          rating: r.rating!,
          maxRating: r.maxRating ?? r.rating!,
          ratedCount: r.ratedCount,
          lastDelta: last ? last.delta : null,
          lastOldRating: last ? last.oldRating : null,
          provisional: r.ratedCount < config.provisionalCount,
        };
      }),
    };
  },
  ["arena:leaderboard"],
  { revalidate: 120, tags: ["arena-ratings", "boards"] },
);

export async function getArenaLeaderboard(opts: {
  track: RatingTrack;
  semesterId?: string | null;
  batch?: number;
  hideProvisional?: boolean;
}): Promise<{ rows: ArenaBoardRow[]; config: ArenaRatingConfig }> {
  return loadArenaLeaderboardCached(opts.track, opts.semesterId ?? "", opts.batch ?? 0, Boolean(opts.hideProvisional));
}

export type ProfileArenaRatingPoint = {
  eventId: string;
  sourceType: RatingSourceType;
  sourceId: string;
  href: string;
  title: string;
  contestClass: ContestClassId | null;
  semesterId: string;
  semesterName: string;
  occurredAt: string;
  rank: number;
  oldRating: number | null;
  newRating: number;
  delta: number;
  performance: number;
  meta: Record<string, unknown>;
};

export type ProfileArenaRatingSummary = {
  config: ArenaRatingConfig;
  allTime: {
    rating: number | null;
    maxRating: number | null;
    ratedCount: number;
    provisional: boolean;
    history: ProfileArenaRatingPoint[];
  };
  currentSemester: {
    semesterId: string;
    semesterName: string;
    rating: number | null;
    maxRating: number | null;
    ratedCount: number;
    provisional: boolean;
  };
  semesters: Array<{
    semesterId: string;
    semesterName: string;
    rating: number;
    maxRating: number;
    ratedCount: number;
    history: ProfileArenaRatingPoint[];
  }>;
};

function eventHref(sourceType: RatingSourceType, sourceId: string, slugById: Map<string, string>): string {
  if (sourceType === "icpc") {
    const slug = slugById.get(sourceId);
    return slug ? `/icpc/${encodeURIComponent(slug)}` : "/icpc";
  }
  if (sourceType === "tournament") return `/tournaments/${sourceId}`;
  return `/minidiv/${sourceId}`;
}

export async function getMemberArenaRatingProfile(userId: string): Promise<ProfileArenaRatingSummary> {
  const [config, curSem, userRow, semRatingRows, changeRows] = await Promise.all([
    getArenaRatingConfig(),
    currentSemester(),
    db
      .select({
        arenaRating: users.arenaRating,
        arenaMaxRating: users.arenaMaxRating,
        arenaRatedCount: users.arenaRatedCount,
      })
      .from(users)
      .where(eq(users.id, userId)),
    db
      .select({
        semesterId: arenaSemesterRatings.semesterId,
        semesterName: semesters.name,
        startsAt: semesters.startsAt,
        rating: arenaSemesterRatings.rating,
        maxRating: arenaSemesterRatings.maxRating,
        ratedCount: arenaSemesterRatings.ratedCount,
      })
      .from(arenaSemesterRatings)
      .innerJoin(semesters, eq(arenaSemesterRatings.semesterId, semesters.id))
      .where(eq(arenaSemesterRatings.userId, userId))
      .orderBy(desc(semesters.startsAt)),
    db
      .select({
        track: arenaRatingChanges.track,
        eventId: arenaRatingEvents.id,
        sourceType: arenaRatingEvents.sourceType,
        sourceId: arenaRatingEvents.sourceId,
        title: arenaRatingEvents.title,
        contestClass: arenaRatingEvents.contestClass,
        semesterId: arenaRatingEvents.semesterId,
        semesterName: semesters.name,
        occurredAt: arenaRatingEvents.occurredAt,
        rank: arenaRatingChanges.rank,
        oldRating: arenaRatingChanges.oldRating,
        newRating: arenaRatingChanges.newRating,
        delta: arenaRatingChanges.delta,
        performance: arenaRatingChanges.performance,
        meta: arenaRatingChanges.meta,
      })
      .from(arenaRatingChanges)
      .innerJoin(arenaRatingEvents, eq(arenaRatingChanges.eventId, arenaRatingEvents.id))
      .innerJoin(semesters, eq(arenaRatingEvents.semesterId, semesters.id))
      .where(and(eq(arenaRatingChanges.userId, userId), eq(arenaRatingEvents.status, "finalized")))
      .orderBy(asc(arenaRatingEvents.occurredAt), asc(arenaRatingEvents.id)),
  ]);

  const icpcIds = [...new Set(changeRows.filter((r) => r.sourceType === "icpc").map((r) => r.sourceId))];
  const slugRows = icpcIds.length
    ? await db.select({ id: icpcContests.id, slug: icpcContests.slug }).from(icpcContests).where(inArray(icpcContests.id, icpcIds))
    : [];
  const slugById = new Map(slugRows.map((s) => [s.id, s.slug]));

  const toPoint = (r: (typeof changeRows)[number]): ProfileArenaRatingPoint => ({
    eventId: r.eventId,
    sourceType: r.sourceType,
    sourceId: r.sourceId,
    href: eventHref(r.sourceType, r.sourceId, slugById),
    title: r.title,
    contestClass: r.contestClass,
    semesterId: r.semesterId,
    semesterName: r.semesterName,
    occurredAt: r.occurredAt.toISOString(),
    rank: r.rank,
    oldRating: r.oldRating,
    newRating: r.newRating,
    delta: r.delta,
    performance: r.performance,
    meta: (r.meta ?? {}) as Record<string, unknown>,
  });

  const allTimeHistory = changeRows.filter((r) => r.track === "all_time").map(toPoint);
  const semHistoryById = new Map<string, ProfileArenaRatingPoint[]>();
  for (const r of changeRows) {
    if (r.track !== "semester") continue;
    const arr = semHistoryById.get(r.semesterId) ?? [];
    arr.push(toPoint(r));
    semHistoryById.set(r.semesterId, arr);
  }

  const u = userRow[0];
  const curSemRating = semRatingRows.find((s) => s.semesterId === curSem.id);

  return {
    config,
    allTime: {
      rating: u?.arenaRating ?? null,
      maxRating: u?.arenaMaxRating ?? null,
      ratedCount: u?.arenaRatedCount ?? 0,
      provisional: (u?.arenaRatedCount ?? 0) > 0 && (u?.arenaRatedCount ?? 0) < config.provisionalCount,
      history: allTimeHistory,
    },
    currentSemester: {
      semesterId: curSem.id,
      semesterName: curSem.name,
      rating: curSemRating?.rating ?? null,
      maxRating: curSemRating?.maxRating ?? null,
      ratedCount: curSemRating?.ratedCount ?? 0,
      provisional: (curSemRating?.ratedCount ?? 0) > 0 && (curSemRating?.ratedCount ?? 0) < config.provisionalCount,
    },
    semesters: semRatingRows.map((s) => ({
      semesterId: s.semesterId,
      semesterName: s.semesterName,
      rating: s.rating,
      maxRating: s.maxRating,
      ratedCount: s.ratedCount,
      history: semHistoryById.get(s.semesterId) ?? [],
    })),
  };
}

export async function listArenaRatingLedger(limit = 50) {
  const rows = await db
    .select({
      id: arenaRatingEvents.id,
      scope: arenaRatingEvents.scope,
      sourceType: arenaRatingEvents.sourceType,
      sourceId: arenaRatingEvents.sourceId,
      title: arenaRatingEvents.title,
      contestClass: arenaRatingEvents.contestClass,
      weight: arenaRatingEvents.weight,
      occurredAt: arenaRatingEvents.occurredAt,
      status: arenaRatingEvents.status,
      ratedCount: arenaRatingEvents.ratedCount,
      publishedAt: arenaRatingEvents.publishedAt,
      semesterName: semesters.name,
    })
    .from(arenaRatingEvents)
    .innerJoin(semesters, eq(arenaRatingEvents.semesterId, semesters.id))
    .where(eq(arenaRatingEvents.scope, "solo"))
    .orderBy(desc(arenaRatingEvents.occurredAt), desc(arenaRatingEvents.id))
    .limit(limit);

  const icpcIds = rows.filter((r) => r.sourceType === "icpc").map((r) => r.sourceId);
  const slugRows = icpcIds.length
    ? await db.select({ id: icpcContests.id, slug: icpcContests.slug }).from(icpcContests).where(inArray(icpcContests.id, icpcIds))
    : [];
  const slugById = new Map(slugRows.map((s) => [s.id, s.slug]));

  return rows.map((r) => ({
    ...r,
    href: eventHref(r.sourceType, r.sourceId, slugById),
  }));
}
