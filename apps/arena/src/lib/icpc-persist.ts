import "server-only";
import { and, eq } from "drizzle-orm";
import { db, icpcProblems, icpcProblemSolutions } from "@/db";
import { saveProblemPackageFiles } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import type { ParsedProblemPackage } from "@/lib/icpc-package";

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

/** Verifies same-origin for cookie-authenticated POST Route Handlers. */
export function isSameOriginPost(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }
  const origin = request.headers.get("origin");
  if (origin) {
    const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "")
      .split(",")[0]
      .trim();
    try {
      if (host && new URL(origin).host !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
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
