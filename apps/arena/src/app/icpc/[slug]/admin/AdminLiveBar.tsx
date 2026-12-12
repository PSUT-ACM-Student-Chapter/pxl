"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PushToggle } from "@/components/PushToggle";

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
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [slug, initialActiveJudgehosts, initialTotalJudgehosts, initialPendingSubmissions]);

  const unclaimedClars = live?.unclaimedClars ?? 0;
  const unansweredClars = live?.unansweredClars ?? 0;
  const unclaimedBalloons = live?.balloonSummary.unclaimed ?? initialBalloonUnclaimed;
  const activeHosts = live?.domjudge.activeJudgehosts ?? initialActiveJudgehosts;
  const totalHosts = live?.domjudge.totalJudgehosts ?? initialTotalJudgehosts;
  const pendingSubs = live?.domjudge.pendingSubmissions ?? initialPendingSubmissions;
  const teamsOnline = live?.teamsOnlineCount ?? null;
  const domjudgeDown = live !== null && !live.domjudge.ok;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line/40 bg-panel px-3 py-2 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`border px-1.5 py-0.5 text-[10px] font-bold ${
              domjudgeDown
                ? "border-signal bg-signal/15 text-signal"
                : "border-acm/60 bg-acm/10 text-acm-dark"
            }`}
          >
            {domjudgeDown ? "● DOMJUDGE ERROR" : "● LIVE OPS"}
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
          <span className="border border-line/30 bg-surface px-2 py-0.5 text-ink/80">
            HOSTS: {activeHosts}/{totalHosts}
          </span>
          <span className="border border-line/30 bg-surface px-2 py-0.5 text-ink/80">
            QUEUE: {pendingSubs}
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
      {showPush && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}
    </div>
  );
}
