"use client";

import Link from "next/link";
import { useState } from "react";
import type { StudioFlowReport, StudioTab } from "@/lib/icpc-studio-flow";
import type { AdminLiveTelemetry } from "./AdminLiveBar";

export type StudioSidebarProps = {
  slug: string;
  shortCode: string;
  contestStatus: "draft" | "scheduled" | "running" | "ended" | "archived";
  activeTab: StudioTab;
  onSelectTab: (tab: StudioTab) => void;
  flowReport: StudioFlowReport;
  problemsCount: number;
  unsyncedProblemsCount: number;
  problemsReady: boolean;
  teamsCount: number;
  unsyncedTeamsCount: number;
  teamsReady: boolean;
  staffCount: number;
  pendingJudgeRequestsCount: number;
  liveTelemetry: AdminLiveTelemetry | null;
  initialBalloonUnclaimed: number;
  contestModeSessionId: string | null;
  canOpenDomjudge: boolean;
};

type NavItem = {
  id: StudioTab;
  icon: string;
  label: string;
  badge?: string;
  badgeTone?: "ok" | "warn" | "danger" | "neutral";
};

function badgeClass(tone: NavItem["badgeTone"], active: boolean): string {
  if (active) return "bg-black/20 text-white border-white/25";
  switch (tone) {
    case "ok":
      return "border-emerald-600/50 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200";
    case "warn":
      return "border-amber-600/70 bg-amber-500/20 text-amber-950 dark:text-amber-200";
    case "danger":
      return "border-signal bg-signal text-white";
    default:
      return "border-line/35 bg-surface text-ink/75";
  }
}

