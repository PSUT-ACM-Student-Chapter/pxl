import {
  getIcpcContestBySlug,
  getIcpcContestProblemsCached,
} from "@/lib/icpc";
import {
  computeProblemsetBookletVersion,
  getOrBuildContestProblemsetPdf,
} from "@/lib/icpc-problemset-booklet";
import { areIcpcStatementsOpen } from "@/lib/icpc-rules";
import {
  buildPdfStreamResponse,
  verifyStatementPdfToken,
} from "@/lib/icpc-statement-token";

const PUBLIC_CDN_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CDN_CORS });
}

/**
 * GET /api/icpc/[slug]/problemset-pdf/[token]
 * Post-kickoff HMAC-signed CDN-cacheable single merged Problemset PDF booklet (#730).
 * Lets 300 teams download all 13+ problem statements in 1 edge-cached HTTP request.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; token: string }> },
) {
  const { slug, token } = await context.params;

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return new Response("Contest not found", {
      status: 404,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const contestStarted = areIcpcStatementsOpen(contest.status, contest.startsAt, contest.endsAt);
  if (!contestStarted) {
    return new Response("Problemset booklet unlocks when the contest begins.", {
      status: 403,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const problems = await getIcpcContestProblemsCached(contest.id);
  if (problems.length === 0) {
    return new Response("No problems published for this contest yet.", {
      status: 404,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const versionSig = computeProblemsetBookletVersion(problems, contest);
  const verified = verifyStatementPdfToken(token, {
    contestId: contest.id,
    target: "booklet",
    version: versionSig,
    nowSec,
  });
  if (!verified.ok) {
    return new Response("Invalid or expired problemset booklet link.", {
      status: 403,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const remainingSec = Math.max(0, Math.min(21600, verified.payload.exp - nowSec));
  const cacheControl =
    remainingSec > 0 ? `public, max-age=${remainingSec}, immutable` : "no-store";
  const etag = `"icpc-booklet-${contest.id}-${versionSig}"`;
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

  const built = await getOrBuildContestProblemsetPdf(contest, problems);
  if (!built) {
    return new Response("Failed to build problemset booklet.", {
      status: 404,
      headers: { ...PUBLIC_CDN_CORS, "Cache-Control": "no-store" },
    });
  }

  const safeSlug = contest.slug.replace(/[^a-zA-Z0-9_-]/g, "-") || "contest";
  return buildPdfStreamResponse(request, built.bytes, {
    ...PUBLIC_CDN_CORS,
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="${safeSlug}-Problemset.pdf"`,
    "Content-Security-Policy": "default-src 'none'; object-src 'self'; frame-ancestors 'self'",
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
    "Cache-Control": cacheControl,
  });
}
