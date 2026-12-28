import { getPostHogApiConfig } from "@pxl/analytics/config";
import { ANALYTICS_CAPABILITIES } from "@pxl/policy";
import { requireAnalyticsUser } from "@/lib/auth";
import { getAnalyticsQueryCache } from "@/lib/query-cache";
import { getReadOnlySourceStatus } from "@/lib/readonly-db";
import { ALLOWED_ANALYTICS_VIEWS, type PostgresSourceEngine } from "@/lib/sql-guard";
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

export default async function AnalyticsHomePage({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const user = await requireAnalyticsUser("analytics.view");
  const params = await searchParams;
  const posthogConfig = getPostHogApiConfig();
  const posthogReady = posthogConfig.configured;
  const roSources = getReadOnlySourceStatus();
  const cacheStats = getAnalyticsQueryCache().stats();
  const arenaUrl = arenaPublicUrl();

  const configuredRoCount = Object.values(roSources).filter((s) => s.configured).length;
  const activeCaps = ANALYTICS_CAPABILITIES.filter(
    (c) => user.access.isSuper || user.access.capabilities.has(c.key),
  );

  return (
    <div className="space-y-6">
      {params.denied === "1" && (
        <div role="alert" className="border-2 border-amber bg-amber/15 px-4 py-3 text-sm">
          <strong className="font-semibold text-title">Permission required:</strong>{" "}
          <span>Your role does not include that analytics permission. Ask an admin to update your role in Arena Admin.</span>
        </div>
      )}

      {/* Calm hero header */}
      <section className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0 space-y-1.5">
          <p className="kicker text-acm-dark">PXL Staff Workspace</p>
          <h1 className="text-2xl font-bold tracking-tight text-title">
            Welcome back, {user.name}
          </h1>
          <p className="max-w-2xl text-sm text-ink/80">
            Track product activity, experiments, and chapter engagement from PostHog and privacy-safe aggregate views across Arena, IDE, and Reviews.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <a
            href={`${arenaUrl}/admin?section=policy&tab=experiments`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn text-xs"
          >
            Manage Experiments in Arena <span aria-hidden="true">↗</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </section>

      {/* Top status summary strip — 4 crisp cards, zero clutter */}
      <section aria-label="Workspace readiness" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card min-w-0 p-4">
          <p className="text-xs font-medium text-ink/70">Your Access</p>
          <p className="mt-1 text-lg font-bold text-title">
            {user.access.isSuper ? "Super Admin" : `${activeCaps.length} Permissions`}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {activeCaps.map((cap) => (
              <span key={cap.key} className="chip whitespace-nowrap text-[11px]">
                {cap.label}
              </span>
            ))}
          </div>
        </div>

        <div className="surface-card min-w-0 p-4">
          <p className="text-xs font-medium text-ink/70">PostHog Queries</p>
          <div className="mt-1 flex items-center gap-2">
            <span
              className={`status-dot ${posthogReady ? "bg-phosphor" : "bg-amber"}`}
              aria-hidden="true"
            />
            <p className="text-lg font-bold text-title">
              {posthogReady ? "Connected" : "Needs Setup"}
            </p>
          </div>
          <p className="mt-2 break-words text-xs text-ink/75">
            {posthogConfig.configured
              ? `Project #${posthogConfig.projectId} (${safeHostLabel(posthogConfig.uiHost)})`
              : "Add your PostHog read API key and project ID in server settings."}
          </p>
        </div>

        <div className="surface-card min-w-0 p-4">
          <p className="text-xs font-medium text-ink/70">Aggregate Data Views</p>
          <div className="mt-1 flex items-center gap-2">
            <span
              className={`status-dot ${configuredRoCount === 3 ? "bg-phosphor" : configuredRoCount > 0 ? "bg-amber" : "bg-subtle"}`}
              aria-hidden="true"
            />
            <p className="text-lg font-bold text-title">{configuredRoCount} / 3 Connected</p>
          </div>
          <p className="mt-2 text-xs text-ink/75">
            {ALLOWED_ANALYTICS_VIEWS.length} privacy-safe aggregate views available.
          </p>
        </div>

        <div className="surface-card min-w-0 p-4">
          <p className="text-xs font-medium text-ink/70">Roles &amp; Query Cache</p>
          <p className="mt-1 text-lg font-bold text-title">
            {user.access.policyVersion !== null ? `Synced (v${user.access.policyVersion})` : "Bootstrap"}
          </p>
          <p className="mt-2 text-xs text-ink/75">
            5-minute result cache · {cacheStats.entries} cached · {cacheStats.hits} hits
          </p>
        </div>
      </section>

      {/* Connected Sources & Allowlisted Catalog */}
      <section className="grid gap-6 lg:grid-cols-3">
        <div className="panel min-w-0 p-5 lg:col-span-1">
          <h2 className="text-base font-bold text-title">Data Sources</h2>
          <p className="mt-1 text-xs leading-relaxed text-ink/75">
            Each source uses an isolated read-only connection with a 5-second timeout and 1,000-row limit to keep chapter apps fast.
          </p>
          <ul className="mt-4 space-y-2.5">
            {(Object.keys(SOURCE_LABELS) as PostgresSourceEngine[]).map((engine) => {
              const info = SOURCE_LABELS[engine];
              const status = roSources[engine];
              return (
                <li
                  key={engine}
                  className="flex items-center justify-between gap-3 border border-line-soft bg-surface px-3 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-title">{info.name}</p>
                    <p className="truncate font-mono text-[11px] text-ink/70">{info.dbName}</p>
                  </div>
                  <span
                    className={`chip shrink-0 whitespace-nowrap text-[11px] ${
                      status.configured ? "bg-phosphor/20 text-title" : "bg-subtle text-ink/75"
                    }`}
                  >
                    {status.configured ? "Ready" : "Not set"}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="panel min-w-0 p-5 lg:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-title">Available Aggregate Views</h2>
              <p className="mt-1 text-xs text-ink/75">
                Only read-only queries against these curated, zero-PII aggregate views are permitted.
              </p>
            </div>
            <span className="chip shrink-0 whitespace-nowrap">{ALLOWED_ANALYTICS_VIEWS.length} views</span>
          </div>

          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {ALLOWED_ANALYTICS_VIEWS.map((view) => (
              <div
                key={view.view}
                className="min-w-0 border border-line-soft bg-surface p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 truncate text-sm font-semibold text-title">{view.label}</p>
                  <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-acm-dark">
                    {SOURCE_LABELS[view.engine].dbName}
                  </span>
                </div>
                <p className="mt-0.5 break-all font-mono text-[11px] text-ink/75">{view.view}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-ink/75">{view.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
