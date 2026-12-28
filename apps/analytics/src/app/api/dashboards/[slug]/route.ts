import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/db";
import { readJsonObject, requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { deleteCustomDashboard, updateCustomDashboard } from "@/lib/dashboards";
import { parseDateRange } from "@/lib/datasets";

const NO_STORE = { "Cache-Control": "no-store" };

export async function PATCH(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.dashboards");
  if (!auth.ok) return auth.response;
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Analytics database is not configured." }, { status: 503, headers: NO_STORE });
  }

  const { slug } = await ctx.params;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const ok = await updateCustomDashboard(slug, auth.user, {
    ...(typeof body.title === "string" ? { title: body.title } : {}),
    ...(typeof body.description === "string" || body.description === null
      ? { description: body.description }
      : {}),
    ...(body.visibility === "private" || body.visibility === "shared" ? { visibility: body.visibility } : {}),
    ...(typeof body.defaultRange === "string" ? { defaultRange: parseDateRange(body.defaultRange) } : {}),
  });

  if (!ok) {
    return NextResponse.json({ error: "Dashboard not found or edit forbidden." }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.dashboards");
  if (!auth.ok) return auth.response;
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Analytics database is not configured." }, { status: 503, headers: NO_STORE });
  }

  const { slug } = await ctx.params;
  const ok = await deleteCustomDashboard(slug, auth.user);
  if (!ok) {
    return NextResponse.json({ error: "Dashboard not found or delete forbidden." }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
