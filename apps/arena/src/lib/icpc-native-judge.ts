import "server-only";
import { readFile, stat } from "node:fs/promises";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import {
  clusterEvents,
  db,
  icpcBalloons,
  icpcClarifications,
  icpcContests,
  icpcJudgements,
  icpcProblemRevisions,
  icpcProblems,
  icpcSubmissions,
  icpcTeams,
  judgeJobs,
  judgeWorkers,
  kv,
} from "@/db";
import { canonicalJson, getLocalCasStore, MAX_CAS_INGEST_ZIP_BYTES, sha256Hex } from "./cas";
import { bumpCasRevisionGen } from "./cas-auth";
import { invalidateBalloonQueueCache } from "./icpc-balloons";
import {
  blindHourKvKey,
  evaluateBlindHourState,
  parseBlindHourPolicy,
} from "./icpc-blind-hour";
import { formatHlc, hlcTick, newUlid, parseHlc, type HlcTimestamp } from "./icpc-cluster-clock";
import {
  buildCoordinatorTickets,
  isCoordinatorEnabled,
  pushCoordinatorTicket,
  pushCoordinatorTicketsBatch,
} from "./icpc-coordinator-client";
import { publishIcpcContestantEvent } from "./icpc-contestant-events";
import { publishIcpcJudgeEvent } from "./icpc-judge-events";
import { canonicalOrderKvKey, parseCanonicalOrderIds } from "./icpc-killer-tests";
import { applyVerdictToWarmScoreboards, invalidateIncrementalScoreboard } from "./icpc-scoreboard-delta";
import {
  type ContestSnapshotRoot,
  ingestCdpZipToCas,
  type ProblemRevisionManifest,
} from "./icpc-merkle";
import { DEFAULT_ICPC_BALLOON_RULES, type IcpcBalloonRules } from "@/db/schema";
import {
  computeBalloonAward,
  formatContestClock,
  resolveEffectiveVerdict,
  type IcpcJudgeBackend,
  type IcpcJudgingMode,
  type IcpcManualVerdict,
  type ManualScoreboardProblem,
  type ManualScoreboardSubmission,
  type ManualScoreboardTeam,
} from "./icpc-rules";
import {
  bumpContestScoreboardGen,
  bumpIcpcActivityGen,
  bumpIcpcCacheGen,
  getContestScoreboardGen,
  getGlobalTtlCache,
  getIcpcConfigGen,
} from "./icpc-runtime-cache";
import { isEligibleForFirstSolveBonus } from "./icpc-standings-policy";
import { notifyWorkersOfNewJob } from "./icpc-worker-wakeups";

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db;

/**
 * Shared transactional helper: award an automatic balloon for a native AC submission under
 * the contest advisory lock if the team is not disqualified and has not already earned one.
 * Uses 3 index-only EXISTS probes against `icpc_balloons_auto_uniq`, `icpc_balloons_first_ever_uniq`,
 * and `icpc_balloons_first_problem_uniq` so the contest advisory lock holds for <1 ms even at 1,800+ balloons.
 */
export type PrecheckedBalloonWindow = {
  endsAtMs: number;
  isEffectivelyFrozen: boolean;
  effectiveFreezeCutoffMs: number | null;
  balloonRules: IcpcBalloonRules | null;
};

