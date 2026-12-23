import "server-only";
import { readFile, stat } from "node:fs/promises";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import {
  clusterEvents,
  db,
  icpcClarifications,
  icpcContests,
  icpcJudgements,
  icpcProblemRevisions,
  icpcProblems,
  icpcSubmissions,
  icpcTeams,
  judgeJobs,
  judgeWorkers,
} from "@/db";
import { canonicalJson, getLocalCasStore, MAX_CAS_INGEST_ZIP_BYTES, sha256Hex } from "./cas";
import { bumpCasRevisionGen } from "./cas-auth";
import { formatHlc, hlcTick, newUlid, parseHlc, type HlcTimestamp } from "./icpc-cluster-clock";
import { publishIcpcJudgeEvent } from "./icpc-judge-events";
import {
  type ContestSnapshotRoot,
  ingestCdpZipToCas,
  type ProblemRevisionManifest,
} from "./icpc-merkle";
import {
  formatContestClock,
  resolveEffectiveVerdict,
  type IcpcJudgeBackend,
  type IcpcJudgingMode,
  type IcpcManualVerdict,
  type ManualScoreboardProblem,
  type ManualScoreboardSubmission,
  type ManualScoreboardTeam,
} from "./icpc-rules";
import { bumpIcpcCacheGen } from "./icpc-runtime-cache";
import { notifyWorkersOfNewJob } from "./icpc-worker-wakeups";

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db;

const BULK_SQL_CHUNK = 500;
const globalForHlc = globalThis as typeof globalThis & { __pxlLocalHlc?: HlcTimestamp | null };

export class ClientDedupConflictError extends Error {
  constructor(message = "Deduplication key was already used for a different problem.") {
    super(message);
    this.name = "ClientDedupConflictError";
  }
}

export function localClusterNodeId(): string {
  const configured = process.env.PXL_NODE_ID?.trim();
  if (configured) return configured;
  return process.env.ARENA_PROFILE === "lan-contest" ? "lan-arena-1" : "cloud-primary";
}

export function nextLocalHlc(): string {
  const next = hlcTick(globalForHlc.__pxlLocalHlc ?? null, localClusterNodeId());
  globalForHlc.__pxlLocalHlc = next;
  return formatHlc(next);
}

export function isNativeBackedContest(backend: IcpcJudgeBackend | null | undefined): boolean {
  return backend === "native" || backend === "shadow";
}

/**
 * Append a replicated event to `cluster_events` using a lock-free PostgreSQL sequence
 * (`cluster_events_local_seq`) so concurrent contest submissions never serialize on a hot row lock.
 */
export async function appendClusterEvent(
  tx: DbTx,
  params: {
    contestId: string | null;
    eventType: string;
    payload: Record<string, unknown>;
    hlcTs?: string;
  },
): Promise<{ eventId: string; originSeq: number; hlcTs: string }> {
  const originNodeId = localClusterNodeId();
  const hlcTs = params.hlcTs ?? nextLocalHlc();
  const eventId = newUlid();

  const seqRes = await tx.execute(sql`SELECT nextval('cluster_events_local_seq')::bigint AS seq`);
  const seqRows = seqRes as unknown as Array<{ seq?: string | number }>;
  const originSeq = Number(seqRows[0]?.seq ?? 1);

  await tx.insert(clusterEvents).values({
    eventId,
    originNodeId,
    originSeq,
    contestId: params.contestId,
    eventType: params.eventType,
    hlcTs,
    payload: params.payload,
    signerNodeId: originNodeId,
  });

  return { eventId, originSeq, hlcTs };
}

/**
 * Ingest a problem's CDP zip into LocalCasStore, lock contest/problem rows with `FOR UPDATE`,
 * no-op if unchanged vs active published revision, write the tiny final manifest & snapshot JSONs
 * to CAS BEFORE committing Postgres (preventing dangling CAS pointers), and publish the revision.
 */
