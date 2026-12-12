"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, icpcContests } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, invalidateIcpcCache } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";

export async function toggleScoreboardFreezeAction(
  slug: string,
  freeze: boolean,
): Promise<{ ok: true; isFrozen: boolean; message: string } | { ok: false; error: string }> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  await db
    .update(icpcContests)
    .set({ isFrozen: freeze, updatedAt: new Date() })
    .where(eq(icpcContests.id, contest.id));

  let djNote = "";
  if (!freeze && contest.domjudgeContestId) {
    const dj = getDomjudgeClient();
    if (dj) {
      try {
        await dj.thawContestScoreboard(contest.domjudgeContestId);
      } catch {
        djNote = " (DOMjudge thaw failed — check Admin Studio)";
      }
    }
  }

  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/admin`);
  revalidatePath(`/icpc/${slug}`);
  return {
    ok: true,
    isFrozen: freeze,
    message: freeze
      ? "Blind Hour enabled — scoreboard frozen."
      : `Scoreboard unfrozen${djNote}.`,
  };
}
