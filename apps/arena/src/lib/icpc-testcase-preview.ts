import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import {
  db,
  icpcContests,
  icpcJudgements,
  icpcProblemRevisions,
  icpcProblems,
  icpcProblemSolutions,
  icpcSubmissions,
  icpcTeams,
  icpcTestcasePreviewResults,
  icpcTestcasePreviews,
  judgeJobs,
} from "@/db";
import { getLocalCasStore } from "./cas";
import { bumpCasRevisionGen } from "./cas-auth";
import { invalidateBalloonQueueCache } from "./icpc-balloons";
import { getDomjudgeClient, latestJudgementsBySubmission } from "./icpc-client";
import { newUlid } from "./icpc-cluster-clock";
import {
  ackCoordinatorJobsBatch,
  buildCoordinatorTickets,
  isCoordinatorEnabled,
  pushCoordinatorTicketsBatch,
  type CoordinatorTicket,
} from "./icpc-coordinator-client";
import { publishIcpcContestantEvent } from "./icpc-contestant-events";
import { invalidateJudgeConsoleCache } from "./icpc-judge";
import { publishIcpcJudgeEvent } from "./icpc-judge-events";
import {
  computeJudgeSpecHash,
  type ContestSnapshotRoot,
  type MerkleCheckerSpec,
  type MerkleTestcaseGroupNode,
  type ProblemRevisionManifest,
} from "./icpc-merkle";
import {
  appendClusterEvent,
  awardNativeBalloonIfEligible,
  findReusableMemoJudgement,
  invalidateNativeTeamSubmissionsCache,
  nextLocalHlc,
  revokeNativeUndeliveredBalloonIfNeeded,
  type ReusableMemoJudgement,
} from "./icpc-native-judge";
import {
  computeShadowVerdictDiffs,
  evaluateContestReadiness,
  type ContestReadinessReport,
  type ShadowVerdictDiffSummary,
} from "./icpc-native-ops";
import { resolveEffectiveVerdict, resolveProblemJudgingMode } from "./icpc-rules";
import { bumpIcpcCacheGen } from "./icpc-runtime-cache";
import { invalidateIncrementalScoreboard } from "./icpc-scoreboard-delta";
import { listContestWorkers } from "./icpc-worker-scheduler";
import { notifyWorkersOfNewJob } from "./icpc-worker-wakeups";

const MAX_PREVIEW_TARGETS = 250;
const MAX_RUNNING_PREVIEWS_PER_CONTEST = 5;
const MAX_DRAFT_BLOB_BYTES = 8 * 1024 * 1024; // 8 MiB per staged testcase input/answer
const MAX_REJUDGE_BATCH = 500;
const BULK_CHUNK = 250;

export type TestcasePreviewSummary = {
  id: string;
  problemId: string;
  problemLetter: string;
  problemTitle: string;
  testcaseName: string;
  groupName: "sample" | "secret";
  inBytes: number;
  ansBytes: number;
  targetScope: "models_only" | "models_and_ac" | "all_submissions";
  status: "running" | "ready" | "committed" | "discarded";
  totalTargets: number;
  completedTargets: number;
  flippedCount: number;
  createdAtIso: string;
  results: Array<{
    id: string;
    targetKind: "model_solution" | "submission";
    submissionId: string | null;
    modelSolutionId: string | null;
    label: string;
    oldVerdict: string;
    newVerdict: string;
    verdictChanged: boolean;
    runTimeMs: number | null;
    memoryKb: number | null;
    checkerMessage: string | null;
  }>;
};

/**
 * Resolve standard checker kind matching Go worker `runner.go:resolveCheckerKind`.
 * Returns `"custom"` when the problem uses a custom output validator (checked via `checker` spec in payload).
 */
function resolvePreviewCheckerKind(checker: MerkleCheckerSpec | undefined): string {
  if (!checker) return "wcmp";
  if (checker.kind === "custom") return "custom";
  const flags = (checker.flags ?? "").toLowerCase();
  if (flags.includes("1e-9")) return "rcmp9";
  if (flags.includes("1e-6")) return "rcmp6";
  if (flags.includes("1e-4")) return "rcmp4";
  return "wcmp";
}

function normalizeWorkerLanguage(raw: string): "cpp" | "java" | "python" | null {
  const clean = raw.trim().toLowerCase();
  if (clean === "cpp" || clean === "c++" || clean === "cc" || clean === "cxx" || clean.startsWith("cpp")) {
    return "cpp";
  }
  if (clean === "python" || clean === "py" || clean === "py3" || clean === "python3") {
    return "python";
  }
  if (clean === "java" || clean.startsWith("java")) {
    return "java";
  }
  return null;
}

/**
 * Stage a draft testcase into LocalCasStore (WITHOUT mutating live problem revisions!)
 * and enqueue P3 `shadow_testcase` dry-run jobs against model solutions + existing AC submissions.
 */