export function StudioSidebar({
  slug,
  shortCode,
  contestStatus,
  activeTab,
  onSelectTab,
  flowReport,
  problemsCount,
  unsyncedProblemsCount,
  problemsReady,
  teamsCount,
  unsyncedTeamsCount,
  teamsReady,
  staffCount,
  pendingJudgeRequestsCount,
  liveTelemetry,
  initialBalloonUnclaimed,
  contestModeSessionId,
  canOpenDomjudge,
}: StudioSidebarProps) {
  const [mobileLinksOpen, setMobileLinksOpen] = useState(false);

  const encodedSlug = encodeURIComponent(slug);
  const flowHref = `/icpc/${encodedSlug}/admin/flow`;
  const unansweredClars = liveTelemetry?.unansweredClars ?? 0;
  const unclaimedBalloons = liveTelemetry?.balloonSummary.unclaimed ?? initialBalloonUnclaimed;
  const pendingPrints = liveTelemetry?.pendingPrintJobs ?? 0;
  const showPreLaunch = flowReport.stage === "setup" || flowReport.stage === "scheduled";

  const contestDayItems: NavItem[] = [
    {
      id: "overview",
      icon: "🎛",
      label: "Live Ops",
      badge:
        contestStatus === "running"
          ? "LIVE"
          : contestStatus === "scheduled"
            ? "SCHED"
            : contestStatus === "ended" || contestStatus === "archived"
              ? "✓"
              : flowReport.readyToLaunch
                ? "READY"
                : `${flowReport.launchBlockers.length} left`,
      badgeTone:
        contestStatus === "running"
          ? "ok"
          : contestStatus === "draft" && flowReport.launchBlockers.length > 0
            ? "warn"
            : flowReport.readyToLaunch
              ? "ok"
              : "neutral",
    },
    {
      id: "ceremony",
      icon: "🏆",
      label: "Ceremony & Wrap-Up",
      badge:
        contestStatus === "ended"
          ? "OPEN"
          : contestStatus === "archived"
            ? "✓"
            : undefined,
      badgeTone: contestStatus === "ended" ? "warn" : contestStatus === "archived" ? "ok" : "neutral",
    },
  ];

  const setupItems: NavItem[] = [
    {
      id: "problems",
      icon: "📄",
      label: "Problems",
      badge:
        problemsReady
          ? `✓ ${problemsCount}`
          : unsyncedProblemsCount > 0
            ? `${unsyncedProblemsCount} unsynced`
            : `${problemsCount}`,
      badgeTone: problemsReady
        ? "ok"
        : unsyncedProblemsCount > 0 || problemsCount === 0
          ? "warn"
          : "neutral",
    },
    {
      id: "teams",
      icon: "👥",
      label: "Teams & Seats",
      badge:
        teamsReady
          ? `✓ ${teamsCount}`
          : unsyncedTeamsCount > 0
            ? `${unsyncedTeamsCount} unsynced`
            : `${teamsCount}`,
      badgeTone: teamsReady
        ? "ok"
        : unsyncedTeamsCount > 0 || teamsCount === 0
          ? "warn"
          : "neutral",
    },
    {
      id: "roles",
      icon: "🔑",
      label: "Roles & Staff",
      badge:
        pendingJudgeRequestsCount > 0
          ? `${pendingJudgeRequestsCount} req`
          : staffCount > 0
            ? `${staffCount}`
            : undefined,
      badgeTone: pendingJudgeRequestsCount > 0 ? "warn" : "neutral",
    },
    {
      id: "settings",
      icon: "⚙",
      label: "Settings & Recovery",
    },
  ];

  const allNavItems: NavItem[] = [...contestDayItems, ...setupItems];

  const quickLinks: Array<{
    href: string;
    label: string;
    external?: boolean;
    badge?: string;
    highlight?: boolean;
  }> = [
    { href: `/icpc/${encodedSlug}`, label: "Contest Hub" },
    { href: `/c/${encodeURIComponent(shortCode)}`, label: `Lab Login (/c/${shortCode})`, external: true },
    {
      href: `/icpc/${encodedSlug}/judge`,
      label: "Judge Console",
      badge: unansweredClars > 0 ? `${unansweredClars}` : undefined,
      highlight: unansweredClars > 0,
    },
    {
      href: `/icpc/${encodedSlug}/balloons`,
      label: "Balloon Runner",
      badge: unclaimedBalloons > 0 ? `${unclaimedBalloons}` : undefined,
      highlight: unclaimedBalloons > 0,
    },
    {
      href: `/icpc/${encodedSlug}/print-queue`,
      label: "Print Queue",
      badge: pendingPrints > 0 ? `${pendingPrints}` : undefined,
      highlight: pendingPrints > 0,
    },
    { href: `/icpc/${encodedSlug}/print`, label: "Print Packets", external: true },
    { href: `/icpc/${encodedSlug}/seat-map`, label: "Lab Seat Map" },
    { href: `/icpc/${encodedSlug}/resolver`, label: "Ceremony Resolver" },
    ...(contestModeSessionId
      ? [{ href: `/contest-mode/${contestModeSessionId}`, label: "Contest Mode Report", external: true }]
      : []),
    ...(canOpenDomjudge
      ? [{ href: "/api/judge-auth/login?next=/jury", label: "DOMjudge Jury UI", external: true }]
      : []),
  ];

  return (
    <>
      {/* Mobile / Tablet Navigation Strip */}
      <div className="lg:hidden space-y-2.5">
        <nav
          aria-label="Contest studio sections"
          className="flex flex-wrap items-center gap-1.5 border-2 border-line bg-panel p-2 shadow-pixel-sm"
        >
          {allNavItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectTab(item.id)}
                className={`inline-flex items-center gap-1.5 border-2 px-2.5 py-1.5 font-mono text-xs font-bold transition-colors ${
                  active
                    ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                    : "border-line/35 bg-surface text-ink hover:border-line"
                }`}
              >
                <span aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
                {item.badge && (
                  <span className={`border px-1 py-0 text-[10px] uppercase ${badgeClass(item.badgeTone, active)}`}>
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            aria-expanded={mobileLinksOpen}
            aria-controls="studio-mobile-stations"
            onClick={() => setMobileLinksOpen((v) => !v)}
            className="ml-auto border border-line/40 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold text-ink/80 hover:border-line hover:text-ink"
          >
            {mobileLinksOpen ? "Stations ▴" : "Stations ▾"}
          </button>
        </nav>

        {mobileLinksOpen && (
          <div
            id="studio-mobile-stations"
            className="grid grid-cols-2 gap-1.5 border-2 border-line/50 bg-panel p-2.5 sm:grid-cols-3"
          >
            {quickLinks.map((link) =>
              link.external ? (
                <a
                  key={link.href}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-1 border border-line/35 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink hover:border-line"
                >
                  <span className="truncate">{link.label}</span>
                  <span className="shrink-0 opacity-60">↗</span>
                </a>
              ) : (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`flex items-center justify-between gap-1 border px-2.5 py-1.5 font-mono text-xs hover:border-line ${
                    link.highlight
                      ? "border-amber-600/70 bg-amber-500/15 font-bold text-amber-950 dark:text-amber-200"
                      : "border-line/35 bg-surface text-ink"
                  }`}
                >
                  <span className="truncate">{link.label}</span>
                  {link.badge ? (
                    <span className="shrink-0 border border-amber-600 bg-amber-500/25 px-1 text-[10px] font-bold">
                      {link.badge}
                    </span>
                  ) : (
                    <span className="shrink-0 opacity-60">→</span>
                  )}
                </Link>
              ),
            )}
          </div>
        )}
      </div>

      {/* Desktop Sticky Left Sidebar */}
      <aside aria-label="Contest studio navigation" className="hidden lg:block w-60 xl:w-64 shrink-0">
        <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto space-y-4 pr-0.5">
          {/* Primary Sections */}
          <nav className="border-2 border-line bg-panel p-3 shadow-pixel-sm space-y-4">
            <div className="space-y-1">
              <p className="px-2 font-mono text-[10px] font-bold uppercase tracking-widest text-ink/75">
                Contest Day
              </p>
              {contestDayItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSelectTab(item.id)}
                    className={`flex w-full items-center justify-between gap-2 border-2 px-2.5 py-2 text-left font-mono text-xs font-bold transition-colors ${
                      active
                        ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "border-transparent bg-transparent text-ink hover:border-line/40 hover:bg-surface"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true">{item.icon}</span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={`shrink-0 border px-1.5 py-0.5 text-[10px] uppercase ${badgeClass(item.badgeTone, active)}`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="border-t border-line/20 pt-3 space-y-1">
              <p className="px-2 font-mono text-[10px] font-bold uppercase tracking-widest text-ink/75">
                Contest Setup
              </p>
              {setupItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSelectTab(item.id)}
                    className={`flex w-full items-center justify-between gap-2 border-2 px-2.5 py-2 text-left font-mono text-xs font-bold transition-colors ${
                      active
                        ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "border-transparent bg-transparent text-ink hover:border-line/40 hover:bg-surface"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true">{item.icon}</span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={`shrink-0 border px-1.5 py-0.5 text-[10px] uppercase ${badgeClass(item.badgeTone, active)}`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Dedicated Contest Flow Runbook Compass Card */}
          <Link
            href={flowHref}
            className="block border-2 border-line bg-panel p-3.5 shadow-pixel-sm space-y-2 transition-transform hover:-translate-y-0.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wide text-title">
                🧭 Contest Flow
              </span>
              <span className="font-mono text-[11px] font-bold text-acm-dark">Open →</span>
            </div>
            <div className="flex items-center justify-between font-mono text-[11px] text-ink/75">
              <span>
                {flowReport.completedCount}/{flowReport.totalCount} steps
              </span>
              {showPreLaunch ? (
                <span
                  className={`font-bold ${
                    flowReport.launchBlockers.length > 0
                      ? "text-signal"
                      : flowReport.launchWarnings.length > 0
                        ? "text-amber-700 dark:text-amber-300"
                        : "text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {flowReport.launchBlockers.length > 0
                    ? `${flowReport.launchBlockers.length} blocker${flowReport.launchBlockers.length === 1 ? "" : "s"}`
                    : flowReport.launchWarnings.length > 0
                      ? `${flowReport.launchWarnings.length} warning${flowReport.launchWarnings.length === 1 ? "" : "s"}`
                      : "✓ Ready"}
                </span>
              ) : (
                <span className="font-bold text-acm-dark">{flowReport.percent}%</span>
              )}
            </div>
            <div className="h-1.5 w-full overflow-hidden border border-line/30 bg-surface">
              <div
                className={`h-full transition-all ${
                  flowReport.launchBlockers.length > 0 && showPreLaunch ? "bg-amber" : "bg-acm"
                }`}
                style={{ width: `${flowReport.percent}%` }}
              />
            </div>
            {flowReport.nextStep && (
              <p className="truncate font-term text-sm text-ink/75" title={flowReport.nextStep.title}>
                Next: {flowReport.nextStep.title}
              </p>
            )}
          </Link>

          {/* Compact Live Stations & External Tools */}
          <div className="border-2 border-line/50 bg-panel/80 p-3 space-y-1.5">
            <p className="px-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-ink/75">
              Stations &amp; Tools
            </p>
            <div className="space-y-1">
              {quickLinks.map((link) =>
                link.external ? (
                  <a
                    key={link.href}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 px-2 py-1 font-mono text-xs text-ink/80 transition-colors hover:bg-surface hover:text-title"
                  >
                    <span className="truncate">{link.label}</span>
                    <span className="shrink-0 text-[10px] opacity-60">↗</span>
                  </a>
                ) : (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`flex items-center justify-between gap-2 px-2 py-1 font-mono text-xs transition-colors hover:bg-surface hover:text-title ${
                      link.highlight ? "font-bold text-amber-950 dark:text-amber-200" : "text-ink/80"
                    }`}
                  >
                    <span className="truncate">{link.label}</span>
                    {link.badge ? (
                      <span className="shrink-0 border border-amber-600/80 bg-amber-500/20 px-1.5 py-0 text-[10px] font-bold">
                        {link.badge}
                      </span>
                    ) : (
                      <span className="shrink-0 text-[10px] opacity-60">→</span>
                    )}
                  </Link>
                ),
              )}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
