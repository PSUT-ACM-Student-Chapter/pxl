"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, icpcContests, icpcProblems, icpcSubmissionReviews, icpcTeams, users } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, invalidateIcpcCache, readProblemZip, UUID_RE } from "@/lib/icpc";
import { describeDomjudgeConfigError, getDomjudgeClient } from "@/lib/icpc-client";
import { claimClarificationAtomic, recordClarificationHandler, releaseClarificationClaim } from "@/lib/icpc-judge";
import {
  extractAllTestcasesFromCdpZip,
  extractTestcaseByOrdinal,
  type ExtractedTestcasePreview,
} from "@/lib/icpc-package";
import { MANUAL_VERDICTS, type IcpcManualVerdict } from "@/lib/icpc-rules";
import type { Language } from "@/lib/ide";
import { syncIcpcContestRestrictions } from "@/lib/ide-contest";
import { normalizeIdeRestrictions, type IdeContestRestrictions } from "@/lib/ide-contest-rules";
import { timedRun } from "@/lib/ide-runner";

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

export type TestcaseRunOutput = {
  ordinal: number;
  ok: boolean;
  verdict: string;
  stdout: string;
  stderr: string;
  compileOutput: string;
  runtimeMs: number | null;
  truncated: boolean;
  error?: string;
};

export type SubmissionInspection = {
  submissionId: string;
  problemId: string | null;
  language: string | null;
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
    testcase: ExtractedTestcasePreview | null;
  }>;
  /** Testcases from the problem package even when DOMjudge produced 0 runs (e.g. CE). */
  packageTestcases: ExtractedTestcasePreview[];
  firstFailingOrdinal: number | null;
  initialRunOutput: TestcaseRunOutput | null;
  manualReview: {
    verdict: IcpcManualVerdict;
    note: string | null;
    reviewedByName: string | null;
    reviewedAt: string;
  } | null;
};

function mapDomjudgeLanguageToSandbox(lang: string | null | undefined): Language | null {
  if (!lang) return null;
  const l = lang.toLowerCase();
  if (l === "cpp" || l === "c++" || l === "cxx" || l === "cc") return "cpp";
  if (l === "java") return "java";
  if (l === "python3" || l === "python" || l === "py" || l === "py3") return "python";
  return null;
}