export async function stageTestcasePreview(params: {
  contestId: string;
  problemId: string;
  testcaseName: string;
  groupName: "sample" | "secret";
  inputText: string;
  answerText: string;
  targetScope: "models_only" | "models_and_ac" | "all_submissions";
  userId: string;
}): Promise<{ previewId: string; totalTargets: number }> {
  const inputBytes = Buffer.from(params.inputText, "utf8");
  const answerBytes = Buffer.from(params.answerText, "utf8");
  if (inputBytes.length === 0 || answerBytes.length === 0) {
    throw new Error("Both testcase input and expected output are required.");
  }
  if (inputBytes.length > MAX_DRAFT_BLOB_BYTES || answerBytes.length > MAX_DRAFT_BLOB_BYTES) {
    throw new Error("Draft testcase input/output exceeds 8 MB limit.");
  }

  const cleanName = params.testcaseName.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "custom_01";

  const [problem, runningCountRow] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        activeRevisionId: icpcProblems.activeRevisionId,
        manifestSha256: icpcProblems.manifestSha256,
        timeLimitMs: icpcProblems.timeLimitMs,
        memoryLimitMb: icpcProblems.memoryLimitMb,
      })
      .from(icpcProblems)
      .where(and(eq(icpcProblems.id, params.problemId), eq(icpcProblems.contestId, params.contestId)))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(icpcTestcasePreviews)
      .where(and(eq(icpcTestcasePreviews.contestId, params.contestId), eq(icpcTestcasePreviews.status, "running")))
      .then((r) => r[0]?.n ?? 0),
  ]);

  if (!problem) {
    throw new Error("Problem not found in this contest.");
  }
  if (!problem.activeRevisionId) {
    throw new Error(
      `Problem ${problem.letter} is not indexed in the local package cache yet. Click "Sync Packages to Judge Cache" first.`,
    );
  }
  if (runningCountRow >= MAX_RUNNING_PREVIEWS_PER_CONTEST) {
    throw new Error(
      `Too many dry-run previews are already running (${runningCountRow}/${MAX_RUNNING_PREVIEWS_PER_CONTEST}). Wait for one to finish or discard an old draft.`,
    );
  }

  const [rev] = await db
    .select({ manifestJson: icpcProblemRevisions.manifestJson })
    .from(icpcProblemRevisions)
    .where(eq(icpcProblemRevisions.id, problem.activeRevisionId))
    .limit(1);
  const manifest = rev?.manifestJson as unknown as ProblemRevisionManifest | undefined;
  const checkerKind = resolvePreviewCheckerKind(manifest?.checker);

  const cas = getLocalCasStore();
  // Verify the testcase name does not already exist in the target group.
  const existingGroupRef = manifest?.groups?.find((g) => g.name === params.groupName);
  if (existingGroupRef) {
    const existingGroup = await cas
      .getJson<MerkleTestcaseGroupNode>(existingGroupRef.treeHash)
      .catch(() => null);
    if (existingGroup?.cases?.some((c) => c.name === cleanName)) {
      throw new Error(
        `A testcase named "${cleanName}" already exists in ${params.groupName}/. Choose a different name.`,
      );
    }
  }

  await cas.ensureFreeDiskSpace(inputBytes.length + answerBytes.length + 1024 * 1024);

  // Write draft blobs to CAS BEFORE creating DB rows (never mutates active problem revision!).
  const [inPut, ansPut] = await Promise.all([cas.put(inputBytes), cas.put(answerBytes)]);

  const [modelsRaw, subRows] = await Promise.all([
    db
      .select({
        id: icpcProblemSolutions.id,
        name: icpcProblemSolutions.name,
        language: icpcProblemSolutions.language,
        expectedVerdict: icpcProblemSolutions.expectedVerdict,
        sourceCode: icpcProblemSolutions.sourceCode,
      })
      .from(icpcProblemSolutions)
      .where(eq(icpcProblemSolutions.problemId, problem.id))
      .orderBy(asc(icpcProblemSolutions.name))
      .limit(40),
    params.targetScope === "models_only"
      ? Promise.resolve([])
      : db
          .select({
            id: icpcSubmissions.id,
            language: icpcSubmissions.language,
            effectiveVerdict: icpcSubmissions.effectiveVerdict,
            teamId: icpcSubmissions.teamId,
            teamName: icpcTeams.name,
          })
          .from(icpcSubmissions)
          .leftJoin(icpcTeams, eq(icpcSubmissions.teamId, icpcTeams.id))
          .where(
            params.targetScope === "models_and_ac"
              ? and(
                  eq(icpcSubmissions.contestId, params.contestId),
                  eq(icpcSubmissions.problemId, problem.id),
                  eq(icpcSubmissions.effectiveVerdict, "AC"),
                )
              : and(
                  eq(icpcSubmissions.contestId, params.contestId),
                  eq(icpcSubmissions.problemId, problem.id),
                ),
          )
          .orderBy(desc(icpcSubmissions.submittedAt))
          .limit(MAX_PREVIEW_TARGETS),
  ]);

  const models = modelsRaw
    .map((m) => {
      const normalizedLang = normalizeWorkerLanguage(m.language);
      return normalizedLang ? { ...m, normalizedLang } : null;
    })
    .filter((m): m is NonNullable<typeof m> => m !== null);

  const remainingSlots = Math.max(0, MAX_PREVIEW_TARGETS - models.length);
  const selectedSubs = subRows.slice(0, remainingSlots);
  const totalTargets = models.length + selectedSubs.length;
  const now = new Date();

  const previewResult = await db.transaction(async (tx) => {
    const [preview] = await tx
      .insert(icpcTestcasePreviews)
      .values({
        contestId: params.contestId,
        problemId: problem.id,
        baseRevisionId: problem.activeRevisionId,
        testcaseName: cleanName,
        groupName: params.groupName,
        inSha256: inPut.hash,
        inBytes: inPut.bytes,
        ansSha256: ansPut.hash,
        ansBytes: ansPut.bytes,
        targetScope: params.targetScope,
        status: totalTargets === 0 ? "ready" : "running",
        totalTargets,
        completedTargets: 0,
        flippedCount: 0,
        createdBy: params.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: icpcTestcasePreviews.id });

    const jobsToInsert: Array<typeof judgeJobs.$inferInsert> = [];

    for (const m of models) {
      jobsToInsert.push({
        id: newUlid(now.getTime()),
        kind: "shadow_testcase",
        contestId: params.contestId,
        problemId: problem.id,
        priority: 3, // P3 non-blocking shadow preview
        requiredPool: "official",
        payloadJson: {
          previewId: preview.id,
          targetKind: "model_solution",
          modelSolutionId: m.id,
          label: `Model: ${m.name}`,
          oldVerdict: m.expectedVerdict || "AC",
          language: m.normalizedLang,
          sourceCode: m.sourceCode,
          inSha256: inPut.hash,
          ansSha256: ansPut.hash,
          manifestSha256: problem.manifestSha256 ?? null,
          checkerKind,
          timeLimitMs: problem.timeLimitMs,
          memoryLimitMb: problem.memoryLimitMb,
        },
        status: "queued",
        stage: "queued",
      });
    }

    for (const s of selectedSubs) {
      jobsToInsert.push({
        id: newUlid(now.getTime()),
        kind: "shadow_testcase",
        contestId: params.contestId,
        problemId: problem.id,
        submissionId: s.id,
        teamId: s.teamId,
        priority: 3,
        requiredPool: "official",
        payloadJson: {
          previewId: preview.id,
          targetKind: "submission",
          submissionId: s.id,
          label: `${s.teamName ?? "Team"} · #${s.id.slice(-6)}`,
          oldVerdict: s.effectiveVerdict,
          language: s.language,
          inSha256: inPut.hash,
          ansSha256: ansPut.hash,
          manifestSha256: problem.manifestSha256 ?? null,
          checkerKind,
          timeLimitMs: problem.timeLimitMs,
          memoryLimitMb: problem.memoryLimitMb,
        },
        status: "queued",
        stage: "queued",
      });
    }

    for (let i = 0; i < jobsToInsert.length; i += BULK_CHUNK) {
      await tx.insert(judgeJobs).values(jobsToInsert.slice(i, i + BULK_CHUNK));
    }

    return {
      previewId: preview.id,
      coordinatorBatch: buildCoordinatorTickets(jobsToInsert, { kind: "shadow_testcase", requiredPool: "official" }),
    };
  });

  // Expose the two draft CAS hashes to scoped contest workers immediately.
  bumpCasRevisionGen();
  if (totalTargets > 0) {
    notifyWorkersOfNewJob({ requiredPool: "official", contestId: params.contestId, count: Math.min(32, totalTargets) });
    if (isCoordinatorEnabled() && previewResult.coordinatorBatch.length > 0) {
      void pushCoordinatorTicketsBatch(previewResult.coordinatorBatch).catch(() => {});
    }
  }

  return { previewId: previewResult.previewId, totalTargets };
}

