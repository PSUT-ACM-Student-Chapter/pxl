"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import {
  prewarmContestAllAction,
  setContestDayModeAction,
  setContestDayModeScheduleAction,
  verifyAllContestModelsAction,
} from "@/app/icpc/actions";
import { Badge, Button, type BadgeTone } from "@/components/ui";
import { ConfirmModal } from "@/components/ConfirmButton";
import { Switch } from "@/components/ui/Switch";
import type { ContestDayModeConfig } from "@/lib/contest-day-mode-core";
import {
  confirmIcpcContestDayMode,
  confirmIcpcDayModeSubFlag,
  type IcpcDayModeSubFlagKey,
} from "@/lib/state-confirm";
import {
  DEFAULT_CONTEST_DAY_MODE_SCHEDULE,
  type ContestDayModeSchedule,
} from "@/lib/icpc-day-mode-schedule";
import type {
  ContestPreflightReport,
  ContestPrewarmReport,
  PreflightSeverity,
} from "@/lib/icpc-preflight";

type SsePingResult =
  | { status: "idle" }
  | { status: "running" }
  | { status: "ok"; events: number; firstEventMs: number; totalMs: number }
  | { status: "fail"; error: string };

const SEVERITY_TONE: Record<PreflightSeverity, BadgeTone> = {
  ok: "success",
  warn: "warning",
  fail: "danger",
};

