"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type {
  FlowManualStepKey,
  FlowStep,
  FlowStepStatus,
  FlowStepTarget,
  StudioFlowReport,
  StudioTab,
} from "@/lib/icpc-studio-flow";

type AssistantMode = "wizard" | "checklist" | "compact";

type FlowPrefsState = {
  mode: AssistantMode;
  manualChecks: Partial<Record<FlowManualStepKey, boolean>>;
};

const DEFAULT_PREFS: FlowPrefsState = { mode: "compact", manualChecks: {} };

const STORAGE_PREFIX = "pxl:icpc-flow:";

function parseStoredFlowPrefs(raw: string | null): FlowPrefsState {
  if (!raw) return DEFAULT_PREFS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_PREFS;
    const obj = parsed as Record<string, unknown>;
    const mode: AssistantMode =
      obj.mode === "wizard" || obj.mode === "checklist" || obj.mode === "compact"
        ? obj.mode
        : "compact";
    const rawChecks = obj.manualChecks;
    const manualChecks: Partial<Record<FlowManualStepKey, boolean>> = {};
    if (rawChecks && typeof rawChecks === "object" && !Array.isArray(rawChecks)) {
      const checksObj = rawChecks as Record<string, unknown>;
      if (checksObj.packets_printed === true) manualChecks.packets_printed = true;
      if (checksObj.venue_ready === true) manualChecks.venue_ready = true;
    }
    return { mode, manualChecks };
  } catch {
    return DEFAULT_PREFS;
  }
}

function statusBadge(status: FlowStepStatus): { label: string; cls: string; icon: string } {
  switch (status) {
    case "done":
      return {
        label: "DONE",
        cls: "border-acm/60 bg-acm/15 text-acm-dark",
        icon: "✓",
      };
    case "blocker":
      return {
        label: "BLOCKER",
        cls: "border-signal bg-signal text-white",
        icon: "✕",
      };
    case "warning":
      return {
        label: "WARNING",
        cls: "border-amber bg-amber/20 text-ink",
        icon: "⚠",
      };
    default:
      return {
        label: "TODO",
        cls: "border-line/50 bg-surface text-ink/80",
        icon: "○",
      };
  }
}

export function useStudioFlowPrefs(contestId: string) {
  const [prefs, setPrefs] = useState<FlowPrefsState>(DEFAULT_PREFS);
  const prefsRef = useRef<FlowPrefsState>(DEFAULT_PREFS);
  const mutatedContestRef = useRef<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (mutatedContestRef.current === contestId) return;
      let loaded = DEFAULT_PREFS;
      try {
        loaded = parseStoredFlowPrefs(window.localStorage.getItem(`${STORAGE_PREFIX}${contestId}`));
      } catch {
        loaded = DEFAULT_PREFS;
      }
      prefsRef.current = loaded;
      setPrefs(loaded);
    }, 0);
    return () => clearTimeout(timer);
  }, [contestId]);

  function commitPrefs(next: FlowPrefsState) {
    mutatedContestRef.current = contestId;
    prefsRef.current = next;
    setPrefs(next);
    try {
      window.localStorage.setItem(`${STORAGE_PREFIX}${contestId}`, JSON.stringify(next));
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }

  function setMode(nextMode: AssistantMode) {
    commitPrefs({ ...prefsRef.current, mode: nextMode });
  }

  function toggleManualCheck(key: FlowManualStepKey) {
    const cur = prefsRef.current;
    commitPrefs({
      ...cur,
      manualChecks: { ...cur.manualChecks, [key]: !cur.manualChecks[key] },
    });
  }

  return {
    mode: prefs.mode,
    setMode,
    manualChecks: prefs.manualChecks,
    toggleManualCheck,
  };
}