export async function ingestProblemZipRevision(params: {
  contestId: string;
  problemId: string;
  zipBytes: Uint8Array;
  timeLimitMs: number;
  memoryLimitMb: number;
  userId?: string | null;
}): Promise<{
  revisionId: string;
  revision: number;
  manifestHash: string;
  judgeSpecHash: string;
  testcaseCount: number;
  contestSnapshotHash: string;
  unchanged: boolean;
}> {
  const cas = getLocalCasStore();

  // Stage 1 (outside DB tx): store immutable testcase/checker/PDF leaves + group nodes in CAS
  // without writing any orphaned dummy revision-0 manifest blob.
  const staged = await ingestCdpZipToCas(cas, params.zipBytes, {
    problemId: params.problemId,
    revision: 0,
    timeLimitMs: params.timeLimitMs,
    memoryLimitMb: params.memoryLimitMb,
    skipManifestWrite: true,
  });

  const now = new Date();
  const committed = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM icpc_contests WHERE id = ${params.contestId}::uuid FOR UPDATE`,
    );
    await tx.execute(
      sql`SELECT id FROM icpc_problems WHERE id = ${params.problemId}::uuid FOR UPDATE`,
    );

    const [latestRev] = await tx
      .select({
        id: icpcProblemRevisions.id,
        revision: icpcProblemRevisions.revision,
        manifestJson: icpcProblemRevisions.manifestJson,
        manifestSha256: icpcProblemRevisions.manifestSha256,
        judgeSpecHash: icpcProblemRevisions.judgeSpecHash,
        testcaseCount: icpcProblemRevisions.testcaseCount,
      })
      .from(icpcProblemRevisions)
      .where(and(eq(icpcProblemRevisions.problemId, params.problemId), eq(icpcProblemRevisions.status, "published")))
      .orderBy(desc(icpcProblemRevisions.revision))
      .limit(1);

    const [contestRow] = await tx
      .select({
        configVersion: icpcContests.configVersion,
        activeSnapshotHash: icpcContests.activeSnapshotHash,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, params.contestId))
      .limit(1);

    // No-op when judgeSpecHash and statementPdfHash are identical to the active published revision.
    const latestManifest = latestRev?.manifestJson as unknown as ProblemRevisionManifest | undefined;
    if (
      latestRev &&
      latestManifest &&
      latestRev.judgeSpecHash === staged.manifest.judgeSpecHash &&
      (latestManifest.statementPdfHash ?? null) === (staged.manifest.statementPdfHash ?? null) &&
      contestRow?.activeSnapshotHash
    ) {
      return {
        revisionId: latestRev.id,
        revision: latestRev.revision,
        manifestHash: latestRev.manifestSha256,
        judgeSpecHash: latestRev.judgeSpecHash,
        testcaseCount: latestRev.testcaseCount,
        contestSnapshotHash: contestRow.activeSnapshotHash,
        unchanged: true,
      };
    }

    const [maxRevRow] = await tx
      .select({ revision: icpcProblemRevisions.revision })
      .from(icpcProblemRevisions)
      .where(eq(icpcProblemRevisions.problemId, params.problemId))
      .orderBy(desc(icpcProblemRevisions.revision))
      .limit(1);

    const nextRevision = (maxRevRow?.revision ?? 0) + 1;
    const finalManifest: ProblemRevisionManifest = {
      ...staged.manifest,
      revision: nextRevision,
    };
    const manifestHash = sha256Hex(canonicalJson(finalManifest));

    const allProbs = await tx
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        manifestSha256: icpcProblems.manifestSha256,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, params.contestId));

    const nextConfigVersion = (contestRow?.configVersion ?? 1) + 1;
    const problemsMap: Record<string, string> = {};
    for (const p of [...allProbs].sort((a, b) => a.letter.localeCompare(b.letter))) {
      const hash = p.id === params.problemId ? manifestHash : p.manifestSha256;
      if (hash) problemsMap[p.letter] = hash;
    }
    const snapshotRoot: ContestSnapshotRoot = {
      schema: 1,
      contestId: params.contestId,
      revision: nextConfigVersion,
      toolchainRoot: null,
      problems: problemsMap,
    };
    const contestSnapshotHash = sha256Hex(canonicalJson(snapshotRoot));

    // Persist the two tiny (~1-4 KB) Merkle JSON nodes to CAS BEFORE committing Postgres so a disk
    // error rolls back the DB cleanly and concurrent readers never observe dangling CAS pointers.
    await Promise.all([
      cas.putCanonicalJson(finalManifest),
      cas.putCanonicalJson(snapshotRoot),
    ]);

    await tx
      .update(icpcProblemRevisions)
      .set({ status: "archived" })
      .where(and(eq(icpcProblemRevisions.problemId, params.problemId), eq(icpcProblemRevisions.status, "published")));

    const [inserted] = await tx
      .insert(icpcProblemRevisions)
      .values({
        problemId: params.problemId,
        contestId: params.contestId,
        revision: nextRevision,
        status: "published",
        manifestJson: finalManifest as unknown as Record<string, unknown>,
        manifestSha256: manifestHash,
        judgeSpecHash: finalManifest.judgeSpecHash,
        testcaseCount: finalManifest.totalTestcases,
        createdBy: params.userId ?? null,
        publishedAt: now,
      })
      .returning({ id: icpcProblemRevisions.id });

    await tx
      .update(icpcProblems)
      .set({
        activeRevisionId: inserted.id,
        manifestSha256: manifestHash,
        judgeSpecHash: finalManifest.judgeSpecHash,
        updatedAt: now,
      })
      .where(eq(icpcProblems.id, params.problemId));

    const hlcTs = nextLocalHlc();
    await tx
      .update(icpcContests)
      .set({
        activeSnapshotHash: contestSnapshotHash,
        configVersion: nextConfigVersion,
        hlcTs,
        updatedAt: now,
      })
      .where(eq(icpcContests.id, params.contestId));

    await appendClusterEvent(tx, {
      contestId: params.contestId,
      eventType: "problem_revision_published",
      hlcTs,
      payload: {
        problemId: params.problemId,
        revisionId: inserted.id,
        revision: nextRevision,
        manifestSha256: manifestHash,
        judgeSpecHash: finalManifest.judgeSpecHash,
        testcaseCount: finalManifest.totalTestcases,
        contestSnapshotHash,
      },
    });

    return {
      revisionId: inserted.id,
      revision: nextRevision,
      manifestHash,
      judgeSpecHash: finalManifest.judgeSpecHash,
      testcaseCount: finalManifest.totalTestcases,
      contestSnapshotHash,
      unchanged: false,
    };
  });

  if (!committed.unchanged) {
    bumpCasRevisionGen();
    bumpIcpcCacheGen();
  }
  return committed;
}

/**
 * Index all existing on-disk problem `.zip` packages for a contest into CAS & Merkle revisions.
 * Skips unchanged packages (zero redundant revisions) and oversized ZIPs (>64 MB safety cap).
 */
export async function reindexContestPackagesToCas(
  contestId: string,
  userId?: string | null,
): Promise<{
  indexed: number;
  unchanged: number;
  skipped: number;
  totalIndexed: number;
  snapshotHash: string | null;
}> {
  const problems = await db
    .select({
      id: icpcProblems.id,
      letter: icpcProblems.letter,
      packagePath: icpcProblems.packagePath,
      manifestSha256: icpcProblems.manifestSha256,
      timeLimitMs: icpcProblems.timeLimitMs,
      memoryLimitMb: icpcProblems.memoryLimitMb,
    })
    .from(icpcProblems)
    .where(eq(icpcProblems.contestId, contestId))
    .orderBy(asc(icpcProblems.letter));

  let indexed = 0;
  let unchanged = 0;
  let skipped = 0;
  let snapshotHash: string | null = null;

  for (const p of problems) {
    if (!p.packagePath) {
      skipped++;
      continue;
    }
    try {
      const st = await stat(p.packagePath);
      if (st.size > MAX_CAS_INGEST_ZIP_BYTES) {
        skipped++;
        continue;
      }
      const zipBytes = await readFile(p.packagePath);
      const res = await ingestProblemZipRevision({
        contestId,
        problemId: p.id,
        zipBytes,
        timeLimitMs: p.timeLimitMs,
        memoryLimitMb: p.memoryLimitMb,
        userId,
      });
      snapshotHash = res.contestSnapshotHash;
      if (res.unchanged) unchanged++;
      else indexed++;
    } catch {
      skipped++;
    }
  }

  const [afterContest, indexedRows] = await Promise.all([
    db
      .select({ activeSnapshotHash: icpcContests.activeSnapshotHash })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(icpcProblems)
      .where(and(eq(icpcProblems.contestId, contestId), sql`${icpcProblems.manifestSha256} IS NOT NULL`))
      .then((r) => r[0]?.count ?? 0),
  ]);

  return {
    indexed,
    unchanged,
    skipped,
    totalIndexed: indexedRows,
    snapshotHash: snapshotHash ?? afterContest?.activeSnapshotHash ?? null,
  };
}

/**
 * Look up an existing native submission by `(contestId, teamId, clientDedupKey)`.
 * Used before rate-limit cooldown so immediate failover retries return idempotently instead of 429.
 */
export async function findNativeSubmissionByDedupKey(params: {
  contestId: string;
  teamId: string;
  clientDedupKey: string;
}): Promise<{
  id: string;
  problemId: string;
  language: "cpp" | "java" | "python";
  verdict: string;
  submittedAtIso: string;
  contestTime: string;
} | null> {
  const [existing] = await db
    .select({
      id: icpcSubmissions.id,
      problemId: icpcSubmissions.problemId,
      language: icpcSubmissions.language,
      effectiveVerdict: icpcSubmissions.effectiveVerdict,
      submittedAt: icpcSubmissions.submittedAt,
      contestTimeMs: icpcSubmissions.contestTimeMs,
    })
    .from(icpcSubmissions)
    .where(
      and(
        eq(icpcSubmissions.contestId, params.contestId),
        eq(icpcSubmissions.teamId, params.teamId),
        eq(icpcSubmissions.clientDedupKey, params.clientDedupKey),
      ),
    )
    .limit(1);

  if (!existing) return null;
  return {
    id: existing.id,
    problemId: existing.problemId,
    language: existing.language,
    verdict: existing.effectiveVerdict,
    submittedAtIso: existing.submittedAt.toISOString(),
    contestTime: formatContestClock(existing.contestTimeMs),
  };
}

/**
 * Submit a solution natively into Arena Postgres + CAS + `judge_jobs` queue in 1 transaction.
 * Supports cross-node idempotency via `clientDedupKey` (rejecting cross-problem key reuse).
 */
export async function submitNativeSolution(params: {
  contestId: string;
  contestStartsAtMs: number;
  problemId: string;
  problemLetter: string;
  problemJudgingMode: IcpcJudgingMode;
  manifestSha256: string | null;
  judgeSpecHash: string | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  teamId: string | null;
  teamName: string | null;
  userId: string | null;
  language: "cpp" | "java" | "python";
  filename: string;
  code: string;
  clientDedupKey?: string | null;
}): Promise<{
  id: string;
  verdict: string;
  submittedAtIso: string;
  contestTime: string;
  deduplicated: boolean;
}> {
  const dedupKey = params.clientDedupKey?.trim().slice(0, 128) || null;
  if (dedupKey && params.teamId) {
    const existing = await findNativeSubmissionByDedupKey({
      contestId: params.contestId,
      teamId: params.teamId,
      clientDedupKey: dedupKey,
    });
    if (existing) {
      if (existing.problemId !== params.problemId) {
        throw new ClientDedupConflictError();
      }
      return {
        id: existing.id,
        verdict: existing.verdict,
        submittedAtIso: existing.submittedAtIso,
        contestTime: existing.contestTime,
        deduplicated: true,
      };
    }
  }

  const cas = getLocalCasStore();
  const sourceBytes = Buffer.from(params.code, "utf8");
  const sourceSha256 = sha256Hex(sourceBytes);
  await cas.put(sourceBytes, sourceSha256).catch(() => {
    // Source code is also stored durably in Postgres; CAS mirror is best-effort on write.
  });

  const now = new Date();
  const contestTimeMs = Math.max(0, now.getTime() - params.contestStartsAtMs);
  const submissionId = newUlid(now.getTime());
  const isPureManual = params.problemJudgingMode === "manual";
  const initialVerdict = isPureManual ? "AWAITING_REVIEW" : "PENDING";

  const created = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(icpcSubmissions)
      .values({
        id: submissionId,
        contestId: params.contestId,
        problemId: params.problemId,
        teamId: params.teamId,
        userId: params.userId,
        language: params.language,
        filename: params.filename,
        sourceCode: params.code,
        sourceSha256,
        clientDedupKey: params.teamId ? dedupKey : null,
        submittedAt: now,
        contestTimeMs,
        autoVerdict: isPureManual ? null : "PENDING",
        verdictSource: "auto",
        effectiveVerdict: initialVerdict,
      })
      .onConflictDoNothing()
      .returning({
        id: icpcSubmissions.id,
        problemId: icpcSubmissions.problemId,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
        submittedAt: icpcSubmissions.submittedAt,
        contestTimeMs: icpcSubmissions.contestTimeMs,
      });

    if (!inserted) {
      if (dedupKey && params.teamId) {
        const [winner] = await tx
          .select({
            id: icpcSubmissions.id,
            problemId: icpcSubmissions.problemId,
            effectiveVerdict: icpcSubmissions.effectiveVerdict,
            submittedAt: icpcSubmissions.submittedAt,
            contestTimeMs: icpcSubmissions.contestTimeMs,
          })
          .from(icpcSubmissions)
          .where(
            and(
              eq(icpcSubmissions.contestId, params.contestId),
              eq(icpcSubmissions.teamId, params.teamId),
              eq(icpcSubmissions.clientDedupKey, dedupKey),
            ),
          )
          .limit(1);
        if (winner) {
          if (winner.problemId !== params.problemId) {
            throw new ClientDedupConflictError();
          }
          return { row: winner, deduplicated: true };
        }
      }
      throw new Error("Could not persist native submission due to an unexpected conflict.");
    }

    const row = inserted;
    if (!isPureManual) {
      await tx
        .insert(judgeJobs)
        .values({
          id: newUlid(now.getTime()),
          kind: "submission",
          contestId: params.contestId,
          submissionId: row.id,
          problemId: params.problemId,
          teamId: params.teamId,
          priority: 0, // P0 live submission
          requiredPool: "official",
          payloadJson: {
            submissionId: row.id,
            problemId: params.problemId,
            language: params.language,
            filename: params.filename,
            sourceSha256,
            manifestSha256: params.manifestSha256,
            judgeSpecHash: params.judgeSpecHash,
            timeLimitMs: params.timeLimitMs,
            memoryLimitMb: params.memoryLimitMb,
          },
          status: "queued",
          stage: "queued",
        })
        .onConflictDoNothing();
    }

    await appendClusterEvent(tx, {
      contestId: params.contestId,
      eventType: "submission_created",
      payload: {
        submissionId: row.id,
        problemId: params.problemId,
        teamId: params.teamId,
        language: params.language,
        filename: params.filename,
        sourceSha256,
        submittedAt: row.submittedAt.toISOString(),
        contestTimeMs: row.contestTimeMs,
        effectiveVerdict: row.effectiveVerdict,
      },
    });

    return { row, deduplicated: false };
  });

  if (!created.deduplicated) {
    if (!isPureManual) notifyWorkersOfNewJob();
    bumpIcpcCacheGen();
    publishIcpcJudgeEvent({
      type: "submission",
      contestId: params.contestId,
      submissionId: created.row.id,
      problemLetter: params.problemLetter,
      teamName: params.teamName,
    });
  }

  return {
    id: created.row.id,
    verdict: created.row.effectiveVerdict,
    submittedAtIso: created.row.submittedAt.toISOString(),
    contestTime: formatContestClock(created.row.contestTimeMs),
    deduplicated: created.deduplicated,
  };
}

/**
 * Live switch of judging mode (`auto` | `auto_manual` | `manual`) for a contest or single problem.
 * Locks `icpc_contests` with `FOR UPDATE` (preventing concurrent duplicate P1 job creation),
 * chunks bulk SQL updates/inserts (500 rows/query), preserves `manual_locked` verdicts unless
 * `unlockManual: true` (in which case `manualVerdict` is also cleared cleanly).
 */
export async function switchJudgingModeLive(params: {
  contestId: string;
  problemId?: string | null;
  nextMode: IcpcJudgingMode;
  applyToAllProblems?: boolean;
  unlockManual?: boolean;
}): Promise<{
  publishedImmediately: number;
  queuedForAuto: number;
  preservedManualLocked: number;
}> {
  const now = new Date();
  const hlcTs = nextLocalHlc();

  const stats = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM icpc_contests WHERE id = ${params.contestId}::uuid FOR UPDATE`,
    );

    if (params.problemId) {
      await tx
        .update(icpcProblems)
        .set({ judgingMode: params.nextMode, updatedAt: now })
        .where(and(eq(icpcProblems.id, params.problemId), eq(icpcProblems.contestId, params.contestId)));
      await tx
        .update(icpcContests)
        .set({
          configVersion: sql`${icpcContests.configVersion} + 1`,
          hlcTs,
          updatedAt: now,
        })
        .where(eq(icpcContests.id, params.contestId));
    } else {
      await tx
        .update(icpcContests)
        .set({
          judgingMode: params.nextMode,
          configVersion: sql`${icpcContests.configVersion} + 1`,
          hlcTs,
          updatedAt: now,
        })
        .where(eq(icpcContests.id, params.contestId));

      if (params.applyToAllProblems) {
        await tx
          .update(icpcProblems)
          .set({ judgingMode: null, updatedAt: now })
          .where(eq(icpcProblems.contestId, params.contestId));
      }
    }

    const targetProblemRows = await tx
      .select({
        id: icpcProblems.id,
        judgingMode: icpcProblems.judgingMode,
        manifestSha256: icpcProblems.manifestSha256,
        judgeSpecHash: icpcProblems.judgeSpecHash,
        timeLimitMs: icpcProblems.timeLimitMs,
        memoryLimitMb: icpcProblems.memoryLimitMb,
      })
      .from(icpcProblems)
      .where(
        params.problemId
          ? and(eq(icpcProblems.contestId, params.contestId), eq(icpcProblems.id, params.problemId))
          : eq(icpcProblems.contestId, params.contestId),
      );

    const affectedProblems = params.problemId
      ? targetProblemRows
      : params.applyToAllProblems
        ? targetProblemRows
        : targetProblemRows.filter((p) => p.judgingMode === null);

    const affectedIds = affectedProblems.map((p) => p.id);
    if (affectedIds.length === 0) {
      await appendClusterEvent(tx, {
        contestId: params.contestId,
        eventType: "judging_mode_changed",
        hlcTs,
        payload: {
          problemId: params.problemId ?? null,
          nextMode: params.nextMode,
          applyToAllProblems: Boolean(params.applyToAllProblems),
        },
      });
      return { publishedImmediately: 0, queuedForAuto: 0, preservedManualLocked: 0 };
    }

    const probById = new Map(affectedProblems.map((p) => [p.id, p]));
    const subs = await tx
      .select({
        id: icpcSubmissions.id,
        problemId: icpcSubmissions.problemId,
        teamId: icpcSubmissions.teamId,
        language: icpcSubmissions.language,
        filename: icpcSubmissions.filename,
        sourceSha256: icpcSubmissions.sourceSha256,
        autoVerdict: icpcSubmissions.autoVerdict,
        manualVerdict: icpcSubmissions.manualVerdict,
        verdictSource: icpcSubmissions.verdictSource,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
      })
      .from(icpcSubmissions)
      .where(and(eq(icpcSubmissions.contestId, params.contestId), inArray(icpcSubmissions.problemId, affectedIds)));

    let publishedImmediately = 0;
    let queuedForAuto = 0;
    let preservedManualLocked = 0;

    const activeJobRows =
      params.nextMode !== "manual" && subs.length > 0
        ? await tx
            .select({ submissionId: judgeJobs.submissionId })
            .from(judgeJobs)
            .where(
              and(
                eq(judgeJobs.contestId, params.contestId),
                eq(judgeJobs.kind, "submission"),
                inArray(judgeJobs.status, ["queued", "running"]),
              ),
            )
        : [];
    const activeJobSubIds = new Set(activeJobRows.map((r) => r.submissionId).filter((x): x is string => Boolean(x)));

    const jobsToInsert: Array<typeof judgeJobs.$inferInsert> = [];
    const updateBuckets = new Map<
      string,
      { autoVerdict: string | null; effectiveVerdict: string; unlockSource: boolean; ids: string[] }
    >();

    for (const sub of subs) {
      const isLocked = sub.verdictSource === "manual_locked" && Boolean(sub.manualVerdict);
      if (isLocked && !params.unlockManual) {
        preservedManualLocked++;
        continue;
      }

      const nextSource: "auto" | "manual_locked" = isLocked && !params.unlockManual ? "manual_locked" : "auto";
      const nextEffective = resolveEffectiveVerdict(
        params.nextMode,
        sub.autoVerdict,
        params.unlockManual ? null : sub.manualVerdict,
        nextSource,
      );

      const needsAutoRun =
        params.nextMode !== "manual" &&
        !sub.autoVerdict &&
        !(isLocked && !params.unlockManual) &&
        !activeJobSubIds.has(sub.id);

      if (needsAutoRun) {
        const prob = probById.get(sub.problemId);
        jobsToInsert.push({
          id: newUlid(now.getTime()),
          kind: "submission",
          contestId: params.contestId,
          submissionId: sub.id,
          problemId: sub.problemId,
          teamId: sub.teamId,
          priority: 1, // P1 manual -> auto backlog
          requiredPool: "official",
          payloadJson: {
            submissionId: sub.id,
            problemId: sub.problemId,
            language: sub.language,
            filename: sub.filename,
            sourceSha256: sub.sourceSha256,
            manifestSha256: prob?.manifestSha256 ?? null,
            judgeSpecHash: prob?.judgeSpecHash ?? null,
            timeLimitMs: prob?.timeLimitMs ?? 2000,
            memoryLimitMb: prob?.memoryLimitMb ?? 256,
          },
          status: "queued",
          stage: "queued",
        });
        queuedForAuto++;
      }

      const updatedAutoVerdict = needsAutoRun ? "PENDING" : sub.autoVerdict;
      const finalEffective = needsAutoRun
        ? resolveEffectiveVerdict(params.nextMode, "PENDING", params.unlockManual ? null : sub.manualVerdict, nextSource)
        : nextEffective;

      const unlockSource = Boolean(params.unlockManual && isLocked);
      if (finalEffective !== sub.effectiveVerdict || updatedAutoVerdict !== sub.autoVerdict || unlockSource) {
        if (params.nextMode === "auto" && sub.effectiveVerdict === "AWAITING_REVIEW" && sub.autoVerdict && !needsAutoRun) {
          publishedImmediately++;
        }
        const bucketKey = `${updatedAutoVerdict ?? "__NULL__"}|${finalEffective}|${unlockSource ? "1" : "0"}`;
        const bucket = updateBuckets.get(bucketKey) ?? {
          autoVerdict: updatedAutoVerdict,
          effectiveVerdict: finalEffective,
          unlockSource,
          ids: [],
        };
        bucket.ids.push(sub.id);
        updateBuckets.set(bucketKey, bucket);
      }
    }

    for (const bucket of updateBuckets.values()) {
      for (let i = 0; i < bucket.ids.length; i += BULK_SQL_CHUNK) {
        const chunk = bucket.ids.slice(i, i + BULK_SQL_CHUNK);
        await tx
          .update(icpcSubmissions)
          .set({
            autoVerdict: bucket.autoVerdict,
            effectiveVerdict: bucket.effectiveVerdict,
            ...(bucket.unlockSource ? { verdictSource: "auto", manualVerdict: null } : {}),
          })
          .where(inArray(icpcSubmissions.id, chunk));
      }
    }

    for (let i = 0; i < jobsToInsert.length; i += BULK_SQL_CHUNK) {
      const chunk = jobsToInsert.slice(i, i + BULK_SQL_CHUNK);
      await tx.insert(judgeJobs).values(chunk).onConflictDoNothing();
    }

    await appendClusterEvent(tx, {
      contestId: params.contestId,
      eventType: "judging_mode_changed",
      hlcTs,
      payload: {
        problemId: params.problemId ?? null,
        nextMode: params.nextMode,
        applyToAllProblems: Boolean(params.applyToAllProblems),
        publishedImmediately,
        queuedForAuto,
        preservedManualLocked,
      },
    });

    return { publishedImmediately, queuedForAuto, preservedManualLocked };
  });

  if (stats.queuedForAuto > 0) notifyWorkersOfNewJob();
  bumpIcpcCacheGen();
  publishIcpcJudgeEvent({ type: "verdict", contestId: params.contestId });
  return stats;
}

