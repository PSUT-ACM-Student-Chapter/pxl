import "server-only";
import { and, desc, eq, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  db,
  judgeJobs,
  minidivProblems,
  minidivs,
  problems,
  problemVault,
  problemVaultUsages,
  teamMembers,
  teams,
  tournamentMatches,
  tournamentMatchSubmissions,
  tournamentPlayers,
  tournamentProblems,
  tournaments,
  users,
} from "@/db";
import { getLocalCasStore, MAX_CAS_INGEST_ZIP_BYTES, sha256Hex } from "./cas";
import { bumpCasRevisionGen } from "./cas-auth";
import { newUlid } from "./icpc-cluster-clock";
import { isCoordinatorEnabled, pushCoordinatorTicket } from "./icpc-coordinator-client";
import { ingestCdpZipToCas } from "./icpc-merkle";
import { parseAndNormalizeProblemZipFile } from "./icpc-package";
import { notifyWorkersOfNewJob } from "./icpc-worker-wakeups";
import { canDeleteAnyVaultProblem, canUsePolygonProblems, type PolicyUserLike } from "./contest-policy";
import {
  MAX_VAULT_NOTES_LEN,
  MAX_VAULT_TITLE_LEN,
  normalizeVaultDifficulty,
  normalizeVaultTopics,
  parseVaultOrTournamentProblemLink,
  type VaultDifficulty,
  type VaultJudgingMode,
  type VaultSourceKind,
} from "./problem-vault-rules";
import { canSeeMatchCompileOutput, resolveMatchViewerAccess } from "./tournament-engine";
import { canManageTournament } from "./tournaments";

export type VaultResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const MAX_TOURNAMENT_SOURCE_BYTES = 128 * 1024;
const TOURNAMENT_SUBMIT_COOLDOWN_MS = 5_000;

export type VaultProblemUsageSummary = {
  id: string;
  targetKind: "icpc" | "tournament" | "minidiv";
  targetId: string;
  targetTitle: string;
  usedAt: Date;
};

export type VaultProblemItem = {
  id: string;
  title: string;
  sourceKind: VaultSourceKind;
  judgingMode: VaultJudgingMode;
  difficulty: VaultDifficulty;
  topics: string[];
  notes: string | null;
  problemKey: string | null;
  problemUrl: string | null;
  cfRating: number | null;
  polygonProblemId: number | null;
  manifestSha256: string | null;
  statementPdfHash: string | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  createdAt: Date;
  usages: VaultProblemUsageSummary[];
};

export async function listVaultProblems(opts?: {
  difficulty?: VaultDifficulty | "all";
  sourceKind?: VaultSourceKind | "all";
  search?: string;
  limit?: number;
}): Promise<VaultProblemItem[]> {
  const limit = Math.min(200, Math.max(1, opts?.limit ?? 100));
  const conds = [];
  if (opts?.difficulty && opts.difficulty !== "all") {
    conds.push(eq(problemVault.difficulty, opts.difficulty));
  }
  if (opts?.sourceKind && opts.sourceKind !== "all") {
    conds.push(eq(problemVault.sourceKind, opts.sourceKind));
  }
  const q = opts?.search?.trim().slice(0, 80) ?? "";
  if (q) {
    const escaped = q.replace(/[%_\\]/g, (m) => `\\${m}`);
    const pattern = `%${escaped}%`;
    conds.push(
      or(
        ilike(problemVault.title, pattern),
        ilike(problemVault.problemKey, pattern),
        sql`${problemVault.topics}::text ILIKE ${pattern}`,
      ),
    );
  }

  const rows = await db
    .select({
      id: problemVault.id,
      title: problemVault.title,
      sourceKind: problemVault.sourceKind,
      judgingMode: problemVault.judgingMode,
      difficulty: problemVault.difficulty,
      topics: problemVault.topics,
      notes: problemVault.notes,
      problemKey: problemVault.problemKey,
      problemUrl: problemVault.problemUrl,
      cfRating: problemVault.cfRating,
      polygonProblemId: problemVault.polygonProblemId,
      manifestSha256: problemVault.manifestSha256,
      statementPdfHash: problemVault.statementPdfHash,
      timeLimitMs: problemVault.timeLimitMs,
      memoryLimitMb: problemVault.memoryLimitMb,
      createdAt: problemVault.createdAt,
    })
    .from(problemVault)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(problemVault.createdAt))
    .limit(limit);

  const ids = rows.map((r) => r.id);
  const usages = ids.length
    ? await db
        .select({
          id: problemVaultUsages.id,
          vaultProblemId: problemVaultUsages.vaultProblemId,
          targetKind: problemVaultUsages.targetKind,
          targetId: problemVaultUsages.targetId,
          targetTitle: problemVaultUsages.targetTitle,
          usedAt: problemVaultUsages.usedAt,
        })
        .from(problemVaultUsages)
        .where(inArray(problemVaultUsages.vaultProblemId, ids))
        .orderBy(desc(problemVaultUsages.usedAt))
    : [];

  const usageMap = new Map<string, VaultProblemUsageSummary[]>();
  for (const u of usages) {
    const arr = usageMap.get(u.vaultProblemId) ?? [];
    arr.push({
      id: u.id,
      targetKind: u.targetKind,
      targetId: u.targetId,
      targetTitle: u.targetTitle,
      usedAt: u.usedAt,
    });
    usageMap.set(u.vaultProblemId, arr);
  }

  return rows.map((r) => ({
    ...r,
    usages: usageMap.get(r.id) ?? [],
  }));
}

