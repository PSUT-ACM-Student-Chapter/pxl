"use client";

import { useSearchParams } from "next/navigation";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { ButtonLink, Card, tabCountClasses, tabItemClasses } from "@/components/ui";
import { type MeTabId, resolveMeTab, tabFromHash } from "@/lib/me-tabs";

const PILL_BASE =
  "inline-flex cursor-pointer items-center gap-1 rounded-[2px] border-2 px-2.5 py-1 font-semibold transition-colors pointer-coarse:min-h-11 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";
const PILL_OK = `${PILL_BASE} border-line/45 bg-phosphor/20 text-title hover:border-line`;
const PILL_INFO = `${PILL_BASE} border-acm/50 bg-acm/12 text-title hover:border-acm`;
const PILL_MUTED = `${PILL_BASE} border-line-soft bg-panel text-ink/80 hover:border-line hover:text-title`;

function focusAnchor(anchor: string) {
  const el = document.getElementById(anchor);
  if (!el) return;
  if (anchor === "apikey") {
    const details = document.getElementById("apikey-details");
    if (details instanceof HTMLDetailsElement) details.open = true;
  }
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function MeTabs({
  initialTab,
  showGuidedSetup = true,
  status,
  profileContent,
  notificationsContent,
  appearanceContent,
}: {
  initialTab: MeTabId;
  showGuidedSetup?: boolean;
  status: {
    cfHandle: string | null;
    hasDiscord: boolean;
    batch: number | null;
    hasApiKey: boolean;
    hidden: boolean;
  };
  profileContent: ReactNode;
  notificationsContent: ReactNode;
  appearanceContent: ReactNode;
}) {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [tab, setTab] = useState<MeTabId>(() => (tabParam ? resolveMeTab(tabParam) : initialTab));
  const activeTabRef = useRef<MeTabId>(tab);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingAnchorRef = useRef<string | null>(null);

  useEffect(() => {
    activeTabRef.current = tab;
    const anchor = pendingAnchorRef.current;
    if (!anchor) return;
    pendingAnchorRef.current = null;
    focusAnchor(anchor);
  }, [tab]);

  // Keep tab in sync when navigating via /me?tab=... or /me#<hash> (including PXL Tour & soft router.push).
  useEffect(() => {
    const applyFromLocation = () => {
      const parsed = tabFromHash(window.location.hash);
      if (parsed) {
        if (activeTabRef.current === parsed.tab) {
          focusAnchor(parsed.anchor);
        } else {
          pendingAnchorRef.current = parsed.anchor;
          setTab(parsed.tab);
        }
        return;
      }
      const next = resolveMeTab(tabParam ?? undefined);
      if (activeTabRef.current !== next) setTab(next);
    };
    const t = setTimeout(applyFromLocation, 0);
    window.addEventListener("hashchange", applyFromLocation);
    return () => {
      clearTimeout(t);
      window.removeEventListener("hashchange", applyFromLocation);
    };
  }, [tabParam]);

  const switchTab = (next: MeTabId, anchor?: string) => {
    if (anchor) {
      if (activeTabRef.current === next) {
        focusAnchor(anchor);
      } else {
        pendingAnchorRef.current = anchor;
      }
    }
    activeTabRef.current = next;
    setTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "profile") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      url.hash = "";
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
    }
    captureArenaEvent("me_tab_switched", { tab: next });
  };

  const incomplete = !status.cfHandle || !status.hasDiscord;
  const profileDoneCount = Number(Boolean(status.cfHandle)) + Number(status.batch != null);

  const tabs: { id: MeTabId; icon: string; label: string; shortLabel: string; badge?: string }[] = [
    {
      id: "profile",
      icon: "👤",
      label: "Profile & Handle",
      shortLabel: "Profile",
      badge: `${profileDoneCount}/2`,
    },
    {
      id: "notifications",
      icon: "🔔",
      label: "Notifications & Accounts",
      shortLabel: "Alerts & Discord",
      badge: status.hasDiscord ? "Discord ✓" : undefined,
    },
    {
      id: "appearance",
      icon: "🎨",
      label: "Appearance & Privacy",
      shortLabel: "Appearance",
      badge: status.hidden ? "Hidden" : undefined,
    },
  ];

  useEffect(() => {
    const idx = tabs.findIndex((t) => t.id === tab);
    if (idx >= 0) {
      tabRefs.current[idx]?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
    // Only scroll tab strip when active tab ID changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  function onTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabs.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = tabs[nextIdx];
    if (!target) return;
    switchTab(target.id);
    tabRefs.current[nextIdx]?.focus();
  }

  return (
    <div className="space-y-5">
      {/* Compact setup status overview strip */}
      <Card padding="sm" className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => switchTab("profile", "handle")}
            className={status.cfHandle ? PILL_OK : PILL_MUTED}
          >
            <span aria-hidden>{status.cfHandle ? "✓" : "○"}</span>
            <span>{status.cfHandle ? `CF: ${status.cfHandle}` : "Codeforces"}</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab("profile", "batch")}
            className={status.batch ? PILL_INFO : PILL_MUTED}
          >
            {status.batch ? (
              <span>Batch {status.batch}</span>
            ) : (
              <>
                <span aria-hidden>○</span>
                <span>Batch</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => switchTab("notifications", "discord")}
            className={status.hasDiscord ? PILL_OK : PILL_MUTED}
          >
            <span aria-hidden>{status.hasDiscord ? "✓" : "○"}</span>
            <span>Discord</span>
          </button>
          {status.cfHandle && (
            <button
              type="button"
              onClick={() => switchTab("appearance", "apikey")}
              className={status.hasApiKey ? PILL_OK : PILL_MUTED}
            >
              <span aria-hidden>{status.hasApiKey ? "🔑" : "○"}</span>
              <span>API Key</span>
            </button>
          )}
        </div>

        {showGuidedSetup && incomplete && (
          <ButtonLink href="/welcome" variant="secondary" size="sm">
            <span aria-hidden>▶</span> Guided setup
          </ButtonLink>
        )}
      </Card>

      {/* Unified Calm Retro 3-tab bar with WAI-ARIA keyboard navigation */}
      <div className="overflow-x-auto">
        <div role="tablist" aria-label="Settings sections" className="flex min-w-max gap-1 border-b-2 border-line-soft">
          {tabs.map((t, idx) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`me-tab-${t.id}`}
                type="button"
                role="tab"
                tabIndex={active ? 0 : -1}
                aria-selected={active}
                aria-controls={`me-panel-${t.id}`}
                onClick={() => switchTab(t.id)}
                onKeyDown={(e) => onTabKeyDown(e, idx)}
                className={tabItemClasses(active)}
              >
                <span aria-hidden className="text-base leading-none">
                  {t.icon}
                </span>
                <span className="sm:hidden">{t.shortLabel}</span>
                <span className="hidden sm:inline">{t.label}</span>
                {t.badge && <span className={tabCountClasses(active)}>{t.badge}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active tab panel */}
      <div id={`me-panel-${tab}`} role="tabpanel" aria-labelledby={`me-tab-${tab}`} className="space-y-5">
        {tab === "profile" && profileContent}
        {tab === "notifications" && notificationsContent}
        {tab === "appearance" && appearanceContent}
      </div>
    </div>
  );
}
