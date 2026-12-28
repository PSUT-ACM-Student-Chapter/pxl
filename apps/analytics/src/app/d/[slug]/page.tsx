import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DashboardViewClient } from "@/components/dashboards/DashboardViewClient";
import { requireAnalyticsUser } from "@/lib/auth";
import { getDashboardBySlug } from "@/lib/dashboards";
import { parseDateRange, sanitizeGlobalFilters } from "@/lib/datasets";
import { executeDashboardWidgets } from "@/lib/widget-executor";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return { title: slug.replace(/^starter-/, "").replace(/-/g, " ") };
}

export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ range?: string; app?: string; ratingTier?: string }>;
}) {
  const user = await requireAnalyticsUser("analytics.view");
  const { slug } = await params;
  const query = await searchParams;

  const dashboard = await getDashboardBySlug(slug, user);
  if (!dashboard) {
    notFound();
  }

  const range = query.range ? parseDateRange(query.range) : dashboard.defaultRange;
  const filters = sanitizeGlobalFilters({ app: query.app, ratingTier: query.ratingTier });

  const initialResults = await executeDashboardWidgets(
    dashboard.widgets.map((w) => ({
      id: w.id,
      title: w.title,
      vizType: w.vizType,
      querySpec: w.querySpec,
    })),
    {
      range,
      filters,
      actor: { userId: user.userId, handle: user.handle },
      allowRawSql: user.access.featuresEnabled["analytics.sql_lab"],
    },
  );

  const canCreateDashboards = user.access.isSuper || user.access.capabilities.has("analytics.dashboards");
  const canConfigureDigest = dashboard.canEdit && user.access.featuresEnabled["analytics.digests"];

  return (
    <DashboardViewClient
      dashboard={dashboard}
      initialRange={range}
      initialFilters={filters}
      initialResults={initialResults}
      canCreateDashboards={canCreateDashboards}
      canConfigureDigest={canConfigureDigest}
    />
  );
}
