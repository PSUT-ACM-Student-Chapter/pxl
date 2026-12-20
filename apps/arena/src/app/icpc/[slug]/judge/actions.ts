"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";
import { db, icpcBalloons, icpcContests, icpcProblems, icpcSubmissionReviews, icpcTeams, users } from "@/db";
import type { IcpcAnnouncement } from "@/db/schema";
import {
  getIcpcContestBySlug,
  getIcpcContestProblemsCached,
  invalidateIcpcCache,
  readProblemTestcaseByOrdinal,
  readProblemTestcasePreviews,
  UUID_RE,
} from "@/lib/icpc";
import { invalidateBalloonQueueCache, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { describeDomjudgeConfigError, DomjudgeApiError, getDomjudgeClient } from "@/lib/icpc-client";
import {
  invalidateContestDomjudgeCaches,
  invalidateContestScoreboardCache,
  listSubmissionAuditHistory,
  logIcpcAudit,
  type IcpcAuditEntry,
} from "@/lib/icpc-control-plane";
import {
  claimClarificationAtomic,
  invalidateJudgeConsoleCache,
  recordClarificationHandler,
  releaseClarificationClaim,
} from "@/lib/icpc-judge";
import { resolveIcpcJudgeActor } from "@/lib/icpc-judge-auth";
import { publishIcpcJudgeEvent } from "@/lib/icpc-judge-events";
import { approveJudgeRequest, denyJudgeRequest } from "@/lib/icpc-judge-invite";
import type { ExtractedTestcasePreview } from "@/lib/icpc-package";
import {
  hasAnyManualJudgingProblem,
  MANUAL_VERDICTS,
  resolveProblemJudgingMode,
  type IcpcManualVerdict,
} from "@/lib/icpc-rules";
import { getGlobalTtlCache } from "@/lib/icpc-runtime-cache";
import {
  getCachedDomjudgeSubmissionJudgementAndRuns,
  getCachedDomjudgeSubmissionMeta,
  getCachedDomjudgeSubmissionSource,
} from "@/lib/icpc-submissions";
import type { Language } from "@/lib/ide";
import { syncIcpcContestRestrictions } from "@/lib/ide-contest";
import { normalizeIdeRestrictions, type IdeContestRestrictions } from "@/lib/ide-contest-rules";
import { timedRun } from "@/lib/ide-runner";

export type JudgeActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function claimClarificationAction(
  slug: string,
  clarificationId: string,
): Promise<JudgeActionResult> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) return { ok: false, error: "You need icpc.judge permission." };
  const cleanId = clarificationId.trim();
  if (!cleanId || cleanId.length > 64) return { ok: false, error: "Invalid clarification ID." };

  const res = await claimClarificationAtomic(contest.id, cleanId, {
    userId: actor.userId,
    seatId: actor.seatId,
    displayName: actor.displayName,
  });
  if (res.ok) {
    invalidateJudgeConsoleCache(contest.id);
    publishIcpcJudgeEvent({ type: "clarification", contestId: contest.id });
  }
  revalidatePath(`/icpc/${slug}/judge`);
  return res.ok ? { ok: true, message: "Taken — other judges now see you are handling this." } : res;
}

export async function releaseClarificationAction(
  slug: string,
  clarificationId: string,
): Promise<JudgeActionResult> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) return { ok: false, error: "You need icpc.judge permission." };
  const cleanId = clarificationId.trim();
  if (!cleanId || cleanId.length > 64) return { ok: false, error: "Invalid clarification ID." };

  const res = await releaseClarificationClaim(
    contest.id,
    cleanId,
    { userId: actor.userId, seatId: actor.seatId, displayName: actor.displayName },
    actor.canManage,
  );
  if (res.ok) {
    invalidateJudgeConsoleCache(contest.id);
    publishIcpcJudgeEvent({ type: "clarification", contestId: contest.id });
  }
  revalidatePath(`/icpc/${slug}/judge`);
  return res.ok ? { ok: true, message: "Released back to unclaimed queue." } : res;
}

