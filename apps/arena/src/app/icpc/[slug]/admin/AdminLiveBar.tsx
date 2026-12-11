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
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      try {
        const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/admin/live`, {
          cache: "no-store",
        });
        if (cancelled || !res.ok) return;
        const d = (await res.json()) as { ok?: boolean } & Partial<AdminLiveTelemetry>;
        if (!cancelled && d?.ok && d.contest && d.balloonSummary && d.domjudge) {
          setLive({
            contest: d.contest,
            unansweredClars: d.unansweredClars ?? 0,
            unclaimedClars: d.unclaimedClars ?? 0,
            balloonSummary: d.balloonSummary,
            teamsOnlineCount: d.teamsOnlineCount ?? 0,
            domjudge: d.domjudge,
          });
        }
      } catch {
        // ignore transient errors
      }
    };

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        if (!document.hidden) await load();
        if (cancelled) return;
        schedule(8_000);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        if (timerId !== undefined) clearTimeout(timerId);
        schedule(0);
      }
    };

    schedule(500);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [slug]);

  const unclaimedClars = live?.unclaimedClars ?? 0;
  const unansweredClars = live?.unansweredClars ?? 0;
  const unclaimedBalloons = live?.balloonSummary.unclaimed ?? initialBalloonUnclaimed;
  const activeHosts = live?.domjudge.activeJudgehosts ?? initialActiveJudgehosts;
  const totalHosts = live?.domjudge.totalJudgehosts ?? initialTotalJudgehosts;
  const pendingSubs = live?.domjudge.pendingSubmissions ?? initialPendingSubmissions;
  const teamsOnline = live?.teamsOnlineCount ?? null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line/40 bg-panel px-3 py-2 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="border border-acm/60 bg-acm/10 px-1.5 py-0.5 text-[10px] font-bold text-acm-dark">
            ● LIVE OPS
          </span>
          <Link
            href={`/icpc/${slug}/judge`}
            className={`border px-2 py-0.5 font-bold ${
              unclaimedClars > 0
                ? "border-amber bg-amber/20 text-ink animate-pulse"
                : "border-line/30 bg-paper text-ink/80 hover:border-line"
            }`}
          >
            CLARS: {unansweredClars} pending{unclaimedClars > 0 ? ` (${unclaimedClars} unclaimed!)` : ""}
          </Link>
          <Link
            href={`/icpc/${slug}/balloons`}
            className={`border px-2 py-0.5 font-bold ${
              unclaimedBalloons > 0
                ? "border-amber bg-amber/20 text-ink animate-pulse"
                : "border-line/30 bg-paper text-ink/80 hover:border-line"
            }`}
          >
            BALLOONS: {unclaimedBalloons} waiting
          </Link>
          <span className="border border-line/30 bg-paper px-2 py-0.5 text-ink/80">
            HOSTS: {activeHosts}/{totalHosts}
          </span>
          <span className="border border-line/30 bg-paper px-2 py-0.5 text-ink/80">
            QUEUE: {pendingSubs}
          </span>
          {teamsOnline !== null && (
            <span className="border border-line/30 bg-paper px-2 py-0.5 text-ink/80">
              ONLINE: {teamsOnline}
            </span>
          )}
        </div>
        {pushPublicKey && (
          <button
            type="button"
            onClick={() => setShowPush((v) => !v)}
            className="border border-line/40 bg-paper px-2 py-0.5 text-[11px] font-bold hover:border-line"
          >
            🔔 {showPush ? "HIDE PUSH" : "PUSH ALERTS"}
          </button>
        )}
      </div>
      {showPush && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}
    </div>
  );
}
