import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, icpcBalloons, icpcContests, icpcPrintJobs, icpcProblems, icpcSubmissionReviews, icpcTeams, users } from "@/db";
import { getIcpcContestProblemsCached } from "./icpc";
import {
  publishIcpcBalloonEvent,
  shouldSyncBalloonsFromDomjudge,
  type EnrichedBalloon,
  type IcpcBalloonEventType,
} from "./icpc-balloon-events";
import { getDomjudgeClient, latestJudgementsBySubmission } from "./icpc-client";
import { getEffectiveContestState, invalidateContestBalloonsByTeamCache } from "./icpc-control-plane";
import { computeBalloonAward, isManualJudgingMode, resolveProblemJudgingMode, summarizeContestJudgingModes } from "./icpc-rules";
import { getGlobalTtlCache, getIcpcCacheGen } from "./icpc-runtime-cache";
import { isEligibleForFirstSolveBonus } from "./icpc-standings-policy";
import { notifyIcpcRunnersNewBalloons } from "./icpc-staff-notify";

export type { EnrichedBalloon };

type BalloonQueuePageData = {
  balloons: EnrichedBalloon[];
  teams: Array<{ id: string; name: string; lab: string | null; seat: string | null }>;
  problems: Array<{ id: string; letter: string; title: string; balloonColor: string; balloonLabel: string }>;
  pendingPrintCount: number;
  pendingPrintsByLab: Record<string, number>;
};

// Process-wide singleflight + 4s cooldown anchored on globalThis so N runners refreshing every 4s
// trigger at most 1 sync across Next.js standalone route bundles.
const globalForBalloons = globalThis as typeof globalThis & {
  __pxlIcpcBalloonSyncInflight?: Map<string, Promise<{ added: number; heldForFreeze?: boolean }>>;
  __pxlIcpcBalloonLastSyncAt?: Map<string, number>;
  __pxlIcpcBalloonLastHeldForFreeze?: Map<string, boolean>;
  __pxlIcpcBalloonLastAcFp?: Map<string, string>;
};
const syncInflight = (globalForBalloons.__pxlIcpcBalloonSyncInflight ??= new Map());
const lastSyncAt = (globalForBalloons.__pxlIcpcBalloonLastSyncAt ??= new Map());
const lastHeldForFreeze = (globalForBalloons.__pxlIcpcBalloonLastHeldForFreeze ??= new Map());
const lastAcSyncFingerprint = (globalForBalloons.__pxlIcpcBalloonLastAcFp ??= new Map());
const SYNC_COOLDOWN_MS = 4_000;

const BALLOON_QUEUE_TTL_MS = 2_000;
const balloonQueueCache = getGlobalTtlCache<BalloonQueuePageData>("icpc:balloon-queue", 64);

export function invalidateBalloonQueueCache(
  contestId: string,
  opts?: {
    resetSyncFingerprint?: boolean;
    skipLiveCache?: boolean;
    skipPublish?: boolean;
    eventType?: IcpcBalloonEventType;
  },
): void {
  const prefix = `${contestId}:`;
  balloonQueueCache.deletePrefix(prefix);
  if (!opts?.skipLiveCache) {
    getGlobalTtlCache("icpc:balloons-live", 100).deletePrefix(prefix);
    getGlobalTtlCache("icpc:seat-map-live", 32).deletePrefix(prefix);
  }
  invalidateContestBalloonsByTeamCache(contestId);
  if (opts?.resetSyncFingerprint) {
    lastAcSyncFingerprint.delete(contestId);
  }
  if (!opts?.skipPublish) {
    publishIcpcBalloonEvent({
      contestId,
      type: opts?.eventType ?? "sync",
      needsResync: true,
    });
  }
}

/**
 * Sync newly accepted DOMjudge submissions into `icpc_balloons`.
 * Serialized per contest via singleflight + Postgres transaction advisory lock so
 * concurrent syncs never race on First Blood / First-to-Solve partial unique indexes.
 */
