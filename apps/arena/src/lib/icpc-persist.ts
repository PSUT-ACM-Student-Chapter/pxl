import "server-only";
import { readFile, stat } from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, icpcProblems, icpcProblemSolutions } from "@/db";
import { MAX_CAS_INGEST_ZIP_BYTES } from "@/lib/cas";
import { saveProblemPackageFiles } from "@/lib/icpc";
import { DomjudgeApiError, getDomjudgeClient } from "@/lib/icpc-client";
import { ingestProblemZipRevision } from "@/lib/icpc-native-judge";
import {
  parsePolygonContestOrProblemZip,
  patchCdpZip,
  type ParsedProblemPackage,
  type ParsedProblemPackageFile,
} from "@/lib/icpc-package";

export const VALID_PROBLEM_LETTER_RE = /^[A-Z][A-Z0-9]?$/;

export const DEFAULT_BALLOON_PALETTE: Array<[string, string]> = [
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

/**
 * Fail-closed same-origin check for cookie-authenticated POST Route Handlers.
 * Requires either `Sec-Fetch-Site: same-origin` or a matching `Origin`/`Referer` host.
 */
export function isSameOriginPost(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite) {
    if (secFetchSite !== "same-origin") return false;
  }

  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "")
    .split(",")[0]
    .trim();
  const origin = request.headers.get("origin");
  if (origin) {
    if (!host) return false;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  if (secFetchSite === "same-origin") return true;

  const referer = request.headers.get("referer");
  if (referer && host) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Compute a DOMjudge-safe `externalid` basename (`<contestId>-<letter>` on create,
 * or sanitized `existingDomjudgeProblemId` on update so DOMjudge's externalid match check passes).
 */
export function domjudgeProblemExternalId(
  domjudgeContestId: string,
  letter: string,
  existingDomjudgeProblemId?: string | null,
): string {
  const existingClean = existingDomjudgeProblemId?.replace(/[^a-zA-Z0-9-_]/g, "") ?? "";
  if (existingClean) return existingClean;
  const safeContest = domjudgeContestId.replace(/[^a-zA-Z0-9-_]/g, "") || "c";
  const safeLetter = letter.replace(/[^a-zA-Z0-9-_]/g, "") || "A";
  return `${safeContest}-${safeLetter}`;
}

/**
 * Format a `DomjudgeApiError` safely for UI display without leaking raw HTML or 5xx stack traces.
 */
export function formatDomjudgeError(err: DomjudgeApiError, contextSuffix = ""): string {
  if (err.status >= 500) {
    return `DOMjudge returned HTTP ${err.status} while uploading the problem${contextSuffix}.`;
  }
  let detail = "";
  const trimmed = err.body.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { message?: unknown };
      if (typeof parsed.message === "string") {
        detail = parsed.message.replace(/\s+/g, " ").trim().slice(0, 180);
      }
    } catch {
      // ignore non-JSON body
    }
  } else if (trimmed && !trimmed.startsWith("<")) {
    detail = trimmed.replace(/\s+/g, " ").slice(0, 180);
  }
  return detail
    ? `DOMjudge rejected the package (HTTP ${err.status})${contextSuffix}: ${detail}`
    : `DOMjudge returned HTTP ${err.status} while uploading the problem${contextSuffix}.`;
}