export async function sendJudgeClarificationAction(slug: string, formData: FormData): Promise<JudgeActionResult> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) return { ok: false, error: "You need icpc.judge permission." };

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

  if (replyToId && replyToId.length > 64) {
    return { ok: false, error: "Invalid clarification ID." };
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

  // Atomically acquire/verify the clarification claim AFTER read-only validation and BEFORE
  // sending to DOMjudge so two judges cannot race and post duplicate or conflicting replies.
  let newlyClaimed = false;
  if (replyToId) {
    const claim = await claimClarificationAtomic(contest.id, replyToId, {
      userId: actor.userId,
      seatId: actor.seatId,
      displayName: actor.displayName,
    });
    if (!claim.ok) {
      return { ok: false, error: `${claim.error} Release the claim first before replying.` };
    }
    newlyClaimed = claim.newlyClaimed;
  }

  try {
    const created = await dj.createClarification(djContestId, {
      text,
      problem_id: djProbId,
      from_team_id: null,
      to_team_id: broadcast ? null : toTeamDjId,
      reply_to_id: replyToId,
    });
    invalidateContestDomjudgeCaches(djContestId);
    invalidateJudgeConsoleCache(contest.id);
    if (replyToId) {
      await recordClarificationHandler(contest.id, replyToId, {
        userId: actor.userId,
        seatId: actor.seatId,
        displayName: actor.displayName,
      }).catch(() => {});
    }
    if (broadcast) {
      await logIcpcAudit(db, {
        contestId: contest.id,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        action: "clarification_broadcast",
        targetType: "clarification",
        targetId: created.id,
        summary: `Broadcast clarification to ALL teams: "${text.slice(0, 140)}${text.length > 140 ? "…" : ""}"`,
        details: { replyToId, problemId: problemIdRaw, seatId: actor.seatId },
      }).catch(() => {});
    }
    publishIcpcJudgeEvent({ type: "clarification", contestId: contest.id });
    revalidatePath(`/icpc/${slug}/judge`);
    return {
      ok: true,
      message: broadcast ? "Broadcast sent to all teams." : "Reply sent to team.",
    };
  } catch (err) {
    if (replyToId && newlyClaimed) {
      await releaseClarificationClaim(
        contest.id,
        replyToId,
        { userId: actor.userId, seatId: actor.seatId, displayName: actor.displayName },
        false,
      ).catch(() => {});
    }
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
  problemStatementVersion: number | null;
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
  }>;
  /** Testcases from the problem package (single source of truth for testcase I/O previews). */
  packageTestcases: ExtractedTestcasePreview[];
  /** True when the browser already holds the current problem's testcases in RAM so payload was omitted. */
  testcasesCached?: boolean;
  firstFailingOrdinal: number | null;
  initialRunOutput: TestcaseRunOutput | null;
  manualReview: {
    verdict: IcpcManualVerdict;
    note: string | null;
    reviewedByName: string | null;
    reviewedAt: string;
  } | null;
  auditHistory: IcpcAuditEntry[];
};

const JUDGE_SANDBOX_RUN_TTL_MS = 10 * 60_000;
type CachedSandboxOutcome =
  | { status: "ok"; data: TestcaseRunOutput }
  | { status: "error"; error: string };
