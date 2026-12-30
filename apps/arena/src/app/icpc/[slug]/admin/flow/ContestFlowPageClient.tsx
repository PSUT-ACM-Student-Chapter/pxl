"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  buildStudioDeepLink,
  evaluateStudioFlow,
  summarizeModelSolutions,
  type FlowPhaseId,
  type FlowStep,
  type FlowStepStatus,
  type FlowStepTarget,
  type StudioFlowInput,
} from "@/lib/icpc-studio-flow";
import { runAllModelSolutionsAction } from "../../../actions";
import { useStudioFlowPrefs } from "../use-studio-flow-prefs";

type FlowViewMode = "runbook" | "wizard";

const STATUS_BADGE_STYLE: Record<
  "draft" | "scheduled" | "running" | "ended" | "archived",
  string
> = {
  draft: "border-line/50 bg-ink/10 text-ink/75",
  scheduled: "border-sky-500/70 bg-sky-500/15 text-sky-950 dark:text-sky-100",
  running: "border-line bg-phosphor text-console",
  ended: "border-amber-500 bg-amber-500/20 text-ink",
  archived: "border-line/60 bg-console text-paper/85",
};

function stepBadge(status: FlowStepStatus): { label: string; cls: string; icon: string } {
  switch (status) {
    case "done":
      return {
        label: "DONE",
        cls: "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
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
        cls: "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200",
        icon: "⚠",
      };
    default:
      return {
        label: "TODO",
        cls: "border-line/45 bg-surface text-ink/80",
        icon: "○",
      };
  }
}

function FlowActionButton({
  slug,
  target,
  primary,
  healthChecking,
  runningModels,
  onRunHealth,
  onRunAllModels,
}: {
  slug: string;
  target: FlowStepTarget;
  primary?: boolean;
  healthChecking: boolean;
  runningModels: boolean;
  onRunHealth: () => void;
  onRunAllModels: () => void;
}) {
  const cls = primary
    ? "inline-flex items-center justify-center gap-1.5 border-2 border-line bg-acm px-3.5 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] transition-opacity hover:opacity-90 disabled:opacity-50"
    : "inline-flex items-center justify-center gap-1.5 border-2 border-line/50 bg-surface px-3 py-2 font-mono text-xs font-bold uppercase text-ink transition-colors hover:border-line hover:bg-panel disabled:opacity-50";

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
    <Link
      href={buildStudioDeepLink(slug, target.tab, target.anchorId, { fromFlow: true })}
      className={cls}
    >
      {target.label}
    </Link>
  );
}