/** Add a Codeforces / Gym / Group or external https:// link into the Problem Vault. */
export async function addLinkToVault(input: {
  rawLink: string;
  title?: string;
  difficulty: VaultDifficulty;
  topics?: string | string[];
  notes?: string;
  cfRating?: number | null;
  addedBy: string;
}): Promise<VaultResult<{ id: string }>> {
  const parsed = parseVaultOrTournamentProblemLink(input.rawLink);
  if (!parsed) {
    return { ok: false, error: "Enter a valid Codeforces problem ID/URL or a public https:// problem link." };
  }

  let title = (input.title ?? "").trim().slice(0, MAX_VAULT_TITLE_LEN);
  let cfRating = input.cfRating ?? null;
  if (parsed.kind === "codeforces" && (!title || cfRating == null)) {
    const [known] = await db
      .select({ name: problems.name, rating: problems.rating })
      .from(problems)
      .where(eq(problems.key, parsed.problemKey))
      .limit(1);
    if (!title && known?.name) title = known.name.slice(0, MAX_VAULT_TITLE_LEN);
    if (cfRating == null && known?.rating != null) cfRating = known.rating;
  }
  if (!title) title = parsed.suggestedTitle.slice(0, MAX_VAULT_TITLE_LEN);

  const [created] = await db
    .insert(problemVault)
    .values({
      title,
      sourceKind: parsed.kind,
      judgingMode: parsed.judgingMode,
      difficulty: normalizeVaultDifficulty(input.difficulty, "medium"),
      topics: normalizeVaultTopics(input.topics),
      notes: (input.notes ?? "").trim().slice(0, MAX_VAULT_NOTES_LEN) || null,
      problemKey: parsed.problemKey,
      problemUrl: parsed.problemUrl,
      contestId: parsed.contestId,
      problemIndex: parsed.problemIndex,
      groupCode: parsed.groupCode,
      cfRating,
      createdBy: input.addedBy,
    })
    .returning({ id: problemVault.id });

  return { ok: true, id: created.id };
}