const judgeSandboxRunCache = getGlobalTtlCache<CachedSandboxOutcome>("icpc:judge-sandbox-run", 64);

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
  expectedOutput: string | null,
): Promise<TestcaseRunOutput> {
  try {
    const { result } = await timedRun(language, source, [
      { input, expected: expectedOutput ?? undefined },
    ]);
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
  opts?: { cachedTestcasesVersionKey?: string | null },
): Promise<{ ok: true; data: SubmissionInspection } | { ok: false; error: string }> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) return { ok: false, error: "You need icpc.judge permission." };

  const cleanSubId = submissionId.trim();
  if (!cleanSubId || cleanSubId.length > 64) {
    return { ok: false, error: "Invalid submission ID." };
  }

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;
  if (!dj || !djContestId) {
    return { ok: false, error: "DOMjudge is not connected." };
  }

  try {
    const [rawFiles, judgAndRuns, subMeta, contestProblems, reviewRows, auditHistory] = await Promise.all([
      getCachedDomjudgeSubmissionSource(dj, contest.id, djContestId, cleanSubId),
      getCachedDomjudgeSubmissionJudgementAndRuns(dj, contest.id, djContestId, cleanSubId),
      getCachedDomjudgeSubmissionMeta(dj, contest.id, djContestId, cleanSubId).catch(() => null),
      getIcpcContestProblemsCached(contest.id),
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
      listSubmissionAuditHistory(contest.id, cleanSubId).catch(() => []),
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

    const latest = judgAndRuns.latest;
    const runs: SubmissionInspection["runs"] = judgAndRuns.runs.map((r) => ({
      id: r.id,
      ordinal: r.ordinal,
      verdict: r.verdict,
      runTimeMs: r.runTimeMs,
    }));

    // Resolve local problem & cached CDP testcase previews (singleflight byte-LRU) so concurrent
    // judge inspections don't block the Node event loop inflating package.zip on every click.
    // If the judge's browser already holds the matching problemId:vN testcases in RAM, omit them!
    let problemId: string | null = null;
    let problemStatementVersion: number | null = null;
    let packageTestcases: ExtractedTestcasePreview[] = [];
    let testcasesCached = false;
    if (subMeta?.problem_id) {
      const prob = contestProblems.find((p) => p.domjudgeProblemId === subMeta.problem_id) ?? null;
      if (prob) {
        problemId = prob.id;
        problemStatementVersion = prob.statementVersion;
        const expectedVersionKey = `${prob.id}:v${prob.statementVersion}`;
        if (opts?.cachedTestcasesVersionKey && opts.cachedTestcasesVersionKey === expectedVersionKey) {
          testcasesCached = true;
        } else {
          packageTestcases = await readProblemTestcasePreviews(contest.id, prob.id, {
            maxPreviewChars: 12_000,
            versionKey: prob.statementVersion,
          });
        }
      }
    }

    const firstFailingRun = runs.find((r) => r.verdict !== "AC" && r.verdict !== "PENDING");
    const firstFailingOrdinal =
      firstFailingRun?.ordinal ??
      (latest?.judgement_type_id === "CE"
        ? (packageTestcases[0]?.ordinal ?? (testcasesCached ? 1 : null))
        : null);

    // Return immediately so source code, DOMjudge runs, and testcase I/O render without waiting
    // on Piston; JudgeConsoleClient auto-triggers `runSubmissionOnTestcaseAction` only when needed.
    const initialRunOutput: TestcaseRunOutput | null = null;

    const rev = reviewRows[0] ?? null;

    return {
      ok: true,
      data: {
        submissionId: cleanSubId,
        problemId,
        problemStatementVersion,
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
        testcasesCached,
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
        auditHistory,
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

export async function fetchSubmissionSourceForDiffAction(
  slug: string,
  submissionId: string,
): Promise<
  | { ok: true; submissionId: string; files: Array<{ id: string; filename: string; source: string }> }
  | { ok: false; error: string }
> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) return { ok: false, error: "You need icpc.judge permission." };

  const cleanSubId = typeof submissionId === "string" ? submissionId.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(cleanSubId)) {
    return { ok: false, error: "Invalid submission ID." };
  }

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;
  if (!dj || !djContestId) {
    return { ok: false, error: "DOMjudge is not connected." };
  }

  try {
    const rawFiles = await getCachedDomjudgeSubmissionSource(dj, contest.id, djContestId, cleanSubId);
    const MAX_DIFF_CHARS = 128 * 1024;
    return {
      ok: true,
      submissionId: cleanSubId,
      files: rawFiles.map((f) => ({
        id: f.id,
        filename: f.filename,
        source:
          f.source.length > MAX_DIFF_CHARS
            ? `${f.source.slice(0, MAX_DIFF_CHARS)}\n/* ... truncated (exceeds 128 KB display limit) ... */`
            : f.source,
      })),
    };
  } catch (err) {
    console.error("[icpc] fetchSubmissionSourceForDiffAction failed:", err);
    return { ok: false, error: "Could not load previous submission source from DOMjudge." };
  }
}

export async function runSubmissionOnTestcaseAction(
  slug: string,
  submissionId: string,
  ordinal: number,
  opts?: { force?: boolean },
): Promise<{ ok: true; data: TestcaseRunOutput } | { ok: false; error: string }> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) return { ok: false, error: "You need icpc.judge permission." };

  const cleanSubId = submissionId.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(cleanSubId) || !Number.isInteger(ordinal) || ordinal < 1 || ordinal > 10_000) {
    return { ok: false, error: "Invalid submission or testcase ordinal." };
  }

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;
  if (!dj || !djContestId) {
    return { ok: false, error: "DOMjudge is not connected." };
  }

  try {
    const [rawFiles, subMeta, contestProblems] = await Promise.all([
      getCachedDomjudgeSubmissionSource(dj, contest.id, djContestId, cleanSubId),
      getCachedDomjudgeSubmissionMeta(dj, contest.id, djContestId, cleanSubId),
      getIcpcContestProblemsCached(contest.id),
    ]);

    const sandboxLang = mapDomjudgeLanguageToSandbox(subMeta.language_id);
    if (!sandboxLang) {
      return { ok: false, error: `Sandbox execution is not supported for language "${subMeta.language_id}".` };
    }
    const source = rawFiles[0]?.source;
    if (!source) return { ok: false, error: "No source code found for this submission." };

    const prob = contestProblems.find((p) => p.domjudgeProblemId === subMeta.problem_id) ?? null;
    if (!prob) return { ok: false, error: "Problem package not linked in Arena." };

    const runCacheKey = `${djContestId}:${contest.id}:${cleanSubId}:${prob.id}:v${prob.statementVersion}:o${ordinal}`;
    if (opts?.force) {
      judgeSandboxRunCache.delete(runCacheKey);
    }

    const executeFresh = async (): Promise<CachedSandboxOutcome> => {
      const tc = await readProblemTestcaseByOrdinal(contest.id, prob.id, ordinal, {
        maxBytes: 256 * 1024,
        versionKey: prob.statementVersion,
      });
      if (tc.status === "missing_zip") {
        return { status: "error", error: "Problem package ZIP is not cached on disk." };
      }
      if (tc.status === "missing_testcase") {
        return { status: "error", error: `Testcase #${ordinal} not found in problem package.` };
      }
      const data = await runCodeOnTestcase(sandboxLang, source, ordinal, tc.input, tc.expectedOutput);
      return { status: "ok", data };
    };

    const outcome = await judgeSandboxRunCache.getOrLoad(
      runCacheKey,
      JUDGE_SANDBOX_RUN_TTL_MS,
      executeFresh,
      (val) => val.status === "ok" && val.data.ok,
    );
    if (outcome.status === "error") {
      return { ok: false, error: outcome.error };
    }
    return { ok: true, data: outcome.data };
  } catch (err) {
    if (err instanceof DomjudgeApiError && err.status === 404) {
      return { ok: false, error: "Submission not found in DOMjudge." };
    }
    if (err instanceof DomjudgeApiError) {
      return { ok: false, error: `Could not reach DOMjudge (HTTP ${err.status}).` };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not execute submission on testcase.",
    };
  }
}

