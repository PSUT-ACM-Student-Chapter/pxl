"use client";

import { useRouter } from "next/navigation";
import { type KeyboardEvent, useEffect, useId, useRef, useState, useTransition } from "react";
import {
  cancelIcpcRejudgesAction,
  commitIcpcTestcasePreviewAction,
  discardIcpcTestcasePreviewAction,
  enqueueIcpcSurgicalRejudgeAction,
  runIcpcReadinessDrillAction,
  stageIcpcTestcasePreviewAction,
} from "@/app/icpc/actions";
import { ConfirmModal } from "@/components/ConfirmButton";
import type {
  ContestReadinessReport,
  ReadinessCheckStatus,
  ShadowVerdictDiffSummary,
} from "@/lib/icpc-native-ops";
import type { TestcasePreviewSummary } from "@/lib/icpc-testcase-preview";

type OpsTab = "preview" | "rejudge" | "readiness";

const OPS_TABS: ReadonlyArray<{ id: OpsTab; label: string }> = [
  { id: "preview", label: "Testcase Preview" },
  { id: "rejudge", label: "Rejudge & Shadow" },
  { id: "readiness", label: "Green Light Check" },
];

const REJUDGE_VERDICTS = ["AC", "WA", "TLE", "MLE", "RTE", "CE", "JUDGE_ERROR"] as const;
const DEFAULT_REJUDGE_VERDICTS = ["JUDGE_ERROR", "TLE"];

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm";
const FIELD_FOCUS =
  "focus:border-acm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm";