export async function listContestTestcasePreviews(contestId: string): Promise<TestcasePreviewSummary[]> {
  const previews = await db
    .select({
      id: icpcTestcasePreviews.id,
      problemId: icpcTestcasePreviews.problemId,
      problemLetter: icpcProblems.letter,
      problemTitle: icpcProblems.title,
      testcaseName: icpcTestcasePreviews.testcaseName,
      groupName: icpcTestcasePreviews.groupName,
      inBytes: icpcTestcasePreviews.inBytes,
      ansBytes: icpcTestcasePreviews.ansBytes,
      targetScope: icpcTestcasePreviews.targetScope,
      status: icpcTestcasePreviews.status,
      totalTargets: icpcTestcasePreviews.totalTargets,
      completedTargets: icpcTestcasePreviews.completedTargets,
      flippedCount: icpcTestcasePreviews.flippedCount,
      createdAt: icpcTestcasePreviews.createdAt,
    })
    .from(icpcTestcasePreviews)
    .innerJoin(icpcProblems, eq(icpcTestcasePreviews.problemId, icpcProblems.id))
    .where(eq(icpcTestcasePreviews.contestId, contestId))
    .orderBy(desc(icpcTestcasePreviews.createdAt))
    .limit(12);

  if (previews.length === 0) return [];
  const previewIds = previews.map((p) => p.id);

  // Cap to top 50 rows per preview in Postgres (flips first) so Admin Studio stays lightweight.
  const rankedResults = await db.execute<{
    id: string;
    preview_id: string;
    target_kind: "model_solution" | "submission";
    submission_id: string | null;
    model_solution_id: string | null;
    label: string;
    old_verdict: string;
    new_verdict: string;
    verdict_changed: boolean;
    run_time_ms: number | null;
    memory_kb: number | null;
    checker_message: string | null;
  }>(sql`
    SELECT id, preview_id, target_kind, submission_id, model_solution_id,
           label, old_verdict, new_verdict, verdict_changed,
           run_time_ms, memory_kb, checker_message
    FROM (
      SELECT r.*,
             ROW_NUMBER() OVER (
               PARTITION BY r.preview_id
               ORDER BY r.verdict_changed DESC, r.label ASC
             ) AS rn
      FROM icpc_testcase_preview_results r
      WHERE r.preview_id IN (${sql.join(previewIds.map((id) => sql`${id}::uuid`), sql`, `)})
    ) ranked
    WHERE rn <= 50
    ORDER BY verdict_changed DESC, label ASC
  `);

  const rows = rankedResults as unknown as Array<{
    id: string;
    preview_id: string;
    target_kind: "model_solution" | "submission";
    submission_id: string | null;
    model_solution_id: string | null;
    label: string;
    old_verdict: string;
    new_verdict: string;
    verdict_changed: boolean;
    run_time_ms: number | null;
    memory_kb: number | null;
    checker_message: string | null;
  }>;

  const resultsByPreview = new Map<string, TestcasePreviewSummary["results"]>();
  for (const r of rows) {
    const arr = resultsByPreview.get(r.preview_id) ?? [];
    arr.push({
      id: r.id,
      targetKind: r.target_kind,
      submissionId: r.submission_id,
      modelSolutionId: r.model_solution_id,
      label: r.label,
      oldVerdict: r.old_verdict,
      newVerdict: r.new_verdict,
      verdictChanged: r.verdict_changed,
      runTimeMs: r.run_time_ms,
      memoryKb: r.memory_kb,
      checkerMessage: r.checker_message,
    });
    resultsByPreview.set(r.preview_id, arr);
  }

  return previews.map((p) => ({
    id: p.id,
    problemId: p.problemId,
    problemLetter: p.problemLetter,
    problemTitle: p.problemTitle,
    testcaseName: p.testcaseName,
    groupName: p.groupName,
    inBytes: p.inBytes,
    ansBytes: p.ansBytes,
    targetScope: p.targetScope,
    status: p.status,
    totalTargets: p.totalTargets,
    completedTargets: p.completedTargets,
    flippedCount: p.flippedCount,
    createdAtIso: p.createdAt.toISOString(),
    results: resultsByPreview.get(p.id) ?? [],
  }));
}

