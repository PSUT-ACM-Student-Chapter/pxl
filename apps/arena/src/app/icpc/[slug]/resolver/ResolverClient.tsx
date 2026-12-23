"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pxl } from "@/components/Pxl";
import { ScoreboardColorLegend } from "@/components/IcpcScoreboardTable";
import { launchHubConfetti } from "@/lib/icpc-hub-alerts";
import { useFullscreen } from "@/lib/use-fullscreen";
import {
  DEFAULT_CEREMONY_CONFIG,
  type IcpcCeremonyConfig,
  type SpecialPrizeAccent,
} from "@/lib/icpc-ceremony";
import {
  formatTeamCategorySuffix,
  isUnofficialCategory,
  type IcpcStandingsPolicy,
} from "@/lib/icpc-standings-policy";
import {
  buildCeremonySlides,
  buildDemoResolverDataset,
  createResolverState,
  medalForRank,
  revealAllResolver,
  slidesForTeam,
  stepResolver,
  synthesizeFrozenRows,
  type CeremonySlide,
  type CeremonyTeamLookup,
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
  ceremony?: IcpcCeremonyConfig;
  standingsPolicy?: IcpcStandingsPolicy;
  contestTeams?: CeremonyTeamLookup[];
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
    const rankLabel =
      ev.finalRank > 0 ? `#${ev.finalRank}` : (formatTeamCategorySuffix(ev.category) ?? "(unofficial)");
    return {
      tone: "border-sky-400/40 bg-sky-500/10 text-sky-200",
      text: `Locked ${rankLabel}: ${ev.teamName}`,
    };
  }
  return {
    tone: "border-amber-300 bg-amber-500/20 text-amber-100",
    text: "🏆 Resolution Complete — Press Space / Next to present Medal & Special Prize Slides!",
  };
}

const PRIZE_ACCENT_STYLES: Record<
  SpecialPrizeAccent,
  { border: string; badge: string; glow: string; confetti: string }
> = {
  amber: {
    border: "border-amber-400/80 bg-amber-500/10",
    badge: "border-amber-300/70 bg-amber-400/20 text-amber-200",
    glow: "shadow-[0_0_80px_-20px_rgba(251,191,36,0.45)]",
    confetti: "#FACC15",
  },
  sky: {
    border: "border-sky-400/80 bg-sky-500/10",
    badge: "border-sky-300/70 bg-sky-400/20 text-sky-200",
    glow: "shadow-[0_0_80px_-20px_rgba(56,189,248,0.45)]",
    confetti: "#38BDF8",
  },
  emerald: {
    border: "border-emerald-400/80 bg-emerald-500/10",
    badge: "border-emerald-300/70 bg-emerald-400/20 text-emerald-200",
    glow: "shadow-[0_0_80px_-20px_rgba(52,211,153,0.45)]",
    confetti: "#34D399",
  },
  fuchsia: {
    border: "border-fuchsia-400/80 bg-fuchsia-500/10",
    badge: "border-fuchsia-300/70 bg-fuchsia-400/20 text-fuchsia-200",
    glow: "shadow-[0_0_80px_-20px_rgba(232,121,249,0.45)]",
    confetti: "#E879F9",
  },
  rose: {
    border: "border-rose-400/80 bg-rose-500/10",
    badge: "border-rose-300/70 bg-rose-400/20 text-rose-200",
    glow: "shadow-[0_0_80px_-20px_rgba(251,113,133,0.45)]",
    confetti: "#FB7185",
  },
};

