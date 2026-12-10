"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  icpcContests,
  icpcProblems,
  icpcProblemSolutions,
  icpcTeamMembers,
  icpcTeams,
  users,
} from "@/db";
import type { IcpcBalloonRules } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import {
  encryptPasscode,
  getIcpcContestBySlug,
  hasIcpcPermission,
  hashPasscode,
  invalidateIcpcCache,
  loadFormResponsesForImport,
  readProblemZip,
  saveProblemPackageFiles,
  UUID_RE,
} from "@/lib/icpc";
import {
  analyzeTimeLimitImpact,
  evaluateModelSolutions,
  getDomjudgeClient,
  type TimeLimitImpactReport,
} from "@/lib/icpc-client";
import {
  parsePolygonContestOrProblemZip,
  patchCdpZip,
  type ParsedProblemPackage,
} from "@/lib/icpc-package";
import {
  assignLabSeats,
  extractTeamsFromFormResponses,
  generateContestShortCode,
  generateHumanPasscode,
  generateSequentialUsername,
  parseLabCapacities,
  parseTeamsCsv,
  slugifyTeamUsername,
  type ImportedTeamDraft,
} from "@/lib/icpc-rules";

export type ActionResult<T = undefined> =
  | { ok: true; message?: string; data?: T }
  | { ok: false; error: string };

const MAX_ZIP_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_IMPORT_TEAMS = 500;
const ALLOWED_LANGUAGES = new Set(["cpp", "java", "python"] as const);
const ALLOWED_VERDICTS = new Set(["AC", "TLE", "WA", "MLE", "RTE"] as const);

function cleanSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

// ---------------------------------------------------------------------------
// Contest CRUD & Live Controls
// ---------------------------------------------------------------------------

export async function createIcpcContestAction(formData: FormData): Promise<ActionResult<{ slug: string }>> {
  const user = await requireUser();
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "You need icpc.manage permission to create a contest." };
  }

  const title = String(formData.get("title") ?? "").trim();
  const slug = cleanSlug(String(formData.get("slug") ?? "") || title);
  const shortCode = generateContestShortCode(String(formData.get("shortCode") ?? "") || slug);
  const description = String(formData.get("description") ?? "").trim() || null;
  const domjudgeContestId = String(formData.get("domjudgeContestId") ?? "").trim() || null;
  const startsAtIso = String(formData.get("startsAtIso") ?? "").trim();
  const startsAtRaw = startsAtIso || String(formData.get("startsAt") ?? "").trim();
  const durationHours = Math.max(0.5, Math.min(24, Number.parseFloat(String(formData.get("durationHours") ?? "5")) || 5));
  const idePolicy = formData.get("idePolicy") === "open_ide" ? "open_ide" : "strict_ide";

  if (!title || !slug) return { ok: false, error: "Title and valid slug are required." };
  const startsAt = startsAtRaw ? new Date(startsAtRaw) : new Date(Date.now() + 3600_000);
  if (Number.isNaN(startsAt.getTime())) return { ok: false, error: "Invalid start time." };
  const endsAt = new Date(startsAt.getTime() + durationHours * 3600_000);

  try {
    await db.insert(icpcContests).values({
      slug,
      shortCode,
      title,
      description,
      domjudgeContestId,
      startsAt,
      endsAt,
      idePolicy,
      createdBy: user.id,
    });
    invalidateIcpcCache();
    revalidatePath("/icpc");
    return { ok: true, message: "Contest created.", data: { slug } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not create contest (slug or short code may already exist)." };
  }
}