/** Switch contest judge backend (`domjudge` | `native` | `shadow`) live with HLC + configVersion bump. */
export async function switchContestJudgeBackend(params: {
  contestId: string;
  judgeBackend: IcpcJudgeBackend;
}): Promise<void> {
  const now = new Date();
  const hlcTs = nextLocalHlc();
  await db.transaction(async (tx) => {
    await tx
      .update(icpcContests)
      .set({
        judgeBackend: params.judgeBackend,
        shadowDomjudgeEnabled: params.judgeBackend === "shadow",
        configVersion: sql`${icpcContests.configVersion} + 1`,
        hlcTs,
        updatedAt: now,
      })
      .where(eq(icpcContests.id, params.contestId));

    await appendClusterEvent(tx, {
      contestId: params.contestId,
      eventType: "contest_backend_changed",
      hlcTs,
      payload: { judgeBackend: params.judgeBackend },
    });
  });
  bumpIcpcCacheGen();
}

/** Record a human judge verdict on a native submission (`verdictSource = 'manual_locked'`). */
export async function recordNativeManualVerdict(params: {
  contestId: string;
  submissionId: string;
  verdict: IcpcManualVerdict;
  note?: string | null;
  reviewerUserId?: string | null;
  reviewerName?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(icpcSubmissions)
      .set({
        manualVerdict: params.verdict,
        manualNote: params.note?.trim().slice(0, 1000) || null,
        manualByUserId: params.reviewerUserId ?? null,
        manualByName: params.reviewerName ?? null,
        manualAt: now,
        verdictSource: "manual_locked",
        effectiveVerdict: params.verdict,
      })
      .where(and(eq(icpcSubmissions.id, params.submissionId), eq(icpcSubmissions.contestId, params.contestId)))
      .returning({ id: icpcSubmissions.id });

    if (!row) return null;

    await appendClusterEvent(tx, {
      contestId: params.contestId,
      eventType: "manual_verdict_recorded",
      payload: {
        submissionId: params.submissionId,
        verdict: params.verdict,
        note: params.note?.trim().slice(0, 1000) || null,
        reviewerName: params.reviewerName ?? null,
      },
    });
    return row;
  });

  if (!updated) return { ok: false, error: "Submission not found." };
  bumpIcpcCacheGen();
  publishIcpcJudgeEvent({
    type: "verdict",
    contestId: params.contestId,
    submissionId: params.submissionId,
    verdict: params.verdict,
  });
  return { ok: true };
}

