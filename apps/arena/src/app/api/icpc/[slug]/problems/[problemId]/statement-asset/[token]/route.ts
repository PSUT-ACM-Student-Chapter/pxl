import {
  getIcpcContestBySlug,
  getIcpcContestProblemsCached,
  readProblemStatementPdf,
  UUID_RE,
} from "@/lib/icpc";
import { areIcpcStatementsOpen } from "@/lib/icpc-rules";
import {
  buildPdfStreamResponse,
  verifyStatementPdfToken,
} from "@/lib/icpc-statement-token";

// Public unauthenticated signed CDN asset: allow wildcard CORS without `Vary: Origin`
// so Cloudflare Edge shares one cache object across Arena Hub and PXL IDE Cockpit.
const PUBLIC_CDN_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CDN_CORS });
}

/**
 * GET /api/icpc/[slug]/problems/[problemId]/statement-asset/[token]
 * Post-kickoff HMAC-signed CDN-cacheable PDF endpoint (#730).
 * - Strictly 403 before contest kickoff (`startsAt`) with `Cache-Control: no-store`.
 * - Verifies HMAC-SHA256 token bound to (contestId, problemId, statementVersion).
 * - Served with `Cache-Control: public, max-age=<remainingSec>, immutable` (capped to token exp, no `Vary: Cookie` / `Vary: Origin`).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; problemId: string; token: string }> },
) {
  const { slug, problemId, token } = await context.params;

  if (!UUID_RE.test(problemId)) {
    return new Response("Problem not found", {
      status: 404,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return new Response("Contest not found", {
      status: 404,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  // Strictly block pre-kickoff access even with a valid token so statements can never leak early.
  const contestStarted = areIcpcStatementsOpen(contest.status, contest.startsAt, contest.endsAt);
  if (!contestStarted) {
    return new Response("Statements unlock when the contest begins.", {
      status: 403,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const problems = await getIcpcContestProblemsCached(contest.id);
  const problem = problems.find((p) => p.id === problemId);
  if (!problem) {
    return new Response("Problem not found", {
      status: 404,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const verified = verifyStatementPdfToken(token, {
    contestId: contest.id,
    target: problem.id,
    version: String(problem.statementVersion),
    nowSec,
  });
  if (!verified.ok) {
    return new Response("Invalid or expired statement link.", {
      status: 403,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const remainingSec = Math.max(0, Math.min(21600, verified.payload.exp - nowSec));
  const cacheControl =
    remainingSec > 0 ? `public, max-age=${remainingSec}, immutable` : "no-store";
  const etag = `"icpc-cdn-${problem.id}-v${problem.statementVersion}"`;
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ...PUBLIC_CDN_CORS,
        ETag: etag,
        "Cache-Control": cacheControl,
      },
    });
  }

  const pdfBytes = await readProblemStatementPdf(contest.id, problem.id, problem.statementVersion);
  if (!pdfBytes) {
    return new Response("No PDF statement uploaded for this problem yet.", {
      status: 404,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const safeLetter = problem.letter.replace(/[^a-zA-Z0-9_-]/g, "") || "problem";
  return buildPdfStreamResponse(request, pdfBytes, {
    ...PUBLIC_CDN_CORS,
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="Problem-${safeLetter}.pdf"`,
    "Content-Security-Policy": "default-src 'none'; object-src 'self'; frame-ancestors 'self'",
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
    "Cache-Control": cacheControl,
  });
}
