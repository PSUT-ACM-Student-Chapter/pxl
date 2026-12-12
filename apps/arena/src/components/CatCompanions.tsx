"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CAT_IDS,
  CAT_OUTFITS,
  CATS,
  CATS_DISABLED_KEY,
  CATS_PREF_EVENT,
  CATS_SUMMON_EVENT,
  IDLE_TRIGGER_MS,
  INITIAL_RANDOM_MAX_MS,
  INITIAL_RANDOM_MIN_MS,
  MESSAGE_KIND_META,
  PET_LINES,
  RANDOM_MAX_MS,
  RANDOM_MIN_MS,
  pickArenaCatTip,
  pickDisablePrompt,
  pickRandomCat,
  pickRandomOutfit,
  pickThemeReaction,
  type CatId,
  type CatOutfit,
  type CatPose,
  type CatTip,
} from "@/lib/cats";
import { CatSprite } from "./CatSprite";

function readDisabled(): boolean {
  try {
    return window.localStorage.getItem(CATS_DISABLED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDisabled(disabled: boolean) {
  try {
    if (disabled) window.localStorage.setItem(CATS_DISABLED_KEY, "1");
    else window.localStorage.removeItem(CATS_DISABLED_KEY);
  } catch {
    // Ignore storage errors (private mode / quota).
  }
  document.dispatchEvent(new Event(CATS_PREF_EVENT));
}

function subscribeCatsPref(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === CATS_DISABLED_KEY) onChange();
  };
  document.addEventListener(CATS_PREF_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    document.removeEventListener(CATS_PREF_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Reactive cats preference synced across tabs and SSR-safe. */
export function useCatsPreference() {
  const snapshot = useSyncExternalStore<"ssr" | "on" | "off">(
    subscribeCatsPref,
    () => (readDisabled() ? "off" : "on"),
    () => "ssr",
  );
  const setDisabled = useCallback((next: boolean) => writeDisabled(next), []);
  return { hydrated: snapshot !== "ssr", enabled: snapshot === "on", setDisabled };
}

/** Dispatch an event to summon a specific (or random) cat for a visit. */
export function summonCat(cat?: CatId) {
  document.dispatchEvent(new CustomEvent(CATS_SUMMON_EVENT, { detail: { cat } }));
}

function hasBlockingModal(): boolean {
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Funny confirmation modal shown whenever a user tries to turn off the cats. */
export function DisableCatsModal({
  open,
  seed,
  onKeep,
  onConfirm,
}: {
  open: boolean;
  seed: number;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onKeep();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onKeep]);

  if (!open) return null;
  const prompt = pickDisablePrompt(seed);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="disable-cats-title"
      className="fixed inset-0 z-50 grid place-items-center bg-navy/65 p-4 backdrop-blur-[1px]"
      onClick={onKeep}
    >
      <div
        className="w-full max-w-md border-[3px] border-line bg-panel p-5 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-end justify-center gap-4 border-b-2 border-line/20 pb-3">
          <CatSprite cat="luna" pose="sit" size={48} decorative />
          <CatSprite cat="whiskers" pose="sit" size={48} decorative />
          <CatSprite cat="socks" pose="sleep" size={48} decorative />
        </div>
        <h2 id="disable-cats-title" className="mt-3.5 text-center font-pixel text-xs leading-relaxed tracking-wider text-title">
          {prompt.title}
        </h2>
        <p className="mt-2.5 text-center text-sm leading-relaxed text-ink/90">{prompt.body}</p>
        <p className="mt-2 text-center font-mono text-[11px] text-ink/65">
          No actual cats are harmed. You can invite them back anytime from Settings, Help, or the footer.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={onKeep}
            className="btn px-3.5 py-2 text-[10px]"
          >
            {prompt.keepLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="btn btn-danger px-3.5 py-2 text-[10px]"
          >
            {prompt.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

type WalkPhase = "entering" | "resting" | "sleeping" | "leaving";

interface ActiveCat {
  visitId: number;
  cat: CatId;
  outfit?: CatOutfit;
  reason: "idle" | "random" | "summon" | "theme";
  phase: WalkPhase;
  /** Horizontal position in px from viewport left. */
  x: number;
  /** Target horizontal stop position in px. */
  targetX: number;
  /** Walking direction: 1 = moving right, -1 = moving left. */
  dir: 1 | -1;
  walkFrame: 0 | 1;
  petted: boolean;
  petMessage: string | null;
  tip: CatTip;
  showBubble: boolean;
}

const SPRITE_SIZE = 58;
const WALK_SPEED_PX_PER_SEC = 76;

/**
 * Global roaming companion for PXL Arena: Luna, Whiskers, and Socks stroll
 * along the bottom edge after 1 minute of inactivity or on occasional random
 * pass-bys, showing off outfits, reacting to theme switches, and sharing tips,
 * praises, and jokes.
 */
export function CatCompanions() {
  const pathname = usePathname();
  const { hydrated, enabled, setDisabled } = useCatsPreference();
  const [active, setActive] = useState<ActiveCat | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);

  const activeRef = useRef<ActiveCat | null>(null);
  const visitSeqRef = useRef(0);
  const hoveredRef = useRef(false);
  const lastCatRef = useRef<CatId | undefined>(undefined);
  const lastTipRef = useRef<string | undefined>(undefined);
  const lastActivityRef = useRef<number>(0);
  const pathnameRef = useRef(pathname);
  const petTimerRef = useRef<number | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeRef.current = active;
    if (!active) hoveredRef.current = false;
  }, [active]);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const clearVisitTimers = useCallback(() => {
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    petTimerRef.current = null;
    bubbleTimerRef.current = null;
    leaveTimerRef.current = null;
  }, []);

  const sendCatHome = useCallback(() => {
    clearVisitTimers();
    hoveredRef.current = false;
    setActive((cur) => {
      if (!cur) return null;
      if (prefersReducedMotion()) return null;
      if (cur.phase === "leaving") return cur;
      return {
        ...cur,
        phase: "leaving",
        showBubble: false,
        petted: false,
        petMessage: null,
      };
    });
  }, [clearVisitTimers]);

  const spawnCat = useCallback(
    (
      reason: "idle" | "random" | "summon" | "theme",
      forcedCat?: CatId,
      override?: { outfit?: CatOutfit; tip?: CatTip; instant?: boolean },
    ) => {
      if (!enabled) return;
      if (document.hidden || hasBlockingModal()) return;
      if (activeRef.current && reason !== "summon" && reason !== "theme") return;

      clearVisitTimers();
      hoveredRef.current = false;
      const vw = window.innerWidth;
      const cat = forcedCat ?? pickRandomCat(lastCatRef.current);
      lastCatRef.current = cat;

      const outfit = override?.outfit ?? pickRandomOutfit(0.55);
      let tip: CatTip;
      if (override?.tip) {
        tip = override.tip;
      } else if (outfit && Math.random() < 0.35) {
        tip = {
          id: `outfit-${cat}-${outfit}`,
          cat,
          kind: "outfit",
          text: CAT_OUTFITS[outfit].boast(CATS[cat].name),
        };
      } else {
        tip = pickArenaCatTip(cat, pathnameRef.current, lastTipRef.current);
        lastTipRef.current = tip.id;
      }

      const reduced = prefersReducedMotion() || Boolean(override?.instant);
      const fromLeft = Math.random() < 0.5;
      const dir: 1 | -1 = fromLeft ? 1 : -1;
      const margin = Math.min(120, Math.max(48, vw * 0.14));
      const targetX = reduced
        ? Math.max(24, vw - SPRITE_SIZE - 32)
        : Math.round(margin + Math.random() * Math.max(40, vw - margin * 2 - SPRITE_SIZE));
      const startX = reduced ? targetX : fromLeft ? -SPRITE_SIZE - 8 : vw + 8;

      visitSeqRef.current += 1;
      setActive({
        visitId: visitSeqRef.current,
        cat,
        outfit,
        reason,
        phase: reduced ? "resting" : "entering",
        x: startX,
        targetX,
        dir,
        walkFrame: 0,
        petted: false,
        petMessage: null,
        tip,
        showBubble: reduced,
      });
    },
    [clearVisitTimers, enabled],
  );

  // Stop immediately when disabled.
  useEffect(() => {
    if (!enabled) {
      clearVisitTimers();
      hoveredRef.current = false;
      const t = window.setTimeout(() => setActive(null), 0);
      return () => window.clearTimeout(t);
    }
  }, [clearVisitTimers, enabled]);

  // Activity tracking (1 min idle trigger) + random pass-by scheduler + summon/theme listeners.
  useEffect(() => {
    if (!hydrated || !enabled) return;

    lastActivityRef.current = Date.now();
    let idleTimer: number | null = null;
    let randomTimer: number | null = null;
    let lastMoveStamp = 0;

    const resetIdle = () => {
      lastActivityRef.current = Date.now();
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        if (!activeRef.current) spawnCat("idle");
      }, IDLE_TRIGGER_MS);

      // If an idle cat is currently napping, gently wake them up to trot off.
      if (activeRef.current?.reason === "idle" && activeRef.current.phase === "sleeping") {
        sendCatHome();
      }
    };

    const onPointerMove = () => {
      const now = Date.now();
      if (now - lastMoveStamp < 400) return;
      lastMoveStamp = now;
      resetIdle();
    };

    const scheduleRandom = (initial: boolean) => {
      const min = initial ? INITIAL_RANDOM_MIN_MS : RANDOM_MIN_MS;
      const max = initial ? INITIAL_RANDOM_MAX_MS : RANDOM_MAX_MS;
      const delay = min + Math.random() * (max - min);
      randomTimer = window.setTimeout(() => {
        if (!activeRef.current && Date.now() - lastActivityRef.current < IDLE_TRIGGER_MS - 3000) {
          spawnCat("random");
        }
        scheduleRandom(false);
      }, delay);
    };

    const onSummon = (e: Event) => {
      const detail = (e as CustomEvent<{ cat?: CatId }>).detail;
      spawnCat("summon", detail?.cat);
    };

    const onTheme = (e: Event) => {
      const next = (e as CustomEvent<"light" | "dark" | "system">).detail;
      if (next !== "light" && next !== "dark" && next !== "system") return;
      const cat = pickRandomCat(lastCatRef.current);
      const reaction = pickThemeReaction(cat, next);
      spawnCat("theme", cat, {
        outfit: reaction.outfit,
        instant: true,
        tip: {
          id: `theme-${next}-${cat}`,
          cat,
          kind: "theme",
          text: reaction.text,
        },
      });
    };

    resetIdle();
    scheduleRandom(true);

    window.addEventListener("pointerdown", resetIdle, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("keydown", resetIdle, { passive: true });
    window.addEventListener("scroll", resetIdle, { passive: true });
    window.addEventListener("touchstart", resetIdle, { passive: true });
    document.addEventListener(CATS_SUMMON_EVENT, onSummon);
    document.addEventListener("pxl:theme", onTheme);

    return () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      if (randomTimer) window.clearTimeout(randomTimer);
      window.removeEventListener("pointerdown", resetIdle);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", resetIdle);
      window.removeEventListener("scroll", resetIdle);
      window.removeEventListener("touchstart", resetIdle);
      document.removeEventListener(CATS_SUMMON_EVENT, onSummon);
      document.removeEventListener("pxl:theme", onTheme);
      clearVisitTimers();
    };
  }, [clearVisitTimers, enabled, hydrated, sendCatHome, spawnCat]);

  // Smooth rAF walk loop whenever a cat is entering or leaving.
  const phase = active?.phase;
  const visitId = active?.visitId;
  useEffect(() => {
    if (phase !== "entering" && phase !== "leaving") return;
    let raf = 0;
    let prev = performance.now();
    let strideAcc = 0;

    const tick = (now: number) => {
      const cur = activeRef.current;
      if (!cur || (cur.phase !== "entering" && cur.phase !== "leaving")) return;

      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      strideAcc += dt;
      const flipStride = strideAcc >= 0.22;
      if (flipStride) strideAcc = 0;

      const nextX = cur.x + cur.dir * WALK_SPEED_PX_PER_SEC * dt;
      const nextFrame: 0 | 1 = flipStride ? (cur.walkFrame === 0 ? 1 : 0) : cur.walkFrame;

      if (cur.phase === "entering") {
        const arrived = cur.dir === 1 ? nextX >= cur.targetX : nextX <= cur.targetX;
        const next: ActiveCat = arrived
          ? { ...cur, x: cur.targetX, phase: "resting", showBubble: true }
          : { ...cur, x: nextX, walkFrame: nextFrame };
        activeRef.current = next;
        setActive(next);
        if (arrived) return;
      } else {
        const vw = window.innerWidth;
        const gone = cur.dir === 1 ? nextX > vw + 16 : nextX < -SPRITE_SIZE - 16;
        const next: ActiveCat | null = gone ? null : { ...cur, x: nextX, walkFrame: nextFrame };
        activeRef.current = next;
        setActive(next);
        if (gone) return;
      }

      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [phase, visitId]);

  // Once resting at the target spot, auto-hide the bubble and either nap (idle) or trot away (random/summon/theme).
  useEffect(() => {
    if (phase !== "resting") return;
    const reason = activeRef.current?.reason ?? "random";

    const scheduleAutoHide = () => {
      bubbleTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current) {
          scheduleAutoHide();
          return;
        }
        if (reason === "idle") {
          setActive((cur) => (cur ? { ...cur, showBubble: false, phase: "sleeping" } : null));
        } else {
          setActive((cur) => (cur ? { ...cur, showBubble: false } : null));
          leaveTimerRef.current = window.setTimeout(() => {
            if (!hoveredRef.current) sendCatHome();
          }, 900);
        }
      }, 9500);
    };

    scheduleAutoHide();
    return () => {
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    };
  }, [phase, visitId, sendCatHome]);

  const handlePet = () => {
    setActive((cur) => {
      if (!cur) return null;
      const lines = PET_LINES[cur.cat];
      const petMessage = lines[Math.floor(Math.random() * lines.length)] ?? lines[0];
      const nextTip = cur.showBubble
        ? pickArenaCatTip(cur.cat, pathnameRef.current, cur.tip.id)
        : cur.tip;
      lastTipRef.current = nextTip.id;
      return {
        ...cur,
        phase: "resting",
        petted: true,
        petMessage,
        tip: nextTip,
        showBubble: true,
      };
    });
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    petTimerRef.current = window.setTimeout(() => {
      setActive((cur) => (cur ? { ...cur, petted: false } : null));
    }, 1800);
  };

  const handleNextTip = () => {
    setActive((cur) => {
      if (!cur) return null;
      const nextTip = pickArenaCatTip(cur.cat, pathnameRef.current, cur.tip.id);
      lastTipRef.current = nextTip.id;
      return { ...cur, tip: nextTip, petMessage: null, showBubble: true };
    });
  };

  const openDisableModal = () => {
    setPromptSeed((s) => s + 1);
    setConfirmOpen(true);
  };

  if (!hydrated) return null;

  const profile = active ? CATS[active.cat] : null;
  const pose: CatPose = active
    ? active.petted
      ? "happy"
      : active.phase === "entering" || active.phase === "leaving"
        ? active.walkFrame === 0
          ? "walk1"
          : "walk2"
        : active.phase === "sleeping"
          ? "sleep"
          : "sit"
    : "sit";

  // Keep speech bubble inside viewport horizontally.
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const bubbleWidth = 280;
  const bubbleLeft = active
    ? Math.max(12, Math.min(vw - bubbleWidth - 12, active.x + SPRITE_SIZE / 2 - bubbleWidth / 2))
    : 12;

  return (
    <>
      {enabled && active && profile && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 bottom-16 z-30 md:bottom-1"
          onPointerEnter={() => {
            hoveredRef.current = true;
          }}
          onPointerLeave={() => {
            hoveredRef.current = false;
          }}
        >
          {/* Auto tip speech bubble */}
          {active.showBubble && (
            <div
              style={{ left: bubbleLeft, width: bubbleWidth }}
              className="cat-bubble pointer-events-auto absolute bottom-[62px] border-2 border-line bg-panel p-2.5 text-xs text-ink shadow-[3px_3px_0_0_var(--color-shadow)]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-flex items-center gap-1 border border-line px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-white"
                    style={{ backgroundColor: profile.accent }}
                  >
                    🐾 {profile.name}
                  </span>
                  <span className="border border-line/40 bg-surface px-1 py-0.5 font-mono text-[9px] font-semibold text-ink/80">
                    {MESSAGE_KIND_META[active.tip.kind].icon} {MESSAGE_KIND_META[active.tip.kind].label}
                  </span>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleNextTip}
                    className="px-1 font-mono text-[11px] text-ink/70 hover:text-acm"
                    title="Another tip"
                    aria-label="Next tip"
                  >
                    ↻
                  </button>
                  <button
                    type="button"
                    onClick={sendCatHome}
                    className="px-1 font-mono text-sm leading-none text-ink/70 hover:text-ink"
                    title="Shoo for now"
                    aria-label={`Dismiss ${profile.name}`}
                  >
                    ×
                  </button>
                </div>
              </div>
              {active.petMessage && (
                <p className="mt-1.5 font-mono text-[11px] font-semibold text-acm-dark">
                  ♥ {active.petMessage}
                </p>
              )}
              <p className="mt-1.5 leading-relaxed text-ink/90">{active.tip.text}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line/15 pt-1.5">
                {active.tip.href ? (
                  <Link
                    href={active.tip.href}
                    onClick={sendCatHome}
                    className="font-mono text-[11px] font-semibold text-acm-dark hover:underline"
                  >
                    {active.tip.hrefLabel ?? "OPEN ▶"}
                  </Link>
                ) : (
                  <span className="font-mono text-[10px] text-ink/55">Click {profile.name} to pet!</span>
                )}
                <button
                  type="button"
                  onClick={openDisableModal}
                  className="font-mono text-[10px] text-ink/60 underline hover:text-signal"
                >
                  Turn off cats
                </button>
              </div>
            </div>
          )}

          {/* Roaming pixel cat button */}
          <button
            type="button"
            onClick={handlePet}
            style={{ transform: `translateX(${Math.round(active.x)}px)` }}
            className="pointer-events-auto block cursor-pointer p-1 focus-visible:outline-2 focus-visible:outline-amber"
            aria-label={`Pet ${profile.name} (${profile.tagline})`}
            title={`Click to pet ${profile.name} or get a tip`}
          >
            <CatSprite
              cat={active.cat}
              pose={pose}
              outfit={active.outfit}
              size={SPRITE_SIZE}
              flip={active.dir === -1 && (pose === "walk1" || pose === "walk2")}
            />
          </button>
        </div>
      )}

      <DisableCatsModal
        open={confirmOpen}
        seed={promptSeed}
        onKeep={() => setConfirmOpen(false)}
        onConfirm={() => {
          setDisabled(true);
          setConfirmOpen(false);
        }}
      />
    </>
  );
}

