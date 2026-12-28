import { NextResponse } from "next/server";
import { readJsonObject, requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { getDashboardBySlug } from "@/lib/dashboards";
import {
  VIZ_TYPES,
  parseDateRange,
  sanitizeGlobalFilters,
  validateWidgetQuerySpec,
  type VizType,
} from "@/lib/datasets";
import { claimRefreshCooldown } from "@/lib/query-cache";
import { executeDashboardWidgets, executeWidget } from "@/lib/widget-executor";

const NO_STORE = { "Cache-Control": "no-store" };
const VALID_VIZ = new Set<string>(VIZ_TYPES.map((v) => v.id));

/**
 * POST /api/widgets/run
 * Executes either all widgets on a dashboard (`{ slug, range, filters, bypassCache }`)
 * or a single Visual Builder preview (`{ preview: { title, vizType, querySpec }, range, filters }`).
 */
export async function POST(request: Request) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.view");
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const range = parseDateRange(typeof body.range === "string" ? body.range : undefined);
  const filters = sanitizeGlobalFilters(
    body.filters && typeof body.filters === "object" && !Array.isArray(body.filters)
      ? (body.filters as Record<string, string | undefined>)
      : {},
  );
  const bypassCache = body.bypassCache === true;
  const actor = { userId: auth.user.userId, handle: auth.user.handle };
  const allowRawSql = auth.user.access.featuresEnabled["analytics.sql_lab"];

  if (typeof body.slug === "string" && body.slug.trim()) {
    const slug = body.slug.trim();
    if (bypassCache) {
      const cd = claimRefreshCooldown(`refresh:${auth.user.userId}:${slug}`, 15_000);
      if (!cd.allowed) {
        return NextResponse.json(
          { error: `Please wait ${cd.retryAfterSec}s before forcing another live refresh.` },
          { status: 429, headers: { ...NO_STORE, "Retry-After": String(cd.retryAfterSec) } },
        );
      }
    }

    const dashboard = await getDashboardBySlug(slug, auth.user);
    if (!dashboard) {
      return NextResponse.json({ error: "Dashboard not found." }, { status: 404, headers: NO_STORE });
    }
    const results = await executeDashboardWidgets(
      dashboard.widgets.map((w) => ({
        id: w.id,
        title: w.title,
        vizType: w.vizType,
        querySpec: w.querySpec,
      })),
      { range, filters, actor, bypassCache, allowRawSql },
    );
    return NextResponse.json({ results }, { headers: NO_STORE });
  }

  if (body.preview && typeof body.preview === "object" && !Array.isArray(body.preview)) {
    const p = body.preview as Record<string, unknown>;
    const vizType = typeof p.vizType === "string" && VALID_VIZ.has(p.vizType) ? (p.vizType as VizType) : "bar";
    const validated = validateWidgetQuerySpec(p.querySpec);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400, headers: NO_STORE });
    }
    if (validated.spec.kind === "raw") {
      return NextResponse.json(
        { error: "Raw queries must be previewed in the Query Lab." },
        { status: 403, headers: NO_STORE },
      );
    }
    const result = await executeWidget(
      {
        id: "preview",
        title: typeof p.title === "string" ? p.title.slice(0, 80) : "Preview",
        vizType,
        querySpec: validated.spec,
      },
      { range, filters, actor, bypassCache: false, allowRawSql },
    );
    return NextResponse.json({ result }, { headers: NO_STORE });
  }

  return NextResponse.json({ error: "Provide either dashboard slug or preview spec." }, { status: 400, headers: NO_STORE });
}