export async function awardNativeBalloonIfEligible(
  tx: DbTx,
  params: {
    contestId: string;
    teamId: string;
    problemId: string;
    submissionId: string;
    solvedAt: Date;
    balloonRules?: IcpcBalloonRules | null;
    precheckedWindow?: PrecheckedBalloonWindow | null;
  },
): Promise<boolean> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(73419, hashtext(${params.contestId}))`);
  const [teamRow, balloonProbe, contestRow, bhKv] = await Promise.all([
    tx
      .select({ category: icpcTeams.category, isDisqualified: icpcTeams.isDisqualified })
      .from(icpcTeams)
      .where(eq(icpcTeams.id, params.teamId))
      .limit(1)
      .then((r) => r[0] ?? null),
    tx
      .execute(sql`
        SELECT
          EXISTS (
            SELECT 1 FROM icpc_balloons
            WHERE contest_id = ${params.contestId}::uuid
              AND team_id = ${params.teamId}::uuid
              AND problem_id = ${params.problemId}::uuid
              AND is_manual = false
          ) AS already_awarded,
          EXISTS (
            SELECT 1 FROM icpc_balloons
            WHERE contest_id = ${params.contestId}::uuid
              AND is_first_ever_solve = true
          ) AS has_first_ever,
          EXISTS (
            SELECT 1 FROM icpc_balloons
            WHERE contest_id = ${params.contestId}::uuid
              AND problem_id = ${params.problemId}::uuid
              AND is_first_solve = true
          ) AS has_first_for_prob
      `)
      .then((res) => {
        const rows = Array.isArray(res)
          ? (res as unknown as Array<{
              already_awarded?: boolean;
              has_first_ever?: boolean;
              has_first_for_prob?: boolean;
            }>)
          : ((res as unknown as {
              rows?: Array<{
                already_awarded?: boolean;
                has_first_ever?: boolean;
                has_first_for_prob?: boolean;
              }>;
            }).rows ?? []);
        const first = rows[0];
        return {
          alreadyAwarded: Boolean(first?.already_awarded),
          hasFirstEver: Boolean(first?.has_first_ever),
          hasFirstForProb: Boolean(first?.has_first_for_prob),
        };
      }),
    params.precheckedWindow
      ? Promise.resolve(null)
      : tx
          .select({
            id: icpcContests.id,
            status: icpcContests.status,
            startsAt: icpcContests.startsAt,
            endsAt: icpcContests.endsAt,
            isFrozen: icpcContests.isFrozen,
            freezeMinutesBeforeEnd: icpcContests.freezeMinutesBeforeEnd,
            balloonRules: icpcContests.balloonRules,
          })
          .from(icpcContests)
          .where(eq(icpcContests.id, params.contestId))
          .limit(1)
          .then((r) => r[0] ?? null),
    params.precheckedWindow
      ? Promise.resolve(null)
      : tx
          .select({ value: kv.value })
          .from(kv)
          .where(eq(kv.key, blindHourKvKey(params.contestId)))
          .limit(1)
          .then((r) => r[0] ?? null),
  ]);

  if (!teamRow || teamRow.isDisqualified || balloonProbe.alreadyAwarded) return false;
  if (!params.precheckedWindow && !contestRow) return false;

  const endsAtMs = params.precheckedWindow
    ? params.precheckedWindow.endsAtMs
    : contestRow!.endsAt.getTime();
  const solvedAtMs = params.solvedAt.getTime();
  // Never award live balloons for post-contest / upsolving submissions.
  if (Number.isFinite(solvedAtMs) && solvedAtMs >= endsAtMs) {
    return false;
  }

  // Never leak Blind Hour frozen solves to runners while the scoreboard is frozen.
  let isEffectivelyFrozen: boolean;
  let effectiveFreezeCutoffMs: number | null;
  if (params.precheckedWindow) {
    isEffectivelyFrozen = params.precheckedWindow.isEffectivelyFrozen;
    effectiveFreezeCutoffMs = params.precheckedWindow.effectiveFreezeCutoffMs;
  } else {
    const blindHour = evaluateBlindHourState({
      contestStatus: contestRow!.status,
      isFrozenFlag: contestRow!.isFrozen,
      endsAtMs,
      freezeMinutesBeforeEnd: contestRow!.freezeMinutesBeforeEnd,
      policy: parseBlindHourPolicy(bhKv?.value),
      nowMs: Date.now(),
    });
    isEffectivelyFrozen = blindHour.isEffectivelyFrozen;
    effectiveFreezeCutoffMs = blindHour.effectiveFreezeCutoffMs;
  }
  if (
    isEffectivelyFrozen &&
    effectiveFreezeCutoffMs !== null &&
    Number.isFinite(solvedAtMs) &&
    solvedAtMs >= effectiveFreezeCutoffMs
  ) {
    return false;
  }

  const isOfficial = isEligibleForFirstSolveBonus(teamRow.category);
  const isFirstEverSolve = isOfficial && !balloonProbe.hasFirstEver;
  const isFirstSolve = isOfficial && !balloonProbe.hasFirstForProb;
  const rules =
    params.balloonRules !== undefined
      ? params.balloonRules
      : params.precheckedWindow
        ? params.precheckedWindow.balloonRules
        : contestRow!.balloonRules;
  const award = computeBalloonAward(rules ?? DEFAULT_ICPC_BALLOON_RULES, {
    isFirstSolve,
    isFirstEverSolve,
  });

  const inserted = await tx
    .insert(icpcBalloons)
    .values({
      contestId: params.contestId,
      teamId: params.teamId,
      problemId: params.problemId,
      domjudgeSubmissionId: `native:${params.submissionId}`,
      solvedAt: params.solvedAt,
      isFirstSolve,
      isFirstEverSolve,
      balloonCount: award.balloonCount,
      prizeLabel: award.prizeLabel,
      isManual: false,
      status: "unclaimed",
    })
    .onConflictDoNothing()
    .returning({ id: icpcBalloons.id });

  return inserted.length > 0;
}

/**
 * Backfill native balloons for pre-end AC submissions that were held back during Blind Hour
 * once the contest is unfrozen. Processes chronologically so first-solve bonuses remain accurate.
 */
export async function backfillNativeFrozenBalloons(contestId: string): Promise<number> {
  const [[contestRow], [bhKv]] = await Promise.all([
    db
      .select({
        id: icpcContests.id,
        status: icpcContests.status,
        startsAt: icpcContests.startsAt,
        endsAt: icpcContests.endsAt,
        isFrozen: icpcContests.isFrozen,
        freezeMinutesBeforeEnd: icpcContests.freezeMinutesBeforeEnd,
        balloonRules: icpcContests.balloonRules,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1),
    db
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, blindHourKvKey(contestId)))
      .limit(1),
  ]);
  if (!contestRow) return 0;

  const endsAtMs = contestRow.endsAt.getTime();
  const blindHour = evaluateBlindHourState({
    contestStatus: contestRow.status,
    isFrozenFlag: contestRow.isFrozen,
    endsAtMs,
    freezeMinutesBeforeEnd: contestRow.freezeMinutesBeforeEnd,
    policy: parseBlindHourPolicy(bhKv?.value),
    nowMs: Date.now(),
  });
  if (blindHour.isEffectivelyFrozen) return 0;

  const acSubs = await db
    .select({
      id: icpcSubmissions.id,
      teamId: icpcSubmissions.teamId,
      problemId: icpcSubmissions.problemId,
      submittedAt: icpcSubmissions.submittedAt,
    })
    .from(icpcSubmissions)
    .where(
      and(
        eq(icpcSubmissions.contestId, contestId),
        eq(icpcSubmissions.effectiveVerdict, "AC"),
        sql`${icpcSubmissions.teamId} IS NOT NULL`,
        sql`${icpcSubmissions.submittedAt} < ${contestRow.endsAt.toISOString()}::timestamptz`,
        sql`NOT EXISTS (
          SELECT 1 FROM icpc_balloons b
          WHERE b.contest_id = ${contestId}::uuid
            AND b.team_id = ${icpcSubmissions.teamId}
            AND b.problem_id = ${icpcSubmissions.problemId}
            AND b.is_manual = false
        )`,
      ),
    )
    .orderBy(asc(icpcSubmissions.submittedAt), asc(icpcSubmissions.id));

  if (acSubs.length === 0) return 0;

  const seenTeamProb = new Set<string>();
  const candidates = acSubs.filter((s) => {
    if (!s.teamId) return false;
    const key = `${s.teamId}:${s.problemId}`;
    if (seenTeamProb.has(key)) return false;
    seenTeamProb.add(key);
    return true;
  });

  const uniqueTeamIds = [...new Set(candidates.map((c) => c.teamId).filter((id): id is string => Boolean(id)))];
  let added = 0;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73419, hashtext(${contestId}))`);

    const [teamRows, existingAutoRows] = await Promise.all([
      tx
        .select({
          id: icpcTeams.id,
          category: icpcTeams.category,
          isDisqualified: icpcTeams.isDisqualified,
        })
        .from(icpcTeams)
        .where(and(eq(icpcTeams.contestId, contestId), inArray(icpcTeams.id, uniqueTeamIds))),
      tx
        .select({
          teamId: icpcBalloons.teamId,
          problemId: icpcBalloons.problemId,
          isFirstSolve: icpcBalloons.isFirstSolve,
          isFirstEverSolve: icpcBalloons.isFirstEverSolve,
        })
        .from(icpcBalloons)
        .where(and(eq(icpcBalloons.contestId, contestId), eq(icpcBalloons.isManual, false))),
    ]);

    const teamById = new Map(teamRows.map((t) => [t.id, t]));
    const alreadyAwarded = new Set<string>();
    let hasFirstEver = false;
    const hasFirstForProb = new Set<string>();
    for (const row of existingAutoRows) {
      alreadyAwarded.add(`${row.teamId}:${row.problemId}`);
      if (row.isFirstEverSolve) hasFirstEver = true;
      if (row.isFirstSolve && row.problemId) hasFirstForProb.add(row.problemId);
    }

    const rules = contestRow.balloonRules ?? DEFAULT_ICPC_BALLOON_RULES;
    const toInsert: Array<typeof icpcBalloons.$inferInsert> = [];
    for (const sub of candidates) {
      if (!sub.teamId) continue;
      const key = `${sub.teamId}:${sub.problemId}`;
      if (alreadyAwarded.has(key)) continue;
      const team = teamById.get(sub.teamId);
      if (!team || team.isDisqualified) continue;
      const isOfficial = isEligibleForFirstSolveBonus(team.category);
      const isFirstEverSolve = isOfficial && !hasFirstEver;
      const isFirstSolve = isOfficial && !hasFirstForProb.has(sub.problemId);
      if (isFirstEverSolve) hasFirstEver = true;
      if (isFirstSolve) hasFirstForProb.add(sub.problemId);
      alreadyAwarded.add(key);

      const award = computeBalloonAward(rules, { isFirstSolve, isFirstEverSolve });
      toInsert.push({
        contestId,
        teamId: sub.teamId,
        problemId: sub.problemId,
        domjudgeSubmissionId: `native:${sub.id}`,
        solvedAt: sub.submittedAt,
        isFirstSolve,
        isFirstEverSolve,
        balloonCount: award.balloonCount,
        prizeLabel: award.prizeLabel,
        isManual: false,
        status: "unclaimed",
      });
    }

    for (let i = 0; i < toInsert.length; i += 250) {
      const inserted = await tx
        .insert(icpcBalloons)
        .values(toInsert.slice(i, i + 250))
        .onConflictDoNothing()
        .returning({ id: icpcBalloons.id });
      added += inserted.length;
    }
  });
  return added;
}

