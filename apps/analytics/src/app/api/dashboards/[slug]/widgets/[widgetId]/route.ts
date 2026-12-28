import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/db";
import { readJsonObject, requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { deleteDashboardWidget, updateDashboardWidget } from "@/lib/dashboards";
import { VIZ_TYPES, validateWidgetQuerySpec, type VizType } from "@/lib/datasets";
import { validateHogQLQueryText, validateReadOnlyAnalyticsSql } from "@/lib/sql-guard";

const NO_STORE = { "Cache-Control": "no-store" };
const VALID_VIZ = new Set<string>(VIZ_TYPES.map((v) => v.id));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ slug: string; widgetId: string }> },
) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.dashboards");
  if (!auth.ok) return auth.response;
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Analytics database is not configured." }, { status: 503, headers: NO_STORE });
  }

  const { slug, widgetId } = await ctx.params;
  if (!UUID_RE.test(widgetId)) {
    return NextResponse.json({ error: "Invalid widget ID." }, { status: 400, headers: NO_STORE });
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  let querySpec = undefined;
  if (body.querySpec !== undefined) {
    const validated = validateWidgetQuerySpec(body.querySpec);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400, headers: NO_STORE });
    }
    if (validated.spec.kind === "raw") {
      const canSqlLab =
        (auth.user.access.isSuper || auth.user.access.capabilities.has("analytics.sql_lab")) &&
        auth.user.access.featuresEnabled["analytics.sql_lab"];
      if (!canSqlLab) {
        return NextResponse.json({ error: "Query Lab permission required for custom SQL widgets." }, { status: 403, headers: NO_STORE });
      }
      const queryCheck =
        validated.spec.engine === "hogql"
          ? validateHogQLQueryText(validated.spec.query)
          : validateReadOnlyAnalyticsSql(validated.spec.engine, validated.spec.query);
      if (!queryCheck.ok) {
        return NextResponse.json({ error: queryCheck.error }, { status: 400, headers: NO_STORE });
      }
    }
    querySpec = validated.spec;
  }

  const ok = await updateDashboardWidget(slug, widgetId, auth.user, {
    ...(typeof body.title === "string" ? { title: body.title } : {}),
    ...(typeof body.vizType === "string" && VALID_VIZ.has(body.vizType) ? { vizType: body.vizType as VizType } : {}),
    ...(body.span === 1 || body.span === 2 ? { span: body.span } : {}),
    ...(querySpec ? { querySpec } : {}),
    ...(typeof body.subtitle === "string" || body.subtitle === null ? { subtitle: body.subtitle } : {}),
    ...(body.move === "up" || body.move === "down" ? { move: body.move } : {}),
  });

  if (!ok) {
    return NextResponse.json({ error: "Widget not found or edit forbidden." }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

export async function DELETE(
  request: Request,
  ctx: { params: Promise<{ slug: string; widgetId: string }> },
) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.dashboards");
  if (!auth.ok) return auth.response;
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Analytics database is not configured." }, { status: 503, headers: NO_STORE });
  }

  const { slug, widgetId } = await ctx.params;
  if (!UUID_RE.test(widgetId)) {
    return NextResponse.json({ error: "Invalid widget ID." }, { status: 400, headers: NO_STORE });
  }

  const ok = await deleteDashboardWidget(slug, widgetId, auth.user);
  if (!ok) {
    return NextResponse.json({ error: "Widget not found or delete forbidden." }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
