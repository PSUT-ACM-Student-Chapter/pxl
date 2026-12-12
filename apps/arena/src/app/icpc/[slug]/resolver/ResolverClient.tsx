"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { launchHubConfetti } from "@/lib/icpc-hub-alerts";
import {
  buildDemoResolverDataset,
  createResolverState,
  medalForRank,
  revealAllResolver,
  stepResolver,
  synthesizeFrozenRows,
  type MedalConfig,
  type ResolverEvent,
  type ResolverProblem,
  type ResolverRowInput,
  type ResolverState,
} from "@/lib/icpc-resolver";

type ResolverApiResponse = {
  ok: boolean;
  error?: string;
  contest?: {
    slug: string;
    title: string;
    status: string;
    isFrozen: boolean;
    durationMin: number;
    freezeMinutes: number;
  };
  domjudgeConnected?: boolean;
  problems?: ResolverProblem[];
  frozenRows?: ResolverRowInput[];
  finalRows?: ResolverRowInput[];
  hasFrozenPending?: boolean;
};

type AutoSpeed = "slow" | "normal" | "fast";

const SPEED_MS: Record<AutoSpeed, number> = {
  slow: 1600,
  normal: 900,
  fast: 450,
};

let resolverAudioCtx: AudioContext | null = null;

function playResolverSound(kind: "tick" | "ac" | "first" | "wa" | "fanfare") {
  if (typeof window === "undefined") return;
  const AudioCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return;
  try {
    if (!resolverAudioCtx || resolverAudioCtx.state === "closed") {
      resolverAudioCtx = new AudioCtor();
    }
    const ctx = resolverAudioCtx;
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;

    const note = (
      freq: number,
      startOffset: number,
      dur: number,
      type: OscillatorType,
      peakGain: number,
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.02);
    };

    if (kind === "tick") {
      note(520, 0, 0.09, "triangle", 0.08);
    } else if (kind === "wa") {
      note(210, 0, 0.16, "sawtooth", 0.06);
      note(165, 0.09, 0.2, "sawtooth", 0.05);
    } else if (kind === "ac") {
      note(523.25, 0, 0.16, "triangle", 0.1);
      note(659.25, 0.08, 0.18, "triangle", 0.1);
      note(783.99, 0.16, 0.28, "triangle", 0.11);
    } else if (kind === "first") {
      note(587.33, 0, 0.14, "triangle", 0.11);
      note(739.99, 0.08, 0.14, "triangle", 0.11);
      note(880, 0.16, 0.16, "triangle", 0.12);
      note(1174.66, 0.25, 0.36, "triangle", 0.13);
    } else if (kind === "fanfare") {
      note(523.25, 0, 0.18, "triangle", 0.12);
      note(659.25, 0.12, 0.18, "triangle", 0.12);
      note(783.99, 0.24, 0.18, "triangle", 0.12);
      note(1046.5, 0.36, 0.55, "triangle", 0.14);
    }
  } catch {
    // Ignore browser autoplay / audio errors
  }
}

function eventBannerText(ev: ResolverEvent | null): { tone: string; text: string } | null {
  if (!ev) return null;
  if (ev.kind === "highlight") {
    return {
      tone: "border-amber-400/60 bg-amber-500/15 text-amber-100",
      text: `Evaluating ${ev.teamName} — Problem ${ev.letter}…`,
    };
  }
  if (ev.kind === "reveal") {
    if (ev.solved) {
      const climb = ev.rankDelta > 0 ? ` — climbed ▲ +${ev.rankDelta} to #${ev.newRank}!` : "";
      const fts = ev.firstToSolve ? " ★ FIRST TO SOLVE!" : "";
      return {
        tone: ev.firstToSolve
          ? "border-amber-300 bg-amber-500/25 text-amber-100"
          : "border-emerald-400/70 bg-emerald-500/20 text-emerald-100",
        text: `ACCEPTED! ${ev.teamName} solved Problem ${ev.letter}${fts}${climb}`,
      };
    }
    return {
      tone: "border-rose-400/50 bg-rose-500/15 text-rose-200",
      text: `Rejected — ${ev.teamName} did not solve Problem ${ev.letter}.`,
    };
  }
  if (ev.kind === "finalize_team") {
    return {
      tone: "border-sky-400/40 bg-sky-500/10 text-sky-200",
      text: `Locked #${ev.finalRank}: ${ev.teamName}`,
    };
  }
  return {
    tone: "border-amber-300 bg-amber-500/20 text-amber-100",
    text: "🏆 Resolution Complete — Final Official Standings!",
  };
}

