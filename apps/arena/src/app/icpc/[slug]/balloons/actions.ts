"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, icpcBalloons, icpcProblems, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission, hasIcpcPermission, UUID_RE } from "@/lib/icpc";
import {
  claimBalloonAtomic,
  deliverBalloon,
  releaseBalloon,
  syncBalloonsFromDomjudge,
} from "@/lib/icpc-balloons";
import { notifyIcpcRunnersNewBalloons } from "@/lib/icpc-staff-notify";

export type BalloonActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function syncBalloonsAction(slug: string): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const { added, heldForFreeze } = await syncBalloonsFromDomjudge(contest.id, { force: true });
  revalidatePath(`/icpc/${slug}/balloons`);
  return {
    ok: true,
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
  revalidatePath(`/icpc/${slug}/balloons`);
  return res.ok ? { ok: true, message: "Taken! Moved to your active balloons." } : res;
}

export async function releaseBalloonAction(slug: string, balloonId: string): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const [canRun, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.balloons.run", contest.id),
    hasIcpcPermission(user, "icpc.balloons.manage", contest.id),
  ]);
  if (!canRun && !canManage) return { ok: false, error: "Permission denied." };
  if (!UUID_RE.test(balloonId)) return { ok: false, error: "Invalid balloon ID." };

  const res = await releaseBalloon(contest.id, balloonId, user.id, canManage);
  revalidatePath(`/icpc/${slug}/balloons`);
  return res.ok ? { ok: true, message: "Returned to Queue." } : res;
}

export async function deliverBalloonAction(slug: string, balloonId: string): Promise<BalloonActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const [canRun, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.balloons.run", contest.id),
    hasIcpcPermission(user, "icpc.balloons.manage", contest.id),
  ]);
  if (!canRun && !canManage) return { ok: false, error: "Permission denied." };
  if (!UUID_RE.test(balloonId)) return { ok: false, error: "Invalid balloon ID." };

  const res = await deliverBalloon(contest.id, balloonId, user.id, canManage);
  revalidatePath(`/icpc/${slug}/balloons`);
  return res.ok ? { ok: true, message: "Marked delivered!" } : res;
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

  await db.insert(icpcBalloons).values({
    contestId: contest.id,
    teamId: team.id,
    problemId,
    balloonCount,
    prizeLabel,
    extraItems,
    runnerNote,
    isManual: true,
    status: "unclaimed",
  });

  void notifyIcpcRunnersNewBalloons({
    contestId: contest.id,
    slug: contest.slug,
    contestTitle: contest.title,
    addedCount: 1,
    summary: prizeLabel ? `Manual: ${prizeLabel}` : "Manual balloon added",
  });

  revalidatePath(`/icpc/${slug}/balloons`);
  return { ok: true, message: "Added manual / special-prize delivery to the runner queue." };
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

  revalidatePath(`/icpc/${slug}/balloons`);
  return { ok: true, message: "Balloon delivery updated." };
}
