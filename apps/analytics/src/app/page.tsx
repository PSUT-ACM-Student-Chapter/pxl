import Link from "next/link";
import { getPostHogApiConfig } from "@pxl/analytics/config";
import { CreateDashboardButton } from "@/components/dashboards/CreateDashboardButton";
import { requireAnalyticsUser } from "@/lib/auth";
import { listAccessibleDashboards } from "@/lib/dashboards";
import { getReadOnlySourceStatus } from "@/lib/readonly-db";
import { ALLOWED_ANALYTICS_VIEWS, type PostgresSourceEngine } from "@/lib/sql-guard";
import { STARTER_DASHBOARDS } from "@/lib/starter-dashboards";
import { arenaPublicUrl } from "@/lib/sso";

const SOURCE_LABELS: Record<PostgresSourceEngine, { name: string; dbName: string }> = {
  postgres_arena: { name: "Arena Read-Only", dbName: "arena_prod" },
  postgres_reviews: { name: "Reviews Aggregates", dbName: "reviews_prod" },
  postgres_ide: { name: "IDE Read-Only", dbName: "ide_prod" },
};

function safeHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}

export default async function DashboardsHubPage({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const user = await requireAnalyticsUser("analytics.view");
  const params = await searchParams;
  const customDashboards = await listAccessibleDashboards(user);
  const canCreateDashboards = user.access.isSuper || user.access.capabilities.has("analytics.dashboards");

  const posthogConfig = getPostHogApiConfig();
  const roSources = getReadOnlySourceStatus();
  const configuredRoCount = Object.values(roSources).filter((s) => s.configured).length;
  const arenaUrl = arenaPublicUrl();

  const myDashboards = customDashboards.filter((d) => d.ownerUserId === user.userId);
  const sharedByOthers = customDashboards.filter((d) => d.ownerUserId !== user.userId);

  return (
    <div className="space-y-8">
      {params.denied === "1" && (
        <div role="alert" className="border-2 border-amber bg-amber/15 px-4 py-3 text-sm">
          <strong className="font-semibold text-title">Permission required:</strong>{" "}
          <span>Your role does not include that analytics permission. Ask an admin to update your role in Arena Admin.</span>
        </div>
      )}

      {/* Calm header */}
      <section className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0 space-y-1.5">
          <p className="kicker text-acm-dark">PXL Staff Workspace</p>
          <h1 className="text-2xl font-bold tracking-tight text-title">Analytics Dashboards</h1>
          <p className="max-w-2xl text-sm text-ink/80">
            Explore curated chapter dashboards, combine PostHog activity with Arena, IDE, and Reviews data, or build your own custom views.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {canCreateDashboards && <CreateDashboardButton />}
          <Link href="/experiments" className="btn btn-ghost text-xs">
            Experiments
          </Link>
        </div>
      </section>

      {/* Starter Dashboards */}
      <section aria-labelledby="starters-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 id="starters-heading" className="text-base font-bold text-title">
              Built-in Starter Dashboards
            </h2>
            <p className="text-xs text-ink/75">
              Ready-to-use views covering every PXL app. Open any starter or clone it to customize.
            </p>
          </div>
          <span className="chip text-[11px]">{STARTER_DASHBOARDS.length} templates</span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {STARTER_DASHBOARDS.map((dash) => (
            <Link
              key={dash.slug}
              href={`/d/${dash.slug}`}
              className="surface-card group flex min-w-0 flex-col justify-between gap-4 p-5 transition-colors hover:border-acm"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="kicker text-acm-dark">{dash.category}</span>
                  <span className="text-[11px] text-ink/65">{dash.widgets.length} widgets</span>
                </div>
                <h3 className="text-base font-bold text-title group-hover:text-acm-dark">
                  {dash.title}
                </h3>
                <p className="text-xs leading-relaxed text-ink/75">{dash.description}</p>
              </div>
              <div className="flex flex-wrap gap-1.5 border-t border-line-soft pt-3">
                {dash.badges.map((b) => (
                  <span key={b} className="chip whitespace-nowrap text-[10px]">
                    {b}
                  </span>
                ))}
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Custom & Shared Dashboards */}
      <section aria-labelledby="custom-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 id="custom-heading" className="text-base font-bold text-title">
              Custom &amp; Shared Dashboards
            </h2>
            <p className="text-xs text-ink/75">
              Personal dashboards you created and views shared by fellow chapter staff.
            </p>
          </div>
          <span className="chip text-[11px]">{customDashboards.length} saved</span>
        </div>

        {customDashboards.length === 0 ? (
          <div className="panel p-6 text-center">
            <p className="text-sm font-semibold text-title">No custom dashboards saved yet</p>
            <p className="mt-1 text-xs text-ink/75">
              {canCreateDashboards
                ? "Click “+ New Dashboard” above or clone any starter template to build your own."
                : "Shared dashboards created by staff with dashboard permissions will appear here."}
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[...myDashboards, ...sharedByOthers].map((dash) => (
              <Link
                key={dash.id}
                href={`/d/${dash.slug}`}
                className="surface-card group flex min-w-0 flex-col justify-between gap-3 p-4 transition-colors hover:border-acm"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="chip text-[10px]">
                      {dash.visibility === "shared" ? "Shared" : "Private"}
                    </span>
                    <span className="text-[11px] text-ink/65">
                      {dash.widgetCount} {dash.widgetCount === 1 ? "widget" : "widgets"}
                    </span>
                  </div>
                  <h3 className="truncate text-base font-bold text-title group-hover:text-acm-dark">
                    {dash.title}
                  </h3>
                  {dash.description && (
                    <p className="line-clamp-2 text-xs leading-relaxed text-ink/75">{dash.description}</p>
                  )}
                </div>
                <p className="border-t border-line-soft pt-2 text-[11px] text-ink/65">
                  {dash.ownerHandle ? `By @${dash.ownerHandle}` : "Custom"} · Default {dash.defaultRange}
                </p>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Compact collapsible Data Sources & Connection Health */}
      <details className="group panel p-4 sm:p-5">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 text-sm font-bold text-title [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
              ▸
            </span>
            <span>Data Sources &amp; Workspace Status</span>
          </span>
          <span className="flex flex-wrap items-center gap-2 text-xs font-normal text-ink/75">
            <span className="chip whitespace-nowrap text-[11px]">
              <span
                className={`status-dot ${posthogConfig.configured ? "bg-phosphor" : "bg-amber"}`}
                aria-hidden="true"
              />
              PostHog: {posthogConfig.configured ? "Connected" : "Needs Setup"}
            </span>
            <span className="chip whitespace-nowrap text-[11px]">
              <span
                className={`status-dot ${configuredRoCount === 3 ? "bg-phosphor" : configuredRoCount > 0 ? "bg-amber" : "bg-signal"}`}
                aria-hidden="true"
              />
              Postgres Views: {configuredRoCount}/3
            </span>
          </span>
        </summary>

        <div className="mt-4 grid gap-4 border-t border-line-soft pt-4 md:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <p className="text-xs font-semibold text-title">Connected Sources</p>
            <ul className="space-y-2 text-xs">
              <li className="flex items-center justify-between gap-2 border border-line-soft bg-surface px-3 py-2">
                <span className="min-w-0 break-words font-medium text-title">
                  PostHog {posthogConfig.configured ? `(#${posthogConfig.projectId} · ${safeHostLabel(posthogConfig.uiHost)})` : ""}
                </span>
                <span className={`chip shrink-0 whitespace-nowrap text-[10px] ${posthogConfig.configured ? "bg-phosphor/20" : "bg-subtle"}`}>
                  {posthogConfig.configured ? "Ready" : "Not set"}
                </span>
              </li>
              {(Object.keys(SOURCE_LABELS) as PostgresSourceEngine[]).map((engine) => {
                const info = SOURCE_LABELS[engine];
                const ready = roSources[engine].configured;
                return (
                  <li
                    key={engine}
                    className="flex items-center justify-between gap-2 border border-line-soft bg-surface px-3 py-2"
                  >
                    <span className="min-w-0 break-words font-medium text-title">
                      {info.name} <span className="font-mono text-[11px] text-ink/65">({info.dbName})</span>
                    </span>
                    <span className={`chip shrink-0 whitespace-nowrap text-[10px] ${ready ? "bg-phosphor/20" : "bg-subtle"}`}>
                      {ready ? "Ready" : "Not set"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-title">
              Privacy &amp; Roles ({ALLOWED_ANALYTICS_VIEWS.length} allowlisted aggregate views)
            </p>
            <p className="text-xs leading-relaxed text-ink/75">
              Queries run read-only with a 5-second timeout, 5-minute result cache, and zero student PII. Manage staff roles and experiment rollouts in{" "}
              <a
                href={`${arenaUrl}/admin?section=policy`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-acm-dark hover:underline"
              >
                Arena Policy Admin <span aria-hidden="true">↗</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              .
            </p>
          </div>
        </div>
      </details>
    </div>
  );
}