export function ContestFlowPageClient({
  contest,
  problems,
  teams,
  balloonSummary,
  domjudge,
  serverNowMs,
  prodDeployPaused,
  canPauseProdDeploys,
}: {
  contest: {
    id: string;
    slug: string;
    shortCode: string;
    title: string;
    status: "draft" | "scheduled" | "running" | "ended" | "archived";
    isFrozen: boolean;
    isEffectivelyFrozen: boolean;
    idePolicy: "strict_ide" | "open_ide";
    submissionCooldownSec: number;
    freezeMinutesBeforeEnd: number;
    projectorKey: string | null;
    domjudgeContestId: string | null;
    judgeBackend?: "native" | "domjudge" | "shadow";
    startsAtIso: string;
    endsAtIso: string;
    startsAtLabel: string;
    endsAtLabel: string;
  };
  problems: Array<{
    id: string;
    letter: string;
    title: string;
    domjudgeProblemId: string | null;
    casReady?: boolean;
    hasStatementPdf: boolean;
    solutions: Array<{
      id: string;
      name: string;
      expectedVerdict: string;
      lastVerdict: string | null;
    }>;
  }>;
  teams: Array<{
    id: string;
    name: string;
    lab: string | null;
    seat: string | null;
    domjudgeTeamId: string | null;
    lastSeenAt: string | null;
  }>;
  balloonSummary: { unclaimed: number; claimed: number; delivered: number };
  domjudge: StudioFlowInput["domjudge"];
  serverNowMs: number;
  prodDeployPaused: boolean;
  canPauseProdDeploys: boolean;
}) {
  const router = useRouter();
  const { manualChecks, toggleManualCheck } = useStudioFlowPrefs(contest.id);
  const [viewMode, setViewMode] = useState<FlowViewMode>("runbook");
  const [hideCompleted, setHideCompleted] = useState(false);
  const [phaseFilter, setPhaseFilter] = useState<FlowPhaseId | "all">("all");
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [healthChecking, setHealthChecking] = useState(false);
  const [runningModels, setRunningModels] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [feedback, setFeedback] = useState<{ kind: "ok" | "warn" | "err"; text: string } | null>(null);
  const [clockTick, setClockTick] = useState<{ baseMs: number; elapsedMs: number }>({
    baseMs: serverNowMs,
    elapsedMs: 0,
  });

  useEffect(() => {
    if (contest.status !== "running" && contest.status !== "scheduled") return;
    const startedAt = Date.now();
    const id = setInterval(() => {
      setClockTick({ baseMs: serverNowMs, elapsedMs: Date.now() - startedAt });
    }, 15_000);
    return () => clearInterval(id);
  }, [contest.status, serverNowMs]);

  const effectiveNowMs =
    clockTick.baseMs === serverNowMs ? serverNowMs + clockTick.elapsedMs : serverNowMs;

  const report = useMemo(
    () =>
      evaluateStudioFlow({
        contest,
        problems,
        teams,
        balloonSummary,
        domjudge,
        serverNowMs: effectiveNowMs,
        manualChecks,
      }),
    [contest, problems, teams, balloonSummary, domjudge, effectiveNowMs, manualChecks],
  );

  const isPureNative = contest.judgeBackend === "native";
  const modelsSummary = useMemo(
    () => summarizeModelSolutions(problems, { isPureNative }),
    [problems, isPureNative],
  );
  const syncedProblems = problems.filter((p) => Boolean(p.domjudgeProblemId)).length;
  const readyNativeProblems = problems.filter((p) => p.casReady !== false).length;
  const syncedTeams = teams.filter((t) => Boolean(t.domjudgeTeamId)).length;
  const seatedTeams = teams.filter((t) => Boolean(t.lab?.trim() && t.seat?.trim())).length;
  const checkedInTeams = teams.filter((t) => Boolean(t.lastSeenAt)).length;
  const showPreLaunchBadge = report.stage === "setup" || report.stage === "scheduled";

  const activeStep: FlowStep =
    report.steps.find((s) => s.id === selectedStepId) ??
    report.nextStep ??
    report.steps[report.steps.length - 1];
  const activeBadge = stepBadge(activeStep.status);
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

  async function runHealthCheck() {
    if (healthChecking) return;
    setHealthChecking(true);
    try {
      const res = await fetch("/api/health/icpc?fresh=1", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as {
        status?: "ok" | "degraded" | "down";
        checks?: {
          db?: { ok: boolean };
          domjudge?: { status: string; activeJudgehosts: number; totalJudgehosts: number };
          storage?: { ok: boolean };
          chunkStaging?: { usedMb: number; quotaMb: number };
        };
      } | null;
      if (!data?.checks) {
        setFeedback({ kind: "err", text: `Health endpoint error (HTTP ${res.status}).` });
        return;
      }
      const dj = data.checks.domjudge;
      const stg = data.checks.chunkStaging;
      const status = data.status ?? (res.ok ? "ok" : "down");
      setFeedback({
        kind: status === "ok" ? "ok" : status === "degraded" ? "warn" : "err",
        text: [
          `DB ${data.checks.db?.ok ? "OK" : "DOWN"}`,
          `DOMjudge ${dj?.status ?? "?"} (${dj?.activeJudgehosts ?? 0}/${dj?.totalJudgehosts ?? 0} hosts)`,
          `Disk ${data.checks.storage?.ok ? "OK" : "RO"}`,
          `Tmp ${stg?.usedMb ?? 0}/${stg?.quotaMb ?? 512}MB`,
        ].join(" · "),
      });
      const djOkNow = dj?.status === "ok" || dj?.status === "degraded";
      const healthChanged =
        dj !== undefined &&
        (djOkNow !== domjudge.ok ||
          (dj.activeJudgehosts ?? 0) !== domjudge.activeJudgehosts ||
          (dj.totalJudgehosts ?? 0) !== domjudge.totalJudgehosts);
      if (healthChanged) {
        startRefresh(() => {
          router.refresh();
        });
      }
    } catch {
      setFeedback({ kind: "err", text: "Network error reaching /api/health/icpc." });
    } finally {
      setHealthChecking(false);
    }
  }

  async function handleRunAllModels() {
    if (runningModels) return;
    setRunningModels(true);
    try {
      const res = await runAllModelSolutionsAction(contest.slug);
      if (res.ok) {
        setFeedback({ kind: "ok", text: res.message ?? "Model solutions verified on DOMjudge." });
        router.refresh();
      } else {
        setFeedback({ kind: "err", text: res.error });
      }
    } catch (err) {
      setFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not run model solutions.",
      });
    } finally {
      setRunningModels(false);
    }
  }

  function handleRefresh() {
    startRefresh(() => {
      router.refresh();
    });
  }

  const visiblePhases = report.phases.filter((p) => phaseFilter === "all" || p.id === phaseFilter);
  const studioHref = `/icpc/${encodeURIComponent(contest.slug)}/admin`;

  return (
    <div data-wide-workspace="true" className="space-y-6 pb-8">
      {/* Clean Top Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-2 border-line bg-panel px-5 py-4 shadow-pixel">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={studioHref}
              className="inline-flex items-center gap-1 border border-line/40 bg-surface px-2.5 py-0.5 font-mono text-xs font-bold text-ink transition-colors hover:border-line hover:text-title"
            >
              ← Back to Studio
            </Link>
            <span className="border border-line/40 bg-surface px-1.5 py-0.5 font-mono text-[11px] uppercase text-ink/80">
              /c/{contest.shortCode}
            </span>
            <span
              className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${STATUS_BADGE_STYLE[contest.status]}`}
            >
              {contest.status}
            </span>
            {contest.isEffectivelyFrozen && (
              <span className="border border-sky-500 bg-sky-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-950 dark:text-sky-100">
                ❄ FROZEN
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="font-pixel text-sm leading-snug text-title sm:text-base">
              CONTEST FLOW · {contest.title}
            </h1>
            <span className="font-mono text-xs text-ink/65">
              {contest.startsAtLabel} → {contest.endsAtLabel}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showPreLaunchBadge && (
            <span
              className={`border-2 px-3 py-1.5 font-mono text-xs font-bold uppercase ${
                report.launchBlockers.length > 0
                  ? "border-signal bg-signal text-white"
                  : report.launchWarnings.length > 0
                    ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                    : "border-emerald-700 bg-emerald-700 text-white"
              }`}
            >
              {report.launchBlockers.length > 0
                ? `✕ ${report.launchBlockers.length} BLOCKER${report.launchBlockers.length === 1 ? "" : "S"}`
                : report.launchWarnings.length > 0
                  ? `⚠ ${report.launchWarnings.length} WARNING${report.launchWarnings.length === 1 ? "" : "S"}`
                  : "✓ READY TO LAUNCH"}
            </span>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="inline-flex items-center border-2 border-line/50 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line disabled:opacity-50"
          >
            {refreshing ? "REFRESHING…" : "↻ REFRESH"}
          </button>
        </div>
      </header>

      {/* Inline Feedback Banner */}
      {feedback && (
        <div
          role={feedback.kind === "err" ? "alert" : "status"}
          className={`flex flex-wrap items-center justify-between gap-2 border-2 px-4 py-2.5 font-mono text-xs ${
            feedback.kind === "ok"
              ? "border-emerald-600/70 bg-emerald-500/15 text-emerald-950 dark:text-emerald-100"
              : feedback.kind === "warn"
                ? "border-amber-600 bg-amber-500/15 text-amber-950 dark:text-amber-100"
                : "border-signal bg-signal/15 text-rose-900 dark:text-rose-100"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="font-bold underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Production Auto-Deploy Heads-Up */}
      {!prodDeployPaused && (contest.status === "scheduled" || contest.status === "running") && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-amber-600/80 bg-amber-500/15 px-4 py-3 font-mono text-xs text-amber-950 dark:text-amber-100">
          <span>
            <strong>⚠ Daily 15:00 Amman auto-deploys are still enabled.</strong>{" "}
            {canPauseProdDeploys ? (
              <>
                Pause them in Studio → <strong>System &amp; Ops</strong> before contest kickoff to avoid mid-contest restarts.
              </>
            ) : (
              <>
                Ask a site admin to pause auto-deploys before kickoff to avoid mid-contest restarts.
              </>
            )}
          </span>
          {canPauseProdDeploys && (
            <Link
              href={studioHref}
              className="shrink-0 border border-amber-700 bg-surface px-2.5 py-1 font-bold uppercase text-ink hover:border-line"
            >
              Open Studio →
            </Link>
          )}
        </div>
      )}

      {/* 4 At-a-Glance Readiness KPI Cards */}
      <section aria-label="Contest readiness summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* Progress */}
        <div className="border-2 border-line bg-panel p-4 shadow-pixel-sm space-y-2">
          <div className="flex items-center justify-between font-mono text-[11px] font-bold uppercase text-ink/65">
            <span>Runbook Progress</span>
            <span className="text-acm-dark">{report.percent}%</span>
          </div>
          <p className="font-mono text-2xl font-black text-title tabular-nums">
            {report.completedCount}/{report.totalCount}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">steps done</span>
          </p>
          <div className="h-2 w-full overflow-hidden border border-line/40 bg-surface">
            <div
              className={`h-full transition-all duration-300 ${
                report.launchBlockers.length > 0 && showPreLaunchBadge ? "bg-amber" : "bg-acm"
              }`}
              style={{ width: `${report.percent}%` }}
            />
          </div>
          <p className="font-mono text-[11px] uppercase text-ink/70">{report.stageLabel}</p>
        </div>

        {/* Judge Backend */}
        {isPureNative ? (
          <Link
            href={buildStudioDeepLink(contest.slug, "infra", "studio-native-engine", { fromFlow: true })}
            className="block border-2 border-line bg-panel p-4 shadow-pixel-sm space-y-2 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
          >
            <div className="flex items-center justify-between font-mono text-[11px] font-bold uppercase text-ink/65">
              <span>Judge Engine</span>
              <span className="text-acm-dark">Inspect →</span>
            </div>
            <p className="font-mono text-2xl font-black text-title">
              NATIVE PXL
            </p>
            <p className="font-mono text-[11px] text-ink/75">
              {domjudge.configured
                ? "Workers grade directly · DOMjudge backup optional"
                : "Workers grade directly · no DOMjudge required"}
            </p>
          </Link>
        ) : (
          <div
            className={`border-2 bg-panel p-4 shadow-pixel-sm space-y-2 ${
              !domjudge.ok || domjudge.activeJudgehosts === 0 ? "border-signal" : "border-line"
            }`}
          >
            <div className="flex items-center justify-between font-mono text-[11px] font-bold uppercase text-ink/65">
              <span>DOMjudge Backend</span>
              <button
                type="button"
                disabled={healthChecking}
                onClick={() => void runHealthCheck()}
                className="text-acm-dark underline disabled:opacity-50"
              >
                {healthChecking ? "Checking…" : "Re-check"}
              </button>
            </div>
            <p className="font-mono text-2xl font-black text-title tabular-nums">
              {domjudge.ok ? `${domjudge.activeJudgehosts}/${domjudge.totalJudgehosts}` : "OFFLINE"}
              {domjudge.ok && (
                <span className="ml-1.5 text-xs font-semibold text-ink/65">hosts online</span>
              )}
            </p>
            <p className="font-mono text-[11px] text-ink/75">
              Contest link:{" "}
              <strong
                className={
                  domjudge.contestLinkStatus === "ok"
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-signal"
                }
              >
                {domjudge.contestLinkStatus === "ok"
                  ? contest.domjudgeContestId
                  : domjudge.contestLinkStatus === "unlinked"
                    ? "Not linked"
                    : domjudge.contestLinkStatus === "not_found"
                      ? "Missing in DOMjudge"
                      : "Unverified"}
              </strong>
            </p>
          </div>
        )}

        {/* Problems */}
        <Link
          href={
            isPureNative && readyNativeProblems < problems.length
              ? buildStudioDeepLink(contest.slug, "infra", "studio-native-engine", { fromFlow: true })
              : buildStudioDeepLink(contest.slug, "problems", "studio-problems-list", { fromFlow: true })
          }
          className={`block border-2 bg-panel p-4 shadow-pixel-sm space-y-2 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm ${
            isPureNative && readyNativeProblems < problems.length ? "border-amber-600/80" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-[11px] font-bold uppercase text-ink/65">
            <span>Problemset</span>
            <span className="text-acm-dark">
              {isPureNative && readyNativeProblems < problems.length ? "Sync cache →" : "Manage →"}
            </span>
          </div>
          <p className="font-mono text-2xl font-black text-title tabular-nums">
            {isPureNative ? `${readyNativeProblems}/${problems.length}` : `${syncedProblems}/${problems.length}`}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">
              {isPureNative ? "ready" : "synced"}
            </span>
          </p>
          <p className="font-mono text-[11px] text-ink/75">
            {problems.length === 0 ? (
              "No problems imported yet"
            ) : isPureNative && readyNativeProblems < problems.length ? (
              <strong className="text-amber-800 dark:text-amber-200">
                {problems.length - readyNativeProblems} problem(s) need Native PXL indexing
              </strong>
            ) : modelsSummary.mismatched > 0 ? (
              <strong className="text-signal">
                {modelsSummary.mismatched} model verdict mismatch(es)
              </strong>
            ) : isPureNative ? (
              modelsSummary.ran > 0
                ? `${modelsSummary.ran}/${modelsSummary.total} model solution(s) verified`
                : `${problems.length} problem${problems.length === 1 ? "" : "s"} ready on Native PXL`
            ) : (
              `${modelsSummary.ran}/${modelsSummary.total} model solution(s) verified`
            )}
          </p>
        </Link>

        {/* Teams & Venue */}
        <Link
          href={buildStudioDeepLink(contest.slug, "teams", "studio-teams-roster", { fromFlow: true })}
          className="block border-2 border-line bg-panel p-4 shadow-pixel-sm space-y-2 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
        >
          <div className="flex items-center justify-between font-mono text-[11px] font-bold uppercase text-ink/65">
            <span>Teams &amp; Venue</span>
            <span className="text-acm-dark">Manage →</span>
          </div>
          <p className="font-mono text-2xl font-black text-title tabular-nums">
            {isPureNative ? `${teams.length}` : `${syncedTeams}/${teams.length}`}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">
              {isPureNative ? "registered" : "synced"}
            </span>
          </p>
          <p className="font-mono text-[11px] text-ink/75">
            {teams.length === 0
              ? "No teams registered yet"
              : `${seatedTeams}/${teams.length} seated · ${checkedInTeams} checked in`}
          </p>
        </Link>
      </section>

      {/* Hero "Up Next" Card */}
      <section
        aria-label="Recommended next step"
        className="border-2 border-line bg-panel p-5 shadow-pixel"
      >
        {report.nextStep ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-48 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="border-2 border-line bg-acm px-2 py-0.5 font-pixel text-[9px] text-white">
                  UP NEXT
                </span>
                <span
                  className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${stepBadge(report.nextStep.status).cls}`}
                >
                  {stepBadge(report.nextStep.status).icon} STEP {report.nextStep.order} OF {report.totalCount} ·{" "}
                  {stepBadge(report.nextStep.status).label}
                </span>
              </div>
              <h2 className="font-pixel text-xs leading-relaxed text-title sm:text-sm">
                {report.nextStep.title}
              </h2>
              <p className="font-term text-lg text-ink">{report.nextStep.detail}</p>
              <p className="font-term text-sm text-ink/70">Why: {report.nextStep.why}</p>
              {report.nextStep.manualKey && (
                <label className="mt-2 inline-flex cursor-pointer items-center gap-2 border border-line/45 bg-surface px-3 py-1.5 font-term text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(manualChecks[report.nextStep.manualKey])}
                    onChange={() => toggleManualCheck(report.nextStep!.manualKey!)}
                    className="h-4 w-4 accent-acm"
                  />
                  <span>{report.nextStep.manualLabel ?? "Mark step as done"}</span>
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <FlowActionButton
                slug={contest.slug}
                target={report.nextStep.primaryAction}
                primary
                healthChecking={healthChecking}
                runningModels={runningModels}
                onRunHealth={() => void runHealthCheck()}
                onRunAllModels={() => void handleRunAllModels()}
              />
              {report.nextStep.secondaryAction && (
                <FlowActionButton
                  slug={contest.slug}
                  target={report.nextStep.secondaryAction}
                  healthChecking={healthChecking}
                  runningModels={runningModels}
                  onRunHealth={() => void runHealthCheck()}
                  onRunAllModels={() => void handleRunAllModels()}
                />
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <span className="inline-block border border-emerald-700 bg-emerald-700 px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-white">
                ✓ ALL STEPS COMPLETE
              </span>
              <p className="font-term text-lg font-semibold text-title">
                Every checklist step for this contest is complete. Nothing left to do!
              </p>
            </div>
            <Link
              href={studioHref}
              className="inline-flex items-center border-2 border-line bg-surface px-3.5 py-2 font-mono text-xs font-bold uppercase text-ink hover:border-acm"
            >
              Return to Studio →
            </Link>
          </div>
        )}
      </section>

      {/* Toolbar: View Switcher + Phase Filter + Hide Completed */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line/30 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Flow view mode" className="inline-flex border-2 border-line bg-surface p-0.5">
            <button
              id="flow-tab-runbook"
              type="button"
              role="tab"
              aria-selected={viewMode === "runbook"}
              aria-controls="flow-panel-runbook"
              onClick={() => setViewMode("runbook")}
              className={`px-3 py-1.5 font-mono text-xs font-bold uppercase transition-colors ${
                viewMode === "runbook" ? "bg-acm text-white" : "text-ink/80 hover:text-title"
              }`}
            >
              📋 Full Runbook
            </button>
            <button
              id="flow-tab-wizard"
              type="button"
              role="tab"
              aria-selected={viewMode === "wizard"}
              aria-controls="flow-panel-wizard"
              onClick={() => setViewMode("wizard")}
              className={`px-3 py-1.5 font-mono text-xs font-bold uppercase transition-colors ${
                viewMode === "wizard" ? "bg-acm text-white" : "text-ink/80 hover:text-title"
              }`}
            >
              🧭 Step-by-Step Focus
            </button>
          </div>

          {viewMode === "runbook" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={phaseFilter === "all"}
                onClick={() => setPhaseFilter("all")}
                className={`border px-2.5 py-1 font-mono text-xs font-bold uppercase transition-colors ${
                  phaseFilter === "all"
                    ? "border-line bg-acm text-white"
                    : "border-line/40 bg-panel text-ink hover:border-line"
                }`}
              >
                All Phases
              </button>
              {report.phases.map((phase) => {
                const active = phaseFilter === phase.id;
                return (
                  <button
                    key={phase.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPhaseFilter(phase.id)}
                    className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-mono text-xs font-bold uppercase transition-colors ${
                      active
                        ? "border-line bg-acm text-white"
                        : "border-line/40 bg-panel text-ink hover:border-line"
                    }`}
                  >
                    <span>{phase.shortTitle}</span>
                    <span
                      className={`text-[10px] ${
                        active
                          ? "text-white/90"
                          : phase.blockerCount > 0
                            ? "text-signal"
                            : phase.doneCount === phase.totalCount
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-ink/65"
                      }`}
                    >
                      {phase.blockerCount > 0
                        ? `✕${phase.blockerCount}`
                        : phase.doneCount === phase.totalCount
                          ? "✓"
                          : `${phase.doneCount}/${phase.totalCount}`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {viewMode === "runbook" && (
          <label className="inline-flex cursor-pointer items-center gap-2 border border-line/40 bg-panel px-3 py-1.5 font-mono text-xs font-bold text-ink">
            <input
              type="checkbox"
              checked={hideCompleted}
              onChange={(e) => setHideCompleted(e.target.checked)}
              className="h-3.5 w-3.5 accent-acm"
            />
            <span>Hide completed steps</span>
          </label>
        )}
      </div>

      {/* FULL RUNBOOK VIEW */}
      {viewMode === "runbook" && (
        <div
          id="flow-panel-runbook"
          role="tabpanel"
          aria-labelledby="flow-tab-runbook"
          className="grid gap-5 lg:grid-cols-2"
        >
          {visiblePhases.map((phase) => {
            const phaseSteps = hideCompleted
              ? phase.steps.filter((s) => s.status !== "done")
              : phase.steps;
            const phaseDone = phase.doneCount === phase.totalCount;

            return (
              <section
                key={phase.id}
                className="border-2 border-line bg-panel p-5 shadow-pixel-sm space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/20 pb-3">
                  <div className="space-y-1">
                    <h2 className="font-pixel text-xs text-title">
                      {phase.number}. {phase.title.toUpperCase()}
                    </h2>
                    <div className="flex gap-1">
                      {phase.steps.map((s) => (
                        <span
                          key={s.id}
                          className={`h-1.5 w-8 ${
                            s.status === "done"
                              ? "bg-emerald-600"
                              : s.status === "blocker"
                                ? "bg-signal"
                                : s.status === "warning"
                                  ? "bg-amber"
                                  : "bg-line/20"
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <span
                    className={`border px-2 py-0.5 font-mono text-xs font-bold ${
                      phase.blockerCount > 0
                        ? "border-signal bg-signal text-white"
                        : phaseDone
                          ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                          : "border-line/40 bg-surface text-ink/75"
                    }`}
                  >
                    {phaseDone
                      ? "✓ COMPLETE"
                      : `${phase.doneCount}/${phase.totalCount} DONE`}
                  </span>
                </div>

                {phaseSteps.length === 0 ? (
                  <p className="border border-dashed border-line/35 bg-surface px-4 py-5 text-center font-term text-base text-emerald-800 dark:text-emerald-300">
                    ✓ All steps in this phase are complete!
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {phaseSteps.map((step) => {
                      const badge = stepBadge(step.status);
                      return (
                        <li
                          key={step.id}
                          className={`border-2 bg-surface p-4 space-y-3 transition-colors ${
                            step.status === "blocker"
                              ? "border-signal/80"
                              : step.status === "warning"
                                ? "border-amber-500/75"
                                : step.status === "done"
                                  ? "border-line/25 opacity-90"
                                  : "border-line/45"
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-48 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${badge.cls}`}
                                >
                                  {badge.icon} {badge.label}
                                </span>
                                {step.optional && (
                                  <span className="border border-line/30 bg-panel px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink/65">
                                    OPTIONAL / VENUE
                                  </span>
                                )}
                              </div>
                              <h3 className="font-term text-lg font-bold text-title leading-snug">
                                {step.order}. {step.title}
                              </h3>
                              <p className="font-term text-base text-ink/85">{step.detail}</p>
                              <p className="font-term text-sm text-ink/60">Why: {step.why}</p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/15 pt-2.5">
                            <div>
                              {step.manualKey && (
                                <label className="inline-flex cursor-pointer items-center gap-2 font-term text-sm text-ink/85">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(manualChecks[step.manualKey])}
                                    onChange={() => toggleManualCheck(step.manualKey!)}
                                    className="h-4 w-4 accent-acm"
                                  />
                                  <span>{step.manualLabel ?? "Mark as done"}</span>
                                </label>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <FlowActionButton
                                slug={contest.slug}
                                target={step.primaryAction}
                                primary={step.status === "blocker"}
                                healthChecking={healthChecking}
                                runningModels={runningModels}
                                onRunHealth={() => void runHealthCheck()}
                                onRunAllModels={() => void handleRunAllModels()}
                              />
                              {step.secondaryAction && (
                                <FlowActionButton
                                  slug={contest.slug}
                                  target={step.secondaryAction}
                                  healthChecking={healthChecking}
                                  runningModels={runningModels}
                                  onRunHealth={() => void runHealthCheck()}
                                  onRunAllModels={() => void handleRunAllModels()}
                                />
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* STEP-BY-STEP FOCUS WIZARD VIEW */}
      {viewMode === "wizard" && (
        <div
          id="flow-panel-wizard"
          role="tabpanel"
          aria-labelledby="flow-tab-wizard"
          className="space-y-4"
        >
          {/* 4-Phase Stepper */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
                  className={`border-2 px-4 py-3 text-left transition-colors ${
                    isCurrentPhase
                      ? "border-line bg-panel shadow-pixel-sm"
                      : "border-line/35 bg-panel/70 hover:border-line/70"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold uppercase text-title">
                      {phase.shortTitle}
                    </span>
                    <span
                      className={`font-mono text-xs font-bold ${
                        phase.blockerCount > 0
                          ? "text-signal"
                          : phase.warningCount > 0
                            ? "text-amber-700 dark:text-amber-300"
                            : phaseDone
                              ? "text-emerald-700 dark:text-emerald-300"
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
                  <div className="mt-2 flex gap-1">
                    {phase.steps.map((s) => (
                      <span
                        key={s.id}
                        className={`h-1.5 flex-1 ${
                          s.status === "done"
                            ? "bg-emerald-600"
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
          <div className="flex flex-wrap gap-2">
            {report.phases
              .find((p) => p.id === activeStep.phase)
              ?.steps.map((step) => {
                const badge = stepBadge(step.status);
                const selected = step.id === activeStep.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setSelectedStepId(step.id)}
                    className={`border-2 px-3 py-1.5 font-term text-base transition-colors ${
                      selected
                        ? "border-line bg-acm text-white font-semibold shadow-pixel-sm"
                        : "border-line/40 bg-panel text-ink hover:border-line"
                    }`}
                  >
                    <span className="mr-1.5 font-mono text-xs">{badge.icon}</span>
                    {step.order}. {step.title}
                  </button>
                );
              })}
          </div>

          {/* Focused Step Card */}
          <div className="border-2 border-line bg-panel p-6 shadow-pixel space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-48 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold uppercase text-ink/65">
                    STEP {activeStep.order} OF {report.totalCount}
                  </span>
                  <span
                    className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${activeBadge.cls}`}
                  >
                    {activeBadge.icon} {activeBadge.label}
                  </span>
                  {activeStep.optional && (
                    <span className="border border-line/35 bg-surface px-2 py-0.5 font-mono text-[10px] uppercase text-ink/70">
                      OPTIONAL / VENUE
                    </span>
                  )}
                </div>
                <h2 className="font-pixel text-sm leading-relaxed text-title sm:text-base">
                  {activeStep.title}
                </h2>
                <p className="font-term text-lg text-ink">{activeStep.detail}</p>
                <p className="font-term text-base text-ink/70">Why: {activeStep.why}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <FlowActionButton
                  slug={contest.slug}
                  target={activeStep.primaryAction}
                  primary
                  healthChecking={healthChecking}
                  runningModels={runningModels}
                  onRunHealth={() => void runHealthCheck()}
                  onRunAllModels={() => void handleRunAllModels()}
                />
                {activeStep.secondaryAction && (
                  <FlowActionButton
                    slug={contest.slug}
                    target={activeStep.secondaryAction}
                    healthChecking={healthChecking}
                    runningModels={runningModels}
                    onRunHealth={() => void runHealthCheck()}
                    onRunAllModels={() => void handleRunAllModels()}
                  />
                )}
              </div>
            </div>

            {activeStep.manualKey && (
              <label className="inline-flex cursor-pointer items-center gap-2 border-2 border-line/40 bg-surface px-3.5 py-2 font-term text-base">
                <input
                  type="checkbox"
                  checked={Boolean(manualChecks[activeStep.manualKey])}
                  onChange={() => toggleManualCheck(activeStep.manualKey!)}
                  className="h-4 w-4 accent-acm"
                />
                <span>{activeStep.manualLabel ?? "Mark step as done"}</span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-line/20 pt-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!prevStep}
                  onClick={() => prevStep && setSelectedStepId(prevStep.id)}
                  className="border-2 border-line/50 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line disabled:opacity-40"
                >
                  ← PREVIOUS
                </button>
                <button
                  type="button"
                  disabled={!nextSeqStep}
                  onClick={() => nextSeqStep && setSelectedStepId(nextSeqStep.id)}
                  className="border-2 border-line/50 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line disabled:opacity-40"
                >
                  NEXT →
                </button>
              </div>

              {nextIncomplete && (
                <button
                  type="button"
                  onClick={() => setSelectedStepId(nextIncomplete.id)}
                  className="font-mono text-xs font-bold uppercase text-acm-dark underline hover:opacity-80"
                >
                  JUMP TO NEXT INCOMPLETE (STEP {nextIncomplete.order}) →
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
