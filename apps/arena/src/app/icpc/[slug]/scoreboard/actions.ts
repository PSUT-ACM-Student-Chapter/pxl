"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, icpcContests } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, invalidateIcpcCache } from "@/lib/icpc";
import { invalidateBalloonQueueCache } from "@/lib/icpc-balloons";
import { publishIcpcBalloonEvent } from "@/lib/icpc-balloon-events";
import { publishIcpcContestantEvent } from "@/lib/icpc-contestant-events";
import { blindHourKvKey, parseBlindHourPolicy } from "@/lib/icpc-blind-hour";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { invalidateContestScoreboardCache } from "@/lib/icpc-control-plane";
import { backfillNativeFrozenBalloons, isNativeBackedContest } from "@/lib/icpc-native-judge";
import { getKv, setKv } from "@/lib/kv";

export async function toggleScoreboardFreezeAction(
  slug: string,
  freeze: boolean,
): Promise<
  | { ok: true; isFrozen: boolean; unfreezeApprovedAt: string | null; message: string }
  | { ok: false; error: string }
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const currentPolicy = parseBlindHourPolicy(await getKv(blindHourKvKey(contest.id)));
  const approvedAt = freeze ? null : nowIso;
  const approvedBy = freeze ? null : user.name || user.email;

  await Promise.all([
    db
      .update(icpcContests)
      .set({ isFrozen: freeze, updatedAt: now })
      .where(eq(icpcContests.id, contest.id)),
    setKv(
      blindHourKvKey(contest.id),
      JSON.stringify({
        ...currentPolicy,
        unfreezeApprovedAt: approvedAt,
        unfreezeApprovedBy: approvedBy,
        manualFrozenAt: freeze ? (currentPolicy.manualFrozenAt ?? nowIso) : null,
      }),
    ),
  ]);

  let djNote = "";
  if (!freeze && approvedAt) {
    if (isNativeBackedContest(contest.judgeBackend)) {
      await backfillNativeFrozenBalloons(contest.id).catch((err) => {
        console.error("[icpc] backfillNativeFrozenBalloons failed:", err);
      });
    } else if (contest.domjudgeContestId) {
      const dj = getDomjudgeClient();
      if (dj) {
        try {
          await dj.thawContestScoreboard(contest.domjudgeContestId, approvedAt, { force: true });
        } catch {
          djNote = " (DOMjudge thaw failed — check Admin Studio)";
        }
      }
    }
  }

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  invalidateBalloonQueueCache(contest.id, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId: contest.id,
    type: "freeze",
    needsResync: true,
  });
  publishIcpcContestantEvent({
    type: "contest_update",
    contestId: contest.id,
  });
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}`);
  return {
    ok: true,
    isFrozen: freeze,
    unfreezeApprovedAt: approvedAt,
    message: freeze
      ? "Blind Hour enabled — scoreboard frozen until explicitly approved."
      : `Unfreeze approved — scoreboard is now live${djNote}.`,
  };
}

export async function setBlindHourApprovalSettingAction(
  slug: string,
  requireUnfreezeApproval: boolean,
): Promise<
  | { ok: true; requireUnfreezeApproval: boolean; message: string }
  | { ok: false; error: string }
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const currentPolicy = parseBlindHourPolicy(await getKv(blindHourKvKey(contest.id)));
  await setKv(
    blindHourKvKey(contest.id),
    JSON.stringify({
      ...currentPolicy,
      requireUnfreezeApproval: Boolean(requireUnfreezeApproval),
    }),
  );

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  invalidateBalloonQueueCache(contest.id, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId: contest.id,
    type: "freeze",
    needsResync: true,
  });
  publishIcpcContestantEvent({
    type: "contest_update",
    contestId: contest.id,
  });
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    requireUnfreezeApproval: Boolean(requireUnfreezeApproval),
    message: requireUnfreezeApproval
      ? "Blind Hour approval lock ON — scoreboard stays frozen until an admin approves unfreezing."
      : "Blind Hour approval lock OFF — scoreboard auto-unfreezes when the contest ends.",
  };
}
