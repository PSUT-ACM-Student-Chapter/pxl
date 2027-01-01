import "server-only";
import { and, asc, count, desc, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import {
  coachings,
  coachSessions,
  coachSubmissions,
  dailySolves,
  db,
  hiitChecks,
  hiitDays,
  hiitEditions,
  minidivPlayers,
  quests,
  ratingChanges,
  solves,
  trackItems,
  trackLectureDone,
  trackProblemChecks,
  trackProblems,
  tracks,
} from "@/db";
import {
  evaluateSoloGoal,
  evaluateTeamGoal,
  type GoalInputRaw,
  type GoalRecordForEval,
  type HiitEditionData,
  type MemberGoalSnapshot,
} from "./coach-goals-rules";
import type { EvaluatedGoalProgress, GoalConfig, GoalKind, TeamGoalRule } from "./coach-goals-types";
import { isOpenHiitAudience } from "./hiit-audience";
import { TLE_SHEET } from "./tle-sheet";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve authoritative HIIT edition slug/name and Track name from the DB by ID
 * instead of trusting client-submitted hidden form fields.
 * Leaves HIIT edition fields empty when `hiitEditionId` is blank ("Active HIIT (auto)").
 */
export async function resolveGoalInputMetadata(input: GoalInputRaw): Promise<GoalInputRaw> {
  if (input.kind === "hiit") {
    const rawId = (input.hiitEditionId ?? "").trim();
    if (!rawId) {
      return { ...input, hiitEditionId: "", hiitEditionSlug: "", hiitEditionName: "" };
    }
    if (!UUID_RE.test(rawId)) {
      return { ...input, hiitEditionId: "", hiitEditionSlug: "", hiitEditionName: "" };
    }
    const [ed] = await db
      .select({ id: hiitEditions.id, slug: hiitEditions.slug, name: hiitEditions.name })
      .from(hiitEditions)
      .where(and(eq(hiitEditions.id, rawId), isNull(hiitEditions.deletedAt), ne(hiitEditions.status, "draft")));
    if (!ed) {
      return { ...input, hiitEditionId: "", hiitEditionSlug: "", hiitEditionName: "" };
    }
    return { ...input, hiitEditionId: ed.id, hiitEditionSlug: ed.slug, hiitEditionName: ed.name };
  }
  if (input.kind === "track") {
    const rawTrackId = (input.trackId ?? "").trim();
    if (!rawTrackId) return { ...input, trackName: "" };
    const [tr] = await db
      .select({ slug: tracks.slug, name: tracks.name })
      .from(tracks)
      .where(eq(tracks.slug, rawTrackId));
    return { ...input, trackId: tr?.slug ?? "", trackName: tr?.name ?? "" };
  }
  return input;
}

export type GoalFormOptions = {
  hiitEditions: { id: string; slug: string; name: string; status: string; totalDays: number; restricted: boolean }[];
  tracks: { id: string; name: string }[];
};

const TLE_KEY_TO_RATING = new Map<string, number>();
for (const [ratingStr, keys] of Object.entries(TLE_SHEET)) {
  const rating = Number(ratingStr);
  for (const key of keys) {
    TLE_KEY_TO_RATING.set(key, rating);
  }
}
const ALL_TLE_KEYS = [...TLE_KEY_TO_RATING.keys()];

/** Lightweight picker options for the `+ Add goal` dialog (HIIT editions + non-archived tracks). */
export async function getGoalFormOptions(): Promise<GoalFormOptions> {
  const [editions, trackRows] = await Promise.all([
    db
      .select({
        id: hiitEditions.id,
        slug: hiitEditions.slug,
        name: hiitEditions.name,
        status: hiitEditions.status,
        audience: hiitEditions.audience,
      })
      .from(hiitEditions)
      .where(and(isNull(hiitEditions.deletedAt), ne(hiitEditions.status, "draft")))
      .orderBy(desc(hiitEditions.startsOn))
      .limit(12),
    db
      .select({ id: tracks.slug, name: tracks.name })
      .from(tracks)
      .orderBy(desc(tracks.createdAt))
      .limit(20),
  ]);

  const editionIds = editions.map((e) => e.id);
  const dayCounts = editionIds.length
    ? await db
        .select({ editionId: hiitDays.editionId, n: count() })
        .from(hiitDays)
        .where(and(inArray(hiitDays.editionId, editionIds), isNull(hiitDays.deletedAt)))
        .groupBy(hiitDays.editionId)
    : [];

  const countByEd = new Map<string, number>(dayCounts.map((d) => [d.editionId, Number(d.n)]));

  return {
    hiitEditions: editions.map(({ audience, ...e }) => ({
      ...e,
      // Rendered as 🔒 in the picker so coaches know only some members can join.
      restricted: !isOpenHiitAudience(audience),
      totalDays: countByEd.get(e.id) ?? 0,
    })),
    tracks: trackRows,
  };
}

/**
 * Load ONLY the datasets needed for the goal kinds present in `goalList`, in one parallel batch.
 * Keeps DB round-trips minimal and VPS-friendly even on dense coaching workspaces.
 */
async function loadMemberSnapshots(
  members: { userId: string; name: string; handle: string | null; ratingNow: number | null }[],
  goalList: GoalRecordForEval[],
  coachingIds: string[],
  now: Date,
): Promise<{
  snapshots: MemberGoalSnapshot[];
  hiitEditionsMap: Map<string, HiitEditionData>;
  activeHiit: HiitEditionData | null;
}> {
  const userIds = members.map((m) => m.userId);
  const kinds = new Set<GoalKind>(goalList.map((g) => g.kind));

  if (userIds.length === 0 || (kinds.size === 1 && kinds.has("custom"))) {
    return {
      snapshots: members.map((m) => ({
        userId: m.userId,
        name: m.name,
        handle: m.handle,
        ratingNow: m.ratingNow,
        ratingHistory: [],
        solves: [],
        virtualContests: [],
        minidivs: [],
        quests: [],
        dailySolves: [],
        hiitChecks: [],
        trackDoneLectures: [],
        trackSolvedProblems: [],
        sessions: [],
        tleSolvedByRating: new Map(),
      })),
      hiitEditionsMap: new Map(),
      activeHiit: null,
    };
  }

  const needSolves = kinds.has("solves") || kinds.has("tle") || kinds.has("hiit") || kinds.has("streak") || kinds.has("track");
  const needRating = kinds.has("rating") || kinds.has("contests");
  const needHiit = kinds.has("hiit");
  const needVirtual = kinds.has("contests");
  const needGitgud = kinds.has("gitgud");
  const needTrack = kinds.has("track");
  const needSessions = kinds.has("study_time");

  const trackIds = needTrack
    ? [...new Set(goalList.filter((g) => g.kind === "track").map((g) => g.config?.trackId).filter((x): x is string => Boolean(x)))]
    : [];

  const minCreatedFor = (k: GoalKind): Date | null => {
    let minMs = Infinity;
    for (const g of goalList) {
      if (g.kind === k) minMs = Math.min(minMs, g.createdAt.getTime());
    }
    return Number.isFinite(minMs) ? new Date(minMs) : null;
  };

  // Phase 1 (tiny metadata lookups): fetch HIIT editions + referenced/active HIIT days and track problems first
  // so Phase 2 can key-bound `solves` and edition-bound `hiit_checks` instead of scanning entire tables.
  const [hiitEdRows, trackProbRows] = await Promise.all([
    needHiit
      ? db
          .select({ id: hiitEditions.id, slug: hiitEditions.slug, name: hiitEditions.name, status: hiitEditions.status, audience: hiitEditions.audience })
          .from(hiitEditions)
          .where(and(isNull(hiitEditions.deletedAt), ne(hiitEditions.status, "draft")))
          .orderBy(desc(hiitEditions.startsOn))
      : Promise.resolve([]),
    trackIds.length
      ? db
          .select({ id: trackProblems.id, itemId: trackProblems.itemId, problemKey: trackProblems.problemKey, trackId: trackItems.trackSlug })
          .from(trackProblems)
          .innerJoin(trackItems, eq(trackItems.id, trackProblems.itemId))
          .where(and(inArray(trackItems.trackSlug, trackIds), isNull(trackItems.deletedAt)))
      : Promise.resolve([]),
  ]);

  // Several editions can be live at once (#823): default to the newest one open to everyone.
  const activeEdRow =
    hiitEdRows.find((e) => e.status === "active" && isOpenHiitAudience(e.audience)) ??
    hiitEdRows.find((e) => e.status === "active") ??
    hiitEdRows[0] ??
    null;
  const neededHiitEdIds = needHiit
    ? [
        ...new Set([
          ...(activeEdRow ? [activeEdRow.id] : []),
          ...goalList
            .filter((g) => g.kind === "hiit")
            .map((g) => g.config?.hiitEditionId)
            .filter((x): x is string => Boolean(x)),
        ]),
      ]
    : [];

  const hiitDayRows =
    neededHiitEdIds.length > 0
      ? await db
          .select({
            id: hiitDays.id,
            editionId: hiitDays.editionId,
            dayNumber: hiitDays.dayNumber,
            day: hiitDays.day,
            problemKey: hiitDays.problemKey,
          })
          .from(hiitDays)
          .where(and(inArray(hiitDays.editionId, neededHiitEdIds), isNull(hiitDays.deletedAt)))
          .orderBy(asc(hiitDays.dayNumber))
      : [];

  // Narrow the solves scan:
  // - If only key-addressed kinds (HIIT, TLE, track) are present, query only those exact problemKeys.
  // - If only date-bounded kinds (solves, streak) are present, bound by earliest required solvedAt.
  const onlyKeyBoundedSolves = needSolves && !kinds.has("solves") && !kinds.has("streak");
  const neededProblemKeys = onlyKeyBoundedSolves
    ? [
        ...new Set([
          ...(kinds.has("tle") ? ALL_TLE_KEYS : []),
          ...(kinds.has("hiit") ? hiitDayRows.map((d) => d.problemKey).filter((k): k is string => Boolean(k)) : []),
          ...(kinds.has("track") ? trackProbRows.map((p) => p.problemKey).filter((k): k is string => Boolean(k)) : []),
        ]),
      ]
    : [];

  const onlyDateBoundedSolves = needSolves && !kinds.has("tle") && !kinds.has("hiit") && !kinds.has("track");
  let minSolveDate: Date | null = null;
  if (onlyDateBoundedSolves) {
    let minMs = Infinity;
    for (const g of goalList) {
      if (g.kind === "solves") {
        minMs = Math.min(minMs, g.createdAt.getTime());
      } else if (g.kind === "streak") {
        const mode = g.config?.streakMode ?? "consecutive_days";
        const lookbackDays = mode === "active_days" ? (g.config?.windowDays ?? 14) + 3 : 400;
        minMs = Math.min(minMs, now.getTime() - lookbackDays * 86_400_000);
      }
    }
    if (Number.isFinite(minMs)) minSolveDate = new Date(minMs);
  }

  const minContestsAt = needVirtual ? minCreatedFor("contests") : null;
  const minGitgudAt = needGitgud ? minCreatedFor("gitgud") : null;
  const minSessionsAt = needSessions ? minCreatedFor("study_time") : null;

  const [
    solveRows,
    ratingRows,
    hiitCheckRows,
    virtualRows,
    minidivRows,
    questRows,
    dailyRows,
    trackLecDoneRows,
    trackProbCheckRows,
    sessionRows,
  ] = await Promise.all([
    needSolves && (!onlyKeyBoundedSolves || neededProblemKeys.length > 0)
      ? db
          .select({
            userId: solves.userId,
            problemKey: solves.problemKey,
            solvedAt: solves.solvedAt,
            rating: solves.problemRating,
            tags: solves.tags,
            help: solves.help,
          })
          .from(solves)
          .where(
            onlyKeyBoundedSolves
              ? and(inArray(solves.userId, userIds), inArray(solves.problemKey, neededProblemKeys))
              : minSolveDate
                ? and(inArray(solves.userId, userIds), gte(solves.solvedAt, minSolveDate))
                : inArray(solves.userId, userIds),
          )
      : Promise.resolve([]),
    needRating
      ? db
          .select({ userId: ratingChanges.userId, at: ratingChanges.at, newRating: ratingChanges.newRating })
          .from(ratingChanges)
          .where(inArray(ratingChanges.userId, userIds))
      : Promise.resolve([]),
    neededHiitEdIds.length > 0
      ? db
          .select({
            userId: hiitChecks.userId,
            dayId: hiitChecks.hiitDayId,
            checkedAt: hiitChecks.checkedAt,
            editionId: hiitDays.editionId,
          })
          .from(hiitChecks)
          .innerJoin(hiitDays, eq(hiitDays.id, hiitChecks.hiitDayId))
          .where(
            and(
              inArray(hiitChecks.userId, userIds),
              inArray(hiitDays.editionId, neededHiitEdIds),
              isNull(hiitDays.deletedAt),
            ),
          )
      : Promise.resolve([]),
    needVirtual
      ? db
          .select({ userId: coachSubmissions.userId, contestId: coachSubmissions.contestId, at: coachSubmissions.at })
          .from(coachSubmissions)
          .where(
            minContestsAt
              ? and(
                  inArray(coachSubmissions.userId, userIds),
                  eq(coachSubmissions.participantType, "VIRTUAL"),
                  gte(coachSubmissions.at, minContestsAt),
                )
              : and(inArray(coachSubmissions.userId, userIds), eq(coachSubmissions.participantType, "VIRTUAL")),
          )
      : Promise.resolve([]),
    needVirtual
      ? db
          .select({ userId: minidivPlayers.userId, minidivId: minidivPlayers.minidivId, at: minidivPlayers.joinedAt })
          .from(minidivPlayers)
          .where(
            minContestsAt
              ? and(inArray(minidivPlayers.userId, userIds), gte(minidivPlayers.joinedAt, minContestsAt))
              : inArray(minidivPlayers.userId, userIds),
          )
      : Promise.resolve([]),
    needGitgud
      ? db
          .select({ userId: quests.userId, solvedAt: quests.solvedAt, gp: quests.gp })
          .from(quests)
          .where(
            minGitgudAt
              ? and(inArray(quests.userId, userIds), eq(quests.status, "solved"), gte(quests.solvedAt, minGitgudAt))
              : and(inArray(quests.userId, userIds), eq(quests.status, "solved")),
          )
      : Promise.resolve([]),
    needGitgud
      ? db
          .select({ userId: dailySolves.userId, solvedAt: dailySolves.solvedAt })
          .from(dailySolves)
          .where(
            minGitgudAt
              ? and(inArray(dailySolves.userId, userIds), gte(dailySolves.solvedAt, minGitgudAt))
              : inArray(dailySolves.userId, userIds),
          )
      : Promise.resolve([]),
    trackIds.length
      ? db
          .select({ userId: trackLectureDone.userId, itemId: trackLectureDone.itemId, trackId: trackItems.trackSlug })
          .from(trackLectureDone)
          .innerJoin(trackItems, eq(trackItems.id, trackLectureDone.itemId))
          .where(
            and(
              inArray(trackLectureDone.userId, userIds),
              inArray(trackItems.trackSlug, trackIds),
              isNull(trackItems.deletedAt),
            ),
          )
      : Promise.resolve([]),
    trackIds.length
      ? db
          .select({ userId: trackProblemChecks.userId, problemId: trackProblemChecks.trackProblemId, trackId: trackItems.trackSlug })
          .from(trackProblemChecks)
          .innerJoin(trackProblems, eq(trackProblems.id, trackProblemChecks.trackProblemId))
          .innerJoin(trackItems, eq(trackItems.id, trackProblems.itemId))
          .where(
            and(
              inArray(trackProblemChecks.userId, userIds),
              inArray(trackItems.trackSlug, trackIds),
              isNull(trackItems.deletedAt),
            ),
          )
      : Promise.resolve([]),
    needSessions
      ? db
          .select({
            traineeId: coachings.traineeId,
            startedAt: coachSessions.startedAt,
            endedAt: coachSessions.endedAt,
          })
          .from(coachSessions)
          .innerJoin(coachings, eq(coachings.id, coachSessions.coachingId))
          .where(
            and(
              coachingIds.length > 0
                ? inArray(coachSessions.coachingId, coachingIds)
                : inArray(coachings.traineeId, userIds),
              minSessionsAt ? gte(coachSessions.startedAt, minSessionsAt) : undefined,
            ),
          )
      : Promise.resolve([]),
  ]);

  // Build HIIT edition lookup
  const hiitEditionsMap = new Map<string, HiitEditionData>();
  for (const ed of hiitEdRows) {
    hiitEditionsMap.set(ed.id, { id: ed.id, slug: ed.slug, name: ed.name, days: [] });
  }
  for (const d of hiitDayRows) {
    hiitEditionsMap.get(d.editionId)?.days.push({
      id: d.id,
      dayNumber: d.dayNumber,
      day: d.day,
      problemKey: d.problemKey,
    });
  }
  const activeHiit = activeEdRow ? (hiitEditionsMap.get(activeEdRow.id) ?? null) : null;

  // Index by user
  const solvesByUser = new Map<string, MemberGoalSnapshot["solves"]>();
  const solveKeysByUser = new Map<string, Set<string>>();
  const tleByUser = new Map<string, Map<number, number>>();
  for (const s of solveRows) {
    const arr = solvesByUser.get(s.userId) ?? [];
    arr.push({
      problemKey: s.problemKey,
      solvedAt: s.solvedAt,
      rating: s.rating,
      tags: s.tags,
      help: Boolean(s.help),
    });
    solvesByUser.set(s.userId, arr);

    let keys = solveKeysByUser.get(s.userId);
    if (!keys) {
      keys = new Set();
      solveKeysByUser.set(s.userId, keys);
    }
    if (!keys.has(s.problemKey)) {
      keys.add(s.problemKey);
      const tleRating = TLE_KEY_TO_RATING.get(s.problemKey);
      if (tleRating !== undefined) {
        let map = tleByUser.get(s.userId);
        if (!map) {
          map = new Map();
          tleByUser.set(s.userId, map);
        }
        map.set(tleRating, (map.get(tleRating) ?? 0) + 1);
      }
    }
  }

  const ratingsByUser = new Map<string, MemberGoalSnapshot["ratingHistory"]>();
  for (const r of ratingRows) {
    const arr = ratingsByUser.get(r.userId) ?? [];
    arr.push({ at: r.at, newRating: r.newRating });
    ratingsByUser.set(r.userId, arr);
  }

  const hiitChecksByUser = new Map<string, MemberGoalSnapshot["hiitChecks"]>();
  for (const c of hiitCheckRows) {
    const arr = hiitChecksByUser.get(c.userId) ?? [];
    arr.push({ editionId: c.editionId, dayId: c.dayId, checkedAt: c.checkedAt });
    hiitChecksByUser.set(c.userId, arr);
  }

  const virtualByUser = new Map<string, MemberGoalSnapshot["virtualContests"]>();
  for (const v of virtualRows) {
    const arr = virtualByUser.get(v.userId) ?? [];
    arr.push({ contestId: v.contestId, at: v.at });
    virtualByUser.set(v.userId, arr);
  }

  const minidivByUser = new Map<string, MemberGoalSnapshot["minidivs"]>();
  for (const d of minidivRows) {
    const arr = minidivByUser.get(d.userId) ?? [];
    arr.push({ minidivId: d.minidivId, at: d.at });
    minidivByUser.set(d.userId, arr);
  }

  const questsByUser = new Map<string, MemberGoalSnapshot["quests"]>();
  for (const q of questRows) {
    if (!q.solvedAt) continue;
    const arr = questsByUser.get(q.userId) ?? [];
    arr.push({ solvedAt: q.solvedAt, gp: q.gp ?? 0 });
    questsByUser.set(q.userId, arr);
  }

  const dailyByUser = new Map<string, MemberGoalSnapshot["dailySolves"]>();
  for (const d of dailyRows) {
    const arr = dailyByUser.get(d.userId) ?? [];
    arr.push({ solvedAt: d.solvedAt });
    dailyByUser.set(d.userId, arr);
  }

  const trackLecByUser = new Map<string, MemberGoalSnapshot["trackDoneLectures"]>();
  for (const l of trackLecDoneRows) {
    const arr = trackLecByUser.get(l.userId) ?? [];
    arr.push({ trackId: l.trackId, itemId: l.itemId });
    trackLecByUser.set(l.userId, arr);
  }

  const trackProbByUser = new Map<string, MemberGoalSnapshot["trackSolvedProblems"]>();
  for (const pc of trackProbCheckRows) {
    const arr = trackProbByUser.get(pc.userId) ?? [];
    arr.push({ trackId: pc.trackId, problemId: pc.problemId });
    trackProbByUser.set(pc.userId, arr);
  }
  // Also count CF solves matching track problems
  for (const uid of userIds) {
    const keys = solveKeysByUser.get(uid);
    if (!keys || keys.size === 0) continue;
    const arr = trackProbByUser.get(uid) ?? [];
    for (const tp of trackProbRows) {
      if (tp.problemKey && keys.has(tp.problemKey)) {
        arr.push({ trackId: tp.trackId, problemId: tp.id });
      }
    }
    trackProbByUser.set(uid, arr);
  }

  const sessionsByUser = new Map<string, { startedAt: Date; endedAt: Date | null }[]>();
  for (const s of sessionRows) {
    if (!s.traineeId) continue;
    const arr = sessionsByUser.get(s.traineeId) ?? [];
    arr.push({ startedAt: s.startedAt, endedAt: s.endedAt });
    sessionsByUser.set(s.traineeId, arr);
  }

  const snapshots: MemberGoalSnapshot[] = members.map((m) => ({
    userId: m.userId,
    name: m.name,
    handle: m.handle,
    ratingNow: m.ratingNow,
    ratingHistory: ratingsByUser.get(m.userId) ?? [],
    solves: solvesByUser.get(m.userId) ?? [],
    virtualContests: virtualByUser.get(m.userId) ?? [],
    minidivs: minidivByUser.get(m.userId) ?? [],
    quests: questsByUser.get(m.userId) ?? [],
    dailySolves: dailyByUser.get(m.userId) ?? [],
    hiitChecks: hiitChecksByUser.get(m.userId) ?? [],
    trackDoneLectures: trackLecByUser.get(m.userId) ?? [],
    trackSolvedProblems: trackProbByUser.get(m.userId) ?? [],
    sessions: sessionsByUser.get(m.userId) ?? [],
    tleSolvedByRating: tleByUser.get(m.userId) ?? new Map(),
  }));

  return { snapshots, hiitEditionsMap, activeHiit };
}

/** Batch-evaluate all goals for a solo/self-coach workspace. */
export async function evaluateSoloGoalsBatch<
  G extends {
    id: string;
    kind: GoalKind;
    title: string;
    target: number | null;
    tleFrom: number | null;
    tleTo: number | null;
    config: GoalConfig | null;
    createdAt: Date;
    doneAt: Date | null;
  },
>(
  trainee: { id: string; handle: string | null; rating: number | null },
  coachingId: string | string[],
  goalList: G[],
  now: Date,
): Promise<Map<string, EvaluatedGoalProgress>> {
  const out = new Map<string, EvaluatedGoalProgress>();
  if (goalList.length === 0) return out;
  const coachingIds = Array.isArray(coachingId) ? coachingId : [coachingId];
  const { snapshots, hiitEditionsMap, activeHiit } = await loadMemberSnapshots(
    [{ userId: trainee.id, name: trainee.handle ?? "Student", handle: trainee.handle, ratingNow: trainee.rating }],
    goalList,
    coachingIds,
    now,
  );
  const member = snapshots[0];
  for (const g of goalList) {
    out.set(g.id, evaluateSoloGoal(g, member, { now, hiitEditions: hiitEditionsMap, activeHiit }));
  }
  return out;
}

/** Batch-evaluate all goals for a team coaching workspace. */
export async function evaluateTeamGoalsBatch<
  G extends {
    id: string;
    kind: GoalKind;
    title: string;
    target: number | null;
    config: GoalConfig | null;
    teamRule: TeamGoalRule;
    createdAt: Date;
    doneAt: Date | null;
  },
>(
  members: { userId: string; name: string; cfHandle: string | null; cfRating: number | null }[],
  goalList: G[],
  now: Date,
): Promise<Map<string, EvaluatedGoalProgress>> {
  const out = new Map<string, EvaluatedGoalProgress>();
  if (goalList.length === 0) return out;
  const { snapshots, hiitEditionsMap, activeHiit } = await loadMemberSnapshots(
    members.map((m) => ({ userId: m.userId, name: m.name, handle: m.cfHandle, ratingNow: m.cfRating })),
    goalList,
    [],
    now,
  );
  for (const g of goalList) {
    out.set(g.id, evaluateTeamGoal(g, snapshots, { now, hiitEditions: hiitEditionsMap, activeHiit }));
  }
  return out;
}