/**
 * Shared transactional helper: revoke an undelivered automatic balloon when a submission
 * is downgraded away from AC and the team has no other AC submission on that problem.
 */
export async function revokeNativeUndeliveredBalloonIfNeeded(
  tx: DbTx,
  params: {
    contestId: string;
    teamId: string;
    problemId: string;
    excludeSubmissionId?: string;
  },
): Promise<boolean> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(73419, hashtext(${params.contestId}))`);
  const [otherAc] = await tx
    .select({ id: icpcSubmissions.id })
    .from(icpcSubmissions)
    .where(
      and(
        eq(icpcSubmissions.contestId, params.contestId),
        eq(icpcSubmissions.teamId, params.teamId),
        eq(icpcSubmissions.problemId, params.problemId),
        eq(icpcSubmissions.effectiveVerdict, "AC"),
        ...(params.excludeSubmissionId ? [sql`${icpcSubmissions.id} <> ${params.excludeSubmissionId}`] : []),
      ),
    )
    .limit(1);

  if (otherAc) return false;

  const deleted = await tx
    .delete(icpcBalloons)
    .where(
      and(
        eq(icpcBalloons.contestId, params.contestId),
        eq(icpcBalloons.teamId, params.teamId),
        eq(icpcBalloons.problemId, params.problemId),
        eq(icpcBalloons.isManual, false),
        sql`${icpcBalloons.status} <> 'delivered'`,
      ),
    )
    .returning({ id: icpcBalloons.id });

  return deleted.length > 0;
}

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
  return process.env.ARENA_PROFILE?.trim().toLowerCase() === "lan-contest" ? "lan-arena-1" : "cloud-primary";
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
    const { invalidatePrewarmTargetsCache } = await import("./cas-gc");
    invalidatePrewarmTargetsCache(params.contestId);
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
  maxRunTimeMs: number | null;
} | null> {
  const [existing] = await db
    .select({
      id: icpcSubmissions.id,
      problemId: icpcSubmissions.problemId,
      language: icpcSubmissions.language,
      effectiveVerdict: icpcSubmissions.effectiveVerdict,
      submittedAt: icpcSubmissions.submittedAt,
      contestTimeMs: icpcSubmissions.contestTimeMs,
      maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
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
    maxRunTimeMs: existing.maxRunTimeMs ?? null,
  };
}

export type ReusableMemoJudgement = {
  verdict: string;
  maxCpuMs: number | null;
  rawCpuMs: number | null;
  maxMemoryKb: number | null;
  toolchainHash: string | null;
  compileOutput: string | null;
  runsJson: typeof icpcJudgements.$inferSelect.runsJson;
  problemRevisionId: string | null;
  problemRevision: number;
  isReferenceVerified: boolean;
};

/**
 * Find the newest verified judgement matching identical (contestId, problemId, sourceSha256,
 * language, judgeSpecHash). Rejects non-reference borderline timing runs (`> 70% TL` or `TLE`)
 * so unverified gray-zone runs never poison future submissions.
 */
export async function findReusableMemoJudgement(params: {
  contestId: string;
  problemId: string;
  sourceSha256: string;
  language: "cpp" | "java" | "python";
  filename?: string | null;
  judgeSpecHash: string;
  timeLimitMs: number;
}): Promise<ReusableMemoJudgement | null> {
  const [cached] = await db
    .select({
      verdict: icpcJudgements.verdict,
      maxCpuMs: icpcJudgements.maxCpuMs,
      rawCpuMs: icpcJudgements.rawCpuMs,
      maxMemoryKb: icpcJudgements.maxMemoryKb,
      toolchainHash: icpcJudgements.toolchainHash,
      compileOutput: icpcJudgements.compileOutput,
      runsJson: icpcJudgements.runsJson,
      problemRevisionId: icpcJudgements.problemRevisionId,
      problemRevision: icpcProblemRevisions.revision,
      isReferenceVerified: icpcJudgements.isReferenceVerified,
    })
    .from(icpcJudgements)
    .innerJoin(icpcSubmissions, eq(icpcJudgements.submissionId, icpcSubmissions.id))
    .leftJoin(icpcProblemRevisions, eq(icpcJudgements.problemRevisionId, icpcProblemRevisions.id))
    .where(
      and(
        eq(icpcSubmissions.contestId, params.contestId),
        eq(icpcSubmissions.problemId, params.problemId),
        eq(icpcSubmissions.sourceSha256, params.sourceSha256),
        eq(icpcSubmissions.language, params.language),
        ...(params.language === "java" && params.filename
          ? [eq(icpcSubmissions.filename, params.filename.trim())]
          : []),
        eq(icpcJudgements.judgeSpecHash, params.judgeSpecHash),
        eq(icpcJudgements.needsReferenceVerify, false),
        sql`${icpcJudgements.verdict} NOT IN ('PENDING', 'JUDGE_ERROR')`,
      ),
    )
    .orderBy(desc(icpcJudgements.createdAt))
    .limit(1);

  if (!cached) return null;
  const safeTimingThresholdMs = Math.floor(Math.max(100, params.timeLimitMs) * 0.7);
  if (
    !cached.isReferenceVerified &&
    (cached.verdict === "TLE" || (cached.maxCpuMs != null && cached.maxCpuMs > safeTimingThresholdMs))
  ) {
    return null;
  }
  return {
    ...cached,
    problemRevision: cached.problemRevision ?? 0,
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
  problemRevisionId?: string | null;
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
  maxRunTimeMs: number | null;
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
        maxRunTimeMs: existing.maxRunTimeMs,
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

  // Verdict Memoization: reuse an existing verified judgement on identical (problemId, sourceSha256,
  // language, judgeSpecHash) within this contest so statement-PDF-only edits cost 0 worker CPU.
  const memoized: ReusableMemoJudgement | null =
    !isPureManual && params.judgeSpecHash
      ? await findReusableMemoJudgement({
          contestId: params.contestId,
          problemId: params.problemId,
          sourceSha256,
          language: params.language,
          filename: params.filename,
          judgeSpecHash: params.judgeSpecHash,
          timeLimitMs: params.timeLimitMs,
        })
      : null;

  const initialAutoVerdict = isPureManual ? null : (memoized?.verdict ?? "PENDING");
  const initialVerdict = memoized
    ? resolveEffectiveVerdict(params.problemJudgingMode, memoized.verdict, null, "auto")
    : isPureManual
      ? "AWAITING_REVIEW"
      : "PENDING";

  const created = await db.transaction(async (tx) => {
    const memoJudgementId = memoized ? newUlid(now.getTime()) : null;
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
        autoVerdict: initialAutoVerdict,
        autoJudgementId: memoJudgementId,
        maxRunTimeMs: memoized?.maxCpuMs ?? null,
        verdictSource: "auto",
        effectiveVerdict: initialVerdict,
      })
      .onConflictDoNothing()
      .returning({
        id: icpcSubmissions.id,
        problemId: icpcSubmissions.problemId,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
        maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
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
            maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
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
          return { row: winner, deduplicated: true, usedMemo: false, balloonChanged: false };
        }
      }
      throw new Error("Could not persist native submission due to an unexpected conflict.");
    }

    const row = inserted;
    let balloonChanged = false;

    let enqueuedJobId: string | null = null;
    if (memoized && memoJudgementId) {
      await tx.insert(icpcJudgements).values({
        id: memoJudgementId,
        submissionId: row.id,
        contestId: params.contestId,
        problemRevisionId: memoized.problemRevisionId,
        judgeSpecHash: params.judgeSpecHash,
        attemptEpoch: 0,
        workerId: "memo-cache",
        isReferenceVerified: memoized.isReferenceVerified,
        needsReferenceVerify: false,
        verdict: memoized.verdict,
        maxCpuMs: memoized.maxCpuMs,
        rawCpuMs: memoized.rawCpuMs,
        maxMemoryKb: memoized.maxMemoryKb,
        toolchainHash: memoized.toolchainHash,
        compileOutput: memoized.compileOutput,
        runsJson: memoized.runsJson,
      });

      if (row.effectiveVerdict === "AC" && params.teamId) {
        balloonChanged = await awardNativeBalloonIfEligible(tx, {
          contestId: params.contestId,
          teamId: params.teamId,
          problemId: params.problemId,
          submissionId: row.id,
          solvedAt: row.submittedAt,
        });
      }
    } else if (!isPureManual) {
      enqueuedJobId = newUlid(now.getTime());
      await tx
        .insert(judgeJobs)
        .values({
          id: enqueuedJobId,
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
            problemRevisionId: params.problemRevisionId ?? null,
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
        memoized: Boolean(memoized),
      },
    });

    if (memoized && memoJudgementId) {
      await appendClusterEvent(tx, {
        contestId: params.contestId,
        eventType: "judgement_completed",
        payload: {
          judgementId: memoJudgementId,
          submissionId: row.id,
          problemId: params.problemId,
          problemRevisionId: memoized.problemRevisionId ?? null,
          problemRevision: memoized.problemRevision,
          workerId: "memo-cache",
          attemptEpoch: 0,
          isReferenceVerified: memoized.isReferenceVerified,
          verdict: memoized.verdict,
          effectiveVerdict: row.effectiveVerdict,
          maxCpuMs: memoized.maxCpuMs,
          rawCpuMs: memoized.rawCpuMs,
          maxMemoryKb: memoized.maxMemoryKb,
        },
      });
    }

    return { row, deduplicated: false, usedMemo: Boolean(memoized), balloonChanged, enqueuedJobId };
  });

  if (!created.deduplicated) {
    if (!isPureManual && !created.usedMemo) {
      notifyWorkersOfNewJob({ requiredPool: "official", contestId: params.contestId, count: 2 });
      if (created.enqueuedJobId && isCoordinatorEnabled()) {
        void pushCoordinatorTicket({
          jobId: created.enqueuedJobId,
          kind: "submission",
          contestId: params.contestId,
          submissionId: created.row.id,
          problemId: params.problemId,
          manifestSha256: params.manifestSha256,
          sourceSha256,
          teamId: params.teamId,
          priority: 0,
          requiredPool: "official",
          enqueuedAtMs: created.row.submittedAt.getTime(),
        }).catch(() => {});
      }
    }
    const prevGen = getContestScoreboardGen(params.contestId);
    const nextGen = bumpContestScoreboardGen(params.contestId);
    bumpIcpcActivityGen();
    invalidateNativeTeamSubmissionsCache(params.contestId, params.teamId ?? undefined);
    if (created.balloonChanged) invalidateBalloonQueueCache(params.contestId);
    if (params.teamId) {
      const { publicPatch } = applyVerdictToWarmScoreboards(
        params.contestId,
        {
          id: created.row.id,
          teamId: params.teamId,
          problemId: params.problemId,
          submittedAtMs: created.row.submittedAt.getTime(),
          verdict: created.row.effectiveVerdict,
        },
        { prevGen, nextGen },
      );
      if (publicPatch && publicPatch.changedRows.length > 0) {
        publishIcpcContestantEvent({
          type: "scoreboard_delta",
          contestId: params.contestId,
          scoreboardPatch: {
            seq: publicPatch.seq,
            changedTeamIds: publicPatch.changedRows.map((r) => r.teamId),
            rankChanges: publicPatch.rankChanges,
          },
        });
      }
    }
    publishIcpcJudgeEvent({
      type: created.usedMemo ? "verdict" : "submission",
      contestId: params.contestId,
      submissionId: created.row.id,
      problemLetter: params.problemLetter,
      teamName: params.teamName,
      ...(created.usedMemo ? { verdict: created.row.effectiveVerdict } : {}),
    });
    if (created.usedMemo) {
      publishIcpcContestantEvent({
        type: "submission_verdict",
        contestId: params.contestId,
        teamId: params.teamId,
        userId: params.userId,
        submissionId: created.row.id,
        problemId: params.problemId,
        problemLetter: params.problemLetter,
        verdict: created.row.effectiveVerdict,
        maxRunTimeMs: created.row.maxRunTimeMs ?? null,
      });
    }
  }

  return {
    id: created.row.id,
    verdict: created.row.effectiveVerdict,
    maxRunTimeMs: created.row.maxRunTimeMs ?? null,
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
        letter: icpcProblems.letter,
        judgingMode: icpcProblems.judgingMode,
        activeRevisionId: icpcProblems.activeRevisionId,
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
      return {
        publishedImmediately: 0,
        queuedForAuto: 0,
        preservedManualLocked: 0,
        balloonChanged: false,
        contestantNotifications: [] as Array<{
          submissionId: string;
          teamId: string | null;
          userId: string | null;
          problemId: string;
          problemLetter: string;
          verdict: string;
          maxRunTimeMs: number | null;
        }>,
      };
    }

    const probById = new Map(affectedProblems.map((p) => [p.id, p]));
    const subs = await tx
      .select({
        id: icpcSubmissions.id,
        problemId: icpcSubmissions.problemId,
        teamId: icpcSubmissions.teamId,
        userId: icpcSubmissions.userId,
        language: icpcSubmissions.language,
        filename: icpcSubmissions.filename,
        sourceSha256: icpcSubmissions.sourceSha256,
        submittedAt: icpcSubmissions.submittedAt,
        maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
        autoVerdict: icpcSubmissions.autoVerdict,
        manualVerdict: icpcSubmissions.manualVerdict,
        verdictSource: icpcSubmissions.verdictSource,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
      })
      .from(icpcSubmissions)
      .where(and(eq(icpcSubmissions.contestId, params.contestId), inArray(icpcSubmissions.problemId, affectedIds)))
      .orderBy(asc(icpcSubmissions.submittedAt), asc(icpcSubmissions.id));

    let publishedImmediately = 0;
    let queuedForAuto = 0;
    let preservedManualLocked = 0;
    let balloonChanged = false;
    const contestantNotifications: Array<{
      submissionId: string;
      teamId: string | null;
      userId: string | null;
      problemId: string;
      problemLetter: string;
      verdict: string;
      maxRunTimeMs: number | null;
    }> = [];
    const balloonAwardsByKey = new Map<
      string,
      { teamId: string; problemId: string; submissionId: string; solvedAt: Date }
    >();
    const balloonRevokesByKey = new Map<
      string,
      { teamId: string; problemId: string; submissionId: string }
    >();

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

      const prob = probById.get(sub.problemId);
      if (needsAutoRun) {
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
            problemRevisionId: prob?.activeRevisionId ?? null,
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

        if (finalEffective !== sub.effectiveVerdict) {
          if (sub.teamId) {
            const tpKey = `${sub.teamId}:${sub.problemId}`;
            if (finalEffective === "AC") {
              // subs are ordered ASC by submittedAt, so keep the earliest AC per (team, problem)
              if (!balloonAwardsByKey.has(tpKey)) {
                balloonAwardsByKey.set(tpKey, {
                  teamId: sub.teamId,
                  problemId: sub.problemId,
                  submissionId: sub.id,
                  solvedAt: sub.submittedAt,
                });
              }
            } else if (sub.effectiveVerdict === "AC") {
              if (!balloonRevokesByKey.has(tpKey)) {
                balloonRevokesByKey.set(tpKey, {
                  teamId: sub.teamId,
                  problemId: sub.problemId,
                  submissionId: sub.id,
                });
              }
            }
          }
          contestantNotifications.push({
            submissionId: sub.id,
            teamId: sub.teamId,
            userId: sub.userId,
            problemId: sub.problemId,
            problemLetter: prob?.letter ?? "?",
            verdict: finalEffective,
            maxRunTimeMs: sub.maxRunTimeMs ?? null,
          });
        }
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

    if (balloonAwardsByKey.size > 0) {
      const [[contestMeta], [bhKv]] = await Promise.all([
        tx
          .select({
            status: icpcContests.status,
            endsAt: icpcContests.endsAt,
            isFrozen: icpcContests.isFrozen,
            freezeMinutesBeforeEnd: icpcContests.freezeMinutesBeforeEnd,
            balloonRules: icpcContests.balloonRules,
          })
          .from(icpcContests)
          .where(eq(icpcContests.id, params.contestId))
          .limit(1),
        tx
          .select({ value: kv.value })
          .from(kv)
          .where(eq(kv.key, blindHourKvKey(params.contestId)))
          .limit(1),
      ]);
      if (contestMeta) {
        const endsAtMs = contestMeta.endsAt.getTime();
        const blindHour = evaluateBlindHourState({
          contestStatus: contestMeta.status,
          isFrozenFlag: contestMeta.isFrozen,
          endsAtMs,
          freezeMinutesBeforeEnd: contestMeta.freezeMinutesBeforeEnd,
          policy: parseBlindHourPolicy(bhKv?.value),
          nowMs: Date.now(),
        });
        const precheckedWindow: PrecheckedBalloonWindow = {
          endsAtMs,
          isEffectivelyFrozen: blindHour.isEffectivelyFrozen,
          effectiveFreezeCutoffMs: blindHour.effectiveFreezeCutoffMs,
          balloonRules: contestMeta.balloonRules,
        };
        for (const award of balloonAwardsByKey.values()) {
          const ok = await awardNativeBalloonIfEligible(tx, {
            contestId: params.contestId,
            teamId: award.teamId,
            problemId: award.problemId,
            submissionId: award.submissionId,
            solvedAt: award.solvedAt,
            precheckedWindow,
          });
          if (ok) balloonChanged = true;
        }
      }
    }
    for (const revoke of balloonRevokesByKey.values()) {
      const ok = await revokeNativeUndeliveredBalloonIfNeeded(tx, {
        contestId: params.contestId,
        teamId: revoke.teamId,
        problemId: revoke.problemId,
        excludeSubmissionId: revoke.submissionId,
      });
      if (ok) balloonChanged = true;
    }

    const insertedJobIds = new Set<string>();
    for (let i = 0; i < jobsToInsert.length; i += BULK_SQL_CHUNK) {
      const chunk = jobsToInsert.slice(i, i + BULK_SQL_CHUNK);
      const inserted = await tx.insert(judgeJobs).values(chunk).onConflictDoNothing().returning({ id: judgeJobs.id });
      for (const r of inserted) insertedJobIds.add(r.id);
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

    const coordinatorBatch = buildCoordinatorTickets(
      jobsToInsert.filter((j) => insertedJobIds.has(j.id)),
      { kind: "submission", requiredPool: "official" },
    );

    return {
      publishedImmediately,
      queuedForAuto,
      preservedManualLocked,
      coordinatorBatch,
      balloonChanged,
      contestantNotifications,
    };
  });

  if (stats.queuedForAuto > 0) {
    notifyWorkersOfNewJob({ requiredPool: "official", contestId: params.contestId, count: Math.min(32, stats.queuedForAuto) });
    if (isCoordinatorEnabled() && stats.coordinatorBatch && stats.coordinatorBatch.length > 0) {
      void pushCoordinatorTicketsBatch(stats.coordinatorBatch).catch(() => {});
    }
  }
  bumpIcpcCacheGen();
  invalidateIncrementalScoreboard(params.contestId);
  invalidateNativeTeamSubmissionsCache(params.contestId);
  if (stats.balloonChanged) invalidateBalloonQueueCache(params.contestId);
  publishIcpcJudgeEvent({ type: "verdict", contestId: params.contestId });
  for (const n of stats.contestantNotifications) {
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
    publishedImmediately: stats.publishedImmediately,
    queuedForAuto: stats.queuedForAuto,
    preservedManualLocked: stats.preservedManualLocked,
  };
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
  expectedReviewedAt?: string | null;
  problemLetter?: string | null;
}): Promise<
  | {
      ok: true;
      wasOverride: boolean;
      previousVerdict: string;
      reviewedAtIso: string;
    }
  | { ok: false; error: string; conflict?: boolean }
> {
  const now = new Date();
  const txRes = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM icpc_submissions WHERE id = ${params.submissionId} AND contest_id = ${params.contestId}::uuid FOR UPDATE`);

    const [existing] = await tx
      .select({
        id: icpcSubmissions.id,
        problemId: icpcSubmissions.problemId,
        teamId: icpcSubmissions.teamId,
        userId: icpcSubmissions.userId,
        submittedAt: icpcSubmissions.submittedAt,
        manualVerdict: icpcSubmissions.manualVerdict,
        manualAt: icpcSubmissions.manualAt,
        manualByName: icpcSubmissions.manualByName,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
        maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
      })
      .from(icpcSubmissions)
      .where(and(eq(icpcSubmissions.id, params.submissionId), eq(icpcSubmissions.contestId, params.contestId)))
      .limit(1);

    if (!existing) return { status: "not_found" as const };

    const currentReviewedAtIso = existing.manualAt ? existing.manualAt.toISOString() : null;
    if (params.expectedReviewedAt !== undefined) {
      const expected = params.expectedReviewedAt ? params.expectedReviewedAt.trim() : null;
      if (currentReviewedAtIso !== expected) {
        return {
          status: "conflict" as const,
          byName: existing.manualByName ?? "another judge",
          existingVerdict: existing.manualVerdict ?? existing.effectiveVerdict,
        };
      }
    }

    const cleanNote = params.note?.trim().slice(0, 1000) || null;
    const wasOverride = existing.manualVerdict !== null;

    await tx
      .update(icpcSubmissions)
      .set({
        manualVerdict: params.verdict,
        manualNote: cleanNote,
        manualByUserId: params.reviewerUserId ?? null,
        manualByName: params.reviewerName ?? null,
        manualAt: now,
        verdictSource: "manual_locked",
        effectiveVerdict: params.verdict,
      })
      .where(eq(icpcSubmissions.id, existing.id));

    let balloonChanged = false;
    if (existing.teamId) {
      if (params.verdict === "AC") {
        balloonChanged = await awardNativeBalloonIfEligible(tx, {
          contestId: params.contestId,
          teamId: existing.teamId,
          problemId: existing.problemId,
          submissionId: existing.id,
          solvedAt: existing.submittedAt,
        });
      } else if (existing.effectiveVerdict === "AC") {
        balloonChanged = await revokeNativeUndeliveredBalloonIfNeeded(tx, {
          contestId: params.contestId,
          teamId: existing.teamId,
          problemId: existing.problemId,
          excludeSubmissionId: existing.id,
        });
      }
    }

    await appendClusterEvent(tx, {
      contestId: params.contestId,
      eventType: "manual_verdict_recorded",
      payload: {
        submissionId: params.submissionId,
        verdict: params.verdict,
        note: cleanNote,
        reviewerName: params.reviewerName ?? null,
        wasOverride,
      },
    });

    return {
      status: "ok" as const,
      existing,
      wasOverride,
      balloonChanged,
    };
  });

  if (txRes.status === "not_found") return { ok: false, error: "Submission not found." };
  if (txRes.status === "conflict") {
    return {
      ok: false,
      conflict: true,
      error: `Updated by ${txRes.byName} (${txRes.existingVerdict}) while you were reviewing. Reload to review the latest decision.`,
    };
  }

  const prevGen = getContestScoreboardGen(params.contestId);
  const nextGen = bumpContestScoreboardGen(params.contestId);
  bumpIcpcActivityGen();
  invalidateNativeTeamSubmissionsCache(params.contestId, txRes.existing.teamId ?? undefined);
  if (txRes.balloonChanged) invalidateBalloonQueueCache(params.contestId);
  if (txRes.existing.teamId) {
    const { publicPatch } = applyVerdictToWarmScoreboards(
      params.contestId,
      {
        id: txRes.existing.id,
        teamId: txRes.existing.teamId,
        problemId: txRes.existing.problemId,
        submittedAtMs: txRes.existing.submittedAt.getTime(),
        verdict: params.verdict,
      },
      { prevGen, nextGen },
    );
    if (publicPatch && publicPatch.changedRows.length > 0) {
      publishIcpcContestantEvent({
        type: "scoreboard_delta",
        contestId: params.contestId,
        scoreboardPatch: {
          seq: publicPatch.seq,
          changedTeamIds: publicPatch.changedRows.map((r) => r.teamId),
          rankChanges: publicPatch.rankChanges,
        },
      });
    }
  }
  publishIcpcJudgeEvent({
    type: "verdict",
    contestId: params.contestId,
    submissionId: params.submissionId,
    ...(params.problemLetter ? { problemLetter: params.problemLetter } : {}),
    verdict: params.verdict,
  });
  publishIcpcContestantEvent({
    type: "submission_verdict",
    contestId: params.contestId,
    teamId: txRes.existing.teamId,
    userId: txRes.existing.userId,
    submissionId: txRes.existing.id,
    problemId: txRes.existing.problemId,
    problemLetter: params.problemLetter ?? "?",
    verdict: params.verdict,
    maxRunTimeMs: txRes.existing.maxRunTimeMs ?? null,
  });
  return {
    ok: true,
    wasOverride: txRes.wasOverride,
    previousVerdict: txRes.existing.effectiveVerdict,
    reviewedAtIso: now.toISOString(),
  };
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

