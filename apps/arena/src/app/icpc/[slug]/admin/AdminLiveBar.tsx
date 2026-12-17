"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DomjudgeOpsAlertsBanner } from "@/components/DomjudgeOpsAlertsBanner";
import { PushToggle } from "@/components/PushToggle";
import { toggleContestLockdownAction } from "../../actions";
import { playHubChime, sendStaffOsNotification, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import type { IcpcHealthReport } from "@/lib/icpc-health";
import type { DomjudgeOpsAlert, DomjudgePressure } from "@/lib/icpc-ops-alerts";

export type AdminLiveTelemetry = {
  contest: { status: string; isFrozen: boolean };
  unansweredClars: number;
  unclaimedClars: number;
  balloonSummary: { unclaimed: number; claimed: number; delivered: number };
  teamsOnlineCount: number;
  pendingPrintJobs: number;
  lockoutAttemptsRecent: number;
  seenTeamIds: string[];
  domjudge: {
    ok: boolean;
    activeJudgehosts: number;
    totalJudgehosts: number;
    pendingSubmissions: number;
    oldestPendingSec: number;
    pressure: DomjudgePressure;
    alerts: DomjudgeOpsAlert[];
  };
};

type CanaryResponse = {
  ok: boolean;
  overall: "pass" | "warn" | "fail";
  checkedAt: string;
  steps: Array<{
    id: string;
    label: string;
    status: "pass" | "warn" | "fail";
    latencyMs: number;
    detail: string;
  }>;
  error?: string;
};

export function AdminLiveBar({
  slug,
  initialBalloonUnclaimed,
  initialActiveJudgehosts,
  initialTotalJudgehosts,
  initialPendingSubmissions,
  pushPublicKey,
  initialContestLockdown = false,
  canGlobalManage = false,
  onTelemetry,
}: {
  slug: string;
  initialBalloonUnclaimed: number;
  initialActiveJudgehosts: number;
  initialTotalJudgehosts: number;
  initialPendingSubmissions: number;
  pushPublicKey: string | null;
  initialContestLockdown?: boolean;
  canGlobalManage?: boolean;
  onTelemetry?: (next: AdminLiveTelemetry) => void;
}) {
  const [live, setLive] = useState<AdminLiveTelemetry | null>(null);
  const onTelemetryRef = useRef(onTelemetry);
  useEffect(() => {
    onTelemetryRef.current = onTelemetry;
  }, [onTelemetry]);
  useEffect(() => {
    if (live) onTelemetryRef.current?.(live);
  }, [live]);
  const [lockdownOn, setLockdownOn] = useState(initialContestLockdown);
  const [lockdownSaving, setLockdownSaving] = useState(false);
  const [lockdownError, setLockdownError] = useState<string | null>(null);
  const [showPush, setShowPush] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const [healthReport, setHealthReport] = useState<IcpcHealthReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [canary, setCanary] = useState<CanaryResponse | null>(null);
  const [canaryRunning, setCanaryRunning] = useState(false);

  const initializedRef = useRef(false);
  const seenCriticalRef = useRef<Set<string>>(new Set());
  const flashCleanupRef = useRef<(() => void) | null>(null);

  async function fetchSystemHealth() {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const res = await fetch("/api/health/icpc?fresh=1", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as Partial<IcpcHealthReport> | null;
      if (!data?.checks?.db || !data.checks.domjudge || !data.checks.disk || !data.checks.chunkStaging) {
        setHealthError(`Health check returned unexpected response (HTTP ${res.status}).`);
        return;
      }
      setHealthReport(data as IcpcHealthReport);
    } catch {
      setHealthError("Could not reach /api/health/icpc.");
    } finally {
      setHealthLoading(false);
    }
  }

  async function runCanarySmokeTest() {
    setCanaryRunning(true);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/health/canary`, {
        method: "POST",
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as Partial<CanaryResponse> | null;
      if (!res.ok || !data || !Array.isArray(data.steps) || !data.overall) {
        setCanary({
          ok: false,
          overall: "fail",
          checkedAt: new Date().toISOString(),
          steps: [
            {
              id: "http",
              label: "Canary Endpoint",
              status: "fail",
              latencyMs: 0,
              detail: data?.error ?? `Canary request failed (HTTP ${res.status}).`,
            },
          ],
        });
        return;
      }
      setCanary(data as CanaryResponse);
    } catch {
      setCanary({
        ok: false,
        overall: "fail",
        checkedAt: new Date().toISOString(),
        steps: [
          {
            id: "network",
            label: "Canary Endpoint",
            status: "fail",
            latencyMs: 0,
            detail: "Network error calling canary smoke test endpoint.",
          },
        ],
      });
    } finally {
      setCanaryRunning(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let loopGen = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      try {
        const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/admin/live`, {
          cache: "no-store",
        });
        if (cancelled || !res.ok) return;
        const d = (await res.json()) as {
          ok?: boolean;
          clarsOk?: boolean;
          domjudge?: AdminLiveTelemetry["domjudge"] & { hostsOk?: boolean };
        } & Partial<Omit<AdminLiveTelemetry, "domjudge">>;
        if (!cancelled && d?.ok && d.contest && d.balloonSummary && d.domjudge) {
          const dj = d.domjudge;
          const contestState = d.contest;
          const balloons = d.balloonSummary;
          const nextAlerts = Array.isArray(dj.alerts) ? dj.alerts : [];
          const criticalAlerts = nextAlerts.filter((a) => a.severity === "critical");
          const newlyCritical = initializedRef.current
            ? criticalAlerts.filter((a) => !seenCriticalRef.current.has(a.code))
            : [];
          initializedRef.current = true;
          seenCriticalRef.current = new Set(criticalAlerts.map((a) => a.code));

          if (newlyCritical.length > 0) {
            flashCleanupRef.current?.();
            flashCleanupRef.current = triggerHubVisualFlash("wrong");
            playHubChime("wrong");
            sendStaffOsNotification(
              `🚨 DOMjudge Alert — ${newlyCritical[0].title}`,
              newlyCritical[0].detail,
              `icpc-dj-alert-${slug}`,
            );
          }

          setLive((prev) => ({
            contest: contestState,
            unansweredClars: d.clarsOk ? (d.unansweredClars ?? 0) : (prev?.unansweredClars ?? 0),
            unclaimedClars: d.clarsOk ? (d.unclaimedClars ?? 0) : (prev?.unclaimedClars ?? 0),
            balloonSummary: balloons,
            teamsOnlineCount: d.teamsOnlineCount ?? prev?.teamsOnlineCount ?? 0,
            pendingPrintJobs: typeof d.pendingPrintJobs === "number" ? d.pendingPrintJobs : (prev?.pendingPrintJobs ?? 0),
            lockoutAttemptsRecent:
              typeof d.lockoutAttemptsRecent === "number"
                ? d.lockoutAttemptsRecent
                : (prev?.lockoutAttemptsRecent ?? 0),
            seenTeamIds: Array.isArray(d.seenTeamIds) ? d.seenTeamIds : (prev?.seenTeamIds ?? []),
            domjudge: {
              ok: dj.ok,
              activeJudgehosts: dj.hostsOk ? dj.activeJudgehosts : (prev?.domjudge.activeJudgehosts ?? initialActiveJudgehosts),
              totalJudgehosts: dj.hostsOk ? dj.totalJudgehosts : (prev?.domjudge.totalJudgehosts ?? initialTotalJudgehosts),
              pendingSubmissions: dj.ok ? dj.pendingSubmissions : (prev?.domjudge.pendingSubmissions ?? initialPendingSubmissions),
              oldestPendingSec: dj.ok ? dj.oldestPendingSec : (prev?.domjudge.oldestPendingSec ?? 0),
              pressure: dj.pressure ?? "ok",
              alerts: nextAlerts,
            },
          }));
        }
      } catch {
        // ignore transient errors
      }
    };

    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        if (!document.hidden) await load();
        if (cancelled || gen !== loopGen) return;
        schedule(8_000, gen);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        schedule(0, ++loopGen);
      }
    };

    schedule(500, ++loopGen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      loopGen++;
      if (timerId !== undefined) clearTimeout(timerId);
      flashCleanupRef.current?.();
      flashCleanupRef.current = null;
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [slug, initialActiveJudgehosts, initialTotalJudgehosts, initialPendingSubmissions]);

  const unclaimedClars = live?.unclaimedClars ?? 0;
  const unansweredClars = live?.unansweredClars ?? 0;
  const unclaimedBalloons = live?.balloonSummary.unclaimed ?? initialBalloonUnclaimed;
  const activeHosts = live?.domjudge.activeJudgehosts ?? initialActiveJudgehosts;
  const totalHosts = live?.domjudge.totalJudgehosts ?? initialTotalJudgehosts;
  const pendingSubs = live?.domjudge.pendingSubmissions ?? initialPendingSubmissions;
  const oldestPendingSec = live?.domjudge.oldestPendingSec ?? 0;
  const pressure = live?.domjudge.pressure ?? "ok";
  const alerts = live?.domjudge.alerts ?? [];
  const teamsOnline = live?.teamsOnlineCount ?? null;
  const domjudgeDown = live !== null && !live.domjudge.ok;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line/40 bg-panel px-3 py-2 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`border px-1.5 py-0.5 text-[10px] font-bold ${
              domjudgeDown || pressure === "critical"
                ? "border-signal bg-signal/15 text-signal animate-pulse"
                : pressure === "tight"
                  ? "border-amber bg-amber/20 text-ink"
                  : "border-acm/60 bg-acm/10 text-acm-dark"
            }`}
          >
            {domjudgeDown
              ? "● DOMJUDGE ERROR"
              : pressure === "critical"
                ? "● CRITICAL LOAD"
                : pressure === "tight"
                  ? "● HIGH LOAD"
                  : "● LIVE OPS"}
          </span>
          <Link
            href={`/icpc/${slug}/judge`}
            className={`border px-2 py-0.5 font-bold ${
              unclaimedClars > 0
                ? "border-amber bg-amber/20 text-ink animate-pulse"
                : "border-line/30 bg-surface text-ink/80 hover:border-line"
            }`}
          >
            CLARS: {unansweredClars} pending{unclaimedClars > 0 ? ` (${unclaimedClars} unclaimed!)` : ""}
          </Link>
          <Link
            href={`/icpc/${slug}/balloons`}
            className={`border px-2 py-0.5 font-bold ${
              unclaimedBalloons > 0
                ? "border-amber bg-amber/20 text-ink animate-pulse"
                : "border-line/30 bg-surface text-ink/80 hover:border-line"
            }`}
          >
            BALLOONS: {unclaimedBalloons} waiting
          </Link>
          <span
            className={`border px-2 py-0.5 ${
              live !== null && activeHosts === 0
                ? "border-signal bg-signal/15 text-signal font-bold"
                : totalHosts > 1 && activeHosts < totalHosts
                  ? "border-amber bg-amber/15 text-ink font-bold"
                  : "border-line/30 bg-surface text-ink/80"
            }`}
          >
            HOSTS: {activeHosts}/{totalHosts}
          </span>
          <span
            className={`border px-2 py-0.5 ${
              pendingSubs >= 20 || oldestPendingSec >= 60
                ? "border-signal bg-signal/15 text-signal font-bold animate-pulse"
                : pendingSubs >= 8 || oldestPendingSec >= 20
                  ? "border-amber bg-amber/15 text-ink font-bold"
                  : "border-line/30 bg-surface text-ink/80"
            }`}
          >
            QUEUE: {pendingSubs}
            {pendingSubs > 0 && oldestPendingSec > 0 ? ` (${oldestPendingSec}s)` : ""}
          </span>
          {teamsOnline !== null && (
            <span className="border border-line/30 bg-surface px-2 py-0.5 text-ink/80">
              ONLINE: {teamsOnline}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canGlobalManage && (
            <button
              type="button"
              disabled={lockdownSaving}
              onClick={async () => {
                setLockdownSaving(true);
                setLockdownError(null);
                try {
                  const res = await toggleContestLockdownAction(slug, !lockdownOn);
                  if (res.ok && res.data) {
                    setLockdownOn(res.data.enabled);
                  } else if (!res.ok) {
                    setLockdownError(res.error);
                  }
                } catch {
                  setLockdownError("Network error updating Contest Lockdown.");
                } finally {
                  setLockdownSaving(false);
                }
              }}
              title="Disable all non-contest website features (including cats, holiday effects, tours, and extra nav) across Arena & IDE during contests"
              className={`border px-2.5 py-0.5 font-bold transition-colors disabled:opacity-50 ${
                lockdownOn
                  ? "border-amber bg-amber text-console"
                  : "border-line/40 bg-surface text-ink/80 hover:border-line"
              }`}
            >
              {lockdownSaving ? "SAVING…" : lockdownOn ? "🔒 LOCKDOWN: ON" : "🔓 LOCKDOWN: OFF"}
            </button>
          )}
          {lockdownError && (
            <span className="border border-signal bg-signal/15 px-2 py-0.5 text-[11px] font-bold text-signal">
              {lockdownError}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              const next = !showHealth;
              setShowHealth(next);
              if (next && !healthReport && !healthLoading) void fetchSystemHealth();
            }}
            className="border border-line/40 bg-surface px-2 py-0.5 text-[11px] font-bold hover:border-line"
          >
            🩺 {showHealth ? "HIDE HEALTH" : "SYSTEM HEALTH"}
          </button>
          {pushPublicKey && (
            <button
              type="button"
              onClick={() => setShowPush((v) => !v)}
              className="border border-line/40 bg-surface px-2 py-0.5 text-[11px] font-bold hover:border-line"
            >
              🔔 {showPush ? "HIDE PUSH" : "PUSH ALERTS"}
            </button>
          )}
        </div>
      </div>
      <DomjudgeOpsAlertsBanner alerts={alerts} />
      {showHealth && (
        <div className="space-y-3 border-2 border-line/50 bg-panel p-4 font-mono text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-title">🩺 SYSTEM HEALTH &amp; RESOURCE MONITOR</span>
              {healthReport && (
                <span
                  className={`border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    healthReport.status === "ok"
                      ? "border-emerald-600 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : healthReport.status === "degraded"
                        ? "border-amber bg-amber/20 text-ink"
                        : "border-signal bg-signal/15 text-signal"
                  }`}
                >
                  {healthReport.status}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={healthLoading}
                onClick={() => void fetchSystemHealth()}
                className="btn btn-ghost px-2 py-1 text-[11px]"
              >
                {healthLoading ? "CHECKING…" : "↻ REFRESH"}
              </button>
              <button
                type="button"
                disabled={canaryRunning}
                onClick={() => void runCanarySmokeTest()}
                className="btn btn-primary px-2.5 py-1 text-[11px]"
              >
                {canaryRunning ? "RUNNING CANARY…" : "🧪 RUN CANARY SMOKE TEST"}
              </button>
            </div>
          </div>

          {healthError && <p className="text-signal">{healthError}</p>}

          {healthReport && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="border border-line/35 bg-surface p-2.5">
                <p className="text-[10px] text-ink/60 uppercase">Database &amp; Storage</p>
                <p className="mt-1 font-bold">
                  DB: {healthReport.checks.db.ok ? "✅ OK" : "❌ DOWN"} · Storage:{" "}
                  {healthReport.checks.storage.ok ? "✅ OK" : "❌ UNWRITABLE"}
                </p>
                <p className="text-[10px] text-ink/60">
                  Chunk staging: {healthReport.checks.chunkStaging.usedMb}/{healthReport.checks.chunkStaging.quotaMb} MB
                </p>
              </div>

              <div className="border border-line/35 bg-surface p-2.5">
                <p className="text-[10px] text-ink/60 uppercase">Disk Free Space</p>
                <p className="mt-1 font-bold">
                  {healthReport.checks.disk.freeGb !== null
                    ? `${healthReport.checks.disk.freeGb} GB free (${healthReport.checks.disk.usedPct ?? "?"}% used)`
                    : "Unavailable"}
                </p>
                <p className="text-[10px] text-ink/60 uppercase">
                  Status: {healthReport.checks.disk.status}
                  {healthReport.checks.disk.totalGb !== null ? ` · ${healthReport.checks.disk.totalGb} GB total` : ""}
                </p>
              </div>

              <div className="border border-line/35 bg-surface p-2.5">
                <p className="text-[10px] text-ink/60 uppercase">DOMjudge Backend</p>
                <p className="mt-1 font-bold">
                  {healthReport.checks.domjudge.status.toUpperCase()} ({healthReport.checks.domjudge.activeJudgehosts}/
                  {healthReport.checks.domjudge.totalJudgehosts} hosts)
                </p>
                <p className="text-[10px] text-ink/60">
                  {healthReport.checks.domjudge.version
                    ? `v${healthReport.checks.domjudge.version}`
                    : "Version unknown"}
                </p>
              </div>

              {healthReport.resources && (
                <div className="border border-line/35 bg-surface p-2.5">
                  <p className="text-[10px] text-ink/60 uppercase">Arena Process</p>
                  <p className="mt-1 font-bold">
                    RSS {healthReport.resources.rssMb} MB · Heap {healthReport.resources.heapUsedMb}/
                    {healthReport.resources.heapTotalMb} MB
                  </p>
                  <p className="text-[10px] text-ink/60">
                    Load (1m): {healthReport.resources.loadAvg1m ?? "—"} · Uptime{" "}
                    {Math.floor(healthReport.resources.uptimeSec / 60)}m
                  </p>
                </div>
              )}
            </div>
          )}

          {healthReport && healthReport.checks.domjudge.judgehosts.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase text-ink/65">Per-Judgehost Breakdown</p>
              <div className="flex flex-wrap gap-1.5">
                {healthReport.checks.domjudge.judgehosts.map((h) => (
                  <span
                    key={h.hostname}
                    className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[11px] ${
                      h.online
                        ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-signal/60 bg-signal/10 text-signal"
                    }`}
                  >
                    <span className={`inline-block h-2 w-2 rounded-full ${h.online ? "bg-emerald-500" : "bg-signal"}`} />
                    <span className="font-bold">{h.hostname}</span>
                    <span className="text-[10px] opacity-75">
                      {h.online ? "online" : h.enabled ? "stale" : "disabled"}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {canary && (
            <div className="space-y-1.5 border-t border-line/30 pt-3">
              <div className="flex items-center justify-between">
                <p className="font-bold text-title">
                  CANARY SMOKE TEST:{" "}
                  <span
                    className={
                      canary.overall === "pass"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : canary.overall === "warn"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-signal"
                    }
                  >
                    {canary.overall.toUpperCase()}
                  </span>
                </p>
                <span className="text-[10px] text-ink/55">{new Date(canary.checkedAt).toLocaleTimeString()}</span>
              </div>
              <div className="space-y-1">
                {canary.steps.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 border border-line/25 bg-surface px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2">
                      <span>{s.status === "pass" ? "✅" : s.status === "warn" ? "⚠️" : "❌"}</span>
                      <span className="font-bold">{s.label}</span>
                      <span className="text-ink/75">{s.detail}</span>
                    </div>
                    <span className="text-[10px] text-ink/55">{s.latencyMs}ms</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {showPush && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}
    </div>
  );
}
