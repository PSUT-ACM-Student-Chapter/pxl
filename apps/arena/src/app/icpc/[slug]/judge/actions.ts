"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, UUID_RE } from "@/lib/icpc";
import { describeDomjudgeConfigError, getDomjudgeClient } from "@/lib/icpc-client";
import { claimClarificationAtomic, recordClarificationHandler, releaseClarificationClaim } from "@/lib/icpc-judge";

export type JudgeActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function claimClarificationAction(
  slug: string,
  clarificationId: string,
): Promise<JudgeActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) {
    return { ok: false, error: "You need icpc.judge permission." };
  }
  const cleanId = clarificationId.trim();
  if (!cleanId || cleanId.length > 64) return { ok: false, error: "Invalid clarification ID." };

  const res = await claimClarificationAtomic(contest.id, cleanId, user.id);
  revalidatePath(`/icpc/${slug}/judge`);
  return res.ok ? { ok: true, message: "Taken — other judges now see you are handling this." } : res;
}

export async function releaseClarificationAction(
  slug: string,
  clarificationId: string,
): Promise<JudgeActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const [canJudge, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.judge", contest.id),
    hasIcpcPermission(user, "icpc.manage", contest.id),
  ]);
  if (!canJudge) return { ok: false, error: "You need icpc.judge permission." };
  const cleanId = clarificationId.trim();
  if (!cleanId || cleanId.length > 64) return { ok: false, error: "Invalid clarification ID." };

  const res = await releaseClarificationClaim(contest.id, cleanId, user.id, canManage);
  revalidatePath(`/icpc/${slug}/judge`);
  return res.ok ? { ok: true, message: "Released back to unclaimed queue." } : res;
}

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
    if (replyToId) {
      await recordClarificationHandler(contest.id, replyToId, user.id).catch(() => {});
    }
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

export type SubmissionInspection = {
  submissionId: string;
  files: Array<{ id: string; filename: string; source: string }>;
  judgement: {
    id: string;
    verdict: string;
    maxRunTimeMs: number | null;
    startTime: string;
    endTime: string | null;
  } | null;
  runs: Array<{
    id: string;
    ordinal: number;
    verdict: string;
    runTimeMs: number | null;
  }>;
};

export async function inspectSubmissionAction(
  slug: string,
  submissionId: string,
): Promise<{ ok: true; data: SubmissionInspection } | { ok: false; error: string }> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) {
    return { ok: false, error: "You need icpc.judge permission." };
  }

  const cleanSubId = submissionId.trim();
  if (!cleanSubId || cleanSubId.length > 64) {
    return { ok: false, error: "Invalid submission ID." };
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return { ok: false, error: "DOMjudge is not connected." };
  }

  try {
    const [rawFiles, judgements] = await Promise.all([
      dj.getSubmissionSourceCode(contest.domjudgeContestId, cleanSubId),
      dj.listJudgementsForSubmission(contest.domjudgeContestId, cleanSubId),
    ]);

    const MAX_INSPECT_SOURCE_CHARS = 128 * 1024;
    const files = rawFiles.map((f) => ({
      id: f.id,
      filename: f.filename,
      source:
        f.source.length > MAX_INSPECT_SOURCE_CHARS
          ? `${f.source.slice(0, MAX_INSPECT_SOURCE_CHARS)}\n/* ... truncated (exceeds 128 KB display limit) ... */`
          : f.source,
    }));

    const validJudgements = judgements
      .filter((j) => j.valid !== false)
      .sort((a, b) => (Date.parse(b.start_time) || 0) - (Date.parse(a.start_time) || 0));
    const latest = validJudgements[0] ?? judgements[0] ?? null;

    let runs: SubmissionInspection["runs"] = [];
    if (latest) {
      const rawRuns = await dj.listRunsForJudgement(contest.domjudgeContestId, latest.id).catch(() => []);
      runs = rawRuns
        .filter((r) => r.judgement_id === latest.id)
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((r) => ({
          id: r.id,
          ordinal: r.ordinal,
          verdict: r.judgement_type_id ?? "PENDING",
          runTimeMs: r.run_time != null ? Math.round(r.run_time * 1000) : null,
        }));
    }

    return {
      ok: true,
      data: {
        submissionId: cleanSubId,
        files,
        judgement: latest
          ? {
              id: latest.id,
              verdict: latest.judgement_type_id ?? "PENDING",
              maxRunTimeMs: latest.max_run_time != null ? Math.round(latest.max_run_time * 1000) : null,
              startTime: latest.start_time,
              endTime: latest.end_time,
            }
          : null,
        runs,
      },
    };
  } catch (err) {
    console.error("[icpc] inspectSubmissionAction failed:", err);
    return {
      ok: false,
      error: "Could not load submission details from DOMjudge. Check DOMjudge connectivity and permissions.",
    };
  }
}
