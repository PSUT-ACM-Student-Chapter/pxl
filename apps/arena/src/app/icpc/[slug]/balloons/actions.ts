"use server";

import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { db, icpcBalloons, icpcProblems, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import {
  getIcpcBalloonPermissions,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
  hasIcpcPermission,
  UUID_RE,
} from "@/lib/icpc";
import {
  publishIcpcBalloonEvent,
  shouldSyncBalloonsFromDomjudge,
  type EnrichedBalloon,
} from "@/lib/icpc-balloon-events";
import {
  claimAndDeliverBalloonAtomic,
  claimBalloonAtomic,
  claimBalloonsBatchAtomic,
  deliverBalloon,
  getEnrichedBalloonsByIds,
  invalidateBalloonQueueCache,
  releaseBalloon,
  syncBalloonsFromDomjudge,
} from "@/lib/icpc-balloons";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { notifyIcpcRunnersNewBalloons } from "@/lib/icpc-staff-notify";

export type BalloonActionResult =
  | {
      ok: true;
      message?: string;
      balloon?: EnrichedBalloon;
      balloons?: EnrichedBalloon[];
      heldForFreeze?: boolean;
    }
  | {
      ok: false;
      error: string;
      currentBalloon?: EnrichedBalloon;
      currentBalloons?: EnrichedBalloon[];
    };

export async function syncBalloonsAction(slug: string): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const effective = await getEffectiveContestState(contest);
  if (effective.isEffectivelyFrozen) {
    return {
      ok: true,
      heldForFreeze: true,
      message: "Blind Hour active — new balloons are held until the scoreboard unfreezes.",
    };
  }

  if (!shouldSyncBalloonsFromDomjudge(contest, false)) {
    return {
      ok: true,
      heldForFreeze: false,
      message: "Queue is up to date.",
    };
  }

  const { added, heldForFreeze } = await syncBalloonsFromDomjudge(contest.id, { force: true });
  return {
    ok: true,
    heldForFreeze: Boolean(heldForFreeze),
    message: heldForFreeze
      ? "Blind Hour active — new balloons are held until the scoreboard unfreezes."
      : added > 0
        ? `Synced ${added} new balloon(s).`
        : "Queue is up to date.",
  };
}

export async function claimBalloonAction(slug: string, balloonId: string): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(balloonId)) return { ok: false, error: "Invalid balloon ID." };

  const res = await claimBalloonAtomic(contest.id, balloonId, user.id);
  return res.ok
    ? { ok: true, message: "Taken! Moved to your active balloons.", balloon: res.balloon }
    : res;
}

export async function claimBalloonsBatchAction(
  slug: string,
  balloonIds: string[],
): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!Array.isArray(balloonIds)) {
    return { ok: false, error: "Select at least one balloon to take." };
  }

  const cleanIds = Array.from(
    new Set(balloonIds.filter((id) => typeof id === "string" && UUID_RE.test(id))),
  ).slice(0, 10);
  if (cleanIds.length === 0) return { ok: false, error: "Select at least one balloon to take." };

  const res = await claimBalloonsBatchAtomic(contest.id, cleanIds, user.id);
  if (!res.ok) return res;
  return {
    ok: true,
    balloons: res.balloons,
    message:
      res.claimedCount === cleanIds.length
        ? `Claimed ${res.claimedCount} balloon${res.claimedCount === 1 ? "" : "s"}! Check your Claimed tab for your grab list.`
        : `Claimed ${res.claimedCount} of ${cleanIds.length} selected balloon(s) (others were already taken).`,
  };
}

export async function releaseBalloonAction(slug: string, balloonId: string): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const { canRun, canManageBalloons } = await getIcpcBalloonPermissions(user, contest.id);
  if (!canRun && !canManageBalloons) return { ok: false, error: "Permission denied." };
  if (!UUID_RE.test(balloonId)) return { ok: false, error: "Invalid balloon ID." };

  const res = await releaseBalloon(contest.id, balloonId, user.id, canManageBalloons);
  return res.ok ? { ok: true, message: "Returned to Queue.", balloon: res.balloon } : res;
}

export async function deliverBalloonAction(slug: string, balloonId: string): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const { canRun, canManageBalloons } = await getIcpcBalloonPermissions(user, contest.id);
  if (!canRun && !canManageBalloons) return { ok: false, error: "Permission denied." };
  if (!UUID_RE.test(balloonId)) return { ok: false, error: "Invalid balloon ID." };

  const res = await deliverBalloon(contest.id, balloonId, user.id, canManageBalloons);
  return res.ok ? { ok: true, message: "Marked delivered!", balloon: res.balloon } : res;
}

