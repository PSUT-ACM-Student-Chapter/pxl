"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { PlayerPxl } from "@/components/PlayerPxl";
import { QrCode } from "@/components/QrCode";
import { launchHubConfetti } from "@/lib/icpc-hub-alerts";
import { useFullscreen } from "@/lib/use-fullscreen";
import {
  availableStageDrawModes,
  buildContestStageDeck,
  buildReelSequence,
  buildStageDrawCards,
  clampRevealCount,
  isStageFinishedStatus,
  MAX_CUSTOM_SLIDES,
  normalizeStageImageUrl,
  parseStageBodyBlocks,
  type StageContestSnapshot,
  type StageCustomSlide,
  type StageDrawCard,
  type StageDrawMode,
  type StageSlidePlacement,
} from "@/lib/stage-mode-rules";
import { rerollStageSeedAction, saveStageSlidesAction, setStageRevealAction } from "./actions";

let stageAudioCtx: AudioContext | null = null;

function playStageTone(kind: "tick" | "reveal" | "fanfare") {
  if (typeof window === "undefined") return;
  const AudioCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return;
  try {
    if (!stageAudioCtx || stageAudioCtx.state === "closed") {
      stageAudioCtx = new AudioCtor();
    }
    const ctx = stageAudioCtx;
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;

    const note = (freq: number, offset: number, dur: number, type: OscillatorType, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + offset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.02);
    };

    if (kind === "tick") {
      note(480, 0, 0.06, "triangle", 0.06);
    } else if (kind === "reveal") {
      note(523.25, 0, 0.14, "triangle", 0.09);
      note(783.99, 0.08, 0.24, "triangle", 0.11);
    } else {
      note(523.25, 0, 0.16, "triangle", 0.1);
      note(659.25, 0.11, 0.16, "triangle", 0.1);
      note(783.99, 0.22, 0.18, "triangle", 0.11);
      note(1046.5, 0.34, 0.45, "triangle", 0.12);
    }
  } catch {
    // Non-fatal audio block
  }
}