async function runCodeOnTestcase(
  language: Language,
  source: string,
  ordinal: number,
  input: string,
  expectedOutput: string,
): Promise<TestcaseRunOutput> {
  try {
    const { result } = await timedRun(language, source, [{ input, expected: expectedOutput }]);
    if (!result.ok) {
      return {
        ordinal,
        ok: false,
        verdict: "ERROR",
        stdout: "",
        stderr: "",
        compileOutput: "",
        runtimeMs: null,
        truncated: false,
        error: result.error || "Sandbox runner unavailable.",
      };
    }
    const r = result.runs[0];
    return {
      ordinal,
      ok: true,
      verdict: r?.verdict ?? "ok",
      stdout: r?.stdout ?? "",
      stderr: r?.stderr ?? "",
      compileOutput: result.compile ?? "",
      runtimeMs: r?.ms ?? null,
      truncated: Boolean(r?.truncated),
    };
  } catch (err) {
    return {
      ordinal,
      ok: false,
      verdict: "ERROR",
      stdout: "",
      stderr: "",
      compileOutput: "",
      runtimeMs: null,
      truncated: false,
      error: err instanceof Error ? err.message : "Could not execute submission in sandbox.",
    };
  }
}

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
    const [rawFiles, judgements, allSubs, reviewRows] = await Promise.all([
      dj.getSubmissionSourceCode(contest.domjudgeContestId, cleanSubId),
      dj.listJudgementsForSubmission(contest.domjudgeContestId, cleanSubId),
      dj.listSubmissionsCached(contest.domjudgeContestId, 3_000).catch(() => []),
      db
        .select({
          verdict: icpcSubmissionReviews.verdict,
          note: icpcSubmissionReviews.note,
          reviewedAt: icpcSubmissionReviews.reviewedAt,
          reviewerName: users.name,
        })
        .from(icpcSubmissionReviews)
        .leftJoin(users, eq(icpcSubmissionReviews.reviewedBy, users.id))
        .where(
          and(
            eq(icpcSubmissionReviews.contestId, contest.id),
            eq(icpcSubmissionReviews.domjudgeSubmissionId, cleanSubId),
          ),
        )
        .limit(1),
    ]);

    const subMeta = allSubs.find((s) => s.id === cleanSubId) ?? null;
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

    // Resolve local problem & cached CDP package so judges can inspect testcase inputs and expected outputs.
    let problemId: string | null = null;
    let packageZip: Uint8Array | null = null;
    let packageTestcases: ExtractedTestcasePreview[] = [];
    if (subMeta?.problem_id) {
      const [prob] = await db
        .select({ id: icpcProblems.id })
        .from(icpcProblems)
        .where(and(eq(icpcProblems.contestId, contest.id), eq(icpcProblems.domjudgeProblemId, subMeta.problem_id)))
        .limit(1);
      if (prob) {
        problemId = prob.id;
        packageZip = await readProblemZip(contest.id, prob.id);
        if (packageZip) {
          try {
            packageTestcases = extractAllTestcasesFromCdpZip(packageZip, { maxPreviewChars: 12_000 });
          } catch (err) {
            console.error("[icpc] extractAllTestcasesFromCdpZip failed:", err);
          }
        }
      }
    }
    const tcByOrdinal = new Map(packageTestcases.map((tc) => [tc.ordinal, tc]));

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
          testcase: tcByOrdinal.get(r.ordinal) ?? null,
        }));
    }

    const firstFailingRun = runs.find((r) => r.verdict !== "AC" && r.verdict !== "PENDING");
    const firstFailingOrdinal =
      firstFailingRun?.ordinal ?? (latest?.judgement_type_id === "CE" ? (packageTestcases[0]?.ordinal ?? null) : null);

    // Automatically run the submitted code on the first failing testcase (or test #1 on CE)
    // so the judge immediately sees Actual Output, Expected Output, and Stderr/Compiler Error.
    let initialRunOutput: TestcaseRunOutput | null = null;
    const sandboxLang = mapDomjudgeLanguageToSandbox(subMeta?.language_id);
    const mainSource = rawFiles[0]?.source ?? null;
    if (firstFailingOrdinal !== null && sandboxLang && mainSource && packageZip) {
      try {
        const fullTc = extractTestcaseByOrdinal(packageZip, firstFailingOrdinal, 256 * 1024);
        if (fullTc) {
          initialRunOutput = await runCodeOnTestcase(
            sandboxLang,
            mainSource,
            firstFailingOrdinal,
            fullTc.input,
            fullTc.expectedOutput,
          );
        }
      } catch (err) {
        initialRunOutput = {
          ordinal: firstFailingOrdinal,
          ok: false,
          verdict: "ERROR",
          stdout: "",
          stderr: "",
          compileOutput: "",
          runtimeMs: null,
          truncated: false,
          error: err instanceof Error ? err.message : "Could not run failing testcase.",
        };
      }
    }

    const rev = reviewRows[0] ?? null;

    return {
      ok: true,
      data: {
        submissionId: cleanSubId,
        problemId,
        language: subMeta?.language_id ?? null,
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
        packageTestcases,
        firstFailingOrdinal,
        initialRunOutput,
        manualReview: rev
          ? {
              verdict: rev.verdict,
              note: rev.note,
              reviewedByName: rev.reviewerName ?? null,
              reviewedAt: rev.reviewedAt.toISOString(),
            }
          : null,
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

export async function runSubmissionOnTestcaseAction(
  slug: string,
  submissionId: string,
  ordinal: number,
): Promise<{ ok: true; data: TestcaseRunOutput } | { ok: false; error: string }> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) {
    return { ok: false, error: "You need icpc.judge permission." };
  }

  const cleanSubId = submissionId.trim();
  if (!cleanSubId || cleanSubId.length > 64 || !Number.isInteger(ordinal) || ordinal < 1 || ordinal > 500) {
    return { ok: false, error: "Invalid submission or testcase ordinal." };
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return { ok: false, error: "DOMjudge is not connected." };
  }

  try {
    const [rawFiles, allSubs] = await Promise.all([
      dj.getSubmissionSourceCode(contest.domjudgeContestId, cleanSubId),
      dj.listSubmissionsCached(contest.domjudgeContestId, 3_000),
    ]);
    const subMeta = allSubs.find((s) => s.id === cleanSubId);
    if (!subMeta) return { ok: false, error: "Submission not found in DOMjudge." };

    const sandboxLang = mapDomjudgeLanguageToSandbox(subMeta.language_id);
    if (!sandboxLang) {
      return { ok: false, error: `Sandbox execution is not supported for language "${subMeta.language_id}".` };
    }
    const source = rawFiles[0]?.source;
    if (!source) return { ok: false, error: "No source code found for this submission." };

    const [prob] = await db
      .select({ id: icpcProblems.id })
      .from(icpcProblems)
      .where(and(eq(icpcProblems.contestId, contest.id), eq(icpcProblems.domjudgeProblemId, subMeta.problem_id)))
      .limit(1);
    if (!prob) return { ok: false, error: "Problem package not linked in Arena." };

    const zip = await readProblemZip(contest.id, prob.id);
    if (!zip) return { ok: false, error: "Problem package ZIP is not cached on disk." };

    const tc = extractTestcaseByOrdinal(zip, ordinal, 256 * 1024);
    if (!tc) return { ok: false, error: `Testcase #${ordinal} not found in problem package.` };

    const output = await runCodeOnTestcase(sandboxLang, source, ordinal, tc.input, tc.expectedOutput);
    return { ok: true, data: output };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not execute submission on testcase.",
    };
  }
}

