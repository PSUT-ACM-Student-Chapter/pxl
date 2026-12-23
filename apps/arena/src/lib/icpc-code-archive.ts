import "server-only";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
  db,
  icpcSubmissionArchives,
  icpcTeamFiles,
  icpcTeamMembers,
  icpcTeams,
  ideContestArchives,
  ideContestParticipants,
  ideContestSessions,
  ideContestSnapshots,
  type icpcContests,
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
  type SanitizedTeamFileInput,
  type TeamSubmissionArchiveItem,
  type TeamWorkspaceFileItem,
} from "./icpc-code-policy";
import {
  getCachedContestReviewsBySub,
} from "./icpc-control-plane";
import {
  hasAnyManualJudgingProblem,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
  type IcpcManualVerdict,
} from "./icpc-rules";
import { getGlobalTtlCache, getIcpcCacheGen } from "./icpc-runtime-cache";
import { getCachedDomjudgeSubmissionSource } from "./icpc-submissions";
import { decompressAuditArchive } from "./ide-contest-rules";

const PUBLIC_SOLUTIONS_TTL_MS = 15_000;
const publicSolutionsCache = getGlobalTtlCache<PublicAcceptedSubmissionItem[]>(
  "icpc:public-ac-solutions",
  100,
);

const ARCHIVE_SNAPSHOTS_TTL_MS = 120_000;
// Maps sessionId -> Map<participantUserIdOrTeamId, Array<{ fileName, language, code, at }>>
// Stores ONLY projected code snapshots (never anti-cheat events, scores, or review notes).
type SessionArchiveSnapshotIndex = Map<
  string,
  Array<{ fileName: string; language: string; code: string; at: string }>
>;
const archiveSnapshotIndexCache = getGlobalTtlCache<SessionArchiveSnapshotIndex>(
  "icpc:archive-snapshot-index",
  24,
);

/**
 * Upsert latest IDE workspace files for a team during an ICPC contest.
 * Overwrites in place per `(contestId, teamId, filePath)` and respects the per-team cap
 * so final contest code is never lost to the anti-cheat snapshot limit.
 */