/** Compact footer button to toggle Luna, Whiskers & Socks on/off. */
export function CatFooterButton() {
  const { hydrated, enabled, setDisabled } = useCatsPreference();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);

  if (!hydrated) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (enabled) {
            setPromptSeed((s) => s + 1);
            setConfirmOpen(true);
          } else {
            setDisabled(false);
            window.setTimeout(() => summonCat(), 120);
          }
        }}
        className="hover:text-paper hover:underline"
        title={enabled ? "Hide PXL's cat friends (Luna, Whiskers & Socks)" : "Invite Luna, Whiskers & Socks back"}
      >
        🐾 {enabled ? "Cats: on" : "Cats: off"}
      </button>
      <DisableCatsModal
        open={confirmOpen}
        seed={promptSeed}
        onKeep={() => setConfirmOpen(false)}
        onConfirm={() => {
          setDisabled(true);
          setConfirmOpen(false);
        }}
      />
    </>
  );
}

/**
 * Settings & Help panel card introducing Luna, Whiskers, and Socks, letting
 * visitors pet/summon any cat or toggle them on/off with funny confirmation.
 */
export function CatPreferenceToggle() {
  const { hydrated, enabled, setDisabled } = useCatsPreference();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);
  const [pettedCat, setPettedCat] = useState<CatId | null>(null);
  const petTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
  }, []);

  if (!hydrated) return null;

  const petCard = (id: CatId) => {
    setPettedCat(id);
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    petTimerRef.current = window.setTimeout(() => setPettedCat((cur) => (cur === id ? null : cur)), 1400);
    if (enabled) summonCat(id);
  };

  return (
    <>
      <div className="space-y-3 border-2 border-line bg-surface p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">🐾 PXL&apos;s Cat Friends (Luna, Whiskers &amp; Socks)</p>
            <p className="text-xs text-ink/75">
              {enabled
                ? "They wander across the bottom of the Arena when you're idle for a minute or on random visits, sharing tips."
                : "Currently napping in the cat lounge. Invite them back whenever you want company."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (enabled) {
                setPromptSeed((s) => s + 1);
                setConfirmOpen(true);
              } else {
                setDisabled(false);
                window.setTimeout(() => summonCat(), 120);
              }
            }}
            className="chip shrink-0"
          >
            {enabled ? "HIDE CATS" : "INVITE CATS BACK 🐾"}
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          {CAT_IDS.map((id) => {
            const c = CATS[id];
            const isHappy = pettedCat === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => petCard(id)}
                className="flex items-center gap-2.5 border-2 border-line/60 bg-panel p-2 text-left transition-transform hover:-translate-y-0.5 hover:border-line"
                title={enabled ? `Click to pet & summon ${c.name}` : `Click to pet ${c.name}`}
              >
                <CatSprite cat={id} pose={isHappy ? "happy" : "sit"} size={40} decorative />
                <div className="min-w-0">
                  <p className="font-mono text-xs font-bold" style={{ color: c.accent }}>
                    {c.name}
                  </p>
                  <p className="text-[11px] leading-snug text-ink/75">{c.tagline}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <DisableCatsModal
        open={confirmOpen}
        seed={promptSeed}
        onKeep={() => setConfirmOpen(false)}
        onConfirm={() => {
          setDisabled(true);
          setConfirmOpen(false);
        }}
      />
    </>
  );
}