export async function updateIcpcContestSettingsAction(
  slug: string,
  patch: {
    status?: "draft" | "scheduled" | "running" | "ended" | "archived";
    isFrozen?: boolean;
    idePolicy?: "strict_ide" | "open_ide";
    domjudgeContestId?: string | null;
    balloonRules?: IcpcBalloonRules;
  },
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  await db
    .update(icpcContests)
    .set({
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.isFrozen !== undefined ? { isFrozen: patch.isFrozen } : {}),
      ...(patch.idePolicy !== undefined ? { idePolicy: patch.idePolicy } : {}),
      ...(patch.domjudgeContestId !== undefined ? { domjudgeContestId: patch.domjudgeContestId } : {}),
      ...(patch.balloonRules !== undefined ? { balloonRules: patch.balloonRules } : {}),
      updatedAt: new Date(),
    })
    .where(eq(icpcContests.id, contest.id));

  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}/admin`);
  revalidatePath("/icpc");
  return { ok: true, message: "Contest settings updated." };
}

// ---------------------------------------------------------------------------
// Problems, Package Upload & Easy Mid-Contest Tweaks
// ---------------------------------------------------------------------------

const DEFAULT_BALLOON_PALETTE: Array<[string, string]> = [
  ["#EF4444", "Red"],
  ["#3B82F6", "Blue"],
  ["#10B981", "Green"],
  ["#F59E0B", "Amber"],
  ["#8B5CF6", "Purple"],
  ["#EC4899", "Pink"],
  ["#06B6D4", "Cyan"],
  ["#F97316", "Orange"],
  ["#84CC16", "Lime"],
  ["#6366F1", "Indigo"],
  ["#14B8A6", "Teal"],
  ["#E11D48", "Rose"],
];

async function persistNormalizedProblem(opts: {
  contestId: string;
  domjudgeContestId: string | null;
  userId: string;
  letter: string;
  balloonColor: string;
  balloonLabel: string;
  parsed: ParsedProblemPackage;
}) {
  const { contestId, domjudgeContestId, userId, letter, balloonColor, balloonLabel, parsed } = opts;

  const [existing] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.contestId, contestId), eq(icpcProblems.letter, letter)))
    .limit(1);

  let domjudgeProblemId = existing?.domjudgeProblemId ?? null;
  const dj = getDomjudgeClient();
  if (dj && domjudgeContestId) {
    const uploaded = await dj.uploadProblemZip(domjudgeContestId, parsed.cdpZip, {
      problemId: domjudgeProblemId ?? undefined,
      filename: `${letter}.zip`,
    });
    domjudgeProblemId = uploaded.problem_id;
  }

  const problemId = await db.transaction(async (tx) => {
    let id: string;
    if (existing) {
      id = existing.id;
      await tx
        .update(icpcProblems)
        .set({
          title: parsed.title,
          domjudgeProblemId,
          balloonColor: parsed.balloonColor || balloonColor,
          balloonLabel,
          timeLimitMs: parsed.timeLimitMs,
          memoryLimitMb: parsed.memoryLimitMb,
          samples: parsed.samples,
          statementVersion: parsed.statementPdf ? existing.statementVersion + 1 : existing.statementVersion,
          updatedAt: new Date(),
        })
        .where(eq(icpcProblems.id, id));
    } else {
      const [inserted] = await tx
        .insert(icpcProblems)
        .values({
          contestId,
          domjudgeProblemId,
          letter,
          title: parsed.title,
          balloonColor: parsed.balloonColor || balloonColor,
          balloonLabel,
          timeLimitMs: parsed.timeLimitMs,
          memoryLimitMb: parsed.memoryLimitMb,
          samples: parsed.samples,
        })
        .returning({ id: icpcProblems.id });
      id = inserted.id;
    }

    if (parsed.modelSolutions.length > 0) {
      await tx.delete(icpcProblemSolutions).where(eq(icpcProblemSolutions.problemId, id));
      await tx.insert(icpcProblemSolutions).values(
        parsed.modelSolutions.map((s) => ({
          problemId: id,
          name: s.name,
          language: s.language,
          sourceCode: s.sourceCode,
          expectedVerdict: s.expectedVerdict,
          createdBy: userId,
        })),
      );
    }

    return id;
  });

  const saved = await saveProblemPackageFiles(contestId, problemId, {
    cdpZip: parsed.cdpZip,
    statementPdf: parsed.statementPdf,
  });
  await db
    .update(icpcProblems)
    .set({
      packagePath: saved.packagePath,
      ...(saved.statementPath ? { statementPath: saved.statementPath } : {}),
    })
    .where(eq(icpcProblems.id, problemId));
}

export async function uploadIcpcProblemAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }

  const file = formData.get("zip");
  const letter = String(formData.get("letter") ?? "").trim().toUpperCase();
  const balloonColor = String(formData.get("balloonColor") ?? "#3B82F6").trim();
  const balloonLabel = String(formData.get("balloonLabel") ?? "Blue").trim();

  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Please attach a Polygon Linux or ICPC CDP .zip package." };
  }
  if (file.size > MAX_ZIP_BYTES) {
    return { ok: false, error: "Package exceeds the 50 MB upload limit. For huge contests, select individual problem .zip files together." };
  }
  if (!/^[A-Z]{1,2}$/.test(letter)) {
    return { ok: false, error: "Problem letter must be A–Z." };
  }

  try {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const bundle = parsePolygonContestOrProblemZip(rawBytes, `Problem ${letter}`);

    if (bundle.kind === "contest") {
      const imported: string[] = [];
      for (let i = 0; i < bundle.problems.length; i++) {
        const entry = bundle.problems[i];
        const [color, label] = DEFAULT_BALLOON_PALETTE[i % DEFAULT_BALLOON_PALETTE.length];
        await persistNormalizedProblem({
          contestId: contest.id,
          domjudgeContestId: contest.domjudgeContestId,
          userId: user.id,
          letter: entry.letter,
          balloonColor: color,
          balloonLabel: label,
          parsed: entry.pkg,
        });
        imported.push(entry.letter);
      }
      revalidatePath(`/icpc/${slug}/admin`);
      return {
        ok: true,
        message: `Imported ${imported.length} problems (${imported.join(", ")}) from Polygon contest package.`,
      };
    }

    const parsed = bundle.problem;
    await persistNormalizedProblem({
      contestId: contest.id,
      domjudgeContestId: contest.domjudgeContestId,
      userId: user.id,
      letter,
      balloonColor,
      balloonLabel,
      parsed,
    });

    revalidatePath(`/icpc/${slug}/admin`);
    return {
      ok: true,
      message: `Problem ${letter} (${parsed.title}) imported from ${parsed.format.toUpperCase()} package (${parsed.samples.length} samples, ${parsed.modelSolutions.length} model solutions).`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to parse problem package." };
  }
}

export async function tweakIcpcProblemAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }

  const problemId = String(formData.get("problemId") ?? "");
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found." };

  const title = String(formData.get("title") ?? problem.title).trim() || problem.title;
  const balloonColor = String(formData.get("balloonColor") ?? problem.balloonColor).trim() || problem.balloonColor;
  const balloonLabel = String(formData.get("balloonLabel") ?? problem.balloonLabel).trim() || problem.balloonLabel;
  const timeLimitMs = Math.max(100, Number.parseInt(String(formData.get("timeLimitMs") ?? problem.timeLimitMs), 10) || problem.timeLimitMs);
  const memoryLimitMb = Math.max(16, Number.parseInt(String(formData.get("memoryLimitMb") ?? problem.memoryLimitMb), 10) || problem.memoryLimitMb);

  const pdfFile = formData.get("statementPdf");
  if (pdfFile instanceof File && pdfFile.size > MAX_PDF_BYTES) {
    return { ok: false, error: "PDF statement exceeds the 20 MB limit." };
  }
  const newPdfBytes = pdfFile instanceof File && pdfFile.size > 0 ? new Uint8Array(await pdfFile.arrayBuffer()) : undefined;

  const testName = String(formData.get("testName") ?? "").trim();
  const testBucket = formData.get("testBucket") === "secret" ? "secret" : "sample";
  const testInput = String(formData.get("testInput") ?? "");
  const testOutput = String(formData.get("testOutput") ?? "");

  try {
    let nextSamples = problem.samples;
    let nextStatementVersion = problem.statementVersion;
    let nextStatementPath = problem.statementPath;

    const cachedZip = await readProblemZip(contest.id, problem.id);
    if (cachedZip) {
      const patched = patchCdpZip(cachedZip, {
        title,
        timeLimitMs,
        memoryLimitMb,
        balloonColor,
        statementPdf: newPdfBytes,
        ...(testName ? { upsertTest: { bucket: testBucket, name: testName, input: testInput, output: testOutput } } : {}),
      });
      nextSamples = patched.samples;
      const saved = await saveProblemPackageFiles(contest.id, problem.id, {
        cdpZip: patched.cdpZip,
        statementPdf: newPdfBytes ?? null,
      });
      if (newPdfBytes && saved.statementPath) {
        nextStatementVersion += 1;
        nextStatementPath = saved.statementPath;
      }

      const dj = getDomjudgeClient();
      if (dj && contest.domjudgeContestId) {
        await dj.uploadProblemZip(contest.domjudgeContestId, patched.cdpZip, {
          problemId: problem.domjudgeProblemId ?? undefined,
          filename: `${problem.letter}.zip`,
        });
      }
    } else {
      if (newPdfBytes) {
        const saved = await saveProblemPackageFiles(contest.id, problem.id, { statementPdf: newPdfBytes });
        if (saved.statementPath) {
          nextStatementVersion += 1;
          nextStatementPath = saved.statementPath;
        }
      }
      if (testName && testBucket === "sample") {
        const filtered = problem.samples.filter((s) => s.name !== testName);
        nextSamples = [...filtered, { name: testName, input: testInput, output: testOutput }].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      }
    }

    await db
      .update(icpcProblems)
      .set({
        title,
        balloonColor,
        balloonLabel,
        timeLimitMs,
        memoryLimitMb,
        samples: nextSamples,
        statementVersion: nextStatementVersion,
        statementPath: nextStatementPath,
        updatedAt: new Date(),
      })
      .where(eq(icpcProblems.id, problem.id));

    revalidatePath(`/icpc/${slug}/admin`);
    return { ok: true, message: `Updated Problem ${problem.letter}.` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to apply problem tweaks." };
  }
}

export async function previewTimeLimitImpactAction(
  slug: string,
  problemId: string,
  proposedTimeLimitMs: number,
): Promise<
  ActionResult<{
    teamImpact: TimeLimitImpactReport | null;
    modelCheck: ReturnType<typeof evaluateModelSolutions>;
  }>
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };
  if (!Number.isFinite(proposedTimeLimitMs) || proposedTimeLimitMs < 100) {
    return { ok: false, error: "Time limit must be at least 100 ms." };
  }

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found." };

  const solutions = await db
    .select()
    .from(icpcProblemSolutions)
    .where(eq(icpcProblemSolutions.problemId, problem.id));

  const modelCheck = evaluateModelSolutions(
    solutions.map((s) => ({
      id: s.id,
      name: s.name,
      expectedVerdict: s.expectedVerdict,
      actualVerdict: s.lastVerdict,
      maxRunTimeMs: s.lastMaxRuntimeMs,
    })),
    proposedTimeLimitMs,
  );

  let teamImpact: TimeLimitImpactReport | null = null;
  const dj = getDomjudgeClient();
  if (dj && contest.domjudgeContestId && problem.domjudgeProblemId) {
    try {
      const [subs, judgements] = await Promise.all([
        dj.listSubmissions(contest.domjudgeContestId),
        dj.listJudgements(contest.domjudgeContestId),
      ]);
      const probSubIds = new Set(subs.filter((s) => s.problem_id === problem.domjudgeProblemId).map((s) => s.id));
      const teamBySub = new Map(subs.map((s) => [s.id, s.team_id]));
      const relevant = judgements
        .filter((j) => probSubIds.has(j.submission_id))
        .map((j) => ({
          submissionId: j.submission_id,
          teamId: teamBySub.get(j.submission_id),
          judgementTypeId: j.judgement_type_id,
          maxRunTimeSec: j.max_run_time,
          valid: j.valid,
        }));
      teamImpact = analyzeTimeLimitImpact(relevant, proposedTimeLimitMs / 1000, {
        oldTimeLimitSec: problem.timeLimitMs / 1000,
      });
    } catch {
      teamImpact = null;
    }
  }

  return { ok: true, data: { teamImpact, modelCheck } };
}

export async function saveModelSolutionAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const problemId = String(formData.get("problemId") ?? "");
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  // Verify problem belongs to this contest (prevents cross-contest IDOR).
  const [problem] = await db
    .select({ id: icpcProblems.id })
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found in this contest." };

  const name = String(formData.get("name") ?? "").trim();
  const rawLang = String(formData.get("language") ?? "cpp").trim();
  const rawVerdict = String(formData.get("expectedVerdict") ?? "AC").trim();
  const sourceCode = String(formData.get("sourceCode") ?? "");

  if (!ALLOWED_LANGUAGES.has(rawLang as "cpp" | "java" | "python")) {
    return { ok: false, error: "Invalid language." };
  }
  if (!ALLOWED_VERDICTS.has(rawVerdict as "AC" | "TLE" | "WA" | "MLE" | "RTE")) {
    return { ok: false, error: "Invalid expected verdict." };
  }
  if (!name || !sourceCode.trim()) {
    return { ok: false, error: "Solution name and source code are required." };
  }

  await db.insert(icpcProblemSolutions).values({
    problemId: problem.id,
    name,
    language: rawLang as "cpp" | "java" | "python",
    expectedVerdict: rawVerdict as "AC" | "TLE" | "WA" | "MLE" | "RTE",
    sourceCode,
    createdBy: user.id,
  });

  revalidatePath(`/icpc/${slug}/admin`);
  return { ok: true, message: `Added model solution ${name} (${rawVerdict}).` };
}

// ---------------------------------------------------------------------------
// Team Automation: Forms Import, CSV/Bulk Generate, Walk-In & DOMjudge Sync
// ---------------------------------------------------------------------------

async function insertTeamDrafts(
  contestId: string,
  drafts: ImportedTeamDraft[],
  opts: { usernameMode: "slug" | "prefix"; prefix?: string; labSpecText?: string },
): Promise<{ createdCount: number; firstTeamId?: string }> {
  if (drafts.length > MAX_IMPORT_TEAMS) {
    throw new Error(`Cannot import more than ${MAX_IMPORT_TEAMS} teams at once.`);
  }

  const existingTeams = await db
    .select({ loginUsername: icpcTeams.loginUsername, lab: icpcTeams.lab, seat: icpcTeams.seat })
    .from(icpcTeams)
    .where(eq(icpcTeams.contestId, contestId));
  const taken = new Set(existingTeams.map((t) => t.loginUsername));
  const occupied = new Set(
    existingTeams.filter((t) => t.lab && t.seat).map((t) => `${t.lab}::${t.seat}`),
  );

  const labs = opts.labSpecText ? parseLabCapacities(opts.labSpecText) : [];
  const autoSeats = labs.length > 0 ? assignLabSeats(drafts.length, labs, "PC-", occupied) : [];

  // Look up existing Arena users by member emails in one batch query.
  const allEmails = Array.from(
    new Set(
      drafts
        .flatMap((d) => d.members.map((m) => m.email?.toLowerCase()))
        .filter((e): e is string => Boolean(e)),
    ),
  );
  const matchedUsers =
    allEmails.length > 0
      ? await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, allEmails))
      : [];
  const userIdByEmail = new Map(matchedUsers.map((u) => [u.email.toLowerCase(), u.id]));

  // Pre-compute usernames & async scrypt hashes before opening the DB transaction.
  let seq = existingTeams.length + 1;
  const prepared = await Promise.all(
    drafts.map(async (d, i) => {
      const loginUsername =
        opts.usernameMode === "slug"
          ? slugifyTeamUsername(d.name, taken)
          : generateSequentialUsername(opts.prefix || "team", seq++, taken);
      const passcode = generateHumanPasscode();
      const passcodeHash = await hashPasscode(passcode);
      const assigned = autoSeats[i];
      return {
        draft: d,
        row: {
          contestId,
          name: d.name,
          affiliation: d.affiliation,
          category: d.category,
          lab: d.lab ?? assigned?.lab ?? null,
          seat: d.seat ?? assigned?.seat ?? null,
          loginUsername,
          passcodeHash,
          passcodeEncrypted: encryptPasscode(passcode),
          sourceResponseId: d.sourceResponseId ?? null,
        },
      };
    }),
  );

  const firstTeamId = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(icpcTeams)
      .values(prepared.map((p) => p.row))
      .returning({ id: icpcTeams.id });

    const memberRows = inserted.flatMap((team, idx) =>
      prepared[idx].draft.members.map((m) => ({
        teamId: team.id,
        userId: m.email ? (userIdByEmail.get(m.email.toLowerCase()) ?? null) : null,
        displayName: m.displayName,
        email: m.email,
      })),
    );
    if (memberRows.length > 0) {
      await tx.insert(icpcTeamMembers).values(memberRows);
    }
    return inserted[0]?.id;
  });

  return { createdCount: drafts.length, firstTeamId };
}

export async function importTeamsFromFormAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const formId = String(formData.get("formId") ?? "").trim();
  const teamNameFieldId = String(formData.get("teamNameFieldId") ?? "").trim();
  const affiliationFieldId = String(formData.get("affiliationFieldId") ?? "").trim() || undefined;
  const categoryFieldId = String(formData.get("categoryFieldId") ?? "").trim() || undefined;
  const memberNameFieldIds = [
    String(formData.get("member1NameFieldId") ?? "").trim(),
    String(formData.get("member2NameFieldId") ?? "").trim(),
    String(formData.get("member3NameFieldId") ?? "").trim(),
  ].filter(Boolean);
  const memberEmailFieldIds = [
    String(formData.get("member1EmailFieldId") ?? "").trim(),
    String(formData.get("member2EmailFieldId") ?? "").trim(),
    String(formData.get("member3EmailFieldId") ?? "").trim(),
  ].filter(Boolean);

  const usernameMode = formData.get("usernameMode") === "prefix" ? "prefix" : "slug";
  const prefix = String(formData.get("prefix") ?? "team").trim();
  const labSpecText = String(formData.get("labSpecText") ?? "").trim();

  if (!formId || !UUID_RE.test(formId) || !teamNameFieldId) {
    return { ok: false, error: "Select a form and the Team Name field." };
  }

  try {
    const [responses, existing] = await Promise.all([
      loadFormResponsesForImport(formId),
      db.select({ sourceResponseId: icpcTeams.sourceResponseId }).from(icpcTeams).where(eq(icpcTeams.contestId, contest.id)),
    ]);
    const already = new Set(existing.map((e) => e.sourceResponseId).filter((x): x is string => Boolean(x)));

    const drafts = extractTeamsFromFormResponses(
      responses,
      { teamNameFieldId, affiliationFieldId, categoryFieldId, memberNameFieldIds, memberEmailFieldIds },
      already,
    );
    if (drafts.length === 0) {
      return { ok: true, message: "No new teams to import from this form." };
    }

    const { createdCount } = await insertTeamDrafts(contest.id, drafts, { usernameMode, prefix, labSpecText });
    await db.update(icpcContests).set({ sourceFormId: formId, updatedAt: new Date() }).where(eq(icpcContests.id, contest.id));
    revalidatePath(`/icpc/${slug}/admin`);
    return { ok: true, message: `Imported ${createdCount} new team(s) from form.` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Form import failed." };
  }
}

export async function importTeamsCsvAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const csvText = String(formData.get("csvText") ?? "");
  if (csvText.length > 512_000) {
    return { ok: false, error: "CSV payload is too large (max 512 KB)." };
  }
  const usernameMode = formData.get("usernameMode") === "prefix" ? "prefix" : "slug";
  const prefix = String(formData.get("prefix") ?? "team").trim();
  const labSpecText = String(formData.get("labSpecText") ?? "").trim();

  const drafts = parseTeamsCsv(csvText);
  if (drafts.length === 0) return { ok: false, error: "No valid teams found in CSV." };

  try {
    const { createdCount } = await insertTeamDrafts(contest.id, drafts, { usernameMode, prefix, labSpecText });
    revalidatePath(`/icpc/${slug}/admin`);
    return { ok: true, message: `Created ${createdCount} team(s) with credentials.` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "CSV import failed." };
  }
}

/** 1-click Walk-In team creation for unregistered students arriving on contest day. */
export async function createWalkInTeamAction(
  slug: string,
  formData: FormData,
): Promise<ActionResult<{ teamId: string; printUrl: string }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const name = String(formData.get("name") ?? "").trim() || `Walk-In ${Math.floor(Math.random() * 900 + 100)}`;
  const lab = String(formData.get("lab") ?? "").trim() || null;
  const seat = String(formData.get("seat") ?? "").trim() || null;
  const affiliation = String(formData.get("affiliation") ?? "").trim() || "PSUT";
  const usernameMode = formData.get("usernameMode") === "prefix" ? "prefix" : "slug";

  try {
    const { firstTeamId } = await insertTeamDrafts(
      contest.id,
      [{ name, affiliation, category: "official", lab, seat, members: [] }],
      { usernameMode, prefix: "walkin-" },
    );

    const dj = getDomjudgeClient();
    if (dj && contest.domjudgeContestId && firstTeamId) {
      try {
        const synced = await dj.upsertTeam(contest.domjudgeContestId, { name });
        await db.update(icpcTeams).set({ domjudgeTeamId: synced.id }).where(eq(icpcTeams.id, firstTeamId));
      } catch {
        // Non-fatal: admin can re-sync later
      }
    }

    revalidatePath(`/icpc/${slug}/admin`);
    return {
      ok: true,
      message: `Walk-in team "${name}" created.`,
      data: { teamId: firstTeamId!, printUrl: `/icpc/${slug}/print?team=${firstTeamId}&autoprint=1` },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not create walk-in team." };
  }
}

export async function updateTeamSeatAction(
  slug: string,
  teamId: string,
  lab: string | null,
  seat: string | null,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (
    !(await hasIcpcPermission(user, "icpc.manage", contest.id)) &&
    !(await hasIcpcPermission(user, "icpc.balloons.manage", contest.id))
  ) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(teamId)) return { ok: false, error: "Invalid team ID." };

  await db
    .update(icpcTeams)
    .set({ lab: lab?.trim() || null, seat: seat?.trim() || null })
    .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)));

  revalidatePath(`/icpc/${slug}/admin`);
  return { ok: true, message: "Seat updated." };
}

export async function syncTeamsToDomjudgeAction(slug: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return { ok: false, error: "DOMjudge is not configured or contest has no DOMjudge Contest ID." };
  }

  const teams = await db.select().from(icpcTeams).where(eq(icpcTeams.contestId, contest.id));
  const djContestId = contest.domjudgeContestId;
  const CONCURRENCY = 5;
  let synced = 0;
  let failed = 0;

  for (let i = 0; i < teams.length; i += CONCURRENCY) {
    const batch = teams.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (t) => {
        try {
          const res = await dj.upsertTeam(djContestId, {
            id: t.domjudgeTeamId ?? undefined,
            name: t.name,
            display_name: t.name,
          });
          if (res.id !== t.domjudgeTeamId) {
            await db.update(icpcTeams).set({ domjudgeTeamId: res.id }).where(eq(icpcTeams.id, t.id));
          }
          synced++;
        } catch {
          failed++;
        }
      }),
    );
  }

  revalidatePath(`/icpc/${slug}/admin`);
  if (failed > 0) {
    return { ok: false, error: `Synced ${synced} team(s), but ${failed} failed. Check DOMjudge connectivity and retry.` };
  }
  return { ok: true, message: `Synced ${synced} team(s) to DOMjudge.` };
}