export async function submitManualVerdictAction(
  slug: string,
  payload: {
    submissionId: string;
    verdict: string;
    note?: string | null;
    expectedReviewedAt?: string | null;
    autoVerdict?: string | null;
  },
): Promise<
  | {
      ok: true;
      message: string;
      review: { verdict: IcpcManualVerdict; note: string | null; reviewedByName: string; reviewedAt: string };
      auditEntry: IcpcAuditEntry;
    }
  | { ok: false; error: string; conflict?: boolean }
> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) return { ok: false, error: "You need icpc.judge permission." };
  const cleanSubId = payload.submissionId.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(cleanSubId)) {
    return { ok: false, error: "Invalid submission ID." };
  }

  const upper = payload.verdict.trim().toUpperCase() as IcpcManualVerdict;
  if (!MANUAL_VERDICTS.includes(upper)) {
    return { ok: false, error: `Invalid verdict. Choose one of: ${MANUAL_VERDICTS.join(", ")}.` };
  }

  const contestProblems = await db
    .select({
      domjudgeProblemId: icpcProblems.domjudgeProblemId,
      letter: icpcProblems.letter,
      judgingMode: icpcProblems.judgingMode,
    })
    .from(icpcProblems)
    .where(eq(icpcProblems.contestId, contest.id));

  if (!hasAnyManualJudgingProblem(contest.judgingMode, contestProblems)) {
    return {
      ok: false,
      error: "Manual judge verdicts are only active for problems set to Manual Review.",
    };
  }

  // Verify the submission belongs to this contest in DOMjudge when connected, and that its problem uses manual review.
  const dj = getDomjudgeClient();
  if (dj && contest.domjudgeContestId) {
    try {
      const subMeta = await dj.getSubmission(contest.domjudgeContestId, cleanSubId);
      const prob = contestProblems.find((p) => p.domjudgeProblemId === subMeta.problem_id);
      if (resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode) !== "auto_manual") {
        return {
          ok: false,
          error: prob
            ? `Problem ${prob.letter} is set to Autojudge — switch it to Manual Review in Admin Studio to publish manual verdicts.`
            : "Manual judge verdicts are only active for problems set to Manual Review.",
        };
      }
    } catch (err) {
      if (err instanceof RangeError || (err instanceof DomjudgeApiError && err.status === 400)) {
        return { ok: false, error: "Invalid submission ID." };
      }
      if (err instanceof DomjudgeApiError && err.status === 404) {
        return { ok: false, error: `Submission #${cleanSubId} was not found in this contest.` };
      }
      // If DOMjudge momentarily times out, allow saving review rather than blocking judging.
    }
  }

  const note = payload.note?.trim().slice(0, 500) || null;
  const now = new Date();
  const actorName = actor.displayName;
  const autoUpper = payload.autoVerdict?.trim().toUpperCase() || null;

  try {
    const txRes = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          verdict: icpcSubmissionReviews.verdict,
          reviewedAt: icpcSubmissionReviews.reviewedAt,
          reviewerName: users.name,
          reviewedByStoredName: icpcSubmissionReviews.reviewedByName,
        })
        .from(icpcSubmissionReviews)
        .leftJoin(users, eq(icpcSubmissionReviews.reviewedBy, users.id))
        .where(
          and(
            eq(icpcSubmissionReviews.contestId, contest.id),
            eq(icpcSubmissionReviews.domjudgeSubmissionId, cleanSubId),
          ),
        )
        .limit(1);

      // Atomic optimistic concurrency check: prevent silent overwrite when two judges triage simultaneously.
      if (payload.expectedReviewedAt === null) {
        const inserted = await tx
          .insert(icpcSubmissionReviews)
          .values({
            contestId: contest.id,
            domjudgeSubmissionId: cleanSubId,
            verdict: upper,
            note,
            reviewedBy: actor.userId,
            reviewedByName: actorName,
            reviewedAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: icpcSubmissionReviews.id });
        if (inserted.length === 0) {
          return {
            conflict: true as const,
            error: existing
              ? `Already reviewed as ${existing.verdict} by ${existing.reviewerName ?? existing.reviewedByStoredName ?? "another judge"} — reload to inspect before overriding.`
              : "Another judge just published a verdict for this submission — reload to inspect before overriding.",
          };
        }
      } else if (typeof payload.expectedReviewedAt === "string") {
        const expectedDate = new Date(payload.expectedReviewedAt);
        if (Number.isNaN(expectedDate.getTime())) {
          return {
            conflict: true as const,
            error: "Review state changed concurrently — reload and try again.",
          };
        }
        const updated = await tx
          .update(icpcSubmissionReviews)
          .set({
            verdict: upper,
            note,
            reviewedBy: actor.userId,
            reviewedByName: actorName,
            reviewedAt: now,
          })
          .where(
            and(
              eq(icpcSubmissionReviews.contestId, contest.id),
              eq(icpcSubmissionReviews.domjudgeSubmissionId, cleanSubId),
              eq(icpcSubmissionReviews.reviewedAt, expectedDate),
            ),
          )
          .returning({ id: icpcSubmissionReviews.id });
        if (updated.length === 0) {
          return {
            conflict: true as const,
            error: existing
              ? `Already reviewed as ${existing.verdict} by ${existing.reviewerName ?? existing.reviewedByStoredName ?? "another judge"} — reload to inspect before overriding.`
              : "Review state changed concurrently — reload and try again.",
          };
        }
      } else {
        await tx
          .insert(icpcSubmissionReviews)
          .values({
            contestId: contest.id,
            domjudgeSubmissionId: cleanSubId,
            verdict: upper,
            note,
            reviewedBy: actor.userId,
            reviewedByName: actorName,
            reviewedAt: now,
          })
          .onConflictDoUpdate({
            target: [icpcSubmissionReviews.contestId, icpcSubmissionReviews.domjudgeSubmissionId],
            set: {
              verdict: upper,
              note,
              reviewedBy: actor.userId,
              reviewedByName: actorName,
              reviewedAt: now,
            },
          });
      }

      const isOverride =
        Boolean(existing && existing.verdict !== upper) ||
        Boolean(autoUpper && MANUAL_VERDICTS.includes(autoUpper as IcpcManualVerdict) && autoUpper !== upper);

      const summary = existing
        ? `Changed verdict for #${cleanSubId}: ${existing.verdict} -> ${upper}${note ? ` ("${note.slice(0, 80)}")` : ""}`
        : autoUpper && autoUpper !== upper
          ? `Overrode auto ${autoUpper} -> ${upper} for #${cleanSubId}${note ? ` ("${note.slice(0, 80)}")` : ""}`
          : `Published ${upper} for #${cleanSubId}${note ? ` ("${note.slice(0, 80)}")` : ""}`;

      await logIcpcAudit(tx, {
        contestId: contest.id,
        actorUserId: actor.userId,
        actorName,
        action: isOverride ? "verdict_override" : "verdict_publish",
        targetType: "submission",
        targetId: cleanSubId,
        summary,
        details: {
          previousVerdict: existing?.verdict ?? null,
          autoVerdict: autoUpper,
          verdict: upper,
          note,
          seatId: actor.seatId,
        },
      });

      if (upper !== "AC") {
        // Atomically revoke any undelivered auto-balloon queued for this submission if downgraded from AC.
        await tx
          .delete(icpcBalloons)
          .where(
            and(
              eq(icpcBalloons.contestId, contest.id),
              eq(icpcBalloons.domjudgeSubmissionId, cleanSubId),
              eq(icpcBalloons.isManual, false),
              ne(icpcBalloons.status, "delivered"),
            ),
          );
      }

      return {
        conflict: false as const,
        auditEntry: {
          id: randomUUID(),
          actorName,
          action: (isOverride ? "verdict_override" : "verdict_publish") as IcpcAuditEntry["action"],
          targetType: "submission" as const,
          targetId: cleanSubId,
          summary,
          details: { previousVerdict: existing?.verdict ?? null, autoVerdict: autoUpper, verdict: upper, note },
          createdAt: now.toISOString(),
        },
      };
    });

    if (txRes.conflict) {
      return { ok: false, error: txRes.error, conflict: true };
    }

    invalidateContestScoreboardCache(contest.id);
    invalidateContestDomjudgeCaches(contest.domjudgeContestId);
    invalidateJudgeConsoleCache(contest.id);
    invalidateBalloonQueueCache(contest.id, { resetSyncFingerprint: true });
    void syncBalloonsFromDomjudge(contest.id, { force: true }).catch(() => {});
    publishIcpcJudgeEvent({
      type: "verdict",
      contestId: contest.id,
      submissionId: cleanSubId,
      verdict: upper,
    });

    revalidatePath(`/icpc/${slug}/judge`);
    revalidatePath(`/icpc/${slug}/scoreboard`);
    revalidatePath(`/icpc/${slug}/resolver`);
    revalidatePath(`/icpc/${slug}/balloons`);
    revalidatePath(`/icpc/${slug}/submissions/${cleanSubId}`);

    return {
      ok: true,
      message: `Final verdict for #${cleanSubId} set to ${upper}.`,
      review: {
        verdict: upper,
        note,
        reviewedByName: actorName,
        reviewedAt: now.toISOString(),
      },
      auditEntry: txRes.auditEntry,
    };
  } catch (err) {
    console.error("[icpc] submitManualVerdictAction failed:", err);
    return { ok: false, error: "Could not save manual verdict." };
  }
}