/** Stream-parse a Polygon or CDP `.zip` file on disk into CAS and save it in the shared Problem Vault. */
export async function ingestZipFileIntoVault(input: {
  zipPath: string;
  cdpOutputPath: string;
  title?: string;
  difficulty: VaultDifficulty;
  topics?: string | string[];
  notes?: string;
  polygonProblemId?: number | null;
  addedBy: string;
  signal?: AbortSignal;
}): Promise<VaultResult<{ id: string; title: string; totalTestcases: number }>> {
  let normalized;
  try {
    normalized = await parseAndNormalizeProblemZipFile(
      input.zipPath,
      input.cdpOutputPath,
      input.title?.trim() || "Untitled Problem",
      { signal: input.signal },
    );
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid problem package: ${err.message}` : "Invalid Polygon or CDP ZIP archive.",
    };
  }

  const { readFile, stat } = await import("node:fs/promises");
  const cdpStat = await stat(input.cdpOutputPath).catch(() => null);
  if (!cdpStat || cdpStat.size === 0 || cdpStat.size > MAX_CAS_INGEST_ZIP_BYTES) {
    return {
      ok: false,
      error: `Normalized package exceeds the ${Math.round(MAX_CAS_INGEST_ZIP_BYTES / (1024 * 1024))} MB CAS limit.`,
    };
  }

  const title = (input.title?.trim() || normalized.title || "Polygon Problem").slice(0, MAX_VAULT_TITLE_LEN);
  const timeLimitMs = Math.max(250, Math.min(15_000, normalized.timeLimitMs || 2000));
  const memoryLimitMb = Math.max(32, Math.min(2048, normalized.memoryLimitMb || 256));

  const [created] = await db
    .insert(problemVault)
    .values({
      title,
      sourceKind: "polygon",
      judgingMode: "native",
      difficulty: normalizeVaultDifficulty(input.difficulty, "medium"),
      topics: normalizeVaultTopics(input.topics),
      notes: (input.notes ?? "").trim().slice(0, MAX_VAULT_NOTES_LEN) || null,
      problemKey: input.polygonProblemId ? `polygon-${input.polygonProblemId}` : `polygon-${newUlid().slice(-8)}`,
      polygonProblemId: input.polygonProblemId ?? null,
      timeLimitMs,
      memoryLimitMb,
      samples: normalized.samples ?? [],
      createdBy: input.addedBy,
    })
    .returning({ id: problemVault.id });

  try {
    const cdpBytes = new Uint8Array(await readFile(input.cdpOutputPath));
    const cas = getLocalCasStore();
    const staged = await ingestCdpZipToCas(cas, cdpBytes, {
      problemId: created.id,
      revision: 1,
      timeLimitMs,
      memoryLimitMb,
    });
    if (staged.manifest.totalTestcases === 0) {
      await db.delete(problemVault).where(eq(problemVault.id, created.id));
      return { ok: false, error: "Package contains no testcases. Build a Full Linux package in Polygon first." };
    }

    await db
      .update(problemVault)
      .set({
        manifestSha256: staged.manifestHash,
        manifestJson: staged.manifest as unknown as Record<string, unknown>,
        judgeSpecHash: staged.manifest.judgeSpecHash,
        statementPdfHash: staged.manifest.statementPdfHash,
        updatedAt: new Date(),
      })
      .where(eq(problemVault.id, created.id));
    bumpCasRevisionGen();

    return { ok: true, id: created.id, title, totalTestcases: staged.manifest.totalTestcases };
  } catch (err) {
    await db.delete(problemVault).where(eq(problemVault.id, created.id)).catch(() => {});
    return {
      ok: false,
      error: err instanceof Error ? `Could not store package in CAS: ${err.message}` : "Package storage failed.",
    };
  }
}

export async function deleteVaultProblem(
  vaultId: string,
  actor: PolicyUserLike,
): Promise<VaultResult> {
  const isManager = await canDeleteAnyVaultProblem(actor);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: problemVault.id, createdBy: problemVault.createdBy, judgingMode: problemVault.judgingMode })
      .from(problemVault)
      .where(eq(problemVault.id, vaultId))
      .for("update")
      .limit(1);
    if (!row) return { ok: false as const, error: "Problem not found." };
    if (!isManager && row.createdBy !== actor.id) {
      return { ok: false as const, error: "Only the problem uploader or a contest manager can delete this problem." };
    }
    if (row.judgingMode === "native") {
      const [[attachedTourney], [attachedMinidiv]] = await Promise.all([
        tx
          .select({ id: tournamentProblems.id })
          .from(tournamentProblems)
          .where(eq(tournamentProblems.vaultProblemId, vaultId))
          .limit(1),
        tx
          .select({ minidivId: minidivProblems.minidivId })
          .from(minidivProblems)
          .innerJoin(minidivs, eq(minidivs.id, minidivProblems.minidivId))
          .where(and(eq(minidivProblems.vaultProblemId, vaultId), inArray(minidivs.status, ["lobby", "running"])))
          .limit(1),
      ]);
      if (attachedTourney) {
        return {
          ok: false as const,
          error: "Cannot delete a native Polygon problem while it is attached to a tournament bank.",
        };
      }
      if (attachedMinidiv) {
        return {
          ok: false as const,
          error: "Cannot delete a native Polygon problem while it is attached to an open or running Mini Div.",
        };
      }
    }
    await tx.delete(problemVault).where(eq(problemVault.id, vaultId));
    return { ok: true as const };
  });
}

/**
 * Lean projection of ready native Polygon problems from the Problem Vault for Mini Div pickers.
 * Avoids reading wide `manifestJson` or `samples` blobs into memory.
 */
export async function listNativeVaultPolygonProblems(limit = 80, includeIds: readonly string[] = []) {
  const cap = Math.min(150, Math.max(1, limit));
  const selectFields = {
    id: problemVault.id,
    title: problemVault.title,
    difficulty: problemVault.difficulty,
    topics: problemVault.topics,
    timeLimitMs: problemVault.timeLimitMs,
    memoryLimitMb: problemVault.memoryLimitMb,
    statementPdfHash: problemVault.statementPdfHash,
  };
  const readyCondition = and(
    eq(problemVault.sourceKind, "polygon"),
    eq(problemVault.judgingMode, "native"),
    isNotNull(problemVault.manifestSha256),
    isNotNull(problemVault.manifestJson),
  );

  const recentRows = await db
    .select(selectFields)
    .from(problemVault)
    .where(readyCondition)
    .orderBy(desc(problemVault.createdAt))
    .limit(cap);

  const seen = new Set(recentRows.map((r) => r.id));
  const missingIncludeIds = includeIds.filter((id) => id && !seen.has(id));
  const extraRows = missingIncludeIds.length
    ? await db
        .select(selectFields)
        .from(problemVault)
        .where(and(readyCondition, inArray(problemVault.id, missingIncludeIds)))
    : [];

  const rows = [...recentRows, ...extraRows];
  const ids = rows.map((r) => r.id);
  const usageCounts = ids.length
    ? await db
        .select({ id: problemVaultUsages.vaultProblemId, n: sql<number>`count(*)::int` })
        .from(problemVaultUsages)
        .where(inArray(problemVaultUsages.vaultProblemId, ids))
        .groupBy(problemVaultUsages.vaultProblemId)
    : [];
  const countMap = new Map(usageCounts.map((u) => [u.id, u.n]));

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    difficulty: r.difficulty,
    topics: Array.isArray(r.topics) ? r.topics : [],
    usageCount: countMap.get(r.id) ?? 0,
    timeLimitMs: r.timeLimitMs,
    memoryLimitMb: r.memoryLimitMb,
    hasStatementPdf: Boolean(r.statementPdfHash),
  }));
}

/** Atomically attach a Problem Vault entry into a Tournament's bank and record usage. */
export async function attachVaultProblemToTournament(input: {
  tournamentId: string;
  vaultProblemId: string;
  difficultyOverride?: VaultDifficulty;
  addedBy: string;
}): Promise<VaultResult<{ id: string }>> {
  return db.transaction(async (tx) => {
    const [[t], [vp]] = await Promise.all([
      tx.select({ id: tournaments.id, title: tournaments.title }).from(tournaments).where(eq(tournaments.id, input.tournamentId)).limit(1),
      tx.select().from(problemVault).where(eq(problemVault.id, input.vaultProblemId)).limit(1),
    ]);
    if (!t) return { ok: false as const, error: "Tournament not found." };
    if (!vp) return { ok: false as const, error: "Vault problem not found." };
    if (vp.judgingMode === "native" && (!vp.manifestSha256 || !vp.manifestJson)) {
      return { ok: false as const, error: "This Polygon problem has no CAS package ingested yet." };
    }

    const difficulty = input.difficultyOverride ?? normalizeVaultDifficulty(vp.difficulty, "medium");
    const problemKey = vp.problemKey ?? `vault-${vp.id.slice(0, 8)}`;
    const problemUrl =
      vp.problemUrl ??
      (vp.statementPdfHash ? `/api/vault/${vp.id}/statement` : `/contests/vault`);

    const inserted = await tx
      .insert(tournamentProblems)
      .values({
        tournamentId: t.id,
        vaultProblemId: vp.id,
        sourceKind: vp.sourceKind,
        judgingMode: vp.judgingMode,
        problemKey,
        problemName: vp.title,
        problemUrl,
        contestId: vp.contestId ?? 0,
        problemIndex: vp.problemIndex ?? (vp.sourceKind === "polygon" ? "POLY" : "EXT"),
        groupCode: vp.groupCode ?? null,
        difficulty,
        cfRating: vp.cfRating ?? null,
        manifestSha256: vp.manifestSha256 ?? null,
        judgeSpecHash: vp.judgeSpecHash ?? null,
        statementPdfHash: vp.statementPdfHash ?? null,
        timeLimitMs: vp.timeLimitMs,
        memoryLimitMb: vp.memoryLimitMb,
        addedBy: input.addedBy,
      })
      .onConflictDoNothing()
      .returning({ id: tournamentProblems.id });

    if (!inserted.length) {
      return { ok: false as const, error: `"${vp.title}" is already in this tournament's bank.` };
    }

    await tx
      .insert(problemVaultUsages)
      .values({
        vaultProblemId: vp.id,
        targetKind: "tournament",
        targetId: t.id,
        targetTitle: t.title,
      })
      .onConflictDoNothing();

    return { ok: true as const, id: inserted[0].id };
  });
}