function ActionButton({
  target,
  primary,
  healthChecking,
  runningModels,
  onJump,
  onRunHealth,
  onRunAllModels,
}: {
  target: FlowStepTarget;
  primary?: boolean;
  healthChecking: boolean;
  runningModels: boolean;
  onJump: (tab: StudioTab, anchorId?: string) => void;
  onRunHealth: () => void;
  onRunAllModels: () => void;
}) {
  const cls = primary ? "btn btn-primary text-xs" : "btn btn-ghost text-xs";

  if (target.kind === "link") {
    return (
      <Link
        href={target.href}
        target={target.external ? "_blank" : undefined}
        rel={target.external ? "noopener noreferrer" : undefined}
        className={cls}
      >
        {target.label}
      </Link>
    );
  }

  if (target.kind === "health") {
    return (
      <button
        type="button"
        disabled={healthChecking}
        onClick={onRunHealth}
        className={cls}
      >
        {healthChecking ? "CHECKING…" : target.label}
      </button>
    );
  }

  if (target.kind === "run-models") {
    return (
      <button
        type="button"
        disabled={runningModels}
        onClick={onRunAllModels}
        className={cls}
      >
        {runningModels ? "RUNNING ON DOMJUDGE…" : target.label}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onJump(target.tab, target.anchorId)}
      className={cls}
    >
      {target.label}
    </button>
  );
}

