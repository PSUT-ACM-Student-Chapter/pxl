"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  runSubmissionOnTestcaseAction,
  submitManualVerdictAction,
  type TestcaseRunOutput,
} from "../../judge/actions";
import { VerdictBadge } from "@/components/icpc";
import { judgeVerdictBadgeClass, manualVerdictButtonClass } from "@/lib/icpc-judge-alerts";
import { formatDeskLabel } from "@/lib/icpc-ops-alerts";
import { MANUAL_VERDICTS, type IcpcManualVerdict } from "@/lib/icpc-rules";
import type { SubmissionDetailPayload } from "@/lib/icpc-submission-policy";

function verdictTone(verdict: string): string {
  const v = verdict.toUpperCase();
  if (v === "AC") return "border-emerald-700 bg-emerald-600 text-white";
  if (v === "PENDING" || v === "QUEUED" || v === "RUNNING" || v === "AWAITING_REVIEW") {
    return "border-violet-600 bg-violet-600 text-white";
  }
  if (v === "TLE" || v === "MLE") return "border-amber-700 bg-amber-600 text-white";
  if (v === "RTE" || v === "RE" || v === "CE") return "border-fuchsia-700 bg-fuchsia-600 text-white";
  return "border-rose-700 bg-rose-600 text-white";
}

function runPillTone(verdict: string, selected: boolean): string {
  const ring = selected ? " ring-2 ring-ink ring-offset-1 ring-offset-panel" : " opacity-85 hover:opacity-100";
  return `font-bold ${judgeVerdictBadgeClass(verdict)}${ring}`;
}