/**
 * Load frozen roster snapshots from tournament_players for a match's sides.
 * Falls back to live team_members ONLY for legacy rows where roster_user_ids is empty.
 */
async function loadFrozenMatchRosters(
  executor: Pick<typeof db, "select">,
  tournamentId: string,
  match: { playerAId: string | null; playerBId: string | null; teamAId: string | null; teamBId: string | null },
): Promise<{ rosterA: string[]; rosterB: string[] }> {
  const teamIds = [match.teamAId, match.teamBId].filter((x): x is string => Boolean(x));
  if (!teamIds.length) return { rosterA: [], rosterB: [] };

  const regRows = await executor
    .select({ teamId: tournamentPlayers.teamId, rosterUserIds: tournamentPlayers.rosterUserIds })
    .from(tournamentPlayers)
    .where(and(eq(tournamentPlayers.tournamentId, tournamentId), inArray(tournamentPlayers.teamId, teamIds)));

  const byTeam = new Map<string, string[]>();
  const missingTeamIds: string[] = [];
  for (const tid of teamIds) {
    const row = regRows.find((r) => r.teamId === tid);
    if (row && row.rosterUserIds.length > 0) {
      byTeam.set(tid, row.rosterUserIds);
    } else {
      missingTeamIds.push(tid);
    }
  }

  if (missingTeamIds.length) {
    const fallbackRows = await executor
      .select({ teamId: teamMembers.teamId, userId: teamMembers.userId })
      .from(teamMembers)
      .where(inArray(teamMembers.teamId, missingTeamIds));
    for (const r of fallbackRows) {
      const list = byTeam.get(r.teamId) ?? [];
      list.push(r.userId);
      byTeam.set(r.teamId, list);
    }
  }

  return {
    rosterA: match.teamAId ? (byTeam.get(match.teamAId) ?? []) : [],
    rosterB: match.teamBId ? (byTeam.get(match.teamBId) ?? []) : [],
  };
}