const READINESS_BADGE: Record<ReadinessCheckStatus, { label: string; cls: string }> = {
  pass: {
    label: "READY",
    cls: "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  },
  warn: {
    label: "CHECK",
    cls: "border-amber-600/60 bg-amber-500/15 text-amber-900 dark:text-amber-200",
  },
  fail: {
    label: "BLOCKED",
    cls: "border-signal bg-signal/10 text-signal",
  },
};

const PREVIEW_STATUS_CLS: Record<TestcasePreviewSummary["status"], string> = {
  running: "border-amber-600/60 bg-amber-500/15 text-amber-900 dark:text-amber-200",
  ready: "border-acm bg-acm/12 text-title",
  committed: "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  discarded: "border-control/70 bg-panel text-ink/60",
};

const SCOPE_LABELS: Record<TestcasePreviewSummary["targetScope"], string> = {
  models_only: "Models only",
  models_and_ac: "Models + AC",
  all_submissions: "Models + All",
};

function nextTestcaseName(current: string): string {
  const trimmed = current.trim();
  const match = trimmed.match(/^(.*?)(\d+)$/);
  if (!match) return trimmed ? `${trimmed}_02` : "edge_02";
  const prefix = match[1];
  const digits = match[2];
  const nextNum = String(Number.parseInt(digits, 10) + 1).padStart(digits.length, "0");
  return `${prefix}${nextNum}`.slice(0, 64);
}

function formatCheckedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function NativeOpsPanel({
  slug,
  judgeBackend,
  problems,
  previews,
  shadowDiff,
  initialReadiness,
  onNotify,
}: {
  slug: string;
  judgeBackend: "domjudge" | "native" | "shadow";
  problems: Array<{ id: string; letter: string; title: string }>;
  previews: TestcasePreviewSummary[];
  shadowDiff: ShadowVerdictDiffSummary | null;
  initialReadiness: ContestReadinessReport | null;
  onNotify?: (res: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const router = useRouter();
  const idPrefix = useId();
  const [, startTransition] = useTransition();
  const [isRefreshing, startRefreshTransition] = useTransition();
  const [tab, setTab] = useState<OpsTab>("preview");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const tabRefs = useRef<Record<OpsTab, HTMLButtonElement | null>>({
    preview: null,
    rejudge: null,
    readiness: null,
  });

  // Tab 1: Shadow Testcase Impact Preview form state
  const [previewProbId, setPreviewProbId] = useState<string>(problems[0]?.id ?? "");
  const [testcaseName, setTestcaseName] = useState("edge_01");
  const [groupName, setGroupName] = useState<"secret" | "sample">("secret");
  const [targetScope, setTargetScope] = useState<"models_only" | "models_and_ac" | "all_submissions">(
    "models_and_ac",
  );
  const [inputText, setInputText] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [confirmCommit, setConfirmCommit] = useState<{
    previewId: string;
    applyMode: "fast_apply" | "full_rejudge";
  } | null>(null);

  // Tab 2: Surgical Rejudge state
  const [rejudgeProbId, setRejudgeProbId] = useState<string>("");
  const [selectedVerdicts, setSelectedVerdicts] = useState<string[]>(DEFAULT_REJUDGE_VERDICTS);
  const [rejudgeLang, setRejudgeLang] = useState<string>("");
  const [forceFresh, setForceFresh] = useState<boolean>(true);
  const [rejudgePool, setRejudgePool] = useState<"official" | "reference">("official");
  const [confirmAcRejudge, setConfirmAcRejudge] = useState<boolean>(false);

  // Tab 3: Pre-Contest Green Light Readiness state
  const [readiness, setReadiness] = useState<ContestReadinessReport | null>(initialReadiness);

  // Derive valid problem IDs during render so deleted/re-imported problems never leave dead IDs.
  const effectivePreviewProbId = problems.some((p) => p.id === previewProbId)
    ? previewProbId
    : (problems[0]?.id ?? "");
  const effectiveRejudgeProbId =
    rejudgeProbId && problems.some((p) => p.id === rejudgeProbId) ? rejudgeProbId : "";

  const busy = busyKey !== null;

  useEffect(() => {
    if (!confirmCommit && !confirmAcRejudge) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmCommit(null);
        setConfirmAcRejudge(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmCommit, confirmAcRejudge]);

  const report = (res: { ok: boolean; message?: string; error?: string }) => {
    setFeedback({
      ok: res.ok,
      text: res.ok ? (res.message ?? "Done.") : (res.error ?? "Action failed."),
    });
    onNotify?.(res);
  };

  const switchTab = (next: OpsTab) => {
    setTab(next);
    setConfirmCommit(null);
    setConfirmAcRejudge(false);
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (currentIdx + 1) % OPS_TABS.length;
    else if (e.key === "ArrowLeft") nextIdx = (currentIdx - 1 + OPS_TABS.length) % OPS_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = OPS_TABS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const target = OPS_TABS[nextIdx];
      switchTab(target.id);
      tabRefs.current[target.id]?.focus();
    }
  };

  const handleRefresh = () => {
    startRefreshTransition(() => {
      router.refresh();
    });
  };

  const handleStagePreview = () => {
    if (busy || !effectivePreviewProbId) return;
    setBusyKey("stage");
    startTransition(async () => {
      try {
        const res = await stageIcpcTestcasePreviewAction(slug, {
          problemId: effectivePreviewProbId,
          testcaseName,
          groupName,
          inputText,
          answerText,
          targetScope,
        });
        report(res);
        if (res.ok) {
          setInputText("");
          setAnswerText("");
          setTestcaseName((prev) => nextTestcaseName(prev));
          router.refresh();
        }
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleCommitPreview = (previewId: string, applyMode: "fast_apply" | "full_rejudge") => {
    if (busy) return;
    setConfirmCommit(null);
    setBusyKey(`commit:${previewId}`);
    startTransition(async () => {
      try {
        const res = await commitIcpcTestcasePreviewAction(slug, { previewId, applyMode });
        report(res);
        if (res.ok) router.refresh();
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleDiscardPreview = (previewId: string) => {
    if (busy) return;
    setConfirmCommit(null);
    setBusyKey(`discard:${previewId}`);
    startTransition(async () => {
      try {
        const res = await discardIcpcTestcasePreviewAction(slug, previewId);
        report(res);
        if (res.ok) router.refresh();
      } finally {
        setBusyKey(null);
      }
    });
  };

  const toggleVerdict = (v: string) => {
    setConfirmAcRejudge(false);
    setSelectedVerdicts((prev) => (prev.includes(v) ? prev.filter((x) => x !== v) : [...prev, v]));
  };

  const executeRejudge = () => {
    if (busy || selectedVerdicts.length === 0) return;
    setConfirmAcRejudge(false);
    setBusyKey("rejudge");
    startTransition(async () => {
      try {
        const res = await enqueueIcpcSurgicalRejudgeAction(slug, {
          problemId: effectiveRejudgeProbId || null,
          verdicts: selectedVerdicts,
          language: rejudgeLang || null,
          forceFreshRun: forceFresh,
          requiredPool: rejudgePool,
        });
        report(res);
        if (res.ok) router.refresh();
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleRejudgeClick = () => {
    if (busy || selectedVerdicts.length === 0) return;
    if (selectedVerdicts.includes("AC") && !confirmAcRejudge) {
      setConfirmAcRejudge(true);
      return;
    }
    executeRejudge();
  };

  const [confirmCancelRejudges, setConfirmCancelRejudges] = useState(false);

  const executeCancelRejudges = () => {
    if (busy) return;
    setConfirmAcRejudge(false);
    setBusyKey("cancel-rejudge");
    startTransition(async () => {
      try {
        const res = await cancelIcpcRejudgesAction(slug);
        report(res);
        if (res.ok) router.refresh();
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleCancelRejudges = () => {
    if (busy) return;
    setConfirmCancelRejudges(true);
  };

  const handleRunReadiness = () => {
    if (busy) return;
    setBusyKey("readiness");
    startTransition(async () => {
      try {
        const res = await runIcpcReadinessDrillAction(slug);
        report(res);
        if (res.ok && res.data) {
          setReadiness(res.data);
        }
      } finally {
        setBusyKey(null);
      }
    });
  };

  const activeTabId = `${idPrefix}-tab-${tab}`;
  const activePanelId = `${idPrefix}-panel-${tab}`;

  return (
    <section
      aria-label="Testcase Previews, Rejudge and Readiness"
      className="border-2 border-line bg-panel p-5 sm:p-6 shadow-pixel-sm space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-pixel text-sm text-title">TESTCASE PREVIEWS, REJUDGE &amp; READINESS</h2>
          <p className="font-term text-base text-ink/80">
            Dry-run new testcases before adding them, run filtered rejudges, inspect Shadow Mode parity, and verify pre-contest readiness.
          </p>
        </div>

        <div role="tablist" aria-label="Native operations tools" className="flex flex-wrap items-center gap-1.5">
          {OPS_TABS.map((t, idx) => {
            const isSelected = tab === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                id={`${idPrefix}-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`${idPrefix}-panel-${t.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => switchTab(t.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`min-h-8 border-2 px-3 py-1 font-mono text-xs font-bold transition-colors ${FOCUS_RING} ${
                  isSelected
                    ? "border-acm bg-acm/12 text-title"
                    : "border-control/70 bg-surface text-ink/80 hover:border-acm"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.ok ? "status" : "alert"}
          aria-live={feedback.ok ? "polite" : "assertive"}
          className={`border-2 px-3 py-2 font-mono text-xs ${
            feedback.ok
              ? "border-emerald-600/60 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: SHADOW TESTCASE IMPACT PREVIEW */}
      {tab === "preview" && (
        <div
          id={activePanelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          tabIndex={0}
          className="space-y-4 focus:outline-none"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleStagePreview();
            }}
            className="border-2 border-control/70 bg-surface p-4 space-y-3"
          >
            <h3 className="font-pixel text-xs text-title">STAGE DRAFT TESTCASE (DRY-RUN)</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Problem</span>
                <select
                  value={effectivePreviewProbId}
                  onChange={(e) => setPreviewProbId(e.target.value)}
                  className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                >
                  {problems.length === 0 && <option value="">No problems yet</option>}
                  {problems.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.letter} · {p.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Testcase Name</span>
                <input
                  type="text"
                  value={testcaseName}
                  onChange={(e) => setTestcaseName(e.target.value)}
                  placeholder="edge_01"
                  maxLength={64}
                  className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                />
              </label>

              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Group</span>
                <select
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value as "secret" | "sample")}
                  className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                >
                  <option value="secret">Secret (judging)</option>
                  <option value="sample">Sample (visible)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Test Against</span>
                <select
                  value={targetScope}
                  onChange={(e) =>
                    setTargetScope(e.target.value as "models_only" | "models_and_ac" | "all_submissions")
                  }
                  className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                >
                  <option value="models_and_ac">Model Solutions + Accepted</option>
                  <option value="all_submissions">Model Solutions + All Submissions</option>
                  <option value="models_only">Model Solutions Only</option>
                </select>
              </label>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Draft Input (.in)</span>
                <textarea
                  rows={4}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Paste testcase input…"
                  className={`w-full border-2 border-control/70 bg-panel p-2.5 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                />
              </label>
              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Expected Output (.ans)</span>
                <textarea
                  rows={4}
                  value={answerText}
                  onChange={(e) => setAnswerText(e.target.value)}
                  placeholder="Paste expected answer…"
                  className={`w-full border-2 border-control/70 bg-panel p-2.5 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-term text-xs text-ink/75">
                Live contest packages are NOT modified until you click Commit below.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || isRefreshing}
                  onClick={handleRefresh}
                  className={`min-h-8 border-2 border-control/70 bg-panel px-3 py-1 font-mono text-xs font-bold text-ink hover:border-acm disabled:opacity-50 ${FOCUS_RING}`}
                >
                  {isRefreshing ? "Refreshing…" : "Refresh Results"}
                </button>
                <button
                  type="submit"
                  disabled={busy || !effectivePreviewProbId || !inputText.trim() || !answerText.trim()}
                  className={`min-h-8 border-2 border-acm bg-acm px-3.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 ${FOCUS_RING}`}
                >
                  {busyKey === "stage" ? "Starting Dry-Run…" : "Preview Impact"}
                </button>
              </div>
            </div>
          </form>

          {/* Staged / recent previews list */}
          {previews.length === 0 ? (
            <div className="border border-dashed border-control/70 bg-surface/60 p-4 text-center font-term text-sm text-ink/80">
              No draft testcase previews yet. Stage a testcase above to see which solutions or AC verdicts would flip before committing.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-pixel text-xs text-title">STAGED &amp; RECENT PREVIEWS</h3>
                <button
                  type="button"
                  disabled={busy || isRefreshing}
                  onClick={handleRefresh}
                  className={`min-h-8 border border-control/70 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-ink hover:border-acm disabled:opacity-50 ${FOCUS_RING}`}
                >
                  {isRefreshing ? "Refreshing…" : "Refresh List"}
                </button>
              </div>

              {previews.map((pv) => {
                const pct =
                  pv.totalTargets > 0
                    ? Math.min(100, Math.round((pv.completedTargets / pv.totalTargets) * 100))
                    : 100;
                const canFinalize = pv.status === "ready" || pv.status === "running";
                const canFastApply =
                  pv.status === "ready" &&
                  pv.completedTargets >= pv.totalTargets &&
                  pv.targetScope !== "models_only";
                const fastApplyDisabledReason =
                  pv.targetScope === "models_only"
                    ? "Fast Apply requires testing against AC or all submissions (not models only)."
                    : pv.status !== "ready" || pv.completedTargets < pv.totalTargets
                      ? "Wait until all preview targets finish running before using Fast Apply."
                      : undefined;
                const modelFlippedCount = pv.results.filter(
                  (r) => r.targetKind === "model_solution" && r.verdictChanged,
                ).length;
                const isConfirming = confirmCommit?.previewId === pv.id;
                const isCommittingRow = busyKey === `commit:${pv.id}`;
                const isDiscardingRow = busyKey === `discard:${pv.id}`;
                const shownResults = pv.results.slice(0, 20);

                return (
                  <div key={pv.id} className="border border-control/70 bg-surface p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="max-w-full truncate font-pixel text-xs text-title">
                          {pv.problemLetter} · {pv.groupName}/{pv.testcaseName}
                        </span>
                        <span
                          className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${PREVIEW_STATUS_CLS[pv.status]}`}
                        >
                          {pv.status}
                        </span>
                        <span className="border border-control/70 bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink/80">
                          {SCOPE_LABELS[pv.targetScope]}
                        </span>
                        <span className="font-mono text-xs text-ink/80 tabular-nums">
                          {pv.completedTargets}/{pv.totalTargets} checked ({pct}%)
                        </span>
                        {pv.flippedCount > 0 ? (
                          <span className="border border-amber-600/60 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-900 dark:text-amber-200 tabular-nums">
                            {pv.flippedCount} verdict flip{pv.flippedCount === 1 ? "" : "s"}
                          </span>
                        ) : (
                          <span className="border border-emerald-600/60 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                            0 flips
                          </span>
                        )}
                      </div>

                      {canFinalize && (
                        <div
                          role="group"
                          aria-label={`Actions for ${pv.problemLetter} ${pv.groupName}/${pv.testcaseName}`}
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          <button
                            type="button"
                            disabled={busy || !canFastApply}
                            title={fastApplyDisabledReason}
                            aria-label={`Commit and fast apply ${pv.groupName}/${pv.testcaseName} to problem ${pv.problemLetter}`}
                            onClick={() => setConfirmCommit({ previewId: pv.id, applyMode: "fast_apply" })}
                            className={`min-h-8 border-2 border-acm bg-acm px-2.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            {isCommittingRow ? "Committing…" : "Commit & Fast Apply"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Commit and full rejudge ${pv.groupName}/${pv.testcaseName} on problem ${pv.problemLetter}`}
                            onClick={() => setConfirmCommit({ previewId: pv.id, applyMode: "full_rejudge" })}
                            className={`min-h-8 border border-control/70 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-ink hover:border-acm disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            {isCommittingRow ? "Committing…" : "Commit & Full Rejudge"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Discard draft testcase ${pv.groupName}/${pv.testcaseName}`}
                            onClick={() => handleDiscardPreview(pv.id)}
                            className={`min-h-8 border border-rose-600/60 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-rose-800 dark:text-rose-300 hover:border-rose-600 disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            {isDiscardingRow ? "Discarding…" : "Discard"}
                          </button>
                        </div>
                      )}
                    </div>

                    {isConfirming && confirmCommit && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500/80 bg-amber-500/10 px-3 py-2"
                      >
                        <div className="space-y-0.5">
                          <p className="font-term text-xs text-amber-950 dark:text-amber-200">
                            Publish <span className="font-bold">{pv.groupName}/{pv.testcaseName}</span> to live Problem{" "}
                            {pv.problemLetter} (
                            {confirmCommit.applyMode === "fast_apply"
                              ? "immediately applying verified flips"
                              : "rejudging all submissions"}
                            )?
                          </p>
                          {pv.status === "running" && (
                            <p className="font-mono text-[11px] font-bold text-signal">
                              Warning: Dry-run is still in progress ({pv.completedTargets}/{pv.totalTargets} checked). Remaining preview jobs will be canceled.
                            </p>
                          )}
                          {modelFlippedCount > 0 && (
                            <p className="font-mono text-[11px] font-bold text-signal">
                              Warning: {modelFlippedCount} model solution{modelFlippedCount === 1 ? "" : "s"} changed verdict on this testcase. Double-check the .in/.ans files before publishing.
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleCommitPreview(pv.id, confirmCommit.applyMode)}
                            className={`min-h-8 border-2 border-acm bg-acm px-2.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            {isCommittingRow ? "Committing…" : "Confirm Commit"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmCommit(null)}
                            className={`min-h-8 border border-control/70 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-ink hover:border-acm disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {shownResults.length > 0 && (
                      <div className="overflow-x-auto border border-control/70 bg-panel">
                        <table className="w-full text-left font-mono text-xs">
                          <caption className="sr-only">
                            Dry-run verdict impact for {pv.problemLetter} {pv.groupName}/{pv.testcaseName}
                          </caption>
                          <thead className="border-b border-line bg-surface/80 text-[11px] uppercase text-ink/80">
                            <tr>
                              <th scope="col" className="px-2.5 py-1.5">Target</th>
                              <th scope="col" className="px-2.5 py-1.5">Before</th>
                              <th scope="col" className="px-2.5 py-1.5">After</th>
                              <th scope="col" className="px-2.5 py-1.5">Time</th>
                              <th scope="col" className="px-2.5 py-1.5">Note</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {shownResults.map((r) => {
                              const afterCls = r.verdictChanged
                                ? "text-amber-900 dark:text-amber-200"
                                : r.newVerdict === "AC"
                                  ? "text-emerald-800 dark:text-emerald-300"
                                  : "text-ink";
                              return (
                                <tr key={r.id} className={r.verdictChanged ? "bg-amber-500/10" : ""}>
                                  <td className="px-2.5 py-1.5 text-ink">{r.label}</td>
                                  <td className="px-2.5 py-1.5 text-ink/80">{r.oldVerdict}</td>
                                  <td className={`px-2.5 py-1.5 font-bold ${afterCls}`}>
                                    {r.newVerdict}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-ink/80 tabular-nums">
                                    {r.runTimeMs != null ? `${r.runTimeMs}ms` : "—"}
                                  </td>
                                  <td
                                    title={r.checkerMessage ?? undefined}
                                    className="px-2.5 py-1.5 text-ink/75 max-w-[260px] truncate"
                                  >
                                    {r.checkerMessage ?? "—"}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        {pv.results.length > 20 && (
                          <div className="border-t border-line bg-surface/60 px-2.5 py-1.5 font-mono text-[11px] text-ink/75 tabular-nums">
                            Showing first 20 of {pv.results.length} results (flips listed first).
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SURGICAL FILTERED REJUDGE + SHADOW VERDICT-DIFF */}
      {tab === "rejudge" && (
        <div
          id={activePanelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          tabIndex={0}
          className="space-y-4 focus:outline-none"
        >
          <div className="border-2 border-control/70 bg-surface p-4 space-y-3.5">
            <h3 className="font-pixel text-xs text-title">SURGICAL FILTERED REJUDGE</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Problem</span>
                <select
                  value={effectiveRejudgeProbId}
                  onChange={(e) => {
                    setConfirmAcRejudge(false);
                    setRejudgeProbId(e.target.value);
                  }}
                  className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                >
                  <option value="">All problems</option>
                  {problems.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.letter} · {p.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Language</span>
                <select
                  value={rejudgeLang}
                  onChange={(e) => {
                    setConfirmAcRejudge(false);
                    setRejudgeLang(e.target.value);
                  }}
                  className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                >
                  <option value="">All languages</option>
                  <option value="cpp">C++</option>
                  <option value="java">Java</option>
                  <option value="python">Python</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-mono text-[11px] uppercase text-ink/80">Target Pool</span>
                <select
                  value={rejudgePool}
                  onChange={(e) => setRejudgePool(e.target.value as "official" | "reference")}
                  className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
                >
                  <option value="official">Official + Reference</option>
                  <option value="reference">Reference Only (Canonical)</option>
                </select>
              </label>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] uppercase text-ink/80">Filter by Current Verdict</span>
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmAcRejudge(false);
                      setSelectedVerdicts([...REJUDGE_VERDICTS]);
                    }}
                    className={`underline text-ink/80 hover:text-title ${FOCUS_RING}`}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmAcRejudge(false);
                      setSelectedVerdicts([...DEFAULT_REJUDGE_VERDICTS]);
                    }}
                    className={`underline text-ink/80 hover:text-title ${FOCUS_RING}`}
                  >
                    Reset
                  </button>
                </div>
              </div>
              <div role="group" aria-label="Filter verdicts to rejudge" className="flex flex-wrap gap-1.5">
                {REJUDGE_VERDICTS.map((v) => {
                  const active = selectedVerdicts.includes(v);
                  return (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleVerdict(v)}
                      className={`min-h-8 border-2 px-2.5 py-1 font-mono text-xs font-bold transition-colors ${FOCUS_RING} ${
                        active
                          ? "border-acm bg-acm/12 text-title"
                          : "border-control/70 bg-panel text-ink/80 hover:border-acm"
                      }`}
                    >
                      {v}
                    </button>
                  );
                })}
              </div>
              {selectedVerdicts.length === 0 && (
                <p className="font-mono text-[11px] text-signal">
                  Select at least one verdict to target with this rejudge.
                </p>
              )}
            </div>

            {confirmAcRejudge && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500/80 bg-amber-500/10 px-3 py-2"
              >
                <p className="font-term text-xs text-amber-950 dark:text-amber-200">
                  <span className="font-bold">AC</span> is included in this rejudge filter. Rejudging accepted submissions can change live team rankings. Proceed?
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={executeRejudge}
                    className={`min-h-8 border-2 border-acm bg-acm px-2.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 ${FOCUS_RING}`}
                  >
                    Confirm Rejudge
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmAcRejudge(false)}
                    className={`min-h-8 border border-control/70 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-ink hover:border-acm disabled:opacity-50 ${FOCUS_RING}`}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex min-h-8 items-center gap-2 font-term text-xs text-ink/85 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceFresh}
                  onChange={(e) => setForceFresh(e.target.checked)}
                  className={`h-4 w-4 shrink-0 accent-acm ${FOCUS_RING}`}
                />
                Force fresh execution (bypass cached verdicts; locked manual decisions stay preserved)
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCancelRejudges}
                  className={`min-h-8 border border-rose-600/60 bg-panel px-3 py-1 font-mono text-xs font-bold text-rose-800 dark:text-rose-300 hover:border-rose-600 disabled:opacity-50 ${FOCUS_RING}`}
                >
                  {busyKey === "cancel-rejudge" ? "Canceling…" : "Cancel Queued Rejudges"}
                </button>
                <button
                  type="button"
                  disabled={busy || selectedVerdicts.length === 0}
                  onClick={handleRejudgeClick}
                  className={`min-h-8 border-2 border-acm bg-acm px-3.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 ${FOCUS_RING}`}
                >
                  {busyKey === "rejudge" ? "Enqueuing…" : "Enqueue Filtered Rejudge"}
                </button>
              </div>
            </div>
          </div>

          {/* Shadow Mode Verdict Parity */}
          {shadowDiff ? (
            <div className="border-2 border-control/70 bg-surface p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-pixel text-xs text-title">SHADOW MODE VERDICT PARITY (NATIVE VS DOMJUDGE)</h3>
                <div className="flex flex-wrap items-center gap-2">
                  {shadowDiff.pendingComparisonCount > 0 && (
                    <span className="border border-control/70 bg-panel px-2 py-0.5 font-mono text-[11px] text-ink/80 tabular-nums">
                      {shadowDiff.pendingComparisonCount} awaiting pair
                    </span>
                  )}
                  <span
                    className={`border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                      shadowDiff.parityStatus === "green"
                        ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                        : shadowDiff.parityStatus === "critical"
                          ? "border-signal bg-signal/10 text-signal"
                          : shadowDiff.parityStatus === "warn"
                            ? "border-amber-600/60 bg-amber-500/15 text-amber-900 dark:text-amber-200"
                            : "border-control/70 bg-panel text-ink/80"
                    }`}
                  >
                    {shadowDiff.comparedCount === 0
                      ? "NO PAIRED RUNS YET"
                      : `${shadowDiff.matchedCount}/${shadowDiff.comparedCount} MATCHED (${shadowDiff.mismatchRatePct}% DIFF)`}
                  </span>
                  <button
                    type="button"
                    disabled={busy || isRefreshing}
                    onClick={handleRefresh}
                    className={`min-h-8 border border-control/70 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-ink hover:border-acm disabled:opacity-50 ${FOCUS_RING}`}
                  >
                    {isRefreshing ? "Refreshing…" : "Refresh"}
                  </button>
                </div>
              </div>

              {shadowDiff.comparedCount === 0 ? (
                <p className="font-term text-sm text-ink/80">
                  {judgeBackend === "shadow"
                    ? shadowDiff.pendingComparisonCount > 0
                      ? `Waiting for both Native PXL and DOMjudge to finish judging ${shadowDiff.pendingComparisonCount} submission(s). Click Refresh to re-check parity.`
                      : "Shadow Mode is active. Submit a test solution to verify 0% verdict mismatch between Native PXL and DOMjudge."
                    : "Switch Judge Engine to Shadow Mode during a practice contest to validate 0% verdict mismatch against DOMjudge."}
                </p>
              ) : shadowDiff.mismatches.length > 0 ? (
                <div className="overflow-x-auto border border-control/70 bg-panel">
                  <table className="w-full text-left font-mono text-xs">
                    <caption className="sr-only">
                      Submissions where Native PXL and DOMjudge produced different verdicts
                    </caption>
                    <thead className="border-b border-line bg-surface/80 text-[11px] uppercase text-ink/80">
                      <tr>
                        <th scope="col" className="px-2.5 py-1.5">Submission</th>
                        <th scope="col" className="px-2.5 py-1.5">Problem</th>
                        <th scope="col" className="px-2.5 py-1.5">Team</th>
                        <th scope="col" className="px-2.5 py-1.5">Native</th>
                        <th scope="col" className="px-2.5 py-1.5">DOMjudge</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {shadowDiff.mismatches.slice(0, 20).map((m) => (
                        <tr key={m.submissionId}>
                          <td className="px-2.5 py-1.5 text-ink/80">#{m.submissionId.slice(-6)}</td>
                          <td className="px-2.5 py-1.5 font-bold text-title">{m.problemLetter}</td>
                          <td className="px-2.5 py-1.5 text-ink">{m.teamName}</td>
                          <td className="px-2.5 py-1.5 font-bold text-acm-dark dark:text-acm">{m.nativeVerdict}</td>
                          <td className="px-2.5 py-1.5 font-bold text-amber-900 dark:text-amber-200">{m.domjudgeVerdict}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {shadowDiff.mismatches.length > 20 && (
                    <div className="border-t border-line bg-surface/60 px-2.5 py-1.5 font-mono text-[11px] text-ink/75 tabular-nums">
                      Showing first 20 of {shadowDiff.mismatches.length} mismatches.
                    </div>
                  )}
                </div>
              ) : (
                <p className="font-term text-sm text-emerald-800 dark:text-emerald-300">
                  All {shadowDiff.comparedCount} paired submission(s) matched 100% between Native PXL and DOMjudge.
                </p>
              )}
            </div>
          ) : (
            judgeBackend === "shadow" && (
              <div
                role="alert"
                className="border-2 border-signal bg-signal/10 px-4 py-3 font-mono text-xs text-signal"
              >
                Could not load Shadow Mode verdict parity telemetry. Refresh the page to retry.
              </div>
            )
          )}
        </div>
      )}

      {/* TAB 3: PRE-CONTEST GREEN LIGHT READINESS DRILL */}
      {tab === "readiness" && (
        <div
          id={activePanelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          tabIndex={0}
          className="border-2 border-control/70 bg-surface p-4 space-y-3.5 focus:outline-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-pixel text-xs text-title">PRE-CONTEST GREEN LIGHT DRILL</h3>
              {readiness && (
                <span className={`border px-2 py-0.5 font-mono text-[11px] font-bold ${READINESS_BADGE[readiness.overall].cls}`}>
                  {READINESS_BADGE[readiness.overall].label}
                </span>
              )}
              {readiness && (
                <span className="font-mono text-[11px] text-ink/75 tabular-nums">
                  Checked at {formatCheckedAt(readiness.checkedAtIso)}
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleRunReadiness}
              className={`min-h-8 border-2 border-acm bg-acm px-3.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 ${FOCUS_RING}`}
            >
              {busyKey === "readiness" ? "Checking…" : "Run Readiness Check"}
            </button>
          </div>

          {readiness ? (
            <div className="space-y-2">
              {readiness.checks.map((c) => {
                const badge = READINESS_BADGE[c.status];
                return (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-start justify-between gap-2 border border-control/70 bg-panel px-3 py-2"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-mono text-xs font-bold text-title">{c.label}</div>
                      <p className="font-term text-sm text-ink/80">{c.detail}</p>
                    </div>
                    <span className={`shrink-0 border px-2 py-0.5 font-mono text-[10px] font-bold ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="font-term text-sm text-ink/80">
              Click <span className="font-semibold text-title">Run Readiness Check</span> to verify problem snapshots, online workers, reference tie-breakers, model solutions, and backup readiness.
            </p>
          )}
        </div>
      )}
      <ConfirmModal
        open={confirmCancelRejudges}
        title="CANCEL QUEUED REJUDGES?"
        message="Cancel all queued rejudge jobs for this contest? In-flight rejudges may finish, and remaining queued rejudge jobs will be aborted."
        confirmLabel="CANCEL REJUDGES"
        danger
        confirmDisabled={busy}
        onCancel={() => setConfirmCancelRejudges(false)}
        onConfirm={() => {
          setConfirmCancelRejudges(false);
          executeCancelRejudges();
        }}
      />
    </section>
  );
}