export async function submitManualVerdictAction(
  slug: string,
  payload: { submissionId: string; verdict: string; note?: string | null },
): Promise<
  | { ok: true; message: string; review: { verdict: IcpcManualVerdict; note: string | null; reviewedByName: string; reviewedAt: string } }
  | { ok: false; error: string }
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) {
    return { ok: false, error: "You need icpc.judge permission." };
  }

  const cleanSubId = payload.submissionId.trim();
  if (!cleanSubId || cleanSubId.length > 64) {
    return { ok: false, error: "Invalid submission ID." };
  }

  const upper = payload.verdict.trim().toUpperCase() as IcpcManualVerdict;
  if (!MANUAL_VERDICTS.includes(upper)) {
    return { ok: false, error: `Invalid verdict. Choose one of: ${MANUAL_VERDICTS.join(", ")}.` };
  }

  const note = payload.note?.trim().slice(0, 500) || null;
  const now = new Date();

  try {
    await db
      .insert(icpcSubmissionReviews)
      .values({
        contestId: contest.id,
        domjudgeSubmissionId: cleanSubId,
        verdict: upper,
        note,
        reviewedBy: user.id,
        reviewedAt: now,
      })
      .onConflictDoUpdate({
        target: [icpcSubmissionReviews.contestId, icpcSubmissionReviews.domjudgeSubmissionId],
        set: {
          verdict: upper,
          note,
          reviewedBy: user.id,
          reviewedAt: now,
        },
      });

    revalidatePath(`/icpc/${slug}/judge`);
    revalidatePath(`/icpc/${slug}/scoreboard`);
    revalidatePath(`/icpc/${slug}/balloons`);

    return {
      ok: true,
      message: `Final verdict for #${cleanSubId} set to ${upper}.`,
      review: {
        verdict: upper,
        note,
        reviewedByName: user.name || user.email,
        reviewedAt: now.toISOString(),
      },
    };
  } catch (err) {
    console.error("[icpc] submitManualVerdictAction failed:", err);
    return { ok: false, error: "Could not save manual verdict." };
  }
}

export async function updateJudgeIdeRestrictionsAction(
  slug: string,
  restrictions: Partial<IdeContestRestrictions>,
): Promise<{ ok: true; message: string; restrictions: IdeContestRestrictions } | { ok: false; error: string }> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) {
    return { ok: false, error: "You need icpc.judge permission." };
  }

  const clean = normalizeIdeRestrictions(restrictions);
  try {
    await db
      .update(icpcContests)
      .set({ ideRestrictions: clean, updatedAt: new Date() })
      .where(eq(icpcContests.id, contest.id));
    await syncIcpcContestRestrictions(contest.id, clean);
    invalidateIcpcCache();
    revalidatePath(`/icpc/${slug}/judge`);
    revalidatePath(`/icpc/${slug}/admin`);
    return {
      ok: true,
      message: "IDE Contest Mode restrictions updated.",
      restrictions: clean,
    };
  } catch (err) {
    console.error("[icpc] updateJudgeIdeRestrictionsAction failed:", err);
    return { ok: false, error: "Could not update IDE restrictions." };
  }
}