export async function discardTestcasePreview(params: {
  contestId: string;
  previewId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const now = new Date();
  const updated = await db
    .update(icpcTestcasePreviews)
    .set({ status: "discarded", updatedAt: now })
    .where(
      and(
        eq(icpcTestcasePreviews.id, params.previewId),
        eq(icpcTestcasePreviews.contestId, params.contestId),
        inArray(icpcTestcasePreviews.status, ["running", "ready"]),
      ),
    )
    .returning({ id: icpcTestcasePreviews.id });

  if (updated.length === 0) {
    return { ok: false, error: "Preview not found or already finalized." };
  }

  // Cancel any still-queued shadow jobs for this preview.
  const canceledShadow = await db
    .update(judgeJobs)
    .set({ status: "canceled", lastError: "Preview discarded", updatedAt: now })
    .where(
      and(
        eq(judgeJobs.contestId, params.contestId),
        eq(judgeJobs.kind, "shadow_testcase"),
        eq(judgeJobs.status, "queued"),
        sql`${judgeJobs.payloadJson}->>'previewId' = ${params.previewId}`,
      ),
    )
    .returning({ id: judgeJobs.id });

  if (canceledShadow.length > 0 && isCoordinatorEnabled()) {
    void ackCoordinatorJobsBatch(canceledShadow.map((r) => r.id)).catch(() => {});
  }

  return { ok: true };
}

/**
 * Commit a staged draft testcase as live Problem Revision `N+1` in the Merkle DAG:
 * - Locks contest, problem, and preview rows with `FOR UPDATE` (eliminating double-commit races).
 * - Enforces `fast_apply` safety preconditions (ready, complete, non-models_only, unchanged base rev,
 *   no newer AC submissions, and ONLY downgrades AC → non-AC — never promotes WA → AC!).
 * - Appends the single new leaf into the target group's Merkle tree using `computeJudgeSpecHash`.
 * - Revokes undelivered balloons & emits contestant SSE on fast-applied AC flips.
 */
export async function commitTestcasePreview(params: {
  contestId: string;
  previewId: string;
  applyMode: "fast_apply" | "full_rejudge" | "new_only";
  userId: string;
}): Promise<
  | {
      ok: true;
      revision: number;
      manifestHash: string;
      fastAppliedCount: number;
      requeuedCount: number;
      truncated: boolean;
      problemLetter: string;
      testcasePath: string;
    }
  | { ok: false; error: string }
> {
  const cas = getLocalCasStore();
  const now = new Date();
  const hlcTs = nextLocalHlc();

  type FastAppliedNotification = {
    submissionId: string;
    teamId: string | null;
    userId: string | null;
    problemId: string;
    problemLetter: string;
    verdict: string;
    maxRunTimeMs: number | null;
  };

  const txOutcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM icpc_contests WHERE id = ${params.contestId}::uuid FOR UPDATE`);
    await tx.execute(
      sql`SELECT id FROM icpc_testcase_previews WHERE id = ${params.previewId}::uuid AND contest_id = ${params.contestId}::uuid FOR UPDATE`,
    );

    const [preview] = await tx
      .select()
      .from(icpcTestcasePreviews)
      .where(
        and(
          eq(icpcTestcasePreviews.id, params.previewId),
          eq(icpcTestcasePreviews.contestId, params.contestId),
        ),
      )
      .limit(1);

    if (!preview) return { ok: false as const, error: "Preview not found." };
    if (preview.status === "committed") {
      return { ok: false as const, error: "This testcase preview was already committed." };
    }
    if (preview.status === "discarded") {
      return { ok: false as const, error: "Cannot commit a discarded preview." };
    }

    await tx.execute(sql`SELECT id FROM icpc_problems WHERE id = ${preview.problemId}::uuid FOR UPDATE`);

    const [prob] = await tx
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        timeLimitMs: icpcProblems.timeLimitMs,
        memoryLimitMb: icpcProblems.memoryLimitMb,
        judgingMode: icpcProblems.judgingMode,
        activeRevisionId: icpcProblems.activeRevisionId,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.id, preview.problemId))
      .limit(1);

    const [contestRow] = await tx
      .select({
        configVersion: icpcContests.configVersion,
        judgingMode: icpcContests.judgingMode,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, params.contestId))
      .limit(1);

    if (!prob || !contestRow) {
      return { ok: false as const, error: "Contest or problem not found." };
    }

    if (params.applyMode === "fast_apply") {
      if (preview.targetScope === "models_only") {
        return {
          ok: false as const,
          error: "Fast Apply is unavailable for Models-Only previews. Use Commit & Full Rejudge instead.",
        };
      }
      if (preview.status !== "ready" || preview.completedTargets < preview.totalTargets) {
        return {
          ok: false as const,
          error: `Dry-run is still in progress (${preview.completedTargets}/${preview.totalTargets}). Wait until ready or use Commit & Full Rejudge.`,
        };
      }
      if (preview.baseRevisionId && prob.activeRevisionId && preview.baseRevisionId !== prob.activeRevisionId) {
        return {
          ok: false as const,
          error: "The problem package changed after this preview was staged. Use Commit & Full Rejudge.",
        };
      }

      const [badPreviewCount, untestedAcCount] = await Promise.all([
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(icpcTestcasePreviewResults)
          .where(
            and(
              eq(icpcTestcasePreviewResults.previewId, preview.id),
              eq(icpcTestcasePreviewResults.targetKind, "submission"),
              sql`${icpcTestcasePreviewResults.newVerdict} IN ('JUDGE_ERROR', 'PENDING', 'QUEUED', 'RUNNING')`,
            ),
          )
          .then((r) => r[0]?.n ?? 0),
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(icpcSubmissions)
          .where(
            and(
              eq(icpcSubmissions.contestId, params.contestId),
              eq(icpcSubmissions.problemId, prob.id),
              sql`${icpcSubmissions.verdictSource} <> 'manual_locked'`,
              sql`(${icpcSubmissions.effectiveVerdict} = 'AC' OR ${icpcSubmissions.autoVerdict} = 'AC')`,
              sql`NOT EXISTS (
                SELECT 1 FROM icpc_testcase_preview_results r
                WHERE r.preview_id = ${preview.id}::uuid
                  AND r.target_kind = 'submission'
                  AND r.submission_id = ${icpcSubmissions.id}
              )`,
            ),
          )
          .then((r) => r[0]?.n ?? 0),
      ]);

      if (badPreviewCount > 0) {
        return {
          ok: false as const,
          error: `${badPreviewCount} dry-run result(s) ended in JUDGE_ERROR or incomplete status. Use Commit & Full Rejudge instead of Fast Apply.`,
        };
      }
      if (untestedAcCount > 0) {
        return {
          ok: false as const,
          error: `${untestedAcCount} AC submission(s) were not covered by this dry-run preview (new or beyond cap). Use Commit & Full Rejudge so every submission is checked.`,
        };
      }
    }

    const [latestRev] = await tx
      .select({
        revision: icpcProblemRevisions.revision,
        manifestJson: icpcProblemRevisions.manifestJson,
      })
      .from(icpcProblemRevisions)
      .where(eq(icpcProblemRevisions.problemId, prob.id))
      .orderBy(desc(icpcProblemRevisions.revision))
      .limit(1);

    if (!latestRev) {
      return {
        ok: false as const,
        error: `Problem ${prob.letter} has no indexed package revision yet. Sync Packages to Judge Cache first.`,
      };
    }

    const [hasInBlob, hasAnsBlob] = await Promise.all([
      cas.has(preview.inSha256),
      cas.has(preview.ansSha256),
    ]);
    if (!hasInBlob || !hasAnsBlob) {
      return {
        ok: false as const,
        error: "Draft testcase blobs are missing from local CAS storage. Stage the testcase preview again.",
      };
    }

    const baseManifest = latestRev.manifestJson as unknown as ProblemRevisionManifest;
    const nextRevision = latestRev.revision + 1;
    const nextGroups = [...baseManifest.groups];
    const targetIdx = nextGroups.findIndex((g) => g.name === preview.groupName);

    let existingGroupNode: MerkleTestcaseGroupNode = { schema: 1, name: preview.groupName, cases: [] };
    if (targetIdx >= 0) {
      const loaded = await cas
        .getJson<MerkleTestcaseGroupNode>(nextGroups[targetIdx].treeHash)
        .catch(() => null);
      if (!loaded || !Array.isArray(loaded.cases)) {
        return {
          ok: false as const,
          error: "Could not load existing testcase group from local CAS. Re-sync problem packages first.",
        };
      }
      existingGroupNode = loaded;
    }

    if (existingGroupNode.cases.some((c) => c.name === preview.testcaseName)) {
      return {
        ok: false as const,
        error: `A testcase named "${preview.testcaseName}" already exists in ${preview.groupName}/. Discard this preview or choose a different name.`,
      };
    }

    // Globally unique 1-based ordinal across sample and secret groups (matching ingestCdpZipToCas).
    const nextOrdinal =
      Math.max(baseManifest.totalTestcases, ...existingGroupNode.cases.map((c) => c.ordinal)) + 1;
    const updatedGroupNode: MerkleTestcaseGroupNode = {
      schema: 1,
      name: preview.groupName,
      cases: [
        ...existingGroupNode.cases,
        {
          ordinal: nextOrdinal,
          name: preview.testcaseName,
          inHash: preview.inSha256,
          inBytes: preview.inBytes,
          ansHash: preview.ansSha256,
          ansBytes: preview.ansBytes,
        },
      ],
    };

    const groupPut = await cas.putCanonicalJson(updatedGroupNode);
    const groupRef = {
      name: preview.groupName,
      treeHash: groupPut.hash,
      count: updatedGroupNode.cases.length,
    };
    if (targetIdx >= 0) {
      nextGroups[targetIdx] = groupRef;
    } else if (preview.groupName === "sample") {
      nextGroups.unshift(groupRef);
    } else {
      nextGroups.push(groupRef);
    }

    const totalTestcases = nextGroups.reduce((acc, g) => acc + g.count, 0);
    // Use shared computeJudgeSpecHash so revision hashing matches ingestCdpZipToCas byte-for-byte.
    const judgeSpecHash = computeJudgeSpecHash({
      timeLimitMs: baseManifest.timeLimitMs,
      memoryLimitMb: baseManifest.memoryLimitMb,
      checker: baseManifest.checker,
      groups: nextGroups,
    });

    const finalManifest: ProblemRevisionManifest = {
      ...baseManifest,
      revision: nextRevision,
      groups: nextGroups,
      totalTestcases,
      judgeSpecHash,
    };
    const manifestPut = await cas.putCanonicalJson(finalManifest);

    const allProbs = await tx
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        manifestSha256: icpcProblems.manifestSha256,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, params.contestId));

    const nextConfigVersion = (contestRow.configVersion ?? 1) + 1;
    const problemsMap: Record<string, string> = {};
    for (const p of [...allProbs].sort((a, b) => a.letter.localeCompare(b.letter))) {
      const h = p.id === prob.id ? manifestPut.hash : p.manifestSha256;
      if (h) problemsMap[p.letter] = h;
    }
    const snapshotRoot: ContestSnapshotRoot = {
      schema: 1,
      contestId: params.contestId,
      revision: nextConfigVersion,
      toolchainRoot: null,
      problems: problemsMap,
    };
    const snapshotPut = await cas.putCanonicalJson(snapshotRoot);

    await tx
      .update(icpcProblemRevisions)
      .set({ status: "archived" })
      .where(and(eq(icpcProblemRevisions.problemId, prob.id), eq(icpcProblemRevisions.status, "published")));

    const [insertedRev] = await tx
      .insert(icpcProblemRevisions)
      .values({
        problemId: prob.id,
        contestId: params.contestId,
        revision: nextRevision,
        status: "published",
        manifestJson: finalManifest as unknown as Record<string, unknown>,
        manifestSha256: manifestPut.hash,
        judgeSpecHash,
        testcaseCount: totalTestcases,
        createdBy: params.userId,
        publishedAt: now,
      })
      .returning({ id: icpcProblemRevisions.id });

    await tx
      .update(icpcProblems)
      .set({
        activeRevisionId: insertedRev.id,
        manifestSha256: manifestPut.hash,
        judgeSpecHash,
        updatedAt: now,
      })
      .where(eq(icpcProblems.id, prob.id));

    await tx
      .update(icpcContests)
      .set({
        activeSnapshotHash: snapshotPut.hash,
        configVersion: nextConfigVersion,
        hlcTs,
        updatedAt: now,
      })
      .where(eq(icpcContests.id, params.contestId));

    await tx
      .update(icpcTestcasePreviews)
      .set({
        status: "committed",
        committedRevisionId: insertedRev.id,
        updatedAt: now,
      })
      .where(eq(icpcTestcasePreviews.id, preview.id));

    // Cancel any remaining queued shadow_testcase jobs for this preview.
    const canceledShadowRows = await tx
      .update(judgeJobs)
      .set({ status: "canceled", lastError: "Preview committed", updatedAt: now })
      .where(
        and(
          eq(judgeJobs.contestId, params.contestId),
          eq(judgeJobs.kind, "shadow_testcase"),
          eq(judgeJobs.status, "queued"),
          sql`${judgeJobs.payloadJson}->>'previewId' = ${preview.id}`,
        ),
      )
      .returning({ id: judgeJobs.id });

    const canceledJobIds: string[] = canceledShadowRows.map((r) => r.id);
    let fastAppliedCount = 0;
    let requeuedCount = 0;
    let truncated = false;
    let balloonChanged = false;
    const contestantNotifications: FastAppliedNotification[] = [];
    const coordinatorBatch: CoordinatorTicket[] = [];

    if (params.applyMode === "fast_apply") {
      // ONLY downgrade previously-AC submissions that FAILED the new testcase.
      // Never promote a previously-WA/TLE submission to AC based on a single testcase!
      const flippedResults = await tx
        .select({
          submissionId: icpcTestcasePreviewResults.submissionId,
          oldVerdict: icpcTestcasePreviewResults.oldVerdict,
          newVerdict: icpcTestcasePreviewResults.newVerdict,
          runTimeMs: icpcTestcasePreviewResults.runTimeMs,
          memoryKb: icpcTestcasePreviewResults.memoryKb,
          checkerMessage: icpcTestcasePreviewResults.checkerMessage,
        })
        .from(icpcTestcasePreviewResults)
        .where(
          and(
            eq(icpcTestcasePreviewResults.previewId, preview.id),
            eq(icpcTestcasePreviewResults.targetKind, "submission"),
            eq(icpcTestcasePreviewResults.verdictChanged, true),
            eq(icpcTestcasePreviewResults.oldVerdict, "AC"),
            sql`${icpcTestcasePreviewResults.newVerdict} NOT IN ('AC', 'JUDGE_ERROR', 'PENDING', 'QUEUED', 'RUNNING')`,
            isNotNull(icpcTestcasePreviewResults.submissionId),
          ),
        );

      const effectiveMode = resolveProblemJudgingMode(contestRow.judgingMode ?? "auto", prob.judgingMode);
      const subIds = flippedResults
        .map((r) => r.submissionId)
        .filter((id): id is string => Boolean(id));

      if (subIds.length > 0) {
        const subMap = new Map(
          (
            await tx
              .select({
                id: icpcSubmissions.id,
                teamId: icpcSubmissions.teamId,
                userId: icpcSubmissions.userId,
                autoVerdict: icpcSubmissions.autoVerdict,
                effectiveVerdict: icpcSubmissions.effectiveVerdict,
                manualVerdict: icpcSubmissions.manualVerdict,
                verdictSource: icpcSubmissions.verdictSource,
                maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
              })
              .from(icpcSubmissions)
              .where(inArray(icpcSubmissions.id, subIds))
          ).map((s) => [s.id, s]),
        );

        for (const r of flippedResults) {
          if (!r.submissionId) continue;
          const sub = subMap.get(r.submissionId);
          if (!sub || sub.verdictSource === "manual_locked" || sub.autoVerdict !== "AC") continue;

          const nextEffective = resolveEffectiveVerdict(
            effectiveMode,
            r.newVerdict,
            sub.manualVerdict,
            sub.verdictSource,
          );
          const judgementId = newUlid(now.getTime());
          const nextMaxMs =
            r.runTimeMs != null
              ? Math.max(sub.maxRunTimeMs ?? 0, r.runTimeMs)
              : sub.maxRunTimeMs;

          await tx.insert(icpcJudgements).values({
            id: judgementId,
            submissionId: sub.id,
            contestId: params.contestId,
            problemRevisionId: insertedRev.id,
            judgeSpecHash,
            attemptEpoch: 0,
            workerId: "preview-fast-apply",
            isReferenceVerified: false,
            needsReferenceVerify: false,
            verdict: r.newVerdict,
            maxCpuMs: nextMaxMs,
            rawCpuMs: r.runTimeMs ?? null,
            maxMemoryKb: r.memoryKb ?? null,
            runsJson: [
              {
                ordinal: nextOrdinal,
                name: preview.testcaseName,
                verdict: r.newVerdict,
                runTimeMs: r.runTimeMs ?? null,
                memoryKb: r.memoryKb ?? null,
                checkerMessage: r.checkerMessage ?? null,
              },
            ],
          });

          await tx
            .update(icpcSubmissions)
            .set({
              autoVerdict: r.newVerdict,
              autoJudgementId: judgementId,
              effectiveVerdict: nextEffective,
              ...(nextMaxMs != null ? { maxRunTimeMs: nextMaxMs } : {}),
            })
            .where(eq(icpcSubmissions.id, sub.id));

          await appendClusterEvent(tx, {
            contestId: params.contestId,
            eventType: "judgement_completed",
            payload: {
              judgementId,
              submissionId: sub.id,
              problemId: prob.id,
              workerId: "preview-fast-apply",
              attemptEpoch: 0,
              isReferenceVerified: false,
              verdict: r.newVerdict,
              effectiveVerdict: nextEffective,
              maxCpuMs: nextMaxMs,
            },
          });

          if (sub.effectiveVerdict === "AC" && nextEffective !== "AC" && sub.teamId) {
            const revoked = await revokeNativeUndeliveredBalloonIfNeeded(tx, {
              contestId: params.contestId,
              teamId: sub.teamId,
              problemId: prob.id,
              excludeSubmissionId: sub.id,
            });
            if (revoked) balloonChanged = true;
          }

          contestantNotifications.push({
            submissionId: sub.id,
            teamId: sub.teamId,
            userId: sub.userId,
            problemId: prob.id,
            problemLetter: prob.letter,
            verdict: nextEffective,
            maxRunTimeMs: nextMaxMs ?? null,
          });
          fastAppliedCount += 1;
        }
      }
    } else if (params.applyMode === "full_rejudge") {
      // Cancel any still-queued submission jobs pointing to the superseded revision manifest
      // so the new Revision N+1 jobs are not skipped by judge_jobs_active_submission_uniq.
      const canceledSuperseded = await tx
        .update(judgeJobs)
        .set({ status: "canceled", lastError: `Superseded by revision v${nextRevision}`, updatedAt: now })
        .where(
          and(
            eq(judgeJobs.contestId, params.contestId),
            eq(judgeJobs.problemId, prob.id),
            eq(judgeJobs.kind, "submission"),
            eq(judgeJobs.status, "queued"),
          ),
        )
        .returning({ id: judgeJobs.id });
      for (const r of canceledSuperseded) canceledJobIds.push(r.id);

      const subsRaw = await tx
        .select({
          id: icpcSubmissions.id,
          teamId: icpcSubmissions.teamId,
          language: icpcSubmissions.language,
          filename: icpcSubmissions.filename,
          sourceSha256: icpcSubmissions.sourceSha256,
          verdictSource: icpcSubmissions.verdictSource,
        })
        .from(icpcSubmissions)
        .where(and(eq(icpcSubmissions.contestId, params.contestId), eq(icpcSubmissions.problemId, prob.id)))
        .orderBy(desc(icpcSubmissions.submittedAt))
        .limit(MAX_REJUDGE_BATCH + 1);

      truncated = subsRaw.length > MAX_REJUDGE_BATCH;
      const subs = subsRaw.slice(0, MAX_REJUDGE_BATCH);

      const jobs: Array<typeof judgeJobs.$inferInsert> = [];
      for (const s of subs) {
        if (s.verdictSource === "manual_locked") continue;
        jobs.push({
          id: newUlid(now.getTime()),
          kind: "submission",
          contestId: params.contestId,
          submissionId: s.id,
          problemId: prob.id,
          teamId: s.teamId,
          priority: 1,
          requiredPool: "official",
          payloadJson: {
            reason: "rejudge",
            submissionId: s.id,
            problemId: prob.id,
            problemRevisionId: insertedRev.id,
            language: s.language,
            filename: s.filename,
            sourceSha256: s.sourceSha256,
            manifestSha256: manifestPut.hash,
            judgeSpecHash,
            timeLimitMs: baseManifest.timeLimitMs,
            memoryLimitMb: baseManifest.memoryLimitMb,
            testcaseCount: totalTestcases,
            forceFreshRun: true,
          },
          status: "queued",
          stage: "queued",
        });
      }
      const insertedIds = new Set<string>();
      for (let i = 0; i < jobs.length; i += BULK_CHUNK) {
        const res = await tx
          .insert(judgeJobs)
          .values(jobs.slice(i, i + BULK_CHUNK))
          .onConflictDoNothing()
          .returning({ id: judgeJobs.id });
        for (const r of res) insertedIds.add(r.id);
        requeuedCount += res.length;
      }
      if (isCoordinatorEnabled()) {
        coordinatorBatch.push(
          ...buildCoordinatorTickets(
            jobs.filter((j) => insertedIds.has(j.id)),
            { kind: "submission", requiredPool: "official" },
          ),
        );
      }
    }

    await appendClusterEvent(tx, {
      contestId: params.contestId,
      eventType: "problem_revision_published",
      hlcTs,
      payload: {
        problemId: prob.id,
        revision: nextRevision,
        manifestSha256: manifestPut.hash,
        judgeSpecHash,
        contestSnapshotHash: snapshotPut.hash,
        addedTestcase: `${preview.groupName}/${preview.testcaseName}`,
        applyMode: params.applyMode,
        fastAppliedCount,
        requeuedCount,
      },
    });

    return {
      ok: true as const,
      revision: nextRevision,
      manifestHash: manifestPut.hash,
      fastAppliedCount,
      requeuedCount,
      truncated,
      balloonChanged,
      problemLetter: prob.letter,
      testcasePath: `${preview.groupName}/${preview.testcaseName}`,
      contestantNotifications,
      coordinatorBatch,
      canceledJobIds,
    };
  });

  if (!txOutcome.ok) return txOutcome;

  bumpCasRevisionGen();
  bumpIcpcCacheGen();
  invalidateIncrementalScoreboard(params.contestId);
  invalidateNativeTeamSubmissionsCache(params.contestId);
  invalidateJudgeConsoleCache(params.contestId);
  const { invalidatePrewarmTargetsCache } = await import("./cas-gc");
  invalidatePrewarmTargetsCache(params.contestId);
  if (txOutcome.balloonChanged) invalidateBalloonQueueCache(params.contestId);
  if (isCoordinatorEnabled() && txOutcome.canceledJobIds.length > 0) {
    void ackCoordinatorJobsBatch(txOutcome.canceledJobIds).catch(() => {});
  }
  if (txOutcome.requeuedCount > 0) {
    notifyWorkersOfNewJob({ requiredPool: "official", contestId: params.contestId, count: Math.min(32, txOutcome.requeuedCount) });
    if (isCoordinatorEnabled() && txOutcome.coordinatorBatch.length > 0) {
      void pushCoordinatorTicketsBatch(txOutcome.coordinatorBatch).catch(() => {});
    }
  }
  publishIcpcJudgeEvent({ type: "verdict", contestId: params.contestId });
  for (const n of txOutcome.contestantNotifications) {
    publishIcpcContestantEvent({
      type: "submission_verdict",
      contestId: params.contestId,
      teamId: n.teamId,
      userId: n.userId,
      submissionId: n.submissionId,
      problemId: n.problemId,
      problemLetter: n.problemLetter,
      verdict: n.verdict,
      maxRunTimeMs: n.maxRunTimeMs,
    });
  }

  return {
    ok: true,
    revision: txOutcome.revision,
    manifestHash: txOutcome.manifestHash,
    fastAppliedCount: txOutcome.fastAppliedCount,
    requeuedCount: txOutcome.requeuedCount,
    truncated: txOutcome.truncated,
    problemLetter: txOutcome.problemLetter,
    testcasePath: txOutcome.testcasePath,
  };
}

// ---------------------------------------------------------------------------
// Surgical Filtered Rejudge (with Cancel & Force-Fresh toggle)
// ---------------------------------------------------------------------------

export async function enqueueSurgicalRejudge(params: {
  contestId: string;
  problemId?: string | null;
  verdicts?: string[];
  language?: string | null;
  sinceIso?: string | null;
  untilIso?: string | null;
  forceFreshRun?: boolean;
  requiredPool?: "official" | "reference";
  onlyOutdatedSpec?: boolean;
  cursorSubmittedAtIso?: string | null;
  cursorSubmissionId?: string | null;
}): Promise<{
  matched: number;
  enqueued: number;
  memoApplied: number;
  skippedLocked: number;
  truncated: boolean;
  nextCursor: { submittedAtIso: string; submissionId: string } | null;
}> {
  const cleanVerdicts = (params.verdicts ?? [])
    .map((v) => v.trim().toUpperCase())
    .filter((v) => v.length > 0 && v.length <= 24);

  const hasFilter =
    Boolean(params.problemId) ||
    cleanVerdicts.length > 0 ||
    Boolean(params.language?.trim()) ||
    Boolean(params.sinceIso) ||
    Boolean(params.untilIso) ||
    Boolean(params.onlyOutdatedSpec);

  if (!hasFilter) {
    throw new Error("Select at least one filter (verdict, problem, language, or time window) before rejudging.");
  }

  const targetPool: "official" | "reference" = params.requiredPool ?? "official";
  if (targetPool === "reference") {
    const fleet = await listContestWorkers(params.contestId);
    if (fleet.referenceOnlineCount <= 0) {
      throw new Error(
        "No Reference-pool worker is online right now. Switch Target Pool to Official + Reference or connect a reference worker first.",
      );
    }
  }

  const conditions = [eq(icpcSubmissions.contestId, params.contestId)];
  if (params.problemId) {
    conditions.push(eq(icpcSubmissions.problemId, params.problemId));
  }
  if (cleanVerdicts.length > 0) {
    conditions.push(inArray(icpcSubmissions.effectiveVerdict, cleanVerdicts));
  }
  if (params.language && params.language.trim()) {
    const cleanLang = params.language.trim().toLowerCase();
    if (cleanLang === "cpp" || cleanLang === "java" || cleanLang === "python") {
      conditions.push(eq(icpcSubmissions.language, cleanLang));
    }
  }
  if (params.sinceIso) {
    const d = new Date(params.sinceIso);
    if (Number.isFinite(d.getTime())) conditions.push(gte(icpcSubmissions.submittedAt, d));
  }
  if (params.untilIso) {
    const d = new Date(params.untilIso);
    if (Number.isFinite(d.getTime())) conditions.push(lte(icpcSubmissions.submittedAt, d));
  }
  if (params.cursorSubmittedAtIso && params.cursorSubmissionId) {
    const cursorDate = new Date(params.cursorSubmittedAtIso);
    if (Number.isFinite(cursorDate.getTime())) {
      const cursorIso = cursorDate.toISOString();
      conditions.push(
        sql`(${icpcSubmissions.submittedAt}, ${icpcSubmissions.id}) < (${cursorIso}::timestamptz, ${params.cursorSubmissionId})`,
      );
    }
  }
  if (params.onlyOutdatedSpec) {
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM icpc_problems p
        WHERE p.id = ${icpcSubmissions.problemId}
          AND p.judge_spec_hash IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM icpc_judgements j
            WHERE j.id = ${icpcSubmissions.autoJudgementId}
              AND j.judge_spec_hash = p.judge_spec_hash
          )
      )`,
    );
  }

  const [contestRow, subsRaw, problems] = await Promise.all([
    db
      .select({ judgingMode: icpcContests.judgingMode, balloonRules: icpcContests.balloonRules })
      .from(icpcContests)
      .where(eq(icpcContests.id, params.contestId))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({
        id: icpcSubmissions.id,
        problemId: icpcSubmissions.problemId,
        teamId: icpcSubmissions.teamId,
        userId: icpcSubmissions.userId,
        language: icpcSubmissions.language,
        filename: icpcSubmissions.filename,
        sourceSha256: icpcSubmissions.sourceSha256,
        submittedAt: icpcSubmissions.submittedAt,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
        manualVerdict: icpcSubmissions.manualVerdict,
        verdictSource: icpcSubmissions.verdictSource,
      })
      .from(icpcSubmissions)
      .where(and(...conditions))
      .orderBy(desc(icpcSubmissions.submittedAt), desc(icpcSubmissions.id))
      .limit(MAX_REJUDGE_BATCH + 1),
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        judgingMode: icpcProblems.judgingMode,
        activeRevisionId: icpcProblems.activeRevisionId,
        manifestSha256: icpcProblems.manifestSha256,
        judgeSpecHash: icpcProblems.judgeSpecHash,
        timeLimitMs: icpcProblems.timeLimitMs,
        memoryLimitMb: icpcProblems.memoryLimitMb,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, params.contestId)),
  ]);

  const truncated = subsRaw.length > MAX_REJUDGE_BATCH;
  const subs = subsRaw.slice(0, MAX_REJUDGE_BATCH);
  const lastSub = truncated ? subs[subs.length - 1] : null;
  const nextCursor = lastSub
    ? { submittedAtIso: lastSub.submittedAt.toISOString(), submissionId: lastSub.id }
    : null;
  const probMap = new Map(problems.map((p) => [p.id, p]));
  const now = new Date();
  let skippedLocked = 0;
  let memoApplied = 0;
  let balloonChanged = false;
  const jobs: Array<typeof judgeJobs.$inferInsert> = [];
  const memoCache = new Map<string, ReusableMemoJudgement | null>();
  const deferredBalloonAwardsByKey = new Map<
    string,
    { teamId: string; problemId: string; submissionId: string; solvedAt: Date }
  >();

  for (const s of subs) {
    if (s.verdictSource === "manual_locked") {
      skippedLocked += 1;
      continue;
    }
    const prob = probMap.get(s.problemId);
    if (!prob || !prob.manifestSha256) continue;
    const effectiveMode = resolveProblemJudgingMode(contestRow?.judgingMode ?? "auto", prob.judgingMode);
    if (effectiveMode === "manual") continue;

    // When forceFreshRun is false, reuse an existing verified memoized judgement on the active judgeSpecHash!
    if (!params.forceFreshRun && prob.judgeSpecHash && s.sourceSha256 && targetPool !== "reference") {
      const cacheKey = `${prob.id}:${s.language}:${s.sourceSha256}:${s.language === "java" ? s.filename.trim() : ""}`;
      let memo: ReusableMemoJudgement | null;
      if (memoCache.has(cacheKey)) {
        memo = memoCache.get(cacheKey) ?? null;
      } else {
        memo = await findReusableMemoJudgement({
          contestId: params.contestId,
          problemId: prob.id,
          sourceSha256: s.sourceSha256,
          language: s.language,
          filename: s.filename,
          judgeSpecHash: prob.judgeSpecHash,
          timeLimitMs: prob.timeLimitMs,
        });
        memoCache.set(cacheKey, memo);
      }
      if (memo) {
        const judgementId = newUlid(now.getTime());
        const txApply = await db.transaction(async (tx) => {
          await tx.execute(sql`SELECT id FROM icpc_submissions WHERE id = ${s.id} FOR UPDATE`);
          const [fresh] = await tx
            .select({
              verdictSource: icpcSubmissions.verdictSource,
              manualVerdict: icpcSubmissions.manualVerdict,
              effectiveVerdict: icpcSubmissions.effectiveVerdict,
            })
            .from(icpcSubmissions)
            .where(eq(icpcSubmissions.id, s.id))
            .limit(1);
          if (!fresh || fresh.verdictSource === "manual_locked") {
            return { applied: false as const, locked: fresh?.verdictSource === "manual_locked", nextEffective: null };
          }

          const nextEffective = resolveEffectiveVerdict(
            effectiveMode,
            memo.verdict,
            fresh.manualVerdict,
            fresh.verdictSource,
          );
          await tx.insert(icpcJudgements).values({
            id: judgementId,
            submissionId: s.id,
            contestId: params.contestId,
            problemRevisionId: memo.problemRevisionId,
            judgeSpecHash: prob.judgeSpecHash,
            attemptEpoch: 0,
            workerId: "memo-cache",
            isReferenceVerified: memo.isReferenceVerified,
            needsReferenceVerify: false,
            verdict: memo.verdict,
            maxCpuMs: memo.maxCpuMs,
            rawCpuMs: memo.rawCpuMs,
            maxMemoryKb: memo.maxMemoryKb,
            toolchainHash: memo.toolchainHash,
            compileOutput: memo.compileOutput,
            runsJson: memo.runsJson,
          });
          await tx
            .update(icpcSubmissions)
            .set({
              autoVerdict: memo.verdict,
              autoJudgementId: judgementId,
              maxRunTimeMs: memo.maxCpuMs,
              effectiveVerdict: nextEffective,
            })
            .where(eq(icpcSubmissions.id, s.id));

          await appendClusterEvent(tx, {
            contestId: params.contestId,
            eventType: "judgement_completed",
            payload: {
              judgementId,
              submissionId: s.id,
              problemId: prob.id,
              problemRevisionId: memo.problemRevisionId ?? null,
              problemRevision: memo.problemRevision,
              workerId: "memo-cache",
              attemptEpoch: 0,
              isReferenceVerified: memo.isReferenceVerified,
              verdict: memo.verdict,
              effectiveVerdict: nextEffective,
              maxCpuMs: memo.maxCpuMs,
              rawCpuMs: memo.rawCpuMs,
              maxMemoryKb: memo.maxMemoryKb,
            },
          });

          let changed = false;
          if (s.teamId && nextEffective !== "AC" && fresh.effectiveVerdict === "AC") {
            changed = await revokeNativeUndeliveredBalloonIfNeeded(tx, {
              contestId: params.contestId,
              teamId: s.teamId,
              problemId: prob.id,
              excludeSubmissionId: s.id,
            });
          }
          return { applied: true as const, locked: false, nextEffective, changed };
        });

        if (txApply.locked) {
          skippedLocked += 1;
          continue;
        }
        if (txApply.applied) {
          if (txApply.changed) balloonChanged = true;
          if (s.teamId && txApply.nextEffective === "AC") {
            const tpKey = `${s.teamId}:${prob.id}`;
            const existing = deferredBalloonAwardsByKey.get(tpKey);
            if (
              !existing ||
              s.submittedAt.getTime() < existing.solvedAt.getTime() ||
              (s.submittedAt.getTime() === existing.solvedAt.getTime() && s.id < existing.submissionId)
            ) {
              deferredBalloonAwardsByKey.set(tpKey, {
                teamId: s.teamId,
                problemId: prob.id,
                submissionId: s.id,
                solvedAt: s.submittedAt,
              });
            }
          }
          publishIcpcContestantEvent({
            type: "submission_verdict",
            contestId: params.contestId,
            teamId: s.teamId,
            userId: s.userId,
            submissionId: s.id,
            problemId: prob.id,
            problemLetter: prob.letter,
            verdict: txApply.nextEffective,
            maxRunTimeMs: memo.maxCpuMs ?? null,
          });
          memoApplied += 1;
          continue;
        }
      }
    }

    jobs.push({
      id: newUlid(now.getTime()),
      kind: "submission",
      contestId: params.contestId,
      submissionId: s.id,
      problemId: s.problemId,
      teamId: s.teamId,
      priority: 1, // P1 rejudge queue
      requiredPool: targetPool,
      payloadJson: {
        reason: "rejudge",
        submissionId: s.id,
        problemId: s.problemId,
        problemRevisionId: prob.activeRevisionId ?? null,
        language: s.language,
        filename: s.filename,
        sourceSha256: s.sourceSha256,
        manifestSha256: prob.manifestSha256,
        judgeSpecHash: prob.judgeSpecHash,
        timeLimitMs: prob.timeLimitMs,
        memoryLimitMb: prob.memoryLimitMb,
        forceFreshRun: Boolean(params.forceFreshRun),
      },
      status: "queued",
      stage: "queued",
    });
  }

  if (deferredBalloonAwardsByKey.size > 0) {
    const orderedAwards = [...deferredBalloonAwardsByKey.values()].sort((a, b) => {
      const diff = a.solvedAt.getTime() - b.solvedAt.getTime();
      return diff !== 0 ? diff : a.submissionId.localeCompare(b.submissionId);
    });
    await db.transaction(async (tx) => {
      for (const award of orderedAwards) {
        const ok = await awardNativeBalloonIfEligible(tx, {
          contestId: params.contestId,
          teamId: award.teamId,
          problemId: award.problemId,
          submissionId: award.submissionId,
          solvedAt: award.solvedAt,
          balloonRules: contestRow?.balloonRules,
        });
        if (ok) balloonChanged = true;
      }
    });
  }

  let enqueued = 0;
  const insertedIds = new Set<string>();
  for (let i = 0; i < jobs.length; i += BULK_CHUNK) {
    const res = await db
      .insert(judgeJobs)
      .values(jobs.slice(i, i + BULK_CHUNK))
      .onConflictDoNothing()
      .returning({ id: judgeJobs.id });
    for (const r of res) insertedIds.add(r.id);
    enqueued += res.length;
  }

  if (memoApplied > 0) {
    bumpIcpcCacheGen();
    invalidateIncrementalScoreboard(params.contestId);
    invalidateNativeTeamSubmissionsCache(params.contestId);
    invalidateJudgeConsoleCache(params.contestId);
    if (balloonChanged) invalidateBalloonQueueCache(params.contestId);
    publishIcpcJudgeEvent({ type: "verdict", contestId: params.contestId });
  }
  if (enqueued > 0) {
    notifyWorkersOfNewJob({ requiredPool: targetPool, contestId: params.contestId, count: Math.min(32, enqueued) });
    if (isCoordinatorEnabled()) {
      const batch = buildCoordinatorTickets(
        jobs.filter((j) => insertedIds.has(j.id)),
        { kind: "submission", requiredPool: targetPool },
      );
      if (batch.length > 0) {
        void pushCoordinatorTicketsBatch(batch).catch(() => {});
      }
    }
  }
  return { matched: subs.length, enqueued, memoApplied, skippedLocked, truncated, nextCursor };
}

