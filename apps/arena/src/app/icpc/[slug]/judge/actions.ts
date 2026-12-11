"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, UUID_RE } from "@/lib/icpc";
import { describeDomjudgeConfigError, getDomjudgeClient } from "@/lib/icpc-client";

export type JudgeActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function sendJudgeClarificationAction(slug: string, formData: FormData): Promise<JudgeActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) {
    return { ok: false, error: "You need icpc.judge permission." };
  }

  const text = String(formData.get("text") ?? "").trim();
  const replyToId = String(formData.get("replyToId") ?? "").trim() || null;
  const toTeamDjId = String(formData.get("toTeamDjId") ?? "").trim() || null;
  const problemIdRaw = String(formData.get("problemId") ?? "").trim() || null;
  const broadcast = formData.get("broadcast") === "1";

  if (text.length < 2 || text.length > 2000) {
    return { ok: false, error: "Message must be between 2 and 2000 characters." };
  }

  if (!broadcast && !toTeamDjId) {
    return { ok: false, error: "Recipient team is required for direct replies." };
  }

  const dj = getDomjudgeClient();
  if (!dj) {
    return { ok: false, error: describeDomjudgeConfigError() };
  }
  const djContestId = contest.domjudgeContestId?.trim() || null;
  if (!djContestId) {
    return {
      ok: false,
      error: "This contest has no DOMjudge Contest ID linked yet. Link or create one in Admin Studio → Overview.",
    };
  }

  if (!broadcast && toTeamDjId) {
    const [team] = await db
      .select({ id: icpcTeams.id })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeams.domjudgeTeamId, toTeamDjId)))
      .limit(1);
    if (!team) {
      return { ok: false, error: "Recipient team does not belong to this contest." };
    }
  }

  let djProbId: string | null = null;
  if (problemIdRaw) {
    if (!UUID_RE.test(problemIdRaw)) {
      return { ok: false, error: "Invalid problem selection." };
    }
    const [prob] = await db
      .select({ domjudgeProblemId: icpcProblems.domjudgeProblemId })
      .from(icpcProblems)
      .where(and(eq(icpcProblems.id, problemIdRaw), eq(icpcProblems.contestId, contest.id)))
      .limit(1);
    if (!prob?.domjudgeProblemId) {
      return { ok: false, error: "Selected problem is not synced to DOMjudge." };
    }
    djProbId = prob.domjudgeProblemId;
  }

  try {
    await dj.createClarification(djContestId, {
      text,
      problem_id: djProbId,
      from_team_id: null,
      to_team_id: broadcast ? null : toTeamDjId,
      reply_to_id: replyToId,
    });
    revalidatePath(`/icpc/${slug}/judge`);
    return {
      ok: true,
      message: broadcast ? "Broadcast sent to all teams." : "Reply sent to team.",
    };
  } catch (err) {
    console.error("[icpc] createClarification failed:", err);
    return { ok: false, error: "DOMjudge rejected the clarification." };
  }
}