export function StudioFlowAssistant({
  report,
  mode,
  onModeChange,
  manualChecks,
  onToggleManualCheck,
  healthChecking,
  runningModels,
  onJump,
  onRunHealth,
  onRunAllModels,
}: {
  report: StudioFlowReport;
  mode: AssistantMode;
  onModeChange: (mode: AssistantMode) => void;
  manualChecks: Partial<Record<FlowManualStepKey, boolean>>;
  onToggleManualCheck: (key: FlowManualStepKey) => void;
  healthChecking: boolean;
  runningModels: boolean;
  onJump: (tab: StudioTab, anchorId?: string) => void;
  onRunHealth: () => void;
  onRunAllModels: () => void;
}) {
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);

  const activeStep: FlowStep =
    report.steps.find((s) => s.id === selectedStepId) ??
    report.nextStep ??
    report.steps[report.steps.length - 1];
  const activeBadge = statusBadge(activeStep.status);

  const activeIndex = Math.max(
    0,
    report.steps.findIndex((s) => s.id === activeStep.id),
  );
  const prevStep = activeIndex > 0 ? report.steps[activeIndex - 1] : null;
  const nextSeqStep = activeIndex < report.steps.length - 1 ? report.steps[activeIndex + 1] : null;
  const nextIncomplete =
    report.steps.find((s, i) => i > activeIndex && s.status !== "done") ??
    report.steps.find((s) => s.id !== activeStep.id && s.status !== "done") ??
    null;

  const showPreLaunchBadge = report.stage === "setup" || report.stage === "scheduled";

  return (
    <section
      aria-label="Contest Flow Assistant"
      className="border-2 border-line bg-panel shadow-pixel"
    >
      {/* Top Always-Visible Summary & Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line/30 bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="border-2 border-line bg-acm px-2 py-0.5 font-pixel text-[9px] text-white">
            FLOW ASSISTANT
          </span>
          <span className="border border-line/50 bg-panel px-2 py-0.5 font-mono text-xs font-bold uppercase text-ink">
            {report.stageLabel}
          </span>
          <span className="font-mono text-xs text-ink/75">
            {report.completedCount}/{report.totalCount} steps ({report.percent}%)
          </span>
          {showPreLaunchBadge && (
            <span
              className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                report.launchBlockers.length > 0
                  ? "border-signal bg-signal text-white"
                  : report.launchWarnings.length > 0
                    ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                    : "border-emerald-800 bg-emerald-700 text-white"
              }`}
            >
              {report.launchBlockers.length > 0
                ? `✕ ${report.launchBlockers.length} BLOCKER${report.launchBlockers.length === 1 ? "" : "S"}`
                : report.launchWarnings.length > 0
                  ? `⚠ ${report.launchWarnings.length} WARNING${report.launchWarnings.length === 1 ? "" : "S"}`
                  : "✓ READY TO LAUNCH"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["wizard", "GUIDED WIZARD"],
              ["checklist", "FULL CHECKLIST"],
              ["compact", "MINIMIZE"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onModeChange(id)}
              className={`border px-2.5 py-1 font-mono text-[11px] font-bold uppercase transition-colors ${
                mode === id
                  ? "border-line bg-acm text-white"
                  : "border-line/40 bg-panel text-ink hover:border-line"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-1.5 w-full bg-line/15" aria-hidden="true">
        <div
          className={`h-full transition-all ${
            report.launchBlockers.length > 0 && showPreLaunchBadge ? "bg-amber" : "bg-acm"
          }`}
          style={{ width: `${report.percent}%` }}
        />
      </div>

      {/* Compact Spotlight Strip (always shown in compact mode, or when all done) */}
      {mode === "compact" && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          {report.nextStep ? (
            <>
              <div className="min-w-48 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${statusBadge(report.nextStep.status).cls}`}
                  >
                    NEXT · STEP {report.nextStep.order}
                  </span>
                  <span className="font-term text-base font-bold text-title">
                    {report.nextStep.title}
                  </span>
                </div>
                <p className="mt-0.5 font-term text-sm text-ink/75">{report.nextStep.detail}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  target={report.nextStep.primaryAction}
                  primary
                  healthChecking={healthChecking}
                  runningModels={runningModels}
                  onJump={onJump}
                  onRunHealth={onRunHealth}
                  onRunAllModels={onRunAllModels}
                />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStepId(report.nextStep!.id);
                    onModeChange("wizard");
                  }}
                  className="btn btn-ghost text-xs"
                >
                  OPEN WIZARD
                </button>
              </div>
            </>
          ) : (
            <p className="font-term text-base text-acm-dark font-semibold">
              ✓ All contest steps are complete. Nothing left to do!
            </p>
          )}
        </div>
      )}

      {/* GUIDED SEQUENTIAL WIZARD MODE */}
      {mode === "wizard" && (
        <div className="p-4 space-y-4">
          {/* 4-Phase Stepper */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {report.phases.map((phase) => {
              const isCurrentPhase = phase.id === activeStep.phase;
              const phaseDone = phase.doneCount === phase.totalCount;
              return (
                <button
                  key={phase.id}
                  type="button"
                  onClick={() => {
                    const firstTodo = phase.steps.find((s) => s.status !== "done") ?? phase.steps[0];
                    if (firstTodo) setSelectedStepId(firstTodo.id);
                  }}
                  className={`border-2 px-3 py-2 text-left transition-colors ${
                    isCurrentPhase
                      ? "border-line bg-surface shadow-[2px_2px_0_0_var(--color-shadow)]"
                      : "border-line/30 bg-surface/70 hover:border-line/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold uppercase text-title">
                      {phase.shortTitle}
                    </span>
                    <span
                      className={`font-mono text-[11px] font-bold ${
                        phase.blockerCount > 0
                          ? "text-signal"
                          : phase.warningCount > 0
                            ? "text-amber"
                            : phaseDone
                              ? "text-acm-dark"
                              : "text-ink/60"
                      }`}
                    >
                      {phase.blockerCount > 0
                        ? `✕ ${phase.blockerCount}`
                        : phaseDone
                          ? "✓"
                          : `${phase.doneCount}/${phase.totalCount}`}
                    </span>
                  </div>
                  <div className="mt-1.5 flex gap-1">
                    {phase.steps.map((s) => (
                      <span
                        key={s.id}
                        className={`h-1.5 flex-1 ${
                          s.status === "done"
                            ? "bg-acm"
                            : s.status === "blocker"
                              ? "bg-signal"
                              : s.status === "warning"
                                ? "bg-amber"
                                : "bg-line/20"
                        }`}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Step Selector Pills for Current Phase */}
          <div className="flex flex-wrap gap-1.5">
            {report.phases
              .find((p) => p.id === activeStep.phase)
              ?.steps.map((step) => {
                const badge = statusBadge(step.status);
                const selected = step.id === activeStep.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setSelectedStepId(step.id)}
                    className={`border px-2.5 py-1 font-term text-sm transition-colors ${
                      selected
                        ? "border-line bg-acm text-white font-semibold"
                        : "border-line/40 bg-surface text-ink hover:border-line"
                    }`}
                  >
                    <span className="mr-1 font-mono text-xs">{badge.icon}</span>
                    {step.order}. {step.title}
                  </button>
                );
              })}
          </div>

          {/* Focused Step Detail Card */}
          <div className="border-2 border-line bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-48 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold uppercase text-ink/60">
                    STEP {activeStep.order} OF {report.totalCount}
                  </span>
                  <span
                    className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${activeBadge.cls}`}
                  >
                    {activeBadge.icon} {activeBadge.label}
                  </span>
                  {activeStep.optional && (
                    <span className="border border-line/30 bg-panel px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink/70">
                      OPTIONAL / VENUE
                    </span>
                  )}
                </div>
                <h3 className="font-pixel text-xs leading-relaxed text-title sm:text-sm">
                  {activeStep.title}
                </h3>
                <p className="font-term text-base text-ink">{activeStep.detail}</p>
                <p className="font-term text-sm text-ink/65">Why: {activeStep.why}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  target={activeStep.primaryAction}
                  primary
                  healthChecking={healthChecking}
                  runningModels={runningModels}
                  onJump={onJump}
                  onRunHealth={onRunHealth}
                  onRunAllModels={onRunAllModels}
                />
                {activeStep.secondaryAction && (
                  <ActionButton
                    target={activeStep.secondaryAction}
                    healthChecking={healthChecking}
                    runningModels={runningModels}
                    onJump={onJump}
                    onRunHealth={onRunHealth}
                    onRunAllModels={onRunAllModels}
                  />
                )}
              </div>
            </div>

            {activeStep.manualKey && (
              <label className="inline-flex cursor-pointer items-center gap-2 border border-line/40 bg-panel px-3 py-1.5 font-term text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(manualChecks[activeStep.manualKey])}
                  onChange={() => onToggleManualCheck(activeStep.manualKey!)}
                  className="h-4 w-4 accent-acm"
                />
                <span>{activeStep.manualLabel ?? "Mark step as done"}</span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/20 pt-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!prevStep}
                  onClick={() => prevStep && setSelectedStepId(prevStep.id)}
                  className="btn btn-ghost text-xs disabled:opacity-40"
                >
                  ← PREV
                </button>
                <button
                  type="button"
                  disabled={!nextSeqStep}
                  onClick={() => nextSeqStep && setSelectedStepId(nextSeqStep.id)}
                  className="btn btn-ghost text-xs disabled:opacity-40"
                >
                  NEXT →
                </button>
              </div>

              {nextIncomplete && (
                <button
                  type="button"
                  onClick={() => setSelectedStepId(nextIncomplete.id)}
                  className="font-mono text-xs font-bold uppercase underline text-acm-dark"
                >
                  JUMP TO NEXT INCOMPLETE (STEP {nextIncomplete.order}) →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* FULL CHECKLIST MODE */}
      {mode === "checklist" && (
        <div className="grid gap-4 p-4 lg:grid-cols-2">
          {report.phases.map((phase) => (
            <div key={phase.id} className="border-2 border-line/50 bg-surface p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 border-b border-line/20 pb-2">
                <h3 className="font-pixel text-[11px] text-title">
                  {phase.number}. {phase.title.toUpperCase()}
                </h3>
                <span className="font-mono text-xs text-ink/70">
                  {phase.doneCount}/{phase.totalCount}
                </span>
              </div>
              <ul className="space-y-2">
                {phase.steps.map((step) => {
                  const badge = statusBadge(step.status);
                  return (
                    <li
                      key={step.id}
                      className="border border-line/30 bg-panel/60 p-2.5 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-40 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${badge.cls}`}
                            >
                              {badge.icon} {badge.label}
                            </span>
                            <span className="font-term text-base font-semibold text-title">
                              {step.order}. {step.title}
                            </span>
                          </div>
                          <p className="mt-0.5 font-term text-sm text-ink/75">{step.detail}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <ActionButton
                            target={step.primaryAction}
                            primary={step.status === "blocker"}
                            healthChecking={healthChecking}
                            runningModels={runningModels}
                            onJump={onJump}
                            onRunHealth={onRunHealth}
                            onRunAllModels={onRunAllModels}
                          />
                          {step.secondaryAction && (
                            <ActionButton
                              target={step.secondaryAction}
                              healthChecking={healthChecking}
                              runningModels={runningModels}
                              onJump={onJump}
                              onRunHealth={onRunHealth}
                              onRunAllModels={onRunAllModels}
                            />
                          )}
                        </div>
                      </div>
                      {step.manualKey && (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 font-term text-xs text-ink/80">
                          <input
                            type="checkbox"
                            checked={Boolean(manualChecks[step.manualKey])}
                            onChange={() => onToggleManualCheck(step.manualKey!)}
                            className="h-3.5 w-3.5 accent-acm"
                          />
                          <span>{step.manualLabel ?? "Mark as done"}</span>
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
