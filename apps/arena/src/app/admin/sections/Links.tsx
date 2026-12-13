import { Window } from "@/components/Window";
import { getAdminLinks } from "@/lib/admin-links";
import { filterAdminLinksForViewer } from "@/lib/admin-links-model";
import { readPostHogConfig } from "@/lib/posthog";
import { AdminLinksManager } from "./LinksClient";

/** External dashboards, panels and bookmark hub (/admin?section=overview&tab=links). */
export async function Links({ isSuper }: { isSuper: boolean }) {
  const allLinks = await getAdminLinks();
  const visible = filterAdminLinksForViewer(allLinks, isSuper);
  const posthog = readPostHogConfig();
  const posthogUrl = posthog?.hosts.uiHost ?? "https://eu.posthog.com";

  return (
    <div className="space-y-6">
      <Window title="POSTHOG_TELEMETRY">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="font-term text-xl">
              {posthog ? (
                <>
                  &gt; PostHog is <span className="font-semibold text-acm-dark">ACTIVE</span> on Arena (proxied via <code>/ingest</code> → <code>{posthog.hosts.uiHost}</code>).
                </>
              ) : (
                <>
                  &gt; PostHog is <span className="font-semibold text-signal">NOT CONFIGURED</span> yet — set <code>POSTHOG_KEY</code> and <code>POSTHOG_HOST</code> in Coolify to start capturing events.
                </>
              )}
            </p>
            <p className="font-term text-base text-ink/75">
              Pin your PostHog dashboards, Coolify panel, Cloudflare, and Reviews Admin below so they appear right on Overview.
            </p>
          </div>
          <a
            href={posthogUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn shrink-0"
          >
            OPEN POSTHOG ↗
          </a>
        </div>
      </Window>

      <AdminLinksManager links={visible} canManage={isSuper} />
    </div>
  );
}