function formatCountdown(targetIso: string | null | undefined, nowMs: number): string | null {
  if (!targetIso) return null;
  const diffSec = Math.floor((new Date(targetIso).getTime() - nowMs) / 1000);
  if (!Number.isFinite(diffSec)) return null;
  if (diffSec <= 0) return "00:00:00";
  const d = Math.floor(diffSec / 86400);
  const h = Math.floor((diffSec % 86400) / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  const hhmmss = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return d > 0 ? `${d}d ${hhmmss}` : hhmmss;
}

const SLIDE_TEMPLATES: Array<{ label: string; slide: Omit<StageCustomSlide, "id"> }> = [
  {
    label: "Wi-Fi & Lab Rules",
    slide: {
      badge: "ONSITE",
      title: "Wi-Fi & Lab Guidelines",
      subtitle: "Quick checklist before kickoff",
      body: "- Connect to campus lab Wi-Fi and open PXL Arena\n- Keep phones on silent and close unrelated tabs\n- Raise your hand if you need a volunteer runner",
      placement: "after_welcome",
    },
  },
  {
    label: "Schedule",
    slide: {
      badge: "SCHEDULE",
      title: "Today's Timeline",
      subtitle: "Everything from check-in to ceremony",
      body: "- Check-in & warm-up: 15 min before start\n- Live contest & judging\n- Closing ceremony, podium & photos right after",
      placement: "after_rules",
    },
  },
  {
    label: "Prizes & Sponsors",
    slide: {
      badge: "PRIZES",
      title: "Prizes & Recognition",
      subtitle: "What's on the line today",
      body: "- 1st Place: Champion trophy + Arena badge\n- Top 3: Podium spotlight & club swag\n- First-to-solve & surprise awards!",
      placement: "after_draw",
    },
  },
];

const KIND_BADGE_LABEL: Record<StageContestSnapshot["kind"], string> = {
  tournament: "TOURNAMENT",
  icpc: "ICPC CONTEST",
  minidiv: "MINI DIV",
};

const DRAW_MODE_TITLE: Record<StageDrawMode, string> = {
  matchups: "Matchup Draw",
  seats: "Onsite Seat Draw",
  spotlight: "Roster Spotlight Draw",
};

export function StageDeckClient({
  initialSnapshot,
  canManage,
  initialNowMs,
}: {
  initialSnapshot: StageContestSnapshot;
  canManage: boolean;
  initialNowMs: number;
}) {
  const [snapshot, setSnapshot] = useState<StageContestSnapshot>(initialSnapshot);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [soundOn, setSoundOn] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);
  const [rehearsalMode, setRehearsalMode] = useState(false);
  const [rehearsalSeed, setRehearsalSeed] = useState(() => `rehearsal-${initialSnapshot.id.slice(0, 8)}`);

  const drawModes = useMemo(() => availableStageDrawModes(snapshot), [snapshot]);
  const primaryDrawMode = drawModes[0] ?? "spotlight";
  const [drawMode, setDrawMode] = useState<StageDrawMode>(primaryDrawMode);
  const effectiveDrawMode = drawModes.includes(drawMode) ? drawMode : primaryDrawMode;

  // Track reveal counts independently per draw mode so switching modes never spoils another mode.
  const [liveRevealsByMode, setLiveRevealsByMode] = useState<Record<StageDrawMode, number>>(() => ({
    matchups: primaryDrawMode === "matchups" ? initialSnapshot.drawRevealCount : 0,
    seats: primaryDrawMode === "seats" ? initialSnapshot.drawRevealCount : 0,
    spotlight: primaryDrawMode === "spotlight" ? initialSnapshot.drawRevealCount : 0,
  }));
  const [rehearsalRevealsByMode, setRehearsalRevealsByMode] = useState<Record<StageDrawMode, number>>({
    matchups: 0,
    seats: 0,
    spotlight: 0,
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draftSlides, setDraftSlides] = useState<StageCustomSlide[]>(initialSnapshot.customSlides);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [saving, startSave] = useTransition();
  const [revealSaving, setRevealSaving] = useState(false);
  const [nowMs, setNowMs] = useState<number>(initialNowMs);

  // Animated slot-machine draw state
  const [spinningCard, setSpinningCard] = useState<{
    leftText: string;
    rightText: string | null;
    badge: string;
  } | null>(null);
  const [activeCard, setActiveCard] = useState<StageDrawCard | null>(null);
  const spinTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const spinningRef = useRef(false);
  const inFlightMutationsRef = useRef(0);
  const revealReqSeqRef = useRef(0);
  const lastSyncedRef = useRef({
    drawSeed: initialSnapshot.drawSeed,
    drawRevealCount: initialSnapshot.drawRevealCount,
  });
  const clockOffsetRef = useRef(0);
  const pollInFlightRef = useRef(false);
  const confettiFiredRef = useRef(false);
  const drawerCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const drawerTriggerBtnRef = useRef<HTMLButtonElement | null>(null);

  const { isFullscreen, toggleFullscreen } = useFullscreen();

  const drawCards = useMemo(
    () => buildStageDrawCards(snapshot, effectiveDrawMode, rehearsalMode ? rehearsalSeed : undefined),
    [snapshot, effectiveDrawMode, rehearsalMode, rehearsalSeed],
  );

  const deck = useMemo(() => buildContestStageDeck(snapshot), [snapshot]);
  const safeSlideIdx = Math.min(slideIdx, Math.max(0, deck.length - 1));
  const currentSlide = deck[safeSlideIdx] ?? deck[0]!;

  const revealedCount = clampRevealCount(
    rehearsalMode ? rehearsalRevealsByMode[effectiveDrawMode] : liveRevealsByMode[effectiveDrawMode],
    drawCards.length,
  );

  const isLiveStatus = snapshot.status === "running";
  const isFinishedStatus = isStageFinishedStatus(snapshot.status);
  const isCancelledStatus = snapshot.status === "cancelled";

  const clearSpinTimer = useCallback(() => {
    if (spinTimerRef.current) {
      clearInterval(spinTimerRef.current);
      spinTimerRef.current = null;
    }
    spinningRef.current = false;
  }, []);

  useEffect(() => clearSpinTimer, [clearSpinTimer]);

  // Capture server-vs-client clock offset once on mount so skewed lab PCs don't jump on tick #1
  useEffect(() => {
    clockOffsetRef.current = initialNowMs - Date.now();
  }, [initialNowMs]);

  // Focus management for the organizer drawer
  useEffect(() => {
    if (drawerOpen) {
      drawerCloseBtnRef.current?.focus();
    } else if (drawerTriggerBtnRef.current) {
      if (document.activeElement === document.body) {
        drawerTriggerBtnRef.current.focus();
      }
    }
  }, [drawerOpen]);

  // 1-second local countdown ticker ONLY when Welcome slide is shown for an upcoming contest
  const isUpcomingCountdown = Boolean(
    currentSlide.kind === "welcome" &&
      snapshot.startsAtIso &&
      !isLiveStatus &&
      !isFinishedStatus &&
      !isCancelledStatus &&
      new Date(snapshot.startsAtIso).getTime() > nowMs,
  );
  useEffect(() => {
    if (currentSlide.kind !== "welcome" || !snapshot.startsAtIso || isLiveStatus || isFinishedStatus || isCancelledStatus) {
      return;
    }
    const syncNow = () => setNowMs(Date.now() + clockOffsetRef.current);
    const immediate = setTimeout(syncNow, 0);
    if (!isUpcomingCountdown) return () => clearTimeout(immediate);
    const t = setInterval(syncNow, 1000);
    return () => {
      clearTimeout(immediate);
      clearInterval(t);
    };
  }, [currentSlide.kind, snapshot.startsAtIso, isLiveStatus, isFinishedStatus, isCancelledStatus, isUpcomingCountdown]);

  // Lean 12s (+ jitter) live poll while tab is visible and organizer drawer is closed
  useEffect(() => {
    if (drawerOpen) return;
    if (isFinishedStatus || isCancelledStatus) return;

    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const jitterMs = Math.floor(Math.random() * 2500);
      timeoutId = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === "visible" && !pollInFlightRef.current && inFlightMutationsRef.current === 0) {
          pollInFlightRef.current = true;
          try {
            const res = await fetch(`/api/contests/${snapshot.id}/stage`, { cache: "no-store" });
            if (res.ok && !cancelled && inFlightMutationsRef.current === 0) {
              const data = (await res.json()) as { snapshot?: StageContestSnapshot };
              if (data.snapshot && !cancelled) {
                const nextSnap = data.snapshot;
                const prevSync = lastSyncedRef.current;
                const seedChanged = prevSync.drawSeed !== nextSnap.drawSeed;
                const revealChanged = prevSync.drawRevealCount !== nextSnap.drawRevealCount;
                lastSyncedRef.current = {
                  drawSeed: nextSnap.drawSeed,
                  drawRevealCount: nextSnap.drawRevealCount,
                };

                setSnapshot(nextSnap);
                if (!spinningRef.current && (seedChanged || revealChanged)) {
                  const nextPrimary = availableStageDrawModes(nextSnap)[0] ?? "spotlight";
                  if (seedChanged) {
                    setLiveRevealsByMode({
                      matchups: nextPrimary === "matchups" ? nextSnap.drawRevealCount : 0,
                      seats: nextPrimary === "seats" ? nextSnap.drawRevealCount : 0,
                      spotlight: nextPrimary === "spotlight" ? nextSnap.drawRevealCount : 0,
                    });
                    setActiveCard(null);
                  } else {
                    setLiveRevealsByMode((counts) => ({
                      ...counts,
                      [nextPrimary]: nextSnap.drawRevealCount,
                    }));
                    if (nextSnap.drawRevealCount === 0) {
                      setActiveCard(null);
                    }
                  }
                }
              }
            }
          } catch {
            // Non-fatal poll retry next cycle
          } finally {
            pollInFlightRef.current = false;
          }
        }
        scheduleNext();
      }, 12_000 + jitterMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [drawerOpen, isFinishedStatus, isCancelledStatus, snapshot.id]);

  // Subtle celebratory confetti once when landing on a finished Podium slide
  useEffect(() => {
    if (
      currentSlide.kind === "action" &&
      snapshot.podium.length > 0 &&
      isFinishedStatus &&
      !confettiFiredRef.current
    ) {
      const reduced =
        typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      confettiFiredRef.current = true;
      if (!reduced) {
        launchHubConfetti();
        if (soundOn) playStageTone("fanfare");
      }
    }
  }, [currentSlide.kind, snapshot.podium.length, isFinishedStatus, soundOn]);

  const toggleRehearsalMode = useCallback(() => {
    clearSpinTimer();
    setSpinningCard(null);
    setActiveCard(null);
    setDrawError(null);
    setRehearsalMode((r) => !r);
  }, [clearSpinTimer]);

  const persistReveal = useCallback(
    (nextCount: number) => {
      setDrawError(null);
      if (rehearsalMode) {
        setRehearsalRevealsByMode((prev) => ({ ...prev, [effectiveDrawMode]: nextCount }));
        return;
      }
      setLiveRevealsByMode((prev) => ({ ...prev, [effectiveDrawMode]: nextCount }));
      // Persist to server when organizer is revealing the contest's primary draw mode
      if (canManage && effectiveDrawMode === primaryDrawMode) {
        const seq = ++revealReqSeqRef.current;
        inFlightMutationsRef.current += 1;
        setRevealSaving(true);
        void setStageRevealAction(snapshot.id, nextCount, Math.max(1, drawCards.length))
          .then((res) => {
            if (seq !== revealReqSeqRef.current) return;
            if (!res.ok) {
              setDrawError(res.error);
              return;
            }
            lastSyncedRef.current = {
              ...lastSyncedRef.current,
              drawRevealCount: res.drawRevealCount,
            };
            setSnapshot((prev) => ({ ...prev, drawRevealCount: res.drawRevealCount }));
          })
          .catch(() => {
            if (seq === revealReqSeqRef.current) {
              setDrawError("Could not save reveal progress to server.");
            }
          })
          .finally(() => {
            inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
            if (inFlightMutationsRef.current === 0) setRevealSaving(false);
          });
      }
    },
    [rehearsalMode, effectiveDrawMode, canManage, primaryDrawMode, snapshot.id, drawCards.length],
  );

  const revealNextCard = useCallback(() => {
    if (spinningRef.current || spinningCard) return;
    if (revealedCount >= drawCards.length) return;
    const nextCard = drawCards[revealedCount]!;
    const nextCount = revealedCount + 1;

    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion || drawCards.length <= 1) {
      setActiveCard(nextCard);
      persistReveal(nextCount);
      if (soundOn) playStageTone(nextCount === drawCards.length ? "fanfare" : "reveal");
      return;
    }

    const leftPool = snapshot.participants.map((p) => p.label);
    const rightPool =
      effectiveDrawMode === "seats"
        ? snapshot.participants.map((p) => (p.seatLabel ? `🪑 ${p.seatLabel}` : "")).filter(Boolean)
        : leftPool;

    const seedBase = rehearsalMode ? rehearsalSeed : snapshot.drawSeed;
    const leftReel = buildReelSequence(leftPool, nextCard.leftLabel, `${seedBase}:L:${effectiveDrawMode}:${revealedCount}`, 10);
    const rightReel = nextCard.rightLabel
      ? buildReelSequence(rightPool, nextCard.rightLabel, `${seedBase}:R:${effectiveDrawMode}:${revealedCount}`, 10)
      : null;

    let step = 0;
    clearSpinTimer();
    spinningRef.current = true;
    setSpinningCard({
      leftText: leftReel[0] ?? nextCard.leftLabel,
      rightText: rightReel ? (rightReel[0] ?? nextCard.rightLabel) : null,
      badge: nextCard.badge,
    });

    spinTimerRef.current = setInterval(() => {
      step++;
      if (step >= leftReel.length) {
        clearSpinTimer();
        setSpinningCard(null);
        setActiveCard(nextCard);
        persistReveal(nextCount);
        if (soundOn) playStageTone(nextCount === drawCards.length ? "fanfare" : "reveal");
        return;
      }
      if (soundOn) playStageTone("tick");
      setSpinningCard({
        leftText: leftReel[step] ?? nextCard.leftLabel,
        rightText: rightReel ? (rightReel[Math.min(step, rightReel.length - 1)] ?? nextCard.rightLabel) : null,
        badge: nextCard.badge,
      });
    }, 85);
  }, [
    spinningCard,
    revealedCount,
    drawCards,
    snapshot.participants,
    snapshot.drawSeed,
    effectiveDrawMode,
    rehearsalMode,
    rehearsalSeed,
    clearSpinTimer,
    persistReveal,
    soundOn,
  ]);

  const goPrev = useCallback(() => {
    clearSpinTimer();
    setSpinningCard(null);
    setSlideIdx((i) => Math.max(0, i - 1));
  }, [clearSpinTimer]);

  const goNext = useCallback(() => {
    clearSpinTimer();
    setSpinningCard(null);
    setSlideIdx((i) => Math.min(deck.length - 1, i + 1));
  }, [clearSpinTimer, deck.length]);

  // Global keyboard shortcuts (never hijack browser modifiers or focused buttons/links/inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        if (drawerOpen) {
          e.preventDefault();
          setDrawerOpen(false);
        }
        return;
      }
      if (inInput || drawerOpen) return;

      const onInteractive = Boolean(target?.closest("button, a, [role='button'], summary"));

      if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        goPrev();
      } else if (e.key === " " || e.key === "Enter") {
        if (onInteractive) return;
        e.preventDefault();
        if (currentSlide.kind === "draw" && revealedCount < drawCards.length) {
          revealNextCard();
        } else {
          goNext();
        }
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        setTheme((prev) => (prev === "dark" ? "light" : "dark"));
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setSoundOn((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, goNext, goPrev, currentSlide.kind, revealedCount, drawCards.length, revealNextCard, toggleFullscreen]);

  // WCAG AA/AAA palette for both auditorium Dark and bright classroom Light projector modes
  const isDark = theme === "dark";
  const shellCls = isDark
    ? "bg-[#090e21] text-[#f3f6ff]"
    : "bg-[#f6f3ea] text-[#13162b]";
  const barCls = isDark
    ? "border-[#2a3560] bg-[#0f1631]/95 text-[#e2e8ff]"
    : "border-[#cbd5e1] bg-[#ffffff]/95 text-[#13162b]";
  const cardCls = isDark
    ? "border-[#2e3c70] bg-[#131b3a] text-[#f3f6ff]"
    : "border-[#13162b]/25 bg-[#ffffff] text-[#13162b] shadow-sm";
  const subtleCls = isDark ? "text-[#b6c3ef]" : "text-[#475569]";
  const pillBtnCls = isDark
    ? "border-[#36457d] bg-[#172046] text-[#eef2ff] hover:bg-[#222f61]"
    : "border-[#13162b]/25 bg-[#f8fafc] text-[#13162b] hover:bg-[#e2e8f0]";
  const primaryBtnCls = isDark
    ? "border-[#6ef7a5] bg-[#6ef7a5] text-[#091224] hover:bg-[#8efab8]"
    : "border-[#0b4da2] bg-[#0b4da2] text-[#ffffff] hover:bg-[#093e84]";
  const accentTextCls = isDark ? "text-[#6ef7a5]" : "text-[#0b4da2]";
  const focusCls = isDark
    ? "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#ffc857]"
    : "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#0b4da2]";
  const highlightRingCls = isDark ? "ring-2 ring-[#ffc857]" : "ring-2 ring-[#0b4da2]";
  const spinBorderCls = isDark ? "border-[#ffc857]" : "border-[#0b4da2]";

  const countdown = formatCountdown(snapshot.startsAtIso, nowMs);
  const visibleRoster = snapshot.participants.slice(0, 20);
  const extraRosterCount = Math.max(0, snapshot.participants.length - visibleRoster.length);
  const revealedCards = drawCards.slice(0, revealedCount);

  function addSlideFromTemplate(tpl?: Omit<StageCustomSlide, "id">) {
    if (draftSlides.length >= MAX_CUSTOM_SLIDES) return;
    const id = `s-${Date.now().toString(36).slice(-5)}-${draftSlides.length + 1}`;
    setDraftSlides((prev) => [
      ...prev,
      tpl
        ? { id, ...tpl }
        : {
            id,
            badge: "ANNOUNCEMENT",
            title: "Custom Slide",
            subtitle: "",
            body: "- Point one\n- Point two",
            placement: "after_rules",
          },
    ]);
  }

  function updateDraftSlide(index: number, patch: Partial<StageCustomSlide>) {
    setDraftSlides((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }

  function moveDraftSlide(index: number, dir: -1 | 1) {
    setDraftSlides((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target]!, copy[index]!];
      return copy;
    });
  }

  function removeDraftSlide(index: number) {
    setDraftSlides((prev) => prev.filter((_, i) => i !== index));
  }

  function handleSaveSlides() {
    setStatusMsg(null);
    const badImageSlides = draftSlides
      .map((s, idx) => ({ idx, url: (s.imageUrl ?? "").trim() }))
      .filter((x) => x.url.length > 0 && !normalizeStageImageUrl(x.url));

    if (badImageSlides.length > 0) {
      setStatusMsg({
        kind: "err",
        text: `Slide #${badImageSlides[0]!.idx + 1} has an unsupported image URL. Use a public https:// image URL or leave it blank.`,
      });
      return;
    }

    startSave(async () => {
      inFlightMutationsRef.current += 1;
      try {
        const res = await saveStageSlidesAction(snapshot.id, draftSlides);
        if (!res.ok) {
          setStatusMsg({ kind: "err", text: res.error });
          return;
        }
        setSnapshot((prev) => ({ ...prev, customSlides: res.slides }));
        setDraftSlides(res.slides);
        setFailedImages({});
        setStatusMsg({ kind: "ok", text: `Saved ${res.slides.length} custom slide${res.slides.length === 1 ? "" : "s"}.` });
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      }
    });
  }

  function handleRerollSeed() {
    setStatusMsg(null);
    startSave(async () => {
      inFlightMutationsRef.current += 1;
      try {
        const res = await rerollStageSeedAction(snapshot.id);
        if (!res.ok) {
          setStatusMsg({ kind: "err", text: res.error });
          return;
        }
        lastSyncedRef.current = { drawSeed: res.drawSeed, drawRevealCount: 0 };
        setSnapshot((prev) => ({ ...prev, drawSeed: res.drawSeed, drawRevealCount: 0 }));
        setLiveRevealsByMode({ matchups: 0, seats: 0, spotlight: 0 });
        setActiveCard(null);
        setStatusMsg({ kind: "ok", text: "Generated fresh preview draw seed and reset reveal count." });
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      }
    });
  }

  const drawerInputCls =
    "w-full rounded-[2px] border border-control bg-surface px-2.5 py-1.5 text-xs text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11";

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col overflow-hidden transition-colors duration-200 ${shellCls}`}
      role="region"
      aria-label={`Stage Mode for ${snapshot.title}`}
    >
      {/* Polite screen-reader live region announcing only settled reveals */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {activeCard ? `Revealed ${activeCard.badge}: ${activeCard.headline}` : ""}
      </div>

      {/* Top Projector Control Bar */}
      <header className={`flex shrink-0 items-center justify-between gap-2 border-b-2 px-4 py-2.5 ${barCls}`}>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href={snapshot.liveActionUrl}
            className={`inline-flex min-h-9 items-center rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-bold transition-colors pointer-coarse:min-h-11 ${pillBtnCls} ${focusCls}`}
          >
            ◀ Exit Stage
          </Link>
          <span className="hidden rounded-[2px] border border-current/25 px-2 py-0.5 font-pixel text-[9px] uppercase tracking-wider sm:inline-block">
            {KIND_BADGE_LABEL[snapshot.kind]}
          </span>
          {rehearsalMode && (
            <span className="rounded-[2px] border-2 border-[#b45309] bg-amber px-2 py-0.5 font-pixel text-[9px] font-bold text-[#13162b]">
              REHEARSAL
            </span>
          )}
        </div>

        {/* Slide Switcher Pills (single-row horizontal scroll so tall slide lists never bloat the projector header) */}
        <nav
          aria-label="Stage slides"
          className="hidden min-w-0 flex-1 items-center justify-center gap-1 overflow-x-auto px-2 lg:flex"
        >
          {deck.map((s, i) => {
            const active = i === safeSlideIdx;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  clearSpinTimer();
                  setSpinningCard(null);
                  setSlideIdx(i);
                }}
                aria-current={active ? "step" : undefined}
                className={`min-h-8 shrink-0 max-w-[140px] truncate rounded-[2px] border px-2.5 py-1 text-xs font-semibold transition-colors ${focusCls} ${
                  active ? primaryBtnCls : pillBtnCls
                }`}
              >
                {i + 1}. {s.navLabel}
              </button>
            );
          })}
        </nav>

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSoundOn((s) => !s)}
            title="Toggle retro SFX (M)"
            aria-pressed={soundOn}
            className={`min-h-9 rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold pointer-coarse:min-h-11 ${pillBtnCls} ${focusCls}`}
          >
            {soundOn ? "🔊 SFX" : "🔇 Muted"}
          </button>
          <button
            type="button"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            title="Toggle Light / Dark projector theme (T)"
            aria-pressed={!isDark}
            className={`min-h-9 rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold pointer-coarse:min-h-11 ${pillBtnCls} ${focusCls}`}
          >
            {isDark ? "☀ Light" : "🌙 Dark"}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen (F)"
            aria-pressed={isFullscreen}
            className={`min-h-9 rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold pointer-coarse:min-h-11 ${pillBtnCls} ${focusCls}`}
          >
            {isFullscreen ? "⤫ Exit FS" : "⛶ Fullscreen"}
          </button>
          {canManage && (
            <button
              ref={drawerTriggerBtnRef}
              type="button"
              onClick={() => {
                setDraftSlides(snapshot.customSlides);
                setStatusMsg(null);
                setDrawerOpen(true);
              }}
              className={`min-h-9 rounded-[2px] border-2 px-3 py-1 font-mono text-xs font-bold pointer-coarse:min-h-11 ${primaryBtnCls} ${focusCls}`}
            >
              ✎ Slides &amp; Draw
            </button>
          )}
        </div>
      </header>

      {/* Rehearsal Banner */}
      {rehearsalMode && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b-2 border-[#b45309] bg-amber px-4 py-1.5 text-xs font-semibold text-[#13162b]">
          <span>
            Rehearsal / Dry Run active — draw reveals preview locally and never change the server-locked results.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                clearSpinTimer();
                setSpinningCard(null);
                setRehearsalSeed(`rehearsal-${Date.now().toString(36)}`);
                setRehearsalRevealsByMode({ matchups: 0, seats: 0, spotlight: 0 });
                setActiveCard(null);
              }}
              className="min-h-9 rounded-[2px] border border-[#13162b] bg-white/90 px-3 py-1 text-xs font-bold text-[#13162b] hover:bg-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#13162b] pointer-coarse:min-h-11"
            >
              🎲 New Dry Run Seed
            </button>
            <button
              type="button"
              onClick={toggleRehearsalMode}
              className="min-h-9 rounded-[2px] border border-[#13162b] bg-[#13162b] px-3 py-1 text-xs font-bold text-white hover:bg-[#1e2340] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white pointer-coarse:min-h-11"
            >
              Return to Live Mode
            </button>
          </div>
        </div>
      )}

      {/* Main Slide Canvas — my-auto on inner wrapper prevents top clipping on tall slides */}
      <main className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-6 sm:px-12">
        <div className="my-auto w-full max-w-6xl">
          {/* SLIDE 1: WELCOME & COUNTDOWN */}
          {currentSlide.kind === "welcome" && (
            <div className="grid items-center gap-8 lg:grid-cols-[1fr_auto]">
              <div className="min-w-0 space-y-5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`rounded-[2px] border-2 px-3 py-1 font-pixel text-[10px] uppercase ${
                      snapshot.deliveryMode === "online"
                        ? isDark
                          ? "border-[#7dd3fc] bg-[#7dd3fc]/15 text-[#7dd3fc]"
                          : "border-[#0b4da2] bg-[#0b4da2]/10 text-[#0b4da2]"
                        : "border-[#b45309] bg-amber text-[#13162b]"
                    }`}
                  >
                    {snapshot.deliveryMode.toUpperCase()}
                    {snapshot.venue ? ` · ${snapshot.venue}` : ""}
                  </span>
                  <span
                    className={`rounded-[2px] border-2 px-3 py-1 font-pixel text-[10px] uppercase ${
                      isLiveStatus
                        ? "border-[#be123c] bg-[#be123c] text-white"
                        : isCancelledStatus
                          ? "border-[#991b1b] bg-[#991b1b] text-white"
                          : isFinishedStatus
                            ? "border-[#6ef7a5] bg-[#6ef7a5] text-[#091224]"
                            : "border-current/30"
                    }`}
                  >
                    {isLiveStatus
                      ? "● LIVE NOW"
                      : isCancelledStatus
                        ? "CANCELLED"
                        : isFinishedStatus
                          ? "🏆 COMPLETED"
                          : snapshot.status.toUpperCase()}
                  </span>
                </div>

                <h1 className="max-w-full break-words font-pixel text-3xl leading-snug tracking-tight sm:text-5xl">
                  {snapshot.title}
                </h1>

                {snapshot.description && (
                  <p className={`max-w-2xl text-lg leading-relaxed sm:text-xl ${subtleCls}`}>
                    {snapshot.description}
                  </p>
                )}

                <div className="grid gap-4 pt-2 sm:grid-cols-2">
                  <div className={`min-w-0 rounded-[2px] border-2 p-5 ${cardCls}`}>
                    <div className={`font-pixel text-[10px] uppercase ${subtleCls}`}>
                      {isLiveStatus
                        ? "Status"
                        : isCancelledStatus
                          ? "Status"
                          : isFinishedStatus
                            ? "Result"
                            : "Kickoff Countdown"}
                    </div>
                    <div
                      suppressHydrationWarning
                      className={`mt-2 max-w-full break-words font-mono text-3xl font-bold tabular-nums sm:text-4xl ${accentTextCls}`}
                    >
                      {isLiveStatus
                        ? "CONTEST LIVE"
                        : isCancelledStatus
                          ? "EVENT CANCELLED"
                          : isFinishedStatus
                            ? snapshot.podium[0]?.label ?? "FINISHED"
                            : countdown ?? "STARTING SOON"}
                    </div>
                  </div>
                  <div className={`rounded-[2px] border-2 p-5 ${cardCls}`}>
                    <div className={`font-pixel text-[10px] uppercase ${subtleCls}`}>
                      Registered {snapshot.participantNoun}
                    </div>
                    <div className="mt-2 font-mono text-3xl font-bold tabular-nums sm:text-4xl">
                      {snapshot.registeredCount}
                      {snapshot.maxParticipants ? (
                        <span className={`text-xl font-normal ${subtleCls}`}> / {snapshot.maxParticipants}</span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              {/* Crisp Scan-to-Join QR Plate */}
              <div className={`flex flex-col items-center gap-3 rounded-[2px] border-2 p-6 text-center ${cardCls}`}>
                <span className={`font-pixel text-[10px] uppercase ${subtleCls}`}>SCAN TO JOIN</span>
                <QrCode
                  value={snapshot.joinUrl}
                  size={220}
                  label={`Join QR code for ${snapshot.title}`}
                  className="rounded-[2px] border-2 border-[#13162b]/20 p-2"
                />
                {snapshot.shortCode && (
                  <div className={`font-mono text-2xl font-bold tracking-wider ${accentTextCls}`}>
                    /c/{snapshot.shortCode}
                  </div>
                )}
                <div className={`max-w-[240px] truncate font-mono text-xs ${subtleCls}`}>
                  {snapshot.joinUrl.replace(/^https?:\/\//, "")}
                </div>
              </div>
            </div>
          )}

          {/* SLIDE 2: FORMAT & RULES */}
          {currentSlide.kind === "rules" && (
            <div className="space-y-6">
              <div className="space-y-2">
                <div className={`font-pixel text-xs uppercase ${accentTextCls}`}>FORMAT &amp; RULES</div>
                <h2 className="max-w-full break-words font-pixel text-2xl sm:text-4xl">{snapshot.title}</h2>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                {snapshot.rules.map((r) => (
                  <div key={r.label} className={`rounded-[2px] border-2 p-6 ${cardCls}`}>
                    <div className={`font-pixel text-[10px] uppercase ${subtleCls}`}>{r.label}</div>
                    <div className="mt-2 text-2xl font-bold sm:text-3xl">{r.value}</div>
                    {r.detail && <p className={`mt-2 text-sm sm:text-base ${subtleCls}`}>{r.detail}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SLIDE 3: ROSTER & SPOTLIGHTS */}
          {currentSlide.kind === "roster" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="space-y-1">
                  <div className={`font-pixel text-xs uppercase ${accentTextCls}`}>COMPETITOR SPOTLIGHT</div>
                  <h2 className="font-pixel text-2xl sm:text-4xl">
                    {snapshot.registeredCount} {snapshot.participantNoun.toUpperCase()} READY
                  </h2>
                </div>
                {extraRosterCount > 0 && (
                  <span className={`rounded-[2px] border px-3 py-1 font-mono text-xs font-bold ${pillBtnCls}`}>
                    +{extraRosterCount} more registered
                  </span>
                )}
              </div>

              {visibleRoster.length === 0 ? (
                <div className={`flex flex-col items-center gap-4 rounded-[2px] border-2 border-dashed p-12 text-center ${cardCls}`}>
                  <PlayerPxl seed={snapshot.title} size={72} mood="idle" />
                  <p className="text-xl font-semibold">Waiting for {snapshot.participantNoun} to join the lobby…</p>
                  <p className={`font-mono text-sm ${subtleCls}`}>Scan the QR on Slide 1 or open {snapshot.joinPath}</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {visibleRoster.map((p) => (
                    <div
                      key={p.id}
                      className={`flex flex-col items-center gap-2 rounded-[2px] border-2 p-4 text-center ${cardCls}`}
                    >
                      <PlayerPxl
                        seed={p.label}
                        size={52}
                        crown={p.seed === 1 || p.isChampion}
                        mood={p.isChampion ? "happy" : "idle"}
                        animate={false}
                      />
                      <div className="max-w-full truncate text-sm font-bold">{p.label}</div>
                      <div className="flex flex-wrap items-center justify-center gap-1">
                        {p.seed && (
                          <span className="rounded-[2px] border border-current/25 px-1.5 py-0.5 font-mono text-[10px]">
                            #{p.seed}
                          </span>
                        )}
                        {p.tierLabel && (
                          <span className="rounded-[2px] border border-current/25 px-1.5 py-0.5 font-pixel text-[8px] uppercase">
                            {p.tierLabel}
                          </span>
                        )}
                        {p.seatLabel && (
                          <span className="rounded-[2px] border border-current/25 px-1.5 py-0.5 font-mono text-[10px]">
                            🪑 {p.seatLabel}
                          </span>
                        )}
                      </div>
                      {p.sublabel && <div className={`max-w-full truncate text-[11px] ${subtleCls}`}>{p.sublabel}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SLIDE 4: INTERACTIVE LIVE DRAW */}
          {currentSlide.kind === "draw" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className={`font-pixel text-xs uppercase ${accentTextCls}`}>
                    LIVE RANDOM DRAW · {DRAW_MODE_TITLE[effectiveDrawMode].toUpperCase()}
                    {effectiveDrawMode === "matchups" && snapshot.drawModeLabel ? ` (${snapshot.drawModeLabel})` : ""}
                  </div>
                  <h2 className="font-pixel text-2xl sm:text-3xl">
                    {revealedCount} / {drawCards.length} REVEALED
                  </h2>
                </div>

                {/* Draw Mode Tabs + Rehearsal Toggle */}
                <div className="flex flex-wrap items-center gap-2">
                  {drawModes.length > 1 && (
                    <div className="flex items-center gap-1" role="group" aria-label="Draw mode">
                      {drawModes.map((m) => (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={effectiveDrawMode === m}
                          onClick={() => {
                            clearSpinTimer();
                            setSpinningCard(null);
                            setActiveCard(null);
                            setDrawError(null);
                            setDrawMode(m);
                          }}
                          className={`min-h-9 rounded-[2px] border-2 px-2.5 py-1 text-xs font-semibold capitalize pointer-coarse:min-h-11 ${focusCls} ${
                            effectiveDrawMode === m ? primaryBtnCls : pillBtnCls
                          }`}
                        >
                          {m === "matchups" ? "⚔ Matchups" : m === "seats" ? "🪑 Seats" : "✨ Spotlight"}
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    aria-pressed={rehearsalMode}
                    onClick={toggleRehearsalMode}
                    className={`min-h-9 rounded-[2px] border-2 px-2.5 py-1 text-xs font-semibold pointer-coarse:min-h-11 ${focusCls} ${
                      rehearsalMode ? "border-[#b45309] bg-amber text-[#13162b]" : pillBtnCls
                    }`}
                  >
                    {rehearsalMode ? "● Rehearsal ON" : "Rehearsal"}
                  </button>
                </div>
              </div>

              {drawError && (
                <div
                  role="alert"
                  className="rounded-[2px] border-2 border-[#be123c] bg-[#be123c] px-4 py-2 text-xs font-semibold text-white"
                >
                  {drawError}
                </div>
              )}

              {drawCards.length === 0 ? (
                <div className={`rounded-[2px] border-2 border-dashed p-10 text-center ${cardCls}`}>
                  <p className="text-lg font-semibold">Add participants to run the live stage draw.</p>
                </div>
              ) : (
                <>
                  {/* Center Animated Reveal Spotlight */}
                  <div className={`rounded-[2px] border-2 p-6 text-center sm:p-8 ${cardCls}`}>
                    {spinningCard ? (
                      <div className="space-y-4">
                        <div className={`font-pixel text-[10px] uppercase tracking-widest ${accentTextCls}`}>
                          {spinningCard.badge} · DRAWING…
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-5">
                          <div
                            className={`max-w-full min-w-[200px] break-words rounded-[2px] border-2 px-6 py-4 font-pixel text-xl sm:text-3xl ${spinBorderCls}`}
                          >
                            {spinningCard.leftText}
                          </div>
                          {spinningCard.rightText && (
                            <>
                              <span className={`font-pixel text-lg ${subtleCls}`}>
                                {effectiveDrawMode === "seats" ? "→" : "VS"}
                              </span>
                              <div
                                className={`max-w-full min-w-[200px] break-words rounded-[2px] border-2 px-6 py-4 font-pixel text-xl sm:text-3xl ${spinBorderCls}`}
                              >
                                {spinningCard.rightText}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    ) : activeCard ? (
                      <div className="space-y-4">
                        <div className={`font-pixel text-[10px] uppercase tracking-widest ${accentTextCls}`}>
                          {activeCard.badge}
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-6">
                          <div className="flex max-w-full flex-col items-center gap-2">
                            <PlayerPxl seed={activeCard.leftLabel} size={64} mood="wow" />
                            <div className="max-w-full break-words font-pixel text-xl sm:text-3xl">
                              {activeCard.leftLabel}
                            </div>
                            {activeCard.leftMeta && (
                              <span className={`font-mono text-xs ${subtleCls}`}>{activeCard.leftMeta}</span>
                            )}
                          </div>
                          {activeCard.rightLabel && (
                            <>
                              <span className={`font-pixel text-2xl ${accentTextCls}`}>
                                {effectiveDrawMode === "seats" ? "→" : "VS"}
                              </span>
                              <div className="flex max-w-full flex-col items-center gap-2">
                                {effectiveDrawMode !== "seats" && activeCard.rightLabel !== "BYE" && (
                                  <PlayerPxl seed={activeCard.rightLabel} size={64} mood="wow" />
                                )}
                                <div className="max-w-full break-words font-pixel text-xl sm:text-3xl">
                                  {activeCard.rightLabel}
                                </div>
                                {activeCard.rightMeta && (
                                  <span className={`font-mono text-xs ${subtleCls}`}>{activeCard.rightMeta}</span>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                        {activeCard.footer && (
                          <div className={`font-mono text-xs uppercase ${subtleCls}`}>{activeCard.footer}</div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3 py-4">
                        <div className={`font-pixel text-xs uppercase ${subtleCls}`}>
                          {revealedCount >= drawCards.length
                            ? "ALL REVEALS COMPLETE!"
                            : "PRESS SPACE OR CLICK BELOW TO REVEAL"}
                        </div>
                        <div className="font-mono text-sm opacity-80">
                          {rehearsalMode
                            ? "Rehearsal mode — local preview only."
                            : !snapshot.drawLocked
                              ? "Preview draw — final pairings lock when the contest starts."
                              : canManage && effectiveDrawMode === primaryDrawMode
                                ? "Server-locked draw · organizer reveals sync & persist across refreshes."
                                : "Server-locked draw · local interactive preview."}
                        </div>
                      </div>
                    )}

                    {/* Action Row */}
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        disabled={Boolean(spinningCard) || revealSaving || revealedCount >= drawCards.length}
                        onClick={revealNextCard}
                        className={`min-h-11 rounded-[2px] border-2 px-6 py-2.5 font-pixel text-xs font-bold transition-opacity disabled:cursor-not-allowed disabled:opacity-45 ${primaryBtnCls} ${focusCls}`}
                      >
                        {revealedCount >= drawCards.length
                          ? "✔ ALL REVEALED"
                          : `🎲 REVEAL #${revealedCount + 1} (SPACE)`}
                      </button>

                      {revealedCount < drawCards.length && (
                        <button
                          type="button"
                          disabled={Boolean(spinningCard) || revealSaving}
                          onClick={() => {
                            clearSpinTimer();
                            setSpinningCard(null);
                            setActiveCard(drawCards[drawCards.length - 1] ?? null);
                            persistReveal(drawCards.length);
                            if (soundOn) playStageTone("fanfare");
                          }}
                          className={`min-h-11 rounded-[2px] border-2 px-4 py-2 font-mono text-xs font-bold disabled:cursor-not-allowed disabled:opacity-45 ${pillBtnCls} ${focusCls}`}
                        >
                          Reveal All
                        </button>
                      )}

                      {revealedCount > 0 && (
                        <button
                          type="button"
                          disabled={Boolean(spinningCard) || revealSaving}
                          onClick={() => {
                            clearSpinTimer();
                            setSpinningCard(null);
                            setActiveCard(null);
                            persistReveal(0);
                          }}
                          className={`min-h-11 rounded-[2px] border-2 px-4 py-2 font-mono text-xs font-bold disabled:cursor-not-allowed disabled:opacity-45 ${pillBtnCls} ${focusCls}`}
                        >
                          ↺ Reset Reveal
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Revealed Cards Grid */}
                  {revealedCards.length > 0 && (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {revealedCards.map((c) => (
                        <div
                          key={c.id}
                          className={`rounded-[2px] border-2 px-4 py-3 ${cardCls} ${
                            activeCard?.id === c.id ? highlightRingCls : ""
                          }`}
                        >
                          <div className={`font-pixel text-[8px] uppercase ${subtleCls}`}>{c.badge}</div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-sm font-bold">
                            <span className="truncate">{c.leftLabel}</span>
                            {c.rightLabel && (
                              <>
                                <span className={`shrink-0 font-mono text-xs ${accentTextCls}`}>
                                  {effectiveDrawMode === "seats" ? "→" : "vs"}
                                </span>
                                <span className="truncate">{c.rightLabel}</span>
                              </>
                            )}
                          </div>
                          {(c.leftMeta || c.rightMeta) && (
                            <div className={`mt-1 flex items-center justify-between gap-2 font-mono text-[11px] ${subtleCls}`}>
                              <span className="truncate">{c.leftMeta ?? ""}</span>
                              <span className="truncate">{c.rightMeta ?? ""}</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* CUSTOM ORGANIZER SLIDE */}
          {currentSlide.kind === "custom" && (() => {
            const imgUrl = currentSlide.slide.imageUrl;
            const imgBroken = Boolean(imgUrl && failedImages[imgUrl]);
            const showImage = Boolean(imgUrl && !imgBroken);
            return (
              <div
                className={`grid items-center gap-8 rounded-[2px] border-2 p-8 sm:p-10 ${cardCls} ${
                  showImage ? "lg:grid-cols-[1.15fr_0.85fr]" : ""
                }`}
              >
                <div className="min-w-0 space-y-4">
                  {currentSlide.slide.badge && (
                    <span
                      className={`inline-block rounded-[2px] border-2 border-current/30 px-2.5 py-0.5 font-pixel text-[10px] uppercase ${accentTextCls}`}
                    >
                      {currentSlide.slide.badge}
                    </span>
                  )}
                  <h2 className="max-w-full break-words font-pixel text-2xl leading-snug sm:text-4xl">
                    {currentSlide.slide.title}
                  </h2>
                  {currentSlide.slide.subtitle && (
                    <p className={`text-lg font-medium ${subtleCls}`}>{currentSlide.slide.subtitle}</p>
                  )}
                  <div className="space-y-2.5 pt-2 text-lg leading-relaxed sm:text-xl">
                    {parseStageBodyBlocks(currentSlide.slide.body).map((block, idx) =>
                      block.type === "heading" ? (
                        <h3 key={idx} className={`pt-2 font-pixel text-base sm:text-lg ${accentTextCls}`}>
                          {block.text}
                        </h3>
                      ) : block.type === "bullet" ? (
                        <div key={idx} className="flex items-start gap-3">
                          <span className={`mt-1 font-bold ${accentTextCls}`}>▸</span>
                          <span className="min-w-0 break-words">{block.text}</span>
                        </div>
                      ) : (
                        <p key={idx} className="break-words">
                          {block.text}
                        </p>
                      ),
                    )}
                  </div>
                  {imgBroken && canManage && (
                    <p className={`pt-2 font-mono text-xs ${subtleCls}`}>
                      (Organizer note: slide image could not be loaded — check the image URL in Slides &amp; Draw.)
                    </p>
                  )}
                </div>
                {showImage && imgUrl && (
                  <div className="flex items-center justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imgUrl}
                      alt={currentSlide.slide.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      onError={() => setFailedImages((prev) => ({ ...prev, [imgUrl]: true }))}
                      className="max-h-[420px] w-full rounded-[2px] border-2 border-current/20 object-contain"
                    />
                  </div>
                )}
              </div>
            );
          })()}

          {/* FINAL SLIDE: PODIUM OR JUMP TO LIVE ACTION */}
          {currentSlide.kind === "action" && (
            <div className="space-y-8 text-center">
              {snapshot.podium.length > 0 && isFinishedStatus ? (
                <>
                  <div className="space-y-2">
                    <div className={`font-pixel text-xs uppercase ${accentTextCls}`}>CONTEST COMPLETE</div>
                    <h2 className="font-pixel text-3xl sm:text-5xl">🏆 CHAMPIONS PODIUM</h2>
                  </div>
                  <div className="grid gap-5 sm:grid-cols-3">
                    {snapshot.podium.map((entry) => (
                      <div
                        key={`${entry.rank}-${entry.label}`}
                        className={`flex flex-col items-center gap-3 rounded-[2px] border-2 p-6 ${cardCls} ${
                          entry.rank === 1 ? highlightRingCls : ""
                        }`}
                      >
                        <div className="font-pixel text-lg">
                          {entry.rank === 1 ? "🥇 1ST" : entry.rank === 2 ? "🥈 2ND" : "🥉 3RD"}
                        </div>
                        <PlayerPxl seed={entry.label} size={76} crown={entry.rank === 1} mood="happy" />
                        <div className="max-w-full break-words font-pixel text-lg sm:text-xl">{entry.label}</div>
                        {entry.metric && <div className={`font-mono text-sm ${subtleCls}`}>{entry.metric}</div>}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="space-y-4 py-6">
                  <div className="flex justify-center">
                    <PlayerPxl seed={snapshot.title} size={84} mood="wow" />
                  </div>
                  <div className={`font-pixel text-xs uppercase ${accentTextCls}`}>GOOD LUCK &amp; HAVE FUN!</div>
                  <h2 className="max-w-full break-words font-pixel text-3xl sm:text-5xl">{snapshot.title}</h2>
                  <p className={`mx-auto max-w-xl text-lg ${subtleCls}`}>
                    Jump straight into the live scoreboard, bracket, or closing ceremony view.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-4">
                <Link
                  href={snapshot.liveActionUrl}
                  className={`inline-flex min-h-12 items-center rounded-[2px] border-2 px-7 py-3 font-pixel text-xs font-bold ${primaryBtnCls} ${focusCls}`}
                >
                  ▶ {snapshot.liveActionLabel}
                </Link>
                {snapshot.secondaryActionUrl && snapshot.secondaryActionLabel && (
                  <Link
                    href={snapshot.secondaryActionUrl}
                    className={`inline-flex min-h-12 items-center rounded-[2px] border-2 px-6 py-3 font-mono text-sm font-bold ${pillBtnCls} ${focusCls}`}
                  >
                    {snapshot.secondaryActionLabel} →
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Keyboard Hints & Prev/Next Bar */}
      <footer className={`flex shrink-0 items-center justify-between gap-3 border-t-2 px-4 py-2.5 ${barCls}`}>
        <button
          type="button"
          onClick={goPrev}
          disabled={safeSlideIdx === 0}
          className={`min-h-10 rounded-[2px] border-2 px-4 py-1.5 font-mono text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-11 ${pillBtnCls} ${focusCls}`}
        >
          ← Prev
        </button>

        <div className="flex flex-col items-center gap-1 text-center">
          <div className="font-mono text-xs font-semibold tabular-nums">
            Slide {safeSlideIdx + 1} / {deck.length} · {currentSlide.navLabel}
          </div>
          <div className={`hidden font-mono text-[11px] sm:block ${subtleCls}`}>
            Keys: ←/→ Navigate · Space Next/Reveal · F Fullscreen · T Light/Dark · M Sound
          </div>
        </div>

        <button
          type="button"
          onClick={goNext}
          disabled={safeSlideIdx >= deck.length - 1}
          className={`min-h-10 rounded-[2px] border-2 px-4 py-1.5 font-mono text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-11 ${primaryBtnCls} ${focusCls}`}
        >
          Next →
        </button>
      </footer>

      {/* Organizer Slides & Draw Drawer */}
      {drawerOpen && canManage && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60"
          role="dialog"
          aria-modal="true"
          aria-label="Organizer Stage Deck Editor"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className="flex h-full w-full max-w-lg flex-col overflow-hidden border-l-2 border-line bg-surface text-ink shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b-2 border-line bg-panel px-4 py-3">
              <div>
                <h2 className="font-pixel text-xs text-title">STAGE DECK &amp; DRAW CONTROLS</h2>
                <p className="text-xs text-ink/70">Add custom hype/info slides or manage the live draw.</p>
              </div>
              <button
                ref={drawerCloseBtnRef}
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="btn btn-ghost min-h-9 text-xs pointer-coarse:min-h-11"
              >
                ✕ Close
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              {statusMsg && (
                <div
                  role={statusMsg.kind === "err" ? "alert" : "status"}
                  className={`rounded-[2px] border-2 px-3 py-2 text-xs font-semibold ${
                    statusMsg.kind === "ok"
                      ? "border-phosphor bg-phosphor/15 text-title"
                      : "border-signal bg-signal/15 text-[#991b1b] dark:text-[#ff8fa3]"
                  }`}
                >
                  {statusMsg.text}
                </div>
              )}

              {/* Draw Seed & Rehearsal Controls */}
              <div className="space-y-2.5 rounded-[2px] border-2 border-line-soft bg-subtle p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-pixel text-[10px] text-title">LIVE DRAW CONTROLS</span>
                  <span className="font-mono text-[11px] text-ink/70">
                    Seed: {snapshot.drawSeed.slice(0, 10)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={rehearsalMode}
                    onClick={toggleRehearsalMode}
                    className={`btn min-h-9 text-xs pointer-coarse:min-h-11 ${
                      rehearsalMode ? "border-[#b45309] bg-amber text-[#13162b]" : "btn-ghost"
                    }`}
                  >
                    {rehearsalMode ? "Exit Rehearsal Mode" : "Start Rehearsal / Dry Run"}
                  </button>
                  {!snapshot.drawLocked && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleRerollSeed}
                      className="btn btn-ghost min-h-9 text-xs pointer-coarse:min-h-11"
                    >
                      🎲 Reroll Preview Seed
                    </button>
                  )}
                </div>
                <p className="text-xs text-ink/70">
                  Live reveals save automatically so refreshing the projector keeps revealed cards open.
                </p>
              </div>

              {/* Quick Templates */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-pixel text-[10px] text-title">
                    CUSTOM SLIDES ({draftSlides.length}/{MAX_CUSTOM_SLIDES})
                  </span>
                  <button
                    type="button"
                    disabled={draftSlides.length >= MAX_CUSTOM_SLIDES}
                    onClick={() => addSlideFromTemplate()}
                    className="btn min-h-9 text-xs pointer-coarse:min-h-11"
                  >
                    + Blank Slide
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SLIDE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      disabled={draftSlides.length >= MAX_CUSTOM_SLIDES}
                      onClick={() => addSlideFromTemplate(tpl.slide)}
                      className="min-h-9 rounded-[2px] border border-line-soft bg-subtle px-2.5 py-1 text-xs font-medium text-ink hover:bg-panel focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-45 pointer-coarse:min-h-11"
                    >
                      + {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom Slide List */}
              {draftSlides.length === 0 ? (
                <p className="rounded-[2px] border border-dashed border-line-soft p-4 text-center text-xs text-ink/70">
                  No custom slides yet. Auto-generated Welcome, Rules, Roster, Live Draw, and Action slides are always ready.
                </p>
              ) : (
                <div className="space-y-3">
                  {draftSlides.map((s, idx) => (
                    <div key={s.id} className="space-y-2 rounded-[2px] border-2 border-line-soft bg-panel p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-title">Slide #{idx + 1}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveDraftSlide(idx, -1)}
                            aria-label={`Move slide ${idx + 1} up`}
                            title="Move up"
                            className="min-h-9 min-w-9 rounded border border-line-soft bg-surface px-2 py-1 text-xs text-ink hover:bg-subtle focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-40 pointer-coarse:min-h-11"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={idx === draftSlides.length - 1}
                            onClick={() => moveDraftSlide(idx, 1)}
                            aria-label={`Move slide ${idx + 1} down`}
                            title="Move down"
                            className="min-h-9 min-w-9 rounded border border-line-soft bg-surface px-2 py-1 text-xs text-ink hover:bg-subtle focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-40 pointer-coarse:min-h-11"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDraftSlide(idx)}
                            aria-label={`Delete slide ${idx + 1}`}
                            title="Delete slide"
                            className="min-h-9 min-w-9 rounded border border-signal/50 bg-surface px-2 py-1 text-xs font-bold text-[#991b1b] hover:bg-signal/15 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber dark:text-[#ff8fa3] pointer-coarse:min-h-11"
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          aria-label={`Slide ${idx + 1} title`}
                          value={s.title}
                          maxLength={90}
                          placeholder="Slide title"
                          onChange={(e) => updateDraftSlide(idx, { title: e.target.value })}
                          className={drawerInputCls}
                        />
                        <select
                          value={s.placement}
                          aria-label={`Slide ${idx + 1} placement`}
                          onChange={(e) =>
                            updateDraftSlide(idx, {
                              placement: e.target.value as StageSlidePlacement,
                            })
                          }
                          className={drawerInputCls}
                        >
                          <option value="after_welcome">After Welcome</option>
                          <option value="after_rules">After Format &amp; Rules</option>
                          <option value="after_draw">After Live Draw</option>
                        </select>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          aria-label={`Slide ${idx + 1} badge`}
                          value={s.badge ?? ""}
                          maxLength={32}
                          placeholder="Badge (optional, e.g. ONSITE)"
                          onChange={(e) => updateDraftSlide(idx, { badge: e.target.value })}
                          className={drawerInputCls}
                        />
                        <input
                          type="text"
                          aria-label={`Slide ${idx + 1} subtitle`}
                          value={s.subtitle ?? ""}
                          maxLength={140}
                          placeholder="Subtitle (optional)"
                          onChange={(e) => updateDraftSlide(idx, { subtitle: e.target.value })}
                          className={drawerInputCls}
                        />
                      </div>

                      <textarea
                        rows={3}
                        aria-label={`Slide ${idx + 1} content`}
                        value={s.body}
                        maxLength={1200}
                        placeholder="Use '- ' for bullets or plain paragraphs"
                        onChange={(e) => updateDraftSlide(idx, { body: e.target.value })}
                        className={drawerInputCls}
                      />

                      <input
                        type="url"
                        aria-label={`Slide ${idx + 1} image URL`}
                        value={s.imageUrl ?? ""}
                        maxLength={500}
                        placeholder="Optional public https:// image URL"
                        onChange={(e) => updateDraftSlide(idx, { imageUrl: e.target.value })}
                        className={drawerInputCls}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t-2 border-line bg-panel px-4 py-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="btn btn-ghost min-h-9 text-xs pointer-coarse:min-h-11"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveSlides}
                className="btn min-h-9 text-xs pointer-coarse:min-h-11"
              >
                {saving ? "Saving…" : "Save Custom Slides"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