type CachedNativeTeamSubRow = {
  id: string;
  problemId: string;
  language: string;
  effectiveVerdict: string;
  maxRunTimeMs: number | null;
  contestTime: string;
  time: string;
};

type CachedNativeTeamSubsState = {
  recentRows: CachedNativeTeamSubRow[];
  problemVerdicts: Record<string, "AC" | "PENDING" | "ATTEMPTED">;
};

const NATIVE_TEAM_SUBS_TTL_MS = 30_000;
const nativeTeamSubsStateCache = getGlobalTtlCache<CachedNativeTeamSubsState>(
  "icpc:native-team-subs-state",
  1_000,
);

/** Invalidate cached native team submissions (for one team on submit/verdict, or whole contest on mode change). */
export function invalidateNativeTeamSubmissionsCache(contestId: string, teamId?: string): void {
  if (teamId) {
    nativeTeamSubsStateCache.deletePrefix(`${contestId}:${teamId}:`);
  } else {
    nativeTeamSubsStateCache.deletePrefix(`${contestId}:`);
  }
}

/** Load team submissions & per-problem verdicts natively for `/api/icpc/[slug]/state` (30s TTL cache + targeted invalidation). */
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
  problemVerdicts: Readonly<Record<string, "AC" | "PENDING" | "ATTEMPTED">>;
}> {
  const key = `${params.contestId}:${params.teamId}:c${getIcpcConfigGen()}`;
  const cached = await nativeTeamSubsStateCache.getOrLoad(key, NATIVE_TEAM_SUBS_TTL_MS, async () => {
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

    const recentRows: CachedNativeTeamSubRow[] = rows
      .slice(-50)
      .reverse()
      .map((r) => ({
        id: r.id,
        problemId: r.problemId,
        language: r.language,
        effectiveVerdict: r.effectiveVerdict,
        maxRunTimeMs: r.effectiveVerdict === "AWAITING_REVIEW" ? null : r.maxRunTimeMs,
        contestTime: formatContestClock(r.contestTimeMs),
        time: r.submittedAt.toISOString(),
      }));

    return { recentRows, problemVerdicts };
  });

  const submissions = cached.recentRows.map((r) => ({
    id: r.id,
    problemId: r.problemId,
    problemLetter: params.problemsById.get(r.problemId)?.letter ?? "?",
    language: r.language,
    verdict: r.effectiveVerdict,
    maxRunTimeMs: r.maxRunTimeMs,
    contestTime: r.contestTime,
    time: r.time,
  }));

  return { submissions, problemVerdicts: cached.problemVerdicts };
}