export async function syncBalloonsFromDomjudge(
  contestId: string,
  opts?: { force?: boolean; skipLiveCache?: boolean },
): Promise<{ added: number; heldForFreeze?: boolean }> {
  const now = Date.now();
  if (!opts?.force && now - (lastSyncAt.get(contestId) ?? 0) < SYNC_COOLDOWN_MS) {
    return { added: 0, heldForFreeze: lastHeldForFreeze.get(contestId) ?? false };
  }
  const existing = syncInflight.get(contestId);
  if (existing) {
    if (!opts?.force) return existing;
    await existing.catch(() => undefined);
    const afterExisting = syncInflight.get(contestId);
    if (afterExisting) return afterExisting;
  }

  const task = runBalloonSync(contestId, Boolean(opts?.force), Boolean(opts?.skipLiveCache))
    .then((res) => {
      lastSyncAt.set(contestId, Date.now());
      if (lastSyncAt.size > 200) {
        const oldest = lastSyncAt.keys().next().value;
        if (oldest !== undefined) lastSyncAt.delete(oldest);
      }
      lastHeldForFreeze.set(contestId, Boolean(res.heldForFreeze));
      if (lastHeldForFreeze.size > 200) {
        const oldest = lastHeldForFreeze.keys().next().value;
        if (oldest !== undefined) lastHeldForFreeze.delete(oldest);
      }
      return res;
    })
    .finally(() => {
      if (syncInflight.get(contestId) === task) {
        syncInflight.delete(contestId);
      }
    });

  syncInflight.set(contestId, task);
  return task;
}

