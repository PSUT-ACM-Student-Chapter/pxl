"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import type { StudioFlowReport, StudioTab } from "@/lib/icpc-studio-flow";
import {
  DEFAULT_STUDIO_WORKSPACE_PREFS,
  isStudioStationVisible,
  type StudioStationId,
  type StudioWorkspacePrefs,
} from "@/lib/icpc-studio-prefs";
import type { AdminLiveTelemetry } from "./AdminLiveBar";

export type StudioSidebarProps = {
  slug: string;
  shortCode: string;
  contestStatus: "draft" | "scheduled" | "running" | "ended" | "archived";
  judgeBackend?: "native" | "domjudge" | "shadow";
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
  workerOnlineCount?: number | null;
  workerTotalCount?: number | null;
  infraAlertTone?: "ok" | "warn" | "danger";
  contestDayModeActive?: boolean;
  isNonProd?: boolean;
  workspacePrefs?: StudioWorkspacePrefs;
  showLabTools?: boolean;
  isSoloOnlineDefault?: boolean;
  onToggleLabTools?: () => void;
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
      return "border-line-soft bg-surface text-ink/75";
  }
}

export function StudioSidebar({
  slug,
  shortCode,
  contestStatus,
  judgeBackend = "native",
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
  workerOnlineCount = null,
  workerTotalCount = null,
  infraAlertTone = "ok",
  contestDayModeActive = false,
  isNonProd = false,
  workspacePrefs = DEFAULT_STUDIO_WORKSPACE_PREFS,
  showLabTools = true,
  isSoloOnlineDefault = false,
  onToggleLabTools,
}: StudioSidebarProps) {
  const [mobileLinksOpen, setMobileLinksOpen] = useState(false);

  const encodedSlug = encodeURIComponent(slug);
  const flowHref = `/icpc/${encodedSlug}/admin/flow`;
  const unansweredClars = liveTelemetry?.unansweredClars ?? 0;
  const unclaimedBalloons = liveTelemetry?.balloonSummary.unclaimed ?? initialBalloonUnclaimed;
  const pendingPrints = liveTelemetry?.pendingPrintJobs ?? 0;
  const showPreLaunch = flowReport.stage === "setup" || flowReport.stage === "scheduled";
  const currentPhase: "setup" | "live" | "wrapup" =
    contestStatus === "running"
      ? "live"
      : contestStatus === "ended" || contestStatus === "archived"
        ? "wrapup"
        : "setup";

  const setupItems: NavItem[] = [
    {
      id: "problems",
      icon: "📄",
      label: "Problems",
      badge:
        problemsReady
          ? `✓ ${problemsCount}`
          : unsyncedProblemsCount > 0
            ? judgeBackend === "native"
              ? `${unsyncedProblemsCount} unindexed`
              : `${unsyncedProblemsCount} unsynced`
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
  ];

  const infraBadge =
    infraAlertTone === "danger"
      ? "ALERT"
      : workerOnlineCount !== null && workerTotalCount !== null && judgeBackend !== "domjudge"
        ? `${workerOnlineCount}/${workerTotalCount}`
        : contestDayModeActive
          ? "DAY MODE"
          : infraAlertTone === "warn"
            ? "WARN"
            : undefined;

  const liveOpsItems: NavItem[] = [
    {
      id: "overview",
      icon: "🎛",
      label: "Control Room",
      badge:
        contestStatus === "running"
          ? "LIVE"
          : contestStatus === "scheduled"
            ? "SCHED."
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
      id: "infra",
      icon: "🖥",
      label: "Infra & Judging",
      badge: infraBadge,
      badgeTone:
        infraAlertTone === "danger"
          ? "danger"
          : infraAlertTone === "warn" || contestDayModeActive
            ? "warn"
            : workerOnlineCount !== null && workerOnlineCount > 0
              ? "ok"
              : "neutral",
    },
  ];

  const wrapUpItems: NavItem[] = [
    {
      id: "ceremony",
      icon: "🏆",
      label: "Ceremony & Awards",
      badge:
        contestStatus === "ended"
          ? "OPEN"
          : contestStatus === "archived"
            ? "✓"
            : undefined,
      badgeTone: contestStatus === "ended" ? "warn" : contestStatus === "archived" ? "ok" : "neutral",
    },
    {
      id: "settings",
      icon: "⚙",
      label: "Settings & Backups",
    },
  ];

  const phaseGroups: Array<{
    phase: "setup" | "live" | "wrapup";
    heading: string;
    items: NavItem[];
  }> = [
    { phase: "setup", heading: "1. Setup", items: setupItems },
    { phase: "live", heading: "2. Live Ops", items: liveOpsItems },
    { phase: "wrapup", heading: "3. Wrap-Up & Exports", items: wrapUpItems },
  ];

  const allNavItems: NavItem[] = [...setupItems, ...liveOpsItems, ...wrapUpItems];

  // Tuck DOMjudge Jury UI under Settings & Backups when running pure PXL Native judging.
  const showDomjudgeStation = canOpenDomjudge && judgeBackend !== "native";

  const allQuickLinks: Array<{
    stationId: StudioStationId;
    href: string;
    label: string;
    external?: boolean;
    badge?: string;
    highlight?: boolean;
  }> = [
    { stationId: "hub", href: `/icpc/${encodedSlug}`, label: "Contest Hub" },
    { stationId: "lab_login", href: `/c/${encodeURIComponent(shortCode)}`, label: `Lab Login (/c/${shortCode})`, external: true },
    {
      stationId: "judge",
      href: `/icpc/${encodedSlug}/judge`,
      label: "Judge Console",
      badge: unansweredClars > 0 ? `${unansweredClars}` : undefined,
      highlight: unansweredClars > 0,
    },
    {
      stationId: "balloons",
      href: `/icpc/${encodedSlug}/balloons`,
      label: "Balloon Runner",
      badge: unclaimedBalloons > 0 ? `${unclaimedBalloons}` : undefined,
      highlight: unclaimedBalloons > 0,
    },
    {
      stationId: "print_queue",
      href: `/icpc/${encodedSlug}/print-queue`,
      label: "Print Queue",
      badge: pendingPrints > 0 ? `${pendingPrints}` : undefined,
      highlight: pendingPrints > 0,
    },
    { stationId: "print_packets", href: `/icpc/${encodedSlug}/print`, label: "Print Packets", external: true },
    { stationId: "seat_map", href: `/icpc/${encodedSlug}/seat-map`, label: "Lab Seat Map" },
    { stationId: "resolver", href: `/icpc/${encodedSlug}/resolver`, label: "Ceremony Resolver" },
    ...(contestModeSessionId
      ? [{ stationId: "contest_mode" as const, href: `/contest-mode/${encodeURIComponent(contestModeSessionId)}`, label: "Contest Mode Report", external: true }]
      : []),
    ...(showDomjudgeStation
      ? [{ stationId: "domjudge" as const, href: "/api/judge-auth/login?next=/jury", label: "DOMjudge Jury UI", external: true }]
      : []),
    ...(isNonProd
      ? [{ stationId: "load_test" as const, href: `/icpc/${encodedSlug}/admin/load-test`, label: "Load-Test Studio", badge: "STAGE" }]
      : []),
  ];

  const quickLinks = allQuickLinks.filter((link) =>
    isStudioStationVisible(workspacePrefs, link.stationId, showLabTools),
  );

  const focusRing = "focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber";

  return (
    <>
      {/* Mobile / Tablet Navigation Strip */}
      <div className="space-y-2.5 lg:hidden">
        <div className="flex items-center gap-1.5 rounded-[2px] border-2 border-line-soft bg-panel p-2 shadow-[var(--shadow-pixel-sm)]">
          <nav
            aria-label="Contest studio sections"
            className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {allNavItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelectTab(item.id)}
                  className={`inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[2px] border-2 px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${focusRing} ${
                    active
                      ? "border-control bg-acm text-white shadow-[var(--shadow-pixel-sm)]"
                      : "border-line-soft bg-surface text-ink hover:border-control"
                  }`}
                >
                  <span aria-hidden="true">{item.icon}</span>
                  <span>{item.label}</span>
                  {item.badge && (
                    <span className={`rounded-[2px] border px-1 py-0 text-[10px] uppercase ${badgeClass(item.badgeTone, active)}`}>
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          <button
            type="button"
            aria-expanded={mobileLinksOpen}
            aria-controls="studio-mobile-stations"
            onClick={() => setMobileLinksOpen((v) => !v)}
            className={`shrink-0 min-h-9 cursor-pointer whitespace-nowrap rounded-[2px] border-2 border-line-soft bg-surface px-2.5 py-1.5 font-mono text-xs font-semibold text-ink/85 hover:border-control hover:text-ink pointer-coarse:min-h-11 ${focusRing}`}
          >
            {mobileLinksOpen ? "Stations ▴" : "Stations ▾"}
          </button>
        </div>

        {mobileLinksOpen && (
          <div
            id="studio-mobile-stations"
            className="space-y-2 rounded-[2px] border-2 border-line-soft bg-panel p-2.5"
          >
            {quickLinks.length === 0 ? (
              <p className="px-2 py-1.5 font-mono text-xs text-ink/65">
                All stations hidden — open Customize to pin stations.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {quickLinks.map((link) =>
                  link.external ? (
                    <a
                      key={link.href}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`flex min-h-9 items-center justify-between gap-1 rounded-[2px] border border-line-soft bg-surface px-2.5 py-1.5 font-mono text-xs text-ink hover:border-control pointer-coarse:min-h-11 ${focusRing}`}
                    >
                      <span className="truncate">{link.label}</span>
                      <span className="shrink-0 opacity-60">↗</span>
                    </a>
                  ) : (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={`flex min-h-9 items-center justify-between gap-1 rounded-[2px] border px-2.5 py-1.5 font-mono text-xs hover:border-control pointer-coarse:min-h-11 ${focusRing} ${
                        link.highlight
                          ? "border-amber-600/70 bg-amber-500/15 font-bold text-amber-950 dark:text-amber-200"
                          : "border-line-soft bg-surface text-ink"
                      }`}
                    >
                      <span className="truncate">{link.label}</span>
                      {link.badge ? (
                        <span className="shrink-0 rounded-[2px] border border-amber-600 bg-amber-500/25 px-1 text-[10px] font-bold">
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
            {(isSoloOnlineDefault || !showLabTools) && onToggleLabTools && (
              <div className="border-t border-line-soft pt-1.5">
                <button
                  type="button"
                  onClick={onToggleLabTools}
                  className={`flex w-full cursor-pointer items-center rounded-[2px] px-2 py-1 text-left font-mono text-xs text-ink/75 transition-colors hover:bg-surface hover:text-title pointer-coarse:min-h-11 ${focusRing}`}
                >
                  {showLabTools ? "Hide onsite lab tools" : "+ Show onsite lab tools"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Desktop Sticky Left Sidebar */}
      <aside aria-label="Contest studio navigation" className="hidden w-60 shrink-0 lg:block xl:w-64">
        <div className="sticky top-20 max-h-[calc(100vh-6rem)] space-y-4 overflow-y-auto pr-0.5">
          {/* Contest Phase Sections */}
          <nav className="space-y-4 rounded-[2px] border-2 border-line-soft bg-panel p-3 shadow-[var(--shadow-pixel-sm)]">
            {phaseGroups.map((group, idx) => {
              const isCurrentPhase = group.phase === currentPhase;
              return (
                <div
                  key={group.heading}
                  className={idx > 0 ? "space-y-1 border-t border-line-soft pt-3" : "space-y-1"}
                >
                  <div className="flex items-center justify-between gap-2 px-2">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-ink/75">
                      {group.heading}
                    </p>
                    {isCurrentPhase && (
                      <Badge tone={group.phase === "live" ? "live" : "info"}>
                        Now
                      </Badge>
                    )}
                  </div>
                  {group.items.map((item) => {
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => onSelectTab(item.id)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[2px] border-2 px-2.5 py-2 text-left font-mono text-xs font-semibold transition-colors ${focusRing} ${
                          active
                            ? "border-control bg-acm text-white shadow-[var(--shadow-pixel-sm)]"
                            : "border-transparent bg-transparent text-ink hover:border-line-soft hover:bg-surface"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span aria-hidden="true">{item.icon}</span>
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.badge && (
                          <span
                            className={`shrink-0 rounded-[2px] border px-1.5 py-0.5 text-[10px] uppercase ${badgeClass(item.badgeTone, active)}`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          {/* Dedicated Contest Flow Runbook Compass Card */}
          <Link
            href={flowHref}
            className={`block space-y-2 rounded-[2px] border-2 border-line-soft bg-panel p-3.5 shadow-[var(--shadow-pixel-sm)] transition-[transform,border-color] hover:-translate-y-0.5 hover:border-control ${focusRing}`}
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
                      ? "text-rose-800 dark:text-rose-200"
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
            <div
              role="progressbar"
              aria-label="Contest flow completion"
              aria-valuenow={flowReport.completedCount}
              aria-valuemin={0}
              aria-valuemax={flowReport.totalCount}
              className="h-1.5 w-full overflow-hidden border border-line-soft bg-surface"
            >
              <div
                className={`h-full transition-all ${
                  flowReport.launchBlockers.length > 0 && showPreLaunch ? "bg-amber" : "bg-acm"
                }`}
                style={{ width: `${flowReport.percent}%` }}
              />
            </div>
            {flowReport.nextStep && (
              <p className="truncate text-xs text-ink/75" title={flowReport.nextStep.title}>
                Next: {flowReport.nextStep.title}
              </p>
            )}
          </Link>

          {/* Compact Live Stations & External Tools */}
          <div className="space-y-1.5 rounded-[2px] border-2 border-line-soft bg-panel/80 p-3">
            <p className="px-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-ink/75">
              Live Stations
            </p>
            {quickLinks.length === 0 ? (
              <p className="px-2 py-1 font-mono text-[11px] text-ink/65">
                All stations hidden — open Customize to pin stations.
              </p>
            ) : (
              <div className="space-y-1">
                {quickLinks.map((link) =>
                  link.external ? (
                    <a
                      key={link.href}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`flex items-center justify-between gap-2 rounded-[2px] px-2 py-1 font-mono text-xs text-ink/80 transition-colors hover:bg-surface hover:text-title pointer-coarse:min-h-11 ${focusRing}`}
                    >
                      <span className="truncate">{link.label}</span>
                      <span className="shrink-0 text-[10px] opacity-60">↗</span>
                    </a>
                  ) : (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={`flex items-center justify-between gap-2 rounded-[2px] px-2 py-1 font-mono text-xs transition-colors hover:bg-surface hover:text-title pointer-coarse:min-h-11 ${focusRing} ${
                        link.highlight ? "font-bold text-amber-950 dark:text-amber-200" : "text-ink/80"
                      }`}
                    >
                      <span className="truncate">{link.label}</span>
                      {link.badge ? (
                        <span className="shrink-0 rounded-[2px] border border-amber-600/80 bg-amber-500/20 px-1.5 py-0 text-[10px] font-bold">
                          {link.badge}
                        </span>
                      ) : (
                        <span className="shrink-0 text-[10px] opacity-60">→</span>
                      )}
                    </Link>
                  ),
                )}
              </div>
            )}
            {(isSoloOnlineDefault || !showLabTools) && onToggleLabTools && (
              <div className="border-t border-line-soft pt-1.5">
                <button
                  type="button"
                  onClick={onToggleLabTools}
                  className={`flex w-full cursor-pointer items-center rounded-[2px] px-2 py-1 text-left font-mono text-[11px] text-ink/65 transition-colors hover:bg-surface hover:text-title pointer-coarse:min-h-11 ${focusRing}`}
                >
                  {showLabTools ? "Hide onsite lab tools" : "+ Show onsite lab tools"}
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