type CachedNativeClarificationRow = {
  id: string;
  problemId: string | null;
  parentId: string | null;
  fromTeamId: string | null;
  toTeamId: string | null;
  body: string;
  isBroadcast: boolean;
  fromJudge: boolean;
  contestTime: string;
  time: string;
};

const NATIVE_CLARIFICATIONS_TTL_MS = 30_000;
const nativeClarificationsCache = getGlobalTtlCache<CachedNativeClarificationRow[]>(
  "icpc:native-clarifications",
  100,
);

/** Invalidate cached native clarifications for a contest (called immediately on clarification create/reply). */
export function invalidateNativeClarificationsCache(contestId: string): void {
  nativeClarificationsCache.deletePrefix(`${contestId}:`);
}

/**
 * Native clarifications listing backed by a single contest-wide 30s singleflight cache
 * (filtered in RAM per team/staff visibility so 300+ teams share 1 query instead of 300).
 */
export async function listNativeClarifications(params: {
  contestId: string;
  isStaff: boolean;
  teamId: string | null;
  problemLetterById: ReadonlyMap<string, string>;
}) {
  const key = `${params.contestId}:c${getIcpcConfigGen()}`;
  const allRows = await nativeClarificationsCache.getOrLoad(
    key,
    NATIVE_CLARIFICATIONS_TTL_MS,
    async () => {
      const rows = await db
        .select({
          id: icpcClarifications.id,
          problemId: icpcClarifications.problemId,
          parentId: icpcClarifications.parentId,
          fromTeamId: icpcClarifications.fromTeamId,
          toTeamId: icpcClarifications.toTeamId,
          body: icpcClarifications.body,
          isBroadcast: icpcClarifications.isBroadcast,
          authorRole: icpcClarifications.authorRole,
          contestTime: icpcClarifications.contestTime,
          createdAt: icpcClarifications.createdAt,
        })
        .from(icpcClarifications)
        .where(eq(icpcClarifications.contestId, params.contestId))
        .orderBy(asc(icpcClarifications.createdAt));

      return rows.map((c) => ({
        id: c.id,
        problemId: c.problemId,
        parentId: c.parentId,
        fromTeamId: c.fromTeamId,
        toTeamId: c.toTeamId,
        body: c.body,
        isBroadcast: c.isBroadcast,
        fromJudge: c.authorRole === "judge",
        contestTime: c.contestTime,
        time: c.createdAt.toISOString(),
      }));
    },
  );

  const visible = params.isStaff
    ? allRows
    : allRows.filter(
        (c) =>
          c.isBroadcast ||
          (c.fromTeamId === null && c.toTeamId === null) ||
          (params.teamId !== null && (c.fromTeamId === params.teamId || c.toTeamId === params.teamId)),
      );

  return visible.map((c) => ({
    id: c.id,
    fromJudge: c.fromJudge,
    isBroadcast: c.isBroadcast,
    problemLetter: c.problemId ? (params.problemLetterById.get(c.problemId) ?? null) : null,
    text: c.body,
    time: c.time,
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
        .set({ answered: true, archivedAt: null })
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
        body: params.body,
        answered: params.authorRole === "judge",
        isBroadcast,
        authorRole: params.authorRole,
        contestTime,
      },
    });
  });

  bumpIcpcActivityGen();
  invalidateNativeClarificationsCache(params.contestId);
  return { id, contestTime, time: now.toISOString() };
}