/** Load native scoreboard inputs in the exact shape expected by `computeContestScoreboard`. */
export async function loadNativeScoreboardInputs(contestId: string): Promise<{
  problems: Array<ManualScoreboardProblem & { title: string; balloonColor: string; judgingMode: IcpcJudgingMode | null }>;
  teams: ManualScoreboardTeam[];
  submissions: ManualScoreboardSubmission[];
  verdicts: Map<string, string>;
}> {
  const [problemRows, teamRows, subRows] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        balloonColor: icpcProblems.balloonColor,
        judgingMode: icpcProblems.judgingMode,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contestId))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        affiliation: icpcTeams.affiliation,
        category: icpcTeams.category,
        penaltyAdjustmentMin: icpcTeams.penaltyAdjustmentMin,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contestId)),
    db
      .select({
        id: icpcSubmissions.id,
        teamId: icpcSubmissions.teamId,
        problemId: icpcSubmissions.problemId,
        submittedAt: icpcSubmissions.submittedAt,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
      })
      .from(icpcSubmissions)
      .where(eq(icpcSubmissions.contestId, contestId))
      .orderBy(asc(icpcSubmissions.submittedAt)),
  ]);

  const problems = problemRows.map((p) => ({
    ...p,
    domjudgeProblemId: p.id,
  }));
  const teams = teamRows.map((t) => ({
    ...t,
    domjudgeTeamId: t.id,
  }));

  const submissions: ManualScoreboardSubmission[] = [];
  const verdicts = new Map<string, string>();
  for (const s of subRows) {
    if (!s.teamId) continue;
    submissions.push({
      id: s.id,
      teamDjId: s.teamId,
      problemDjId: s.problemId,
      timeIso: s.submittedAt.toISOString(),
    });
    verdicts.set(s.id, s.effectiveVerdict);
  }

  return { problems, teams, submissions, verdicts };
}