export async function promoteClarificationToAnnouncementAction(
  slug: string,
  payload: { text: string; severity?: "info" | "warning" | "urgent"; clarificationId?: string | null; problemId?: string | null },
): Promise<JudgeActionResult> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) return { ok: false, error: "You need icpc.judge permission." };

  const text = payload.text.trim();
  if (text.length < 3 || text.length > 500) {
    return { ok: false, error: "Announcement text must be between 3 and 500 characters." };
  }
  const severity: IcpcAnnouncement["severity"] =
    payload.severity === "urgent" || payload.severity === "warning" ? payload.severity : "info";

  const now = new Date();
  const actorName = actor.displayName;
  const newItem: IcpcAnnouncement = {
    id: randomUUID(),
    text,
    severity,
    createdAt: now.toISOString(),
  };

  try {
    await db.transaction(async (tx) => {
      const [latest] = await tx
        .select({ announcements: icpcContests.announcements })
        .from(icpcContests)
        .where(eq(icpcContests.id, contest.id))
        .for("update")
        .limit(1);
      const nextList = [newItem, ...(latest?.announcements ?? [])].slice(0, 10);
      await tx
        .update(icpcContests)
        .set({ announcements: nextList, updatedAt: now })
        .where(eq(icpcContests.id, contest.id));
      await logIcpcAudit(tx, {
        contestId: contest.id,
        actorUserId: actor.userId,
        actorName,
        action: "clarification_promote",
        targetType: "clarification",
        targetId: payload.clarificationId || newItem.id,
        summary: `Promoted clarification to pinned ${severity.toUpperCase()} announcement: "${text.slice(0, 120)}${text.length > 120 ? "…" : ""}"`,
        details: { severity, announcementId: newItem.id, problemId: payload.problemId ?? null, seatId: actor.seatId },
      });
    });

    // Also broadcast via DOMjudge so every team's clarification feed receives it.
    const dj = getDomjudgeClient();
    if (dj && contest.domjudgeContestId) {
      let djProbId: string | null = null;
      if (payload.problemId && UUID_RE.test(payload.problemId)) {
        const [prob] = await db
          .select({ domjudgeProblemId: icpcProblems.domjudgeProblemId })
          .from(icpcProblems)
          .where(and(eq(icpcProblems.id, payload.problemId), eq(icpcProblems.contestId, contest.id)))
          .limit(1);
        djProbId = prob?.domjudgeProblemId ?? null;
      }
      await dj
        .createClarification(contest.domjudgeContestId, {
          text,
          problem_id: djProbId,
          from_team_id: null,
          to_team_id: null,
          reply_to_id: payload.clarificationId || null,
        })
        .catch(() => {});
      invalidateContestDomjudgeCaches(contest.domjudgeContestId);
    }
    if (payload.clarificationId) {
      await recordClarificationHandler(contest.id, payload.clarificationId, {
        userId: actor.userId,
        seatId: actor.seatId,
        displayName: actor.displayName,
      }).catch(() => {});
    }

    invalidateIcpcCache();
    invalidateJudgeConsoleCache(contest.id);
    publishIcpcJudgeEvent({ type: "clarification", contestId: contest.id });
    revalidatePath(`/icpc/${slug}/judge`);
    revalidatePath(`/icpc/${slug}`);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return { ok: true, message: "Pinned as contest announcement and broadcast to all teams." };
  } catch (err) {
    console.error("[icpc] promoteClarificationToAnnouncementAction failed:", err);
    return { ok: false, error: "Could not promote clarification to announcement." };
  }
}

