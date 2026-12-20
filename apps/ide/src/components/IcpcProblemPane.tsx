"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  groupIcpcClarifications,
  type IcpcClarificationItem,
  type IcpcProblemInfo,
  type IcpcSubmissionInfo,
} from "@/lib/icpc-cockpit";
import { isPendingVerdict } from "@/lib/icpc-alerts";
import { buildPdfViewerSrc, PROBLEM_PANE_MIN_WIDTH } from "@/lib/icpc-pdf-cache";
import {
  formatSampleVerdictLabel,
  isOutputMismatchOnly,
  type SampleCheckSummary,
} from "@/lib/icpc-sample-gate";
import { renderStatementLatexToHtml, type IcpcProblemStatement } from "@/lib/icpc-statement";

export type SideConsoleView = "problem" | "submissions" | "clarifications";
export type ProblemPaneTab = "statement" | "samples";
export type StatementDock = "side" | "modal";
export type StatementFormat = "reader" | "pdf";

const IcpcStatementBody = memo(function IcpcStatementBody({ statement }: { statement: IcpcProblemStatement }) {
  const renderedSections = useMemo(() => {
    if (statement.format === "html" && statement.html) return null;
    const raw: Array<[string | null, string | undefined]> = [
      [null, statement.legend],
      ["Input", statement.input],
      ["Output", statement.output],
      ["Interaction", statement.interaction],
      ["Scoring", statement.scoring],
      ["Note", statement.notes],
    ];
    return raw
      .filter((entry): entry is [string | null, string] => Boolean(entry[1]))
      .map(([heading, content]) => ({
        heading,
        html: renderStatementLatexToHtml(content, statement.images),
      }));
  }, [statement]);

  if (statement.format === "html" && statement.html) {
    return <div className="icpc-statement-prose space-y-3" dangerouslySetInnerHTML={{ __html: statement.html }} />;
  }
  return (
    <div className="icpc-statement-prose space-y-5">
      {(renderedSections ?? []).map(({ heading, html }, idx) => (
        <section key={heading ?? `legend-${idx}`} className="space-y-2">
          {heading && (
            <h3 className="border-b border-line/25 pb-1 font-mono text-xs font-bold uppercase tracking-wider text-title">
              {heading}
            </h3>
          )}
          <div className="space-y-2.5" dangerouslySetInnerHTML={{ __html: html }} />
        </section>
      ))}
    </div>
  );
});

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  }, [text]);

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={label}
      className="border border-line/35 bg-panel px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink/75 transition-colors hover:border-acm hover:text-ink"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export interface IcpcProblemPaneProps {
  activeView: SideConsoleView | null;
  onSelectView: (view: SideConsoleView) => void;
  onClose: () => void;
  explorerOpen?: boolean;
  onToggleExplorer?: () => void;
  filesCount?: number;

  tab: ProblemPaneTab;
  onTabChange: (tab: ProblemPaneTab) => void;
  dock: StatementDock;
  onToggleDock: () => void;
  width: number;
  isWide: boolean;
  onToggleWide: () => void;
  isResizing: boolean;
  onStartResize: (e: React.PointerEvent<HTMLDivElement>) => void;
  onStepResize: (delta: number) => void;
  host: HTMLElement | null;

  problems: readonly IcpcProblemInfo[];
  activeProblem: IcpcProblemInfo | null;
  prevProblem: { id: string; letter: string } | null;
  nextProblem: { id: string; letter: string } | null;
  onSelectProblem: (prob: { id: string; letter: string }) => void;

  effectiveFormat: StatementFormat;
  hasText: boolean;
  hasPdf: boolean;
  onFormatChange: (fmt: StatementFormat) => void;

  fontSize: number;
  onFontSizeChange: (delta: number) => void;

  stmtJson: IcpcProblemStatement | null;
  stmtJsonLoading: boolean;
  stmtJsonError: boolean;
  onRetryJson: () => void;

  pdfUrl: string | null;
  pdfLoading: boolean;
  pdfError: boolean;
  onRetryPdf: () => void;
  pdfDim: boolean;
  onTogglePdfDim: () => void;
  disableDownload: boolean;

  activeSampleSummary: SampleCheckSummary | null;
  hasSampleGateBanner: boolean;
  testingSamples: boolean;
  canRunSamples: boolean;
  onRunAllSamples: () => void;
  onLoadSample: (input: string, expected: string, runNow?: boolean) => void;

  canSubmitNow: boolean;
  blockedByAc: boolean;
  submitting: boolean;
  cooldownRemSec: number;
  onSubmitAnyway: () => void;

  // Submissions side console
  submissions: readonly IcpcSubmissionInfo[];
  verdicts: ReadonlyMap<string, string>;
  canViewSubmissionDetails: boolean;
  arenaOrigin: string;
  contestSlug: string;
  icpcToken: string;

  // Clarifications side console
  allowClarifications: boolean;
  unreadClars: number;
  clarifications: readonly IcpcClarificationItem[];
  clarDrawerError: string | null;
  canClarifyNow: boolean;
  isContestEnded: boolean;
  clarSending: boolean;
  clarError: string | null;
  onSendClarification: (text: string, problemId: string | null) => Promise<boolean>;
}

