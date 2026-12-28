import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/db";
import { readJsonObject, requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { createCustomDashboard, listAccessibleDashboards } from "@/lib/dashboards";
import { parseDateRange } from "@/lib/datasets";
import { getStarterDashboard } from "@/lib/starter-dashboards";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const auth = await requireApiStaffUser("analytics.view");
  if (!auth.ok) return auth.response;

  const list = await listAccessibleDashboards(auth.user);
  return NextResponse.json({ dashboards: list }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.dashboards");
  if (!auth.ok) return auth.response;
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Analytics database is not configured." }, { status: 503, headers: NO_STORE });
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const title = typeof body.title === "string" ? body.title : "";
  const description = typeof body.description === "string" ? body.description : undefined;
  const visibility = body.visibility === "shared" ? "shared" : "private";
  const defaultRange = parseDateRange(typeof body.defaultRange === "string" ? body.defaultRange : undefined);
  const rawCloneSlug =
    typeof body.cloneFromStarterSlug === "string" ? body.cloneFromStarterSlug.trim() : "";

  if (rawCloneSlug && !getStarterDashboard(rawCloneSlug)) {
    return NextResponse.json({ error: "Unknown starter dashboard template." }, { status: 400, headers: NO_STORE });
  }
  if (!title.trim() && !rawCloneSlug) {
    return NextResponse.json({ error: "Dashboard title is required." }, { status: 400, headers: NO_STORE });
  }

  const created = await createCustomDashboard(auth.user, {
    title,
    description,
    visibility,
    defaultRange,
    cloneFromStarterSlug: rawCloneSlug || undefined,
  });

  return NextResponse.json({ id: created.id, slug: created.slug }, { status: 201, headers: NO_STORE });
}
