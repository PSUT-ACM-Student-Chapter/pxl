"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { captureArenaEvent } from "@/components/PostHogAnalytics";

export type MeTabId = "accounts" | "profile" | "notifications";

function tabFromHash(hash: string): { tab: MeTabId; anchor: string } | null {
  const h = hash.replace(/^#/, "").toLowerCase();
  if (h === "notifications") return { tab: "notifications", anchor: "notifications" };
  if (h === "profile" || h === "settings") return { tab: "profile", anchor: h };
  if (h === "discord" || h === "handle" || h === "apikey" || h === "accounts") return { tab: "accounts", anchor: h };
  return null;
}

const PILL_OK =
  "border border-emerald-600/50 bg-emerald-500/15 text-emerald-900 dark:border-emerald-400/45 dark:bg-emerald-400/15 dark:text-emerald-200";
const PILL_INFO = "border border-acm/50 bg-acm/12 text-title";
const PILL_MUTED = "border border-line/30 bg-panel text-ink/75 hover:border-line hover:text-title";

export function MeTabs({
  initialTab,
  showGuidedSetup = true,
  status,
  accountsContent,
  profileContent,
  notificationsContent,
}: {
  initialTab: MeTabId;
  showGuidedSetup?: boolean;
  status: {
    cfHandle: string | null;
    hasDiscord: boolean;
    batch: number | null;
    hasApiKey: boolean;
  };
  accountsContent: ReactNode;
  profileContent: ReactNode;
  notificationsContent: ReactNode;
}) {
  const [tab, setTab] = useState<MeTabId>(initialTab);

  // Keep local state in sync when navigating via /me?tab=...
  useEffect(() => {
    const t = setTimeout(() => setTab(initialTab), 0);
    return () => clearTimeout(t);
  }, [initialTab]);

  // Sync URL hash (e.g. /me#notifications or /me#discord) and scroll to the anchor.
  useEffect(() => {
    const syncHash = () => {
      const parsed = tabFromHash(window.location.hash);
      if (!parsed) return;
      setTab(parsed.tab);
      requestAnimationFrame(() => {
        document.getElementById(parsed.anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    };
    const t = setTimeout(syncHash, 0);
    window.addEventListener("hashchange", syncHash);
    return () => {
      clearTimeout(t);
      window.removeEventListener("hashchange", syncHash);
    };
  }, []);

  const switchTab = (next: MeTabId) => {
    setTab(next);
    captureArenaEvent("me_tab_switched", { tab: next });
  };

  const incomplete = !status.cfHandle || !status.hasDiscord;

  const tabs: { id: MeTabId; label: string; badge?: string }[] = [
    {
      id: "accounts",
      label: "ACCOUNTS",
      badge: `${Number(Boolean(status.cfHandle)) + Number(status.hasDiscord)}/2`,
    },
    { id: "profile", label: "PROFILE & PRIVACY" },
    { id: "notifications", label: "NOTIFICATIONS" },
  ];

  return (
    <div className="space-y-5">
      {/* Compact status overview strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface p-3 shadow-[3px_3px_0_var(--color-shadow)]">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => switchTab("accounts")}
            className={`px-2 py-0.5 font-semibold transition-colors ${status.hasDiscord ? PILL_OK : PILL_MUTED}`}
          >
            {status.hasDiscord ? "✓ Discord" : "○ Discord"}
          </button>
          <button
            type="button"
            onClick={() => switchTab("accounts")}
            className={`px-2 py-0.5 font-semibold transition-colors ${status.cfHandle ? PILL_OK : PILL_MUTED}`}
          >
            {status.cfHandle ? `✓ CF: ${status.cfHandle}` : "○ Codeforces"}
          </button>
          <button
            type="button"
            onClick={() => switchTab("profile")}
            className={`px-2 py-0.5 font-semibold transition-colors ${status.batch ? PILL_INFO : PILL_MUTED}`}
          >
            {status.batch ? `Batch ${status.batch}` : "○ Batch"}
          </button>
          {status.cfHandle && (
            <button
              type="button"
              onClick={() => switchTab("accounts")}
              className={`px-2 py-0.5 font-semibold transition-colors ${status.hasApiKey ? PILL_OK : PILL_MUTED}`}
            >
              {status.hasApiKey ? "🔑 API Key" : "○ API Key"}
            </button>
          )}
        </div>

        {showGuidedSetup && incomplete && (
          <Link href="/welcome" className="chip text-xs">
            ▶ GUIDED SETUP
          </Link>
        )}
      </div>

      {/* Focused tab bar */}
      <div role="tablist" aria-label="Settings sections" className="flex flex-wrap gap-2 border-b-2 border-line/20 pb-2">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              id={`me-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`me-panel-${t.id}`}
              onClick={() => switchTab(t.id)}
              className={`inline-flex items-center gap-1.5 border-2 px-3 py-1.5 font-pixel text-[9px] uppercase transition-colors ${
                active
                  ? "border-line bg-acm text-white shadow-[2px_2px_0_var(--color-shadow)]"
                  : "border-line/30 bg-surface text-ink/80 hover:border-line hover:text-title"
              }`}
            >
              {t.label}
              {t.badge && (
                <span className={`px-1 py-0.5 text-[7px] ${active ? "bg-white/20 text-white" : "bg-panel text-ink/75"}`}>
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active tab panel */}
      <div id={`me-panel-${tab}`} role="tabpanel" aria-labelledby={`me-tab-${tab}`} className="space-y-5">
        {tab === "accounts" && accountsContent}
        {tab === "profile" && profileContent}
        {tab === "notifications" && notificationsContent}
      </div>
    </div>
  );
}
