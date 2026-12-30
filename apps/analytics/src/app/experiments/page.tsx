import type { Metadata } from "next";
import Link from "next/link";
import { activeExperiments, retiredExperiments, type ExperimentDefinition } from "@pxl/experiments";
import { Badge } from "@pxl/ui/Badge";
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
  searchParams: Promise<{ range?: string; retired?: string }>;
}) {
  const user = await requireAnalyticsUser("analytics.view");
  const params = await searchParams;
  const range = parseDateRange(params.range);
  const arenaUrl = arenaPublicUrl();

  const activeDefs = activeExperiments();
  const retiredDefs = retiredExperiments();
  const showRetired = activeDefs.length === 0 || params.retired === "1";
  const queriedDefs = showRetired ? [...activeDefs, ...retiredDefs] : activeDefs;

  const widgets = queriedDefs.map((exp) => ({
    id: exp.key,
    title: exp.label,
    vizType: "bar" as const,
    querySpec: {
      kind: "dataset" as const,
      datasetId: "ph_experiment_variants" as const,
      experimentKey: exp.key,
    },
  }));

  const results =
    widgets.length > 0
      ? await executeDashboardWidgets(widgets, {
          range,
          filters: { app: "all", ratingTier: "all" },
          actor: { userId: user.userId, handle: user.handle },
        })
      : [];
  const resultMap = new Map(results.map((r) => [r.widgetId, r]));
  const rangeLabel = DATE_RANGES.find((d) => d.id === range)?.label ?? range;

  const renderExperimentCard = (exp: ExperimentDefinition) => {
    const res = resultMap.get(exp.key);
    const primaryLabel = exp.posthogMetrics?.primary?.[0]?.name ?? "Primary goal";
    const winnerKey = exp.retired?.winner ?? exp.defaultVariant;
    const winnerLabel = exp.variants.find((v) => v.key === winnerKey)?.label ?? winnerKey;
    return (
      <section key={exp.key} className="panel space-y-4 p-3.5 sm:p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral" className="uppercase">
                {exp.app}
              </Badge>
              {exp.retired && (
                <Badge tone="warning" className="uppercase">
                  Retired {exp.retired.at}
                </Badge>
              )}
              <code className="font-mono text-xs text-ink/75">{exp.key}</code>
            </div>
            <h2 className="text-lg font-bold text-title">{exp.label}</h2>
            <p className="max-w-3xl text-xs leading-relaxed text-ink/80">{exp.description}</p>
            {exp.retired && (
              <p className="max-w-3xl rounded-[2px] border border-line-soft bg-surface px-3 py-2 text-xs text-ink">
                <strong className="text-title">Outcome ({winnerLabel}):</strong> {exp.retired.outcome}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {exp.variants.map((v) => (
                <Badge key={v.key} tone={v.key === winnerKey ? "info" : "neutral"}>
                  {v.label}
                  {v.key === exp.defaultVariant ? " (Default)" : ""}
                </Badge>
              ))}
            </div>
          </div>

          <a
            href={`${arenaUrl}/admin?section=policy&tab=experiments`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost shrink-0 text-xs"
          >
            {exp.retired ? "View in Arena" : "Edit in Arena"} <span aria-hidden="true">↗</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>

        <WidgetCard
          title={`Variant Performance — ${primaryLabel}`}
          subtitle={`Exposures vs. goal conversions over the last ${rangeLabel}`}
          vizType="bar"
          span={2}
          result={res}
        />
      </section>
    );
  };

  return (
    <div className="space-y-6">
      <section className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0 space-y-1.5">
          <p className="kicker text-acm-dark">A/B Testing</p>
          <h1 className="text-2xl font-bold tracking-tight text-title">Experiments Analysis</h1>
          <p className="max-w-2xl text-sm text-ink/80">
            Compare variant exposure and conversion rates from PostHog across active and past PXL experiments. Adjust rollouts or archive finished tests in Arena Admin.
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
            href={`/experiments?range=${opt.id}${params.retired === "1" ? "&retired=1" : ""}`}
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

      {activeDefs.length === 0 ? (
        <section className="panel p-6 text-center text-sm text-ink/75">
          No active experiments are running right now. Historical results for retired experiments remain available below.
        </section>
      ) : (
        <div className="space-y-6">{activeDefs.map(renderExperimentCard)}</div>
      )}

      {retiredDefs.length > 0 && (
        <div className="space-y-4">
          {activeDefs.length > 0 ? (
            <Link
              href={showRetired ? `/experiments?range=${range}` : `/experiments?range=${range}&retired=1`}
              className="inline-flex min-h-9 items-center px-1 font-mono text-xs font-bold uppercase tracking-wider text-ink/75 hover:text-title focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
            >
              {showRetired ? "▾ Hide" : "▸ Load"} Past &amp; Retired Experiments ({retiredDefs.length})
            </Link>
          ) : (
            <h2 className="px-1 font-mono text-xs font-bold uppercase tracking-wider text-ink/75">
              Past &amp; Retired Experiments ({retiredDefs.length})
            </h2>
          )}
          {showRetired && <div className="space-y-6">{retiredDefs.map(renderExperimentCard)}</div>}
        </div>
      )}
    </div>
  );
}