export async function cancelQueuedRejudges(contestId: string): Promise<number> {
  const res = await db
    .update(judgeJobs)
    .set({ status: "canceled", lastError: "Canceled by admin", updatedAt: new Date() })
    .where(
      and(
        eq(judgeJobs.contestId, contestId),
        eq(judgeJobs.kind, "submission"),
        eq(judgeJobs.priority, 1),
        eq(judgeJobs.status, "queued"),
        sql`${judgeJobs.payloadJson}->>'reason' = 'rejudge'`,
      ),
    )
    .returning({ id: judgeJobs.id });
  if (res.length > 0 && isCoordinatorEnabled()) {
    void ackCoordinatorJobsBatch(res.map((r) => r.id)).catch(() => {});
  }
  return res.length;
}

// ---------------------------------------------------------------------------
// Shadow Mode Verdict-Diff & Pre-Contest Green Light Readiness Loader
// ---------------------------------------------------------------------------

export async function loadShadowVerdictDiffSummary(
  contestId: string,
  domjudgeContestId: string | null,
): Promise<ShadowVerdictDiffSummary> {
  const nativeRows = await db
    .select({
      id: icpcSubmissions.id,
      domjudgeSubmissionId: icpcSubmissions.domjudgeSubmissionId,
      autoVerdict: icpcSubmissions.autoVerdict,
      submittedAt: icpcSubmissions.submittedAt,
      problemLetter: icpcProblems.letter,
      teamName: icpcTeams.name,
    })
    .from(icpcSubmissions)
    .innerJoin(icpcProblems, eq(icpcSubmissions.problemId, icpcProblems.id))
    .leftJoin(icpcTeams, eq(icpcSubmissions.teamId, icpcTeams.id))
    .where(
      and(
        eq(icpcSubmissions.contestId, contestId),
        isNotNull(icpcSubmissions.domjudgeSubmissionId),
      ),
    )
    .orderBy(desc(icpcSubmissions.submittedAt))
    .limit(500);

  if (nativeRows.length === 0) {
    return computeShadowVerdictDiffs([]);
  }

  const djVerdictBySubId = new Map<string, string>();
  const dj = getDomjudgeClient();
  const djCid = domjudgeContestId?.trim() || null;
  if (dj && djCid) {
    try {
      const judgements = await dj.listJudgementsCached(djCid, 5_000);
      const latest = latestJudgementsBySubmission(judgements);
      for (const [subId, j] of latest.entries()) {
        if (j.verdict) djVerdictBySubId.set(subId, j.verdict);
      }
    } catch {
      // Non-fatal: DOMjudge unreachable; pairs remain pending comparison.
    }
  }

  return computeShadowVerdictDiffs(
    nativeRows.map((r) => ({
      submissionId: r.id,
      problemLetter: r.problemLetter,
      teamName: r.teamName ?? "Team",
      nativeVerdict: r.autoVerdict,
      domjudgeVerdict: r.domjudgeSubmissionId ? (djVerdictBySubId.get(r.domjudgeSubmissionId) ?? null) : null,
      submittedAtIso: r.submittedAt.toISOString(),
    })),
  );
}