const SEVERITY_LABEL: Record<PreflightSeverity, string> = {
  ok: "OK",
  warn: "WARN",
  fail: "ACTION",
};

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ContestDayModePanel({
  slug,
  canManageGlobal,
  canPauseProdDeploys = false,
  initialDayMode,
  initialDayModeSchedule = DEFAULT_CONTEST_DAY_MODE_SCHEDULE,
  initialProdDeployPaused,
  initialContestLockdown,
  initialProtectionMode,
  onLockdownChange,
  onProdDeployPausedChange,
  onProtectionModeChange,
  onDayModeChange,
  onNotify,
}: {
  slug: string;
  canManageGlobal: boolean;
  canPauseProdDeploys?: boolean;
  initialDayMode: ContestDayModeConfig;
  initialDayModeSchedule?: ContestDayModeSchedule;
  initialProdDeployPaused: boolean;
  initialContestLockdown: boolean;
  initialProtectionMode: boolean;
  onLockdownChange?: (next: boolean) => void;
  onProdDeployPausedChange?: (next: boolean) => void;
  onProtectionModeChange?: (next: boolean) => void;
  onDayModeChange?: (next: ContestDayModeConfig) => void;
  onNotify?: (res: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const router = useRouter();
  const subTogglesId = useId();
  const wafGuideId = useId();
  const [, startTransition] = useTransition();

  const [dayMode, setDayMode] = useState<ContestDayModeConfig>(initialDayMode);
  const [schedule, setSchedule] = useState<ContestDayModeSchedule>(initialDayModeSchedule);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [prodPaused, setProdPaused] = useState(initialProdDeployPaused);
  const [lockdownOn, setLockdownOn] = useState(initialContestLockdown);
  const [protectionOn, setProtectionOn] = useState(initialProtectionMode);
  const [prevProps, setPrevProps] = useState({
    initialDayMode,
    scheduleEnabled: initialDayModeSchedule.enabled,
    scheduleLeadMin: initialDayModeSchedule.leadMinutes,
    scheduleTrailMin: initialDayModeSchedule.trailMinutes,
    initialProdDeployPaused,
    initialContestLockdown,
    initialProtectionMode,
  });
  const schedulePropChanged =
    !savingSchedule &&
    (prevProps.scheduleEnabled !== initialDayModeSchedule.enabled ||
      prevProps.scheduleLeadMin !== initialDayModeSchedule.leadMinutes ||
      prevProps.scheduleTrailMin !== initialDayModeSchedule.trailMinutes);
  if (
    prevProps.initialDayMode !== initialDayMode ||
    schedulePropChanged ||
    prevProps.initialProdDeployPaused !== initialProdDeployPaused ||
    prevProps.initialContestLockdown !== initialContestLockdown ||
    prevProps.initialProtectionMode !== initialProtectionMode
  ) {
    setPrevProps({
      initialDayMode,
      scheduleEnabled: schedulePropChanged ? initialDayModeSchedule.enabled : prevProps.scheduleEnabled,
      scheduleLeadMin: schedulePropChanged ? initialDayModeSchedule.leadMinutes : prevProps.scheduleLeadMin,
      scheduleTrailMin: schedulePropChanged ? initialDayModeSchedule.trailMinutes : prevProps.scheduleTrailMin,
      initialProdDeployPaused,
      initialContestLockdown,
      initialProtectionMode,
    });
    if (prevProps.initialDayMode !== initialDayMode) setDayMode(initialDayMode);
    if (schedulePropChanged) {
      setSchedule(initialDayModeSchedule);
    }
    if (prevProps.initialProdDeployPaused !== initialProdDeployPaused) setProdPaused(initialProdDeployPaused);
    if (prevProps.initialContestLockdown !== initialContestLockdown) setLockdownOn(initialContestLockdown);
    if (prevProps.initialProtectionMode !== initialProtectionMode) setProtectionOn(initialProtectionMode);
  }
  const [showSubToggles, setShowSubToggles] = useState(false);
  const [busyMode, setBusyMode] = useState(false);
  const [pendingIntent, setPendingIntent] = useState<
    | { kind: "master"; nextEnabled: boolean }
    | { kind: "schedule"; nextEnabled: boolean }
    | { kind: "subflag"; key: IcpcDayModeSubFlagKey; nextOn: boolean }
    | null
  >(null);

  // Pre-Warm & Model Verification state
  const [prewarming, setPrewarming] = useState(false);
  const [verifyingModels, setVerifyingModels] = useState(false);
  const [prewarmReport, setPrewarmReport] = useState<ContestPrewarmReport | null>(null);

  // Pre-Flight Check state + unmount-safe resource refs
  const [preflighting, setPreflighting] = useState(false);
  const [preflightReport, setPreflightReport] = useState<ContestPreflightReport | null>(null);
  const [ssePing, setSsePing] = useState<SsePingResult>({ status: "idle" });
  const [copiedIp, setCopiedIp] = useState(false);
  const [showWafGuide, setShowWafGuide] = useState(false);

  const mountedRef = useRef(true);
  const activeEsRef = useRef<EventSource | null>(null);
  const sseTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const preflightAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeEsRef.current?.close();
      activeEsRef.current = null;
      if (sseTimerRef.current !== null) {
        window.clearTimeout(sseTimerRef.current);
        sseTimerRef.current = null;
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      preflightAbortRef.current?.abort();
      preflightAbortRef.current = null;
    };
  }, []);

  const applyDayMode = (next: Parameters<typeof setContestDayModeAction>[1]) => {
    if (busyMode || !canManageGlobal) return;
    setPendingIntent(null);
    setBusyMode(true);
    startTransition(async () => {
      try {
        const res = await setContestDayModeAction(slug, next);
        onNotify?.(res);
        if (res.ok && mountedRef.current) {
          if (res.dayMode) {
            setDayMode(res.dayMode);
            onDayModeChange?.(res.dayMode);
          }
          if (typeof res.prodDeployPaused === "boolean") {
            setProdPaused(res.prodDeployPaused);
            onProdDeployPausedChange?.(res.prodDeployPaused);
          }
          if (typeof res.contestLockdown === "boolean") {
            setLockdownOn(res.contestLockdown);
            onLockdownChange?.(res.contestLockdown);
          }
          if (typeof res.contestProtectionMode === "boolean") {
            setProtectionOn(res.contestProtectionMode);
            onProtectionModeChange?.(res.contestProtectionMode);
          }
          router.refresh();
        }
      } catch {
        onNotify?.({ ok: false, error: "Failed to update Contest Day Mode." });
      } finally {
        if (mountedRef.current) setBusyMode(false);
      }
    });
  };

  const handlePrewarm = () => {
    if (prewarming) return;
    setPrewarming(true);
    startTransition(async () => {
      try {
        const res = await prewarmContestAllAction(slug);
        onNotify?.(res);
        if (res.ok && res.report && mountedRef.current) {
          setPrewarmReport(res.report);
          router.refresh();
        }
      } catch {
        onNotify?.({ ok: false, error: "Pre-warm request failed." });
      } finally {
        if (mountedRef.current) setPrewarming(false);
      }
    });
  };

  const handleVerifyModels = () => {
    if (verifyingModels) return;
    setVerifyingModels(true);
    startTransition(async () => {
      try {
        const res = await verifyAllContestModelsAction(slug);
        onNotify?.(res);
      } catch {
        onNotify?.({ ok: false, error: "Failed to enqueue model solution verification." });
      } finally {
        if (mountedRef.current) setVerifyingModels(false);
      }
    });
  };

  const runLiveSsePing = (): Promise<SsePingResult> =>
    new Promise((resolve) => {
      if (typeof window === "undefined" || typeof EventSource === "undefined") {
        resolve({ status: "fail", error: "EventSource not supported in this browser." });
        return;
      }
      activeEsRef.current?.close();
      if (sseTimerRef.current !== null) {
        window.clearTimeout(sseTimerRef.current);
      }
      const started = performance.now();
      let firstEventMs = 0;
      let events = 0;
      let settled = false;
      const es = new EventSource(`/api/icpc/${encodeURIComponent(slug)}/preflight?sse=1`);
      activeEsRef.current = es;

      const finish = (result: SsePingResult) => {
        if (settled) return;
        settled = true;
        if (sseTimerRef.current !== null) {
          window.clearTimeout(sseTimerRef.current);
          sseTimerRef.current = null;
        }
        es.close();
        if (activeEsRef.current === es) activeEsRef.current = null;
        resolve(result);
      };

      sseTimerRef.current = window.setTimeout(() => {
        finish({
          status: "fail",
          error: "SSE ping timed out (proxy may be buffering EventStream).",
        });
      }, 6000);

      es.addEventListener("ping", () => {
        if (events === 0) firstEventMs = Math.round(performance.now() - started);
        events += 1;
      });
      es.addEventListener("done", () => {
        finish({
          status: "ok",
          events,
          firstEventMs,
          totalMs: Math.round(performance.now() - started),
        });
      });
      es.onerror = () => {
        finish({
          status: "fail",
          error: "SSE stream dropped or blocked before completing.",
        });
      };
    });

  const handleRunPreflight = async () => {
    if (preflighting) return;
    setPreflighting(true);
    setSsePing({ status: "running" });

    preflightAbortRef.current?.abort();
    const ac = new AbortController();
    preflightAbortRef.current = ac;

    try {
      const [httpOutcome, sseOutcome] = await Promise.allSettled([
        fetch(`/api/icpc/${encodeURIComponent(slug)}/preflight`, {
          cache: "no-store",
          signal: ac.signal,
        }).then(async (r) => {
          const json = (await r.json().catch(() => null)) as
            | { ok?: boolean; report?: ContestPreflightReport; error?: string }
            | null;
          if (!r.ok || !json?.ok || !json.report) {
            throw new Error(json?.error || `HTTP ${r.status}`);
          }
          return json.report;
        }),
        runLiveSsePing(),
      ]);

      if (!mountedRef.current) return;

      if (sseOutcome.status === "fulfilled") {
        setSsePing(sseOutcome.value);
      } else {
        setSsePing({ status: "fail", error: "SSE ping failed unexpectedly." });
      }

      if (httpOutcome.status === "fulfilled") {
        setPreflightReport(httpOutcome.value);
      } else {
        const msg =
          httpOutcome.reason instanceof Error
            ? httpOutcome.reason.message
            : "Could not run Pre-Flight Check.";
        onNotify?.({ ok: false, error: msg });
      }
    } finally {
      if (mountedRef.current) setPreflighting(false);
    }
  };

  const handleCopyIp = async (ip: string) => {
    try {
      await navigator.clipboard.writeText(ip);
      if (!mountedRef.current) return;
      setCopiedIp(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopiedIp(false);
      }, 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const activeCount = [
    prodPaused,
    lockdownOn,
    protectionOn,
    dayMode.enabled && dayMode.pauseCrons,
    dayMode.enabled && dayMode.pausePostHog,
    dayMode.enabled && dayMode.pauseNonIcpcRoutes,
    dayMode.enabled && dayMode.minimalContestChrome,
  ].filter(Boolean).length;

  return (
    <section
      aria-label="Contest Day Mode, Pre-Warm & Pre-Flight Check"
      className="border-2 border-line bg-panel p-5 space-y-5"
    >
      {/* 1. Unified Contest Day Mode Master Switch */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-pixel text-sm text-title">CONTEST DAY MODE (PAUSE NON-ICPC)</h2>
              {dayMode.enabled ? (
                <Badge tone="live">ACTIVE · {activeCount}/7 ON</Badge>
              ) : (
                <Badge tone="neutral">NORMAL MODE</Badge>
              )}
            </div>
            <p className="font-term text-base text-ink/75">
              One switch to dedicate your 4-vCPU VPS to live teams: pauses prod auto-deploys, crons, PostHog, heavy community routes, hides non-contest chrome, sheds public IDE traffic, and applies the 300-team preset.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dayMode.enabled ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                aria-haspopup="dialog"
                disabled={busyMode || !canManageGlobal}
                onClick={() => setPendingIntent({ kind: "master", nextEnabled: false })}
              >
                {busyMode ? "Resuming…" : "End Contest Day Mode & Resume All"}
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="sm"
                aria-haspopup="dialog"
                disabled={busyMode || !canManageGlobal}
                onClick={() => setPendingIntent({ kind: "master", nextEnabled: true })}
              >
                {busyMode ? "Activating…" : "Enable Contest Day Mode"}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={showSubToggles}
              aria-controls={subTogglesId}
              onClick={() => setShowSubToggles((v) => !v)}
            >
              {showSubToggles ? "Hide Details" : "Sub-Switches"}
            </Button>
          </div>
        </div>

        {!canManageGlobal && (
          <p className="font-mono text-[11px] text-ink/65">
            Site-wide Contest Day Mode switches require global <code>icpc.manage</code> permission.
          </p>
        )}

        {/* Compact live status pills */}
        <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
          <Badge tone={prodPaused ? "warning" : "neutral"}>
            Prod Deploys: {prodPaused ? "Paused" : "Live"}
          </Badge>
          <Badge tone={dayMode.enabled && dayMode.minimalContestChrome ? "success" : "neutral"}>
            Focus Chrome: {dayMode.enabled && dayMode.minimalContestChrome ? "Minimal" : "Full"}
          </Badge>
          <Badge tone={dayMode.enabled && dayMode.pauseCrons ? "success" : "neutral"}>
            Crons: {dayMode.enabled && dayMode.pauseCrons ? "Paused" : "Active"}
          </Badge>
          <Badge tone={dayMode.enabled && dayMode.pausePostHog ? "success" : "neutral"}>
            PostHog: {dayMode.enabled && dayMode.pausePostHog ? "204 Paused" : "Active"}
          </Badge>
          <Badge tone={dayMode.enabled && dayMode.pauseNonIcpcRoutes ? "success" : "neutral"}>
            Non-ICPC Routes: {dayMode.enabled && dayMode.pauseNonIcpcRoutes ? "Soft-Paused" : "Open"}
          </Badge>
          <Badge tone={protectionOn ? "success" : "neutral"}>
            Public IDE Shedding: {protectionOn ? "ON" : "OFF"}
          </Badge>
        </div>

        {/* Opt-in Scheduled Auto-Enable / Auto-Disable (multi-contest safety guarded) */}
        <div className="rounded-[2px] border border-line-soft bg-surface/75 px-3.5 py-2.5">
          <Switch
            checked={schedule.enabled}
            disabled={!canManageGlobal || savingSchedule}
            saving={savingSchedule}
            onChange={(nextEnabled) => {
              if (!canManageGlobal || savingSchedule) return;
              setPendingIntent({ kind: "schedule", nextEnabled });
            }}
            label={`Auto-enable ${schedule.leadMinutes}m before start & auto-disable ${schedule.trailMinutes}m after end`}
            description="Multi-contest safety guard: auto-disable is skipped automatically if another contest is running or starting within 30 minutes."
          />
        </div>

        {showSubToggles && (
          <div
            id={subTogglesId}
            className="grid gap-2 border-t border-line/25 pt-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            {(
              [
                {
                  key: "pauseProdDeploys" as const,
                  label: "Pause arena-prod Deploys",
                  desc: canPauseProdDeploys
                    ? "Prevents accidental restarts during the 5h window"
                    : "Requires a non-test admin account",
                  value: prodPaused,
                  disabled: !canPauseProdDeploys,
                },
                {
                  key: "minimalContestChrome" as const,
                  label: "Minimal Focus Chrome",
                  desc: "Hides top nav, footer & skips ~15 layout DB queries on /icpc/*",
                  value: dayMode.enabled && dayMode.minimalContestChrome,
                  disabled: false,
                },
                {
                  key: "pauseCrons" as const,
                  label: "Pause Background Crons",
                  desc: "Skips /api/cron/sync & non-ICPC reminders",
                  value: dayMode.enabled && dayMode.pauseCrons,
                  disabled: false,
                },
                {
                  key: "pausePostHog" as const,
                  label: "Pause PostHog /ingest",
                  desc: "Returns 204 No Content and skips browser capture",
                  value: dayMode.enabled && dayMode.pausePostHog,
                  disabled: false,
                },
                {
                  key: "pauseNonIcpcRoutes" as const,
                  label: "Soft-Pause Non-ICPC Routes",
                  desc: "Pauses /duels, /minidiv, /tournaments, /wrapped, /training, /shop",
                  value: dayMode.enabled && dayMode.pauseNonIcpcRoutes,
                  disabled: false,
                },
                {
                  key: "contestProtectionMode" as const,
                  label: "Protection Mode & Lockdown",
                  desc: "Sheds anonymous IDE runs & hides site toys/cats",
                  value: protectionOn && lockdownOn,
                  disabled: false,
                },
              ]
            ).map((item) => (
              <div
                key={item.key}
                className="flex items-start justify-between gap-2 border border-line/35 bg-surface px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-mono text-xs font-bold text-title">{item.label}</p>
                  <p className="font-mono text-[11px] text-ink/65">{item.desc}</p>
                </div>
                <Button
                  type="button"
                  variant={item.value ? "secondary" : "ghost"}
                  size="sm"
                  disabled={busyMode || !canManageGlobal || item.disabled}
                  aria-label={item.label}
                  aria-pressed={item.value}
                  aria-haspopup="dialog"
                  onClick={() => {
                    if (busyMode || !canManageGlobal || item.disabled) return;
                    setPendingIntent({ kind: "subflag", key: item.key, nextOn: !item.value });
                  }}
                >
                  {item.value ? "ON" : "OFF"}
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. 1-Click Pre-Warm & Pre-Flight Check */}
      <div className="grid gap-4 border-t-2 border-line/25 pt-4 lg:grid-cols-2">
        {/* Left: Pre-Warm & Verify */}
        <div className="border border-line/40 bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-pixel text-xs text-title">PRE-WARM &amp; VERIFY CONTEST</h3>
              <p className="font-mono text-[11px] text-ink/70">
                Warms all PDFs, merged Problemset booklet, scoreboard, worker CAS/checkers &amp; Postgres ANALYZE.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={prewarming}
              onClick={handlePrewarm}
            >
              {prewarming ? "Pre-Warming…" : "Pre-Warm Contest Now"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={verifyingModels}
              onClick={handleVerifyModels}
            >
              {verifyingModels ? "Queueing…" : "Verify All Model Solutions"}
            </Button>
          </div>

          {prewarmReport && (
            <div
              aria-live="polite"
              className="grid grid-cols-1 gap-2 border-t border-line/20 pt-2 font-mono text-[11px] sm:grid-cols-2"
            >
              <div>
                <span className="text-ink/60">Statements:</span>{" "}
                <strong className="text-title">
                  {prewarmReport.pdfsWarmed} PDFs ({formatMb(prewarmReport.pdfTotalBytes)}) ·{" "}
                  {prewarmReport.jsonWarmed} text
                </strong>
              </div>
              <div>
                <span className="text-ink/60">Merged Booklet:</span>{" "}
                <strong className="text-title">
                  {prewarmReport.bookletBytes > 0 ? formatMb(prewarmReport.bookletBytes) : "None"}
                </strong>
              </div>
              <div>
                <span className="text-ink/60">CAS Packages:</span>{" "}
                <strong className="text-title">
                  {prewarmReport.casReadyCount}/{prewarmReport.problemCount}
                  {prewarmReport.customCheckerCount > 0
                    ? ` (${prewarmReport.customCheckerCount} custom)`
                    : ""}
                </strong>
              </div>
              <div>
                <span className="text-ink/60">Workers / DB:</span>{" "}
                <strong className="text-title">
                  {prewarmReport.warmWorkers}/{prewarmReport.onlineWorkers} warm ·{" "}
                  {prewarmReport.analyzeOk ? "ANALYZE OK" : "ANALYZE skipped"}
                </strong>
              </div>
              {prewarmReport.casMissingLetters.length > 0 && (
                <div className="sm:col-span-2 text-amber-800 dark:text-amber-300">
                  Missing CAS testcases: {prewarmReport.casMissingLetters.join(", ")}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Run Pre-Flight Check */}
        <div className="border border-line/40 bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-pixel text-xs text-title">PRE-FLIGHT CHECK</h3>
              <p className="font-mono text-[11px] text-ink/70">
                Verifies live SSE streaming, OS limits, heap/DB pool, PDF size, worker pools &amp; campus WAF IP.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={preflighting}
              onClick={handleRunPreflight}
            >
              {preflighting ? "Checking…" : "Run Pre-Flight Check"}
            </Button>
          </div>

          <div aria-live="polite" className="space-y-2">
            {(preflightReport || ssePing.status !== "idle") && (
              <div className="space-y-2 border-t border-line/20 pt-2">
                {/* Live SSE Ping Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 border border-line/25 bg-panel px-2.5 py-1.5 font-mono text-xs">
                  <div className="flex items-center gap-2">
                    <Badge
                      tone={
                        ssePing.status === "ok"
                          ? "success"
                          : ssePing.status === "fail"
                            ? "danger"
                            : "info"
                      }
                    >
                      {ssePing.status === "ok"
                        ? "OK"
                        : ssePing.status === "fail"
                          ? "FAIL"
                          : "PING…"}
                    </Badge>
                    <span className="font-bold text-title">Live SSE Stream</span>
                  </div>
                  <span className="text-[11px] text-ink/75 tabular-nums">
                    {ssePing.status === "ok"
                      ? `${ssePing.events} pings · first ${ssePing.firstEventMs}ms · total ${ssePing.totalMs}ms`
                      : ssePing.status === "fail"
                        ? ssePing.error
                        : "Testing unbuffered stream…"}
                  </span>
                </div>

                {/* Server Check Items */}
                {preflightReport?.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="flex flex-wrap items-center justify-between gap-2 border border-line/25 bg-panel px-2.5 py-1.5 font-mono text-xs"
                    title={chk.detail}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <Badge tone={SEVERITY_TONE[chk.status]}>{SEVERITY_LABEL[chk.status]}</Badge>
                      <span className="font-bold text-title">{chk.label}</span>
                    </div>
                    <span className="text-[11px] text-ink/80 tabular-nums">{chk.value}</span>
                    {chk.status !== "ok" && (
                      <p className="w-full text-[11px] text-ink/70">{chk.detail}</p>
                    )}
                  </div>
                ))}

                {/* Detected Campus Public IP + Cloudflare WAF Skip Rule */}
                {preflightReport && (
                  <div className="border border-line/25 bg-panel px-2.5 py-2 space-y-2 font-mono text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-ink/65">Detected Campus Public IP:</span>{" "}
                        <strong className="text-title">
                          {preflightReport.campusPublicIp ?? "Local / Direct (no CF header)"}
                        </strong>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {preflightReport.campusPublicIp && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => handleCopyIp(preflightReport.campusPublicIp!)}
                          >
                            {copiedIp ? "Copied ✓" : "Copy IP"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-expanded={showWafGuide}
                          aria-controls={wafGuideId}
                          onClick={() => setShowWafGuide((v) => !v)}
                        >
                          {showWafGuide ? "Hide WAF Steps" : "Cloudflare WAF Steps"}
                        </Button>
                      </div>
                    </div>
                    {showWafGuide && (
                      <ol
                        id={wafGuideId}
                        className="list-decimal pl-4 space-y-1 text-ink/80 border-t border-line/20 pt-2"
                      >
                        <li>
                          Open Cloudflare Dashboard → <strong>Security → WAF → Custom rules → Create rule</strong>.
                        </li>
                        <li>
                          Set expression:{" "}
                          <code className="break-all">
                            (ip.src eq {preflightReport.campusPublicIp ?? "<CAMPUS_IP>"}) and (http.host in {"{"}&quot;arena.psutacm.com&quot; &quot;ide.psutacm.com&quot;{"}"})
                          </code>
                        </li>
                        <li>
                          Action: <strong>Skip</strong> → check <em>Rate limiting</em>, <em>Bot Fight Mode</em>, and <em>Managed Rules</em> → Deploy (delete after contest).
                        </li>
                      </ol>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {pendingIntent && (() => {
        const copy =
          pendingIntent.kind === "master"
            ? confirmIcpcContestDayMode(pendingIntent.nextEnabled)
            : pendingIntent.kind === "schedule"
              ? {
                  title: pendingIntent.nextEnabled ? "ENABLE AUTO-SCHEDULE?" : "DISABLE AUTO-SCHEDULE?",
                  message: pendingIntent.nextEnabled
                    ? `Automatically enable Contest Day Mode ${schedule.leadMinutes} minutes before start and disable ${schedule.trailMinutes} minutes after end?`
                    : "Turn off automatic Contest Day Mode scheduling for this contest? Staff will need to toggle Contest Day Mode manually.",
                  confirmLabel: pendingIntent.nextEnabled ? "ENABLE AUTO-SCHEDULE" : "DISABLE AUTO-SCHEDULE",
                  danger: !pendingIntent.nextEnabled,
                }
              : confirmIcpcDayModeSubFlag(pendingIntent.key, pendingIntent.nextOn);

        const isConfirmBlocked =
          !canManageGlobal ||
          (pendingIntent.kind === "schedule" ? savingSchedule : busyMode) ||
          (pendingIntent.kind === "subflag" && pendingIntent.key === "pauseProdDeploys" && !canPauseProdDeploys);

        return (
          <ConfirmModal
            open
            title={copy.title}
            message={copy.message}
            confirmLabel={copy.confirmLabel}
            danger={copy.danger}
            confirmDisabled={isConfirmBlocked}
            onCancel={() => setPendingIntent(null)}
            onConfirm={() => {
              if (isConfirmBlocked) return;
              const intent = pendingIntent;
              setPendingIntent(null);
              if (intent.kind === "master") {
                if (intent.nextEnabled) {
                  applyDayMode({
                    enabled: true,
                    pauseNonIcpcRoutes: true,
                    pauseCrons: true,
                    pausePostHog: true,
                    minimalContestChrome: true,
                    ...(canPauseProdDeploys ? { pauseProdDeploys: true } : {}),
                    contestLockdown: true,
                    contestProtectionMode: true,
                    applyLargePreset: true,
                  });
                } else {
                  applyDayMode({
                    enabled: false,
                    ...(canPauseProdDeploys ? { pauseProdDeploys: false } : {}),
                    contestLockdown: false,
                    contestProtectionMode: false,
                  });
                }
                return;
              }
              if (intent.kind === "schedule") {
                const prev = schedule;
                setSchedule({ ...prev, enabled: intent.nextEnabled });
                setSavingSchedule(true);
                startTransition(async () => {
                  try {
                    const res = await setContestDayModeScheduleAction(slug, {
                      enabled: intent.nextEnabled,
                      leadMinutes: prev.leadMinutes,
                      trailMinutes: prev.trailMinutes,
                    });
                    onNotify?.(res);
                    if (mountedRef.current) {
                      if (res.ok && res.data?.schedule) {
                        setSchedule(res.data.schedule);
                      } else {
                        setSchedule(prev);
                      }
                    }
                  } catch {
                    if (mountedRef.current) setSchedule(prev);
                    onNotify?.({ ok: false, error: "Could not update Contest Day Mode auto-schedule." });
                  } finally {
                    if (mountedRef.current) setSavingSchedule(false);
                  }
                });
                return;
              }
              if (intent.key === "pauseProdDeploys") {
                applyDayMode({
                  enabled: dayMode.enabled,
                  pauseProdDeploys: intent.nextOn,
                  contestLockdown: lockdownOn,
                  contestProtectionMode: protectionOn,
                  applyLargePreset: false,
                });
              } else if (intent.key === "contestProtectionMode") {
                applyDayMode({
                  enabled: dayMode.enabled,
                  ...(canPauseProdDeploys ? { pauseProdDeploys: prodPaused } : {}),
                  contestProtectionMode: intent.nextOn,
                  contestLockdown: intent.nextOn,
                  applyLargePreset: false,
                });
              } else {
                const curChrome = dayMode.enabled && dayMode.minimalContestChrome;
                const curCrons = dayMode.enabled && dayMode.pauseCrons;
                const curPostHog = dayMode.enabled && dayMode.pausePostHog;
                const curRoutes = dayMode.enabled && dayMode.pauseNonIcpcRoutes;
                const nextFlags = {
                  minimalContestChrome: intent.key === "minimalContestChrome" ? intent.nextOn : curChrome,
                  pauseCrons: intent.key === "pauseCrons" ? intent.nextOn : curCrons,
                  pausePostHog: intent.key === "pausePostHog" ? intent.nextOn : curPostHog,
                  pauseNonIcpcRoutes: intent.key === "pauseNonIcpcRoutes" ? intent.nextOn : curRoutes,
                };
                applyDayMode({
                  enabled: Object.values(nextFlags).some(Boolean),
                  ...nextFlags,
                  ...(canPauseProdDeploys ? { pauseProdDeploys: prodPaused } : {}),
                  contestLockdown: lockdownOn,
                  contestProtectionMode: protectionOn,
                  applyLargePreset: false,
                });
              }
            }}
          />
        );
      })()}
    </section>
  );
}
