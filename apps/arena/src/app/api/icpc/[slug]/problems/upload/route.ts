import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, icpcProblems, icpcProblemSolutions } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, saveProblemPackageFiles } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { parsePolygonContestOrProblemZip, type ParsedProblemPackage } from "@/lib/icpc-package";

// Dedicated multipart upload endpoint for Polygon/CDP problem ZIPs and full Polygon contest ZIPs.
// Avoids Next.js Server Action body-size crashes (`error.tsx`) and always returns structured JSON.

const MAX_UPLOAD_BYTES = 95 * 1024 * 1024; // 95 MB (just under Cloudflare's 100 MB cap)
const NO_STORE = { "Cache-Control": "no-store" };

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

async function persistProblem(opts: {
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

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sign in required." }, { status: 401, headers: NO_STORE });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return NextResponse.json({ ok: false, error: "Contest not found." }, { status: 404, headers: NO_STORE });
  }
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return NextResponse.json(
      { ok: false, error: "You need icpc.problems.edit permission." },
      { status: 403, headers: NO_STORE },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Could not read multipart upload. File may be too large or incomplete." },
      { status: 400, headers: NO_STORE },
    );
  }

  const file = formData.get("zip");
  const letter = String(formData.get("letter") ?? "A").trim().toUpperCase();
  const balloonColor = String(formData.get("balloonColor") ?? "#3B82F6").trim();
  const balloonLabel = String(formData.get("balloonLabel") ?? "Blue").trim();

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { ok: false, error: "Please attach a Polygon Linux or ICPC CDP .zip package." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        ok: false,
        error: `File is ${(file.size / (1024 * 1024)).toFixed(1)} MB (max 95 MB per problem).`,
      },
      { status: 413, headers: NO_STORE },
    );
  }
  if (!/^[A-Z]{1,2}$/.test(letter)) {
    return NextResponse.json({ ok: false, error: "Problem letter must be A–Z." }, { status: 400, headers: NO_STORE });
  }

  try {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const bundle = parsePolygonContestOrProblemZip(rawBytes, `Problem ${letter}`);

    if (bundle.kind === "contest") {
      const imported: string[] = [];
      for (let i = 0; i < bundle.problems.length; i++) {
        const entry = bundle.problems[i];
        const [color, label] = DEFAULT_BALLOON_PALETTE[i % DEFAULT_BALLOON_PALETTE.length];
        await persistProblem({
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
      return NextResponse.json(
        {
          ok: true,
          message: `Imported ${imported.length} problems (${imported.join(", ")}) from Polygon contest package.`,
        },
        { headers: NO_STORE },
      );
    }

    const parsed = bundle.problem;
    await persistProblem({
      contestId: contest.id,
      domjudgeContestId: contest.domjudgeContestId,
      userId: user.id,
      letter,
      balloonColor,
      balloonLabel,
      parsed,
    });
    revalidatePath(`/icpc/${slug}/admin`);
    return NextResponse.json(
      {
        ok: true,
        message: `Problem ${letter} (${parsed.title}) imported from ${parsed.format.toUpperCase()} (${parsed.samples.length} samples, ${parsed.modelSolutions.length} solutions).`,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to parse problem package." },
      { status: 400, headers: NO_STORE },
    );
  }
}
