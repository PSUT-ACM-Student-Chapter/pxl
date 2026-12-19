"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { DomjudgeOpsAlertsBanner } from "@/components/DomjudgeOpsAlertsBanner";
import { PendingJudgeRequestRow } from "@/components/PendingJudgeRequestRow";
import { PushToggle } from "@/components/PushToggle";
import { toggleContestLockdownAction, toggleProdDeployPauseAction } from "../../actions";
import { decideJudgeRequestAction } from "./role-actions";
import { playHubChime, sendStaffOsNotification, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import type { IcpcHealthReport } from "@/lib/icpc-health";
import type { JudgeRequestItem } from "@/lib/icpc-judge-invite-utils";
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
  pendingJudgeRequests: JudgeRequestItem[];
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
  mode?: "quick" | "integration";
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
  contestStatus,
  initialBalloonUnclaimed,
  initialActiveJudgehosts,
  initialTotalJudgehosts,
  initialPendingSubmissions,
  initialPendingJudgeRequests = [],
  decidedJudgeRequestIds = [],
  canGrantDomjudge = false,
  pushPublicKey,
  initialContestLockdown = false,
  canGlobalManage = false,
  initialProdDeployPaused = false,
  canPauseProdDeploys = false,
  onTelemetry,
  onJudgeRequestDecided,
  onProdDeployPausedChange,
}: {
  slug: string;
  contestStatus?: string;
  initialBalloonUnclaimed: number;
  initialActiveJudgehosts: number;
  initialTotalJudgehosts: number;
  initialPendingSubmissions: number;
  initialPendingJudgeRequests?: JudgeRequestItem[];
  decidedJudgeRequestIds?: string[];
  canGrantDomjudge?: boolean;
  pushPublicKey: string | null;
  initialContestLockdown?: boolean;
  canGlobalManage?: boolean;
  initialProdDeployPaused?: boolean;
  canPauseProdDeploys?: boolean;
  onTelemetry?: (next: AdminLiveTelemetry) => void;
  onJudgeRequestDecided?: (req: JudgeRequestItem, decision: "approve" | "deny", updated?: JudgeRequestItem) => void;
  onProdDeployPausedChange?: (paused: boolean) => void;
}) {
  const [live, setLive] = useState<AdminLiveTelemetry | null>(null);
  const liveRef = useRef<AdminLiveTelemetry | null>(null);
  const [showJudgeRequests, setShowJudgeRequests] = useState(initialPendingJudgeRequests.length > 0);
  const [judgeDecisionFlash, setJudgeDecisionFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [judgeActionPending, startJudgeTransition] = useTransition();
  const [dismissedRequestIds, setDismissedRequestIds] = useState<string[]>([]);
  const [judgeDomjudgeMap, setJudgeDomjudgeMap] = useState<Record<string, boolean>>({});
  const onTelemetryRef = useRef(onTelemetry);
  useEffect(() => {
    onTelemetryRef.current = onTelemetry;
  }, [onTelemetry]);
  useEffect(() => {
    liveRef.current = live;
    if (live) onTelemetryRef.current?.(live);
  }, [live]);
  const [lockdownOn, setLockdownOn] = useState(initialContestLockdown);
  const [lockdownSaving, setLockdownSaving] = useState(false);
  const [confirmLockdown, setConfirmLockdown] = useState(false);
  const [lockdownError, setLockdownError] = useState<string | null>(null);
  const [deployPaused, setDeployPaused] = useState(initialProdDeployPaused);
  const [deploySaving, setDeploySaving] = useState(false);
  const [confirmDeployPause, setConfirmDeployPause] = useState(false);
  const [deployError, setDeployError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDeployPaused(initialProdDeployPaused), 0);
    return () => clearTimeout(t);
  }, [initialProdDeployPaused]);

  useEffect(() => {
    if (!confirmLockdown && !confirmDeployPause) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmLockdown && !lockdownSaving) setConfirmLockdown(false);
      if (confirmDeployPause && !deploySaving) setConfirmDeployPause(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmLockdown, lockdownSaving, confirmDeployPause, deploySaving]);
  const [showPush, setShowPush] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const [healthReport, setHealthReport] = useState<IcpcHealthReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [canary, setCanary] = useState<CanaryResponse | null>(null);
  const [canaryRunningMode, setCanaryRunningMode] = useState<"quick" | "integration" | null>(null);
  const canaryRunning = canaryRunningMode !== null;

  const initializedRef = useRef(false);
  const seenCriticalRef = useRef<Set<string>>(new Set());
  const seenJudgeReqIdsRef = useRef<Set<string>>(new Set(initialPendingJudgeRequests.map((r) => r.id)));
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

  async function runCanarySmokeTest(mode: "quick" | "integration" = "integration") {
    setCanaryRunningMode(mode);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/health/canary`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as Partial<CanaryResponse> | null;
      if (!res.ok || !data || !Array.isArray(data.steps) || !data.overall) {
        setCanary({
          ok: false,
          mode,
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
        mode,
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
      setCanaryRunningMode(null);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let loopGen = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(`pxl:icpc:admin-live:${slug}`);
      } catch {
        channel = null;
      }
    }

    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        if (!document.hidden) await load();
        if (cancelled || gen !== loopGen) return;
        schedule(8_000, gen);
      }, delayMs);
    };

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

          const nextPendingJudgeReqs = Array.isArray(d.pendingJudgeRequests) ? d.pendingJudgeRequests : [];
          const newJudgeReqs = nextPendingJudgeReqs.filter((r) => !seenJudgeReqIdsRef.current.has(r.id));
          if (newJudgeReqs.length > 0) {
            for (const r of newJudgeReqs) seenJudgeReqIdsRef.current.add(r.id);
            setShowJudgeRequests(true);
            playHubChime("clar");
            sendStaffOsNotification(
              `⚖️ Judge Request: ${newJudgeReqs[0].displayName}`,
              `Code ${newJudgeReqs[0].pairingCode} — approve in Admin Studio.`,
              `icpc-judge-req-${slug}`,
            );
          }

          const prev = liveRef.current;
          const nextTelemetry: AdminLiveTelemetry = {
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
            pendingJudgeRequests: nextPendingJudgeReqs,
            domjudge: {
              ok: dj.ok,
              activeJudgehosts: dj.hostsOk ? dj.activeJudgehosts : (prev?.domjudge.activeJudgehosts ?? initialActiveJudgehosts),
              totalJudgehosts: dj.hostsOk ? dj.totalJudgehosts : (prev?.domjudge.totalJudgehosts ?? initialTotalJudgehosts),
              pendingSubmissions: dj.ok ? dj.pendingSubmissions : (prev?.domjudge.pendingSubmissions ?? initialPendingSubmissions),
              oldestPendingSec: dj.ok ? dj.oldestPendingSec : (prev?.domjudge.oldestPendingSec ?? 0),
              pressure: dj.pressure ?? "ok",
              alerts: nextAlerts,
            },
          };

          liveRef.current = nextTelemetry;
          setLive(nextTelemetry);
          try {
            channel?.postMessage({ type: "telemetry", payload: nextTelemetry });
          } catch {
            // ignore channel serialization/closed errors
          }
        }
      } catch {
        // ignore transient errors
      }
    };

    if (channel) {
      channel.onmessage = (event: MessageEvent) => {
        if (cancelled) return;
        const msg = event.data as { type?: string; payload?: AdminLiveTelemetry } | null;
        if (
          !msg ||
          msg.type !== "telemetry" ||
          !msg.payload?.contest ||
          !msg.payload.balloonSummary ||
          !msg.payload.domjudge
        ) {
          return;
        }
        const shared = msg.payload;
        const sharedAlerts = Array.isArray(shared.domjudge.alerts) ? shared.domjudge.alerts : [];
        initializedRef.current = true;
        seenCriticalRef.current = new Set(
          sharedAlerts.filter((a) => a.severity === "critical").map((a) => a.code),
        );
        const sharedJudgeReqs = Array.isArray(shared.pendingJudgeRequests) ? shared.pendingJudgeRequests : [];
        const unseenReqs = sharedJudgeReqs.filter((r) => !seenJudgeReqIdsRef.current.has(r.id));
        if (unseenReqs.length > 0) {
          for (const r of unseenReqs) seenJudgeReqIdsRef.current.add(r.id);
          setShowJudgeRequests(true);
        }
        liveRef.current = shared;
        setLive(shared);
        // Reset next poll timer with small jitter so sibling tabs don't hit /admin/live redundantly
        schedule(8_000 + Math.floor(Math.random() * 1_500), ++loopGen);
      };
    }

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
      if (channel) {
        channel.onmessage = null;
        channel.close();
      }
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
  const effectiveContestStatus = live?.contest.status ?? contestStatus;
  const domjudgeDown = live !== null && !live.domjudge.ok;
  const pendingJudgeReqs = (live ? live.pendingJudgeRequests : initialPendingJudgeRequests).filter(
    (r) => !dismissedRequestIds.includes(r.id) && !decidedJudgeRequestIds.includes(r.id),
  );

  function handleQuickJudgeDecision(req: JudgeRequestItem, decision: "approve" | "deny") {
    setJudgeDecisionFlash(null);
    const grantDomjudge =
      decision === "approve" && canGrantDomjudge && req.mode === "google"
        ? (judgeDomjudgeMap[req.id] ?? req.grantDomjudge)
        : false;
    startJudgeTransition(async () => {
      try {
        const res = await decideJudgeRequestAction(slug, {
          requestId: req.id,
          decision,
          grantDomjudge,
        });
        if (!res.ok) {
          setJudgeDecisionFlash({ ok: false, text: res.error });
          return;
        }
        setDismissedRequestIds((prev) => (prev.includes(req.id) ? prev : [...prev, req.id]));
        setLive((prev) =>
          prev
            ? { ...prev, pendingJudgeRequests: prev.pendingJudgeRequests.filter((r) => r.id !== req.id) }
            : prev,
        );
        onJudgeRequestDecided?.(req, decision, decision === "approve" ? res.data?.request : undefined);
        setJudgeDecisionFlash({ ok: true, text: res.message ?? (decision === "approve" ? "Approved." : "Denied.") });
      } catch {
        setJudgeDecisionFlash({ ok: false, text: "Network error — please try again." });
      }
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line/40 bg-panel px-3 py-2 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`border px-1.5 py-0.5 text-[10px] font-bold ${
              domjudgeDown || pressure === "critical"
                ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200 animate-pulse motion-reduce:animate-none"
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
          {effectiveContestStatus === "running" && (
            <span
              title="Contest Priority Mode active — background Arena crons are deferred"
              className="border border-emerald-700/80 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-900 dark:border-emerald-400/70 dark:bg-emerald-500/20 dark:text-emerald-200"
            >
              ⚡ PRIORITY MODE
            </span>
          )}
          {pendingJudgeReqs.length > 0 && (
            <button
              type="button"
              onClick={() => setShowJudgeRequests((v) => !v)}
              className="border-2 border-amber-500 bg-amber-500/20 px-2 py-0.5 font-bold text-amber-950 dark:text-amber-200 animate-pulse motion-reduce:animate-none hover:bg-amber-500/30"
            >
              ⚖️ JUDGES: {pendingJudgeReqs.length} waiting
            </button>
          )}
          <Link
            href={`/icpc/${slug}/judge`}
            className={`border px-2 py-0.5 font-bold ${
              unclaimedClars > 0
                ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                : "border-line/30 bg-surface text-ink/80 hover:border-line"
            }`}
          >
            CLARS: {unansweredClars} pending{unclaimedClars > 0 ? ` (${unclaimedClars} unclaimed!)` : ""}
          </Link>
          <Link
            href={`/icpc/${slug}/balloons`}
            className={`border px-2 py-0.5 font-bold ${
              unclaimedBalloons > 0
                ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                : "border-line/30 bg-surface text-ink/80 hover:border-line"
            }`}
          >
            BALLOONS: {unclaimedBalloons} waiting
          </Link>
          <span
            className={`border px-2 py-0.5 ${
              live !== null && activeHosts === 0
                ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200 font-bold"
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
                ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200 font-bold animate-pulse motion-reduce:animate-none"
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
          {canGlobalManage &&
            (confirmLockdown ? (
              <div className="inline-flex flex-wrap items-center gap-1 border-2 border-amber-600 bg-amber-500/20 px-2 py-0.5">
                <span className="text-[11px] font-bold text-amber-950 dark:text-amber-200">
                  {lockdownOn ? "Disable site-wide lockdown?" : "Enable site-wide lockdown?"}
                </span>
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
                        setConfirmLockdown(false);
                      } else if (!res.ok) {
                        setLockdownError(res.error);
                      }
                    } catch {
                      setLockdownError("Network error updating Contest Lockdown.");
                    } finally {
                      setLockdownSaving(false);
                    }
                  }}
                  className="border border-line bg-signal px-2 py-0.5 font-bold text-white hover:brightness-110 disabled:opacity-50"
                >
                  {lockdownSaving ? "SAVING…" : "CONFIRM"}
                </button>
                <button
                  type="button"
                  disabled={lockdownSaving}
                  onClick={() => setConfirmLockdown(false)}
                  className="border border-line/40 bg-surface px-1.5 py-0.5 text-ink/80 hover:border-line"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={lockdownSaving}
                onClick={() => setConfirmLockdown(true)}
                title="Disable all non-contest website features (including cats, holiday effects, tours, and extra nav) across Arena & IDE during contests"
                className={`border px-2.5 py-0.5 font-bold transition-colors disabled:opacity-50 ${
                  lockdownOn
                    ? "border-amber-600 bg-amber-500 text-slate-950"
                    : "border-line/40 bg-surface text-ink/80 hover:border-line"
                }`}
              >
                {lockdownOn ? "🔒 LOCKDOWN: ON" : "🔓 LOCKDOWN: OFF"}
              </button>
            ))}
          {lockdownError && (
            <span className="border border-signal bg-signal/15 px-2 py-0.5 text-[11px] font-bold text-rose-800 dark:text-rose-200">
              {lockdownError}
            </span>
          )}
          {canPauseProdDeploys &&
            (confirmDeployPause ? (
              <div className="inline-flex flex-wrap items-center gap-1 border-2 border-amber-600 bg-amber-500/15 px-2 py-0.5 text-[11px]">
                <span className="font-bold text-ink">
                  {deployPaused ? "Resume daily prod deploys?" : "Pause daily prod deploys?"}
                </span>
                <button
                  type="button"
                  disabled={deploySaving}
                  onClick={async () => {
                    setDeploySaving(true);
                    setDeployError(null);
                    try {
                      const res = await toggleProdDeployPauseAction(slug, !deployPaused);
                      if (res.ok && res.data) {
                        setDeployPaused(res.data.paused);
                        onProdDeployPausedChange?.(res.data.paused);
                        setConfirmDeployPause(false);
                      } else if (!res.ok) {
                        setDeployError(res.error);
                      }
                    } catch {
                      setDeployError("Network error updating prod auto-deploy pause.");
                    } finally {
                      setDeploySaving(false);
                    }
                  }}
                  className="border border-line bg-sky-700 px-2 py-0.5 font-bold text-white hover:brightness-110 disabled:opacity-50"
                >
                  {deploySaving ? "SAVING…" : "CONFIRM"}
                </button>
                <button
                  type="button"
                  disabled={deploySaving}
                  onClick={() => setConfirmDeployPause(false)}
                  className="border border-line/40 bg-surface px-1.5 py-0.5 text-ink/80 hover:border-line"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={deploySaving}
                onClick={() => {
                  setDeployError(null);
                  setConfirmDeployPause(true);
                }}
                title="Pause or resume scheduled daily 15:00 Amman production auto-deploys (arena-prod.yml) during contests"
                className={`border px-2.5 py-0.5 font-bold transition-colors disabled:opacity-50 ${
                  deployPaused
                    ? "border-amber-600 bg-amber-400 text-slate-950"
                    : "border-line/40 bg-surface text-ink/80 hover:border-line"
                }`}
              >
                {deployPaused ? "⏸ DEPLOYS: PAUSED" : "▶ DEPLOYS: AUTO"}
              </button>
            ))}
          {deployError && (
            <span
              role="alert"
              className="inline-flex items-center gap-1.5 border border-signal bg-signal/15 px-2 py-0.5 text-[11px] font-bold text-rose-800 dark:text-rose-200"
            >
              <span>{deployError}</span>
              <button
                type="button"
                aria-label="Dismiss deploy pause error"
                onClick={() => setDeployError(null)}
                className="underline"
              >
                ×
              </button>
            </span>
          )}
          <button
            type="button"
            disabled={canaryRunning}
            onClick={() => {
              setShowHealth(true);
              if (!healthReport && !healthLoading) void fetchSystemHealth();
              void runCanarySmokeTest("integration");
            }}
            title="Run full contest-day integration test: DB/roster, disk, DOMjudge API & languages, judgehosts, scoreboard, live Piston C++/Python run, hidden-jury DOMjudge submission → verdict, and deploy-freeze safeguards"
            className={`border px-2.5 py-0.5 text-[11px] font-bold transition-colors disabled:opacity-50 ${
              canary?.overall === "pass"
                ? "border-emerald-700 bg-emerald-700 text-white"
                : canary?.overall === "warn"
                  ? "border-amber-600 bg-amber-400 text-slate-950"
                  : canary?.overall === "fail"
                    ? "border-line bg-signal text-white"
                    : "border-sky-800 bg-sky-700 text-white hover:brightness-110"
            }`}
          >
            {canaryRunningMode === "integration"
              ? "🧪 RUNNING E2E…"
              : canaryRunningMode === "quick"
                ? "⚡ CHECKING…"
                : canary
                  ? `🧪 ${canary.mode === "integration" ? "E2E" : "CANARY"}: ${canary.overall.toUpperCase()}`
                  : "🧪 INTEGRATION TEST"}
          </button>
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
      {judgeDecisionFlash && (!showJudgeRequests || pendingJudgeReqs.length === 0) && (
        <div
          role={judgeDecisionFlash.ok ? "status" : "alert"}
          className={`flex items-center justify-between gap-2 border-2 px-3 py-1.5 font-mono text-xs ${
            judgeDecisionFlash.ok
              ? "border-emerald-600/60 bg-emerald-500/10 text-ink"
              : "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
          }`}
        >
          <span>{judgeDecisionFlash.text}</span>
          <button
            type="button"
            onClick={() => setJudgeDecisionFlash(null)}
            className="underline shrink-0"
          >
            OK
          </button>
        </div>
      )}
      {showJudgeRequests && pendingJudgeReqs.length > 0 && (
        <div className="border-2 border-amber-500/80 bg-amber-500/10 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase text-amber-950 dark:text-amber-200">
              ⚖️ Pending Judge Approvals ({pendingJudgeReqs.length})
            </span>
            <button
              type="button"
              onClick={() => setShowJudgeRequests(false)}
              className="font-mono text-[11px] text-ink/70 hover:text-ink underline"
            >
              Hide
            </button>
          </div>
          {judgeDecisionFlash && (
            <div
              role={judgeDecisionFlash.ok ? "status" : "alert"}
              className={`flex items-center justify-between gap-2 border px-2.5 py-1 font-mono text-xs ${
                judgeDecisionFlash.ok
                  ? "border-emerald-600/60 bg-emerald-500/10 text-ink"
                  : "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
              }`}
            >
              <span>{judgeDecisionFlash.text}</span>
              <button
                type="button"
                onClick={() => setJudgeDecisionFlash(null)}
                className="underline shrink-0"
              >
                OK
              </button>
            </div>
          )}
          {pendingJudgeReqs.map((req) => (
            <PendingJudgeRequestRow
              key={req.id}
              req={req}
              compact
              canGrantDomjudge={canGrantDomjudge}
              includeDomjudge={judgeDomjudgeMap[req.id] ?? req.grantDomjudge}
              onToggleDomjudge={(checked) =>
                setJudgeDomjudgeMap((prev) => ({ ...prev, [req.id]: checked }))
              }
              pending={judgeActionPending}
              onApprove={() => handleQuickJudgeDecision(req, "approve")}
              onDeny={() => handleQuickJudgeDecision(req, "deny")}
            />
          ))}
        </div>
      )}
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
                      ? "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                      : healthReport.status === "degraded"
                        ? "border-amber bg-amber/20 text-ink"
                        : "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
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
                onClick={() => void runCanarySmokeTest("quick")}
                className="btn btn-ghost px-2 py-1 text-[11px]"
              >
                {canaryRunningMode === "quick" ? "⚡ CHECKING…" : "⚡ QUICK CHECK"}
              </button>
              <button
                type="button"
                disabled={canaryRunning}
                onClick={() => void runCanarySmokeTest("integration")}
                className="btn btn-primary px-2.5 py-1 text-[11px]"
              >
                {canaryRunningMode === "integration" ? "🧪 RUNNING INTEGRATION TEST…" : "🧪 FULL INTEGRATION TEST"}
              </button>
            </div>
          </div>

          {canaryRunningMode === "integration" && (
            <p
              role="status"
              aria-live="polite"
              className="border border-sky-600/50 bg-sky-500/10 px-3 py-2 text-[11px] text-ink"
            >
              ⏳ Running live end-to-end integration test: compiling &amp; executing C++/Python on Piston and submitting a hidden-jury probe to DOMjudge judgehosts (never touches scoreboard, balloons, or judge queue)…
            </p>
          )}

          {healthError && <p className="text-rose-800 dark:text-rose-200">{healthError}</p>}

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
                        ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                        : "border-signal/60 bg-signal/10 text-rose-800 dark:text-rose-200"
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
                  {canary.mode === "integration" ? "FULL INTEGRATION TEST" : "QUICK CANARY CHECK"}:{" "}
                  <span
                    className={
                      canary.overall === "pass"
                        ? "text-emerald-700 dark:text-emerald-300"
                        : canary.overall === "warn"
                          ? "text-amber-800 dark:text-amber-300"
                          : "text-rose-800 dark:text-rose-200"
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
