import "server-only";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
  db,
  icpcContests,
  icpcSubmissionArchives,
  icpcSubmissions,
  icpcTeamFiles,
  icpcTeamMembers,
  icpcTeams,
  ideContestArchives,
  ideContestParticipants,
  ideContestSessions,
  ideContestSnapshots,
} from "@/db";
import { getIcpcContestProblemsCached } from "./icpc";
import {
  getDomjudgeClient,
  groupSubmissionsByTeam,
  latestJudgementsBySubmission,
} from "./icpc-client";
import {
  fileExtensionForLanguage,
  ICPC_TEAM_FILE_LIMITS,
  mergeTeamWorkspaceFiles,
  normalizeTeamFileLanguage,
  normalizeTeamFilePath,
  selectBestSubmissionPerProblem,
  type SanitizedTeamFileInput,
  type TeamSubmissionArchiveItem,
  type TeamWorkspaceFileItem,
} from "./icpc-code-policy";
import { getCachedContestReviewsBySub } from "./icpc-control-plane";
import { isNativeBackedContest } from "./icpc-native-judge";
import {
  formatContestClock,
  hasAnyManualJudgingProblem,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
  type IcpcManualVerdict,
} from "./icpc-rules";
import {
  getGlobalByteLruCache,
  getGlobalTtlCache,
  getIcpcCacheGen,
} from "./icpc-runtime-cache";
import {
  batchArchiveSubmittedIcpcCodes,
  getCachedDomjudgeSubmissionSource,
  type ArchiveSubmissionRowInput,
} from "./icpc-submissions";
import { decompressAuditArchive } from "./ide-contest-rules";

const PUBLIC_SOLUTIONS_TTL_MS = 15_000;
const publicSolutionsCache = getGlobalTtlCache<PublicAcceptedSubmissionItem[]>(
  "icpc:public-ac-solutions",
  100,
);

// Byte-budgeted LRU cache storing ONLY the latest deduplicated snapshot per (participant, normalizedPath).
// Never stores anti-cheat events, scores, verdicts, or judge notes, and caps Node.js heap usage to 16 MB.
type DedupSnapshot = { fileName: string; language: string; code: string; at: string };
type SessionArchiveSnapshotIndex = Map<string, DedupSnapshot[]>;
const archiveSnapshotIndexCache = getGlobalByteLruCache<SessionArchiveSnapshotIndex>(
  "icpc:archive-snapshot-index-v2",
  {
    maxBytes: 16 * 1024 * 1024,
    maxEntries: 20,
  },
);

// Coalesce concurrent DOMjudge source backfills per team so simultaneous clicks don't stampede DOMjudge.
const globalForBackfill = globalThis as typeof globalThis & {
  __pxlIcpcSubBackfillInFlight?: Map<string, Promise<TeamSubmissionArchiveItem[]>>;
};
const backfillInFlight = (globalForBackfill.__pxlIcpcSubBackfillInFlight ??= new Map());

/**
 * Atomically upsert latest IDE workspace files for a team during an ICPC contest.
 * Uses a per-(contest, team) advisory lock inside a transaction so concurrent syncs
 * cannot bypass `maxFilesPerTeam` (40) or create case-colliding duplicates.
 */
