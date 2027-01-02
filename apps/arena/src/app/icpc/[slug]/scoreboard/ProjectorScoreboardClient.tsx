"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from "react";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import { IcpcScoreboardTable } from "@/components/IcpcScoreboardTable";
import { QrCode } from "@/components/QrCode";
import { confirmIcpcBlindHourApproval, confirmIcpcScoreboardFreeze } from "@/lib/state-confirm";
import {
  createTabSyncChannel,
  hashClientScope,
  readSessionSnapshot,
  removeSessionSnapshot,
  writeSessionSnapshot,
} from "@/lib/icpc-tab-sync";
import { detectNewScoreboardSolves, extractRecentSolves } from "@/lib/icpc-ticker";
import {
  formatTeamCategorySuffix,
  isUnofficialCategory,
  type IcpcStandingsScope,
  type IcpcTeamCategory,
} from "@/lib/icpc-standings-policy";
import { useFullscreen } from "@/lib/use-fullscreen";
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
  category?: IcpcTeamCategory;
  solved: number;
  penalty: number;
  problems: ScoreboardCell[];
};

type ScoreboardApiResponse = {
  ok: boolean;
  degraded?: boolean;
  serverNowMs?: number;
  status?: string;
  startsAt?: string;
  endsAt?: string;
  freezeMinutesBeforeEnd?: number;
  freezeStartsAt?: string | null;
  requireUnfreezeApproval?: boolean;
  awaitingUnfreezeApproval?: boolean;
  isFrozen?: boolean;
  scope?: IcpcStandingsScope;
  hasUnofficialTeams?: boolean;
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
  initialScope = "all",
  freezeMinutesBeforeEnd = 60,
  startsAt,
  endsAt,
  seatMapUrl,
  contestHubUrl,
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
  initialScope?: IcpcStandingsScope;
  freezeMinutesBeforeEnd?: number;
  startsAt: string;
  endsAt: string;
  seatMapUrl?: string;
  contestHubUrl?: string;
}) {
  const [problems, setProblems] = useState<ScoreboardProblem[]>([]);
  const [rows, setRows] = useState<ScoreboardRow[]>([]);
  const [scope, setScope] = useState<IcpcStandingsScope>(initialScope);
  const [hasUnofficialTeams, setHasUnofficialTeams] = useState(false);
  const [status, setStatus] = useState(initialStatus);
  const [isFrozen, setIsFrozen] = useState(initialFrozen);
  const [requireApproval, setRequireApproval] = useState(initialRequireUnfreezeApproval);
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  const [freezeMin, setFreezeMin] = useState(freezeMinutesBeforeEnd);
  const [previewFrozen, setPreviewFrozen] = useState(initialFrozen);
  const [freezeFlash, setFreezeFlash] = useState<string | null>(null);
  const [freezePending, startFreezeTransition] = useTransition();
  const [windowBounds, setWindowBounds] = useState({ startsAt, endsAt });
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [clockLabel, setClockLabel] = useState("--:--:--");
  const [blindHourLabel, setBlindHourLabel] = useState<string | null>(null);
  const [scrollMode, setScrollMode] = useState<"off" | "paged" | "smooth">("off");
  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const [controlsVisible, setControlsVisible] = useState(true);
  const [tickerOn, setTickerOn] = useState(true);
  const [showQr, setShowQr] = useState(initialStatus === "scheduled" || initialStatus === "draft");
  const [freshKeys, setFreshKeys] = useState<Set<string>>(() => new Set());
  const [revoked, setRevoked] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [pendingFreezeConfirm, setPendingFreezeConfirm] = useState<PendingConfirm | null>(null);
  const scrollDirRef = useRef<1 | -1>(1);
  const headerRef = useRef<HTMLElement | null>(null);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const knownSolvedRef = useRef<Set<string>>(new Set());
  const baselineLoadedRef = useRef(false);
  const prevFrozenRef = useRef(initialFrozen);
  const freshTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Poll scoreboard every 10s via X-Projector-Key header (avoids secret in proxy logs); stop on 401/archived
  useEffect(() => {
    knownSolvedRef.current.clear();
    baselineLoadedRef.current = false;
    let active = true;
    let stopped = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    let lastEtag: string | null = null;
    let lastSharedAt = 0;
    const qsParams = new URLSearchParams();
    if (isStaffViewer && !projectorKey && previewFrozen) qsParams.set("view", "frozen");
    qsParams.set("scope", scope);
    const url = `/api/icpc/${encodeURIComponent(slug)}/scoreboard?${qsParams.toString()}`;
    const scopeTag = `${projectorKey
      ? `key-${hashClientScope(projectorKey)}`
      : isStaffViewer && !previewFrozen
        ? "staff"
        : "pub"}:${scope}`;
    const cacheKey = `pxl:icpc:sb:${slug}:${scopeTag}`;
    const tabSync = createTabSyncChannel<{ data: ScoreboardApiResponse; etag: string | null; at: number }>(
      cacheKey,
    );

    const applyScoreboardPayload = (data: ScoreboardApiResponse) => {
      if (!data.ok || !active) return;
      if (typeof data.hasUnofficialTeams === "boolean") {
        setHasUnofficialTeams(data.hasUnofficialTeams);
      }
      if (!data.degraded) {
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
      }
      if (data.status) {
        setStatus(data.status);
        if (data.status === "archived") stopped = true;
      }
      if (typeof data.isFrozen === "boolean") {
        if (data.isFrozen && !prevFrozenRef.current) {
          setPreviewFrozen(true);
        }
        prevFrozenRef.current = data.isFrozen;
        setIsFrozen(data.isFrozen);
      }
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
      if (!data.degraded) {
        setLastUpdated(new Date().toLocaleTimeString());
      }
    };

    const cachedSnap = readSessionSnapshot<ScoreboardApiResponse>(cacheKey, 60_000);
    if (cachedSnap) {
      applyScoreboardPayload(cachedSnap);
    }

    const unsubSync = tabSync.subscribe((msg) => {
      if (!active || stopped || !msg?.data) return;
      lastSharedAt = msg.at || Date.now();
      if (msg.etag) lastEtag = msg.etag;
      applyScoreboardPayload(msg.data);
    });

    async function load() {
      if (document.hidden || stopped) return;
      if (Date.now() - lastSharedAt < 7_000) return;
      controller?.abort();
      controller = new AbortController();
      try {
        const reqHeaders: Record<string, string> = {};
        if (projectorKey) reqHeaders["X-Projector-Key"] = projectorKey;
        if (lastEtag) reqHeaders["If-None-Match"] = lastEtag;
        const res = await fetch(url, {
          cache: "no-store",
          signal: controller.signal,
          headers: Object.keys(reqHeaders).length > 0 ? reqHeaders : undefined,
        });
        if (!active) return;
        if (res.status === 401 || res.status === 403) {
          stopped = true;
          unsubSync();
          tabSync.close();
          removeSessionSnapshot(cacheKey);
          setRevoked(true);
          setRows([]);
          return;
        }
        if (res.status === 304) {
          const nowHeader = Number(res.headers.get("x-server-now-ms"));
          if (Number.isFinite(nowHeader) && nowHeader > 0) {
            setClockOffsetMs(nowHeader - Date.now());
          }
          setLastUpdated(new Date().toLocaleTimeString());
          return;
        }
        if (!res.ok) return;
        const nextEtag = res.headers.get("etag");
        if (nextEtag) lastEtag = nextEtag;
        const data = (await res.json()) as ScoreboardApiResponse;
        if (!data.ok || !active) return;
        applyScoreboardPayload(data);
        if (!data.degraded) {
          writeSessionSnapshot(cacheKey, data);
          tabSync.publish({ data, etag: nextEtag, at: Date.now() });
        }
      } catch {
        // Keep last valid standings on screen during transient hiccups
      }
    }

    const schedule = (delayMs: number) => {
      if (!active || stopped) return;
      timerId = setTimeout(async () => {
        await load();
        if (active && !stopped) schedule(9_000 + Math.round(Math.random() * 2_000));
      }, delayMs);
    };

    const timers = freshTimersRef.current;
    schedule(0);
      const onVisibilityChange = () => {
        if (!document.hidden && !stopped) {
          lastSharedAt = 0;
          void load();
        }
      };
      document.addEventListener("visibilitychange", onVisibilityChange);

      return () => {
        active = false;
        stopped = true;
        document.removeEventListener("visibilitychange", onVisibilityChange);
        unsubSync();
        tabSync.close();
        controller?.abort();
        if (timerId !== undefined) clearTimeout(timerId);
        for (const t of timers.values()) clearTimeout(t);
        timers.clear();
      };
  }, [slug, projectorKey, isStaffViewer, previewFrozen, scope]);

  const tickerItems = useMemo(
    () => extractRecentSolves(rows, problems, freshKeys, 12),
    [rows, problems, freshKeys],
  );
  const categoryByTeamId = useMemo(
    () => new Map(rows.map((r) => [r.teamId, r.category])),
    [rows],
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

  // Auto-hide operator controls after 3s of inactivity in fullscreen (keep visible during keyboard focus or save)
  useEffect(() => {
    if (!isFullscreen) {
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
      return;
    }
    const scheduleHide = () => {
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = setTimeout(() => {
        hideControlsTimerRef.current = null;
        if (headerRef.current?.querySelector(":focus-visible")) return;
        setControlsVisible(false);
      }, 3_000);
    };
    const bumpControls = () => {
      setControlsVisible(true);
      scheduleHide();
    };
    const onHeaderFocusOut = () => {
      scheduleHide();
    };
    const showTimer = setTimeout(() => {
      setControlsVisible(true);
      scheduleHide();
    }, 0);
    const headerEl = headerRef.current;
    headerEl?.addEventListener("focusout", onHeaderFocusOut);
    window.addEventListener("mousemove", bumpControls, { passive: true });
    window.addEventListener("pointerdown", bumpControls, { passive: true });
    window.addEventListener("keydown", bumpControls);
    return () => {
      clearTimeout(showTimer);
      headerEl?.removeEventListener("focusout", onHeaderFocusOut);
      window.removeEventListener("mousemove", bumpControls);
      window.removeEventListener("pointerdown", bumpControls);
      window.removeEventListener("keydown", bumpControls);
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
    };
  }, [isFullscreen]);

  // Optional auto-scroll for hall TVs / projectors: Paged dwell (easier to read) or Smooth glide
  useEffect(() => {
    if (scrollMode === "off") return;
    const stopOnWheel = () => setScrollMode("off");
    const stopOnTouchMove = (e: TouchEvent) => {
      if ((e.target as HTMLElement | null)?.closest("header, button, a")) return;
      setScrollMode("off");
    };
    window.addEventListener("wheel", stopOnWheel, { passive: true });
    window.addEventListener("touchmove", stopOnTouchMove, { passive: true });

    let id: number;
    if (scrollMode === "paged") {
      id = window.setInterval(() => {
        if (document.hidden) return;
        const maxY = document.documentElement.scrollHeight - window.innerHeight;
        if (maxY <= 40) return;
        const step = Math.max(240, Math.round(window.innerHeight * 0.72));
        if (window.scrollY >= maxY - 12) {
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else {
          window.scrollTo({ top: Math.min(maxY, window.scrollY + step), behavior: "smooth" });
        }
      }, 7_000);
    } else {
      id = window.setInterval(() => {
        if (document.hidden) return;
        const maxY = document.documentElement.scrollHeight - window.innerHeight;
        if (maxY <= 20) return;
        if (window.scrollY >= maxY - 4) scrollDirRef.current = -1;
        else if (window.scrollY <= 4) scrollDirRef.current = 1;
        window.scrollBy({ top: scrollDirRef.current * 2, behavior: "auto" });
      }, 50);
    }
    return () => {
      window.clearInterval(id);
      window.removeEventListener("wheel", stopOnWheel);
      window.removeEventListener("touchmove", stopOnTouchMove);
    };
  }, [scrollMode]);

  const hideOperatorControls = isFullscreen && !controlsVisible && !freezePending && !pendingFreezeConfirm;

  return (
    <div className={`min-h-screen bg-[#0b1020] text-slate-100 px-4 py-5 md:px-8 ${showQr && !revoked ? "pb-36" : ""}`}>
      <header ref={headerRef} className="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-slate-700/80 pb-4">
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
          {!hideOperatorControls && (
            <>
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
                    aria-pressed={requireApproval}
                    aria-haspopup="dialog"
                    onClick={() => {
                      const nextRequireApproval = !requireApproval;
                      const copy = confirmIcpcBlindHourApproval(nextRequireApproval);
                      setPendingFreezeConfirm({
                        ...copy,
                        onConfirm: () => {
                          if (freezePending) return;
                          startFreezeTransition(async () => {
                            try {
                              const res = await setBlindHourApprovalSettingAction(slug, nextRequireApproval);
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
                        },
                      });
                    }}
                    title="When ON, the scoreboard stays frozen after Blind Hour ends until an admin explicitly approves unfreezing"
                    className={`rounded border px-3 py-2 font-mono text-xs font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-45 ${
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
                    aria-pressed={isFrozen}
                    aria-haspopup="dialog"
                    onClick={() => {
                      const nextFrozen = !isFrozen;
                      const copy = confirmIcpcScoreboardFreeze({
                        nextFrozen,
                        awaitingApproval,
                        requireApproval,
                      });
                      setPendingFreezeConfirm({
                        ...copy,
                        onConfirm: () => {
                          if (freezePending) return;
                          startFreezeTransition(async () => {
                            try {
                              const res = await toggleScoreboardFreezeAction(slug, nextFrozen);
                              if (res.ok) {
                                setIsFrozen(res.isFrozen);
                                setPreviewFrozen(res.isFrozen);
                                if (!res.isFrozen) setAwaitingApproval(false);
                                setFreezeFlash(res.message);
                              } else {
                                setFreezeFlash(res.error);
                              }
                            } catch {
                              setFreezeFlash("Network error updating Blind Hour freeze state.");
                            }
                          });
                        },
                      });
                    }}
                    className={`rounded border px-3 py-2 font-mono text-xs font-bold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-45 ${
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
                onClick={() =>
                  setScrollMode((m) => (m === "off" ? "paged" : m === "paged" ? "smooth" : "off"))
                }
                title="Cycle projector auto-scroll: OFF → PAGED (7s dwell per page) → SMOOTH"
                className={`rounded border px-3 py-2 font-mono text-xs font-semibold transition-colors ${
                  scrollMode !== "off"
                    ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                    : "border-slate-600 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
                }`}
              >
                {scrollMode === "off"
                  ? "AUTO-SCROLL: OFF"
                  : scrollMode === "paged"
                    ? "SCROLL: PAGED (7s)"
                    : "SCROLL: SMOOTH"}
              </button>
              {(seatMapUrl || contestHubUrl) && (
                <button
                  type="button"
                  onClick={() => setShowQr((v) => !v)}
                  className={`rounded border px-3 py-2 font-mono text-xs font-semibold transition-colors ${
                    showQr
                      ? "border-indigo-400 bg-indigo-500/25 text-indigo-200"
                      : "border-slate-600 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
                  }`}
                  title="Show or hide hall projector corner QR code"
                >
                  {showQr ? "QR: ON" : "QR: OFF"}
                </button>
              )}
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
                {isFullscreen ? "EXIT FULLSCREEN" : "FULLSCREEN"}
              </button>
            </>
          )}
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
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 animate-pulse motion-reduce:animate-none" />
            <span>{isFrozen ? "PRE-FREEZE ACs" : "LIVE AC TICKER"}</span>
          </div>
          <div className="flex items-center gap-2.5">
            {tickerItems.map((item) => {
              const catSuffix = formatTeamCategorySuffix(categoryByTeamId.get(item.teamId));
              return (
              <div
                key={item.key}
                className={`flex shrink-0 items-center gap-2 rounded border px-2.5 py-1 font-mono text-xs transition-all ${
                  item.isNew
                    ? "border-emerald-400 bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400/60"
                    : item.firstToSolve
                      ? "border-emerald-500 bg-emerald-700 text-white"
                      : "border-slate-700 bg-slate-800/80 text-slate-200"
                }`}
              >
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-white/40"
                  style={{ backgroundColor: item.balloonColor }}
                />
                <span className="font-bold text-white">{item.letter}</span>
                <span className="flex max-w-[210px] min-w-0 items-baseline gap-1">
                  <span className="min-w-0 truncate font-sans font-semibold text-slate-100">
                    {item.teamName}
                  </span>
                  {catSuffix && (
                    <span className="shrink-0 font-mono text-[10px] font-normal text-cyan-300/90">
                      {catSuffix}
                    </span>
                  )}
                </span>
                <span className="text-[11px] opacity-80">{item.time}m</span>
                {item.firstToSolve && (
                  <span className="rounded bg-black/25 px-1 py-0.5 text-[10px] font-bold text-white">
                    ★ 1ST
                  </span>
                )}
                {item.isNew && (
                  <span className="rounded bg-emerald-400/30 px-1 py-0.5 text-[10px] font-bold text-emerald-100">
                    NEW
                  </span>
                )}
              </div>
              );
            })}
          </div>
        </section>
      )}

      {revoked && (
        <div className="mb-5 rounded border border-rose-400/60 bg-rose-500/15 px-4 py-3 font-mono text-sm text-rose-200">
          Projector access revoked or key rotated. Generate a new Private Projector Link in Admin Studio.
        </div>
      )}

      <IcpcScoreboardTable
        problems={problems}
        rows={rows}
        isFrozen={isFrozen && (!isStaffViewer || Boolean(projectorKey) || previewFrozen)}
        variant="projector"
        emptyText={
          revoked
            ? "Access revoked."
            : scope === "official" && hasUnofficialTeams
              ? "No official teams on the scoreboard yet."
              : "Waiting for live standings…"
        }
        scope={scope}
        onScopeChange={(nextScope) => {
          for (const t of freshTimersRef.current.values()) clearTimeout(t);
          freshTimersRef.current.clear();
          setFreshKeys(new Set());
          if (nextScope === "official") {
            setRows((prev) => prev.filter((r) => !isUnofficialCategory(r.category)));
          }
          setScope(nextScope);
        }}
        showScopeToggle={hasUnofficialTeams}
      />

      {showQr && !revoked && (() => {
        const isPreStart = status === "scheduled" || status === "draft";
        const qrUrl = isPreStart ? (seatMapUrl ?? contestHubUrl) : (contestHubUrl ?? seatMapUrl);
        if (!qrUrl) return null;
        const caption = isPreStart ? "FIND YOUR SEAT" : "CONTEST HUB";
        const subCaption = isPreStart ? "Scan to open Lab Seat Map" : "Scan for Lab Login & Info";
        return (
          <aside
            aria-label="Hall projector quick-scan QR"
            className="fixed bottom-5 right-5 z-30 flex items-center gap-3 rounded-lg border-2 border-slate-500/80 bg-slate-950/95 p-3 shadow-2xl backdrop-blur"
          >
            <QrCode
              value={qrUrl}
              size={112}
              ecc="M"
              label={`${caption}: ${qrUrl}`}
              className="rounded border border-slate-300"
            />
            <div className="max-w-[150px] space-y-1">
              <p className="font-mono text-xs font-black uppercase tracking-wider text-amber-300">
                {caption}
              </p>
              <p className="font-sans text-xs leading-snug text-slate-200">{subCaption}</p>
              <p className="truncate font-mono text-[10px] text-slate-400">{qrUrl.replace(/^https?:\/\//, "")}</p>
            </div>
          </aside>
        );
      })()}
      <div
        style={
          {
            colorScheme: "dark",
            "--color-panel": "#10142a",
            "--color-surface": "#171c35",
            "--color-subtle": "#1d2342",
            "--color-ink": "#e7e9f3",
            "--color-title": "#a9dcff",
            "--color-line": "#343c5e",
            "--color-line-soft": "rgb(169 220 255 / 0.16)",
            "--color-control": "#6e78a6",
            "--color-shadow": "#03050c",
          } as CSSProperties
        }
      >
        <PendingConfirmModal
          pending={pendingFreezeConfirm}
          onClear={() => setPendingFreezeConfirm(null)}
          confirmDisabled={freezePending}
        />
      </div>
    </div>
  );
}