/** Load team submissions & per-problem verdicts natively for `/api/icpc/[slug]/state`. */
export async function loadNativeTeamSubmissionsForState(params: {
  contestId: string;
  teamId: string;
  problemsById: ReadonlyMap<string, { id: string; letter: string }>;
}): Promise<{
  submissions: Array<{
    id: string;
    problemId: string;
    problemLetter: string;
    language: string;
    verdict: string;
    maxRunTimeMs: number | null;
    contestTime: string;
    time: string;
  }>;
  problemVerdicts: Record<string, "AC" | "PENDING" | "ATTEMPTED">;
}> {
  const rows = await db
    .select({
      id: icpcSubmissions.id,
      problemId: icpcSubmissions.problemId,
      language: icpcSubmissions.language,
      effectiveVerdict: icpcSubmissions.effectiveVerdict,
      maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
      contestTimeMs: icpcSubmissions.contestTimeMs,
      submittedAt: icpcSubmissions.submittedAt,
    })
    .from(icpcSubmissions)
    .where(and(eq(icpcSubmissions.contestId, params.contestId), eq(icpcSubmissions.teamId, params.teamId)))
    .orderBy(asc(icpcSubmissions.submittedAt));

  const problemVerdicts: Record<string, "AC" | "PENDING" | "ATTEMPTED"> = {};
  for (const r of rows) {
    const prev = problemVerdicts[r.problemId];
    if (prev === "AC") continue;
    const v = r.effectiveVerdict;
    if (v === "AC") problemVerdicts[r.problemId] = "AC";
    else if (v === "PENDING" || v === "QUEUED" || v === "RUNNING" || v === "AWAITING_REVIEW") {
      problemVerdicts[r.problemId] = "PENDING";
    } else if (!prev) {
      problemVerdicts[r.problemId] = "ATTEMPTED";
    }
  }

  const submissions = rows
    .slice(-50)
    .reverse()
    .map((r) => ({
      id: r.id,
      problemId: r.problemId,
      problemLetter: params.problemsById.get(r.problemId)?.letter ?? "?",
      language: r.language,
      verdict: r.effectiveVerdict,
      maxRunTimeMs: r.effectiveVerdict === "AWAITING_REVIEW" ? null : r.maxRunTimeMs,
      contestTime: formatContestClock(r.contestTimeMs),
      time: r.submittedAt.toISOString(),
    }));

  return { submissions, problemVerdicts };
}

