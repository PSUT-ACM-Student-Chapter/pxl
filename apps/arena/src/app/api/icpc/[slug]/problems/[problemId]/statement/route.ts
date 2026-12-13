import { and, eq } from "drizzle-orm";
import { db, icpcProblems } from "@/db";
import { getIcpcContestBySlug, readProblemStatement, readProblemStatementPdf, UUID_RE } from "@/lib/icpc";
import { areIcpcStatementsOpen } from "@/lib/icpc-rules";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/problems/[problemId]/statement
 * Serves the cached PDF statement (default) or structured JSON statement (`?format=json`)
 * with versioned ETag (`private, no-cache` + `Vary: Origin, Authorization`).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; problemId: string }> },
) {
  const { slug, problemId } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "GET, OPTIONS");

  if (!UUID_RE.test(problemId)) {
    return new Response("Problem not found", { status: 404, headers: cors });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return new Response("Contest not found", { status: 404, headers: cors });

  const actor = await resolveIcpcApiActor(request, contest.id);
  const contestStarted = areIcpcStatementsOpen(contest.status, contest.startsAt, contest.endsAt);

  if (!actor) {
    return new Response("Sign in with a registered team to view problem statements.", { status: 401, headers: cors });
  }
  if (!actor.isStaff && !contestStarted) {
    return new Response("Statements unlock when the contest begins.", { status: 403, headers: cors });
  }

  const [problem] = await db
    .select({ id: icpcProblems.id, letter: icpcProblems.letter, statementVersion: icpcProblems.statementVersion })
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return new Response("Problem not found", { status: 404, headers: cors });

  const format = new URL(request.url).searchParams.get("format");
  const vary = "Origin, Authorization";

  if (format === "json") {
    const etag = `"icpc-json-${problem.id}-v${problem.statementVersion}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: { ...cors, ETag: etag, Vary: vary } });
    }
    const statement = await readProblemStatement(contest.id, problem.id);
    if (!statement) {
      return Response.json(
        { ok: false, error: "No structured text statement available for this problem." },
        { status: 404, headers: { ...cors, Vary: vary, "Cache-Control": "private, no-cache" } },
      );
    }
    return Response.json(
      { ok: true, statement },
      {
        status: 200,
        headers: {
          ...cors,
          ETag: etag,
          Vary: vary,
          "Cache-Control": "private, no-cache",
        },
      },
    );
  }

  const etag = `"icpc-${problem.id}-v${problem.statementVersion}"`;
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: { ...cors, ETag: etag, Vary: vary } });
  }

  const pdfBytes = await readProblemStatementPdf(contest.id, problem.id);
  if (!pdfBytes) {
    return new Response("No PDF statement uploaded for this problem yet.", { status: 404, headers: cors });
  }

  return new Response(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      ...cors,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="Problem-${problem.letter}.pdf"`,
      ETag: etag,
      Vary: vary,
      "Cache-Control": "private, no-cache",
    },
  });
}
