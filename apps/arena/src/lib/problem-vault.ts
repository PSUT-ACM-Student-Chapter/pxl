import "server-only";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import {
  db,
  judgeJobs,
  problems,
  problemVault,
  problemVaultUsages,
  tournamentMatches,
  tournamentMatchSubmissions,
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
import { hasCapabilityByUserId } from "./policy";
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
import { canManageTournament } from "./tournaments";

export type VaultResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const MAX_TOURNAMENT_SOURCE_BYTES = 128 * 1024;
const TOURNAMENT_SUBMIT_COOLDOWN_MS = 5_000;

/** Restrict Problem Vault access strictly to staff problem/contest managers (never regular members). */
export async function canAccessProblemVault(
  user: { id: string; isAdmin: boolean; cfHandle?: string | null } | null,
): Promise<boolean> {
  if (!user) return false;
  const [icpcManage, icpcEdit, tourneyManage] = await Promise.all([
    hasCapabilityByUserId(user, "icpc.manage"),
    hasCapabilityByUserId(user, "icpc.problems.edit"),
    hasCapabilityByUserId(user, "tournaments.manage"),
  ]);
  return icpcManage || icpcEdit || tourneyManage;
}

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
  actor: { id: string; isAdmin: boolean },
): Promise<VaultResult> {
  const [row] = await db
    .select({ id: problemVault.id, createdBy: problemVault.createdBy, judgingMode: problemVault.judgingMode })
    .from(problemVault)
    .where(eq(problemVault.id, vaultId))
    .limit(1);
  if (!row) return { ok: false, error: "Problem not found." };
  const isManager =
    (await hasCapabilityByUserId(actor, "icpc.manage")) ||
    (await hasCapabilityByUserId(actor, "tournaments.manage"));
  if (!isManager && row.createdBy !== actor.id) {
    return { ok: false, error: "Only the problem uploader or a contest manager can delete this problem." };
  }
  if (row.judgingMode === "native") {
    const [attached] = await db
      .select({ id: tournamentProblems.id })
      .from(tournamentProblems)
      .where(eq(tournamentProblems.vaultProblemId, vaultId))
      .limit(1);
    if (attached) {
      return {
        ok: false,
        error: "Cannot delete a native Polygon problem while it is attached to a tournament bank.",
      };
    }
  }
  await db.delete(problemVault).where(eq(problemVault.id, vaultId));
  return { ok: true };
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
    if (match.playerAId !== input.userId && match.playerBId !== input.userId) {
      return { ok: false as const, error: "Only players in this match can submit solutions." };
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

/** Load match room view (problem details, players, live submissions) for native/manual tournament matches. */
export async function getTournamentMatchRoom(
  matchId: string,
  viewer?: { id: string; isManager: boolean } | null,
) {
  const [match] = await db.select().from(tournamentMatches).where(eq(tournamentMatches.id, matchId)).limit(1);
  if (!match) return null;

  const [[tournament], probRows, playerUsers, subs] = await Promise.all([
    db.select().from(tournaments).where(eq(tournaments.id, match.tournamentId)).limit(1),
    match.tournamentProblemId
      ? db.select().from(tournamentProblems).where(eq(tournamentProblems.id, match.tournamentProblemId)).limit(1)
      : Promise.resolve([]),
    (() => {
      const uids = [match.playerAId, match.playerBId, match.winnerId].filter((x): x is string => Boolean(x));
      if (!uids.length) return Promise.resolve([]);
      return db
        .select({ id: users.id, cfHandle: users.cfHandle, name: users.name })
        .from(users)
        .where(inArray(users.id, uids));
    })(),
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
  ]);

  if (!tournament) return null;
  const prob = probRows[0] ?? null;
  const vaultRows = prob?.vaultProblemId
    ? await db
        .select({ id: problemVault.id, samples: problemVault.samples, statementPdfHash: problemVault.statementPdfHash })
        .from(problemVault)
        .where(eq(problemVault.id, prob.vaultProblemId))
        .limit(1)
    : [];
  const vault = vaultRows[0] ?? null;

  const userById = new Map(playerUsers.map((u) => [u.id, u]));
  return {
    tournament,
    match,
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
    playerA: match.playerAId ? (userById.get(match.playerAId) ?? null) : null,
    playerB: match.playerBId ? (userById.get(match.playerBId) ?? null) : null,
    winner: match.winnerId ? (userById.get(match.winnerId) ?? null) : null,
    submissions: subs.map((s) => ({
      ...s,
      // Only expose compiler output to the submitting player or a tournament manager.
      compileOutput: viewer && (viewer.isManager || viewer.id === s.userId) ? s.compileOutput : null,
      handle: userById.get(s.userId)?.cfHandle ?? userById.get(s.userId)?.name ?? "Player",
    })),
  };
}

/** Lean 2-query polling snapshot for live match status & verdicts (redacts opponent compileOutput). */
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
    })
    .from(tournamentMatches)
    .where(and(eq(tournamentMatches.id, matchId), eq(tournamentMatches.tournamentId, tournamentId)))
    .limit(1);
  if (!match) return null;

  const isManager = viewer ? await canManageTournament(tournamentId, viewer) : false;
  const [subs, winnerRow] = await Promise.all([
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
    match.winnerId
      ? db
          .select({ cfHandle: users.cfHandle, name: users.name })
          .from(users)
          .where(eq(users.id, match.winnerId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
  ]);

  return {
    status: match.status,
    winnerId: match.winnerId,
    winnerHandle: winnerRow ? (winnerRow.cfHandle ?? winnerRow.name) : null,
    submissions: subs.map((s) => ({
      id: s.id,
      handle: s.cfHandle ?? s.name ?? "Player",
      language: s.language,
      verdict: s.verdict,
      maxRuntimeMs: s.maxRuntimeMs,
      passedTests: s.passedTests,
      totalTests: s.totalTests,
      compileOutput: viewer && (isManager || viewer.id === s.userId) ? s.compileOutput : null,
      submittedAt: s.submittedAt.toISOString(),
    })),
  };
}

/**
 * Authorize statement PDF download for a vault problem:
 * allowed for Problem Vault staff OR a player currently in a live/finished match assigned this problem.
 */
export async function canDownloadVaultStatement(
  vaultProblemId: string,
  user: { id: string; isAdmin: boolean; cfHandle?: string | null } | null,
): Promise<boolean> {
  if (!user) return false;
  if (await canAccessProblemVault(user)) return true;

  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(tournamentMatches)
    .innerJoin(tournamentProblems, eq(tournamentProblems.id, tournamentMatches.tournamentProblemId))
    .where(
      and(
        eq(tournamentProblems.vaultProblemId, vaultProblemId),
        inArray(tournamentMatches.status, ["live", "finished"]),
        sql`(${tournamentMatches.playerAId} = ${user.id}::uuid OR ${tournamentMatches.playerBId} = ${user.id}::uuid)`,
      ),
    );
  return n > 0;
}
