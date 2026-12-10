import "server-only";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, icpcProblems, icpcProblemSolutions } from "@/db";
import { saveProblemPackageFiles } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { parsePolygonContestOrProblemZip, type ParsedProblemPackage } from "@/lib/icpc-package";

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
}): Promise<{ problemId: string; updated: boolean }> {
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
          balloonColor: parsed.balloonColor || existing.balloonColor || balloonColor,
          balloonLabel: existing.balloonLabel || balloonLabel,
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
}): Promise<{ ok: true; status: 200; message: string } | { ok: false; status: 400 | 502; error: string }> {
  const { slug, contestId, domjudgeContestId, userId, rawBytes, letter, balloonColor, balloonLabel, sourceLabel } =
    opts;

  let bundle;
  try {
    bundle = parsePolygonContestOrProblemZip(rawBytes, `Problem ${letter}`);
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
    return {
      ok: false,
      status: 502,
      error: `Failed to save or sync problem to DOMjudge${partial}.`,
    };
  } finally {
    if (imported.length > 0) {
      revalidatePath(`/icpc/${slug}/admin`);
    }
  }
}
