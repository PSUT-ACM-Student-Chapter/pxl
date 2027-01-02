"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  reindexIcpcContestCasAction,
  setAllIcpcProblemsJudgingModeAction,
  setIcpcContestJudgeBackendAction,
  setIcpcProblemCanonicalOrderAction,
  setIcpcProblemJudgingModeAction,
} from "@/app/icpc/actions";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import { resolveProblemJudgingMode, type IcpcJudgeBackend, type IcpcJudgingMode } from "@/lib/icpc-rules";
import { confirmIcpcJudgingMode } from "@/lib/state-confirm";

export type NativeEngineSummaryData = {
  judgeBackend: IcpcJudgeBackend;
  judgingMode: IcpcJudgingMode;
  activeSnapshotHash: string | null;
  configVersion: number;
  indexedProblems: number;
  totalProblems: number;
  onlineWorkers: number;
  totalWorkerSlots: number;
  pendingJobs: number;
  nativeSubmissions: number;
  problems: Array<{
    id: string;
    letter: string;
    title: string;
    judgingMode: IcpcJudgingMode | null;
    canonicalCaseOrder?: boolean;
    manifestSha256: string | null;
    judgeSpecHash: string | null;
    hasPackage: boolean;
    checkerKind?: "default" | "custom" | null;
    checkerProtocol?: "testlib" | "icpc" | null;
    checkerFlags?: string | null;
  }>;
};

const BACKEND_OPTIONS: Array<{
  value: IcpcJudgeBackend;
  label: string;
  caption: string;
}> = [
  {
    value: "native",
    label: "Native PXL",
    caption: "Arena DB + package cache + workers",
  },
  {
    value: "shadow",
    label: "Shadow Mode",
    caption: "Native primary + async DOMjudge backup",
  },
  {
    value: "domjudge",
    label: "DOMjudge",
    caption: "Legacy CLICS backend / backup",
  },
];

const MODE_OPTIONS: Array<{
  value: IcpcJudgingMode;
  label: string;
  short: string;
}> = [
  { value: "auto", label: "Auto", short: "Auto" },
  { value: "auto_manual", label: "Auto + Review", short: "Hybrid" },
  { value: "manual", label: "Manual Only", short: "Manual" },
];