export async function updateJudgeIdeRestrictionsAction(
  slug: string,
  restrictions: Partial<IdeContestRestrictions>,
): Promise<{ ok: true; message: string; restrictions: IdeContestRestrictions } | { ok: false; error: string }> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor || actor.kind !== "user" || !actor.canManage) {
    return { ok: false, error: "Only contest managers can change IDE Contest Mode restrictions." };
  }

  const clean = normalizeIdeRestrictions(restrictions);
  try {
    await db
      .update(icpcContests)
      .set({ ideRestrictions: clean, updatedAt: new Date() })
      .where(eq(icpcContests.id, contest.id));
    await syncIcpcContestRestrictions(contest.id, clean);
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: actor.userId,
      actorName: actor.displayName,
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary: "Updated IDE Contest Mode restrictions.",
      details: { ideRestrictions: clean },
    }).catch(() => {});
    invalidateIcpcCache();
    revalidatePath(`/icpc/${slug}/judge`);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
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

/**
 * Approve or deny a pending judge onboarding request directly from the Judge Console
 * (allowed for Contest Admins, and for Google-authenticated Judges when `allowJudgeApprovals` is enabled).
 * Lab PC temporary passes can NEVER approve other judges.
 */
export async function decideJudgeRequestFromConsoleAction(
  slug: string,
  input: { requestId: string; decision: "approve" | "deny"; grantDomjudge?: boolean },
): Promise<JudgeActionResult> {
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const actor = await resolveIcpcJudgeActor(contest.id, { mode: "full" });
  if (!actor || actor.kind !== "user" || !actor.canApproveJudges) {
    return { ok: false, error: "You do not have permission to approve or deny judge requests." };
  }
  if (!UUID_RE.test(input.requestId)) {
    return { ok: false, error: "Invalid request ID." };
  }

  if (input.decision === "deny") {
    const res = await denyJudgeRequest({
      contest: { id: contest.id, slug: contest.slug },
      requestId: input.requestId,
      approver: { id: actor.userId, name: actor.displayName },
    });
    if (!res.ok) return res;
    revalidatePath(`/icpc/${slug}/judge`);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return { ok: true, message: "Judge request denied." };
  }

  const res = await approveJudgeRequest({
    contest: { id: contest.id, slug: contest.slug, title: contest.title, endsAt: contest.endsAt },
    requestId: input.requestId,
    approver: {
      id: actor.userId,
      name: actor.displayName,
      canGrantDomjudge: actor.canGrantDomjudge,
    },
    grantDomjudgeOverride: actor.canGrantDomjudge ? input.grantDomjudge : false,
  });
  if (!res.ok) return res;
  revalidatePath(`/icpc/${slug}/judge`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    message:
      res.request.mode === "lab_pass"
        ? `Approved Lab PC Judge Pass for ${res.request.displayName}.`
        : `Approved ${res.request.displayName} as Judge${res.request.grantDomjudge ? " (+ DOMjudge)" : ""}.`,
  };
}
