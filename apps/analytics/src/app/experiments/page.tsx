import type { Metadata } from "next";
import Link from "next/link";
import { EXPERIMENT_CATALOG } from "@pxl/experiments";
import { WidgetCard } from "@/components/charts/WidgetCard";
import { requireAnalyticsUser } from "@/lib/auth";
import { DATE_RANGES, parseDateRange } from "@/lib/datasets";
import { arenaPublicUrl } from "@/lib/sso";
import { executeDashboardWidgets } from "@/lib/widget-executor";

export const metadata: Metadata = {
  title: "Experiments",
};

export default async function ExperimentsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const user = await requireAnalyticsUser("analytics.view");
  const params = await searchParams;
  const range = parseDateRange(params.range);
  const arenaUrl = arenaPublicUrl();

  const widgets = EXPERIMENT_CATALOG.map((exp) => ({
    id: exp.key,
    title: exp.label,
    vizType: "bar" as const,
    querySpec: {
      kind: "dataset" as const,
      datasetId: "ph_experiment_variants" as const,
      experimentKey: exp.key,
    },
  }));

  const results = await executeDashboardWidgets(widgets, {
    range,
    filters: { app: "all", ratingTier: "all" },
    actor: { userId: user.userId, handle: user.handle },
  });
  const resultMap = new Map(results.map((r) => [r.widgetId, r]));

  return (
    <div className="space-y-6">
      <section className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0 space-y-1.5">
          <p className="kicker text-acm-dark">A/B Testing</p>
          <h1 className="text-2xl font-bold tracking-tight text-title">Experiments Analysis</h1>
          <p className="max-w-2xl text-sm text-ink/80">
            Compare variant exposure and conversion rates from PostHog across every PXL experiment. Adjust rollouts and traffic splits in Arena Admin.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link href="/d/starter-experiments" className="btn btn-ghost text-xs">
            Open Experiments Dashboard
          </Link>
          <a
            href={`${arenaUrl}/admin?section=policy&tab=experiments`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn text-xs"
          >
            Configure Rollouts in Arena <span aria-hidden="true">↗</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </section>

      <nav aria-label="Date range" className="flex flex-wrap items-center gap-1.5">
        {DATE_RANGES.map((opt) => (
          <Link
            key={opt.id}
            href={`/experiments?range=${opt.id}`}
            aria-current={range === opt.id ? "page" : undefined}
            className={`inline-flex min-h-9 items-center border-2 px-3 py-1 text-xs font-semibold transition-colors ${
              range === opt.id
                ? "border-line bg-acm-hover text-white"
                : "border-line-soft bg-surface text-ink hover:bg-subtle"
            }`}
          >
            {opt.label}
          </Link>
        ))}
      </nav>

      <div className="space-y-6">
        {EXPERIMENT_CATALOG.map((exp) => {
          const res = resultMap.get(exp.key);
          const primaryLabel = exp.posthogMetrics?.primary?.[0]?.name ?? "Primary goal";
          return (
            <section key={exp.key} className="panel space-y-4 p-3.5 sm:p-5">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="chip text-[10px] uppercase">{exp.app}</span>
                    <code className="font-mono text-xs text-ink/75">{exp.key}</code>
                  </div>
                  <h2 className="text-lg font-bold text-title">{exp.label}</h2>
                  <p className="max-w-3xl text-xs leading-relaxed text-ink/80">{exp.description}</p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {exp.variants.map((v) => (
                      <span key={v.key} className="chip text-[11px]">
                        {v.label}
                        {v.key === exp.defaultVariant ? " (Default)" : ""}
                      </span>
                    ))}
                  </div>
                </div>

                <a
                  href={`${arenaUrl}/admin?section=policy&tab=experiments`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost shrink-0 text-xs"
                >
                  Edit in Arena <span aria-hidden="true">↗</span>
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </div>

              <WidgetCard
                title={`Variant Performance — ${primaryLabel}`}
                subtitle={`Exposures vs. goal conversions over the last ${DATE_RANGES.find((d) => d.id === range)?.label ?? range}`}
                vizType="bar"
                span={2}
                result={res}
              />
            </section>
          );
        })}
      </div>
    </div>
  );
}