/**
 * Desk QR shortcut: atomically claims an unclaimed balloon and marks it delivered in one UPDATE
 * when a runner scans the desk sheet right at the team's seat.
 */
export async function claimAndDeliverBalloonAction(slug: string, balloonId: string): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(balloonId)) return { ok: false, error: "Invalid balloon ID." };

  const res = await claimAndDeliverBalloonAtomic(contest.id, balloonId, user.id);
  return res.ok
    ? { ok: true, message: "Claimed and marked delivered at desk!", balloon: res.balloon }
    : res;
}

/**
 * 1-tap "Popped / Replace" for any balloon runner: queues a single replacement balloon
 * for an existing claimed or delivered balloon without requiring admin permissions.
 * Serialized with a Postgres transaction advisory lock to prevent double-tap duplicates.
 */
export async function requestReplacementBalloonAction(
  slug: string,
  sourceBalloonId: string,
): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(sourceBalloonId)) return { ok: false, error: "Invalid balloon ID." };

  const [source] = await db
    .select()
    .from(icpcBalloons)
    .where(and(eq(icpcBalloons.id, sourceBalloonId), eq(icpcBalloons.contestId, contest.id)))
    .limit(1);
  if (!source) return { ok: false, error: "Original balloon not found." };
  if (source.status === "unclaimed") {
    return { ok: false, error: "This balloon is still waiting in the queue — no replacement needed yet." };
  }

  const basePrize = source.prizeLabel?.replace(/^Replacement\s*·\s*/i, "").trim() || null;
  const replacementPrizeLabel = !source.problemId && basePrize ? `Replacement · ${basePrize}` : "Replacement";
  const replacementExtraItems = !source.problemId ? source.extraItems : null;
  const lockKey = `${contest.id}:${source.teamId}:${source.problemId ?? replacementPrizeLabel}`;

  const createdId = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73420, hashtext(${lockKey}))`);

    const twoMinAgo = new Date(Date.now() - 120_000);
    const recentDup = await tx
      .select({ id: icpcBalloons.id })
      .from(icpcBalloons)
      .where(
        and(
          eq(icpcBalloons.contestId, contest.id),
          eq(icpcBalloons.teamId, source.teamId),
          source.problemId
            ? eq(icpcBalloons.problemId, source.problemId)
            : and(isNull(icpcBalloons.problemId), eq(icpcBalloons.prizeLabel, replacementPrizeLabel)),
          eq(icpcBalloons.isManual, true),
          eq(icpcBalloons.status, "unclaimed"),
          gte(icpcBalloons.solvedAt, twoMinAgo),
        ),
      )
      .limit(1);

    if (recentDup.length > 0) return null;

    const [inserted] = await tx
      .insert(icpcBalloons)
      .values({
        contestId: contest.id,
        teamId: source.teamId,
        problemId: source.problemId,
        balloonCount: 1,
        prizeLabel: replacementPrizeLabel,
        extraItems: replacementExtraItems,
        runnerNote: `Popped / damaged — requested by ${user.name || user.email}`,
        isManual: true,
        status: "unclaimed",
      })
      .returning({ id: icpcBalloons.id });
    return inserted?.id ?? null;
  });

  if (!createdId) {
    return { ok: false, error: "A replacement balloon for this desk/problem is already waiting in the queue." };
  }

  const [createdBalloon] = await getEnrichedBalloonsByIds(contest.id, [createdId]);
  invalidateBalloonQueueCache(contest.id, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId: contest.id,
    type: "awarded",
    addedCount: 1,
    balloons: createdBalloon ? [createdBalloon] : undefined,
    needsResync: !createdBalloon,
  });
  void notifyIcpcRunnersNewBalloons({
    contestId: contest.id,
    slug: contest.slug,
    contestTitle: contest.title,
    addedCount: 1,
    summary: "Replacement balloon needed (popped/damaged)",
  });

  return { ok: true, message: "Replacement balloon added to Queue!", balloon: createdBalloon };
}

export async function adminCreateManualBalloonAction(slug: string, formData: FormData): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.balloons.manage", contest.id))) {
    return { ok: false, error: "You need icpc.balloons.manage permission." };
  }

  const teamId = String(formData.get("teamId") ?? "").trim();
  const problemIdRaw = String(formData.get("problemId") ?? "").trim();
  const balloonCount = Math.max(1, Math.min(20, Number.parseInt(String(formData.get("balloonCount") ?? "1"), 10) || 1));
  const prizeLabel = String(formData.get("prizeLabel") ?? "").trim() || null;
  const extraItems = String(formData.get("extraItems") ?? "").trim() || null;
  const runnerNote = String(formData.get("runnerNote") ?? "").trim() || null;

  if (!UUID_RE.test(teamId)) return { ok: false, error: "Select a valid team." };
  const [team] = await db
    .select({ id: icpcTeams.id })
    .from(icpcTeams)
    .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)))
    .limit(1);
  if (!team) return { ok: false, error: "Team not found in this contest." };

  let problemId: string | null = null;
  if (problemIdRaw) {
    if (!UUID_RE.test(problemIdRaw)) return { ok: false, error: "Invalid problem." };
    const [prob] = await db
      .select({ id: icpcProblems.id })
      .from(icpcProblems)
      .where(and(eq(icpcProblems.id, problemIdRaw), eq(icpcProblems.contestId, contest.id)))
      .limit(1);
    if (!prob) return { ok: false, error: "Problem not found in this contest." };
    problemId = prob.id;
  }

  const [inserted] = await db
    .insert(icpcBalloons)
    .values({
      contestId: contest.id,
      teamId: team.id,
      problemId,
      balloonCount,
      prizeLabel,
      extraItems,
      runnerNote,
      isManual: true,
      status: "unclaimed",
    })
    .returning({ id: icpcBalloons.id });

  const createdBalloon = inserted
    ? (await getEnrichedBalloonsByIds(contest.id, [inserted.id]))[0]
    : undefined;
  invalidateBalloonQueueCache(contest.id, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId: contest.id,
    type: "awarded",
    addedCount: 1,
    balloons: createdBalloon ? [createdBalloon] : undefined,
    needsResync: !createdBalloon,
  });
  void notifyIcpcRunnersNewBalloons({
    contestId: contest.id,
    slug: contest.slug,
    contestTitle: contest.title,
    addedCount: 1,
    summary: prizeLabel ? `Manual: ${prizeLabel}` : "Manual balloon added",
  });

  return {
    ok: true,
    message: "Added manual / special-prize delivery to the runner queue.",
    balloon: createdBalloon,
  };
}

export async function adminUpdateBalloonAction(slug: string, formData: FormData): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.balloons.manage", contest.id))) {
    return { ok: false, error: "You need icpc.balloons.manage permission." };
  }

  const balloonId = String(formData.get("balloonId") ?? "").trim();
  if (!UUID_RE.test(balloonId)) return { ok: false, error: "Invalid balloon ID." };

  const [existing] = await db
    .select()
    .from(icpcBalloons)
    .where(and(eq(icpcBalloons.id, balloonId), eq(icpcBalloons.contestId, contest.id)))
    .limit(1);
  if (!existing) return { ok: false, error: "Balloon not found in this contest." };

  const balloonCount = Math.max(1, Math.min(20, Number.parseInt(String(formData.get("balloonCount") ?? "1"), 10) || 1));
  const prizeLabel = String(formData.get("prizeLabel") ?? "").trim() || null;
  const extraItems = String(formData.get("extraItems") ?? "").trim() || null;
  const runnerNote = String(formData.get("runnerNote") ?? "").trim() || null;
  const rawStatus = String(formData.get("status") ?? existing.status);
  const status =
    rawStatus === "unclaimed" || rawStatus === "claimed" || rawStatus === "delivered" ? rawStatus : existing.status;

  const now = new Date();
  const statusFields =
    status === "unclaimed"
      ? { status, claimedBy: null, claimedAt: null, deliveredBy: null, deliveredAt: null }
      : status === "claimed"
        ? {
            status,
            claimedBy: existing.claimedBy ?? user.id,
            claimedAt: existing.claimedAt ?? now,
            deliveredBy: null,
            deliveredAt: null,
          }
        : {
            status,
            deliveredBy: existing.deliveredBy ?? user.id,
            deliveredAt: existing.deliveredAt ?? now,
          };

  await db
    .update(icpcBalloons)
    .set({
      balloonCount,
      prizeLabel,
      extraItems,
      runnerNote,
      ...statusFields,
    })
    .where(and(eq(icpcBalloons.id, existing.id), eq(icpcBalloons.contestId, contest.id)));

  const [updatedBalloon] = await getEnrichedBalloonsByIds(contest.id, [existing.id]);
  invalidateBalloonQueueCache(contest.id, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId: contest.id,
    type: "updated",
    balloons: updatedBalloon ? [updatedBalloon] : undefined,
    needsResync: !updatedBalloon,
  });
  return { ok: true, message: "Balloon delivery updated.", balloon: updatedBalloon };
}
