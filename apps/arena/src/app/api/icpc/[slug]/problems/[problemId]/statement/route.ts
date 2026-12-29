import {
  getIcpcContestBySlug,
  getIcpcContestProblemsCached,
  readProblemStatement,
  readProblemStatementPdf,
  UUID_RE,
} from "@/lib/icpc";
import { areIcpcStatementsOpen } from "@/lib/icpc-rules";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { buildPdfStreamResponse } from "@/lib/icpc-statement-token";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/problems/[problemId]/statement
 * Serves the cached PDF statement (default) or structured JSON statement (`?format=json`)
 * with versioned ETag (`Vary: Origin, Authorization`). Version-pinned `?v=<n>` requests
 * get `private, max-age=300` so browsers skip redundant revalidations during kickoff bursts.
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

  const problems = await getIcpcContestProblemsCached(contest.id);
  const problem = problems.find((p) => p.id === problemId);
  if (!problem) return new Response("Problem not found", { status: 404, headers: cors });

  const url = new URL(request.url);
  const format = url.searchParams.get("format");
  const versionParam = url.searchParams.get("v");
  const isVersionPinned = versionParam === String(problem.statementVersion);
  // Never allow browser HTTP caching of unreleased statements before contest kickoff (e.g. staff preview on shared PCs).
  // Version-pinned `?v=<n>` URLs change whenever a statement is edited, so they are safely immutable for the full contest window.
  const cacheControl = !contestStarted
    ? "private, no-store"
    : isVersionPinned
      ? "private, max-age=21600, immutable"
      : "private, no-cache";
  const vary = "Origin, Authorization, Cookie";

  if (format === "json") {
    const etag = `"icpc-json-${problem.id}-v${problem.statementVersion}"`;
    if (contestStarted && request.headers.get("if-none-match") === etag) {
      return new Response(null, {
        status: 304,
        headers: { ...cors, ETag: etag, Vary: vary, "Cache-Control": cacheControl },
      });
    }
    const statement = await readProblemStatement(contest.id, problem.id, problem.statementVersion);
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
          "Cache-Control": cacheControl,
        },
      },
    );
  }

  const etag = `"icpc-${problem.id}-v${problem.statementVersion}"`;
  if (contestStarted && request.headers.get("if-none-match") === etag) {
    return new Response(null, {
      status: 304,
      headers: { ...cors, ETag: etag, Vary: vary, "Cache-Control": cacheControl },
    });
  }

  const pdfBytes = await readProblemStatementPdf(contest.id, problem.id, problem.statementVersion);
  if (!pdfBytes) {
    return new Response("No PDF statement uploaded for this problem yet.", { status: 404, headers: cors });
  }

  const safeLetter = problem.letter.replace(/[^a-zA-Z0-9_-]/g, "") || "problem";
  return buildPdfStreamResponse(request, pdfBytes, {
    ...cors,
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="Problem-${safeLetter}.pdf"`,
    "Content-Security-Policy": "default-src 'none'; object-src 'self'; frame-ancestors 'self'",
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
    Vary: vary,
    "Cache-Control": cacheControl,
  });
}