export const IcpcProblemPane = memo(function IcpcProblemPane({
  activeView,
  onSelectView,
  onClose,
  explorerOpen = false,
  onToggleExplorer,
  filesCount,
  tab,
  onTabChange,
  dock,
  onToggleDock,
  width,
  isWide,
  onToggleWide,
  isResizing,
  onStartResize,
  onStepResize,
  host,
  problems,
  activeProblem,
  prevProblem,
  nextProblem,
  onSelectProblem,
  effectiveFormat,
  hasText,
  hasPdf,
  onFormatChange,
  fontSize,
  onFontSizeChange,
  stmtJson,
  stmtJsonLoading,
  stmtJsonError,
  onRetryJson,
  pdfUrl,
  pdfLoading,
  pdfError,
  onRetryPdf,
  pdfDim,
  onTogglePdfDim,
  disableDownload,
  activeSampleSummary,
  hasSampleGateBanner,
  testingSamples,
  canRunSamples,
  onRunAllSamples,
  onLoadSample,
  canSubmitNow,
  blockedByAc,
  submitting,
  cooldownRemSec,
  onSubmitAnyway,
  submissions,
  verdicts,
  canViewSubmissionDetails,
  arenaOrigin,
  contestSlug,
  icpcToken,
  allowClarifications,
  unreadClars,
  clarifications,
  clarDrawerError,
  canClarifyNow,
  isContestEnded,
  clarSending,
  clarError,
  onSendClarification,
}: IcpcProblemPaneProps) {
  const [clarText, setClarText] = useState("");
  const [clarTopicChoice, setClarTopicChoice] = useState<string>("__active__");

  const resolvedClarProblem =
    clarTopicChoice === "general"
      ? null
      : clarTopicChoice === "__active__"
        ? activeProblem
        : (problems.find((p) => p.id === clarTopicChoice) ?? activeProblem);

  const hasPendingSubmission = useMemo(
    () => submissions.some((s) => isPendingVerdict(s.verdict)),
    [submissions],
  );

  const firstAcMsByProb = useMemo(() => {
    const map = new Map<string, number>();
    for (const sub of submissions) {
      if (sub.verdict.toUpperCase() === "AC") {
        const ms = Date.parse(sub.time) || 0;
        const prev = map.get(sub.problemId);
        if (prev === undefined || ms < prev) map.set(sub.problemId, ms);
      }
    }
    return map;
  }, [submissions]);

  const problemById = useMemo(() => new Map(problems.map((p) => [p.id, p])), [problems]);
  const groupedClars = useMemo(() => groupIcpcClarifications(clarifications), [clarifications]);

  if (!host) return null;

  const isOpen = activeView !== null;
  const isModal = activeView === "problem" && dock === "modal";
  const pdfViewerSrc = pdfUrl ? buildPdfViewerSrc(pdfUrl, { view: "FitH", navpanes: false }) : null;
  const sampleCount = activeProblem?.samples.length ?? 0;

  async function handleClarSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = clarText.trim();
    if (!clean || clarSending) return;
    const ok = await onSendClarification(clean, resolvedClarProblem?.id ?? null);
    if (ok) setClarText("");
  }

  const railButtons: Array<{
    id: SideConsoleView;
    label: string;
    shortLabel: string;
    title: string;
    badge?: string | number | null;
    badgeTone?: "neutral" | "amber" | "green" | "red" | "violet";
    icon: React.ReactNode;
  }> = [
    {
      id: "problem",
      label: "Problem",
      shortLabel: "Prob",
      title: "Problem statement & samples",
      badge: activeSampleSummary
        ? activeSampleSummary.status === "passed"
          ? "✓"
          : "✗"
        : null,
      badgeTone:
        activeSampleSummary?.status === "passed"
          ? "green"
          : activeSampleSummary
            ? "red"
            : undefined,
      icon: (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4 shrink-0" aria-hidden="true">
          <path d="M3 2.5h7.5L13 5v8.5H3V2.5Z" />
          <path d="M5.5 7h5M5.5 9.5h5M5.5 12h3" />
        </svg>
      ),
    },
    {
      id: "submissions",
      label: "Submissions",
      shortLabel: "Subs",
      title: `Team submissions (${submissions.length})`,
      badge: submissions.length > 0 ? submissions.length : null,
      badgeTone: hasPendingSubmission ? "violet" : "neutral",
      icon: (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4 shrink-0" aria-hidden="true">
          <path d="M2.5 4h11M2.5 8h7M2.5 12h5" />
          <path d="m10 11 1.5 1.5L14.5 9" />
        </svg>
      ),
    },
    ...(allowClarifications
      ? [
          {
            id: "clarifications" as const,
            label: "Clarifications",
            shortLabel: "Clars",
            title: unreadClars > 0 ? `Clarifications (${unreadClars} unread)` : "Clarifications & judge broadcasts",
            badge: unreadClars > 0 ? unreadClars : clarifications.length > 0 ? clarifications.length : null,
            badgeTone: (unreadClars > 0 ? "amber" : "neutral") as "amber" | "neutral",
            icon: (
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4 shrink-0" aria-hidden="true">
                <path d="M2.5 3h11v8H6.5l-3 2.5V11h-1V3Z" />
              </svg>
            ),
          },
        ]
      : []),
  ];

  // Dedicated Contestant Console Activity Rail (visually separate from FILES)
  const activityRail = (
    <nav
      aria-label="Contestant console"
      className="flex shrink-0 flex-row items-stretch border-b-2 border-line/40 bg-console text-paper md:w-12 md:flex-col md:border-r-2 md:border-b-0"
    >
      {railButtons.map((item) => {
        const selected = activeView === item.id;
        const badgeCls =
          item.badgeTone === "amber"
            ? "bg-amber text-navy"
            : item.badgeTone === "green"
              ? "bg-emerald-500 text-white"
              : item.badgeTone === "red"
                ? "bg-signal text-white"
                : item.badgeTone === "violet"
                  ? "bg-violet-500 text-white animate-pulse"
                  : selected
                    ? "bg-acm text-white"
                    : "bg-paper/20 text-paper";
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={selected}
            aria-label={item.title}
            title={item.title}
            onClick={() => onSelectView(item.id)}
            className={`relative flex flex-1 flex-row items-center justify-center gap-1.5 border-r border-paper/15 px-2 py-2 font-mono text-[10px] font-semibold transition-colors md:flex-none md:flex-col md:gap-1 md:border-r-0 md:border-b md:px-1 md:py-2.5 ${
              selected
                ? "border-b-[3px] border-b-acm bg-panel text-title md:border-b-0 md:border-l-[3px] md:border-l-acm"
                : "border-b-[3px] border-b-transparent text-paper/75 hover:bg-paper/10 hover:text-paper md:border-b-0 md:border-l-[3px] md:border-l-transparent"
            }`}
          >
            {item.icon}
            <span className="md:text-[9px] md:leading-none">{item.shortLabel}</span>
            {item.badge !== null && item.badge !== undefined && (
              <span
                className={`px-1 py-0.5 text-[9px] font-bold leading-none tabular-nums md:absolute md:top-1 md:right-1 ${badgeCls}`}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
      {onToggleExplorer && (
        <>
          <div aria-hidden="true" className="hidden md:mx-2 md:my-1 md:block md:border-t md:border-paper/20" />
          <button
            type="button"
            aria-pressed={explorerOpen && activeView === null}
            aria-label={explorerOpen ? "Hide files explorer (Alt+B)" : "Show files explorer (Alt+B)"}
            title={`Files & search (Alt+B)${typeof filesCount === "number" ? ` · ${filesCount} file${filesCount === 1 ? "" : "s"}` : ""}`}
            onClick={onToggleExplorer}
            className={`relative hidden flex-col items-center justify-center gap-1 border-b border-paper/15 px-1 py-2.5 font-mono text-[10px] font-semibold transition-colors md:flex ${
              explorerOpen && activeView === null
                ? "border-l-[3px] border-l-acm bg-panel text-title"
                : "border-l-[3px] border-l-transparent text-paper/75 hover:bg-paper/10 hover:text-paper"
            }`}
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4 shrink-0" aria-hidden="true">
              <path d="M2 4.5h4.2l1.4 1.5H14v7.5H2V4.5Z" />
            </svg>
            <span className="text-[9px] leading-none">Files</span>
          </button>
        </>
      )}
    </nav>
  );

  // Side Panel body (Problem Statement/PDF/Samples + Submissions + Clarifications)
  const panelContent = isOpen ? (
    <aside
      aria-label={
        activeView === "problem"
          ? "Problem statement and samples"
          : activeView === "submissions"
            ? "Team submissions"
            : "Clarifications"
      }
      style={!isModal ? { ["--icpc-pane-w" as string]: `${width}px` } : undefined}
      className={
        !isModal
          ? "flex h-[50vh] max-h-[50vh] w-full shrink-0 flex-col border-b-2 border-line bg-panel text-ink md:h-auto md:max-h-none md:w-[var(--icpc-pane-w)] md:border-r-2 md:border-b-0"
          : "flex h-[92vh] w-[min(1040px,95vw)] flex-col border-[3px] border-line bg-panel text-ink shadow-[6px_6px_0_0_var(--color-shadow)]"
      }
    >
      {/* Panel Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/40 bg-console px-3 py-2 text-paper">
        {activeView === "problem" ? (
          <>
            <div className="flex min-w-0 items-center gap-2">
              {activeProblem ? (
                <>
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center border border-paper/40 font-mono text-xs font-bold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]"
                    style={{ backgroundColor: activeProblem.balloonColor }}
                  >
                    {activeProblem.letter}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs font-bold leading-tight">
                      {activeProblem.letter}. {activeProblem.title}
                    </p>
                    <p className="font-mono text-[10px] leading-tight text-paper/65 tabular-nums">
                      {(activeProblem.timeLimitMs / 1000).toFixed(1)}s · {activeProblem.memoryLimitMb} MB
                      {sampleCount > 0 ? ` · ${sampleCount} sample${sampleCount === 1 ? "" : "s"}` : ""}
                    </p>
                  </div>
                </>
              ) : (
                <p className="font-mono text-xs font-bold">Problem</p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {(prevProblem || nextProblem) && (
                <div className="inline-flex border border-paper/30" role="group" aria-label="Switch problem">
                  <button
                    type="button"
                    disabled={!prevProblem}
                    onClick={() => prevProblem && onSelectProblem(prevProblem)}
                    aria-label={prevProblem ? `Previous problem ${prevProblem.letter}` : "No previous problem"}
                    title={prevProblem ? `Previous: Problem ${prevProblem.letter}` : undefined}
                    className="inline-flex h-7 w-7 items-center justify-center font-mono text-sm text-paper/90 hover:bg-paper/15 disabled:opacity-30"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    disabled={!nextProblem}
                    onClick={() => nextProblem && onSelectProblem(nextProblem)}
                    aria-label={nextProblem ? `Next problem ${nextProblem.letter}` : "No next problem"}
                    title={nextProblem ? `Next: Problem ${nextProblem.letter}` : undefined}
                    className="inline-flex h-7 w-7 items-center justify-center border-l border-paper/30 font-mono text-sm text-paper/90 hover:bg-paper/15 disabled:opacity-30"
                  >
                    ›
                  </button>
                </div>
              )}

              {!isModal && (
                <button
                  type="button"
                  onClick={onToggleWide}
                  aria-pressed={isWide}
                  title={isWide ? "Standard split width" : "Wider split width"}
                  className={`hidden h-7 items-center border px-2 font-mono text-[11px] font-medium transition-colors md:inline-flex ${
                    isWide
                      ? "border-paper bg-paper text-console"
                      : "border-paper/30 text-paper/85 hover:border-paper hover:text-paper"
                  }`}
                >
                  {isWide ? "Narrow" : "Wide"}
                </button>
              )}

              <button
                type="button"
                onClick={onToggleDock}
                title={dock === "side" ? "Expand statement to full modal view" : "Dock statement back to left split pane"}
                className="inline-flex h-7 items-center gap-1 border border-paper/30 px-2 font-mono text-[11px] font-medium text-paper/85 transition-colors hover:border-paper hover:text-paper"
              >
                {dock === "side" ? (
                  <>
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3 w-3" aria-hidden="true">
                      <path d="M2.5 6V2.5H6M13.5 6V2.5H10M2.5 10v3.5H6M13.5 10v3.5H10" />
                    </svg>
                    <span className="hidden sm:inline">Expand</span>
                  </>
                ) : (
                  <>
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3 w-3" aria-hidden="true">
                      <rect x="2" y="2.5" width="12" height="11" />
                      <path d="M7 2.5v11" />
                    </svg>
                    <span>Dock</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Collapse side console"
                title="Collapse side console"
                className="inline-flex h-7 w-7 items-center justify-center border border-paper/30 font-mono text-xs text-paper/80 transition-colors hover:border-paper hover:text-paper"
              >
                ✕
              </button>
            </div>
          </>
        ) : activeView === "submissions" ? (
          <>
            <div className="min-w-0">
              <p className="font-mono text-xs font-bold leading-tight">Team Submissions ({submissions.length})</p>
              <p className="font-mono text-[10px] leading-tight text-paper/65">
                {hasPendingSubmission ? "Live judging in progress…" : "Auto-updates when verdicts arrive"}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onToggleWide}
                aria-pressed={isWide}
                className={`hidden h-7 items-center border px-2 font-mono text-[11px] font-medium transition-colors md:inline-flex ${
                  isWide
                    ? "border-paper bg-paper text-console"
                    : "border-paper/30 text-paper/85 hover:border-paper hover:text-paper"
                }`}
              >
                {isWide ? "Narrow" : "Wide"}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Collapse submissions panel"
                className="inline-flex h-7 w-7 items-center justify-center border border-paper/30 font-mono text-xs text-paper/80 transition-colors hover:border-paper hover:text-paper"
              >
                ✕
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="min-w-0">
              <p className="font-mono text-xs font-bold leading-tight">Clarifications &amp; Broadcasts</p>
              <p className="font-mono text-[10px] leading-tight text-paper/65">
                {groupedClars.length} thread{groupedClars.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onToggleWide}
                aria-pressed={isWide}
                className={`hidden h-7 items-center border px-2 font-mono text-[11px] font-medium transition-colors md:inline-flex ${
                  isWide
                    ? "border-paper bg-paper text-console"
                    : "border-paper/30 text-paper/85 hover:border-paper hover:text-paper"
                }`}
              >
                {isWide ? "Narrow" : "Wide"}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Collapse clarifications panel"
                className="inline-flex h-7 w-7 items-center justify-center border border-paper/30 font-mono text-xs text-paper/80 transition-colors hover:border-paper hover:text-paper"
              >
                ✕
              </button>
            </div>
          </>
        )}
      </div>

      {/* PROBLEM VIEW (kept mounted via CSS hidden when switching to Submissions/Clarifications so PDF & scroll stay intact!) */}
      <div className={activeView === "problem" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        {/* Sub-toolbar: Statement | Samples + Contextual View Controls */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/35 bg-surface px-3 py-1.5">
          <div className="inline-flex border border-line/60 font-mono text-xs font-semibold" role="tablist" aria-label="Problem views">
            <button
              id="icpc-prob-tab-statement"
              type="button"
              role="tab"
              aria-selected={tab === "statement"}
              aria-controls="icpc-prob-panel-statement"
              onClick={() => onTabChange("statement")}
              className={`px-3 py-1 transition-colors ${
                tab === "statement" ? "bg-acm text-white" : "bg-panel text-ink/80 hover:text-ink"
              }`}
            >
              Statement
            </button>
            <button
              id="icpc-prob-tab-samples"
              type="button"
              role="tab"
              aria-selected={tab === "samples"}
              aria-controls="icpc-prob-panel-samples"
              onClick={() => onTabChange("samples")}
              className={`inline-flex items-center gap-1.5 border-l border-line/60 px-3 py-1 transition-colors ${
                tab === "samples" ? "bg-acm text-white" : "bg-panel text-ink/80 hover:text-ink"
              }`}
            >
              <span>Samples ({sampleCount})</span>
              {activeSampleSummary?.status === "passed" && (
                <span className="bg-emerald-600 px-1 text-[10px] font-bold text-white" aria-label="All passed">
                  ✓
                </span>
              )}
              {activeSampleSummary && activeSampleSummary.status !== "passed" && (
                <span className="bg-signal px-1 text-[10px] font-bold text-white" aria-label="Failed">
                  ✗
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            {tab === "statement" ? (
              <>
                {hasText && hasPdf && (
                  <div className="inline-flex border border-line/50" role="group" aria-label="Statement format">
                    <button
                      type="button"
                      aria-pressed={effectiveFormat === "reader"}
                      onClick={() => onFormatChange("reader")}
                      className={`px-2 py-1 font-semibold transition-colors ${
                        effectiveFormat === "reader"
                          ? "bg-acm text-white"
                          : "bg-panel text-ink/75 hover:text-ink"
                      }`}
                    >
                      Text
                    </button>
                    <button
                      type="button"
                      aria-pressed={effectiveFormat === "pdf"}
                      onClick={() => onFormatChange("pdf")}
                      className={`border-l border-line/50 px-2 py-1 font-semibold transition-colors ${
                        effectiveFormat === "pdf"
                          ? "bg-acm text-white"
                          : "bg-panel text-ink/75 hover:text-ink"
                      }`}
                    >
                      PDF
                    </button>
                  </div>
                )}

                {effectiveFormat === "reader" && hasText && (
                  <div className="inline-flex border border-line/45 bg-panel" role="group" aria-label="Statement text size">
                    <button
                      type="button"
                      disabled={fontSize <= 12}
                      onClick={() => onFontSizeChange(-1)}
                      aria-label="Decrease statement font size"
                      title="Decrease font size"
                      className="px-2 py-1 text-ink/80 hover:bg-surface hover:text-ink disabled:opacity-35"
                    >
                      A−
                    </button>
                    <button
                      type="button"
                      disabled={fontSize >= 20}
                      onClick={() => onFontSizeChange(1)}
                      aria-label="Increase statement font size"
                      title="Increase font size"
                      className="border-l border-line/45 px-2 py-1 text-ink/80 hover:bg-surface hover:text-ink disabled:opacity-35"
                    >
                      A+
                    </button>
                  </div>
                )}

                {effectiveFormat === "pdf" && hasPdf && (
                  <>
                    <button
                      type="button"
                      aria-pressed={pdfDim}
                      onClick={onTogglePdfDim}
                      title={pdfDim ? "Switch PDF back to original white paper" : "Invert PDF colors for comfortable dark-mode reading"}
                      className={`border px-2 py-1 font-semibold transition-colors ${
                        pdfDim
                          ? "border-acm bg-acm text-white"
                          : "border-line/45 bg-panel text-ink/80 hover:border-line hover:text-ink"
                      }`}
                    >
                      Dark PDF
                    </button>
                    {pdfUrl && (
                      <>
                        <a
                          href={pdfUrl}
                          target="_blank"
                          rel="noreferrer"
                          title="Open PDF in a new browser tab"
                          className="border border-line/45 bg-panel px-2 py-1 font-semibold text-ink/85 hover:border-acm hover:text-acm-dark"
                        >
                          Tab ↗
                        </a>
                        {!disableDownload && activeProblem && (
                          <a
                            href={pdfUrl}
                            download={`Problem-${activeProblem.letter}.pdf`}
                            title={`Download Problem ${activeProblem.letter} PDF`}
                            className="border border-line/45 bg-panel px-2 py-1 font-semibold text-ink/85 hover:border-acm hover:text-acm-dark"
                          >
                            Save
                          </a>
                        )}
                      </>
                    )}
                  </>
                )}
              </>
            ) : (
              sampleCount > 0 && (
                <button
                  type="button"
                  disabled={testingSamples || !canRunSamples}
                  onClick={onRunAllSamples}
                  className="inline-flex items-center gap-1 border border-line bg-phosphor px-2.5 py-1 font-mono text-[11px] font-bold text-navy hover:brightness-105 disabled:opacity-45"
                >
                  {testingSamples ? "Testing…" : "▶ Run All Samples"}
                </button>
              )
            )}
          </div>
        </div>

        {/* Statement Tab Body */}
        <div
          id="icpc-prob-panel-statement"
          role="tabpanel"
          aria-labelledby="icpc-prob-tab-statement"
          className={tab === "statement" ? "flex min-h-0 flex-1 flex-col" : "hidden"}
        >
          {!activeProblem ? (
            <div className="p-5 font-mono text-xs text-ink/70">No problems published yet.</div>
          ) : effectiveFormat === "reader" ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <div className={isModal || isWide ? "mx-auto max-w-[70ch]" : ""}>
                {stmtJsonLoading ? (
                  <div className="space-y-3 py-2" aria-busy="true" aria-label="Loading statement">
                    <div className="h-5 w-2/3 animate-pulse bg-ink/10" />
                    <div className="h-3 w-1/3 animate-pulse bg-ink/10" />
                    <div className="mt-4 space-y-2">
                      <div className="h-3.5 w-full animate-pulse bg-ink/10" />
                      <div className="h-3.5 w-11/12 animate-pulse bg-ink/10" />
                      <div className="h-3.5 w-4/5 animate-pulse bg-ink/10" />
                    </div>
                  </div>
                ) : stmtJson ? (
                  <div className="space-y-5" style={{ fontSize: `${fontSize}px` }}>
                    <header className="border-b-2 border-line/25 pb-3">
                      <h2 className="icpc-statement-prose text-lg font-bold tracking-tight text-title">
                        {activeProblem.letter}. {activeProblem.title}
                      </h2>
                      <dl className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-ink/70 tabular-nums">
                        <div>
                          <dt className="inline text-ink/55">Time limit: </dt>
                          <dd className="inline font-semibold text-ink">{(activeProblem.timeLimitMs / 1000).toFixed(1)} s</dd>
                        </div>
                        <div>
                          <dt className="inline text-ink/55">Memory limit: </dt>
                          <dd className="inline font-semibold text-ink">{activeProblem.memoryLimitMb} MB</dd>
                        </div>
                        <div>
                          <dt className="inline text-ink/55">I/O: </dt>
                          <dd className="inline font-semibold text-ink">standard</dd>
                        </div>
                      </dl>
                    </header>

                    <IcpcStatementBody statement={stmtJson} />

                    {activeProblem.samples.length > 0 && (
                      <section className="space-y-3 border-t-2 border-line/25 pt-4">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                            Examples ({activeProblem.samples.length})
                          </h3>
                          <button
                            type="button"
                            onClick={() => onTabChange("samples")}
                            className="font-mono text-[11px] font-semibold text-acm-dark hover:underline"
                          >
                            Open Sample Runner →
                          </button>
                        </div>
                        <div className="space-y-3">
                          {activeProblem.samples.map((s) => (
                            <div key={s.name} className="border border-line/45 bg-surface">
                              <div className="flex items-center justify-between gap-2 border-b border-line/25 bg-panel/70 px-2.5 py-1.5">
                                <span className="font-mono text-xs font-bold text-ink">Sample {s.name}</span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => onLoadSample(s.input, s.output, false)}
                                    className="border border-line/50 bg-surface px-2 py-0.5 font-mono text-[11px] font-medium hover:border-acm"
                                  >
                                    Load I/O
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onLoadSample(s.input, s.output, true)}
                                    className="border border-line bg-phosphor px-2 py-0.5 font-mono text-[11px] font-bold text-navy hover:brightness-105"
                                  >
                                    ▶ Run
                                  </button>
                                </div>
                              </div>
                              <div className="grid divide-y divide-line/25 font-mono text-xs sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                                <div className="min-w-0 p-2">
                                  <div className="mb-1 flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-semibold uppercase tracking-wide text-ink/60">Input</span>
                                    <CopyButton text={s.input} label={`Copy sample ${s.name} input`} />
                                  </div>
                                  <pre className="max-h-40 overflow-auto whitespace-pre bg-panel/60 p-2 text-xs leading-relaxed">
                                    {s.input}
                                  </pre>
                                </div>
                                <div className="min-w-0 p-2">
                                  <div className="mb-1 flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-semibold uppercase tracking-wide text-ink/60">Output</span>
                                    <CopyButton text={s.output} label={`Copy sample ${s.name} output`} />
                                  </div>
                                  <pre className="max-h-40 overflow-auto whitespace-pre bg-panel/60 p-2 text-xs leading-relaxed">
                                    {s.output}
                                  </pre>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3 py-4 font-mono text-xs text-ink/75">
                    <p>
                      {stmtJsonError
                        ? `Could not load text statement for Problem ${activeProblem.letter}.`
                        : `No structured text statement available for Problem ${activeProblem.letter}.`}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {stmtJsonError && (
                        <button
                          type="button"
                          onClick={onRetryJson}
                          className="border border-line bg-surface px-3 py-1 font-bold text-ink hover:border-acm"
                        >
                          Retry
                        </button>
                      )}
                      {hasPdf && (
                        <button
                          type="button"
                          onClick={() => onFormatChange("pdf")}
                          className="border border-line bg-acm px-3 py-1 font-bold text-white hover:brightness-110"
                        >
                          View PDF Statement
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : !hasPdf ? (
            <div className="p-5 font-mono text-xs text-ink/70">
              No PDF statement uploaded for Problem {activeProblem.letter}.
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="relative min-h-0 flex-1 overflow-hidden bg-surface">
                {pdfLoading ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center" aria-busy="true">
                    <div className="h-40 w-32 animate-pulse border-2 border-line/25 bg-panel" />
                    <p className="font-mono text-xs text-ink/70">Loading Problem {activeProblem.letter} PDF…</p>
                  </div>
                ) : pdfViewerSrc ? (
                  <iframe
                    key={pdfViewerSrc}
                    src={pdfViewerSrc}
                    title={`Problem ${activeProblem.letter} Statement PDF`}
                    className={`h-full w-full border-0 bg-white ${pdfDim ? "icpc-pdf-dim" : ""} ${
                      isResizing ? "pointer-events-none" : ""
                    }`}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center font-mono text-xs">
                    <p className="font-semibold text-signal">
                      {pdfError
                        ? `Could not load PDF statement for Problem ${activeProblem.letter}.`
                        : "PDF statement unavailable."}
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={onRetryPdf}
                        className="border border-line bg-panel px-3 py-1.5 font-bold text-ink hover:border-acm"
                      >
                        Retry PDF
                      </button>
                      {hasText && (
                        <button
                          type="button"
                          onClick={() => onFormatChange("reader")}
                          className="border border-line bg-acm px-3 py-1.5 font-bold text-white hover:brightness-110"
                        >
                          Switch to Text View
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {sampleCount > 0 && (
                <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line/35 bg-surface px-3 py-1.5 font-mono text-[11px]">
                  <span className="text-ink/75">
                    <strong className="text-ink">{sampleCount}</strong> sample{sampleCount === 1 ? "" : "s"} attached
                    {activeSampleSummary && (
                      <span
                        className={`ml-2 font-bold ${
                          activeSampleSummary.status === "passed"
                            ? "text-emerald-700 dark:text-emerald-300"
                            : "text-signal"
                        }`}
                      >
                        · {activeSampleSummary.passedCount}/{activeSampleSummary.totalCount} passed
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onTabChange("samples")}
                      className="border border-line/45 bg-panel px-2 py-0.5 font-semibold text-ink hover:border-acm"
                    >
                      View Samples
                    </button>
                    <button
                      type="button"
                      disabled={testingSamples || !canRunSamples}
                      onClick={() => {
                        onTabChange("samples");
                        onRunAllSamples();
                      }}
                      className="border border-line bg-phosphor px-2 py-0.5 font-bold text-navy hover:brightness-105 disabled:opacity-45"
                    >
                      {testingSamples ? "Testing…" : "▶ Run All"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Samples Tab Body */}
        {tab === "samples" && (
          <div
            id="icpc-prob-panel-samples"
            role="tabpanel"
            aria-labelledby="icpc-prob-tab-samples"
            className="min-h-0 flex-1 overflow-y-auto p-4"
          >
            {!activeProblem ? (
              <p className="font-mono text-xs text-ink/70">No problems published yet.</p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-xs font-bold text-title">
                    Problem {activeProblem.letter} Sample Tests ({sampleCount})
                  </p>
                  {activeSampleSummary && (
                    <span
                      className={`border px-2 py-0.5 font-mono text-[11px] font-bold ${
                        activeSampleSummary.status === "passed"
                          ? "border-emerald-600 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "border-signal bg-signal/15 text-signal"
                      }`}
                    >
                      {activeSampleSummary.status === "passed"
                        ? `All ${activeSampleSummary.totalCount} passed — ready to submit`
                        : `${activeSampleSummary.passedCount}/${activeSampleSummary.totalCount} passed`}
                    </span>
                  )}
                </div>

                <p className="font-mono text-[11px] text-ink/65">
                  Submit automatically verifies all samples before sending to the judge.
                </p>

                {activeSampleSummary?.compileError && (
                  <div className="border-2 border-signal bg-signal/10 p-2.5 font-mono text-xs">
                    <p className="mb-1 font-bold text-signal">Compilation Error</p>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-ink">
                      {activeSampleSummary.compileError}
                    </pre>
                  </div>
                )}

                {activeSampleSummary?.status === "error" && activeSampleSummary.errorMessage && (
                  <div className="border-2 border-amber bg-amber/15 p-2.5 font-mono text-xs text-ink">
                    <strong>Runner error:</strong> {activeSampleSummary.errorMessage}
                  </div>
                )}

                {activeSampleSummary &&
                  isOutputMismatchOnly(activeSampleSummary) &&
                  (!hasSampleGateBanner || isModal) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber bg-amber/15 p-2.5 font-mono text-xs text-ink">
                      <div className="min-w-44 flex-1 space-y-0.5">
                        <p className="font-bold">Output differs from sample — multiple valid answers?</p>
                        <p className="text-[11px] text-ink/80">
                          If this problem uses a custom checker or accepts any valid order, you can submit anyway.
                        </p>
                      </div>
                      {canSubmitNow && !blockedByAc && (
                        <button
                          type="button"
                          disabled={submitting || testingSamples || cooldownRemSec > 0}
                          onClick={onSubmitAnyway}
                          className="border-2 border-line bg-acm px-2.5 py-1 font-bold text-white hover:brightness-110 disabled:opacity-50"
                        >
                          {submitting
                            ? "Submitting…"
                            : cooldownRemSec > 0
                              ? `Wait ${cooldownRemSec}s`
                              : `Submit ${activeProblem.letter} Anyway`}
                        </button>
                      )}
                    </div>
                  )}

                {activeProblem.samples.length === 0 ? (
                  <p className="font-mono text-xs text-ink/70">No sample tests attached to this problem.</p>
                ) : (
                  <div className="space-y-3">
                    {activeProblem.samples.map((s, idx) => {
                      const outcome = activeSampleSummary?.cases[idx] ?? null;
                      const verdictLabel = outcome ? formatSampleVerdictLabel(outcome.verdict) : null;
                      const badgeCls = !outcome
                        ? ""
                        : outcome.passed
                          ? "border-emerald-600 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                          : outcome.verdict === "time-limit"
                            ? "border-amber-600 bg-amber-500/20 text-amber-800 dark:text-amber-300"
                            : outcome.verdict === "runtime-error"
                              ? "border-violet-600 bg-violet-500/20 text-violet-800 dark:text-violet-300"
                              : "border-signal bg-signal/20 text-signal";
                      return (
                        <div
                          key={s.name}
                          className={`space-y-2 border-2 bg-surface p-2.5 ${
                            outcome
                              ? outcome.passed
                                ? "border-emerald-600/60"
                                : "border-signal/70"
                              : "border-line/45"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold">Sample {s.name}</span>
                              {outcome && verdictLabel && (
                                <span className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${badgeCls}`}>
                                  {outcome.passed ? "PASS" : verdictLabel}
                                  {outcome.ms != null ? ` · ${outcome.ms}ms` : ""}
                                </span>
                              )}
                            </div>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => onLoadSample(s.input, s.output, false)}
                                className="border border-line/50 bg-panel px-2 py-0.5 font-mono text-[11px] hover:border-acm"
                              >
                                Load I/O
                              </button>
                              <button
                                type="button"
                                onClick={() => onLoadSample(s.input, s.output, true)}
                                className="border border-line bg-phosphor px-2 py-0.5 font-mono text-[11px] font-bold text-navy hover:brightness-105"
                              >
                                ▶ Run
                              </button>
                            </div>
                          </div>
                          <div className="grid gap-2 font-mono text-[11px] sm:grid-cols-2">
                            <div className="min-w-0">
                              <div className="mb-0.5 flex items-center justify-between gap-1">
                                <span className="text-[10px] uppercase text-ink/60">Input</span>
                                <CopyButton text={s.input} label={`Copy sample ${s.name} input`} />
                              </div>
                              <pre className="max-h-28 overflow-auto border border-line/30 bg-panel p-1.5">{s.input}</pre>
                            </div>
                            <div className="min-w-0">
                              <div className="mb-0.5 flex items-center justify-between gap-1">
                                <span className="text-[10px] uppercase text-ink/60">Expected</span>
                                <CopyButton text={s.output} label={`Copy sample ${s.name} expected output`} />
                              </div>
                              <pre className="max-h-28 overflow-auto border border-line/30 bg-panel p-1.5">{s.output}</pre>
                            </div>
                          </div>
                          {outcome && !outcome.passed && (outcome.stdout || outcome.stderr) && (
                            <div className="font-mono text-[11px]">
                              <p className="mb-0.5 text-[10px] font-bold uppercase text-signal">
                                {outcome.stdout ? "Your Output" : "Error Output"}
                              </p>
                              <pre className="max-h-28 overflow-auto whitespace-pre-wrap border border-signal/50 bg-signal/5 p-1.5">
                                {outcome.stdout || outcome.stderr}
                              </pre>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* SUBMISSIONS SIDE VIEW */}
      {activeView === "submissions" && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {submissions.length === 0 ? (
            <div className="border border-line/25 bg-surface/60 px-4 py-6 text-center font-mono text-xs text-ink/65">
              No submissions yet. Submit a solution from the problem bar above to track live judge verdicts here.
            </div>
          ) : (
            <div className="space-y-2">
              {submissions.map((s) => {
                const prob = problemById.get(s.problemId);
                const isSolvedProb = verdicts.get(s.problemId) === "AC" || firstAcMsByProb.has(s.problemId);
                const firstAcMs = firstAcMsByProb.get(s.problemId);
                const subMs = Date.parse(s.time) || 0;
                const isPostAcNonAc =
                  s.verdict.toUpperCase() !== "AC" &&
                  !isPendingVerdict(s.verdict) &&
                  firstAcMs !== undefined &&
                  subMs > firstAcMs;
                const upperV = s.verdict.toUpperCase();
                const verdictBadgeCls =
                  upperV === "AC"
                    ? "border-emerald-500/70 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                    : isPendingVerdict(upperV)
                      ? "border-violet-500/70 bg-violet-500/20 text-violet-700 dark:text-violet-300"
                      : upperV === "TLE" || upperV === "MLE"
                        ? "border-amber-500/70 bg-amber-500/20 text-amber-800 dark:text-amber-300"
                        : upperV === "RE" || upperV === "CE" || upperV === "RTE"
                          ? "border-fuchsia-500/70 bg-fuchsia-500/20 text-fuchsia-800 dark:text-fuchsia-300"
                          : "border-rose-500/70 bg-rose-500/20 text-rose-700 dark:text-rose-300";
                return (
                  <div key={s.id} className="border border-line/40 bg-surface p-2.5 font-mono text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (prob) {
                            onSelectProblem({ id: prob.id, letter: prob.letter });
                            onSelectView("problem");
                          }
                        }}
                        className="inline-flex items-center gap-1.5 font-bold text-title hover:text-acm"
                        title={prob ? `Open Problem ${prob.letter}` : undefined}
                      >
                        {prob && (
                          <span
                            className="inline-block h-2.5 w-2.5 rounded-full border border-black/30"
                            style={{ backgroundColor: prob.balloonColor }}
                          />
                        )}
                        <span>Problem {s.problemLetter}</span>
                        {isSolvedProb && upperV === "AC" && (
                          <span className="border border-emerald-500/50 bg-emerald-500/15 px-1 py-0.5 text-[9px] text-emerald-700 dark:text-emerald-300">
                            SOLVED
                          </span>
                        )}
                      </button>
                      <span className={`border px-1.5 py-0.5 text-[11px] font-bold ${verdictBadgeCls}`}>
                        {upperV === "AWAITING_REVIEW" ? "AWAITING JUDGE" : upperV}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink/65">
                      <span className="tabular-nums">
                        {s.contestTime} · {s.language}
                        {s.maxRunTimeMs != null ? ` · ${s.maxRunTimeMs}ms` : ""}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {isPostAcNonAc && (
                          <span className="border border-line/35 bg-panel px-1.5 py-0.5 text-[10px]">
                            post-AC · no penalty
                          </span>
                        )}
                        {canViewSubmissionDetails && (
                          <a
                            href={`${arenaOrigin}/icpc/${encodeURIComponent(contestSlug)}/submissions/${encodeURIComponent(s.id)}#icpc-token=${encodeURIComponent(icpcToken)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="border border-line/45 bg-panel px-2 py-0.5 text-[10px] font-bold text-title hover:border-acm hover:bg-acm hover:text-white"
                          >
                            Details ↗
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* CLARIFICATIONS SIDE VIEW */}
      {activeView === "clarifications" && allowClarifications && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Ask Judges composer pinned at top of side panel */}
          <div className="shrink-0 border-b border-line/35 bg-surface p-3 space-y-2">
            {clarDrawerError && <p className="font-mono text-[11px] text-signal">{clarDrawerError}</p>}
            {canClarifyNow ? (
              <form onSubmit={(e) => void handleClarSubmit(e)} className="space-y-2">
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Clarification topic"
                    value={resolvedClarProblem?.id ?? "general"}
                    onChange={(e) => setClarTopicChoice(e.target.value)}
                    className="min-w-0 flex-1 border border-line/60 bg-panel px-2 py-1.5 font-mono text-xs text-ink"
                  >
                    <option value="general">General Contest</option>
                    {problems.map((p) => (
                      <option key={p.id} value={p.id}>
                        Problem {p.letter} — {p.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-1.5">
                  <textarea
                    value={clarText}
                    onChange={(e) => setClarText(e.target.value)}
                    rows={2}
                    placeholder={`Ask judges about ${resolvedClarProblem ? `Problem ${resolvedClarProblem.letter}` : "General Contest"}…`}
                    className="min-w-0 flex-1 resize-none border border-line/60 bg-panel px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-acm"
                  />
                  <button
                    type="submit"
                    disabled={clarSending || !clarText.trim()}
                    className="shrink-0 self-end border border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold text-white hover:brightness-110 disabled:opacity-45"
                  >
                    {clarSending ? "…" : "Send"}
                  </button>
                </div>
              </form>
            ) : (
              <p className="border border-rose-500/50 bg-rose-500/10 px-2.5 py-1.5 font-mono text-xs text-rose-800 dark:text-rose-200">
                {isContestEnded
                  ? "Clarifications are closed — the contest has ended."
                  : "Clarifications open once the contest is running."}
              </p>
            )}
            {clarError && (
              <p className="border border-signal bg-signal/10 px-2 py-1 font-mono text-xs text-signal">{clarError}</p>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {groupedClars.length === 0 ? (
              <div className="border border-line/25 bg-surface/60 px-4 py-6 text-center font-mono text-xs text-ink/65">
                No clarifications or judge broadcasts yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {groupedClars.map((t) => (
                  <div
                    key={t.id}
                    className={`space-y-2 border p-2.5 font-mono text-xs ${
                      t.kind === "broadcast"
                        ? t.isBroadcast
                          ? "border-amber bg-amber/10"
                          : "border-acm bg-acm/10"
                        : t.replies.length > 0
                          ? "border-acm bg-surface"
                          : "border-line/40 bg-surface"
                    }`}
                  >
                    <div>
                      <div className="flex justify-between gap-2 text-[10px] text-ink/65">
                        <span className="font-bold">
                          {t.kind === "broadcast"
                            ? t.isBroadcast
                              ? "JUDGE BROADCAST"
                              : "JUDGE REPLY"
                            : "YOUR QUESTION"}
                          {t.problemLetter ? ` · Problem ${t.problemLetter}` : ""}
                        </span>
                        <span className="shrink-0 tabular-nums">{t.contestTime}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap leading-relaxed">{t.text}</p>
                    </div>

                    {t.kind === "question" && t.replies.length === 0 && (
                      <p className="text-[10px] text-ink/55">Waiting for judge answer…</p>
                    )}

                    {t.replies.length > 0 && (
                      <div className="space-y-1.5 border-l-3 border-acm bg-acm/10 py-1.5 pr-2 pl-2.5">
                        {t.replies.map((r) => (
                          <div key={r.id}>
                            <div className="flex justify-between gap-2 text-[10px] text-acm-dark">
                              <span className="font-bold">
                                {r.isBroadcast ? "JUDGE ANSWER (BROADCAST)" : "JUDGE ANSWER"}
                              </span>
                              <span className="shrink-0 tabular-nums">{r.contestTime}</span>
                            </div>
                            <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">{r.text}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  ) : null;

  return createPortal(
    <>
      {activityRail}
      {isOpen && !isModal && (
        <>
          {panelContent}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize contestant side panel"
            aria-valuemin={PROBLEM_PANE_MIN_WIDTH}
            aria-valuemax={920}
            aria-valuenow={Math.round(width)}
            tabIndex={0}
            onPointerDown={onStartResize}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              e.preventDefault();
              onStepResize(e.key === "ArrowRight" ? 28 : -28);
            }}
            className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 transition-colors hover:bg-acm focus:bg-acm md:block"
          />
        </>
      )}
      {isOpen && isModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Problem Statement and Samples"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          {panelContent}
        </div>
      )}
    </>,
    host,
  );
});