export async function upsertIcpcTeamFiles(
  contestId: string,
  teamId: string,
  files: readonly SanitizedTeamFileInput[],
): Promise<{ saved: number; skippedCap: number }> {
  if (files.length === 0) return { saved: 0, skippedCap: 0 };

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`${contestId}:${teamId}`}))`,
    );

    const existingRows = await tx
      .select({ id: icpcTeamFiles.id, filePath: icpcTeamFiles.filePath })
      .from(icpcTeamFiles)
      .where(and(eq(icpcTeamFiles.contestId, contestId), eq(icpcTeamFiles.teamId, teamId)));

    const existingByLower = new Map<string, { id: string; filePath: string }>();
    for (const r of existingRows) {
      existingByLower.set(r.filePath.toLowerCase(), r);
    }

    let totalCount = existingRows.length;
    const toUpdate: Array<{ id: string; language: string; code: string }> = [];
    const toInsert: SanitizedTeamFileInput[] = [];
    let skippedCap = 0;

    for (const item of files) {
      const key = item.filePath.toLowerCase();
      const existing = existingByLower.get(key);
      if (existing) {
        toUpdate.push({ id: existing.id, language: item.language, code: item.code });
        continue;
      }
      if (totalCount >= ICPC_TEAM_FILE_LIMITS.maxFilesPerTeam) {
        skippedCap++;
        continue;
      }
      totalCount++;
      existingByLower.set(key, { id: "", filePath: item.filePath });
      toInsert.push(item);
    }

    const now = new Date();
    if (toUpdate.length > 0) {
      const nowIso = now.toISOString();
      const valueRows = toUpdate.map(
        (u) => sql`(${u.id}::uuid, ${u.language}, ${u.code})`,
      );
      await tx.execute(sql`
        update icpc_team_files as t
        set language = v.language, code = v.code, updated_at = ${nowIso}::timestamptz
        from (values ${sql.join(valueRows, sql`, `)}) as v(id, language, code)
        where t.id = v.id
      `);
    }

    if (toInsert.length > 0) {
      await tx
        .insert(icpcTeamFiles)
        .values(
          toInsert.map((f) => ({
            contestId,
            teamId,
            filePath: f.filePath,
            language: f.language,
            code: f.code,
            updatedAt: now,
          })),
        )
        .onConflictDoNothing();
    }

    return { saved: toUpdate.length + toInsert.length, skippedCap };
  });
}

/**
 * Persist a submitted ICPC solution in Postgres so it survives DOMjudge resets permanently.
 * Best-effort safe to call after submit.
 */
export async function archiveSubmittedIcpcCode(
  input: ArchiveSubmissionRowInput,
): Promise<void> {
  await batchArchiveSubmittedIcpcCodes([input]);
}

function estimateSnapshotIndexBytes(index: SessionArchiveSnapshotIndex): number {
  let bytes = 64;
  for (const [k, list] of index) {
    bytes += Buffer.byteLength(k, "utf8") + 32;
    for (const s of list) {
      bytes += Buffer.byteLength(s.code, "utf8") + Buffer.byteLength(s.fileName, "utf8") + 64;
    }
  }
  return bytes;
}

async function loadArchivedSessionSnapshotIndex(
  sessionId: string,
): Promise<SessionArchiveSnapshotIndex> {
  return archiveSnapshotIndexCache.getOrLoad(
    sessionId,
    async () => {
      const [arch] = await db
        .select({ payloadGzip: ideContestArchives.payloadGzip })
        .from(ideContestArchives)
        .where(eq(ideContestArchives.sessionId, sessionId))
        .limit(1);
      const index: SessionArchiveSnapshotIndex = new Map();
      if (!arch) return index;

      const bundle = decompressAuditArchive(arch.payloadGzip);
      if (!bundle?.participants) return index;

      for (const p of bundle.participants) {
        if (!p.userId || !Array.isArray(p.snapshots) || p.snapshots.length === 0) continue;
        // Deduplicate to ONLY the latest snapshot per normalized path while building the index.
        const latestByPath = new Map<string, DedupSnapshot & { ms: number }>();
        const existingList = index.get(p.userId);
        if (existingList) {
          for (const s of existingList) {
            latestByPath.set(s.fileName.toLowerCase(), { ...s, ms: Date.parse(s.at) || 0 });
          }
        }
        for (const s of p.snapshots) {
          if (!s.code?.trim()) continue;
          const norm = normalizeTeamFilePath(s.fileName);
          if (!norm) continue;
          const key = norm.toLowerCase();
          const ms = Date.parse(s.at) || 0;
          const prev = latestByPath.get(key);
          if (!prev || ms >= prev.ms) {
            latestByPath.set(key, {
              fileName: norm,
              language: s.language,
              code: s.code.slice(0, ICPC_TEAM_FILE_LIMITS.maxCodeChars),
              at: s.at,
              ms,
            });
          }
        }
        if (latestByPath.size > 0) {
          index.set(
            p.userId,
            [...latestByPath.values()].map(({ fileName, language, code, at }) => ({
              fileName,
              language,
              code,
              at,
            })),
          );
        }
      }
      return index;
    },
    estimateSnapshotIndexBytes,
  );
}

/**
 * Load all IDE workspace files for an ICPC team:
 * 1. Primary latest files from `icpc_team_files`.
 * 2. Fallback snapshots from linked `ide_contest_snapshots` and archived `ide_contest_archives`
 *    (covering past contests and matching both `icpcTeamId` lab sessions and linked Arena `userId`s).
 * Never exposes anti-cheat events, verdicts, suspicion scores, or other teams' files.
 */
export async function loadTeamWorkspaceFiles(
  contest: Pick<typeof icpcContests.$inferSelect, "id" | "ideContestSessionId">,
  teamId: string,
): Promise<TeamWorkspaceFileItem[]> {
  const [primaryRows, memberRows, linkedSessions] = await Promise.all([
    db
      .select({
        filePath: icpcTeamFiles.filePath,
        language: icpcTeamFiles.language,
        code: icpcTeamFiles.code,
        updatedAt: icpcTeamFiles.updatedAt,
      })
      .from(icpcTeamFiles)
      .where(and(eq(icpcTeamFiles.contestId, contest.id), eq(icpcTeamFiles.teamId, teamId))),
    db
      .select({ userId: icpcTeamMembers.userId })
      .from(icpcTeamMembers)
      .where(eq(icpcTeamMembers.teamId, teamId)),
    db
      .select({ id: ideContestSessions.id, status: ideContestSessions.status })
      .from(ideContestSessions)
      .where(
        contest.ideContestSessionId
          ? or(
              eq(ideContestSessions.targetIcpcContestId, contest.id),
              eq(ideContestSessions.id, contest.ideContestSessionId),
            )
          : eq(ideContestSessions.targetIcpcContestId, contest.id),
      ),
  ]);

  const memberUserIds = Array.from(
    new Set(memberRows.map((m) => m.userId).filter((id): id is string => Boolean(id))),
  );

  const fallbackSnapshots: DedupSnapshot[] = [];

  if (linkedSessions.length > 0) {
    const liveSessionIds = linkedSessions.filter((s) => s.status !== "archived").map((s) => s.id);
    const archivedSessionIds = linkedSessions
      .filter((s) => s.status === "archived")
      .map((s) => s.id);

    if (liveSessionIds.length > 0) {
      const ownerCondition =
        memberUserIds.length > 0
          ? or(
              eq(ideContestParticipants.icpcTeamId, teamId),
              inArray(ideContestParticipants.userId, memberUserIds),
            )
          : eq(ideContestParticipants.icpcTeamId, teamId);

      // Fetch ONLY the newest snapshot per normalized file_name from Postgres (avoids transferring 60 historical copies per file).
      const snapRows = await db
        .selectDistinctOn([sql`lower(${ideContestSnapshots.fileName})`], {
          fileName: ideContestSnapshots.fileName,
          language: ideContestSnapshots.language,
          code: ideContestSnapshots.code,
          createdAt: ideContestSnapshots.createdAt,
        })
        .from(ideContestSnapshots)
        .innerJoin(
          ideContestParticipants,
          eq(ideContestSnapshots.participantId, ideContestParticipants.id),
        )
        .where(and(inArray(ideContestSnapshots.sessionId, liveSessionIds), ownerCondition))
        .orderBy(sql`lower(${ideContestSnapshots.fileName})`, desc(ideContestSnapshots.createdAt));

      for (const s of snapRows) {
        fallbackSnapshots.push({
          fileName: s.fileName,
          language: s.language,
          code: s.code,
          at: s.createdAt.toISOString(),
        });
      }
    }

    if (archivedSessionIds.length > 0) {
      const matchIds = new Set<string>([teamId, ...memberUserIds]);
      const indices = await Promise.all(archivedSessionIds.map(loadArchivedSessionSnapshotIndex));
      for (const idx of indices) {
        for (const id of matchIds) {
          const snaps = idx.get(id);
          if (snaps) fallbackSnapshots.push(...snaps);
        }
      }
    }
  }

  return mergeTeamWorkspaceFiles(
    primaryRows.map((r) => ({
      filePath: r.filePath,
      language: r.language,
      code: r.code,
      updatedAt: r.updatedAt.toISOString(),
    })),
    fallbackSnapshots,
  );
}

type ContestForArchive = Pick<
  typeof icpcContests.$inferSelect,
  "id" | "slug" | "title" | "domjudgeContestId" | "judgingMode" | "ideContestSessionId"
> & {
  judgeBackend?: (typeof icpcContests.$inferSelect)["judgeBackend"] | null;
};

async function runBounded<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function batchUpdateArchivedVerdicts(
  contestId: string,
  updates: ReadonlyArray<{ subId: string; verdict: string; maxRunTimeMs: number | null }>,
): Promise<void> {
  if (updates.length === 0) return;
  const nowIso = new Date().toISOString();
  const valueRows = updates
    .slice(0, 100)
    .map((u) => sql`(${u.subId}, ${u.verdict}, ${u.maxRunTimeMs}::int)`);
  await db.execute(sql`
    update icpc_submission_archives as a
    set verdict = v.verdict, max_run_time_ms = v.max_run_time_ms, updated_at = ${nowIso}::timestamptz
    from (values ${sql.join(valueRows, sql`, `)}) as v(sub_id, verdict, max_run_time_ms)
    where a.contest_id = ${contestId}::uuid and a.domjudge_submission_id = v.sub_id
  `);
}

/**
 * Load ALL submitted solutions for a team (not capped at 50), merging Postgres
 * `icpc_submission_archives` with live DOMjudge judgements/sources.
 * - `includeSource`: fetches missing DOMjudge sources (sorted AC-first, then newest, bounded concurrency 3)
 *   and coalesces concurrent backfills per team.
 * - `bestPerProblemOnly`: filters to the 1 best submission per problem BEFORE fetching missing DOMjudge sources.
 */
export async function loadTeamSubmissionsArchive(
  contest: ContestForArchive,
  teamId: string,
  domjudgeTeamId: string | null,
  opts?: { includeSource?: boolean; bestPerProblemOnly?: boolean },
): Promise<TeamSubmissionArchiveItem[]> {
  const modeKey = opts?.includeSource
    ? `${contest.id}:${teamId}:${opts.bestPerProblemOnly ? "best" : "all"}`
    : null;
  if (modeKey) {
    const existingPromise = backfillInFlight.get(modeKey);
    if (existingPromise) return existingPromise;
  }

  const run = async (): Promise<TeamSubmissionArchiveItem[]> => {
    if (isNativeBackedContest(contest.judgeBackend)) {
      const deferSourceFetch = Boolean(opts?.includeSource && opts?.bestPerProblemOnly);
      const [nativeRows, problems] = await Promise.all([
        db
          .select({
            id: icpcSubmissions.id,
            problemId: icpcSubmissions.problemId,
            language: icpcSubmissions.language,
            filename: icpcSubmissions.filename,
            effectiveVerdict: icpcSubmissions.effectiveVerdict,
            maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
            contestTimeMs: icpcSubmissions.contestTimeMs,
            submittedAt: icpcSubmissions.submittedAt,
            ...(opts?.includeSource && !deferSourceFetch ? { sourceCode: icpcSubmissions.sourceCode } : {}),
          })
          .from(icpcSubmissions)
          .where(
            and(
              eq(icpcSubmissions.contestId, contest.id),
              eq(icpcSubmissions.teamId, teamId),
            ),
          )
          .orderBy(desc(icpcSubmissions.submittedAt), desc(icpcSubmissions.id)),
        getIcpcContestProblemsCached(contest.id),
      ]);

      const probById = new Map(problems.map((p) => [p.id, p]));
      const mapped: TeamSubmissionArchiveItem[] = nativeRows.map((r) => {
        const p = probById.get(r.problemId) ?? null;
        const rawCode = "sourceCode" in r && typeof r.sourceCode === "string" ? r.sourceCode : null;
        return {
          id: r.id,
          problemId: r.problemId,
          problemLetter: p?.letter ?? "?",
          problemTitle: p?.title ?? "Problem",
          language: normalizeTeamFileLanguage(r.language),
          filename: r.filename || `solution.${fileExtensionForLanguage(r.language)}`,
          verdict: r.effectiveVerdict ?? "PENDING",
          maxRunTimeMs: r.maxRunTimeMs ?? null,
          contestTime: formatContestClock(r.contestTimeMs ?? 0),
          submittedAt: r.submittedAt.toISOString(),
          code: opts?.includeSource && !deferSourceFetch && rawCode !== null ? rawCode.slice(0, 128_000) : null,
        };
      });

      const target = opts?.bestPerProblemOnly ? selectBestSubmissionPerProblem(mapped) : mapped;
      if (deferSourceFetch && target.length > 0) {
        const codeRows = await db
          .select({ id: icpcSubmissions.id, sourceCode: icpcSubmissions.sourceCode })
          .from(icpcSubmissions)
          .where(
            and(
              eq(icpcSubmissions.contestId, contest.id),
              eq(icpcSubmissions.teamId, teamId),
              inArray(icpcSubmissions.id, target.map((t) => t.id)),
            ),
          );
        const codeById = new Map(codeRows.map((r) => [r.id, r.sourceCode.slice(0, 128_000)]));
        for (const item of target) {
          item.code = codeById.get(item.id) ?? null;
        }
      }
      return target;
    }

    const [archivedRows, problems] = await Promise.all([
      db
        .select()
        .from(icpcSubmissionArchives)
        .where(
          and(
            eq(icpcSubmissionArchives.contestId, contest.id),
            eq(icpcSubmissionArchives.teamId, teamId),
          ),
        )
        .orderBy(desc(icpcSubmissionArchives.submittedAt)),
      getIcpcContestProblemsCached(contest.id),
    ]);

    const probById = new Map(problems.map((p) => [p.id, p]));
    const probByDjId = new Map(
      problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]),
    );

    const bySubId = new Map<string, TeamSubmissionArchiveItem>();
    for (const r of archivedRows) {
      const p = r.problemId ? probById.get(r.problemId) : null;
      bySubId.set(r.domjudgeSubmissionId, {
        id: r.domjudgeSubmissionId,
        problemId: r.problemId,
        problemLetter: p?.letter ?? r.problemLetter,
        problemTitle: p?.title ?? `Problem ${r.problemLetter}`,
        language: r.language,
        filename: r.filename,
        verdict: r.verdict ?? "PENDING",
        maxRunTimeMs: r.maxRunTimeMs ?? null,
        contestTime: r.contestTime ?? null,
        submittedAt: r.submittedAt.toISOString(),
        code: r.code,
      });
    }

    const dj = getDomjudgeClient();
    const djContestId = contest.domjudgeContestId?.trim() || null;
    if (dj && djContestId && domjudgeTeamId) {
      try {
        const needManualReviews =
          contest.judgingMode === "auto_manual" ||
          hasAnyManualJudgingProblem(contest.judgingMode, problems);
        const [allSubs, allJudgements, manualBySub] = await Promise.all([
          dj.listSubmissionsCached(djContestId, 5_000),
          dj.listJudgementsCached(djContestId, 5_000),
          needManualReviews
            ? getCachedContestReviewsBySub(contest.id)
            : Promise.resolve(new Map<string, IcpcManualVerdict>()),
        ]);
        const latestJudgementBySub = latestJudgementsBySubmission(allJudgements);
        const teamSubs = groupSubmissionsByTeam(allSubs).get(domjudgeTeamId) ?? [];

        const verdictUpdates: Array<{
          subId: string;
          verdict: string;
          maxRunTimeMs: number | null;
        }> = [];
        for (const s of teamSubs) {
          const p = probByDjId.get(s.problem_id) ?? null;
          const j = latestJudgementBySub.get(s.id);
          const pMode = resolveProblemJudgingMode(contest.judgingMode, p?.judgingMode);
          const verdict = resolveEffectiveVerdict(pMode, j?.verdict, manualBySub.get(s.id));
          const maxRunTimeMs = verdict === "AWAITING_REVIEW" ? null : (j?.maxRunTimeMs ?? null);
          const existing = bySubId.get(s.id);
          if (existing) {
            if (
              verdict &&
              verdict !== "PENDING" &&
              verdict !== "AWAITING_REVIEW" &&
              (existing.verdict !== verdict || existing.maxRunTimeMs !== maxRunTimeMs)
            ) {
              verdictUpdates.push({ subId: s.id, verdict, maxRunTimeMs });
            }
            existing.verdict = verdict;
            existing.maxRunTimeMs = maxRunTimeMs;
            if (!existing.contestTime && s.contest_time) existing.contestTime = s.contest_time;
          } else {
            const lang = normalizeTeamFileLanguage(s.language_id);
            bySubId.set(s.id, {
              id: s.id,
              problemId: p?.id ?? null,
              problemLetter: p?.letter ?? "?",
              problemTitle: p?.title ?? `Problem ${s.problem_id}`,
              language: lang,
              filename: `solution.${fileExtensionForLanguage(lang)}`,
              verdict,
              maxRunTimeMs,
              contestTime: s.contest_time ?? null,
              submittedAt: s.time ?? null,
              code: null,
            });
          }
        }

        // Single batched UPDATE query (zero Postgres pool fan-out).
        if (verdictUpdates.length > 0) {
          void batchUpdateArchivedVerdicts(contest.id, verdictUpdates).catch(() => {});
        }
      } catch {
        // Fall back cleanly to Postgres archives if DOMjudge is unreachable.
      }
    }

    const sortedAll = [...bySubId.values()].sort((a, b) => {
      const msA = a.submittedAt ? Date.parse(a.submittedAt) || 0 : 0;
      const msB = b.submittedAt ? Date.parse(b.submittedAt) || 0 : 0;
      if (msB !== msA) return msB - msA;
      return b.id.localeCompare(a.id, undefined, { numeric: true });
    });

    const targetList = opts?.bestPerProblemOnly
      ? selectBestSubmissionPerProblem(sortedAll)
      : sortedAll;

    if (opts?.includeSource && dj && djContestId) {
      // Prioritize AC solutions first, then newest submissions, before slicing to 60.
      const missingSource = targetList
        .filter((item) => item.code === null)
        .sort((a, b) => {
          const acA = a.verdict.toUpperCase() === "AC" ? 1 : 0;
          const acB = b.verdict.toUpperCase() === "AC" ? 1 : 0;
          if (acB !== acA) return acB - acA;
          const msA = a.submittedAt ? Date.parse(a.submittedAt) || 0 : 0;
          const msB = b.submittedAt ? Date.parse(b.submittedAt) || 0 : 0;
          return msB - msA;
        })
        .slice(0, 60);

      if (missingSource.length > 0) {
        const toArchive: ArchiveSubmissionRowInput[] = [];
        await runBounded(missingSource, 3, async (item) => {
          try {
            const files = await getCachedDomjudgeSubmissionSource(
              dj,
              contest.id,
              djContestId,
              item.id,
            );
            const first = files[0];
            if (!first || !first.source) return;
            item.code = first.source.slice(0, 128_000);
            item.filename = first.filename || item.filename;
            toArchive.push({
              contestId: contest.id,
              teamId,
              problemId: item.problemId,
              domjudgeSubmissionId: item.id,
              problemLetter: item.problemLetter,
              language: item.language,
              filename: item.filename,
              code: item.code,
              contestTime: item.contestTime,
              verdict: item.verdict,
              maxRunTimeMs: item.maxRunTimeMs,
              submittedAt: item.submittedAt ? new Date(item.submittedAt) : undefined,
            });
          } catch {
            // ignore individual DOMjudge source fetch failures
          }
        });
        // Persist all newly fetched submissions in ONE single multi-row upsert query.
        if (toArchive.length > 0) {
          void batchArchiveSubmittedIcpcCodes(toArchive).catch(() => {});
        }
      }
    }

    return targetList;
  };

  if (!modeKey) return run();
  const promise = run().finally(() => {
    if (backfillInFlight.get(modeKey) === promise) {
      backfillInFlight.delete(modeKey);
    }
  });
  backfillInFlight.set(modeKey, promise);
  return promise;
}

export type PublicAcceptedSubmissionItem = {
  id: string;
  problemId: string | null;
  problemLetter: string;
  problemTitle: string;
  teamId: string;
  teamName: string;
  language: string;
  maxRunTimeMs: number | null;
  contestTime: string | null;
  submittedAt: string | null;
};

/**
 * List Accepted (AC) solutions from non-disqualified teams for post-contest learning.
 * Merges live DOMjudge data with Postgres `icpc_submission_archives` so public AC browsing
 * continues working even after DOMjudge is reset.
 */
export async function loadPublicAcceptedSubmissions(
  contest: Pick<typeof icpcContests.$inferSelect, "id" | "domjudgeContestId" | "judgingMode"> & {
    judgeBackend?: (typeof icpcContests.$inferSelect)["judgeBackend"] | null;
  },
): Promise<PublicAcceptedSubmissionItem[]> {
  const key = `${contest.id}:g${getIcpcCacheGen()}`;
  return publicSolutionsCache.getOrLoad(key, PUBLIC_SOLUTIONS_TTL_MS, async () => {
    if (isNativeBackedContest(contest.judgeBackend)) {
      const [problems, teamRows, nativeAcRows] = await Promise.all([
        getIcpcContestProblemsCached(contest.id),
        db
          .select({
            id: icpcTeams.id,
            name: icpcTeams.name,
            isDisqualified: icpcTeams.isDisqualified,
          })
          .from(icpcTeams)
          .where(eq(icpcTeams.contestId, contest.id)),
        db
          .select({
            id: icpcSubmissions.id,
            problemId: icpcSubmissions.problemId,
            teamId: icpcSubmissions.teamId,
            language: icpcSubmissions.language,
            maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
            contestTimeMs: icpcSubmissions.contestTimeMs,
            submittedAt: icpcSubmissions.submittedAt,
          })
          .from(icpcSubmissions)
          .where(
            and(
              eq(icpcSubmissions.contestId, contest.id),
              eq(icpcSubmissions.effectiveVerdict, "AC"),
              sql`${icpcSubmissions.teamId} IS NOT NULL`,
            ),
          ),
      ]);

      const probById = new Map(problems.map((p) => [p.id, p]));
      const teamById = new Map(teamRows.map((t) => [t.id, t]));
      const items: PublicAcceptedSubmissionItem[] = [];
      for (const r of nativeAcRows) {
        if (!r.teamId) continue;
        const team = teamById.get(r.teamId);
        if (!team || team.isDisqualified) continue;
        const p = probById.get(r.problemId) ?? null;
        items.push({
          id: r.id,
          problemId: r.problemId,
          problemLetter: p?.letter ?? "?",
          problemTitle: p?.title ?? "Problem",
          teamId: team.id,
          teamName: team.name,
          language: normalizeTeamFileLanguage(r.language),
          maxRunTimeMs: r.maxRunTimeMs ?? null,
          contestTime: formatContestClock(r.contestTimeMs ?? 0),
          submittedAt: r.submittedAt.toISOString(),
        });
      }

      return items.sort((a, b) => {
        const letterCmp = a.problemLetter.localeCompare(b.problemLetter, undefined, { numeric: true });
        if (letterCmp !== 0) return letterCmp;
        const rtA = a.maxRunTimeMs ?? Number.MAX_SAFE_INTEGER;
        const rtB = b.maxRunTimeMs ?? Number.MAX_SAFE_INTEGER;
        if (rtA !== rtB) return rtA - rtB;
        return a.teamName.localeCompare(b.teamName);
      });
    }

    const [problems, teamRows, archivedAcRows] = await Promise.all([
      getIcpcContestProblemsCached(contest.id),
      db
        .select({
          id: icpcTeams.id,
          name: icpcTeams.name,
          domjudgeTeamId: icpcTeams.domjudgeTeamId,
          isDisqualified: icpcTeams.isDisqualified,
        })
        .from(icpcTeams)
        .where(eq(icpcTeams.contestId, contest.id)),
      db
        .select({
          domjudgeSubmissionId: icpcSubmissionArchives.domjudgeSubmissionId,
          problemId: icpcSubmissionArchives.problemId,
          problemLetter: icpcSubmissionArchives.problemLetter,
          teamId: icpcSubmissionArchives.teamId,
          language: icpcSubmissionArchives.language,
          maxRunTimeMs: icpcSubmissionArchives.maxRunTimeMs,
          contestTime: icpcSubmissionArchives.contestTime,
          submittedAt: icpcSubmissionArchives.submittedAt,
        })
        .from(icpcSubmissionArchives)
        .where(
          and(
            eq(icpcSubmissionArchives.contestId, contest.id),
            eq(icpcSubmissionArchives.verdict, "AC"),
          ),
        ),
    ]);

    const probById = new Map(problems.map((p) => [p.id, p]));
    const probByDjId = new Map(
      problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]),
    );
    const teamById = new Map(teamRows.map((t) => [t.id, t]));
    const teamByDjId = new Map(
      teamRows.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]),
    );

    const bySubId = new Map<string, PublicAcceptedSubmissionItem>();
    for (const r of archivedAcRows) {
      const team = teamById.get(r.teamId);
      if (!team || team.isDisqualified) continue;
      const p = r.problemId ? probById.get(r.problemId) : null;
      bySubId.set(r.domjudgeSubmissionId, {
        id: r.domjudgeSubmissionId,
        problemId: r.problemId,
        problemLetter: p?.letter ?? r.problemLetter,
        problemTitle: p?.title ?? `Problem ${r.problemLetter}`,
        teamId: team.id,
        teamName: team.name,
        language: normalizeTeamFileLanguage(r.language),
        maxRunTimeMs: r.maxRunTimeMs ?? null,
        contestTime: r.contestTime ?? null,
        submittedAt: r.submittedAt.toISOString(),
      });
    }

    const dj = getDomjudgeClient();
    const djContestId = contest.domjudgeContestId?.trim() || null;
    if (dj && djContestId) {
      try {
        const needManualReviews =
          contest.judgingMode === "auto_manual" ||
          hasAnyManualJudgingProblem(contest.judgingMode, problems);
        const [allSubs, allJudgements, manualBySub] = await Promise.all([
          dj.listSubmissionsCached(djContestId, 5_000),
          dj.listJudgementsCached(djContestId, 5_000),
          needManualReviews
            ? getCachedContestReviewsBySub(contest.id)
            : Promise.resolve(new Map<string, IcpcManualVerdict>()),
        ]);
        const latestJudgementBySub = latestJudgementsBySubmission(allJudgements);

        for (const s of allSubs) {
          const team = teamByDjId.get(s.team_id);
          if (!team || team.isDisqualified) continue;
          const p = probByDjId.get(s.problem_id) ?? null;
          const j = latestJudgementBySub.get(s.id);
          const pMode = resolveProblemJudgingMode(contest.judgingMode, p?.judgingMode);
          const verdict = resolveEffectiveVerdict(pMode, j?.verdict, manualBySub.get(s.id));
          if (verdict !== "AC") {
            bySubId.delete(s.id);
            continue;
          }
          bySubId.set(s.id, {
            id: s.id,
            problemId: p?.id ?? null,
            problemLetter: p?.letter ?? "?",
            problemTitle: p?.title ?? `Problem ${s.problem_id}`,
            teamId: team.id,
            teamName: team.name,
            language: normalizeTeamFileLanguage(s.language_id),
            maxRunTimeMs: j?.maxRunTimeMs ?? null,
            contestTime: s.contest_time ?? null,
            submittedAt: s.time ?? null,
          });
        }
      } catch {
        // Keep archived AC list if DOMjudge is offline.
      }
    }

    return [...bySubId.values()].sort((a, b) => {
      const letterCmp = a.problemLetter.localeCompare(b.problemLetter, undefined, { numeric: true });
      if (letterCmp !== 0) return letterCmp;
      const rtA = a.maxRunTimeMs ?? Number.MAX_SAFE_INTEGER;
      const rtB = b.maxRunTimeMs ?? Number.MAX_SAFE_INTEGER;
      if (rtA !== rtB) return rtA - rtB;
      return a.teamName.localeCompare(b.teamName);
    });
  });
}

export async function loadContestCodeArchiveStats(contestId: string): Promise<{
  teamsWithFiles: number;
  totalWorkspaceFiles: number;
  archivedSubmissions: number;
}> {
  const [[fileStats], [subStats], [nativeSubStats], [contestRow]] = await Promise.all([
    db
      .select({
        teamsWithFiles: sql<number>`count(distinct ${icpcTeamFiles.teamId})::int`,
        totalWorkspaceFiles: sql<number>`count(*)::int`,
      })
      .from(icpcTeamFiles)
      .where(eq(icpcTeamFiles.contestId, contestId)),
    db
      .select({
        archivedSubmissions: sql<number>`count(*)::int`,
      })
      .from(icpcSubmissionArchives)
      .where(eq(icpcSubmissionArchives.contestId, contestId)),
    db
      .select({
        nativeSubmissions: sql<number>`count(*)::int`,
      })
      .from(icpcSubmissions)
      .where(eq(icpcSubmissions.contestId, contestId)),
    db
      .select({ judgeBackend: icpcContests.judgeBackend })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1),
  ]);
  const archivedCount = subStats?.archivedSubmissions ?? 0;
  const nativeCount = nativeSubStats?.nativeSubmissions ?? 0;
  return {
    teamsWithFiles: fileStats?.teamsWithFiles ?? 0,
    totalWorkspaceFiles: fileStats?.totalWorkspaceFiles ?? 0,
    archivedSubmissions: isNativeBackedContest(contestRow?.judgeBackend)
      ? nativeCount
      : Math.max(archivedCount, nativeCount),
  };
}
