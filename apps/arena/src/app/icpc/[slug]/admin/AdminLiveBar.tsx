"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DomjudgeOpsAlertsBanner } from "@/components/DomjudgeOpsAlertsBanner";
import { PushToggle } from "@/components/PushToggle";
import { playHubChime, sendStaffOsNotification, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import type { DomjudgeOpsAlert, DomjudgePressure } from "@/lib/icpc-ops-alerts";

type AdminLiveTelemetry = {
  contest: { status: string; isFrozen: boolean };
  unansweredClars: number;
  unclaimedClars: number;
  balloonSummary: { unclaimed: number; claimed: number; delivered: number };
  teamsOnlineCount: number;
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

export function AdminLiveBar({
  slug,
  initialBalloonUnclaimed,
  initialActiveJudgehosts,
  initialTotalJudgehosts,
  initialPendingSubmissions,
  pushPublicKey,
}: {
  slug: string;
  initialBalloonUnclaimed: number;
  initialActiveJudgehosts: number;
  initialTotalJudgehosts: number;
  initialPendingSubmissions: number;
  pushPublicKey: string | null;
}) {
  const [live, setLive] = useState<AdminLiveTelemetry | null>(null);
  const [showPush, setShowPush] = useState(false);
  const initializedRef = useRef(false);
  const seenCriticalRef = useRef<Set<string>>(new Set());
  const flashCleanupRef = useRef<(() => void) | null>(null);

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
      <DomjudgeOpsAlertsBanner alerts={alerts} />
      {showPush && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}
    </div>
  );
}