/** Native clarifications listing with SQL-pushed visibility filter for contestants. */
export async function listNativeClarifications(params: {
  contestId: string;
  isStaff: boolean;
  teamId: string | null;
  problemLetterById: ReadonlyMap<string, string>;
}) {
  const visibilityFilter = params.isStaff
    ? eq(icpcClarifications.contestId, params.contestId)
    : and(
        eq(icpcClarifications.contestId, params.contestId),
        params.teamId
          ? or(
              eq(icpcClarifications.isBroadcast, true),
              and(isNull(icpcClarifications.fromTeamId), isNull(icpcClarifications.toTeamId)),
              eq(icpcClarifications.fromTeamId, params.teamId),
              eq(icpcClarifications.toTeamId, params.teamId),
            )
          : or(
              eq(icpcClarifications.isBroadcast, true),
              and(isNull(icpcClarifications.fromTeamId), isNull(icpcClarifications.toTeamId)),
            ),
      );

  const visible = await db
    .select({
      id: icpcClarifications.id,
      problemId: icpcClarifications.problemId,
      parentId: icpcClarifications.parentId,
      body: icpcClarifications.body,
      isBroadcast: icpcClarifications.isBroadcast,
      authorRole: icpcClarifications.authorRole,
      contestTime: icpcClarifications.contestTime,
      createdAt: icpcClarifications.createdAt,
    })
    .from(icpcClarifications)
    .where(visibilityFilter)
    .orderBy(asc(icpcClarifications.createdAt));

  return visible.map((c) => ({
    id: c.id,
    fromJudge: c.authorRole === "judge",
    isBroadcast: c.isBroadcast,
    problemLetter: c.problemId ? (params.problemLetterById.get(c.problemId) ?? null) : null,
    text: c.body,
    time: c.createdAt.toISOString(),
    contestTime: c.contestTime,
    replyToId: c.parentId,
  }));
}