function buildStartRows(
  rawFrozen: readonly ResolverRowInput[],
  rawFinal: readonly ResolverRowInput[],
  opts: {
    includeUnofficial: boolean;
    simulateFreeze: boolean;
    durationMin: number;
    freezeMinutes: number;
  },
): { frozenRows: ResolverRowInput[]; finalRows: ResolverRowInput[] } {
  const filterCat = (rows: readonly ResolverRowInput[]) =>
    opts.includeUnofficial
      ? [...rows]
      : rows.filter((r) => !r.category || r.category === "official");
  const filteredFinal = filterCat(rawFinal);
  const filteredFrozen = filterCat(rawFrozen);
  const effectiveFrozen =
    opts.simulateFreeze && filteredFinal.length > 0
      ? synthesizeFrozenRows(filteredFinal, opts.durationMin, opts.freezeMinutes)
      : filteredFrozen;
  return { frozenRows: effectiveFrozen, finalRows: filteredFinal };
}

type ResolverTimeline = {
  state: ResolverState;
  history: ResolverState[];
  effectSeq: number;
};

export function ResolverClient({
  slug,
  title,
  initialDurationMin,
  initialFreezeMinutes,
}: {
  slug: string;
  title: string;
  initialDurationMin: number;
  initialFreezeMinutes: number;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [simulateFreeze, setSimulateFreeze] = useState(false);
  const [includeUnofficial, setIncludeUnofficial] = useState(false);

  const [durationMin, setDurationMin] = useState(initialDurationMin);
  const [freezeMinutes, setFreezeMinutes] = useState(initialFreezeMinutes);
  const [hasRealFrozenPending, setHasRealFrozenPending] = useState(false);
  const [problems, setProblems] = useState<ResolverProblem[]>([]);
  const [rawFrozenRows, setRawFrozenRows] = useState<ResolverRowInput[]>([]);
  const [rawFinalRows, setRawFinalRows] = useState<ResolverRowInput[]>([]);

  const [timeline, setTimeline] = useState<ResolverTimeline>(() => ({
    state: createResolverState([]),
    history: [],
    effectSeq: 0,
  }));
  const [autoPlay, setAutoPlay] = useState(false);
  const [speed, setSpeed] = useState<AutoSpeed>("normal");
  const [soundOn, setSoundOn] = useState(true);
  const [showMedalMenu, setShowMedalMenu] = useState(false);
  const [medals, setMedals] = useState<MedalConfig>({
    enabled: true,
    gold: 1,
    silver: 2,
    bronze: 3,
  });

  const { state, history } = timeline;
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());
  const confettiCleanupsRef = useRef<Array<() => void>>([]);
  const loadControllerRef = useRef<AbortController | null>(null);

  // Effective dataset (either live DOMjudge data or rehearsal demo data)
  const activeDataset = useMemo(() => {
    if (demoMode) return buildDemoResolverDataset();
    const { frozenRows, finalRows } = buildStartRows(rawFrozenRows, rawFinalRows, {
      includeUnofficial,
      simulateFreeze,
      durationMin,
      freezeMinutes,
    });
    return { problems, frozenRows, finalRows };
  }, [
    demoMode,
    includeUnofficial,
    simulateFreeze,
    rawFrozenRows,
    rawFinalRows,
    problems,
    durationMin,
    freezeMinutes,
  ]);

  const loadLiveSnapshot = useCallback(async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;

    setLoading(true);
    setError(null);
    setAutoPlay(false);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/resolver`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const data = (await res.json()) as ResolverApiResponse;
      if (controller.signal.aborted) return;
      if (!res.ok || !data.ok) {
        setError(data.error ?? `Failed to load standings (HTTP ${res.status}).`);
        return;
      }
      const dur = data.contest?.durationMin ?? initialDurationMin;
      const frz = data.contest?.freezeMinutes ?? initialFreezeMinutes;
      const loadedProblems = data.problems ?? [];
      const loadedFrozen = data.frozenRows ?? [];
      const loadedFinal = data.finalRows ?? [];
      const hasPending = Boolean(data.hasFrozenPending);

      setDurationMin(dur);
      setFreezeMinutes(frz);
      setProblems(loadedProblems);
      setRawFrozenRows(loadedFrozen);
      setRawFinalRows(loadedFinal);
      setHasRealFrozenPending(hasPending);

      // Default to Official teams; simulate freeze if DOMjudge is already unfrozen
      const shouldSimulate =
        !hasPending && loadedFinal.some((r) => !r.category || r.category === "official");
      setSimulateFreeze(shouldSimulate);
      setIncludeUnofficial(false);
      setDemoMode(false);

      const { frozenRows } = buildStartRows(loadedFrozen, loadedFinal, {
        includeUnofficial: false,
        simulateFreeze: shouldSimulate,
        durationMin: dur,
        freezeMinutes: frz,
      });
      setTimeline({ state: createResolverState(frozenRows), history: [], effectSeq: 0 });
    } catch {
      if (!controller.signal.aborted) {
        setError("Network error while loading Resolver standings.");
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [slug, initialDurationMin, initialFreezeMinutes]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadLiveSnapshot();
    }, 0);
    const cleanups = confettiCleanupsRef.current;
    return () => {
      clearTimeout(t);
      loadControllerRef.current?.abort();
      for (const fn of cleanups) fn();
      cleanups.length = 0;
    };
  }, [loadLiveSnapshot]);

  // Trigger audio + confetti outside React state updaters (StrictMode-safe)
  const lastEvent = state.lastEvent;
  useEffect(() => {
    if (timeline.effectSeq === 0 || !lastEvent) return;
    if (soundOn) {
      if (lastEvent.kind === "highlight") playResolverSound("tick");
      else if (lastEvent.kind === "reveal") {
        if (lastEvent.solved) playResolverSound(lastEvent.firstToSolve ? "first" : "ac");
        else playResolverSound("wa");
      } else if (lastEvent.kind === "done") {
        playResolverSound("fanfare");
      }
    }
    if (lastEvent.kind === "done") {
      const stop = launchHubConfetti("#FACC15");
      confettiCleanupsRef.current.push(stop);
    }
  }, [timeline.effectSeq, lastEvent, soundOn]);

  const handleNext = useCallback(() => {
    setTimeline((prev) => {
      if (prev.state.phase === "done") return prev;
      const next = stepResolver(prev.state, activeDataset.finalRows);
      return {
        state: next,
        history: [...prev.history.slice(-299), prev.state],
        effectSeq: prev.effectSeq + 1,
      };
    });
  }, [activeDataset.finalRows]);

  const handleUndo = useCallback(() => {
    setAutoPlay(false);
    setTimeline((prev) => {
      if (prev.history.length === 0) return prev;
      const restored = prev.history[prev.history.length - 1];
      return {
        state: restored,
        history: prev.history.slice(0, -1),
        effectSeq: 0,
      };
    });
  }, []);

  const handleReset = useCallback(() => {
    setAutoPlay(false);
    setTimeline({ state: createResolverState(activeDataset.frozenRows), history: [], effectSeq: 0 });
  }, [activeDataset.frozenRows]);

  const handleRevealAll = useCallback(() => {
    setAutoPlay(false);
    setTimeline((prev) => ({
      state: revealAllResolver(activeDataset.finalRows),
      history: [...prev.history.slice(-299), prev.state],
      effectSeq: prev.effectSeq + 1,
    }));
  }, [activeDataset.finalRows]);

  const switchDemoMode = useCallback(
    (nextDemo: boolean) => {
      loadControllerRef.current?.abort();
      setAutoPlay(false);
      setLoading(false);
      setDemoMode(nextDemo);
      const startRows = nextDemo
        ? buildDemoResolverDataset().frozenRows
        : buildStartRows(rawFrozenRows, rawFinalRows, {
            includeUnofficial,
            simulateFreeze,
            durationMin,
            freezeMinutes,
          }).frozenRows;
      setTimeline({ state: createResolverState(startRows), history: [], effectSeq: 0 });
    },
    [includeUnofficial, simulateFreeze, rawFinalRows, rawFrozenRows, durationMin, freezeMinutes],
  );

  const switchSimulateFreeze = useCallback(
    (nextSim: boolean) => {
      setAutoPlay(false);
      setDemoMode(false);
      setSimulateFreeze(nextSim);
      const { frozenRows } = buildStartRows(rawFrozenRows, rawFinalRows, {
        includeUnofficial,
        simulateFreeze: nextSim,
        durationMin,
        freezeMinutes,
      });
      setTimeline({ state: createResolverState(frozenRows), history: [], effectSeq: 0 });
    },
    [includeUnofficial, rawFinalRows, rawFrozenRows, durationMin, freezeMinutes],
  );

  const switchIncludeUnofficial = useCallback(
    (nextInc: boolean) => {
      setAutoPlay(false);
      setIncludeUnofficial(nextInc);
      const { frozenRows } = buildStartRows(rawFrozenRows, rawFinalRows, {
        includeUnofficial: nextInc,
        simulateFreeze,
        durationMin,
        freezeMinutes,
      });
      setTimeline({ state: createResolverState(frozenRows), history: [], effectSeq: 0 });
    },
    [simulateFreeze, rawFinalRows, rawFrozenRows, durationMin, freezeMinutes],
  );

  // Auto-play timer
  useEffect(() => {
    if (!autoPlay || state.phase === "done") return;
    const delay = state.phase === "highlighting" ? Math.max(350, SPEED_MS[speed] * 0.8) : SPEED_MS[speed];
    const id = setTimeout(() => {
      handleNext();
    }, delay);
    return () => clearTimeout(id);
  }, [autoPlay, speed, state.phase, state.stepCount, handleNext]);

  // Smoothly keep the focused team centered in the projector viewport
  const focusedTeamId =
    state.focusIndex >= 0 && state.focusIndex < state.rows.length
      ? state.rows[state.focusIndex].teamId
      : null;

  useEffect(() => {
    if (!focusedTeamId) return;
    const el = rowRefs.current.get(focusedTeamId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focusedTeamId, state.stepCount]);

  // Stage keyboard shortcuts for presentation clickers & MCs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      if (e.code === "Space" || e.key === "Enter" || e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        setAutoPlay(false);
        handleNext();
      } else if (e.key === "Backspace" || e.key === "ArrowLeft") {
        e.preventDefault();
        handleUndo();
      } else if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        setAutoPlay((v) => !v);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setSoundOn((v) => !v);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => {});
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNext, handleUndo]);

  const finalizedCount = state.rows.filter((r) => r.finalized).length;
  const banner = eventBannerText(state.lastEvent);
  const lastReveal = state.lastEvent?.kind === "reveal" ? state.lastEvent : null;
  const podium = state.phase === "done" ? state.rows.slice(0, 3) : [];

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  }

  return (
    <div className="min-h-screen bg-[#0b1020] text-slate-100 px-4 py-5 md:px-8">
      {/* Stage Header & Controls */}
      <header className="sticky top-0 z-20 mb-4 border-b border-slate-700/80 bg-[#0b1020]/95 pb-3 pt-1 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-pixel text-base md:text-xl tracking-wide text-white">
                {title} · RESOLVER
              </h1>
              {demoMode && (
                <span className="rounded border border-fuchsia-400/60 bg-fuchsia-500/20 px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-fuchsia-200">
                  DEMO REHEARSAL
                </span>
              )}
              {!demoMode && simulateFreeze && (
                <span className="rounded border border-sky-400/60 bg-sky-500/20 px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-sky-200">
                  SIMULATED {freezeMinutes}M FREEZE
                </span>
              )}
            </div>
            <p className="font-mono text-xs text-slate-400">
              {finalizedCount}/{state.rows.length} teams locked · {state.pendingRemaining} frozen cells remaining ·
              Keys: <span className="text-slate-200">Space</span> Next · <span className="text-slate-200">←</span> Undo ·{" "}
              <span className="text-slate-200">P</span> Auto · <span className="text-slate-200">M</span> Sound ·{" "}
              <span className="text-slate-200">F</span> Fullscreen
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={state.phase === "done" || state.rows.length === 0}
              onClick={() => {
                setAutoPlay(false);
                handleNext();
              }}
              className="rounded border border-amber-400 bg-amber-500/25 px-3.5 py-2 font-mono text-xs font-bold text-amber-100 hover:bg-amber-500/35 disabled:opacity-40"
            >
              NEXT STEP ▸
            </button>
            <button
              type="button"
              disabled={history.length === 0}
              onClick={handleUndo}
              className="rounded border border-slate-600 bg-slate-800/80 px-3 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              ◂ UNDO
            </button>
            <button
              type="button"
              disabled={state.phase === "done" || state.rows.length === 0}
              onClick={() => setAutoPlay((v) => !v)}
              className={`rounded border px-3 py-2 font-mono text-xs font-semibold transition-colors disabled:opacity-40 ${
                autoPlay
                  ? "border-emerald-400 bg-emerald-500/25 text-emerald-100"
                  : "border-slate-600 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
              }`}
            >
              {autoPlay ? "PAUSE AUTO" : "AUTO-PLAY"}
            </button>
            <select
              aria-label="Auto-play speed"
              value={speed}
              onChange={(e) => setSpeed(e.target.value as AutoSpeed)}
              className="rounded border border-slate-600 bg-slate-900 px-2 py-2 font-mono text-xs text-slate-200"
            >
              <option value="slow">Slow</option>
              <option value="normal">Normal</option>
              <option value="fast">Fast</option>
            </select>
            <button
              type="button"
              onClick={() => setSoundOn((v) => !v)}
              className={`rounded border px-2.5 py-2 font-mono text-xs font-semibold ${
                soundOn
                  ? "border-sky-400/60 bg-sky-500/15 text-sky-200"
                  : "border-slate-600 bg-slate-800/80 text-slate-400"
              }`}
            >
              {soundOn ? "🔊 ON" : "🔇 OFF"}
            </button>
            <button
              type="button"
              onClick={() => setShowMedalMenu((v) => !v)}
              className="rounded border border-slate-600 bg-slate-800/80 px-2.5 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              🏅 MEDALS
            </button>
            <button
              type="button"
              disabled={state.rows.length === 0 || state.phase === "done"}
              onClick={handleRevealAll}
              className="rounded border border-slate-600 bg-slate-800/80 px-2.5 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              REVEAL ALL
            </button>
            <button
              type="button"
              disabled={state.rows.length === 0}
              onClick={handleReset}
              className="rounded border border-slate-600 bg-slate-800/80 px-2.5 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              RESET
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              className="rounded border border-slate-600 bg-slate-800/80 px-2.5 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              FULLSCREEN
            </button>
          </div>
        </div>

        {/* Secondary Toolbar: Mode switches + Medal configuration */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/icpc/${encodeURIComponent(slug)}/admin`}
              className="text-slate-400 hover:text-white underline"
            >
              ← Admin Studio
            </Link>
            <span className="text-slate-600">·</span>
            <Link
              href={`/icpc/${encodeURIComponent(slug)}/scoreboard`}
              className="text-slate-400 hover:text-white underline"
            >
              Projector Scoreboard
            </Link>
            <span className="text-slate-600">·</span>
            <button
              type="button"
              onClick={() => void loadLiveSnapshot()}
              className="text-sky-300 hover:text-sky-200 underline"
            >
              Reload Live Data
            </button>
            {!demoMode && rawFinalRows.length > 0 && (
              <>
                <span className="text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => switchSimulateFreeze(!simulateFreeze)}
                  className="text-amber-300 hover:text-amber-200 underline"
                >
                  {simulateFreeze
                    ? hasRealFrozenPending
                      ? "Use Real DOMjudge Freeze"
                      : "Show Unfrozen"
                    : `Simulate Last-${freezeMinutes}m Freeze`}
                </button>
              </>
            )}
            {!demoMode && rawFinalRows.some((r) => r.category && r.category !== "official") && (
              <>
                <span className="text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => switchIncludeUnofficial(!includeUnofficial)}
                  className="text-cyan-300 hover:text-cyan-200 underline"
                >
                  {includeUnofficial ? "Official Teams Only" : "+ Include Unofficials & Guests"}
                </button>
              </>
            )}
            <span className="text-slate-600">·</span>
            <button
              type="button"
              onClick={() => switchDemoMode(!demoMode)}
              className="text-fuchsia-300 hover:text-fuchsia-200 underline"
            >
              {demoMode ? "Exit Demo Mode" : "Load Rehearsal Demo"}
            </button>
            <span className="text-slate-600">·</span>
            <span className="text-slate-400">Export:</span>
            <a
              href={`/api/icpc/${encodeURIComponent(slug)}/export?format=ghost&includeUnofficial=${includeUnofficial ? "1" : "0"}&includeGuests=${includeUnofficial ? "1" : "0"}`}
              download
              className="text-emerald-300 hover:text-emerald-200 underline"
              title="Codeforces Gym Ghost / PC² / S4RIS Resolver (.dat)"
            >
              Ghost .dat
            </a>
            <a
              href={`/api/icpc/${encodeURIComponent(slug)}/export?format=xml&includeUnofficial=${includeUnofficial ? "1" : "0"}&includeGuests=${includeUnofficial ? "1" : "0"}`}
              download
              className="text-amber-300 hover:text-amber-200 underline"
              title="ICPC / PC² XML (.xml)"
            >
              XML
            </a>
            <a
              href={`/api/icpc/${encodeURIComponent(slug)}/export?format=json&includeUnofficial=${includeUnofficial ? "1" : "0"}&includeGuests=${includeUnofficial ? "1" : "0"}`}
              download
              className="text-sky-300 hover:text-sky-200 underline"
              title="Structured JSON (.json)"
            >
              JSON
            </a>
            <a
              href={`/api/icpc/${encodeURIComponent(slug)}/export?format=event-feed`}
              download
              className="text-indigo-300 hover:text-indigo-200 underline"
              title="Official ICPC Tools CLICS Event Feed (.ndjson)"
            >
              CLICS .ndjson
            </a>
          </div>

          {showMedalMenu && (
            <div className="flex flex-wrap items-center gap-3 rounded border border-slate-700 bg-slate-900 px-3 py-1.5">
              <label className="flex items-center gap-1.5 text-slate-200">
                <input
                  type="checkbox"
                  checked={medals.enabled}
                  onChange={(e) => setMedals((m) => ({ ...m, enabled: e.target.checked }))}
                />
                Show Medals
              </label>
              <label className="flex items-center gap-1 text-amber-300">
                🥇
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={medals.gold}
                  onChange={(e) =>
                    setMedals((m) => ({ ...m, gold: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="w-12 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-center text-white"
                />
              </label>
              <label className="flex items-center gap-1 text-slate-200">
                🥈
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={medals.silver}
                  onChange={(e) =>
                    setMedals((m) => ({ ...m, silver: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="w-12 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-center text-white"
                />
              </label>
              <label className="flex items-center gap-1 text-amber-600">
                🥉
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={medals.bronze}
                  onChange={(e) =>
                    setMedals((m) => ({ ...m, bronze: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="w-12 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-center text-white"
                />
              </label>
            </div>
          )}
        </div>

        {/* Live Stage Event Callout */}
        {banner && (
          <div className={`mt-3 rounded border px-4 py-2 font-mono text-sm font-bold ${banner.tone}`}>
            {banner.text}
          </div>
        )}
      </header>

      {error && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded border border-rose-400/60 bg-rose-500/15 px-4 py-3 font-mono text-sm text-rose-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => switchDemoMode(true)}
            className="rounded border border-fuchsia-400/60 bg-fuchsia-500/20 px-3 py-1 text-xs font-bold text-fuchsia-100"
          >
            LOAD REHEARSAL DEMO
          </button>
        </div>
      )}

      {/* Podium Celebration when Resolution completes */}
      {podium.length > 0 && (
        <section className="mb-6 grid gap-4 md:grid-cols-3">
          {podium.map((team, idx) => {
            const badge = idx === 0 ? "🥇 CHAMPION" : idx === 1 ? "🥈 2ND PLACE" : "🥉 3RD PLACE";
            const border =
              idx === 0
                ? "border-amber-400 bg-amber-500/15"
                : idx === 1
                  ? "border-slate-300/70 bg-slate-400/10"
                  : "border-orange-400/70 bg-orange-500/10";
            return (
              <div key={team.teamId} className={`rounded border-2 p-4 ${border}`}>
                <p className="font-mono text-xs font-bold uppercase tracking-wider text-amber-200">
                  {badge}
                </p>
                <p className="mt-1 font-sans text-xl font-bold text-white">{team.teamName}</p>
                {team.affiliation && (
                  <p className="font-sans text-xs text-slate-300">{team.affiliation}</p>
                )}
                <p className="mt-2 font-mono text-sm text-emerald-300">
                  {team.solved} solved · {team.penalty} penalty
                </p>
              </div>
            );
          })}
        </section>
      )}

      {/* Main Resolver Scoreboard Table */}
      <div className="overflow-x-auto rounded border border-slate-700/80 bg-slate-900/60">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-slate-700 bg-slate-900/95 font-mono text-xs uppercase text-slate-300">
              <th className="w-24 px-3 py-3 text-center">#</th>
              <th className="min-w-[240px] px-3 py-3">Team</th>
              <th className="w-20 px-3 py-3 text-center">Solved</th>
              <th className="w-24 px-3 py-3 text-center">Penalty</th>
              {activeDataset.problems.map((p) => (
                <th key={p.id} className="min-w-[70px] px-2 py-3 text-center">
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
            {state.rows.map((row, idx) => {
              const isFocused = idx === state.focusIndex && state.phase !== "done";
              const justClimbed =
                lastReveal && lastReveal.teamId === row.teamId && lastReveal.rankDelta > 0;
              const medal = row.finalized ? medalForRank(row.rank, medals) : null;

              let rowCls = "transition-colors";
              if (isFocused) {
                rowCls = "bg-amber-500/15 ring-2 ring-inset ring-amber-400/80";
              } else if (justClimbed) {
                rowCls = "bg-emerald-500/15 ring-1 ring-inset ring-emerald-400/60";
              } else if (medal === "gold") {
                rowCls = "bg-amber-400/10";
              } else if (medal === "silver") {
                rowCls = "bg-slate-300/10";
              } else if (medal === "bronze") {
                rowCls = "bg-orange-400/10";
              } else if (row.finalized) {
                rowCls = "bg-slate-900/30";
              }

              return (
                <tr
                  key={row.teamId}
                  ref={(el) => {
                    if (el) rowRefs.current.set(row.teamId, el);
                    else rowRefs.current.delete(row.teamId);
                  }}
                  className={rowCls}
                >
                  <td className="px-3 py-3 text-center">
                    <div className="flex items-center justify-center gap-1.5">
                      {medal === "gold" && <span title="Gold Medal">🥇</span>}
                      {medal === "silver" && <span title="Silver Medal">🥈</span>}
                      {medal === "bronze" && <span title="Bronze Medal">🥉</span>}
                      <span className="text-base font-bold text-slate-200">{row.rank}</span>
                      {justClimbed && (
                        <span className="rounded bg-emerald-500/30 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200">
                          ▲+{lastReveal.rankDelta}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      {isFocused && (
                        <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400 animate-ping" />
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-sans text-base font-semibold text-white">{row.teamName}</p>
                          {row.category && row.category !== "official" && (
                            <span className="rounded border border-cyan-400/50 bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-cyan-200">
                              {row.category}
                            </span>
                          )}
                        </div>
                        {row.affiliation && (
                          <p className="font-sans text-xs text-slate-400">{row.affiliation}</p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-center text-lg font-bold text-emerald-300">
                    {row.solved}
                  </td>
                  <td className="px-3 py-3 text-center text-sm text-slate-300">{row.penalty}</td>
                  {row.problems.map((cell) => {
                    let cls = "text-slate-600";
                    let top = "·";
                    let sub = "";
                    if (cell.revealState === "highlighting") {
                      cls =
                        "bg-amber-400/35 text-amber-100 border-2 border-amber-300 ring-2 ring-amber-300/60 animate-pulse";
                      top = `?${cell.pending}`;
                      sub = "JUDGING";
                    } else if (cell.solved) {
                      const flashRing =
                        cell.revealState === "revealed_ac" ? " ring-2 ring-emerald-300/70" : "";
                      cls = cell.firstToSolve
                        ? `bg-amber-400/25 text-amber-200 border border-amber-400/70${flashRing}`
                        : `bg-emerald-500/25 text-emerald-200 border border-emerald-400/50${flashRing}`;
                      top = cell.firstToSolve
                        ? `★ +${cell.attempts > 1 ? cell.attempts - 1 : ""}`
                        : `+${cell.attempts > 1 ? cell.attempts - 1 : ""}`;
                      sub = cell.time !== null ? `${cell.time}m` : "";
                    } else if (cell.pending > 0) {
                      cls = "bg-sky-500/25 text-sky-200 border border-sky-400/50";
                      top = `?${cell.pending}`;
                      sub = cell.attempts > 0 ? `(${cell.attempts})` : "";
                    } else if (cell.attempts > 0) {
                      const waRing =
                        cell.revealState === "revealed_wa" ? " ring-2 ring-rose-400/60" : "";
                      cls = `bg-rose-500/20 text-rose-300 border border-rose-400/40${waRing}`;
                      top = `-${cell.attempts}`;
                    }
                    return (
                      <td key={cell.letter} className="px-1.5 py-2 text-center">
                        <div className={`rounded px-1.5 py-1.5 transition-all ${cls}`}>
                          <div className="text-sm font-bold leading-tight">{top}</div>
                          {sub && <div className="text-[11px] opacity-85 leading-tight">{sub}</div>}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}

            {!loading && state.rows.length === 0 && (
              <tr>
                <td
                  colSpan={4 + Math.max(1, activeDataset.problems.length)}
                  className="px-4 py-12 text-center"
                >
                  <p className="font-mono text-sm text-slate-400">
                    No standings loaded from DOMjudge yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => switchDemoMode(true)}
                    className="mt-3 rounded border border-fuchsia-400/60 bg-fuchsia-500/20 px-4 py-2 font-mono text-xs font-bold text-fuchsia-100 hover:bg-fuchsia-500/30"
                  >
                    LOAD REHEARSAL DEMO CEREMONY
                  </button>
                </td>
              </tr>
            )}
            {loading && (
              <tr>
                <td
                  colSpan={4 + Math.max(1, activeDataset.problems.length)}
                  className="px-4 py-12 text-center font-mono text-sm text-slate-400"
                >
                  Loading frozen &amp; final standings…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