const MEDAL_SLIDE_STYLES = {
  gold: {
    icon: "🥇",
    label: "GOLD MEDAL",
    border: "border-amber-300 bg-gradient-to-b from-amber-500/20 via-amber-500/10 to-slate-950/90",
    badge: "border-amber-300/80 bg-amber-400/25 text-amber-100",
    glow: "shadow-[0_0_100px_-15px_rgba(250,204,21,0.55)]",
    confetti: "#FACC15",
  },
  silver: {
    icon: "🥈",
    label: "SILVER MEDAL",
    border: "border-slate-300/80 bg-gradient-to-b from-slate-300/15 via-slate-400/10 to-slate-950/90",
    badge: "border-slate-300/70 bg-slate-300/20 text-slate-100",
    glow: "shadow-[0_0_90px_-15px_rgba(203,213,225,0.4)]",
    confetti: "#CBD5E1",
  },
  bronze: {
    icon: "🥉",
    label: "BRONZE MEDAL",
    border: "border-orange-400/80 bg-gradient-to-b from-orange-500/20 via-orange-500/10 to-slate-950/90",
    badge: "border-orange-300/70 bg-orange-400/20 text-orange-100",
    glow: "shadow-[0_0_90px_-15px_rgba(251,146,60,0.45)]",
    confetti: "#FB923C",
  },
} as const;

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
  const [contestTeams, setContestTeams] = useState<CeremonyTeamLookup[]>([]);
  const [ceremony, setCeremony] = useState<IcpcCeremonyConfig>(DEFAULT_CEREMONY_CONFIG);

  const [timeline, setTimeline] = useState<ResolverTimeline>(() => ({
    state: createResolverState([]),
    history: [],
    effectSeq: 0,
  }));
  const [slideOverlay, setSlideOverlay] = useState<{
    mode: "live" | "deck";
    slides: CeremonySlide[];
    index: number;
  } | null>(null);
  const [autoPlay, setAutoPlay] = useState(false);
  const [speed, setSpeed] = useState<AutoSpeed>("normal");
  const [soundOn, setSoundOn] = useState(true);
  const [downloadingFeed, setDownloadingFeed] = useState(false);

  const handleDownloadClicsFeed = useCallback(async () => {
    if (downloadingFeed) return;
    setDownloadingFeed(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/icpc/${encodeURIComponent(slug)}/export?format=event-feed`,
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? `CLICS Event Feed export failed (HTTP ${res.status}).`);
        return;
      }
      const blob = await res.blob();
      const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, "") || "contest";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      try {
        a.href = url;
        a.download = `${safeSlug}-event-feed.ndjson`;
        document.body.appendChild(a);
        a.click();
      } finally {
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      }
    } catch {
      setError("Network error while downloading CLICS Event Feed.");
    } finally {
      setDownloadingFeed(false);
    }
  }, [downloadingFeed, slug]);

  const { state, history } = timeline;
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());
  const confettiCleanupsRef = useRef<Array<() => void>>([]);
  const loadControllerRef = useRef<AbortController | null>(null);
  const soundOnRef = useRef(soundOn);
  const stateRef = useRef(state);
  const suppressDoneEffectRef = useRef(false);

  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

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

  const ceremonySlides: CeremonySlide[] = useMemo(
    () =>
      buildCeremonySlides(
        activeDataset.finalRows,
        activeDataset.problems,
        ceremony,
        demoMode ? [] : contestTeams,
      ),
    [activeDataset.finalRows, activeDataset.problems, ceremony, demoMode, contestTeams],
  );

  const activeSlide =
    slideOverlay && slideOverlay.index >= 0 && slideOverlay.index < slideOverlay.slides.length
      ? slideOverlay.slides[slideOverlay.index]
      : null;

  const openFullSlideDeck = useCallback(() => {
    if (ceremonySlides.length === 0) return;
    setAutoPlay(false);
    setSlideOverlay({ mode: "deck", slides: ceremonySlides, index: 0 });
  }, [ceremonySlides]);

  const loadLiveSnapshot = useCallback(async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;

    setLoading(true);
    setError(null);
    setAutoPlay(false);
    setSlideOverlay(null);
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
      setContestTeams(data.contestTeams ?? []);
      if (data.ceremony) setCeremony(data.ceremony);

      // Respect contest's configured resolver default scope and strictly real blind-hour frozen submissions
      const defaultIncludeUnofficial = data.standingsPolicy?.resolverDefaultScope === "all";
      const shouldSimulate = false;
      setSimulateFreeze(shouldSimulate);
      setIncludeUnofficial(defaultIncludeUnofficial);
      setDemoMode(false);

      const { frozenRows } = buildStartRows(loadedFrozen, loadedFinal, {
        includeUnofficial: defaultIncludeUnofficial,
        simulateFreeze: shouldSimulate,
        durationMin: dur,
        freezeMinutes: frz,
      });
      const initial = createResolverState(frozenRows);
      stateRef.current = initial;
      setTimeline({ state: initial, history: [], effectSeq: 0 });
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

  // Trigger audio + confetti outside React state updaters (StrictMode-safe; never re-fires on mute/dismiss)
  const lastEvent = state.lastEvent;
  useEffect(() => {
    if (timeline.effectSeq === 0 || !lastEvent) return;
    const muted = !soundOnRef.current;
    if (lastEvent.kind === "done" && suppressDoneEffectRef.current) {
      suppressDoneEffectRef.current = false;
      return;
    }
    if (!muted) {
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
      return () => stop();
    }
  }, [timeline.effectSeq, lastEvent]);

  // Trigger fanfare + confetti whenever an award slide is presented, cleaning up on slide change/close
  useEffect(() => {
    if (!activeSlide) return;
    if (soundOnRef.current) {
      playResolverSound(
        activeSlide.kind === "medal" && activeSlide.tier === "gold" ? "fanfare" : "first",
      );
    }
    const color =
      activeSlide.kind === "medal"
        ? MEDAL_SLIDE_STYLES[activeSlide.tier].confetti
        : PRIZE_ACCENT_STYLES[activeSlide.accent].confetti;
    const stop = launchHubConfetti(color);
    return () => stop();
  }, [activeSlide]);

  const handleNext = useCallback(() => {
    if (slideOverlay) {
      if (slideOverlay.index + 1 < slideOverlay.slides.length) {
        setSlideOverlay({ ...slideOverlay, index: slideOverlay.index + 1 });
      } else {
        setSlideOverlay(null);
      }
      return;
    }

    const current = stateRef.current;
    if (current.phase === "done") {
      openFullSlideDeck();
      return;
    }

    const next = stepResolver(current, activeDataset.finalRows);
    stateRef.current = next;

    // Present individual medal & special-prize slides live the moment each winning team locks
    const lockedTeamId =
      next.lastEvent?.kind === "finalize_team"
        ? next.lastEvent.teamId
        : next.lastEvent?.kind === "done" && current.focusIndex >= 0
          ? current.rows[current.focusIndex]?.teamId ?? null
          : null;

    let liveSlides: CeremonySlide[] = [];
    if (lockedTeamId) {
      const teamSlides = slidesForTeam(ceremonySlides, lockedTeamId);
      if (next.phase === "done") {
        // Surface any special prizes for non-scoreboard / off-board winners BEFORE #1 Champion
        const activeIds = new Set(next.rows.map((r) => r.teamId));
        const orphanPrizes = ceremonySlides.filter(
          (s) => s.kind === "special_prize" && (!s.winnerTeamId || !activeIds.has(s.winnerTeamId)),
        );
        liveSlides = [...orphanPrizes, ...teamSlides];
      } else {
        liveSlides = teamSlides;
      }
    }

    suppressDoneEffectRef.current = next.phase === "done" && liveSlides.length > 0;
    setTimeline((prev) => ({
      state: next,
      history: [...prev.history.slice(-299), current],
      effectSeq: prev.effectSeq + 1,
    }));

    if (liveSlides.length > 0) {
      setAutoPlay(false);
      setSlideOverlay({ mode: "live", slides: liveSlides, index: 0 });
    }
  }, [slideOverlay, activeDataset.finalRows, ceremonySlides, openFullSlideDeck]);

  const handleUndo = useCallback(() => {
    setAutoPlay(false);
    if (slideOverlay) {
      setSlideOverlay(
        slideOverlay.index > 0 ? { ...slideOverlay, index: slideOverlay.index - 1 } : null,
      );
      return;
    }
    setTimeline((prev) => {
      if (prev.history.length === 0) return prev;
      const restored = prev.history[prev.history.length - 1];
      stateRef.current = restored;
      return {
        state: restored,
        history: prev.history.slice(0, -1),
        effectSeq: 0,
      };
    });
  }, [slideOverlay]);

  const [confirmAction, setConfirmAction] = useState<"reset" | "reveal_all" | null>(null);

  const handleReset = useCallback(() => {
    setAutoPlay(false);
    setSlideOverlay(null);
    setConfirmAction(null);
    const initial = createResolverState(activeDataset.frozenRows);
    stateRef.current = initial;
    setTimeline({ state: initial, history: [], effectSeq: 0 });
  }, [activeDataset.frozenRows]);

  const handleRevealAll = useCallback(() => {
    setAutoPlay(false);
    setSlideOverlay(null);
    setConfirmAction(null);
    suppressDoneEffectRef.current = false;
    const revealed = revealAllResolver(activeDataset.finalRows);
    const current = stateRef.current;
    stateRef.current = revealed;
    setTimeline((prev) => ({
      state: revealed,
      history: [...prev.history.slice(-299), current],
      effectSeq: prev.effectSeq + 1,
    }));
  }, [activeDataset.finalRows]);

  const switchDemoMode = useCallback(
    (nextDemo: boolean) => {
      loadControllerRef.current?.abort();
      setAutoPlay(false);
      setLoading(false);
      setSlideOverlay(null);
      setDemoMode(nextDemo);
      const startRows = nextDemo
        ? buildDemoResolverDataset().frozenRows
        : buildStartRows(rawFrozenRows, rawFinalRows, {
            includeUnofficial,
            simulateFreeze,
            durationMin,
            freezeMinutes,
          }).frozenRows;
      const initial = createResolverState(startRows);
      stateRef.current = initial;
      setTimeline({ state: initial, history: [], effectSeq: 0 });
    },
    [includeUnofficial, simulateFreeze, rawFinalRows, rawFrozenRows, durationMin, freezeMinutes],
  );

  const switchSimulateFreeze = useCallback(
    (nextSim: boolean) => {
      setAutoPlay(false);
      setDemoMode(false);
      setSlideOverlay(null);
      setSimulateFreeze(nextSim);
      const { frozenRows } = buildStartRows(rawFrozenRows, rawFinalRows, {
        includeUnofficial,
        simulateFreeze: nextSim,
        durationMin,
        freezeMinutes,
      });
      const initial = createResolverState(frozenRows);
      stateRef.current = initial;
      setTimeline({ state: initial, history: [], effectSeq: 0 });
    },
    [includeUnofficial, rawFinalRows, rawFrozenRows, durationMin, freezeMinutes],
  );

  const switchIncludeUnofficial = useCallback(
    (nextInc: boolean) => {
      setAutoPlay(false);
      setDemoMode(false);
      setSlideOverlay(null);
      setIncludeUnofficial(nextInc);
      const { frozenRows } = buildStartRows(rawFrozenRows, rawFinalRows, {
        includeUnofficial: nextInc,
        simulateFreeze,
        durationMin,
        freezeMinutes,
      });
      const initial = createResolverState(frozenRows);
      stateRef.current = initial;
      setTimeline({ state: initial, history: [], effectSeq: 0 });
    },
    [simulateFreeze, rawFinalRows, rawFrozenRows, durationMin, freezeMinutes],
  );

  // Auto-play timer (pauses on award slides and once scoreboard resolution completes)
  useEffect(() => {
    if (!autoPlay || state.phase === "done" || slideOverlay !== null) return;
    const delay =
      state.phase === "highlighting" ? Math.max(350, SPEED_MS[speed] * 0.8) : SPEED_MS[speed];
    const id = setTimeout(() => {
      handleNext();
    }, delay);
    return () => clearTimeout(id);
  }, [autoPlay, speed, state.phase, state.stepCount, slideOverlay, handleNext]);

  // Smoothly keep the focused team centered in the projector viewport
  const focusedTeamId =
    state.focusIndex >= 0 && state.focusIndex < state.rows.length
      ? state.rows[state.focusIndex].teamId
      : null;

  useEffect(() => {
    if (!focusedTeamId || slideOverlay !== null) return;
    const el = rowRefs.current.get(focusedTeamId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focusedTeamId, state.stepCount, slideOverlay]);

  // Stage keyboard shortcuts for presentation clickers & MCs
  const effectiveConfirm = confirmAction === "reveal_all" && state.phase === "done" ? null : confirmAction;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key === "Escape") {
        if (effectiveConfirm !== null) {
          e.preventDefault();
          setConfirmAction(null);
        } else if (slideOverlay !== null) {
          e.preventDefault();
          setSlideOverlay(null);
        }
        return;
      }
      if (effectiveConfirm !== null) return;
      const isInteractiveFocus = Boolean(target?.closest("button, a, [role='button']"));
      if (
        e.code === "Space" ||
        e.key === "Enter" ||
        e.key === "ArrowRight" ||
        e.key === "ArrowDown" ||
        e.key === "PageDown"
      ) {
        if ((e.code === "Space" || e.key === "Enter") && isInteractiveFocus) return;
        e.preventDefault();
        setAutoPlay(false);
        handleNext();
      } else if (e.key === "Backspace" || e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        handleUndo();
      } else if (e.key === "p" || e.key === "P") {
        if (slideOverlay === null && stateRef.current.phase !== "done" && stateRef.current.rows.length > 0) {
          e.preventDefault();
          setAutoPlay((v) => !v);
        }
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
  }, [handleNext, handleUndo, slideOverlay, effectiveConfirm]);

  const finalizedCount = state.rows.filter((r) => r.finalized).length;
  const banner = eventBannerText(state.lastEvent);
  const lastReveal = state.lastEvent?.kind === "reveal" ? state.lastEvent : null;
  const podium = state.phase === "done" ? state.rows.slice(0, 3) : [];
  const nextButtonLabel =
    state.phase === "done" && ceremonySlides.length > 0 ? "AWARDS SLIDES ▸" : "NEXT STEP ▸";

  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const compact = activeDataset.problems.length >= 10;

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
              {finalizedCount}/{state.rows.length} teams locked · {state.pendingRemaining} frozen cells ·{" "}
              {ceremonySlides.length} award slides · Keys:{" "}
              <span className="text-slate-200">Space</span> Next ·{" "}
              <span className="text-slate-200">←</span> Undo ·{" "}
              <span className="text-slate-200">P</span> Auto ·{" "}
              <span className="text-slate-200">F</span> Fullscreen
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={
                state.rows.length === 0 ||
                (state.phase === "done" && ceremonySlides.length === 0)
              }
              onClick={() => {
                setAutoPlay(false);
                handleNext();
              }}
              className="rounded border border-amber-400 bg-amber-500/25 px-3.5 py-2 font-mono text-xs font-bold text-amber-100 hover:bg-amber-500/35 disabled:opacity-40"
            >
              {nextButtonLabel}
            </button>
            <button
              type="button"
              disabled={history.length === 0 && slideOverlay === null}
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
              aria-label={soundOn ? "Mute sound effects" : "Enable sound effects"}
              aria-pressed={soundOn}
              className={`rounded border px-2.5 py-2 font-mono text-xs font-semibold ${
                soundOn
                  ? "border-sky-400/60 bg-sky-500/15 text-sky-200"
                  : "border-slate-600 bg-slate-800/80 text-slate-400"
              }`}
              title="Toggle sound effects (M)"
            >
              {soundOn ? "🔊" : "🔇"}
            </button>
            {ceremonySlides.length > 0 && state.phase === "done" && (
              <button
                type="button"
                onClick={openFullSlideDeck}
                className="rounded border border-amber-400/70 bg-amber-500/20 px-2.5 py-2 font-mono text-xs font-bold text-amber-100 hover:bg-amber-500/30"
              >
                🏆 SLIDES ({ceremonySlides.length})
              </button>
            )}
            {effectiveConfirm === "reveal_all" ? (
              <div className="inline-flex items-center gap-1.5 rounded border border-amber-400 bg-amber-500/20 px-2 py-1">
                <span className="font-mono text-[11px] font-bold text-amber-100">Skip to final?</span>
                <button
                  type="button"
                  onClick={handleRevealAll}
                  className="rounded bg-amber-400 px-2 py-1 font-mono text-[11px] font-black text-slate-950 hover:bg-amber-300"
                >
                  YES
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="rounded border border-slate-500 px-2 py-1 font-mono text-[11px] text-slate-200 hover:bg-slate-700"
                >
                  NO
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={state.rows.length === 0 || state.phase === "done"}
                onClick={() => {
                  setAutoPlay(false);
                  setConfirmAction("reveal_all");
                }}
                className="rounded border border-slate-600 bg-slate-800/80 px-2.5 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                REVEAL ALL
              </button>
            )}
            {effectiveConfirm === "reset" ? (
              <div className="inline-flex items-center gap-1.5 rounded border border-rose-400 bg-rose-500/20 px-2 py-1">
                <span className="font-mono text-[11px] font-bold text-rose-100">Reset reveal?</span>
                <button
                  type="button"
                  onClick={handleReset}
                  className="rounded bg-rose-500 px-2 py-1 font-mono text-[11px] font-black text-white hover:bg-rose-400"
                >
                  YES
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="rounded border border-slate-500 px-2 py-1 font-mono text-[11px] text-slate-200 hover:bg-slate-700"
                >
                  NO
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={state.rows.length === 0}
                onClick={() => {
                  setAutoPlay(false);
                  setConfirmAction("reset");
                }}
                className="rounded border border-slate-600 bg-slate-800/80 px-2.5 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                RESET
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              className="rounded border border-slate-600 bg-slate-800/80 px-2.5 py-2 font-mono text-xs font-semibold text-slate-200 hover:bg-slate-700"
              title="Fullscreen (F)"
            >
              ⛶
            </button>
          </div>
        </div>

        {/* Secondary Toolbar: Navigation & Data Modes (hidden in fullscreen so stage projectors stay clean) */}
        {!isFullscreen && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/icpc/${encodeURIComponent(slug)}/admin?tab=ceremony`}
              className="text-slate-400 hover:text-white underline"
            >
              ← Ceremony &amp; Awards Settings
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
                      ? "Use Real Contest Freeze"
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
            {!demoMode && (
              <>
                <span className="text-slate-600">·</span>
                <button
                  type="button"
                  disabled={downloadingFeed}
                  aria-busy={downloadingFeed}
                  onClick={() => void handleDownloadClicsFeed()}
                  className="text-emerald-300 hover:text-emerald-200 underline disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                >
                  {downloadingFeed ? "Exporting CLICS Feed…" : "⬇ CLICS Feed (.ndjson)"}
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
          </div>
        </div>
        )}

        {/* Live Stage Event Callout */}
        {banner && (
          <div
            role="status"
            aria-live="polite"
            className={`mt-3 rounded border px-4 py-2 font-mono text-sm font-bold ${banner.tone}`}
          >
            {banner.text}
          </div>
        )}
      </header>

      {error && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded border border-rose-400/60 bg-rose-500/15 px-4 py-3 font-mono text-sm text-rose-200"
        >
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
        <section className="mb-6 space-y-3">
          {ceremonySlides.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-amber-400/60 bg-amber-500/15 px-4 py-3">
              <p className="font-mono text-sm text-amber-100">
                🎬 Ready to present <strong>{ceremonySlides.length}</strong> individual Medal &amp;
                Special Prize slides on stage.
              </p>
              <button
                type="button"
                onClick={openFullSlideDeck}
                className="rounded border border-amber-300 bg-amber-400/25 px-4 py-1.5 font-mono text-xs font-bold text-amber-50 hover:bg-amber-400/35"
              >
                REPLAY ALL AWARDS SLIDES ▸
              </button>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-3">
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
          </div>
        </section>
      )}

      {/* Main Resolver Scoreboard Table */}
      <div className="max-xl:overflow-x-auto xl:overflow-x-clip rounded border border-slate-700/80 bg-slate-900/60">
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 z-10 bg-slate-900 shadow-sm">
            <tr className="border-b border-slate-700 bg-slate-900 font-mono text-xs uppercase text-slate-300">
              <th className={`${compact ? "w-14 px-1.5 py-2.5" : "w-24 px-3 py-3"} text-center`}>#</th>
              <th className={compact ? "min-w-[155px] max-w-[205px] px-2 py-2.5" : "min-w-[240px] px-3 py-3"}>Team</th>
              <th className={`${compact ? "w-12 px-1 py-2.5" : "w-20 px-3 py-3"} text-center`}>
                {compact ? "=" : "Solved"}
              </th>
              <th className={`${compact ? "w-14 px-1 py-2.5" : "w-24 px-3 py-3"} text-center`}>
                {compact ? "Pen" : "Penalty"}
              </th>
              {activeDataset.problems.map((p) => (
                <th
                  key={p.id}
                  className={`${compact ? "min-w-[48px] px-1 py-2.5" : "min-w-[70px] px-2 py-3"} text-center`}
                >
                  <div className="inline-flex items-center gap-1">
                    <span
                      className={`inline-block shrink-0 rounded-full border border-white/40 ${
                        compact ? "h-2.5 w-2.5" : "h-3 w-3"
                      }`}
                      style={{ backgroundColor: p.balloonColor }}
                    />
                    <span className={`${compact ? "text-xs" : "text-sm"} font-bold text-white`}>
                      {p.letter}
                    </span>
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
              const isUnofficial = isUnofficialCategory(row.category);
              const categorySuffix = formatTeamCategorySuffix(row.category);
              const medal =
                row.finalized && !isUnofficial && row.rank > 0
                  ? medalForRank(row.rank, ceremony.medals)
                  : null;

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
                  <td className={`${compact ? "px-1.5 py-2" : "px-3 py-3"} text-center`}>
                    <div className="flex items-center justify-center gap-1">
                      {medal === "gold" && <span title="Gold Medal">🥇</span>}
                      {medal === "silver" && <span title="Silver Medal">🥈</span>}
                      {medal === "bronze" && <span title="Bronze Medal">🥉</span>}
                      <span
                        className={`${compact ? "text-sm" : "text-base"} font-bold ${
                          isUnofficial || row.rank <= 0 ? "text-slate-400" : "text-slate-200"
                        }`}
                        title={isUnofficial ? "Out of competition (unranked)" : undefined}
                        aria-label={isUnofficial || row.rank <= 0 ? "Out of competition (unranked)" : undefined}
                      >
                        {isUnofficial || row.rank <= 0 ? "*" : row.rank}
                      </span>
                      {justClimbed && (
                        <span className="rounded bg-emerald-500/30 px-1 py-0.5 text-[10px] font-bold text-emerald-200">
                          ▲+{lastReveal.rankDelta}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={compact ? "max-w-[205px] px-2 py-2" : "px-3 py-3"}>
                    <div className="flex min-w-0 items-center gap-1.5">
                      {isFocused && (
                        <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400 animate-ping motion-reduce:animate-none" />
                      )}
                      <div className="min-w-0">
                        <div
                          className="flex min-w-0 items-baseline gap-1.5"
                          title={categorySuffix ? `${row.teamName} ${categorySuffix}` : row.teamName}
                        >
                          <span className={`min-w-0 truncate font-sans ${compact ? "text-sm" : "text-base"} font-semibold text-white`}>
                            {row.teamName}
                          </span>
                          {categorySuffix && (
                            <span className="shrink-0 font-mono text-xs font-normal text-cyan-300/90">
                              {categorySuffix}
                            </span>
                          )}
                        </div>
                        {row.affiliation && (
                          <p className="truncate font-sans text-xs text-slate-400" title={row.affiliation}>{row.affiliation}</p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className={`${compact ? "px-1 py-2 text-base" : "px-3 py-3 text-lg"} text-center font-bold text-emerald-300`}>
                    {row.solved}
                  </td>
                  <td className={`${compact ? "px-1 py-2 text-xs" : "px-3 py-3 text-sm"} text-center text-slate-300`}>{row.penalty}</td>
                  {row.problems.map((cell) => {
                    let cls = "text-slate-600";
                    let top = "·";
                    let sub = "";
                    if (cell.revealState === "highlighting") {
                      cls =
                        "bg-amber-400/35 text-amber-100 border-2 border-amber-300 ring-2 ring-amber-300/60 animate-pulse motion-reduce:animate-none";
                      top = `?${cell.pending}`;
                      sub = compact ? "…" : "JUDGING";
                    } else if (cell.solved) {
                      const flashRing =
                        cell.revealState === "revealed_ac" ? " ring-2 ring-emerald-300/70" : "";
                      cls = cell.firstToSolve
                        ? `border border-emerald-500 bg-emerald-700 text-white shadow-sm${flashRing}`
                        : `border border-emerald-400/50 bg-emerald-500/25 text-emerald-100${flashRing}`;
                      top = cell.firstToSolve
                        ? `${compact ? "★+" : "★ +"}${cell.attempts > 1 ? cell.attempts - 1 : ""}`
                        : `+${cell.attempts > 1 ? cell.attempts - 1 : ""}`;
                      sub = cell.time !== null ? `${cell.time}m` : "";
                    } else if (cell.pending > 0) {
                      cls = "border border-violet-400/50 bg-violet-500/25 text-violet-100";
                      top = `?${cell.pending}`;
                      sub = cell.attempts > 0 ? `(${cell.attempts})` : "";
                    } else if (cell.attempts > 0) {
                      const waRing =
                        cell.revealState === "revealed_wa" ? " ring-2 ring-rose-400/60" : "";
                      cls = `border border-rose-400/40 bg-rose-500/20 text-rose-200${waRing}`;
                      top = `-${cell.attempts}`;
                    }
                    return (
                      <td key={cell.letter} className={`${compact ? "px-0.5 py-1.5" : "px-1.5 py-2"} text-center`}>
                        <div className={`rounded ${compact ? "px-1 py-1" : "px-1.5 py-1.5"} transition-all ${cls}`}>
                          <div className={`${compact ? "text-xs" : "text-sm"} font-bold leading-tight`}>{top}</div>
                          {sub && <div className={`${compact ? "text-[10px]" : "text-[11px]"} opacity-85 leading-tight`}>{sub}</div>}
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
                    No standings loaded for teams registered in this contest yet.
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

      {/* Unified Color Legend Footer */}
      <div className="mt-3 flex justify-end">
        <ScoreboardColorLegend stage />
      </div>

      {/* Full-Screen Ceremony Award Slideshow Overlay (live during resolution + full-deck replay) */}
      {activeSlide && slideOverlay && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Closing ceremony award slide"
          className="fixed inset-0 z-50 flex flex-col justify-between gap-3 overflow-y-auto bg-[#070b17]/96 px-6 py-4 backdrop-blur-md"
        >
          {/* Top Slide Header with PXL Branding */}
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 font-mono text-xs text-slate-400">
            <div className="flex items-center gap-3">
              <Pxl mood="happy" size={34} className="shrink-0" />
              <span className="uppercase tracking-widest text-slate-200">
                PXL · {title} · {slideOverlay.mode === "live" ? "LIVE AWARD REVEAL" : "AWARDS CEREMONY"}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {slideOverlay.slides.length > 1 && (
                <span>
                  SLIDE {slideOverlay.index + 1} / {slideOverlay.slides.length}
                </span>
              )}
              <button
                type="button"
                onClick={() => setSlideOverlay(null)}
                className="rounded border border-slate-600 bg-slate-800/80 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
              >
                ESC · SCOREBOARD
              </button>
            </div>
          </div>

          {/* Center Stage Spotlight Card + PXL & Cheering Cats */}
          <div className="mx-auto my-auto flex w-full max-w-4xl flex-col items-center text-center">
            {activeSlide.kind === "special_prize" ? (
              (() => {
                const style = PRIZE_ACCENT_STYLES[activeSlide.accent];
                return (
                  <div
                    key={activeSlide.id}
                    className={`relative w-full rounded-2xl border-2 px-6 py-6 md:px-12 md:py-8 ${style.border} ${style.glow}`}
                  >
                    <div
                      className={`inline-flex items-center gap-2 rounded-full border px-4 py-1 font-mono text-xs font-bold uppercase tracking-widest ${style.badge}`}
                    >
                      {activeSlide.balloonColor && (
                        <span
                          className="inline-block h-3.5 w-3.5 rounded-full border border-white/60"
                          style={{ backgroundColor: activeSlide.balloonColor }}
                        />
                      )}
                      <span>⚡ SPECIAL PRIZE</span>
                    </div>

                    <h2 className="mt-4 font-pixel text-lg md:text-2xl tracking-wide text-white">
                      {activeSlide.title}
                    </h2>
                    {activeSlide.subtitle && (
                      <p className="mt-1.5 font-sans text-sm md:text-base text-slate-300">
                        {activeSlide.subtitle}
                      </p>
                    )}

                    <div className="my-4 h-px w-28 mx-auto bg-white/20" />

                    <p className="font-sans text-3xl md:text-5xl font-extrabold tracking-tight text-white">
                      {activeSlide.winnerName}
                    </p>
                    {activeSlide.affiliation && (
                      <p className="mt-1.5 font-sans text-base md:text-lg text-slate-300">
                        {activeSlide.affiliation}
                      </p>
                    )}
                    {activeSlide.members.length > 0 && (
                      <p className="mt-3 font-mono text-xs md:text-sm text-slate-200">
                        {activeSlide.members.join(" · ")}
                      </p>
                    )}
                    {activeSlide.detail && (
                      <p className="mt-4 inline-block rounded border border-white/15 bg-black/30 px-4 py-1 font-mono text-xs md:text-sm text-emerald-300">
                        {activeSlide.detail}
                      </p>
                    )}

                    {/* Cheering PXL & Cats Crew */}
                    <div
                      className="mt-5 flex items-end justify-center gap-4 md:gap-5 select-none"
                      aria-hidden="true"
                    >
                      <img src="/pets/dark/cat_luna_happy.png" alt="" className="h-10 w-10 md:h-12 md:w-12 object-contain [image-rendering:pixelated]" />
                      <img src="/pets/dark/cat_mocha_happy.png" alt="" className="h-10 w-10 md:h-12 md:w-12 object-contain [image-rendering:pixelated]" />
                      <Pxl mood="wow" size={52} className="shrink-0" />
                      <img src="/pets/dark/cat_whiskers_happy.png" alt="" className="h-10 w-10 md:h-12 md:w-12 object-contain [image-rendering:pixelated]" />
                      <img src="/pets/dark/cat_socks_happy.png" alt="" className="h-10 w-10 md:h-12 md:w-12 object-contain [image-rendering:pixelated]" />
                    </div>
                  </div>
                );
              })()
            ) : (
              (() => {
                const style = MEDAL_SLIDE_STYLES[activeSlide.tier];
                return (
                  <div
                    key={activeSlide.id}
                    className={`relative w-full rounded-2xl border-2 px-6 py-6 md:px-12 md:py-8 ${style.border} ${style.glow}`}
                  >
                    <div className="flex items-center justify-center gap-4" aria-hidden="true">
                      <span className="text-5xl md:text-6xl">{style.icon}</span>
                    </div>
                    <div
                      className={`mt-3 inline-flex items-center gap-2 rounded-full border px-4 py-1 font-mono text-xs md:text-sm font-bold uppercase tracking-widest ${style.badge}`}
                    >
                      {activeSlide.isChampion
                        ? `${style.label} · CONTEST CHAMPION`
                        : `${style.label} · RANK #${activeSlide.rank}`}
                    </div>

                    <p className="mt-4 font-sans text-3xl md:text-5xl font-extrabold tracking-tight text-white">
                      {activeSlide.teamName}
                    </p>
                    {activeSlide.affiliation && (
                      <p className="mt-1.5 font-sans text-base md:text-lg text-slate-300">
                        {activeSlide.affiliation}
                      </p>
                    )}
                    {activeSlide.members.length > 0 && (
                      <p className="mt-3 font-mono text-xs md:text-sm text-slate-200">
                        {activeSlide.members.join(" · ")}
                      </p>
                    )}
                    <p className="mt-4 inline-block rounded border border-white/15 bg-black/30 px-4 py-1.5 font-mono text-sm md:text-base font-bold text-emerald-300">
                      {activeSlide.solved} solved · {activeSlide.penalty} penalty
                    </p>

                    {/* Cheering PXL & Cats Crew (Bo joins on Champion / Gold slides!) */}
                    <div
                      className="mt-5 flex items-end justify-center gap-4 md:gap-5 select-none"
                      aria-hidden="true"
                    >
                      <img src="/pets/dark/cat_luna_happy.png" alt="" className="h-10 w-10 md:h-12 md:w-12 object-contain [image-rendering:pixelated]" />
                      <img src="/pets/dark/cat_mocha_happy.png" alt="" className="h-10 w-10 md:h-12 md:w-12 object-contain [image-rendering:pixelated]" />
                      <Pxl mood={activeSlide.isChampion ? "wow" : "happy"} size={54} className="shrink-0" />
                      {activeSlide.tier === "gold" && (
                        <img
                          src={activeSlide.isChampion ? "/pets/dark/bo_gold_medal.png" : "/pets/dark/bo_celebrate.png"}
                          alt=""
                          className="h-11 w-11 md:h-14 md:w-14 object-contain [image-rendering:pixelated]"
                        />
                      )}
                      <img src="/pets/dark/cat_whiskers_happy.png" alt="" className="h-10 w-10 md:h-12 md:w-12 object-contain [image-rendering:pixelated]" />
                      <img src="/pets/dark/cat_socks_happy.png" alt="" className="h-10 w-10 md:h-12 md:w-12 object-contain [image-rendering:pixelated]" />
                    </div>
                  </div>
                );
              })()
            )}
          </div>

          {/* Bottom Stage Controls & Slide Picker */}
          <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-4">
            <button
              type="button"
              onClick={handleUndo}
              className="rounded border border-slate-600 bg-slate-800/80 px-4 py-2 font-mono text-xs font-bold text-slate-200 hover:bg-slate-700"
            >
              {slideOverlay.index === 0 ? "◂ BACK TO SCOREBOARD" : "◂ PREV SLIDE"}
            </button>

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {slideOverlay.slides.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSlideOverlay({ ...slideOverlay, index: idx })}
                  title={s.kind === "medal" ? `#${s.rank} ${s.teamName}` : s.title}
                  className={`h-2.5 rounded-full transition-all ${
                    idx === slideOverlay.index
                      ? "w-7 bg-amber-300"
                      : "w-2.5 bg-slate-600 hover:bg-slate-400"
                  }`}
                />
              ))}
            </div>

            <button
              type="button"
              onClick={handleNext}
              className="rounded border border-amber-400 bg-amber-500/25 px-4 py-2 font-mono text-xs font-bold text-amber-100 hover:bg-amber-500/35"
            >
              {slideOverlay.index + 1 < slideOverlay.slides.length
                ? "NEXT SLIDE ▸"
                : slideOverlay.mode === "live" && state.phase !== "done"
                  ? "CONTINUE RESOLVER ▸"
                  : "FINISH CEREMONY ✓"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