/** Create a native clarification (team question or judge broadcast/reply). */
export async function createNativeClarification(params: {
  contestId: string;
  contestStartsAtMs: number;
  problemId: string | null;
  fromTeamId: string | null;
  toTeamId?: string | null;
  parentId?: string | null;
  body: string;
  isBroadcast?: boolean;
  authorRole: "team" | "judge";
  authorUserId?: string | null;
}): Promise<{ id: string; contestTime: string; time: string }> {
  const now = new Date();
  const id = newUlid(now.getTime());
  const contestTime = formatContestClock(Math.max(0, now.getTime() - params.contestStartsAtMs));
  const isBroadcast = Boolean(params.isBroadcast || (params.authorRole === "judge" && !params.toTeamId));

  await db.transaction(async (tx) => {
    await tx.insert(icpcClarifications).values({
      id,
      contestId: params.contestId,
      problemId: params.problemId,
      fromTeamId: params.fromTeamId,
      toTeamId: params.toTeamId ?? null,
      parentId: params.parentId ?? null,
      body: params.body,
      isBroadcast,
      authorRole: params.authorRole,
      authorUserId: params.authorUserId ?? null,
      answered: params.authorRole === "judge",
      contestTime,
      createdAt: now,
    });

    if (params.parentId && params.authorRole === "judge") {
      await tx
        .update(icpcClarifications)
        .set({ answered: true })
        .where(and(eq(icpcClarifications.id, params.parentId), eq(icpcClarifications.contestId, params.contestId)));
    }

    await appendClusterEvent(tx, {
      contestId: params.contestId,
      eventType: "clarification_created",
      payload: {
        clarificationId: id,
        problemId: params.problemId,
        fromTeamId: params.fromTeamId,
        toTeamId: params.toTeamId ?? null,
        parentId: params.parentId ?? null,
        isBroadcast,
        authorRole: params.authorRole,
        contestTime,
      },
    });
  });

  bumpIcpcCacheGen();
  return { id, contestTime, time: now.toISOString() };
}