export async function upsertIcpcTeamFiles(
  contestId: string,
  teamId: string,
  files: readonly SanitizedTeamFileInput[],
): Promise<{ saved: number; skippedCap: number }> {
  if (files.length === 0) return { saved: 0, skippedCap: 0 };

  const existingRows = await db
    .select({ filePath: icpcTeamFiles.filePath })
    .from(icpcTeamFiles)
    .where(and(eq(icpcTeamFiles.contestId, contestId), eq(icpcTeamFiles.teamId, teamId)));

  const existingByLower = new Map<string, string>();
  for (const r of existingRows) {
    existingByLower.set(r.filePath.toLowerCase(), r.filePath);
  }

  let totalCount = existingRows.length;
  const toWrite: SanitizedTeamFileInput[] = [];
  let skippedCap = 0;

  for (const item of files) {
    const existingCanonical = existingByLower.get(item.filePath.toLowerCase());
    if (existingCanonical) {
      toWrite.push({ ...item, filePath: existingCanonical });
      continue;
    }
    if (totalCount >= ICPC_TEAM_FILE_LIMITS.maxFilesPerTeam) {
      skippedCap++;
      continue;
    }
    totalCount++;
    existingByLower.set(item.filePath.toLowerCase(), item.filePath);
    toWrite.push(item);
  }

  if (toWrite.length === 0) return { saved: 0, skippedCap };

  const now = new Date();
  await db
    .insert(icpcTeamFiles)
    .values(
      toWrite.map((f) => ({
        contestId,
        teamId,
        filePath: f.filePath,
        language: f.language,
        code: f.code,
        updatedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [icpcTeamFiles.contestId, icpcTeamFiles.teamId, icpcTeamFiles.filePath],
      set: {
        language: sql`excluded.language`,
        code: sql`excluded.code`,
        updatedAt: now,
      },
    });

  return { saved: toWrite.length, skippedCap };
}

/**
 * Persist a submitted ICPC solution in Postgres so it survives DOMjudge resets permanently.
 * Best-effort safe to call after submit or lazily on submission inspection.
 */
export async function archiveSubmittedIcpcCode(input: {
  contestId: string;
  teamId: string;
  problemId: string | null;
  domjudgeSubmissionId: string;
  problemLetter: string;
  language: string;
  filename: string;
  code: string;
  contestTime?: string | null;
  verdict?: string | null;
  maxRunTimeMs?: number | null;
  submittedAt?: Date;
}): Promise<void> {
  const cleanCode = input.code.slice(0, 128_000);
  if (!cleanCode) return;
  const now = new Date();
  const submittedAt = input.submittedAt && Number.isFinite(input.submittedAt.getTime()) ? input.submittedAt : now;
  const cleanVerdict = input.verdict && input.verdict !== "PENDING" ? input.verdict : null;

  await db
    .insert(icpcSubmissionArchives)
    .values({
      contestId: input.contestId,
      teamId: input.teamId,
      problemId: input.problemId,
      domjudgeSubmissionId: input.domjudgeSubmissionId,
      problemLetter: input.problemLetter,
      language: normalizeTeamFileLanguage(input.language),
      filename: input.filename.slice(0, 120) || `solution.${fileExtensionForLanguage(input.language)}`,
      code: cleanCode,
      contestTime: input.contestTime ?? null,
      verdict: cleanVerdict,
      maxRunTimeMs: input.maxRunTimeMs ?? null,
      submittedAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [icpcSubmissionArchives.contestId, icpcSubmissionArchives.domjudgeSubmissionId],
      set: {
        ...(cleanVerdict ? { verdict: cleanVerdict } : {}),
        ...(input.maxRunTimeMs !== undefined && input.maxRunTimeMs !== null
          ? { maxRunTimeMs: input.maxRunTimeMs }
          : {}),
        updatedAt: now,
      },
    });
}

async function loadArchivedSessionSnapshotIndex(sessionId: string): Promise<SessionArchiveSnapshotIndex> {
  return archiveSnapshotIndexCache.getOrLoad(sessionId, ARCHIVE_SNAPSHOTS_TTL_MS, async () => {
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
      // Project strictly code snapshot fields — never copy anti-cheat events, scores, or notes.
      const projected = p.snapshots.map((s) => ({
        fileName: s.fileName,
        language: s.language,
        code: s.code,
        at: s.at,
      }));
      const prev = index.get(p.userId);
      if (prev) prev.push(...projected);
      else index.set(p.userId, projected);
    }
    return index;
  });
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

  const fallbackSnapshots: Array<{ fileName: string; language: string; code: string; at: string }> = [];

  if (linkedSessions.length > 0) {
    const liveSessionIds = linkedSessions.filter((s) => s.status !== "archived").map((s) => s.id);
    const archivedSessionIds = linkedSessions.filter((s) => s.status === "archived").map((s) => s.id);

    if (liveSessionIds.length > 0) {
      const ownerCondition =
        memberUserIds.length > 0
          ? or(
              eq(ideContestParticipants.icpcTeamId, teamId),
              inArray(ideContestParticipants.userId, memberUserIds),
            )
          : eq(ideContestParticipants.icpcTeamId, teamId);

      const snapRows = await db
        .select({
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
        .where(and(inArray(ideContestSnapshots.sessionId, liveSessionIds), ownerCondition));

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
>;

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

/**
 * Load ALL submitted solutions for a team (not capped at 50), merging Postgres
 * `icpc_submission_archives` with live DOMjudge judgements/sources.
 * When `includeSource` is true, missing sources are fetched from DOMjudge with
 * bounded concurrency and lazily cached into `icpc_submission_archives`.
 */
export async function loadTeamSubmissionsArchive(
  contest: ContestForArchive,
  teamId: string,
  domjudgeTeamId: string | null,
  opts?: { includeSource?: boolean },
): Promise<TeamSubmissionArchiveItem[]> {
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

      const verdictUpdates: Array<{ subId: string; verdict: string; maxRunTimeMs: number | null }> = [];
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

      // Lazily keep archived verdicts fresh without blocking response.
      if (verdictUpdates.length > 0) {
        void Promise.all(
          verdictUpdates.slice(0, 25).map((u) =>
            db
              .update(icpcSubmissionArchives)
              .set({ verdict: u.verdict, maxRunTimeMs: u.maxRunTimeMs, updatedAt: new Date() })
              .where(
                and(
                  eq(icpcSubmissionArchives.contestId, contest.id),
                  eq(icpcSubmissionArchives.domjudgeSubmissionId, u.subId),
                ),
              )
              .catch(() => {}),
          ),
        );
      }

      if (opts?.includeSource) {
        const missingSource = [...bySubId.values()].filter((item) => item.code === null);
        if (missingSource.length > 0) {
          await runBounded(missingSource.slice(0, 60), 5, async (item) => {
            try {
              const files = await getCachedDomjudgeSubmissionSource(dj, contest.id, djContestId, item.id);
              const first = files[0];
              if (!first || !first.source) return;
              item.code = first.source.slice(0, 128_000);
              item.filename = first.filename || item.filename;
              void archiveSubmittedIcpcCode({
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
              }).catch(() => {});
            } catch {
              // ignore individual DOMjudge source fetch failures
            }
          });
        }
      }
    } catch {
      // Fall back cleanly to Postgres archives if DOMjudge is unreachable.
    }
  }

  return [...bySubId.values()].sort((a, b) => {
    const msA = a.submittedAt ? Date.parse(a.submittedAt) || 0 : 0;
    const msB = b.submittedAt ? Date.parse(b.submittedAt) || 0 : 0;
    if (msB !== msA) return msB - msA;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });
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
  contest: Pick<
    typeof icpcContests.$inferSelect,
    "id" | "domjudgeContestId" | "judgingMode"
  >,
): Promise<PublicAcceptedSubmissionItem[]> {
  const key = `${contest.id}:g${getIcpcCacheGen()}`;
  return publicSolutionsCache.getOrLoad(key, PUBLIC_SOLUTIONS_TTL_MS, async () => {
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
            // If DOMjudge/manual review overrode a previously-archived AC, remove it.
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
  const [[fileStats], [subStats]] = await Promise.all([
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
  ]);
  return {
    teamsWithFiles: fileStats?.teamsWithFiles ?? 0,
    totalWorkspaceFiles: fileStats?.totalWorkspaceFiles ?? 0,
    archivedSubmissions: subStats?.archivedSubmissions ?? 0,
  };
}

export function normalizeSnapshotFilePath(raw: string): string | null {
  return normalizeTeamFilePath(raw);
}