async function runBalloonSync(
  contestId: string,
  force = false,
  skipLiveCache = false,
): Promise<{ added: number; heldForFreeze?: boolean }> {
  const [contest] = await db
    .select({
      id: icpcContests.id,
      slug: icpcContests.slug,
      title: icpcContests.title,
      status: icpcContests.status,
      startsAt: icpcContests.startsAt,
      endsAt: icpcContests.endsAt,
      isFrozen: icpcContests.isFrozen,
      freezeMinutesBeforeEnd: icpcContests.freezeMinutesBeforeEnd,
      judgeBackend: icpcContests.judgeBackend,
      domjudgeContestId: icpcContests.domjudgeContestId,
      balloonRules: icpcContests.balloonRules,
      judgingMode: icpcContests.judgingMode,
    })
    .from(icpcContests)
    .where(eq(icpcContests.id, contestId))
    .limit(1);
  if (!contest) return { added: 0, heldForFreeze: false };

  // Evaluate effective Blind Hour / freeze state independently of DOMjudge so Native PXL
  // contests accurately report `heldForFreeze` without needing a domjudgeContestId.
  const effective = await getEffectiveContestState(contest);
  if (effective.isEffectivelyFrozen) {
    return { added: 0, heldForFreeze: true };
  }

  if (!shouldSyncBalloonsFromDomjudge(contest, false)) {
    return { added: 0, heldForFreeze: false };
  }

  const dj = getDomjudgeClient();
  if (!dj) return { added: 0, heldForFreeze: false };
  const domjudgeContestId = contest.domjudgeContestId!;

  const contestProblems = await getIcpcContestProblemsCached(contestId);
  const modeSummary = summarizeContestJudgingModes(contest.judgingMode, contestProblems);
  const needAuto = modeSummary.hasAuto || contest.judgingMode === "auto";
  const needManual = modeSummary.hasManual || contest.judgingMode === "auto_manual";
  const probModeByDjId = new Map(
    contestProblems
      .filter((p) => p.domjudgeProblemId)
      .map((p) => [p.domjudgeProblemId!, resolveProblemJudgingMode(contest.judgingMode, p.judgingMode)]),
  );

  let allSubs;
  let allJudgements: Awaited<ReturnType<typeof dj.listJudgementsCached>> = [];
  let approvedIds = new Set<string>();
  try {
    const [subsRes, judgRes, approvedRows] = await Promise.all([
      dj.listSubmissionsCached(domjudgeContestId, 4_000),
      needAuto ? dj.listJudgementsCached(domjudgeContestId, 4_000) : Promise.resolve([]),
      needManual
        ? db
            .select({ domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId })
            .from(icpcSubmissionReviews)
            .where(and(eq(icpcSubmissionReviews.contestId, contestId), eq(icpcSubmissionReviews.verdict, "AC")))
        : Promise.resolve([]),
    ]);
    allSubs = subsRes;
    allJudgements = judgRes;
    approvedIds = new Set(approvedRows.map((r) => r.domjudgeSubmissionId));
  } catch {
    return { added: 0 };
  }

  const endsAtMs = contest.endsAt.getTime();
  const freezeCutoffMs = effective.isEffectivelyFrozen ? effective.effectiveFreezeCutoffMs : null;
  const isWithinBalloonWindow = (timeIso: string) => {
    const ms = Date.parse(timeIso);
    if (!Number.isFinite(ms)) return true;
    // Never award live balloons for post-contest / upsolving submissions.
    if (ms >= endsAtMs) return false;
    // Never award live balloons for frozen Blind Hour submissions while still frozen.
    if (freezeCutoffMs !== null && ms >= freezeCutoffMs) return false;
    return true;
  };

  const latestBySub = needAuto ? latestJudgementsBySubmission(allJudgements) : new Map();
  const acSubs = allSubs
    .filter((s) => {
      if (!isWithinBalloonWindow(s.time)) return false;
      const mode = probModeByDjId.get(s.problem_id) ?? contest.judgingMode;
      return isManualJudgingMode(mode) ? approvedIds.has(s.id) : latestBySub.get(s.id)?.verdict === "AC";
    })
    .sort((a, b) => (Date.parse(a.time) || 0) - (Date.parse(b.time) || 0));

  if (acSubs.length === 0) return { added: 0 };

  // Fast-path: if the exact ordered AC submission ID set and global ICPC cache generation haven't
  // changed since our last successful sync, skip opening an advisory-locked Postgres transaction every 4s.
  const acDigest = createHash("sha256")
    .update(acSubs.map((s) => s.id).join(","))
    .digest("hex");
  const acFingerprint = `${getIcpcCacheGen()}:${contest.judgingMode}:${modeSummary.autoCount}:${modeSummary.manualCount}:${acSubs.length}:${acDigest}`;
  if (!force && lastAcSyncFingerprint.get(contestId) === acFingerprint) {
    return { added: 0 };
  }

  // Serialize balloon creation per contest inside Postgres with a transaction-scoped advisory lock.
  const added = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73419, hashtext(${contestId}))`);

    const [problems, teams, existingBalloons] = await Promise.all([
      tx
        .select({ id: icpcProblems.id, domjudgeProblemId: icpcProblems.domjudgeProblemId })
        .from(icpcProblems)
        .where(eq(icpcProblems.contestId, contestId)),
      tx
        .select({
          id: icpcTeams.id,
          domjudgeTeamId: icpcTeams.domjudgeTeamId,
          category: icpcTeams.category,
          isDisqualified: icpcTeams.isDisqualified,
        })
        .from(icpcTeams)
        .where(eq(icpcTeams.contestId, contestId)),
      tx
        .select({
          teamId: icpcBalloons.teamId,
          problemId: icpcBalloons.problemId,
          isFirstSolve: icpcBalloons.isFirstSolve,
          isFirstEverSolve: icpcBalloons.isFirstEverSolve,
          isManual: icpcBalloons.isManual,
        })
        .from(icpcBalloons)
        .where(eq(icpcBalloons.contestId, contestId)),
    ]);

    const probByDjId = new Map(problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p.id]));
    // Exclude disqualified teams completely; keep unofficial/guest teams for regular balloons only.
    const teamByDjId = new Map(
      teams
        .filter((t) => t.domjudgeTeamId && !t.isDisqualified)
        .map((t) => [t.domjudgeTeamId!, { id: t.id, category: t.category }]),
    );

    const existingAutoKeys = new Set(
      existingBalloons.filter((b) => !b.isManual && b.problemId).map((b) => `${b.teamId}:${b.problemId}`),
    );
    let hasFirstEver = existingBalloons.some((b) => b.isFirstEverSolve);
    const firstSolvedProblems = new Set(
      existingBalloons.filter((b) => b.isFirstSolve && b.problemId).map((b) => b.problemId!),
    );

    const toInsert: Array<typeof icpcBalloons.$inferInsert> = [];
    for (const s of acSubs) {
      const team = teamByDjId.get(s.team_id);
      const problemId = probByDjId.get(s.problem_id);
      if (!team || !problemId) continue;
      const teamId = team.id;

      const key = `${teamId}:${problemId}`;
      if (existingAutoKeys.has(key)) continue;

      // Unofficial and guest teams receive regular balloons, never First Blood or First-to-Solve bonuses.
      const isOfficial = isEligibleForFirstSolveBonus(team.category);
      const isFirstEverSolve = isOfficial && !hasFirstEver;
      const isFirstSolve = isOfficial && !firstSolvedProblems.has(problemId);
      const award = computeBalloonAward(contest.balloonRules, { isFirstSolve, isFirstEverSolve });
      const parsedMs = Date.parse(s.time);

      toInsert.push({
        contestId,
        teamId,
        problemId,
        domjudgeSubmissionId: s.id,
        solvedAt: new Date(Number.isFinite(parsedMs) ? parsedMs : Date.now()),
        isFirstSolve,
        isFirstEverSolve,
        balloonCount: award.balloonCount,
        prizeLabel: award.prizeLabel,
        isManual: false,
        status: "unclaimed",
      });

      existingAutoKeys.add(key);
      if (isFirstEverSolve) hasFirstEver = true;
      if (isFirstSolve) firstSolvedProblems.add(problemId);
    }

    if (toInsert.length === 0) return 0;

    const inserted = await tx
      .insert(icpcBalloons)
      .values(toInsert)
      .onConflictDoNothing()
      .returning({ id: icpcBalloons.id });

    return inserted.length;
  });

  lastAcSyncFingerprint.set(contestId, acFingerprint);
  if (lastAcSyncFingerprint.size > 200) {
    const oldest = lastAcSyncFingerprint.keys().next().value;
    if (oldest !== undefined) lastAcSyncFingerprint.delete(oldest);
  }

  if (added > 0) {
    invalidateBalloonQueueCache(contestId, { skipLiveCache, skipPublish: true });
    publishIcpcBalloonEvent({
      contestId,
      type: "awarded",
      addedCount: added,
      needsResync: true,
    });
    void notifyIcpcRunnersNewBalloons({
      contestId: contest.id,
      slug: contest.slug,
      contestTitle: contest.title,
      addedCount: added,
    });
  }

  return { added, heldForFreeze: false };
}

function mapBalloonToEnriched(
  b: typeof icpcBalloons.$inferSelect,
  meta: {
    teamName?: string | null;
    teamLab?: string | null;
    teamSeat?: string | null;
    problemLetter?: string | null;
    problemTitle?: string | null;
    balloonColor?: string | null;
    balloonLabel?: string | null;
    claimedByName?: string | null;
    deliveredByName?: string | null;
  },
): EnrichedBalloon {
  return {
    id: b.id,
    contestId: b.contestId,
    teamId: b.teamId,
    teamName: meta.teamName ?? "Unknown Team",
    lab: meta.teamLab?.trim() || null,
    seat: meta.teamSeat?.trim() || null,
    problemId: b.problemId,
    problemLetter: meta.problemLetter ?? null,
    problemTitle: meta.problemTitle ?? null,
    balloonColor: meta.balloonColor ?? "#F59E0B",
    balloonLabel: meta.balloonLabel ?? "Special Prize",
    solvedAt: b.solvedAt.toISOString(),
    isFirstSolve: b.isFirstSolve,
    isFirstEverSolve: b.isFirstEverSolve,
    balloonCount: b.balloonCount,
    prizeLabel: b.prizeLabel,
    extraItems: b.extraItems,
    runnerNote: b.runnerNote,
    isManual: b.isManual,
    status: b.status,
    claimedBy: b.claimedBy,
    claimedByName: b.claimedBy ? (meta.claimedByName ?? "Runner") : null,
    claimedAt: b.claimedAt?.toISOString() ?? null,
    deliveredBy: b.deliveredBy,
    deliveredByName: b.deliveredBy ? (meta.deliveredByName ?? "Runner") : null,
    deliveredAt: b.deliveredAt?.toISOString() ?? null,
  };
}

/**
 * Targeted lookup of 1..N enriched balloon rows by ID for action responses and SSE deltas,
 * avoiding a full-queue read or RSC re-render on single-card mutations.
 */
export async function getEnrichedBalloonsByIds(
  contestId: string,
  balloonIds: readonly string[],
): Promise<EnrichedBalloon[]> {
  const uniqueIds = Array.from(new Set(balloonIds)).slice(0, 20);
  if (uniqueIds.length === 0) return [];

  const claimer = alias(users, "balloon_claimer");
  const deliverer = alias(users, "balloon_deliverer");

  const rows = await db
    .select({
      balloon: icpcBalloons,
      teamName: icpcTeams.name,
      teamLab: icpcTeams.lab,
      teamSeat: icpcTeams.seat,
      problemLetter: icpcProblems.letter,
      problemTitle: icpcProblems.title,
      balloonColor: icpcProblems.balloonColor,
      balloonLabel: icpcProblems.balloonLabel,
      claimedByName: claimer.name,
      deliveredByName: deliverer.name,
    })
    .from(icpcBalloons)
    .leftJoin(
      icpcTeams,
      and(eq(icpcTeams.id, icpcBalloons.teamId), eq(icpcTeams.contestId, contestId)),
    )
    .leftJoin(
      icpcProblems,
      and(eq(icpcProblems.id, icpcBalloons.problemId), eq(icpcProblems.contestId, contestId)),
    )
    .leftJoin(claimer, eq(claimer.id, icpcBalloons.claimedBy))
    .leftJoin(deliverer, eq(deliverer.id, icpcBalloons.deliveredBy))
    .where(and(eq(icpcBalloons.contestId, contestId), inArray(icpcBalloons.id, uniqueIds)));

  return rows.map((r) => mapBalloonToEnriched(r.balloon, r));
}

/**
 * Atomic claim: only ONE runner can take an unclaimed balloon.
 * Immediately removes the balloon from the unclaimed Queue for all other runners.
 */
export async function claimBalloonAtomic(
  contestId: string,
  balloonId: string,
  userId: string,
): Promise<
  | { ok: true; balloon?: EnrichedBalloon }
  | { ok: false; error: string; currentBalloon?: EnrichedBalloon }
> {
  const updated = await db
    .update(icpcBalloons)
    .set({
      status: "claimed",
      claimedBy: userId,
      claimedAt: new Date(),
    })
    .where(
      and(
        eq(icpcBalloons.id, balloonId),
        eq(icpcBalloons.contestId, contestId),
        eq(icpcBalloons.status, "unclaimed"),
      ),
    )
    .returning({ id: icpcBalloons.id });

  if (updated.length === 0) {
    const [currentBalloon] = await getEnrichedBalloonsByIds(contestId, [balloonId]);
    const error =
      currentBalloon?.status === "delivered"
        ? `Already delivered by ${currentBalloon.deliveredByName ?? "another runner"}.`
        : currentBalloon?.status === "claimed"
          ? `Already taken by ${currentBalloon.claimedByName ?? "another runner"}.`
          : "Already taken by another runner.";
    return { ok: false, error, currentBalloon };
  }
  const [balloon] = await getEnrichedBalloonsByIds(contestId, [balloonId]);
  invalidateBalloonQueueCache(contestId, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId,
    type: "claimed",
    balloons: balloon ? [balloon] : undefined,
    needsResync: !balloon,
  });
  return { ok: true, balloon };
}

export async function releaseBalloon(
  contestId: string,
  balloonId: string,
  userId: string,
  isManager: boolean,
): Promise<
  | { ok: true; balloon?: EnrichedBalloon }
  | { ok: false; error: string; currentBalloon?: EnrichedBalloon }
> {
  const cond = isManager
    ? and(eq(icpcBalloons.id, balloonId), eq(icpcBalloons.contestId, contestId), eq(icpcBalloons.status, "claimed"))
    : and(
        eq(icpcBalloons.id, balloonId),
        eq(icpcBalloons.contestId, contestId),
        eq(icpcBalloons.status, "claimed"),
        eq(icpcBalloons.claimedBy, userId),
      );

  const updated = await db
    .update(icpcBalloons)
    .set({ status: "unclaimed", claimedBy: null, claimedAt: null })
    .where(cond)
    .returning({ id: icpcBalloons.id });

  if (updated.length === 0) {
    const [currentBalloon] = await getEnrichedBalloonsByIds(contestId, [balloonId]);
    return {
      ok: false,
      error: "Cannot release this balloon (not claimed by you).",
      currentBalloon,
    };
  }
  const [balloon] = await getEnrichedBalloonsByIds(contestId, [balloonId]);
  invalidateBalloonQueueCache(contestId, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId,
    type: "released",
    balloons: balloon ? [balloon] : undefined,
    needsResync: !balloon,
  });
  return { ok: true, balloon };
}

export async function deliverBalloon(
  contestId: string,
  balloonId: string,
  userId: string,
  isManager: boolean,
): Promise<
  | { ok: true; balloon?: EnrichedBalloon }
  | { ok: false; error: string; currentBalloon?: EnrichedBalloon }
> {
  const cond = isManager
    ? and(
        eq(icpcBalloons.id, balloonId),
        eq(icpcBalloons.contestId, contestId),
        ne(icpcBalloons.status, "delivered"),
      )
    : and(
        eq(icpcBalloons.id, balloonId),
        eq(icpcBalloons.contestId, contestId),
        eq(icpcBalloons.status, "claimed"),
        eq(icpcBalloons.claimedBy, userId),
      );

  const updated = await db
    .update(icpcBalloons)
    .set({ status: "delivered", deliveredBy: userId, deliveredAt: new Date() })
    .where(cond)
    .returning({ id: icpcBalloons.id });

  if (updated.length === 0) {
    const [currentBalloon] = await getEnrichedBalloonsByIds(contestId, [balloonId]);
    const error =
      currentBalloon?.status === "delivered"
        ? `Already delivered by ${currentBalloon.deliveredByName ?? "another runner"}.`
        : isManager
          ? "Already delivered."
          : "Claim this balloon first before marking it delivered.";
    return { ok: false, error, currentBalloon };
  }
  const [balloon] = await getEnrichedBalloonsByIds(contestId, [balloonId]);
  invalidateBalloonQueueCache(contestId, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId,
    type: "delivered",
    balloons: balloon ? [balloon] : undefined,
    needsResync: !balloon,
  });
  return { ok: true, balloon };
}

/**
 * Atomic batch claim: claims all still-unclaimed balloons in `balloonIds` (capped at 10)
 * in a single UPDATE statement so concurrent runners never double-claim the same balloon.
 */
export async function claimBalloonsBatchAtomic(
  contestId: string,
  balloonIds: readonly string[],
  userId: string,
): Promise<
  | { ok: true; claimedCount: number; balloons: EnrichedBalloon[] }
  | { ok: false; error: string; currentBalloons?: EnrichedBalloon[] }
> {
  const uniqueIds = Array.from(new Set(balloonIds)).slice(0, 10);
  if (uniqueIds.length === 0) {
    return { ok: false, error: "Select at least one unclaimed balloon." };
  }

  const updated = await db
    .update(icpcBalloons)
    .set({
      status: "claimed",
      claimedBy: userId,
      claimedAt: new Date(),
    })
    .where(
      and(
        eq(icpcBalloons.contestId, contestId),
        eq(icpcBalloons.status, "unclaimed"),
        inArray(icpcBalloons.id, uniqueIds),
      ),
    )
    .returning({ id: icpcBalloons.id });

  if (updated.length === 0) {
    const currentBalloons = await getEnrichedBalloonsByIds(contestId, uniqueIds);
    return {
      ok: false,
      error: "All selected balloons were already taken by other runners.",
      currentBalloons,
    };
  }
  const claimedIds = updated.map((u) => u.id);
  const enrichedAll = await getEnrichedBalloonsByIds(contestId, uniqueIds);
  const claimedSet = new Set(claimedIds);
  const claimedBalloons = enrichedAll.filter((b) => claimedSet.has(b.id));
  invalidateBalloonQueueCache(contestId, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId,
    type: "claimed",
    balloons: claimedBalloons.length > 0 ? claimedBalloons : undefined,
    needsResync: claimedBalloons.length !== claimedIds.length,
  });
  return { ok: true, claimedCount: updated.length, balloons: enrichedAll };
}

/**
 * Single-statement atomic claim + deliver for Desk QR confirmation so a balloon
 * can never be left half-claimed if another runner or error intervenes.
 */
export async function claimAndDeliverBalloonAtomic(
  contestId: string,
  balloonId: string,
  userId: string,
): Promise<
  | { ok: true; balloon?: EnrichedBalloon }
  | { ok: false; error: string; currentBalloon?: EnrichedBalloon }
> {
  const now = new Date();
  const updated = await db
    .update(icpcBalloons)
    .set({
      status: "delivered",
      claimedBy: userId,
      claimedAt: now,
      deliveredBy: userId,
      deliveredAt: now,
    })
    .where(
      and(
        eq(icpcBalloons.id, balloonId),
        eq(icpcBalloons.contestId, contestId),
        eq(icpcBalloons.status, "unclaimed"),
      ),
    )
    .returning({ id: icpcBalloons.id });

  if (updated.length === 0) {
    const [currentBalloon] = await getEnrichedBalloonsByIds(contestId, [balloonId]);
    const error =
      currentBalloon?.status === "delivered"
        ? `Already delivered by ${currentBalloon.deliveredByName ?? "another runner"}.`
        : currentBalloon?.status === "claimed"
          ? `Already taken by ${currentBalloon.claimedByName ?? "another runner"}.`
          : "Already taken or delivered by another runner.";
    return { ok: false, error, currentBalloon };
  }
  const [balloon] = await getEnrichedBalloonsByIds(contestId, [balloonId]);
  invalidateBalloonQueueCache(contestId, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId,
    type: "delivered",
    balloons: balloon ? [balloon] : undefined,
    needsResync: !balloon,
  });
  return { ok: true, balloon };
}

/**
 * Single-pass loader for `/icpc/[slug]/balloons` (singleflight-cached for 2s so N runners
 * polling every 4s share one Postgres read; busted immediately on any claim/deliver/sync write).
 */
export async function getBalloonQueuePageData(contestId: string): Promise<BalloonQueuePageData> {
  const cacheKey = `${contestId}:g${getIcpcCacheGen()}`;
  return balloonQueueCache.getOrLoad(cacheKey, BALLOON_QUEUE_TTL_MS, async () => {
    const [rows, teams, problems, activePrintRows] = await Promise.all([
      db
        .select()
        .from(icpcBalloons)
        .where(eq(icpcBalloons.contestId, contestId))
        .orderBy(asc(icpcBalloons.solvedAt), desc(icpcBalloons.isFirstEverSolve)),
      db
        .select({ id: icpcTeams.id, name: icpcTeams.name, lab: icpcTeams.lab, seat: icpcTeams.seat })
        .from(icpcTeams)
        .where(eq(icpcTeams.contestId, contestId))
        .orderBy(asc(icpcTeams.name)),
      db
        .select({
          id: icpcProblems.id,
          letter: icpcProblems.letter,
          title: icpcProblems.title,
          balloonColor: icpcProblems.balloonColor,
          balloonLabel: icpcProblems.balloonLabel,
        })
        .from(icpcProblems)
        .where(eq(icpcProblems.contestId, contestId))
        .orderBy(asc(icpcProblems.letter)),
      db
        .select({ teamId: icpcPrintJobs.teamId })
        .from(icpcPrintJobs)
        .where(
          and(
            eq(icpcPrintJobs.contestId, contestId),
            inArray(icpcPrintJobs.status, ["queued", "printing"]),
          ),
        ),
    ]);

    const runnerIds = Array.from(
      new Set(
        rows
          .flatMap((b) => [b.claimedBy, b.deliveredBy])
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const runnerRows =
      runnerIds.length > 0
        ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, runnerIds))
        : [];

    const teamMap = new Map(teams.map((t) => [t.id, t]));
    const probMap = new Map(problems.map((p) => [p.id, p]));
    const userMap = new Map(runnerRows.map((u) => [u.id, u.name]));

    const pendingPrintsByLab: Record<string, number> = {};
    for (const job of activePrintRows) {
      const lab = teamMap.get(job.teamId)?.lab?.trim();
      if (lab) {
        pendingPrintsByLab[lab] = (pendingPrintsByLab[lab] ?? 0) + 1;
      }
    }

    const balloons: EnrichedBalloon[] = rows.map((b) => {
      const team = teamMap.get(b.teamId);
      const prob = b.problemId ? probMap.get(b.problemId) : null;
      return mapBalloonToEnriched(b, {
        teamName: team?.name,
        teamLab: team?.lab,
        teamSeat: team?.seat,
        problemLetter: prob?.letter,
        problemTitle: prob?.title,
        balloonColor: prob?.balloonColor,
        balloonLabel: prob?.balloonLabel,
        claimedByName: b.claimedBy ? userMap.get(b.claimedBy) : null,
        deliveredByName: b.deliveredBy ? userMap.get(b.deliveredBy) : null,
      });
    });

    return {
      balloons,
      teams,
      problems,
      pendingPrintCount: activePrintRows.length,
      pendingPrintsByLab,
    };
  });
}