/** Load compact Native Engine + CAS summary for Admin Studio UI (SQL-aggregated worker stats). */
export async function getContestNativeEngineSummary(contestId: string) {
  const onlineCutoff = new Date(Date.now() - 45_000);

  const [contestRow, problems, workerAgg, pendingJobsRow, nativeSubCountRow] = await Promise.all([
    db
      .select({
        judgeBackend: icpcContests.judgeBackend,
        judgingMode: icpcContests.judgingMode,
        activeSnapshotHash: icpcContests.activeSnapshotHash,
        configVersion: icpcContests.configVersion,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        judgingMode: icpcProblems.judgingMode,
        manifestSha256: icpcProblems.manifestSha256,
        judgeSpecHash: icpcProblems.judgeSpecHash,
        packagePath: icpcProblems.packagePath,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contestId))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        onlineWorkers: sql<number>`count(*)::int`,
        totalWorkerSlots: sql<number>`coalesce(sum(${judgeWorkers.slots}), 0)::int`,
      })
      .from(judgeWorkers)
      .where(and(eq(judgeWorkers.status, "online"), gte(judgeWorkers.lastSeenAt, onlineCutoff)))
      .then((r) => r[0] ?? { onlineWorkers: 0, totalWorkerSlots: 0 }),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(judgeJobs)
      .where(and(eq(judgeJobs.contestId, contestId), inArray(judgeJobs.status, ["queued", "running"])))
      .then((r) => r[0]?.count ?? 0),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(icpcSubmissions)
      .where(eq(icpcSubmissions.contestId, contestId))
      .then((r) => r[0]?.count ?? 0),
  ]);

  const indexedProblems = problems.filter((p) => Boolean(p.manifestSha256)).length;

  return {
    judgeBackend: (contestRow?.judgeBackend ?? "domjudge") as IcpcJudgeBackend,
    judgingMode: (contestRow?.judgingMode ?? "auto") as IcpcJudgingMode,
    activeSnapshotHash: contestRow?.activeSnapshotHash ?? null,
    configVersion: contestRow?.configVersion ?? 1,
    indexedProblems,
    totalProblems: problems.length,
    onlineWorkers: workerAgg.onlineWorkers,
    totalWorkerSlots: workerAgg.totalWorkerSlots,
    pendingJobs: pendingJobsRow,
    nativeSubmissions: nativeSubCountRow,
    problems: problems.map((p) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      judgingMode: p.judgingMode as IcpcJudgingMode | null,
      manifestSha256: p.manifestSha256,
      judgeSpecHash: p.judgeSpecHash,
      hasPackage: Boolean(p.packagePath),
    })),
  };
}

/** Check if a team already has an AC on a problem in native submissions (for `blockPostAcSubmissions`). */
export async function hasNativeTeamAcceptedProblem(
  contestId: string,
  teamId: string,
  problemId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: icpcSubmissions.id })
    .from(icpcSubmissions)
    .where(
      and(
        eq(icpcSubmissions.contestId, contestId),
        eq(icpcSubmissions.teamId, teamId),
        eq(icpcSubmissions.problemId, problemId),
        eq(icpcSubmissions.effectiveVerdict, "AC"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Look up latest native judgements for a submission (used by submission detail & judge views). */
export async function listNativeJudgementsForSubmission(submissionId: string) {
  return db
    .select()
    .from(icpcJudgements)
    .where(eq(icpcJudgements.submissionId, submissionId))
    .orderBy(desc(icpcJudgements.createdAt))
    .limit(20);
}

export { parseHlc };