export function NativeEnginePanel({
  slug,
  summary,
  contestStatus,
  onNotify,
}: {
  slug: string;
  summary: NativeEngineSummaryData;
  contestStatus?: string;
  onNotify?: (res: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [backend, setBackend] = useState<IcpcJudgeBackend>(summary.judgeBackend);
  const [confirmBackend, setConfirmBackend] = useState<IcpcJudgeBackend | null>(null);
  const [defaultMode, setDefaultMode] = useState<IcpcJudgingMode>(summary.judgingMode);
  const [problems, setProblems] = useState(summary.problems);
  const [snapshotHash, setSnapshotHash] = useState<string | null>(summary.activeSnapshotHash);
  const [indexedCount, setIndexedCount] = useState<number>(summary.indexedProblems);
  const [copiedHash, setCopiedHash] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showPerProblem, setShowPerProblem] = useState(false);

  // Resync local optimistic state whenever server props refresh from other Admin Studio tabs.
  useEffect(() => {
    const id = setTimeout(() => {
      setBackend(summary.judgeBackend);
      setDefaultMode(summary.judgingMode);
      setProblems(summary.problems);
      setSnapshotHash(summary.activeSnapshotHash);
      setIndexedCount(summary.indexedProblems);
    }, 0);
    return () => clearTimeout(id);
  }, [summary]);

  const busy = pendingKey !== null;
  const hasMixedOverrides = problems.some((p) => p.judgingMode !== null);
  const canonicalCount = problems.filter((p) => Boolean(p.canonicalCaseOrder)).length;

  const report = (res: { ok: boolean; message?: string; error?: string }) => {
    setFeedback({
      ok: res.ok,
      text: res.ok ? (res.message ?? "Updated.") : (res.error ?? "Action failed."),
    });
    onNotify?.(res);
  };

  const requestBackendChange = (next: IcpcJudgeBackend) => {
    if (next === backend || busy) return;
    setConfirmBackend(next);
  };

  const commitBackendChange = (next: IcpcJudgeBackend) => {
    if (next === backend || busy) return;
    setConfirmBackend(null);
    setPendingKey(`backend:${next}`);
    startTransition(async () => {
      try {
        const res = await setIcpcContestJudgeBackendAction(slug, next);
        if (res.ok) {
          setBackend(next);
          router.refresh();
        }
        report(res);
      } finally {
        setPendingKey(null);
      }
    });
  };

  const [pendingModeConfirm, setPendingModeConfirm] = useState<PendingConfirm | null>(null);

  const executeAllModeChange = (next: IcpcJudgingMode) => {
    if (busy) return;
    setPendingKey(`mode-all:${next}`);
    startTransition(async () => {
      try {
        const res = await setAllIcpcProblemsJudgingModeAction(slug, next);
        if (res.ok) {
          setDefaultMode(next);
          setProblems((prev) => prev.map((p) => ({ ...p, judgingMode: null })));
          router.refresh();
        }
        report(res);
      } finally {
        setPendingKey(null);
      }
    });
  };

  const handleAllModeChange = (next: IcpcJudgingMode) => {
    if (busy || (defaultMode === next && !hasMixedOverrides)) return;
    const copy = confirmIcpcJudgingMode({ next, scope: "all", contestStatus });
    setPendingModeConfirm({
      ...copy,
      onConfirm: () => executeAllModeChange(next),
    });
  };

  const executeProblemModeChange = (problemId: string, next: IcpcJudgingMode) => {
    if (busy) return;
    setPendingKey(`mode-prob:${problemId}:${next}`);
    startTransition(async () => {
      try {
        const res = await setIcpcProblemJudgingModeAction(slug, problemId, next);
        if (res.ok) {
          setProblems((prev) => prev.map((p) => (p.id === problemId ? { ...p, judgingMode: next } : p)));
          router.refresh();
        }
        report(res);
      } finally {
        setPendingKey(null);
      }
    });
  };

  const handleProblemModeChange = (problemId: string, next: IcpcJudgingMode) => {
    const current = problems.find((p) => p.id === problemId);
    const currentEff = resolveProblemJudgingMode(defaultMode, current?.judgingMode);
    if (busy || currentEff === next) return;
    const copy = confirmIcpcJudgingMode({
      next,
      scope: "problem",
      problemLetter: current?.letter,
      problemTitle: current?.title,
      contestStatus,
    });
    setPendingModeConfirm({
      ...copy,
      onConfirm: () => executeProblemModeChange(problemId, next),
    });
  };

  const handleProblemCanonicalOrderToggle = (problemId: string, nextCanonical: boolean) => {
    const current = problems.find((p) => p.id === problemId);
    if (busy || Boolean(current?.canonicalCaseOrder) === nextCanonical) return;
    setPendingKey(`order-prob:${problemId}:${nextCanonical ? "canonical" : "fast"}`);
    startTransition(async () => {
      try {
        const res = await setIcpcProblemCanonicalOrderAction(slug, problemId, nextCanonical);
        if (res.ok) {
          setProblems((prev) =>
            prev.map((p) => (p.id === problemId ? { ...p, canonicalCaseOrder: nextCanonical } : p)),
          );
          router.refresh();
        }
        report(res);
      } finally {
        setPendingKey(null);
      }
    });
  };

  const handleReindexCas = () => {
    if (busy) return;
    setPendingKey("reindex-cas");
    startTransition(async () => {
      try {
        const res = await reindexIcpcContestCasAction(slug);
        if (res.ok && res.data) {
          if (res.data.snapshotHash) setSnapshotHash(res.data.snapshotHash);
          setIndexedCount(res.data.totalIndexed);
          router.refresh();
        }
        report(res);
      } finally {
        setPendingKey(null);
      }
    });
  };

  const copyRootHash = () => {
    if (!snapshotHash) return;
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      setFeedback({ ok: false, text: "Clipboard unavailable in this browser context." });
      return;
    }
    void navigator.clipboard
      .writeText(snapshotHash)
      .then(() => {
        setCopiedHash(true);
        setTimeout(() => setCopiedHash(false), 1800);
      })
      .catch(() => {
        setFeedback({ ok: false, text: "Could not copy snapshot ID to clipboard." });
      });
  };

  const targetNeedsWorkersWarning =
    (confirmBackend === "native" || confirmBackend === "shadow") &&
    (summary.onlineWorkers === 0 || indexedCount < summary.totalProblems);

  return (
    <section
      aria-label="Judge Engine and Live Judging Mode"
      className="border-2 border-line bg-panel p-5 shadow-pixel-sm space-y-5"
    >
      {/* Header + Compact Health Pills */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-pixel text-sm text-title">JUDGE ENGINE &amp; LIVE MODE</h2>
          <p className="mt-0.5 font-term text-base text-ink/75">
            Switch judge engine or Manual ↔ Auto mode live with zero contest restart and zero unnecessary rejudges.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <span
            className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-bold ${
              summary.onlineWorkers > 0
                ? "border-emerald-600/60 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                : "border-control/70 bg-surface text-ink/80"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                summary.onlineWorkers > 0 ? "bg-emerald-500" : "bg-ink/45"
              }`}
            />
            {summary.onlineWorkers} worker{summary.onlineWorkers === 1 ? "" : "s"} ({summary.totalWorkerSlots} slots)
          </span>
          <span className="border border-control/70 bg-surface px-2.5 py-1 text-ink/85 tabular-nums">
            {summary.pendingJobs} queued · {summary.nativeSubmissions} native sub
            {summary.nativeSubmissions === 1 ? "" : "s"}
          </span>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.ok ? "status" : "alert"}
          aria-live={feedback.ok ? "polite" : "assertive"}
          className={`border-2 px-3.5 py-2 font-mono text-xs ${
            feedback.ok
              ? "border-emerald-600/60 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Row 1: Engine Selector + Live Contest Judging Mode */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="border border-control/70 bg-surface p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase text-ink/80">Active Judge Engine</span>
            <span className="font-mono text-[11px] text-ink/65">v{summary.configVersion}</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Active judge engine">
            {BACKEND_OPTIONS.map((opt) => {
              const active = backend === opt.value;
              const isSwitching = pendingKey === `backend:${opt.value}`;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  disabled={busy}
                  onClick={() => requestBackendChange(opt.value)}
                  className={`min-h-11 border-2 px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-60 ${
                    active
                      ? "border-acm bg-acm/12 text-title"
                      : "border-control/70 bg-panel text-ink/85 hover:border-acm"
                  }`}
                >
                  <div className="font-mono text-xs font-bold">
                    {isSwitching ? "Switching…" : opt.label}
                  </div>
                  <div className="mt-0.5 font-term text-xs leading-tight text-ink/70">{opt.caption}</div>
                </button>
              );
            })}
          </div>

          {confirmBackend && (
            <div
              role="alert"
              className="border-2 border-amber-500/80 bg-amber-500/10 p-3 space-y-2 font-mono text-xs text-amber-950 dark:text-amber-200"
            >
              <p className="font-bold">
                Switch judge engine to{" "}
                {BACKEND_OPTIONS.find((o) => o.value === confirmBackend)?.label ?? confirmBackend}?
              </p>
              {targetNeedsWorkersWarning && (
                <p className="font-term text-sm leading-snug">
                  {summary.onlineWorkers === 0
                    ? "Warning: 0 native workers are online right now — new submissions will queue until a worker joins."
                    : `Warning: only ${indexedCount}/${summary.totalProblems} problem packages are synced to the judge cache.`}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => commitBackendChange(confirmBackend)}
                  className="min-h-8 border-2 border-acm bg-acm px-3 py-1 font-mono text-xs font-bold text-white hover:opacity-90 disabled:opacity-50"
                >
                  Confirm Switch
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmBackend(null)}
                  className="min-h-8 border border-control/70 bg-panel px-3 py-1 font-mono text-xs font-bold text-ink hover:border-line"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="border border-control bg-surface p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold uppercase text-ink/80">
                Live Judging Mode (All Problems)
              </span>
              {hasMixedOverrides && (
                <span className="border border-amber-700 dark:border-amber-400 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-950 dark:text-amber-200">
                  Mixed
                </span>
              )}
              {canonicalCount > 0 && (
                <span className="border border-amber-700 dark:border-amber-400 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-950 dark:text-amber-200 tabular-nums">
                  {canonicalCount} Canonical
                </span>
              )}
            </div>
            {problems.length > 0 && (
              <button
                type="button"
                aria-expanded={showPerProblem}
                aria-controls="icpc-per-problem-controls"
                onClick={() => setShowPerProblem((v) => !v)}
                className="min-h-8 px-1.5 py-1 font-mono text-[11px] font-bold text-acm-dark underline hover:text-title focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
              >
                {showPerProblem ? "Hide per-problem" : `Per-problem (${problems.length})`}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="Contest judging mode">
            {MODE_OPTIONS.map((opt) => {
              const active = defaultMode === opt.value && !hasMixedOverrides;
              const isSaving = pendingKey === `mode-all:${opt.value}`;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  aria-busy={isSaving}
                  disabled={busy}
                  onClick={() => handleAllModeChange(opt.value)}
                  className={`min-h-10 border-2 px-3 py-2 font-mono text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-60 ${
                    active
                      ? "border-acm bg-acm text-white"
                      : "border-control bg-panel text-ink/90 hover:border-acm"
                  }`}
                >
                  {isSaving ? "Saving…" : opt.label}
                </button>
              );
            })}
          </div>
          <p className="font-term text-xs text-ink/75">
            Switching to <strong>Auto</strong> preserves finalized manual verdicts, publishes ready auto-verdicts
            immediately, and queues only unjudged submissions.
          </p>
        </div>
      </div>

      {/* Collapsible Per-Problem Mode & Testcase Order Switcher */}
      {showPerProblem && problems.length > 0 && (
        <div
          id="icpc-per-problem-controls"
          className="border border-control bg-surface p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono text-xs font-bold uppercase text-ink/85">
              Per-Problem Live Mode &amp; Testcase Order
            </div>
            <span className="font-term text-xs text-ink/80">
              Fast runs likely-failing tests first (same AC/penalty; failing verdict may differ). Canonical runs tests in numbered order.
              {backend === "domjudge" ? " (Applies when Native PXL or Shadow mode is active.)" : ""}
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {problems.map((p) => {
              const eff = resolveProblemJudgingMode(defaultMode, p.judgingMode);
              const isCanonical = Boolean(p.canonicalCaseOrder);
              const fastSaving = pendingKey === `order-prob:${p.id}:fast`;
              const canonSaving = pendingKey === `order-prob:${p.id}:canonical`;
              return (
                <div
                  key={p.id}
                  className="flex flex-col gap-2 border border-control bg-panel px-2.5 py-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
                      <span className="shrink-0 font-mono text-xs font-black text-title">{p.letter}</span>
                      <span className="block truncate font-term text-sm text-ink/85" title={p.title}>
                        {p.title}
                      </span>
                    </div>
                    <div
                      className="flex shrink-0 gap-1"
                      role="group"
                      aria-label={`Judging mode for Problem ${p.letter}`}
                    >
                      {MODE_OPTIONS.map((opt) => {
                        const active = eff === opt.value;
                        const modeSaving = pendingKey === `mode-prob:${p.id}:${opt.value}`;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            aria-busy={modeSaving}
                            disabled={busy}
                            onClick={() => handleProblemModeChange(p.id, opt.value)}
                            className={`min-h-8 border px-2 py-1 font-mono text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed ${
                              active
                                ? "border-acm-dark bg-acm-dark text-white dark:text-console"
                                : "border-control bg-surface text-ink hover:border-acm"
                            }`}
                          >
                            {modeSaving ? `${opt.short}…` : opt.short}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-2">
                    <span className="font-mono text-[11px] uppercase text-ink/80">Checker</span>
                    {p.checkerKind === "custom" ? (
                      <span className="shrink-0 whitespace-nowrap border border-sky-700/60 bg-sky-500/12 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-900 dark:border-sky-400/60 dark:text-sky-200">
                        {p.checkerProtocol === "testlib"
                          ? "Custom · testlib.h"
                          : p.checkerProtocol === "icpc"
                            ? "Custom · ICPC"
                            : "Custom"}
                      </span>
                    ) : p.checkerKind === "default" ? (
                      <span className="shrink-0 whitespace-nowrap border border-control/70 bg-surface px-2 py-0.5 font-mono text-[11px] font-bold text-ink/85">
                        {p.checkerFlags?.toLowerCase().includes("1e-9")
                          ? "Float ±1e-9"
                          : p.checkerFlags?.toLowerCase().includes("1e-6")
                            ? "Float ±1e-6"
                            : p.checkerFlags?.toLowerCase().includes("1e-4")
                              ? "Float ±1e-4"
                              : "Standard"}
                      </span>
                    ) : (
                      <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-ink/75">Not synced</span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-2">
                    <span className="font-mono text-[11px] uppercase text-ink/80">Testcase Order</span>
                    <div
                      className="flex shrink-0 gap-1.5"
                      role="group"
                      aria-label={`Testcase order for Problem ${p.letter}`}
                    >
                      <button
                        type="button"
                        aria-pressed={!isCanonical}
                        aria-busy={fastSaving}
                        disabled={busy}
                        onClick={() => handleProblemCanonicalOrderToggle(p.id, false)}
                        className={`min-h-8 border-2 px-2 py-1 font-mono text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed ${
                          !isCanonical
                            ? "border-emerald-700 dark:border-emerald-400 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                            : "border-control bg-surface text-ink hover:border-acm"
                        }`}
                      >
                        {fastSaving ? "Fast…" : "Fast"}
                      </button>
                      <button
                        type="button"
                        aria-pressed={isCanonical}
                        aria-busy={canonSaving}
                        disabled={busy}
                        onClick={() => handleProblemCanonicalOrderToggle(p.id, true)}
                        className={`min-h-8 border-2 px-2 py-1 font-mono text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed ${
                          isCanonical
                            ? "border-amber-700 dark:border-amber-400 bg-amber-500/15 text-amber-900 dark:text-amber-200"
                            : "border-control bg-surface text-ink hover:border-acm"
                        }`}
                      >
                        {canonSaving ? "Canonical…" : "Canonical"}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Row 2: Compact Package Snapshot Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-control/70 bg-surface px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <span className="font-bold uppercase text-ink/80">Package Snapshot</span>
          <span className="border border-control/70 bg-panel px-2 py-0.5 text-ink/85 tabular-nums">
            {indexedCount}/{summary.totalProblems} synced
          </span>
          {snapshotHash ? (
            <button
              type="button"
              onClick={copyRootHash}
              title={snapshotHash}
              aria-label={`Copy package snapshot ID ${snapshotHash.slice(0, 12)}`}
              className="min-h-7 border border-control/70 bg-panel px-2 py-0.5 text-ink/85 hover:border-acm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm"
            >
              id:{snapshotHash.slice(0, 12)}… {copiedHash ? "✓ Copied" : "Copy"}
            </button>
          ) : (
            <span className="text-ink/65">Not synced yet</span>
          )}
        </div>
        <button
          type="button"
          disabled={busy || summary.totalProblems === 0}
          onClick={handleReindexCas}
          className="min-h-9 border-2 border-line bg-panel px-3 py-1 font-mono text-xs font-bold text-title transition-colors hover:border-acm hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50"
        >
          {pendingKey === "reindex-cas" ? "Syncing…" : "Sync Packages to Judge Cache"}
        </button>
      </div>
      <PendingConfirmModal
        pending={pendingModeConfirm}
        onClear={() => setPendingModeConfirm(null)}
        confirmDisabled={busy}
      />
    </section>
  );
}