/**
 * Compact trio sitting next to PXL on the Arena home hero so Luna, Whiskers,
 * and Socks visibly "exist in the Arena" alongside their best friend.
 */
const PERCH_OUTFITS: Record<CatId, CatOutfit> = {
  luna: "shades",
  whiskers: "scarf",
  socks: "crown",
};

export function CatCrewPerch() {
  const { hydrated, enabled } = useCatsPreference();
  const [petted, setPetted] = useState<CatId | null>(null);
  const petTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
  }, []);

  if (!hydrated || !enabled) return null;

  return (
    <div className="flex items-end justify-center gap-3 pt-1" aria-label="PXL's cat friends: Luna, Whiskers, and Socks">
      {CAT_IDS.map((id) => {
        const c = CATS[id];
        return (
          <button
            key={id}
            type="button"
            onClick={() => {
              setPetted(id);
              if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
              petTimerRef.current = window.setTimeout(() => setPetted((cur) => (cur === id ? null : cur)), 1400);
              summonCat(id);
            }}
            className="group flex flex-col items-center gap-0.5 transition-transform hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-amber"
            title={`${c.name} (${c.tagline}) — click to say hi!`}
          >
            <CatSprite cat={id} pose={petted === id ? "happy" : "sit"} outfit={PERCH_OUTFITS[id]} size={42} decorative />
            <span className="font-mono text-[10px] font-semibold text-ink/65 group-hover:text-ink">{c.name}</span>
          </button>
        );
      })}
    </div>
  );
}