export async function runContestReadinessDrill(contestId: string): Promise<ContestReadinessReport> {
  const [contestRow, problems, solutionProblemRows, fleet] = await Promise.all([
    db
      .select({
        judgeBackend: icpcContests.judgeBackend,
        activeSnapshotHash: icpcContests.activeSnapshotHash,
        domjudgeContestId: icpcContests.domjudgeContestId,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({ id: icpcProblems.id, manifestSha256: icpcProblems.manifestSha256 })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contestId)),
    db
      .select({ problemId: icpcProblemSolutions.problemId })
      .from(icpcProblemSolutions)
      .innerJoin(icpcProblems, eq(icpcProblemSolutions.problemId, icpcProblems.id))
      .where(eq(icpcProblems.contestId, contestId))
      .groupBy(icpcProblemSolutions.problemId),
    listContestWorkers(contestId),
  ]);

  const judgeBackend = contestRow?.judgeBackend ?? "domjudge";
  const shadowDiff =
    judgeBackend === "shadow"
      ? await loadShadowVerdictDiffSummary(contestId, contestRow?.domjudgeContestId ?? null)
      : null;

  return evaluateContestReadiness({
    judgeBackend,
    totalProblems: problems.length,
    indexedProblems: problems.filter((p) => Boolean(p.manifestSha256)).length,
    hasActiveSnapshot: Boolean(contestRow?.activeSnapshotHash),
    onlineWorkers: fleet.onlineCount,
    referenceOnlineWorkers: fleet.referenceOnlineCount,
    totalOnlineSlots: fleet.totalOnlineSlots,
    problemsWithModelSolutions: solutionProblemRows.length,
    shadowComparedCount: shadowDiff?.comparedCount,
    shadowMismatchCount: shadowDiff?.mismatchCount,
    hasBackupConfigured: Boolean(contestRow?.domjudgeContestId),
    checkedAtIso: new Date().toISOString(),
  });
}