function formatMemory(kb: number | null): string {
  if (kb == null || kb <= 0) return "—";
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${kb} KB`;
}

const PENDING_VERDICTS = new Set(["PENDING", "JUDGING", "AWAITING_REVIEW"]);

function subTokenStorageKey(slug: string): string {
  return `pxl-icpc-sub-token:${slug.toLowerCase()}`;
}

export function SubmissionDetailClient({
  initialData,
  authToken,
}: {
  initialData: SubmissionDetailPayload;
  authToken?: string | null;
}) {
  const [data, setData] = useState<SubmissionDetailPayload>(initialData);
  const [selectedOrdinal, setSelectedOrdinal] = useState<number | null>(
    initialData.firstFailingOrdinal ??
      initialData.runs[0]?.ordinal ??
      initialData.testcases[0]?.ordinal ??
      null,
  );
  const [failedOnly, setFailedOnly] = useState(false);
  const [pollExpired, setPollExpired] = useState(false);
  const [activeFileIdx, setActiveFileIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Auto-poll while verdict is still pending / judging / awaiting review (bounded, visibility-aware, stops on 401/403/404)
  useEffect(() => {
    const upperVerdict = data.verdict.toUpperCase();
    if (!PENDING_VERDICTS.has(upperVerdict)) return;
    let cancelled = false;
    let authStopped = false;
    let inFlight = false;
    let attempts = 0;
    const isManualWait = upperVerdict === "AWAITING_REVIEW";
    const maxAttempts = isManualWait ? 30 : 45;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const scheduleNext = (delayMs: number) => {
      if (cancelled || authStopped || attempts >= maxAttempts) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(poll, delayMs);
    };

    const poll = async () => {
      if (cancelled || authStopped || inFlight || attempts >= maxAttempts) return;
      if (document.hidden) return;
      inFlight = true;
      attempts += 1;
      try {
        const res = await fetch(
          `/api/icpc/${encodeURIComponent(data.contestSlug)}/submissions/${encodeURIComponent(data.submissionId)}`,
          {
            cache: "no-store",
            ...(authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : {}),
          },
        );
        if (cancelled) return;
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          authStopped = true;
          if (res.status === 401) {
            setPollExpired(true);
            try {
              sessionStorage.removeItem(subTokenStorageKey(data.contestSlug));
            } catch {
              // ignore storage errors
            }
          }
          return;
        }
        if (res.ok) {
          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            data?: SubmissionDetailPayload;
          };
          if (!cancelled && json.ok && json.data) {
            const next = json.data;
            setData(next);
            setSelectedOrdinal((prev) =>
              prev ?? next.firstFailingOrdinal ?? next.runs[0]?.ordinal ?? next.testcases[0]?.ordinal ?? null,
            );
            if (!PENDING_VERDICTS.has(next.verdict.toUpperCase())) return;
          }
        }
      } catch {
        // transient network error; retry on next tick
      } finally {
        inFlight = false;
      }
      const baseMs = isManualWait ? 12_000 : attempts > 15 ? 8_000 : 3_500;
      scheduleNext(baseMs + Math.round(Math.random() * 1_500));
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled && !authStopped && !inFlight && attempts < maxAttempts) {
        scheduleNext(400);
      }
    };
    document.addEventListener("visibilitychange", onVisChange);
    scheduleNext(isManualWait ? 8_000 : 3_500);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisChange);
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [data.verdict, data.contestSlug, data.submissionId, authToken]);

  // Staff-only sandbox run & manual review state
  const [runOutputsByOrdinal, setRunOutputsByOrdinal] = useState<Record<number, TestcaseRunOutput>>({});
  const [runningOrdinal, setRunningOrdinal] = useState<number | null>(null);
  const [manualNote, setManualNote] = useState(initialData.manualReview?.note ?? "");
  const [draftManualVerdict, setDraftManualVerdict] = useState<IcpcManualVerdict | null>(
    initialData.manualReview?.verdict ?? null,
  );
  const [savingVerdict, setSavingVerdict] = useState(false);
  const savingVerdictRef = useRef(false);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);

  const isStaff = data.scope === "staff";
  const isPublicAc = data.scope === "public_ac";
  const isHybrid = data.judgingMode === "auto_manual" || data.judgingMode === "manual";
  const isPureManual = data.judgingMode === "manual";
  const isUnreviewedHybrid = !isStaff && !isPublicAc && isHybrid && !data.manualReview;

  const tcByOrdinal = useMemo(
    () => new Map(data.testcases.map((tc) => [tc.ordinal, tc])),
    [data.testcases],
  );

  const runItems = useMemo(() => {
    if (isUnreviewedHybrid) return [];
    if (data.runs.length > 0) return data.runs;
    // Fallback to known testcases when DOMjudge has no per-run rows yet (e.g. CE)
    return data.testcases.map((tc) => ({
      id: `tc-${tc.ordinal}`,
      ordinal: tc.ordinal,
      verdict: data.verdict === "CE" ? "CE" : "PENDING",
      runTimeMs: null,
      memoryKb: null,
      isSample: tc.group === "sample",
    }));
  }, [isUnreviewedHybrid, data.runs, data.testcases, data.verdict]);

  const failedRunCount = useMemo(
    () => runItems.filter((r) => r.verdict !== "AC" && r.verdict !== "PENDING").length,
    [runItems],
  );
  const visibleRunItems = useMemo(
    () => (failedOnly && failedRunCount > 0 ? runItems.filter((r) => r.verdict !== "AC" && r.verdict !== "PENDING") : runItems),
    [runItems, failedOnly, failedRunCount],
  );

  const selectedRun =
    visibleRunItems.find((r) => r.ordinal === selectedOrdinal) ?? visibleRunItems[0] ?? null;
  const effectiveSelectedOrdinal = selectedRun?.ordinal ?? selectedOrdinal;
  const selectedTc = effectiveSelectedOrdinal != null ? (tcByOrdinal.get(effectiveSelectedOrdinal) ?? null) : null;
  const activeRunOut = effectiveSelectedOrdinal != null ? (runOutputsByOrdinal[effectiveSelectedOrdinal] ?? null) : null;
  const activeFile = data.files[activeFileIdx] ?? data.files[0] ?? null;

  const autoConfirmable =
    data.autoVerdict && MANUAL_VERDICTS.includes(data.autoVerdict as IcpcManualVerdict)
      ? (data.autoVerdict as IcpcManualVerdict)
      : null;
  const desk = isStaff ? formatDeskLabel(data.team.lab, data.team.seat) : null;

  async function handleRunSandbox(ordinal: number) {
    if (!data.canRunSandbox) return;
    setRunningOrdinal(ordinal);
    try {
      const res = await runSubmissionOnTestcaseAction(data.contestSlug, data.submissionId, ordinal);
      if (res.ok) {
        setRunOutputsByOrdinal((prev) => ({ ...prev, [ordinal]: res.data }));
      } else {
        setRunOutputsByOrdinal((prev) => ({
          ...prev,
          [ordinal]: {
            ordinal,
            ok: false,
            verdict: "ERROR",
            stdout: "",
            stderr: "",
            compileOutput: "",
            runtimeMs: null,
            truncated: false,
            error: res.error,
          },
        }));
      }
    } finally {
      setRunningOrdinal(null);
    }
  }

  async function handleManualVerdict(verdict: IcpcManualVerdict) {
    if (!data.canReview || savingVerdictRef.current) return;
    savingVerdictRef.current = true;
    setSavingVerdict(true);
    setFlash(null);
    try {
      const res = await submitManualVerdictAction(data.contestSlug, {
        submissionId: data.submissionId,
        verdict,
        note: manualNote.trim() || null,
      });
      if (res.ok) {
        setDraftManualVerdict(res.review.verdict);
        setFlash({ ok: true, text: res.message });
        setData((prev) => ({
          ...prev,
          verdict: res.review.verdict,
          manualReview: res.review,
        }));
      } else {
        setFlash({ ok: false, text: res.error });
      }
    } finally {
      savingVerdictRef.current = false;
      setSavingVerdict(false);
    }
  }

  async function handleCopyCode() {
    if (!activeFile) return;
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(activeFile.source);
      setCopied(true);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1800);
    } catch {
      setCopied(false);
      setCopyError(true);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopyError(false);
      }, 2500);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-line/30 pb-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`border-2 px-2.5 py-0.5 font-mono text-xs font-black uppercase ${verdictTone(data.verdict)}`}>
              {data.verdict === "AWAITING_REVIEW" ? "AWAITING JUDGE REVIEW" : data.verdict}
            </span>
            <span className="border border-line/40 bg-panel px-2 py-0.5 font-mono text-xs font-bold text-title">
              SUBMISSION #{data.submissionId}
            </span>
            <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-xs">
              Problem {data.problem.letter}
            </span>
            {data.language && (
              <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-xs uppercase">
                {data.language}
              </span>
            )}
            {isStaff && (
              <span className="border border-acm bg-acm/15 px-2 py-0.5 font-mono text-[11px] font-bold text-acm">
                STAFF VIEW
              </span>
            )}
            {isPublicAc && (
              <span className="border border-emerald-600/70 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
                PUBLIC ACCEPTED SOLUTION
              </span>
            )}
          </div>
          <h1 className="font-pixel text-base text-title sm:text-lg">
            {data.problem.letter}. {data.problem.title}
          </h1>
          <p className="font-term text-sm text-ink/75">
            {data.contestTitle} · Team: <strong>{data.team.name}</strong>
            {desk ? ` (${desk})` : ""}
            {data.contestTime ? ` · Contest time ${data.contestTime}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={isStaff ? `/icpc/${data.contestSlug}/judge` : `/icpc/${data.contestSlug}`}
            className="btn btn-ghost text-xs"
          >
            ← {isStaff ? "JUDGE CONSOLE" : "CONTEST HUB"}
          </Link>
        </div>
      </div>

      {flash && (
        <div
          className={`border-2 px-4 py-2.5 font-mono text-xs font-bold ${
            flash.ok ? "border-emerald-600 bg-emerald-500/15 text-ink" : "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
          }`}
        >
          {flash.text}
        </div>
      )}

      {pollExpired && (
        <div
          role="alert"
          className="border-2 border-amber-500 bg-amber-500/15 px-4 py-2.5 font-mono text-xs font-bold text-amber-950 dark:text-amber-200"
        >
          Live verdict updates paused because your session expired. Reopen this submission from the IDE or Contest Hub to refresh.
        </div>
      )}

      {/* Key Metrics Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-2 border-line/40 bg-panel px-4 py-3">
          <p className="font-mono text-[10px] uppercase text-ink/65">Final Verdict</p>
          <div className="mt-1.5">
            <VerdictBadge
              verdict={data.verdict}
              label={data.verdict === "AWAITING_REVIEW" ? "AWAITING REVIEW" : data.verdict}
              size="md"
            />
          </div>
          {isStaff && isHybrid && data.autoVerdict && (
            <p className="mt-1 font-mono text-[11px] text-ink/70">Auto verdict: {data.autoVerdict}</p>
          )}
        </div>

        <div className="border-2 border-line/40 bg-panel px-4 py-3">
          <p className="font-mono text-[10px] uppercase text-ink/65">Max Time</p>
          <p className="mt-1 font-mono text-lg font-black text-title">
            {data.maxRunTimeMs != null ? `${data.maxRunTimeMs} ms` : "—"}
          </p>
          <p className="font-mono text-[11px] text-ink/70">
            Limit: {data.problem.timeLimitMs != null ? `${data.problem.timeLimitMs} ms` : "—"}
          </p>
        </div>

        <div className="border-2 border-line/40 bg-panel px-4 py-3">
          <p className="font-mono text-[10px] uppercase text-ink/65">Peak Memory</p>
          <p className="mt-1 font-mono text-lg font-black text-title">{formatMemory(data.maxMemoryKb)}</p>
          <p className="font-mono text-[11px] text-ink/70">
            Limit: {data.problem.memoryLimitMb != null ? `${data.problem.memoryLimitMb} MB` : "—"}
          </p>
        </div>

        <div className="border-2 border-line/40 bg-panel px-4 py-3">
          <p className="font-mono text-[10px] uppercase text-ink/65">Test Cases</p>
          <p className="mt-1 font-mono text-lg font-black text-title">
            {data.totalTestCount > 0 ? `${data.passedCount} / ${data.totalTestCount} AC` : "—"}
          </p>
          <p className="font-mono text-[11px] text-ink/70">
            {data.firstFailingOrdinal != null
              ? `First failing: Test #${data.firstFailingOrdinal}`
              : data.verdict === "AC"
                ? "All executed tests passed"
                : data.verdict === "AWAITING_REVIEW"
                  ? "Pending judge review"
                  : "No failing test recorded"}
          </p>
        </div>
      </div>

      {/* Staff Manual Verdict Bar (Hybrid Judging Mode — requires icpc.judge) */}
      {data.canReview && isHybrid && (
        <div className="border-2 border-amber bg-amber/10 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-mono text-xs font-black uppercase text-title">
                {isPureManual ? "MANUAL VERDICT" : "HYBRID MANUAL VERDICT"}
              </p>
              <p className="font-term text-sm text-ink/80">
                {data.manualReview ? (
                  <>
                    Published as{" "}
                    <span className={`inline-block border px-1.5 py-0.5 font-mono text-xs font-bold ${judgeVerdictBadgeClass(data.manualReview.verdict)}`}>
                      {data.manualReview.verdict}
                    </span>
                    {data.manualReview.reviewedByName ? ` by ${data.manualReview.reviewedByName}` : ""}.
                    Select a new verdict below and click Confirm to update.
                  </>
                ) : (
                  "Step 1: Select a verdict below (nothing is sent yet). Step 2: Add an optional note and click Confirm & Send."
                )}
              </p>
            </div>
            {autoConfirmable && (
              <button
                type="button"
                disabled={savingVerdict}
                onClick={() => void handleManualVerdict(autoConfirmable)}
                className={`border-2 border-line px-3 py-1.5 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] disabled:opacity-50 ${
                  autoConfirmable === "AC"
                    ? "bg-emerald-600 hover:bg-emerald-500"
                    : "bg-acm hover:brightness-110"
                }`}
              >
                {savingVerdict ? "SAVING…" : `✓ CONFIRM AUTO (${autoConfirmable})`}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {MANUAL_VERDICTS.map((v) => {
              const selectedVerdict = draftManualVerdict ?? data.manualReview?.verdict ?? null;
              const isSelected = selectedVerdict === v;
              return (
                <button
                  key={v}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={savingVerdict}
                  onClick={() => setDraftManualVerdict(v)}
                  className={`border-2 px-3 py-1.5 font-mono text-xs font-bold transition-colors disabled:opacity-50 ${manualVerdictButtonClass(v, isSelected)}`}
                >
                  {isSelected ? `● ${v}` : v}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              maxLength={500}
              placeholder="Optional judge note (visible on review record)…"
              className="min-w-48 flex-1 border-2 border-line/60 bg-surface px-3 py-1.5 font-term text-sm"
            />
            {(() => {
              const activeManual = data.manualReview?.verdict ?? null;
              const targetVerdict = draftManualVerdict ?? activeManual;
              const isDirty =
                Boolean(targetVerdict) &&
                (targetVerdict !== activeManual || manualNote.trim() !== (data.manualReview?.note ?? "").trim());
              const alreadyPublishedUnchanged = Boolean(activeManual) && !isDirty;
              const confirmBgCls = !targetVerdict
                ? "bg-slate-600"
                : targetVerdict === "AC"
                  ? "bg-emerald-600 hover:bg-emerald-500"
                  : targetVerdict === "TLE" || targetVerdict === "MLE"
                    ? "bg-amber-600 hover:bg-amber-500"
                    : targetVerdict === "RTE" || targetVerdict === "CE"
                      ? "bg-fuchsia-600 hover:bg-fuchsia-500"
                      : "bg-rose-600 hover:bg-rose-500";
              return (
                <button
                  type="button"
                  disabled={savingVerdict || !targetVerdict || alreadyPublishedUnchanged}
                  onClick={() => {
                    if (!targetVerdict || alreadyPublishedUnchanged) return;
                    void handleManualVerdict(targetVerdict);
                  }}
                  className={`border-2 border-line px-4 py-1.5 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] disabled:opacity-45 ${confirmBgCls}`}
                >
                  {savingVerdict
                    ? "SENDING…"
                    : alreadyPublishedUnchanged
                      ? `✓ PUBLISHED (${activeManual})`
                      : targetVerdict
                        ? `✓ CONFIRM & SEND (${targetVerdict})`
                        : "SELECT VERDICT FIRST"}
                </button>
              );
            })()}
          </div>
        </div>
      )}

      {/* Judge Note Banner (if reviewed) */}
      {data.manualReview?.note && !isStaff && (
        <div className="border-2 border-acm/60 bg-acm/10 px-4 py-3 font-term text-sm">
          <span className="font-mono text-xs font-bold uppercase text-acm mr-2">JUDGE NOTE:</span>
          {data.manualReview.note}
        </div>
      )}

      {/* Compiler Output */}
      {data.compileOutput && (
        <div className="border-2 border-amber bg-panel p-4 space-y-2">
          <p className="font-mono text-xs font-bold uppercase text-title">Compiler Output</p>
          <pre className="max-h-60 overflow-auto border border-line/40 bg-console p-3 font-mono text-xs text-paper whitespace-pre-wrap">
            {data.compileOutput}
          </pre>
        </div>
      )}

      {/* Main Split: Testcases + Source Code */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Testcase Runs & Inspector */}
        <div className="lg:col-span-5 border-2 border-line bg-panel p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-mono text-xs font-black uppercase text-title">
              Test Cases ({runItems.length})
            </h2>
            {!data.canSeeSecretTestcases && (
              <span className="font-mono text-[10px] text-ink/65">
                Sample I/O only · Hidden tests locked
              </span>
            )}
          </div>

          {isUnreviewedHybrid ? (
            <p className="font-term text-sm text-ink/75">
              This submission is awaiting judge review. Per-testcase results will appear once a judge finalizes the verdict.
            </p>
          ) : runItems.length === 0 ? (
            <p className="font-term text-sm text-ink/70">No per-testcase run data recorded yet.</p>
          ) : (
            <>
              {failedRunCount > 0 && failedRunCount < runItems.length && (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-ink/70">
                    Showing {visibleRunItems.length} of {runItems.length} testcases ({failedRunCount} failed)
                  </span>
                  <button
                    type="button"
                    aria-pressed={failedOnly}
                    onClick={() => setFailedOnly((v) => !v)}
                    className={`border px-2 py-0.5 font-mono text-[11px] font-bold transition-colors ${
                      failedOnly
                        ? "border-signal bg-signal text-white"
                        : "border-line/40 bg-surface text-ink/80 hover:border-line"
                    }`}
                  >
                    {failedOnly ? "SHOWING FAILED ONLY" : `FAILED ONLY (${failedRunCount})`}
                  </button>
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {visibleRunItems.map((item) => {
                  const isSel = effectiveSelectedOrdinal === item.ordinal;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedOrdinal(item.ordinal)}
                      className={`border px-2 py-1 font-mono text-[11px] transition ${runPillTone(item.verdict, isSel)}`}
                    >
                      #{item.ordinal}
                      {item.isSample ? " ★" : ""} {item.verdict}
                      {item.runTimeMs != null ? ` · ${item.runTimeMs}ms` : ""}
                      {item.memoryKb != null ? ` · ${formatMemory(item.memoryKb)}` : ""}
                    </button>
                  );
                })}
              </div>

              {selectedRun && (
                <div className="border-t border-line/30 pt-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-mono text-xs">
                      <strong>Test #{selectedRun.ordinal}</strong>
                      {selectedRun.isSample && (
                        <span className="ml-1.5 border border-acm/60 bg-acm/10 px-1.5 py-0.5 text-[10px] font-bold text-acm">
                          SAMPLE
                        </span>
                      )}
                      <span className="ml-2 font-bold">{selectedRun.verdict}</span>
                      {selectedRun.runTimeMs != null && (
                        <span className="ml-2 text-ink/75">{selectedRun.runTimeMs} ms</span>
                      )}
                      {selectedRun.memoryKb != null && (
                        <span className="ml-2 text-ink/75">{formatMemory(selectedRun.memoryKb)}</span>
                      )}
                    </div>

                    {data.canRunSandbox && selectedTc && (
                      <button
                        type="button"
                        disabled={runningOrdinal === selectedRun.ordinal}
                        onClick={() => void handleRunSandbox(selectedRun.ordinal)}
                        className="btn text-[11px] py-1 px-2.5"
                      >
                        {runningOrdinal === selectedRun.ordinal ? "RUNNING…" : "▶ RUN IN SANDBOX"}
                      </button>
                    )}
                  </div>

                  {selectedTc ? (
                    <div className="space-y-2.5">
                      <div>
                        <p className="font-mono text-[10px] font-bold uppercase text-ink/70">
                          Input ({selectedTc.name})
                        </p>
                        <pre className="mt-1 max-h-40 overflow-auto border border-line/40 bg-surface p-2 font-mono text-xs text-ink whitespace-pre-wrap">
                          {selectedTc.input || "(empty)"}
                        </pre>
                      </div>
                      <div>
                        <p className="font-mono text-[10px] font-bold uppercase text-ink/70">
                          Expected Output
                        </p>
                        <pre className="mt-1 max-h-40 overflow-auto border border-line/40 bg-surface p-2 font-mono text-xs text-ink whitespace-pre-wrap">
                          {selectedTc.expectedOutput || "(empty)"}
                        </pre>
                      </div>
                    </div>
                  ) : (
                    <div className="border border-line/35 bg-surface px-3 py-2.5 font-term text-sm text-ink/75">
                      {data.canSeeSecretTestcases
                        ? "Testcase I/O preview is unavailable (problem package ZIP not cached on disk)."
                        : "🔒 Hidden testcase — only sample testcase inputs and expected outputs are visible to contestants."}
                    </div>
                  )}

                  {/* Staff Sandbox Output */}
                  {data.canRunSandbox && activeRunOut && (
                    <div className="border-2 border-line/50 bg-surface p-3 space-y-2">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <strong>Sandbox Output ({activeRunOut.verdict})</strong>
                        {activeRunOut.runtimeMs != null && <span>{activeRunOut.runtimeMs} ms</span>}
                      </div>
                      {activeRunOut.error && (
                        <p className="font-mono text-xs text-signal">{activeRunOut.error}</p>
                      )}
                      {activeRunOut.compileOutput && (
                        <pre className="max-h-32 overflow-auto border border-amber bg-console p-2 font-mono text-[11px] text-amber whitespace-pre-wrap">
                          {activeRunOut.compileOutput}
                        </pre>
                      )}
                      {activeRunOut.stdout && (
                        <div>
                          <p className="font-mono text-[10px] uppercase text-ink/65">Stdout</p>
                          <pre className="max-h-36 overflow-auto border border-line/40 bg-panel p-2 font-mono text-xs text-ink whitespace-pre-wrap">
                            {activeRunOut.stdout}
                          </pre>
                        </div>
                      )}
                      {activeRunOut.stderr && (
                        <div>
                          <p className="font-mono text-[10px] uppercase text-signal">Stderr</p>
                          <pre className="max-h-28 overflow-auto border border-signal/40 bg-panel p-2 font-mono text-xs text-ink whitespace-pre-wrap">
                            {activeRunOut.stderr}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Source Code Viewer */}
        <div className="lg:col-span-7 border-2 border-line bg-panel p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="font-mono text-xs font-black uppercase text-title mr-2">Source Code</h2>
              {data.files.map((f, idx) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveFileIdx(idx)}
                  className={`border px-2 py-0.5 font-mono text-[11px] ${
                    idx === activeFileIdx
                      ? "border-line bg-acm text-white font-bold"
                      : "border-line/40 bg-surface text-ink/80 hover:border-line"
                  }`}
                >
                  {f.filename}
                </button>
              ))}
            </div>
            {activeFile && (
              <button type="button" onClick={() => void handleCopyCode()} className="btn btn-ghost text-xs py-1">
                {copied ? "✓ COPIED" : copyError ? "✕ COPY FAILED" : "📋 COPY CODE"}
              </button>
            )}
          </div>

          {activeFile ? (
            <div className="max-h-[70vh] overflow-auto border-2 border-line/60 bg-console text-paper">
              <table className="w-full border-collapse font-mono text-xs leading-relaxed">
                <tbody>
                  {activeFile.source.split("\n").map((line, i) => (
                    <tr key={i} className="hover:bg-white/5">
                      <td className="select-none border-r border-white/10 px-2.5 py-0 text-right text-paper/40 w-10 align-top">
                        {i + 1}
                      </td>
                      <td className="px-3 py-0 whitespace-pre">{line}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="font-term text-sm text-ink/70">No source files available for this submission.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Fallback loader when a standalone PXL IDE team opens a submission detail tab
 * without an Arena cookie. Reads `#icpc-token=...` from the URL hash (never sent to
 * servers/referrers), caches it in tab-scoped `sessionStorage` so reloads work,
 * scrubs the hash immediately, and fetches the submission via Bearer auth.
 */
export function SubmissionTokenLoader({
  slug,
  shortCode,
  submissionId,
}: {
  slug: string;
  shortCode: string;
  submissionId: string;
}) {
  const [state, setState] = useState<
    | { status: "checking" }
    | { status: "loaded"; data: SubmissionDetailPayload; token: string }
    | { status: "unauth" }
    | { status: "error"; message: string }
  >({ status: "checking" });

  useEffect(() => {
    let cancelled = false;
    const storageKey = subTokenStorageKey(slug);
    const rawHash = window.location.hash.replace(/^#/, "");
    const params = new URLSearchParams(rawHash);
    const hashToken = params.get("icpc-token")?.trim() || null;

    let token = hashToken;
    if (hashToken) {
      try {
        sessionStorage.setItem(storageKey, hashToken);
      } catch {
        // ignore storage restrictions
      }
      // Scrub the token from the address bar & browser history immediately.
      try {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      } catch {
        // ignore history errors
      }
    } else {
      try {
        token = sessionStorage.getItem(storageKey)?.trim() || null;
      } catch {
        token = null;
      }
    }

    if (!token) {
      const t = setTimeout(() => {
        if (!cancelled) setState({ status: "unauth" });
      }, 0);
      return () => {
        cancelled = true;
        clearTimeout(t);
      };
    }

    fetch(`/api/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(submissionId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          data?: SubmissionDetailPayload;
          error?: string;
        };
        if (cancelled) return;
        if (res.ok && json.ok && json.data) {
          setState({ status: "loaded", data: json.data, token });
        } else if (res.status === 401) {
          try {
            sessionStorage.removeItem(storageKey);
          } catch {
            // ignore
          }
          setState({ status: "unauth" });
        } else {
          setState({ status: "error", message: json.error || "Could not load submission details." });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ status: "error", message: "Network error loading submission details." });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [slug, submissionId]);

  if (state.status === "loaded") {
    return <SubmissionDetailClient initialData={state.data} authToken={state.token} />;
  }

  if (state.status === "checking") {
    return (
      <div className="mx-auto max-w-xl border-2 border-line bg-panel p-8 text-center">
        <p className="font-mono text-xs text-ink/75">Loading submission #{submissionId}…</p>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="mx-auto max-w-xl border-2 border-line bg-panel p-8 text-center space-y-4">
        <p className="font-pixel text-sm text-signal">SUBMISSION UNAVAILABLE</p>
        <p className="font-term text-base text-ink/80">{state.message}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href={`/icpc/${slug}`} className="btn text-xs">
            ← CONTEST HUB
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl border-2 border-line bg-panel p-8 text-center space-y-4">
      <p className="font-pixel text-sm text-title">SIGN IN TO VIEW SUBMISSION</p>
      <p className="font-term text-base text-ink/75">
        Sign in with your team credentials or Arena judge account to inspect submission #{submissionId}.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Link href={`/c/${shortCode}`} className="btn text-xs">
          TEAM LOGIN
        </Link>
        <Link href={`/icpc/${slug}`} className="btn btn-ghost text-xs">
          CONTEST HUB
        </Link>
      </div>
    </div>
  );
}
