"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { detectNewScoreboardSolves, extractRecentSolves } from "@/lib/icpc-ticker";
import { setBlindHourApprovalSettingAction, toggleScoreboardFreezeAction } from "./actions";

type ScoreboardProblem = {
  id: string;
  letter: string;
  balloonColor: string;
};

type ScoreboardCell = {
  letter: string;
  solved: boolean;
  attempts: number;
  pending: number;
  time: number | null;
  firstToSolve: boolean;
};

type ScoreboardRow = {
  rank: number;
  teamId: string;
  teamName: string;
  affiliation: string | null;
  solved: number;
  penalty: number;
  problems: ScoreboardCell[];
};

type ScoreboardApiResponse = {
  ok: boolean;
  serverNowMs?: number;
  status?: string;
  startsAt?: string;
  endsAt?: string;
  freezeMinutesBeforeEnd?: number;
  freezeStartsAt?: string | null;
  requireUnfreezeApproval?: boolean;
  awaitingUnfreezeApproval?: boolean;
  isFrozen?: boolean;
  problems?: ScoreboardProblem[];
  rows?: ScoreboardRow[];
};

function formatHms(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function ProjectorScoreboardClient({
  slug,
  title,
  projectorKey,
  canOpenResolver = false,
  canManageFreeze = false,
  isStaffViewer = false,
  initialStatus,
  initialFrozen,
  initialRequireUnfreezeApproval = true,
  freezeMinutesBeforeEnd = 60,
  startsAt,
  endsAt,
}: {
  slug: string;
  title: string;
  projectorKey: string | null;
  canOpenResolver?: boolean;
  canManageFreeze?: boolean;
  isStaffViewer?: boolean;
  initialStatus: string;
  initialFrozen: boolean;
  initialRequireUnfreezeApproval?: boolean;
  freezeMinutesBeforeEnd?: number;
  startsAt: string;
  endsAt: string;
}) {
  const [problems, setProblems] = useState<ScoreboardProblem[]>([]);
  const [rows, setRows] = useState<ScoreboardRow[]>([]);
  const [status, setStatus] = useState(initialStatus);
  const [isFrozen, setIsFrozen] = useState(initialFrozen);
  const [requireApproval, setRequireApproval] = useState(initialRequireUnfreezeApproval);
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  const [freezeMin, setFreezeMin] = useState(freezeMinutesBeforeEnd);
  const [previewFrozen, setPreviewFrozen] = useState(false);
  const [freezeFlash, setFreezeFlash] = useState<string | null>(null);
  const [freezePending, startFreezeTransition] = useTransition();
  const [windowBounds, setWindowBounds] = useState({ startsAt, endsAt });
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [clockLabel, setClockLabel] = useState("--:--:--");
  const [blindHourLabel, setBlindHourLabel] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(false);
  const [tickerOn, setTickerOn] = useState(true);
  const [freshKeys, setFreshKeys] = useState<Set<string>>(() => new Set());
  const [revoked, setRevoked] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const scrollDirRef = useRef<1 | -1>(1);
  const knownSolvedRef = useRef<Set<string>>(new Set());
  const baselineLoadedRef = useRef(false);
  const freshTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Poll scoreboard every 10s via X-Projector-Key header (avoids secret in proxy logs); stop on 401/archived
  useEffect(() => {
    knownSolvedRef.current.clear();
    baselineLoadedRef.current = false;
    let active = true;
    let stopped = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    const viewQs = isStaffViewer && !projectorKey && previewFrozen ? "?view=frozen" : "";
    const url = `/api/icpc/${encodeURIComponent(slug)}/scoreboard${viewQs}`;

    async function load() {
      if (document.hidden || stopped) return;
      controller?.abort();
      controller = new AbortController();
      try {
        const res = await fetch(url, {
          cache: "no-store",
          signal: controller.signal,
          headers: projectorKey ? { "X-Projector-Key": projectorKey } : undefined,
        });
        if (!active) return;
        if (res.status === 401 || res.status === 403) {
          stopped = true;
          setRevoked(true);
          setRows([]);
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as ScoreboardApiResponse;
        if (!data.ok || !active) return;
        if (data.problems) setProblems(data.problems);
        if (data.rows) {
          const newlySolved = detectNewScoreboardSolves(knownSolvedRef.current, data.rows);
          for (const k of newlySolved) knownSolvedRef.current.add(k);
          if (baselineLoadedRef.current && newlySolved.length > 0) {
            setFreshKeys((prev) => {
              const next = new Set(prev);
              for (const k of newlySolved) next.add(k);
              return next;
            });
            for (const k of newlySolved) {
              const existing = freshTimersRef.current.get(k);
              if (existing !== undefined) clearTimeout(existing);
              const expiry = setTimeout(() => {
                freshTimersRef.current.delete(k);
                setFreshKeys((prev) => {
                  if (!prev.has(k)) return prev;
                  const next = new Set(prev);
                  next.delete(k);
                  return next;
                });
              }, 25_000);
              freshTimersRef.current.set(k, expiry);
            }
          }
          baselineLoadedRef.current = true;
          setRows(data.rows);
        }
        if (data.status) {
          setStatus(data.status);
          if (data.status === "archived") stopped = true;
        }
        if (typeof data.isFrozen === "boolean") setIsFrozen(data.isFrozen);
        if (typeof data.requireUnfreezeApproval === "boolean") {
          setRequireApproval(data.requireUnfreezeApproval);
        }
        if (typeof data.awaitingUnfreezeApproval === "boolean") {
          setAwaitingApproval(data.awaitingUnfreezeApproval);
        }
        if (typeof data.freezeMinutesBeforeEnd === "number") {
          setFreezeMin(data.freezeMinutesBeforeEnd);
        }
        if (data.startsAt && data.endsAt) {
          setWindowBounds({ startsAt: data.startsAt, endsAt: data.endsAt });
        }
        if (typeof data.serverNowMs === "number") {
          setClockOffsetMs(data.serverNowMs - Date.now());
        }
        setLastUpdated(new Date().toLocaleTimeString());
      } catch {
        // Keep last valid standings on screen during transient hiccups
      }
    }

    const schedule = (delayMs: number) => {
      if (!active || stopped) return;
      timerId = setTimeout(async () => {
        await load();
        if (active && !stopped) schedule(10_000);
      }, delayMs);
    };

    const timers = freshTimersRef.current;
    schedule(0);
    return () => {
      active = false;
      stopped = true;
      controller?.abort();
      if (timerId !== undefined) clearTimeout(timerId);
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, [slug, projectorKey, isStaffViewer, previewFrozen]);

  const tickerItems = useMemo(
    () => extractRecentSolves(rows, problems, freshKeys, 12),
    [rows, problems, freshKeys],
  );

  // 1-second synced contest clock + Blind Hour countdown
  useEffect(() => {
    const startMs = Date.parse(windowBounds.startsAt);
    const endMs = Date.parse(windowBounds.endsAt);
    const freezeStartMs = freezeMin > 0 && !Number.isNaN(endMs) ? endMs - freezeMin * 60_000 : null;
    const tick = () => {
      if (document.hidden) return;
      const now = Date.now() + clockOffsetMs;
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
        setClockLabel("--:--:--");
        setBlindHourLabel(null);
        return;
      }
      if (now < startMs) {
        setClockLabel(`T-${formatHms(startMs - now)}`);
        setBlindHourLabel(null);
      } else if (now < endMs) {
        setClockLabel(formatHms(endMs - now));
        if (freezeStartMs !== null && now < freezeStartMs && !isFrozen) {
          setBlindHourLabel(`BLIND HOUR IN ${formatHms(freezeStartMs - now)}`);
        } else if (isFrozen || (freezeStartMs !== null && now >= freezeStartMs)) {
          setBlindHourLabel("BLIND HOUR ACTIVE");
        } else {
          setBlindHourLabel(null);
        }
      } else {
        setClockLabel("00:00:00");
        setBlindHourLabel(isFrozen ? "FROZEN — AWAITING RESOLVER" : null);
      }
    };
    const t = setTimeout(tick, 0);
    const id = setInterval(tick, 1_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
    };
  }, [windowBounds.startsAt, windowBounds.endsAt, clockOffsetMs, freezeMin, isFrozen]);

  // Optional smooth auto-scroll for hall TVs / projectors (pauses when hidden or on manual scroll)
  useEffect(() => {
    if (!autoScroll) return;
    const stopOnManual = () => setAutoScroll(false);
    window.addEventListener("wheel", stopOnManual, { passive: true });
    window.addEventListener("touchstart", stopOnManual, { passive: true });
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const maxY = document.documentElement.scrollHeight - window.innerHeight;
      if (maxY <= 20) return;
      if (window.scrollY >= maxY - 4) scrollDirRef.current = -1;
      else if (window.scrollY <= 4) scrollDirRef.current = 1;
      window.scrollBy({ top: scrollDirRef.current * 2, behavior: "auto" });
    }, 50);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("wheel", stopOnManual);
      window.removeEventListener("touchstart", stopOnManual);
    };
  }, [autoScroll]);

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  }

  return (
    <div className="min-h-screen bg-[#0b1020] text-slate-100 px-4 py-5 md:px-8">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-slate-700/80 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-pixel text-lg md:text-2xl tracking-wide text-white">{title}</h1>
            <span
              className={`rounded px-2.5 py-0.5 font-mono text-xs font-bold uppercase ${
                status === "running"
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                  : "bg-slate-700 text-slate-300"
              }`}
            >
              {status}
            </span>
            {isFrozen && (
              <span className="rounded border border-sky-400/50 bg-sky-500/20 px-2.5 py-0.5 font-mono text-xs font-bold uppercase text-sky-200">
                ❄ FROZEN
              </span>
            )}
            {blindHourLabel && (
              <span
                className={`rounded border px-2.5 py-0.5 font-mono text-xs font-bold uppercase ${
                  isFrozen
                    ? "border-cyan-400/50 bg-cyan-500/20 text-cyan-200"
                    : "border-amber-400/50 bg-amber-500/15 text-amber-200"
                }`}
              >
                {blindHourLabel}
              </span>
            )}
          </div>
          <p className="font-mono text-xs text-slate-400">
            {rows.length} teams · {problems.length} problems
            {lastUpdated ? ` · Updated ${lastUpdated}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded border border-slate-700 bg-slate-900/90 px-4 py-2 font-mono text-xl md:text-2xl font-bold tracking-wider text-amber-300">
            {clockLabel}
          </div>
          {isStaffViewer && !projectorKey && (
            <button
              type="button"
              onClick={() => setPreviewFrozen((v) => !v)}
              className={`rounded border px-3 py-2 font-mono text-xs font-semibold transition-colors ${
                previewFrozen
                  ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                  : "border-slate-600 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
              }`}
              title="Toggle between staff live view and public/frozen hall view"
            >
              {previewFrozen ? "VIEW: PUBLIC FROZEN" : "VIEW: STAFF LIVE"}
            </button>
          )}
          {canManageFreeze && !projectorKey && (
            <>
              <button
                type="button"
                disabled={freezePending}
                onClick={() => {
                  startFreezeTransition(async () => {
                    try {
                      const res = await setBlindHourApprovalSettingAction(slug, !requireApproval);
                      if (res.ok) {
                        setRequireApproval(res.requireUnfreezeApproval);
                        setFreezeFlash(res.message);
                      } else {
                        setFreezeFlash(res.error);
                      }
                    } catch {
                      setFreezeFlash("Network error updating Blind Hour approval setting.");
                    }
                  });
                }}
                title="When ON, the scoreboard stays frozen after Blind Hour ends until an admin explicitly approves unfreezing"
                className={`rounded border px-3 py-2 font-mono text-xs font-semibold transition-colors disabled:opacity-45 ${
                  requireApproval
                    ? "border-violet-400/70 bg-violet-500/20 text-violet-200 hover:bg-violet-500/30"
                    : "border-slate-600 bg-slate-800/80 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {requireApproval ? "🔒 UNFREEZE APPROVAL: ON" : "🔓 UNFREEZE APPROVAL: OFF"}
              </button>
              <button
                type="button"
                disabled={freezePending}
                onClick={() => {
                  startFreezeTransition(async () => {
                    try {
                      const res = await toggleScoreboardFreezeAction(slug, !isFrozen);
                      if (res.ok) {
                        setIsFrozen(res.isFrozen);
                        if (!res.isFrozen) setAwaitingApproval(false);
                        setFreezeFlash(res.message);
                      } else {
                        setFreezeFlash(res.error);
                      }
                    } catch {
                      setFreezeFlash("Network error updating Blind Hour freeze state.");
                    }
                  });
                }}
                className={`rounded border px-3 py-2 font-mono text-xs font-bold transition-colors disabled:opacity-45 ${
                  isFrozen
                    ? "border-amber-400 bg-amber-500/25 text-amber-100 hover:bg-amber-500/35"
                    : "border-sky-400 bg-sky-500/25 text-sky-100 hover:bg-sky-500/35"
                }`}
              >
                {freezePending
                  ? "SAVING…"
                  : isFrozen
                    ? awaitingApproval || requireApproval
                      ? "☀ APPROVE & UNFREEZE"
                      : "☀ UNFREEZE"
                    : "❄ FREEZE NOW"}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setTickerOn((v) => !v)}
            className={`rounded border px-3 py-2 font-mono text-xs font-semibold transition-colors ${
              tickerOn
                ? "border-sky-400 bg-sky-500/20 text-sky-200"
                : "border-slate-600 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
            }`}
          >
            {tickerOn ? "AC TICKER: ON" : "AC TICKER: OFF"}
          </button>
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={`rounded border px-3 py-2 font-mono text-xs font-semibold transition-colors ${
              autoScroll
                ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                : "border-slate-600 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
            }`}
          >
            {autoScroll ? "AUTO-SCROLL: ON" : "AUTO-SCROLL: OFF"}
          </button>
          {canOpenResolver && (
            <Link
              href={`/icpc/${encodeURIComponent(slug)}/resolver`}
              className="rounded border border-amber-400/70 bg-amber-500/20 px-3 py-2 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-500/30"
            >
              RESOLVER →
            </Link>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="rounded border border-slate-600 bg-slate-800/80 px-3 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            FULLSCREEN
          </button>
        </div>
      </header>

      {freezeFlash && (
        <div className="mb-4 flex items-center justify-between gap-2 rounded border border-sky-400/50 bg-sky-500/15 px-4 py-2 font-mono text-xs text-sky-100">
          <span>{freezeFlash}</span>
          <button
            type="button"
            onClick={() => setFreezeFlash(null)}
            className="opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {tickerOn && tickerItems.length > 0 && !revoked && (
        <section
          aria-label="Live Accepted Submissions Ticker"
          className="mb-5 flex items-center gap-3 overflow-x-auto rounded border border-emerald-500/30 bg-slate-900/90 px-3.5 py-2.5"
        >
          <div className="flex shrink-0 items-center gap-2 border-r border-slate-700/80 pr-3 font-mono text-xs font-bold uppercase tracking-wider text-emerald-300">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>{isFrozen ? "PRE-FREEZE ACs" : "LIVE AC TICKER"}</span>
          </div>
          <div className="flex items-center gap-2.5">
            {tickerItems.map((item) => (
              <div
                key={item.key}
                className={`flex shrink-0 items-center gap-2 rounded border px-2.5 py-1 font-mono text-xs transition-all ${
                  item.isNew
                    ? "border-emerald-400 bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400/60"
                    : item.firstToSolve
                      ? "border-amber-400/60 bg-amber-500/15 text-amber-100"
                      : "border-slate-700 bg-slate-800/80 text-slate-200"
                }`}
              >
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-white/40"
                  style={{ backgroundColor: item.balloonColor }}
                />
                <span className="font-bold text-white">{item.letter}</span>
                <span className="max-w-[180px] truncate font-sans font-semibold text-slate-100">
                  {item.teamName}
                </span>
                <span className="text-[11px] text-slate-400">{item.time}m</span>
                {item.firstToSolve && (
                  <span className="rounded bg-amber-400/25 px-1 py-0.5 text-[10px] font-bold text-amber-200">
                    ★ 1ST
                  </span>
                )}
                {item.isNew && (
                  <span className="rounded bg-emerald-400/30 px-1 py-0.5 text-[10px] font-bold text-emerald-100">
                    NEW
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {revoked && (
        <div className="mb-5 rounded border border-rose-400/60 bg-rose-500/15 px-4 py-3 font-mono text-sm text-rose-200">
          Projector access revoked or key rotated. Generate a new Private Projector Link in Admin Studio.
        </div>
      )}

      <div className="overflow-x-auto rounded border border-slate-700/80 bg-slate-900/60">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-slate-700 bg-slate-900/95 font-mono text-xs uppercase text-slate-300">
              <th className="w-16 px-3 py-3 text-center">#</th>
              <th className="min-w-[220px] px-3 py-3">Team</th>
              <th className="w-20 px-3 py-3 text-center">Solved</th>
              <th className="w-24 px-3 py-3 text-center">Penalty</th>
              {problems.map((p) => (
                <th key={p.id} className="min-w-[68px] px-2 py-3 text-center">
                  <div className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-3 w-3 rounded-full border border-white/40"
                      style={{ backgroundColor: p.balloonColor }}
                    />
                    <span className="text-sm font-bold text-white">{p.letter}</span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/90 font-mono text-sm">
            {rows.map((row) => (
              <tr key={row.teamId} className="transition-colors hover:bg-slate-800/50">
                <td className="px-3 py-3 text-center text-base font-bold text-slate-300">
                  {row.rank}
                </td>
                <td className="px-3 py-3">
                  <p className="font-sans text-base font-semibold text-white">{row.teamName}</p>
                  {row.affiliation && (
                    <p className="font-sans text-xs text-slate-400">{row.affiliation}</p>
                  )}
                </td>
                <td className="px-3 py-3 text-center text-lg font-bold text-emerald-300">
                  {row.solved}
                </td>
                <td className="px-3 py-3 text-center text-sm text-slate-300">{row.penalty}</td>
                {row.problems.map((cell) => {
                  let cls = "text-slate-600";
                  let top = "·";
                  let sub = "";
                  if (cell.solved) {
                    cls = cell.firstToSolve
                      ? "bg-amber-400/25 text-amber-200 border border-amber-400/60"
                      : "bg-emerald-500/25 text-emerald-200 border border-emerald-400/40";
                    top = cell.firstToSolve
                      ? `★ +${cell.attempts > 1 ? cell.attempts - 1 : ""}`
                      : `+${cell.attempts > 1 ? cell.attempts - 1 : ""}`;
                    sub = cell.time !== null ? `${cell.time}m` : "";
                  } else if (cell.pending > 0) {
                    cls = "bg-sky-500/20 text-sky-200 border border-sky-400/40";
                    top = `?${cell.pending}`;
                    sub = cell.attempts > 0 ? `(${cell.attempts})` : "";
                  } else if (cell.attempts > 0) {
                    cls = "bg-rose-500/20 text-rose-300 border border-rose-400/30";
                    top = `-${cell.attempts}`;
                  }
                  return (
                    <td key={cell.letter} className="px-1.5 py-2 text-center">
                      <div className={`rounded px-1.5 py-1.5 ${cls}`}>
                        <div className="text-sm font-bold leading-tight">{top}</div>
                        {sub && <div className="text-[11px] opacity-80 leading-tight">{sub}</div>}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
            {rows.length === 0 && !revoked && (
              <tr>
                <td colSpan={4 + problems.length} className="px-4 py-12 text-center text-slate-400">
                  Waiting for standings from DOMjudge…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
