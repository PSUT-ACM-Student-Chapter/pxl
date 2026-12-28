import { NextResponse } from "next/server";
import { readJsonObject, requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { claimRefreshCooldown } from "@/lib/query-cache";
import { runAnalyticsQuery } from "@/lib/query-runner";
import type { AnalyticsQueryEngine } from "@/lib/sql-guard";

const NO_STORE = { "Cache-Control": "no-store" };
const VALID_ENGINES = new Set<AnalyticsQueryEngine>([
  "hogql",
  "postgres_arena",
  "postgres_reviews",
  "postgres_ide",
]);

/** POST /api/lab/run — execute a staff Query Lab HogQL or allowlisted read-only Postgres query. */
export async function POST(request: Request) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.sql_lab");
  if (!auth.ok) return auth.response;

  if (!auth.user.access.featuresEnabled["analytics.sql_lab"]) {
    return NextResponse.json(
      { error: "Query Lab is currently disabled by chapter policy." },
      { status: 403, headers: NO_STORE },
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const engine = typeof body.engine === "string" && VALID_ENGINES.has(body.engine as AnalyticsQueryEngine)
    ? (body.engine as AnalyticsQueryEngine)
    : null;
  if (!engine) {
    return NextResponse.json({ error: "Select a valid query engine." }, { status: 400, headers: NO_STORE });
  }

  const query = typeof body.query === "string" ? body.query : "";
  if (!query.trim() || query.length > 8_000) {
    return NextResponse.json(
      { error: "Query text must be between 1 and 8,000 characters." },
      { status: 400, headers: NO_STORE },
    );
  }
  const bypassCache = body.bypassCache === true;

  // Check stricter 15s cache-bypass cooldown BEFORE claiming the 1.5s burst slot so a rejected
  // "Run Fresh" click doesn't block an immediate fallback "Run Query" click.
  if (bypassCache) {
    const cd = claimRefreshCooldown(`lab-bypass:${auth.user.userId}`, 15_000);
    if (!cd.allowed) {
      return NextResponse.json(
        { error: `Please wait ${cd.retryAfterSec}s before forcing another live cache bypass.` },
        { status: 429, headers: { ...NO_STORE, "Retry-After": String(cd.retryAfterSec) } },
      );
    }
  }

  const burst = claimRefreshCooldown(`lab-run:${auth.user.userId}`, 1_500);
  if (!burst.allowed) {
    return NextResponse.json(
      { error: `Slow down — retry in ${burst.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(burst.retryAfterSec) } },
    );
  }

  const result = await runAnalyticsQuery({
    engine,
    query,
    source: "lab",
    actor: { userId: auth.user.userId, handle: auth.user.handle },
    bypassCache,
    maxRows: 1_000,
  });

  return NextResponse.json({ result }, { headers: NO_STORE });
}
