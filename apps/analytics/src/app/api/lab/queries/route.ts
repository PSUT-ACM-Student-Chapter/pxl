import { NextResponse } from "next/server";
import { readJsonObject, requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { createSavedQuery, listSavedQueries } from "@/lib/query-lab";
import type { AnalyticsQueryEngine } from "@/lib/sql-guard";

const NO_STORE = { "Cache-Control": "no-store" };
const VALID_ENGINES = new Set<AnalyticsQueryEngine>([
  "hogql",
  "postgres_arena",
  "postgres_reviews",
  "postgres_ide",
]);

export async function GET() {
  const auth = await requireApiStaffUser("analytics.sql_lab");
  if (!auth.ok) return auth.response;

  if (!auth.user.access.featuresEnabled["analytics.sql_lab"]) {
    return NextResponse.json(
      { error: "Query Lab is currently disabled by chapter policy." },
      { status: 403, headers: NO_STORE },
    );
  }

  const queries = await listSavedQueries(auth.user);
  return NextResponse.json({ queries }, { headers: NO_STORE });
}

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
    return NextResponse.json({ error: "Unsupported query engine." }, { status: 400, headers: NO_STORE });
  }

  const created = await createSavedQuery(auth.user, {
    title: typeof body.title === "string" ? body.title : "",
    description: typeof body.description === "string" ? body.description : undefined,
    engine,
    queryText: typeof body.queryText === "string" ? body.queryText : "",
    visibility: body.visibility === "shared" ? "shared" : "private",
  });

  if ("error" in created) {
    return NextResponse.json({ error: created.error }, { status: created.status, headers: NO_STORE });
  }
  return NextResponse.json({ id: created.id }, { status: 201, headers: NO_STORE });
}