/** Submit a solution to a live native-judged Polygon tournament match and enqueue an official pxl-worker job. */
export async function submitTournamentMatchCode(input: {
  tournamentId: string;
  matchId: string;
  userId: string;
  language: "cpp" | "java" | "python";
  sourceCode: string;
}): Promise<VaultResult<{ submissionId: string; jobId: string }>> {
  const code = input.sourceCode;
  if (!code.trim()) return { ok: false, error: "Write or paste your solution before submitting." };
  if (Buffer.byteLength(code, "utf8") > MAX_TOURNAMENT_SOURCE_BYTES) {
    return { ok: false, error: "Source code exceeds the 128 KB limit." };
  }

  const now = new Date();
  const submissionId = newUlid(now.getTime());
  const jobId = newUlid(now.getTime());
  const sourceSha256 = sha256Hex(code);

  const txRes = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`tsub:${input.matchId}:${input.userId}`}))`);

    const [match] = await tx
      .select()
      .from(tournamentMatches)
      .where(and(eq(tournamentMatches.id, input.matchId), eq(tournamentMatches.tournamentId, input.tournamentId)))
      .limit(1);
    if (!match) return { ok: false as const, error: "Match not found." };
    if (match.status !== "live") return { ok: false as const, error: "This match is not currently live." };
    if (match.judgingMode !== "native") return { ok: false as const, error: "This match does not accept native code submissions." };

    const { rosterA, rosterB } = await loadFrozenMatchRosters(tx, match.tournamentId, match);
    const access = resolveMatchViewerAccess({
      playerAId: match.playerAId,
      playerBId: match.playerBId,
      teamAId: match.teamAId,
      teamBId: match.teamBId,
      rosterA,
      rosterB,
      viewerId: input.userId,
    });
    if (access.conflict) {
      return { ok: false as const, error: "Roster conflict: your account is listed on both teams in this match." };
    }
    const winnerEntryUserId = access.entryUserId;
    if (!winnerEntryUserId) {
      return { ok: false as const, error: "Only registered players or frozen team roster members in this match can submit solutions." };
    }
    if (match.endsAt && now.getTime() > match.endsAt.getTime()) {
      return { ok: false as const, error: "Time is up for this match." };
    }
    if (!match.tournamentProblemId) {
      return { ok: false as const, error: "Match problem metadata is missing." };
    }

    const [prob] = await tx
      .select()
      .from(tournamentProblems)
      .where(eq(tournamentProblems.id, match.tournamentProblemId))
      .limit(1);
    if (!prob || !prob.manifestSha256) {
      return { ok: false as const, error: "Native problem package is not ready for judging." };
    }

    const [latest] = await tx
      .select({ submittedAt: tournamentMatchSubmissions.submittedAt })
      .from(tournamentMatchSubmissions)
      .where(and(eq(tournamentMatchSubmissions.matchId, match.id), eq(tournamentMatchSubmissions.userId, input.userId)))
      .orderBy(desc(tournamentMatchSubmissions.submittedAt))
      .limit(1);
    if (latest && now.getTime() - latest.submittedAt.getTime() < TOURNAMENT_SUBMIT_COOLDOWN_MS) {
      return { ok: false as const, error: "Please wait a few seconds before submitting again." };
    }

    await tx.insert(tournamentMatchSubmissions).values({
      id: submissionId,
      matchId: match.id,
      tournamentId: match.tournamentId,
      userId: input.userId,
      language: input.language,
      sourceCode: code,
      verdict: "PENDING",
      jobId,
      submittedAt: now,
    });

    // Keep payload_json lean: claimNextJudgeJob hydrates sourceCode from tournament_match_submissions.
    await tx.insert(judgeJobs).values({
      id: jobId,
      kind: "submission",
      priority: 1,
      requiredPool: "official",
      status: "queued",
      stage: "queued",
      payloadJson: {
        tournamentSubmissionId: submissionId,
        tournamentProblemId: prob.id,
        matchId: match.id,
        tournamentId: match.tournamentId,
        userId: input.userId,
        winnerUserId: winnerEntryUserId,
        manifestSha256: prob.manifestSha256,
        judgeSpecHash: prob.judgeSpecHash ?? prob.manifestSha256,
        sourceSha256,
        language: input.language,
        timeLimitMs: prob.timeLimitMs,
        memoryLimitMb: prob.memoryLimitMb,
      },
      createdAt: now,
      updatedAt: now,
    });

    return { ok: true as const, manifestSha256: prob.manifestSha256 };
  });

  if (!txRes.ok) return txRes;

  if (isCoordinatorEnabled()) {
    void pushCoordinatorTicket({
      jobId,
      kind: "submission",
      contestId: null,
      submissionId: null,
      problemId: null,
      manifestSha256: txRes.manifestSha256,
      sourceSha256,
      teamId: null,
      priority: 1,
      requiredPool: "official",
      attemptEpoch: 0,
    }).catch(() => {});
  }
  notifyWorkersOfNewJob({ requiredPool: "official", contestId: null });
  return { ok: true, submissionId, jobId };
}

/** Load match room view (problem details, players/teams, live submissions) for native/manual tournament matches. */
export async function getTournamentMatchRoom(
  matchId: string,
  viewer?: { id: string; isManager: boolean } | null,
) {
  const [match] = await db.select().from(tournamentMatches).where(eq(tournamentMatches.id, matchId)).limit(1);
  if (!match) return null;

  const teamIds = [match.teamAId, match.teamBId].filter((x): x is string => Boolean(x));

  const [[tournament], probRows, subs, teamRows, rosters] = await Promise.all([
    db.select().from(tournaments).where(eq(tournaments.id, match.tournamentId)).limit(1),
    match.tournamentProblemId
      ? db.select().from(tournamentProblems).where(eq(tournamentProblems.id, match.tournamentProblemId)).limit(1)
      : Promise.resolve([]),
    db
      .select({
        id: tournamentMatchSubmissions.id,
        userId: tournamentMatchSubmissions.userId,
        language: tournamentMatchSubmissions.language,
        verdict: tournamentMatchSubmissions.verdict,
        maxRuntimeMs: tournamentMatchSubmissions.maxRuntimeMs,
        maxMemoryKb: tournamentMatchSubmissions.maxMemoryKb,
        passedTests: tournamentMatchSubmissions.passedTests,
        totalTests: tournamentMatchSubmissions.totalTests,
        compileOutput: tournamentMatchSubmissions.compileOutput,
        submittedAt: tournamentMatchSubmissions.submittedAt,
        judgedAt: tournamentMatchSubmissions.judgedAt,
      })
      .from(tournamentMatchSubmissions)
      .where(eq(tournamentMatchSubmissions.matchId, match.id))
      .orderBy(desc(tournamentMatchSubmissions.submittedAt))
      .limit(50),
    teamIds.length
      ? db.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, teamIds))
      : Promise.resolve([]),
    loadFrozenMatchRosters(db, match.tournamentId, match),
  ]);

  if (!tournament) return null;

  const uids = [
    ...new Set(
      [
        match.playerAId,
        match.playerBId,
        match.winnerId,
        ...subs.map((s) => s.userId),
      ].filter((x): x is string => Boolean(x)),
    ),
  ];

  const [playerUsers, vaultRows] = await Promise.all([
    uids.length
      ? db
          .select({ id: users.id, cfHandle: users.cfHandle, name: users.name })
          .from(users)
          .where(inArray(users.id, uids))
      : Promise.resolve([]),
    probRows[0]?.vaultProblemId
      ? db
          .select({ id: problemVault.id, samples: problemVault.samples, statementPdfHash: problemVault.statementPdfHash })
          .from(problemVault)
          .where(eq(problemVault.id, probRows[0].vaultProblemId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const prob = probRows[0] ?? null;
  const vault = vaultRows[0] ?? null;
  const userById = new Map(playerUsers.map((u) => [u.id, u]));
  const teamById = new Map(teamRows.map((t) => [t.id, t]));

  const access = resolveMatchViewerAccess({
    playerAId: match.playerAId,
    playerBId: match.playerBId,
    teamAId: match.teamAId,
    teamBId: match.teamBId,
    rosterA: rosters.rosterA,
    rosterB: rosters.rosterB,
    viewerId: viewer?.id ?? null,
  });
  const isViewerPlayer = Boolean(access.side !== null && !access.conflict);

  const labelForSide = (entryId: string | null, teamId: string | null) => {
    if (!entryId) return null;
    const team = teamId ? teamById.get(teamId) : null;
    if (team) return { id: entryId, cfHandle: team.name, name: team.name, isTeam: true };
    const u = userById.get(entryId);
    return u ? { ...u, isTeam: false } : null;
  };

  const sideA = labelForSide(match.playerAId, match.teamAId);
  const sideB = labelForSide(match.playerBId, match.teamBId);
  const winnerSide =
    match.winnerId === match.playerAId
      ? sideA
      : match.winnerId === match.playerBId
        ? sideB
        : labelForSide(match.winnerId, null);

  return {
    tournament,
    match,
    isViewerPlayer,
    problem: prob
      ? {
          id: prob.id,
          vaultProblemId: prob.vaultProblemId,
          title: prob.problemName,
          sourceKind: prob.sourceKind,
          judgingMode: prob.judgingMode,
          problemUrl: prob.problemUrl,
          difficulty: prob.difficulty,
          timeLimitMs: prob.timeLimitMs,
          memoryLimitMb: prob.memoryLimitMb,
          hasStatementPdf: Boolean(prob.statementPdfHash ?? vault?.statementPdfHash),
          samples: vault?.samples ?? [],
        }
      : null,
    playerA: sideA,
    playerB: sideB,
    winner: winnerSide,
    submissions: subs.map((s) => ({
      ...s,
      // Only expose compiler output to the submitting player, their frozen roster teammates, or a tournament manager.
      compileOutput: canSeeMatchCompileOutput({
        viewerId: viewer?.id ?? null,
        isManager: Boolean(viewer?.isManager),
        submissionUserId: s.userId,
        access,
      })
        ? s.compileOutput
        : null,
      handle: userById.get(s.userId)?.cfHandle ?? userById.get(s.userId)?.name ?? "Player",
    })),
  };
}

/** Lean polling snapshot for live match status & verdicts (redacts opponent compileOutput). */
export async function getTournamentMatchPollState(
  tournamentId: string,
  matchId: string,
  viewer: { id: string; isAdmin: boolean } | null,
) {
  const [match] = await db
    .select({
      id: tournamentMatches.id,
      tournamentId: tournamentMatches.tournamentId,
      status: tournamentMatches.status,
      winnerId: tournamentMatches.winnerId,
      playerAId: tournamentMatches.playerAId,
      playerBId: tournamentMatches.playerBId,
      teamAId: tournamentMatches.teamAId,
      teamBId: tournamentMatches.teamBId,
    })
    .from(tournamentMatches)
    .where(and(eq(tournamentMatches.id, matchId), eq(tournamentMatches.tournamentId, tournamentId)))
    .limit(1);
  if (!match) return null;

  const isManager = viewer ? await canManageTournament(tournamentId, viewer) : false;
  const winnerTeamId =
    match.winnerId && match.winnerId === match.playerAId
      ? match.teamAId
      : match.winnerId && match.winnerId === match.playerBId
        ? match.teamBId
        : null;

  const [subs, winnerRow, winnerTeamRow, rosters] = await Promise.all([
    db
      .select({
        id: tournamentMatchSubmissions.id,
        userId: tournamentMatchSubmissions.userId,
        language: tournamentMatchSubmissions.language,
        verdict: tournamentMatchSubmissions.verdict,
        maxRuntimeMs: tournamentMatchSubmissions.maxRuntimeMs,
        passedTests: tournamentMatchSubmissions.passedTests,
        totalTests: tournamentMatchSubmissions.totalTests,
        compileOutput: tournamentMatchSubmissions.compileOutput,
        submittedAt: tournamentMatchSubmissions.submittedAt,
        cfHandle: users.cfHandle,
        name: users.name,
      })
      .from(tournamentMatchSubmissions)
      .leftJoin(users, eq(users.id, tournamentMatchSubmissions.userId))
      .where(eq(tournamentMatchSubmissions.matchId, match.id))
      .orderBy(desc(tournamentMatchSubmissions.submittedAt))
      .limit(50),
    match.winnerId && !winnerTeamId
      ? db
          .select({ cfHandle: users.cfHandle, name: users.name })
          .from(users)
          .where(eq(users.id, match.winnerId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    winnerTeamId
      ? db
          .select({ name: teams.name })
          .from(teams)
          .where(eq(teams.id, winnerTeamId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    viewer
      ? loadFrozenMatchRosters(db, match.tournamentId, match)
      : Promise.resolve({ rosterA: [] as string[], rosterB: [] as string[] }),
  ]);

  const access = resolveMatchViewerAccess({
    playerAId: match.playerAId,
    playerBId: match.playerBId,
    teamAId: match.teamAId,
    teamBId: match.teamBId,
    rosterA: rosters.rosterA,
    rosterB: rosters.rosterB,
    viewerId: viewer?.id ?? null,
  });

  return {
    status: match.status,
    winnerId: match.winnerId,
    winnerHandle: winnerTeamRow?.name ?? (winnerRow ? (winnerRow.cfHandle ?? winnerRow.name) : null),
    submissions: subs.map((s) => ({
      id: s.id,
      handle: s.cfHandle ?? s.name ?? "Player",
      language: s.language,
      verdict: s.verdict,
      maxRuntimeMs: s.maxRuntimeMs,
      passedTests: s.passedTests,
      totalTests: s.totalTests,
      compileOutput: canSeeMatchCompileOutput({
        viewerId: viewer?.id ?? null,
        isManager,
        submissionUserId: s.userId,
        access,
      })
        ? s.compileOutput
        : null,
      submittedAt: s.submittedAt.toISOString(),
    })),
  };
}

/**
 * Authorize statement PDF download for a vault problem:
 * allowed for Problem Vault staff OR a solo player / frozen team roster member in a live/finished match assigned this problem.
 */
export async function canDownloadVaultStatement(
  vaultProblemId: string,
  user: { id: string; isAdmin?: boolean; isDeveloper?: boolean; isCommittee?: boolean; email?: string; cfHandle?: string | null } | null,
): Promise<boolean> {
  if (!user) return false;
  if (await canUsePolygonProblems(user)) return true;

  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(tournamentMatches)
    .innerJoin(tournamentProblems, eq(tournamentProblems.id, tournamentMatches.tournamentProblemId))
    .where(
      and(
        eq(tournamentProblems.vaultProblemId, vaultProblemId),
        inArray(tournamentMatches.status, ["live", "finished"]),
        sql`(
          (${tournamentMatches.teamAId} IS NULL AND ${tournamentMatches.playerAId} = ${user.id}::uuid)
          OR (${tournamentMatches.teamBId} IS NULL AND ${tournamentMatches.playerBId} = ${user.id}::uuid)
          OR EXISTS (
            SELECT 1 FROM tournament_players tp
            WHERE tp.tournament_id = ${tournamentMatches.tournamentId}
              AND (
                (${tournamentMatches.teamAId} IS NOT NULL AND tp.team_id = ${tournamentMatches.teamAId})
                OR (${tournamentMatches.teamBId} IS NOT NULL AND tp.team_id = ${tournamentMatches.teamBId})
              )
              AND (
                (cardinality(tp.roster_user_ids) > 0 AND ${user.id}::uuid = ANY(tp.roster_user_ids))
                OR (
                  cardinality(tp.roster_user_ids) = 0
                  AND EXISTS (
                    SELECT 1 FROM team_members tm
                    WHERE tm.team_id = tp.team_id AND tm.user_id = ${user.id}::uuid
                  )
                )
              )
          )
        )`,
      ),
    );
  return n > 0;
}