async function upsertIcpcProblemRow(opts: {
  contestId: string;
  userId: string;
  letter: string;
  existing: typeof icpcProblems.$inferSelect | undefined;
  domjudgeProblemId: string | null;
  effectiveColor: string;
  balloonLabel: string;
  hasStatementPdf: boolean;
  parsed: Pick<
    ParsedProblemPackage,
    "title" | "timeLimitMs" | "memoryLimitMb" | "samples" | "modelSolutions"
  >;
}): Promise<string> {
  const { contestId, userId, letter, existing, domjudgeProblemId, effectiveColor, balloonLabel, hasStatementPdf, parsed } = opts;

  return db.transaction(async (tx) => {
    let id: string;
    if (existing) {
      id = existing.id;
      await tx
        .update(icpcProblems)
        .set({
          title: parsed.title,
          domjudgeProblemId,
          balloonColor: effectiveColor,
          balloonLabel: existing.balloonLabel || balloonLabel,
          timeLimitMs: parsed.timeLimitMs,
          memoryLimitMb: parsed.memoryLimitMb,
          samples: parsed.samples,
          statementVersion: hasStatementPdf ? existing.statementVersion + 1 : existing.statementVersion,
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
          balloonColor: effectiveColor,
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
}

/**
 * Upserts a normalized problem package into DOMjudge, Postgres, and local package cache.
 * Preserves `domjudgeProblemId` on updates and increments `statementVersion` when a PDF is present.
 */
export async function persistIcpcProblem(opts: {
  contestId: string;
  domjudgeContestId: string | null;
  userId: string;
  letter: string;
  balloonColor: string;
  balloonLabel: string;
  parsed: ParsedProblemPackage;
  /** True when `parsed.cdpZip` was already built with `shortName: letter` and `balloonColor`. */
  cdpNormalized?: boolean;
}): Promise<{ problemId: string; updated: boolean }> {
  const { contestId, domjudgeContestId, userId, letter, balloonColor, balloonLabel, parsed, cdpNormalized } = opts;

  const [existing] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.contestId, contestId), eq(icpcProblems.letter, letter)))
    .limit(1);

  let domjudgeProblemId = existing?.domjudgeProblemId ?? null;
  const effectiveColor = parsed.balloonColor || existing?.balloonColor || balloonColor;
  const normalizedCdpZip =
    cdpNormalized && effectiveColor === parsed.balloonColor
      ? parsed.cdpZip
      : patchCdpZip(parsed.cdpZip, {
          shortName: letter,
          balloonColor: effectiveColor,
        }).cdpZip;

  const dj = getDomjudgeClient();
  if (dj && domjudgeContestId) {
    const externalId = domjudgeProblemExternalId(domjudgeContestId, letter, domjudgeProblemId);
    const uploaded = await dj.uploadProblemZip(domjudgeContestId, normalizedCdpZip, {
      problemId: domjudgeProblemId ?? undefined,
      filename: `${externalId}.zip`,
    });
    domjudgeProblemId = uploaded.problem_id;
  }

  const problemId = await upsertIcpcProblemRow({
    contestId,
    userId,
    letter,
    existing,
    domjudgeProblemId,
    effectiveColor,
    balloonLabel,
    hasStatementPdf: Boolean(parsed.statementPdf),
    parsed,
  });

  const saved = await saveProblemPackageFiles(contestId, problemId, {
    cdpZip: normalizedCdpZip,
    statementPdf: parsed.statementPdf,
    statement: parsed.statement,
  });
  await db
    .update(icpcProblems)
    .set({
      packagePath: saved.packagePath,
      ...(saved.statementPath ? { statementPath: saved.statementPath } : {}),
    })
    .where(eq(icpcProblems.id, problemId));

  await ingestProblemZipRevision({
    contestId,
    problemId,
    zipBytes: normalizedCdpZip,
    timeLimitMs: parsed.timeLimitMs,
    memoryLimitMb: parsed.memoryLimitMb,
    userId,
  }).catch((err) => {
    console.warn("[icpc] CAS Merkle ingest skipped for problem", problemId, err);
  });

  return { problemId, updated: Boolean(existing) };
}

/**
 * Low-RAM disk-backed variant of `persistIcpcProblem`: streams `parsed.cdpZipPath` directly to
 * DOMjudge via `openAsBlob`, upserts DB rows, and atomically moves CDP & PDF files into storage.
 */
export async function persistIcpcProblemFromFile(opts: {
  contestId: string;
  domjudgeContestId: string | null;
  userId: string;
  letter: string;
  balloonColor: string;
  balloonLabel: string;
  parsed: ParsedProblemPackageFile;
  signal?: AbortSignal;
  onStage?: (stage: "syncing_domjudge" | "saving") => void;
}): Promise<{ problemId: string; updated: boolean }> {
  const { contestId, domjudgeContestId, userId, letter, balloonColor, balloonLabel, parsed, signal, onStage } = opts;

  const [existing] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.contestId, contestId), eq(icpcProblems.letter, letter)))
    .limit(1);

  let domjudgeProblemId = existing?.domjudgeProblemId ?? null;
  const effectiveColor = parsed.balloonColor || existing?.balloonColor || balloonColor;

  const dj = getDomjudgeClient();
  if (dj && domjudgeContestId) {
    onStage?.("syncing_domjudge");
    const externalId = domjudgeProblemExternalId(domjudgeContestId, letter, domjudgeProblemId);
    const uploaded = await dj.uploadProblemZipFile(domjudgeContestId, parsed.cdpZipPath, {
      problemId: domjudgeProblemId ?? undefined,
      filename: `${externalId}.zip`,
      signal,
    });
    domjudgeProblemId = uploaded.problem_id;
  }

  onStage?.("saving");
  const problemId = await upsertIcpcProblemRow({
    contestId,
    userId,
    letter,
    existing,
    domjudgeProblemId,
    effectiveColor,
    balloonLabel,
    hasStatementPdf: parsed.hasStatementPdf,
    parsed,
  });

  const saved = await saveProblemPackageFiles(contestId, problemId, {
    cdpZipPath: parsed.cdpZipPath,
    statementPdf: parsed.statementPdf,
    statementPdfPath: parsed.statementPdfPath,
    statement: parsed.statement,
  });
  await db
    .update(icpcProblems)
    .set({
      packagePath: saved.packagePath,
      ...(saved.statementPath ? { statementPath: saved.statementPath } : {}),
    })
    .where(eq(icpcProblems.id, problemId));

  if (saved.packagePath) {
    await stat(saved.packagePath)
      .then(async (st) => {
        if (st.size > MAX_CAS_INGEST_ZIP_BYTES) {
          console.warn(
            `[icpc] Skipping in-memory CAS ingest for oversized package (${st.size} bytes) on problem`,
            problemId,
          );
          return;
        }
        const zipBytes = await readFile(saved.packagePath!);
        await ingestProblemZipRevision({
          contestId,
          problemId,
          zipBytes,
          timeLimitMs: parsed.timeLimitMs,
          memoryLimitMb: parsed.memoryLimitMb,
          userId,
        });
      })
      .catch((err) => {
        console.warn("[icpc] CAS Merkle ingest skipped for problem", problemId, err);
      });
  }

  return { problemId, updated: Boolean(existing) };
}

