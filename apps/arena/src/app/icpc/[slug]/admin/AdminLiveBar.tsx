"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { DomjudgeOpsAlertsBanner } from "@/components/DomjudgeOpsAlertsBanner";
import { IcpcNotificationPrompt } from "@/components/IcpcNotificationPrompt";
import { PendingJudgeRequestRow } from "@/components/PendingJudgeRequestRow";
import { decideJudgeRequestAction } from "./role-actions";
import { playHubChime, sendStaffOsNotification, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import type { IcpcHealthReport } from "@/lib/icpc-health";
import type { JudgeRequestItem } from "@/lib/icpc-judge-invite-utils";
import type { DomjudgeOpsAlert, DomjudgePressure } from "@/lib/icpc-ops-alerts";
import { Badge } from "@pxl/ui";
import { useCampusLanProbe } from "@/lib/icpc-lan-probe";
import { resolveAdminLivePollIntervalMs } from "@/lib/icpc-smart-poll";
import { useSmartPoll, type SmartPollStore } from "./_hooks/useSmartPoll";

export type AdminLiveTelemetry = {
  contest: { status: string; isFrozen: boolean; freezeStartsAtIso?: string | null };
  unansweredClars: number;
  unclaimedClars: number;
  balloonSummary: { unclaimed: number; claimed: number; delivered: number };
  teamsOnlineCount: number;
  signedInCount?: number;
  totalTeams?: number;
  pendingPrintJobs: number;
  lockoutAttemptsRecent: number;
  seenTeamIds?: string[];
  pendingJudgeRequests: JudgeRequestItem[];
  domjudge: {
    ok: boolean;
    skipped?: boolean;
    activeJudgehosts: number;
    totalJudgehosts: number;
    pendingSubmissions: number;
    oldestPendingSec: number;
    pressure: DomjudgePressure;
    alerts: DomjudgeOpsAlert[];
  };
  runtime?: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
    cacheHitRatePct: number | null;
    cacheEntries: number;
    cacheMb: number;
    configGen: number;
    activityGen: number;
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
  toolsOpen = false,
  judgeBackend = "native",
  infraTone = "ok",
  workerOnlineCount = null,
  workerTotalCount = null,
  onToolsOpenChange,
  onOpenSafeguards,
  onTelemetry,
  onPollStoreChange,
  onJudgeRequestDecided,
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
  toolsOpen?: boolean;
  judgeBackend?: "native" | "domjudge" | "shadow";
  infraTone?: "ok" | "warn" | "danger";
  workerOnlineCount?: number | null;
  workerTotalCount?: number | null;
  onToolsOpenChange?: (open: boolean) => void;
  onOpenSafeguards?: () => void;
  onTelemetry?: (next: AdminLiveTelemetry) => void;
  onPollStoreChange?: (store: SmartPollStore) => void;
  onJudgeRequestDecided?: (req: JudgeRequestItem, decision: "approve" | "deny", updated?: JudgeRequestItem) => void;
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
  const initialDjRef = useRef({
    activeJudgehosts: initialActiveJudgehosts,
    totalJudgehosts: initialTotalJudgehosts,
    pendingSubmissions: initialPendingSubmissions,
  });
  useEffect(() => {
    initialDjRef.current = {
      activeJudgehosts: initialActiveJudgehosts,
      totalJudgehosts: initialTotalJudgehosts,
      pendingSubmissions: initialPendingSubmissions,
    };
  }, [initialActiveJudgehosts, initialTotalJudgehosts, initialPendingSubmissions]);
  useEffect(() => {
    liveRef.current = live;
    if (live) onTelemetryRef.current?.(live);
  }, [live]);
  const judgeBackendRef = useRef(judgeBackend);
  useEffect(() => {
    judgeBackendRef.current = judgeBackend;
  }, [judgeBackend]);
  const lockdownOn = initialContestLockdown;
  const deployPaused = initialProdDeployPaused;

  const [healthReport, setHealthReport] = useState<IcpcHealthReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [canary, setCanary] = useState<CanaryResponse | null>(null);
  const [canaryRunningMode, setCanaryRunningMode] = useState<"quick" | "integration" | null>(null);
  const canaryRunning = canaryRunningMode !== null;
  const lanProbe = useCampusLanProbe(process.env.NEXT_PUBLIC_CAMPUS_LAN_URL);

  const initializedRef = useRef(false);
  const seenCriticalRef = useRef<Set<string>>(new Set());
  const seenJudgeReqIdsRef = useRef<Set<string>>(new Set(initialPendingJudgeRequests.map((r) => r.id)));
  const flashCleanupRef = useRef<(() => void) | null>(null);
  const healthAutoFetchedRef = useRef(false);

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

  const channelRef = useRef<BroadcastChannel | null>(null);
  const pollContestStatus = live?.contest.status ?? contestStatus;
  const pollHasActiveAlerts =
    judgeBackend !== "native" && (live?.domjudge.alerts?.length ?? 0) > 0;
  const pollIntervalMs = resolveAdminLivePollIntervalMs(pollContestStatus, {
    hasActiveAlerts: pollHasActiveAlerts,
  });

  const handleLivePoll = useCallback(
    async ({ signal, etag }: { signal: AbortSignal; etag: string | null }) => {
      const headers: Record<string, string> = {};
      if (etag) headers["If-None-Match"] = etag;
      const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/admin/live`, {
        cache: "no-store",
        headers,
        signal,
      });
      if (signal.aborted) return { ok: true, unchanged: true };
      const nextEtag = res.headers.get("etag") ?? etag;
      if (res.status === 304) {
        try {
          channelRef.current?.postMessage({ type: "heartbeat", etag: nextEtag });
        } catch {
          // ignore channel errors
        }
        return { ok: true, unchanged: true, etag: nextEtag };
      }
      if (res.status === 401 || res.status === 403) {
        return { ok: false, stop: true, etag: nextEtag };
      }
      if (!res.ok) return { ok: false, etag: nextEtag };

      const d = (await res.json()) as {
        ok?: boolean;
        clarsOk?: boolean;
        domjudge?: AdminLiveTelemetry["domjudge"] & { hostsOk?: boolean };
      } & Partial<Omit<AdminLiveTelemetry, "domjudge">>;

      if (signal.aborted || !d?.ok || !d.contest || !d.balloonSummary || !d.domjudge) {
        return { ok: false, etag: nextEtag };
      }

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

      if (judgeBackendRef.current !== "native" && newlyCritical.length > 0) {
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
        signedInCount:
          typeof d.signedInCount === "number" ? d.signedInCount : prev?.signedInCount,
        totalTeams: typeof d.totalTeams === "number" ? d.totalTeams : prev?.totalTeams,
        pendingPrintJobs:
          typeof d.pendingPrintJobs === "number" ? d.pendingPrintJobs : (prev?.pendingPrintJobs ?? 0),
        lockoutAttemptsRecent:
          typeof d.lockoutAttemptsRecent === "number"
            ? d.lockoutAttemptsRecent
            : (prev?.lockoutAttemptsRecent ?? 0),
        seenTeamIds: Array.isArray(d.seenTeamIds) ? d.seenTeamIds : prev?.seenTeamIds,
        pendingJudgeRequests: nextPendingJudgeReqs,
        domjudge: {
          ok: dj.ok,
          skipped: dj.skipped,
          activeJudgehosts: dj.hostsOk
            ? dj.activeJudgehosts
            : (prev?.domjudge.activeJudgehosts ?? initialDjRef.current.activeJudgehosts),
          totalJudgehosts: dj.hostsOk
            ? dj.totalJudgehosts
            : (prev?.domjudge.totalJudgehosts ?? initialDjRef.current.totalJudgehosts),
          pendingSubmissions: dj.ok
            ? dj.pendingSubmissions
            : (prev?.domjudge.pendingSubmissions ?? initialDjRef.current.pendingSubmissions),
          oldestPendingSec: dj.ok ? dj.oldestPendingSec : (prev?.domjudge.oldestPendingSec ?? 0),
          pressure: dj.pressure ?? "ok",
          alerts: nextAlerts,
        },
        runtime: d.runtime ?? prev?.runtime,
      };

      liveRef.current = nextTelemetry;
      setLive(nextTelemetry);
      try {
        channelRef.current?.postMessage({ type: "telemetry", payload: nextTelemetry, etag: nextEtag });
      } catch {
        // ignore channel serialization/closed errors
      }
      return { ok: true, etag: nextEtag };
    },
    [slug],
  );

  const livePoll = useSmartPoll({
    resetKey: slug,
    enabled: true,
    intervalMs: pollIntervalMs,
    initialDelayMs: 500,
    onPoll: handleLivePoll,
  });

  const onPollStoreChangeRef = useRef(onPollStoreChange);
  useEffect(() => {
    onPollStoreChangeRef.current = onPollStoreChange;
  }, [onPollStoreChange]);

  useEffect(() => {
    onPollStoreChangeRef.current?.(livePoll.store);
  }, [livePoll.store]);

  const pausedRef = useRef(livePoll.paused);
  const pollIntervalMsRef = useRef(pollIntervalMs);
  useEffect(() => {
    pausedRef.current = livePoll.paused;
    pollIntervalMsRef.current = pollIntervalMs;
  }, [livePoll.paused, pollIntervalMs]);

  const { reschedule, markUpdatedNow, syncEtag } = livePoll;

  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(`pxl:icpc:admin-live:${slug}`);
      } catch {
        channel = null;
      }
    }
    channelRef.current = channel;

    if (channel) {
      channel.onmessage = (event: MessageEvent) => {
        if (pausedRef.current) return;
        const msg = event.data as {
          type?: string;
          payload?: AdminLiveTelemetry;
          etag?: string | null;
        } | null;
        if (!msg) return;

        if (msg.type === "heartbeat") {
          if (msg.etag !== undefined) {
            syncEtag(msg.etag);
          }
          markUpdatedNow();
          const baseInterval = pollIntervalMsRef.current;
          if (baseInterval !== null) {
            reschedule(baseInterval + Math.floor(Math.random() * 1_500));
          }
          return;
        }

        if (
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
        if (msg.etag !== undefined) {
          syncEtag(msg.etag);
        }
        markUpdatedNow();
        const baseInterval = pollIntervalMsRef.current;
        if (baseInterval !== null) {
          reschedule(baseInterval + Math.floor(Math.random() * 1_500));
        }
      };
    }

    return () => {
      flashCleanupRef.current?.();
      flashCleanupRef.current = null;
      channelRef.current = null;
      if (channel) {
        channel.onmessage = null;
        channel.close();
      }
    };
  }, [slug, reschedule, markUpdatedNow, syncEtag]);

  const encodedSlug = encodeURIComponent(slug);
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

  useEffect(() => {
    if (!toolsOpen || healthAutoFetchedRef.current) return;
    const t = setTimeout(() => {
      if (healthAutoFetchedRef.current) return;
      healthAutoFetchedRef.current = true;
      void fetchSystemHealth();
    }, 0);
    return () => clearTimeout(t);
  }, [toolsOpen]);

  const hasUrgentInline =
    Boolean(judgeDecisionFlash && (!showJudgeRequests || pendingJudgeReqs.length === 0)) ||
    pendingJudgeReqs.length > 0 ||
    (judgeBackend !== "native" && alerts.length > 0) ||
    lockdownOn ||
    toolsOpen;

  if (!hasUrgentInline) return null;

  return (
    <div className="space-y-2.5">
      {/* Urgent-Only Strips (visible even while System & Ops panel is closed) */}
      {lockdownOn && !toolsOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-600 bg-amber-500/15 px-3.5 py-2 font-mono text-xs text-amber-950 dark:text-amber-100">
          <span className="font-bold">
            🔒 SITE-WIDE CONTEST LOCKDOWN IS ACTIVE — non-contest Arena &amp; IDE features are hidden.
          </span>
          <button
            type="button"
            onClick={() => (onOpenSafeguards ? onOpenSafeguards() : onToolsOpenChange?.(true))}
            className="min-h-8 cursor-pointer border border-amber-700 bg-surface px-2.5 py-1 text-[11px] font-bold uppercase text-ink hover:border-line focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber pointer-coarse:min-h-11"
          >
            Manage →
          </button>
        </div>
      )}

      {judgeDecisionFlash && (!showJudgeRequests || pendingJudgeReqs.length === 0) && (
        <div
          role={judgeDecisionFlash.ok ? "status" : "alert"}
          className={`flex items-center justify-between gap-2 border-2 px-3.5 py-2 font-mono text-xs ${
            judgeDecisionFlash.ok
              ? "border-emerald-600/60 bg-emerald-500/10 text-ink"
              : "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
          }`}
        >
          <span>{judgeDecisionFlash.text}</span>
          <button
            type="button"
            onClick={() => setJudgeDecisionFlash(null)}
            className="shrink-0 underline"
          >
            OK
          </button>
        </div>
      )}

      {lanProbe.status === "blocked" && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber/60 bg-amber/15 px-3.5 py-2 font-mono text-xs text-ink"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="warning" size="sm">LAN BLOCKED</Badge>
            <span>{lanProbe.label}</span>
          </div>
          <button
            type="button"
            onClick={lanProbe.reprobe}
            className="shrink-0 font-bold text-title underline hover:opacity-80"
          >
            Re-probe
          </button>
        </div>
      )}

      {pendingJudgeReqs.length > 0 && (
        showJudgeRequests ? (
          <div className="border-2 border-amber-500/80 bg-amber-500/10 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-bold uppercase text-amber-950 dark:text-amber-200">
                ⚖️ Pending Judge Approvals ({pendingJudgeReqs.length})
              </span>
              <button
                type="button"
                onClick={() => setShowJudgeRequests(false)}
                className="font-mono text-[11px] text-ink/75 underline hover:text-ink"
              >
                Collapse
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
                  className="shrink-0 underline"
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
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500 bg-amber-500/15 px-3.5 py-2 font-mono text-xs text-amber-950 dark:text-amber-200">
            <span className="font-bold">
              ⚖️ {pendingJudgeReqs.length} judge join request{pendingJudgeReqs.length === 1 ? "" : "s"} waiting for approval
            </span>
            <button
              type="button"
              onClick={() => setShowJudgeRequests(true)}
              className="border border-amber-700 bg-surface px-2.5 py-0.5 text-[11px] font-bold uppercase text-ink hover:border-line"
            >
              Review →
            </button>
          </div>
        )
      )}

      {judgeBackend !== "native" && <DomjudgeOpsAlertsBanner alerts={alerts} />}

      {/* Collapsible System Health, Safeguards & Alerts Panel */}
      {toolsOpen && (
        <section
          id="studio-system-ops-panel"
          aria-label="System Health, Safeguards & Alerts"
          className="border-2 border-line bg-panel p-5 shadow-pixel space-y-5 font-mono text-xs"
        >
          {/* Panel Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line/20 pb-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-pixel text-xs text-title">🩺 SYSTEM HEALTH &amp; SAFEGUARDS</h2>
              {(() => {
                const isPureNative = judgeBackend === "native";
                const badgeCls = isPureNative
                  ? infraTone === "danger"
                    ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
                    : infraTone === "warn"
                      ? "border-amber bg-amber/20 text-ink"
                      : "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                  : domjudgeDown || pressure === "critical"
                    ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
                    : pressure === "tight"
                      ? "border-amber bg-amber/20 text-ink"
                      : "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200";
                const badgeLabel = isPureNative
                  ? infraTone === "danger"
                    ? "● WORKER ALERT"
                    : infraTone === "warn"
                      ? "● DEGRADED"
                      : "● HEALTHY"
                  : domjudgeDown
                    ? "● DOMJUDGE ERROR"
                    : pressure === "critical"
                      ? "● CRITICAL LOAD"
                      : pressure === "tight"
                        ? "● HIGH LOAD"
                        : "● HEALTHY";
                return (
                  <span className={`border px-2 py-0.5 text-[10px] font-bold uppercase ${badgeCls}`}>
                    {badgeLabel}
                  </span>
                );
              })()}
              {effectiveContestStatus === "running" && (
                <span className="border border-emerald-700/70 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-900 dark:text-emerald-200">
                  ⚡ PRIORITY MODE
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onToolsOpenChange?.(false)}
              className="min-h-8 cursor-pointer border border-line/40 bg-surface px-2.5 py-1 text-xs font-bold text-ink hover:border-line focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber pointer-coarse:min-h-11"
            >
              ✕ Close
            </button>
          </div>

          {/* Live Telemetry Strip */}
          <div className="flex flex-wrap items-center gap-2">
            {judgeBackend === "native" ? (
              workerOnlineCount !== null &&
              workerTotalCount !== null && (
                <span
                  className={`border px-2.5 py-1 ${
                    infraTone === "danger"
                      ? "border-signal bg-signal/15 font-bold text-rose-800 dark:text-rose-200"
                      : infraTone === "warn"
                        ? "border-amber bg-amber/15 font-bold text-ink"
                        : "border-line/35 bg-surface text-ink/85"
                  }`}
                >
                  WORKERS: {workerOnlineCount}/{workerTotalCount}
                </span>
              )
            ) : (
              <>
                <span
                  className={`border px-2.5 py-1 ${
                    live !== null && activeHosts === 0
                      ? "border-signal bg-signal/15 font-bold text-rose-800 dark:text-rose-200"
                      : totalHosts > 1 && activeHosts < totalHosts
                        ? "border-amber bg-amber/15 font-bold text-ink"
                        : "border-line/35 bg-surface text-ink/85"
                  }`}
                >
                  HOSTS: {activeHosts}/{totalHosts}
                </span>
                <span
                  className={`border px-2.5 py-1 ${
                    pendingSubs >= 20 || oldestPendingSec >= 60
                      ? "border-signal bg-signal/15 font-bold text-rose-800 dark:text-rose-200"
                      : pendingSubs >= 8 || oldestPendingSec >= 20
                        ? "border-amber bg-amber/15 font-bold text-ink"
                        : "border-line/35 bg-surface text-ink/85"
                  }`}
                >
                  QUEUE: {pendingSubs}
                  {pendingSubs > 0 && oldestPendingSec > 0 ? ` (${oldestPendingSec}s)` : ""}
                </span>
              </>
            )}
            {teamsOnline !== null && (
              <span className="border border-line/35 bg-surface px-2.5 py-1 text-ink/85">
                TEAMS ONLINE: {teamsOnline}
              </span>
            )}
            <Link
              href={`/icpc/${encodedSlug}/judge`}
              className={`border px-2.5 py-1 font-bold focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
                unclaimedClars > 0
                  ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                  : "border-line/35 bg-surface text-ink/85 hover:border-line"
              }`}
            >
              CLARS: {unansweredClars} pending{unclaimedClars > 0 ? ` (${unclaimedClars} unclaimed)` : ""}
            </Link>
            <Link
              href={`/icpc/${encodedSlug}/balloons`}
              className={`border px-2.5 py-1 font-bold focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
                unclaimedBalloons > 0
                  ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                  : "border-line/35 bg-surface text-ink/85 hover:border-line"
              }`}
            >
              BALLOONS: {unclaimedBalloons} waiting
            </Link>
          </div>

          {/* Site-Wide Safeguards Summary (canonical controls live in Infra → Safeguards & Limits) */}
          {(canGlobalManage || canPauseProdDeploys) && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line/40 bg-surface px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold uppercase text-title">Site Safeguards</span>
                {canGlobalManage && (
                  <span
                    className={`border px-2 py-0.5 font-bold uppercase ${
                      lockdownOn
                        ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                        : "border-line/35 bg-panel text-ink/75"
                    }`}
                  >
                    Lockdown: {lockdownOn ? "ON" : "OFF"}
                  </span>
                )}
                {canPauseProdDeploys && (
                  <span
                    className={`border px-2 py-0.5 font-bold uppercase ${
                      deployPaused
                        ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                        : "border-line/35 bg-panel text-ink/75"
                    }`}
                  >
                    Prod Deploys: {deployPaused ? "PAUSED" : "AUTO"}
                  </span>
                )}
              </div>
              {onOpenSafeguards && (
                <button
                  type="button"
                  onClick={() => {
                    onToolsOpenChange?.(false);
                    onOpenSafeguards();
                  }}
                  className="min-h-8 cursor-pointer border-2 border-line/50 bg-panel px-2.5 py-1 font-mono text-[11px] font-bold uppercase text-ink hover:border-line focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber pointer-coarse:min-h-11"
                >
                  Manage Safeguards →
                </button>
              )}
            </div>
          )}

          {/* Diagnostics & Resource Monitor */}
          <div className="border-2 border-line/40 bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-bold uppercase text-title">Diagnostics &amp; Resource Monitor</span>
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
                  className="border-2 border-line/50 bg-panel px-2.5 py-1 text-[11px] font-bold uppercase text-ink hover:border-line disabled:opacity-50"
                >
                  {healthLoading ? "CHECKING…" : "↻ REFRESH"}
                </button>
                <button
                  type="button"
                  disabled={canaryRunning}
                  onClick={() => void runCanarySmokeTest("quick")}
                  className="border-2 border-line/50 bg-panel px-2.5 py-1 text-[11px] font-bold uppercase text-ink hover:border-line disabled:opacity-50"
                >
                  {canaryRunningMode === "quick" ? "⚡ CHECKING…" : "⚡ QUICK CHECK"}
                </button>
                <button
                  type="button"
                  disabled={canaryRunning}
                  onClick={() => {
                    if (!healthReport && !healthLoading) void fetchSystemHealth();
                    void runCanarySmokeTest("integration");
                  }}
                  className="border-2 border-line bg-acm px-3 py-1 text-[11px] font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:opacity-50"
                >
                  {canaryRunningMode === "integration"
                    ? "🧪 RUNNING E2E…"
                    : "🧪 FULL INTEGRATION TEST"}
                </button>
              </div>
            </div>

            {canaryRunningMode === "integration" && (
              <p
                role="status"
                aria-live="polite"
                className="border border-sky-600/50 bg-sky-500/10 px-3 py-2 text-[11px] text-ink"
              >
                {judgeBackend === "native"
                  ? "⏳ Running live end-to-end integration test: compiling & executing C++/Python on Piston and running a hidden native PXL worker canary (never touches scoreboard, balloons, or judge queue)…"
                  : "⏳ Running live end-to-end integration test: compiling & executing C++/Python on Piston and submitting a hidden-jury probe to DOMjudge judgehosts (never touches scoreboard, balloons, or judge queue)…"}
              </p>
            )}

            {healthError && <p className="text-rose-800 dark:text-rose-200">{healthError}</p>}

            {healthReport && (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="border border-line/35 bg-panel p-2.5">
                  <p className="text-[10px] uppercase text-ink/75">Database &amp; Storage</p>
                  <p className="mt-1 font-bold">
                    DB: {healthReport.checks.db.ok ? "✅ OK" : "❌ DOWN"} · Storage:{" "}
                    {healthReport.checks.storage.ok ? "✅ OK" : "❌ UNWRITABLE"}
                  </p>
                  <p className="text-[10px] text-ink/75">
                    Chunk staging: {healthReport.checks.chunkStaging.usedMb}/{healthReport.checks.chunkStaging.quotaMb} MB
                  </p>
                </div>

                <div className="border border-line/35 bg-panel p-2.5">
                  <p className="text-[10px] uppercase text-ink/75">Disk Free Space</p>
                  <p className="mt-1 font-bold">
                    {healthReport.checks.disk.freeGb !== null
                      ? `${healthReport.checks.disk.freeGb} GB free (${healthReport.checks.disk.usedPct ?? "?"}% used)`
                      : "Unavailable"}
                  </p>
                  <p className="text-[10px] uppercase text-ink/75">
                    Status: {healthReport.checks.disk.status}
                    {healthReport.checks.disk.totalGb !== null ? ` · ${healthReport.checks.disk.totalGb} GB total` : ""}
                  </p>
                </div>

                {judgeBackend === "native" ? (
                  <div className="border border-line/35 bg-panel p-2.5">
                    <p className="text-[10px] uppercase text-ink/75">Native PXL Judge Fleet</p>
                    <p className="mt-1 font-bold">
                      {workerOnlineCount !== null && workerTotalCount !== null
                        ? `${workerOnlineCount}/${workerTotalCount} workers online`
                        : "Native Engine Active"}
                    </p>
                    <p className="text-[10px] text-ink/75">
                      Zero external DOMjudge dependency
                    </p>
                  </div>
                ) : (
                  <div className="border border-line/35 bg-panel p-2.5">
                    <p className="text-[10px] uppercase text-ink/75">DOMjudge Backend</p>
                    <p className="mt-1 font-bold">
                      {healthReport.checks.domjudge.status.toUpperCase()} ({healthReport.checks.domjudge.activeJudgehosts}/
                      {healthReport.checks.domjudge.totalJudgehosts} hosts)
                    </p>
                    <p className="text-[10px] text-ink/75">
                      {healthReport.checks.domjudge.version
                        ? `v${healthReport.checks.domjudge.version}`
                        : "Version unknown"}
                    </p>
                  </div>
                )}

                {(healthReport.resources || live?.runtime) && (
                  <div className="border border-line/35 bg-panel p-2.5">
                    <p className="text-[10px] uppercase text-ink/75">Arena Process &amp; Cache</p>
                    <p className="mt-1 font-bold tabular-nums">
                      RSS {live?.runtime?.rssMb ?? healthReport.resources?.rssMb ?? "—"} MB · Heap{" "}
                      {live?.runtime?.heapUsedMb ?? healthReport.resources?.heapUsedMb ?? "—"}/
                      {live?.runtime?.heapTotalMb ?? healthReport.resources?.heapTotalMb ?? "—"} MB
                    </p>
                    <p className="text-[10px] text-ink/75 tabular-nums">
                      {(() => {
                        const hitPct = live?.runtime?.cacheHitRatePct ?? healthReport.caches?.hitRatePct ?? null;
                        const entries = live?.runtime?.cacheEntries ?? healthReport.caches?.totalEntries ?? null;
                        const byteMb = live?.runtime?.cacheMb ?? healthReport.caches?.totalTrackedMb ?? null;
                        const parts: string[] = [];
                        if (hitPct !== null) parts.push(`Cache ${hitPct}% hit`);
                        if (entries !== null) parts.push(`${entries} entries`);
                        if (byteMb !== null && byteMb > 0) parts.push(`${byteMb} MB`);
                        if (healthReport.resources) {
                          parts.push(`Load ${healthReport.resources.loadAvg1m ?? "—"}`);
                          parts.push(`Up ${Math.floor(healthReport.resources.uptimeSec / 60)}m`);
                        }
                        return parts.join(" · ") || "Telemetry ready";
                      })()}
                    </p>
                  </div>
                )}
              </div>
            )}

            {judgeBackend !== "native" && healthReport && healthReport.checks.domjudge.judgehosts.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase text-ink/75">Per-Judgehost Breakdown</p>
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
                      <span className="text-[10px] opacity-80">
                        {h.online ? "online" : h.enabled ? "stale" : "disabled"}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {canary && (
              <div className="space-y-1.5 border-t border-line/25 pt-3">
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
                  <span className="text-[10px] text-ink/75">{new Date(canary.checkedAt).toLocaleTimeString()}</span>
                </div>
                <div className="space-y-1">
                  {canary.steps.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-2 border border-line/25 bg-panel px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <span>{s.status === "pass" ? "✅" : s.status === "warn" ? "⚠️" : "❌"}</span>
                        <span className="font-bold">{s.label}</span>
                        <span className="text-ink/75">{s.detail}</span>
                      </div>
                      <span className="text-[10px] text-ink/75">{s.latencyMs}ms</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Staff Push Alerts */}
          {pushPublicKey && (
            <div className="space-y-2.5 border-t border-line/20 pt-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-ink/75">
                🔔 Admin Push Notifications
              </p>
              <IcpcNotificationPrompt
                role="admin"
                contestSlug={slug}
                pushPublicKey={pushPublicKey}
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
