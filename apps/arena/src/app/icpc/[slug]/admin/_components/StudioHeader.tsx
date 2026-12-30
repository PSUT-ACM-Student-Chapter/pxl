"use client";

import Link from "next/link";
import { Button } from "@/components/ui";
import type { StudioFlowReport } from "@/lib/icpc-studio-flow";
import { STATUS_BADGE_STYLE, type StudioContest } from "../_types";

const FOCUS_RING =
  "focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber";

export function StudioHeader({
  contest,
  effectiveFrozen,
  flowHref,
  flowReport,
  showFlowPreLaunch,
  systemToolsOpen,
  onToggleSystemTools,
  workspacePresetLabel,
  onOpenCustomize,
  onOpenQuickJump,
  infraTone,
  lockdownOn,
  pending,
  confirmDangerAction,
  onSetConfirmDangerAction,
  onConfirmFreezeNow,
  onConfirmUnfreezeResolver,
  onTriggerPrimaryLifecycleCta,
}: {
  contest: StudioContest;
  effectiveFrozen: boolean;
  flowHref: string;
  flowReport: StudioFlowReport;
  showFlowPreLaunch: boolean;
  systemToolsOpen: boolean;
  onToggleSystemTools: () => void;
  workspacePresetLabel?: string;
  onOpenCustomize?: () => void;
  onOpenQuickJump?: () => void;
  infraTone: "ok" | "warn" | "danger";
  lockdownOn: boolean;
  pending: boolean;
  confirmDangerAction: string | null;
  onSetConfirmDangerAction: (key: string | null) => void;
  onConfirmFreezeNow: () => void;
  onConfirmUnfreezeResolver: () => void;
  onTriggerPrimaryLifecycleCta: () => void;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-line bg-panel px-4 py-3 shadow-[var(--shadow-pixel-sm)]">
      <div className="min-w-48 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/icpc"
            className={`font-mono text-xs text-ink/65 hover:text-ink ${FOCUS_RING}`}
          >
            ← ICPC
          </Link>
          <span className="text-ink/30">/</span>
          <span className="border border-line/40 bg-surface px-1.5 py-0.5 font-mono text-[11px] uppercase">
            /c/{contest.shortCode}
          </span>
          <span
            className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${STATUS_BADGE_STYLE[contest.status]}`}
          >
            {contest.status}
          </span>
          {effectiveFrozen && (
            <span className="border border-sky-500 bg-sky-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-950 dark:text-sky-100">
              ❄ FROZEN
            </span>
          )}
          {contest.status === "running" && (
            <span
              title="Contest Priority Mode active — background Arena crons are deferred"
              className="border border-emerald-700/70 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-900 dark:border-emerald-400/70 dark:text-emerald-200"
            >
              ⚡ PRIORITY
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h1 className="max-w-full break-words font-pixel text-base leading-snug text-title sm:text-lg">
            {contest.title}
          </h1>
          <span className="font-mono text-xs text-ink/65">
            {contest.startsAtLabel} → {contest.endsAtLabel}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onOpenQuickJump && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-haspopup="dialog"
            onClick={onOpenQuickJump}
            title="Quick Jump (⌘K / Ctrl+K)"
            className="gap-1.5"
          >
            <span>Jump</span>
            <kbd className="hidden rounded-[2px] border border-line-soft bg-panel px-1 py-0 text-[10px] text-ink/70 sm:inline-block pointer-coarse:hidden">
              ⌘K
            </kbd>
          </Button>
        )}

        {onOpenCustomize && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-haspopup="dialog"
            onClick={onOpenCustomize}
            title="Customize Studio workspace presets, widgets, and stations"
            className="gap-1.5"
          >
            <span aria-hidden="true">⚙</span>
            <span>{workspacePresetLabel ? `Customize · ${workspacePresetLabel}` : "Customize"}</span>
          </Button>
        )}

        {/* Dedicated Contest Flow & Runbook Link */}
        <Link
          href={flowHref}
          className={`inline-flex min-h-9 items-center gap-2 border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink transition-colors hover:border-line hover:bg-panel pointer-coarse:min-h-11 ${FOCUS_RING}`}
          title="Open the dedicated step-by-step Contest Flow & Readiness Runbook"
        >
          <span>🧭 Flow</span>
          <span className="text-ink/75">
            {flowReport.completedCount}/{flowReport.totalCount}
          </span>
          {showFlowPreLaunch && (
            <span
              className={`border px-1.5 py-0 text-[10px] uppercase ${
                flowReport.launchBlockers.length > 0
                  ? "border-signal bg-signal text-white"
                  : flowReport.launchWarnings.length > 0
                    ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                    : "border-emerald-700 bg-emerald-700 text-white"
              }`}
            >
              {flowReport.launchBlockers.length > 0
                ? `${flowReport.launchBlockers.length} left`
                : flowReport.launchWarnings.length > 0
                  ? `${flowReport.launchWarnings.length} warn`
                  : "Ready"}
            </span>
          )}
        </Link>

        {/* System Health, Safeguards & Push Drawer Toggle */}
        <button
          type="button"
          aria-expanded={systemToolsOpen}
          aria-controls="studio-system-ops-panel"
          onClick={onToggleSystemTools}
          className={`inline-flex min-h-9 cursor-pointer items-center gap-2 border-2 px-3 py-1.5 font-mono text-xs font-bold transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
            systemToolsOpen
              ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
              : infraTone === "danger"
                ? "border-signal bg-signal/15 text-rose-900 dark:text-rose-200 hover:bg-signal/25"
                : lockdownOn || infraTone === "warn"
                  ? "border-amber-600 bg-amber-500/15 text-amber-950 dark:text-amber-100 hover:bg-amber-500/25"
                  : "border-line/50 bg-surface text-ink hover:border-line"
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-block h-2 w-2 rounded-full ${
              infraTone === "danger"
                ? "bg-signal animate-pulse motion-reduce:animate-none"
                : lockdownOn || infraTone === "warn"
                  ? "bg-amber-500"
                  : systemToolsOpen
                    ? "bg-white"
                    : "bg-emerald-500"
            }`}
          />
          <span>System &amp; Ops</span>
          <span className="text-[10px] opacity-80">{systemToolsOpen ? "▴" : "▾"}</span>
        </button>

        {contest.status !== "archived" &&
          (confirmDangerAction === "header_freeze" && contest.status === "running" && !effectiveFrozen ? (
            <div className="inline-flex flex-wrap items-center gap-1.5 border-2 border-sky-500 bg-sky-500/20 px-2.5 py-1 font-mono text-xs">
              <span className="font-bold text-sky-950 dark:text-sky-100">Freeze public scoreboard now?</span>
              <button
                type="button"
                disabled={pending}
                onClick={onConfirmFreezeNow}
                className={`min-h-8 cursor-pointer border border-line bg-acm px-2.5 py-1 font-bold text-white hover:brightness-110 disabled:opacity-50 pointer-coarse:min-h-11 ${FOCUS_RING}`}
              >
                CONFIRM
              </button>
              <button
                type="button"
                onClick={() => onSetConfirmDangerAction(null)}
                className={`min-h-8 cursor-pointer border border-line/40 bg-surface px-2.5 py-1 text-ink hover:border-line pointer-coarse:min-h-11 ${FOCUS_RING}`}
              >
                Cancel
              </button>
            </div>
          ) : confirmDangerAction === "header_unfreeze_resolver" && contest.status === "ended" && effectiveFrozen ? (
            <div className="inline-flex flex-wrap items-center gap-1.5 border-2 border-amber-500 bg-amber-500/20 px-2.5 py-1 font-mono text-xs">
              <span className="font-bold text-amber-950 dark:text-amber-100">
                Unfreeze final standings publicly &amp; open Resolver?
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={onConfirmUnfreezeResolver}
                className={`min-h-8 cursor-pointer border border-line bg-signal px-2.5 py-1 font-bold text-white hover:brightness-110 disabled:opacity-50 pointer-coarse:min-h-11 ${FOCUS_RING}`}
              >
                UNFREEZE
              </button>
              <button
                type="button"
                onClick={() => onSetConfirmDangerAction(null)}
                className={`min-h-8 cursor-pointer border border-line/40 bg-surface px-2.5 py-1 text-ink hover:border-line pointer-coarse:min-h-11 ${FOCUS_RING}`}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={onTriggerPrimaryLifecycleCta}
              className={`min-h-9 cursor-pointer border-2 px-3.5 py-1.5 font-mono text-xs font-bold uppercase shadow-[2px_2px_0_0_var(--color-shadow)] disabled:opacity-50 pointer-coarse:min-h-11 ${FOCUS_RING} ${
                contest.status === "running" && effectiveFrozen
                  ? "border-line bg-signal text-white hover:brightness-110"
                  : contest.status === "running"
                    ? "border-sky-500 bg-sky-500/20 text-sky-950 dark:text-sky-100 hover:bg-sky-500/30"
                    : "border-line bg-acm text-white hover:brightness-110"
              }`}
            >
              {pending
                ? "WORKING…"
                : contest.status === "draft" || contest.status === "scheduled"
                  ? "PRE-FLIGHT & GO LIVE ▶"
                  : contest.status === "running" && !effectiveFrozen
                    ? "❄ FREEZE BOARD"
                    : contest.status === "running"
                      ? "END CONTEST"
                      : effectiveFrozen
                        ? "UNFREEZE & RESOLVER ▶"
                        : "OPEN RESOLVER ▶"}
            </button>
          ))}
      </div>
    </header>
  );
}