/**
 * Shared parse + persist + revalidate flow for single-shot and chunked ZIP upload routes.
 */
export async function importProblemArchive(opts: {
  slug: string;
  contestId: string;
  domjudgeContestId: string | null;
  userId: string;
  rawBytes: Uint8Array;
  letter: string;
  balloonColor: string;
  balloonLabel: string;
  sourceLabel?: string;
}): Promise<{ ok: true; status: 200; message: string } | { ok: false; status: 400 | 422 | 502; error: string }> {
  const { slug, contestId, domjudgeContestId, userId, rawBytes, letter, balloonColor, balloonLabel, sourceLabel } =
    opts;

  let bundle;
  try {
    bundle = parsePolygonContestOrProblemZip(rawBytes, `Problem ${letter}`, {
      shortName: letter,
      balloonColor,
    });
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: err instanceof Error ? err.message : "Invalid problem ZIP package.",
    };
  }

  const imported: string[] = [];
  try {
    if (bundle.kind === "contest") {
      for (let i = 0; i < bundle.problems.length; i++) {
        const entry = bundle.problems[i];
        const [color, label] = DEFAULT_BALLOON_PALETTE[i % DEFAULT_BALLOON_PALETTE.length];
        await persistIcpcProblem({
          contestId,
          domjudgeContestId,
          userId,
          letter: entry.letter,
          balloonColor: color,
          balloonLabel: label,
          parsed: entry.pkg,
        });
        imported.push(entry.letter);
      }
      return {
        ok: true,
        status: 200,
        message: `Imported ${imported.length} problems (${imported.join(", ")}) from ${sourceLabel ?? "Polygon contest package"}.`,
      };
    }

    const parsed = bundle.problem;
    const { updated } = await persistIcpcProblem({
      contestId,
      domjudgeContestId,
      userId,
      letter,
      balloonColor,
      balloonLabel,
      parsed,
      cdpNormalized: true,
    });
    imported.push(letter);
    return {
      ok: true,
      status: 200,
      message: `Problem ${letter} (${parsed.title}) ${updated ? "updated" : "imported"} from ${parsed.format.toUpperCase()} (${parsed.samples.length} samples, ${parsed.modelSolutions.length} solutions).`,
    };
  } catch (err) {
    console.error("[icpc] problem archive persistence failed:", err);
    const partial = imported.length > 0 ? ` (already imported: ${imported.join(", ")})` : "";
    if (err instanceof DomjudgeApiError) {
      return {
        ok: false,
        status: err.status >= 400 && err.status < 500 ? 422 : 502,
        error: formatDomjudgeError(err, partial),
      };
    }
    return {
      ok: false,
      status: 502,
      error: `Failed to save or sync problem to DOMjudge${partial}.`,
    };
  } finally {
    if (imported.length > 0) {
      revalidatePath(`/icpc/${slug}/admin`, "layout");
    }
  }
}
