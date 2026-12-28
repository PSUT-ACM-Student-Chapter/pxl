import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/db";
import { readJsonObject, requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { addDashboardWidget } from "@/lib/dashboards";
import { VIZ_TYPES, validateWidgetQuerySpec, type VizType } from "@/lib/datasets";
import { validateHogQLQueryText, validateReadOnlyAnalyticsSql } from "@/lib/sql-guard";

const NO_STORE = { "Cache-Control": "no-store" };
const VALID_VIZ = new Set<string>(VIZ_TYPES.map((v) => v.id));

export async function POST(request: Request, ctx: { params: Promise<{ slug: string }> }) {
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

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) {
    return NextResponse.json({ error: "Widget title is required." }, { status: 400, headers: NO_STORE });
  }

  const vizType = typeof body.vizType === "string" && VALID_VIZ.has(body.vizType) ? (body.vizType as VizType) : null;
  if (!vizType) {
    return NextResponse.json({ error: "Invalid visualization type." }, { status: 400, headers: NO_STORE });
  }

  const validated = validateWidgetQuerySpec(body.querySpec);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400, headers: NO_STORE });
  }

  // Raw SQL / HogQL widgets require explicit Query Lab capability + enabled feature flag.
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

  const span: 1 | 2 = body.span === 2 ? 2 : 1;
  const subtitle = typeof body.subtitle === "string" ? body.subtitle : undefined;
  const created = await addDashboardWidget(slug, auth.user, {
    title,
    vizType,
    span,
    querySpec: validated.spec,
    subtitle,
  });

  if ("error" in created) {
    return NextResponse.json({ error: created.error }, { status: created.status, headers: NO_STORE });
  }
  return NextResponse.json({ id: created.id }, { status: 201, headers: NO_STORE });
}