/** Load compact Native Engine + CAS summary for Admin Studio UI (SQL-aggregated worker stats). */
export async function getContestNativeEngineSummary(contestId: string) {
  const onlineCutoff = new Date(Date.now() - 45_000);

  const [contestRow, problems, workerAgg, pendingJobsRow, nativeSubCountRow, canonicalKvRow] = await Promise.all([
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
    db
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, canonicalOrderKvKey(contestId)))
      .limit(1)
      .then((r) => r[0] ?? null),
  ]);

  const canonicalSet = parseCanonicalOrderIds(canonicalKvRow?.value);
  const indexedProblems = problems.filter((p) => Boolean(p.manifestSha256)).length;

  const manifestHashes = problems
    .map((p) => p.manifestSha256)
    .filter((h): h is string => typeof h === "string" && h.length > 0);
  const checkerByManifest = new Map<
    string,
    { checkerKind: "default" | "custom"; checkerProtocol: "testlib" | "icpc" | null; checkerFlags: string | null }
  >();
  if (manifestHashes.length > 0) {
    const revRows = await db
      .select({
        manifestSha256: icpcProblemRevisions.manifestSha256,
        manifestJson: icpcProblemRevisions.manifestJson,
      })
      .from(icpcProblemRevisions)
      .where(
        and(
          eq(icpcProblemRevisions.contestId, contestId),
          inArray(icpcProblemRevisions.manifestSha256, manifestHashes),
        ),
      );
    for (const row of revRows) {
      const m = row.manifestJson as {
        checker?: { kind?: string; protocol?: string; flags?: string | null; files?: unknown[] };
      } | null;
      const chk = m?.checker;
      if (!chk) continue;
      const isCustom = chk.kind === "custom" || (Array.isArray(chk.files) && chk.files.length > 0 && chk.kind !== "default");
      const protocol =
        isCustom && (chk.protocol === "testlib" || chk.protocol === "icpc") ? chk.protocol : null;
      checkerByManifest.set(row.manifestSha256, {
        checkerKind: isCustom ? "custom" : "default",
        checkerProtocol: protocol,
        checkerFlags: typeof chk.flags === "string" ? chk.flags : null,
      });
    }
  }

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
    problems: problems.map((p) => {
      const chkInfo = p.manifestSha256 ? checkerByManifest.get(p.manifestSha256) : undefined;
      return {
        id: p.id,
        letter: p.letter,
        title: p.title,
        judgingMode: p.judgingMode as IcpcJudgingMode | null,
        canonicalCaseOrder: canonicalSet.has(p.id),
        manifestSha256: p.manifestSha256,
        judgeSpecHash: p.judgeSpecHash,
        hasPackage: Boolean(p.packagePath),
        checkerKind: chkInfo?.checkerKind ?? null,
        checkerProtocol: chkInfo?.checkerProtocol ?? null,
        checkerFlags: chkInfo?.checkerFlags ?? null,
      };
    }),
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
