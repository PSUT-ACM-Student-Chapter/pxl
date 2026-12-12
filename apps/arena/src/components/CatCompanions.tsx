"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  CAT_IDS,
  CAT_OUTFIT_IDS,
  CAT_OUTFITS,
  CATS,
  CATS_DISABLED_KEY,
  CATS_PREF_EVENT,
  CATS_SUMMON_EVENT,
  CATS_WARDROBE_EVENT,
  CATS_WARDROBE_KEY,
  isCatId,
  IDLE_TRIGGER_MS,
  INITIAL_RANDOM_MAX_MS,
  INITIAL_RANDOM_MIN_MS,
  MESSAGE_KIND_META,
  PET_LINES,
  RANDOM_MAX_MS,
  RANDOM_MIN_MS,
  pickArenaActivity,
  pickArenaCatTip,
  pickDisablePrompt,
  pickRandomCat,
  pickRandomOutfit,
  pickThemeReaction,
  type ArenaPlayActivity,
  type CatId,
  type CatOutfit,
  type CatPose,
  type CatTip,
} from "@/lib/cats";
import { resolveWardrobeOutfit } from "@/lib/cat-shop";
import { CatFace, CatSprite, CatToy } from "./CatSprite";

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
          <CatSprite cat="luna" pose="sit" size={64} decorative />
          <CatSprite cat="whiskers" pose="sit" size={64} decorative />
          <CatSprite cat="socks" pose="sleep" size={64} decorative />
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
  friendOutfit?: CatOutfit;
  activity: ArenaPlayActivity;
  /** When true, show only the cute close-up kitty face peeking in the tip card! */
  faceOnly: boolean;
  /** Occasional extra-big cameo visit so the cat is extra visible & playful. */
  big: boolean;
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

const SPRITE_SIZE = 64;
const BIG_SPRITE_SIZE = 82;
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
      if (cur.faceOnly || prefersReducedMotion()) return null;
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

      const activity = pickArenaActivity(cat);
      const friendOutfit = activity.friend ? pickRandomOutfit(0.5) : undefined;
      const faceOnly = reason !== "idle" && (reason === "theme" || Math.random() < 0.42);
      const big = !faceOnly && vw >= 640 && (Boolean(outfit) ? Math.random() < 0.4 : Math.random() < 0.25);
      const spriteSize = big ? BIG_SPRITE_SIZE : SPRITE_SIZE;
      const reduced = prefersReducedMotion() || Boolean(override?.instant) || faceOnly;
      const fromLeft = Math.random() < 0.5;
      const dir: 1 | -1 = fromLeft ? 1 : -1;
      const groupWidth = activity.friend && !faceOnly ? spriteSize + 96 : spriteSize + 36;
      const margin = Math.min(120, Math.max(40, vw * 0.12));
      const maxX = Math.max(16, vw - groupWidth - 16);
      const targetX = reduced
        ? Math.max(16, vw - spriteSize - 32)
        : Math.min(maxX, Math.round(margin + Math.random() * Math.max(40, maxX - margin)));
      const startX = reduced ? targetX : fromLeft ? -groupWidth - 8 : vw + 8;

      visitSeqRef.current += 1;
      setActive({
        visitId: visitSeqRef.current,
        cat,
        outfit,
        friendOutfit,
        activity,
        faceOnly,
        big,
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
        const groupWidth = (cur.big ? BIG_SPRITE_SIZE : SPRITE_SIZE) + (cur.activity.friend ? 96 : 36);
        const gone = cur.dir === 1 ? nextX > vw + 16 : nextX < -groupWidth - 16;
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
  const friendProfile = active?.activity.friend ? CATS[active.activity.friend] : null;
  const isWalking = active?.phase === "entering" || active?.phase === "leaving";
  const pose: CatPose = active
    ? active.petted
      ? "happy"
      : isWalking
        ? active.walkFrame === 0
          ? "walk1"
          : "walk2"
        : active.phase === "sleeping"
          ? "sleep"
          : "play"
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
          {/* Auto tip speech bubble (with peeking CatFace when faceOnly is true) */}
          {active.showBubble && (
            <div
              style={{ left: bubbleLeft, width: bubbleWidth }}
              className={`cat-bubble pointer-events-auto absolute border-2 border-line bg-panel p-2.5 text-xs text-ink shadow-[3px_3px_0_0_var(--color-shadow)] ${
                active.faceOnly ? "bottom-3" : active.big ? "bottom-[84px]" : "bottom-[70px]"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span
                    className="inline-flex items-center gap-1 border border-line px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-white"
                    style={{ backgroundColor: profile.accent }}
                  >
                    🐾 {profile.name}
                    {!active.faceOnly && friendProfile ? ` & ${friendProfile.name}` : ""}
                  </span>
                  <span className="border border-line/40 bg-surface px-1 py-0.5 font-mono text-[9px] font-semibold text-ink/80">
                    {MESSAGE_KIND_META[active.tip.kind].icon} {MESSAGE_KIND_META[active.tip.kind].label}
                  </span>
                </span>
                <div className="flex shrink-0 items-center gap-1">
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
              {!active.faceOnly && (
                <p className="mt-1 font-mono text-[10px] italic text-ink/65">{active.activity.caption}</p>
              )}
              <div className={active.faceOnly ? "mt-2 flex items-start gap-2.5" : ""}>
                {active.faceOnly && (
                  <button
                    type="button"
                    onClick={handlePet}
                    className="shrink-0 cursor-pointer border-2 border-line/40 bg-surface p-1.5 transition-transform hover:-translate-y-0.5 hover:border-line focus-visible:outline-2 focus-visible:outline-amber"
                    aria-label={`Pet ${profile.name}`}
                    title={`Click to pet ${profile.name}!`}
                  >
                    <CatFace cat={active.cat} happy={active.petted} outfit={active.outfit} size={62} decorative />
                  </button>
                )}
                <div className="min-w-0 flex-1">
                  {active.petMessage && (
                    <p className="mt-1 font-mono text-[11px] font-semibold text-acm-dark">
                      ♥ {active.petMessage}
                    </p>
                  )}
                  <p className="mt-1 leading-relaxed text-ink/90">{active.tip.text}</p>
                </div>
              </div>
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

          {/* Full-body roaming pixel cat + playful toy / friend playdate */}
          {!active.faceOnly && (
            <button
              type="button"
              onClick={handlePet}
              style={{ transform: `translateX(${Math.round(active.x)}px)` }}
              className="pointer-events-auto inline-flex cursor-pointer items-end gap-1.5 p-1 focus-visible:outline-2 focus-visible:outline-amber"
              aria-label={`Pet ${profile.name}${friendProfile ? ` and ${friendProfile.name}` : ""} (${profile.tagline})`}
              title={`Click to pet ${profile.name} or get a tip`}
            >
              <span className={pose === "play" ? "cat-play-hop" : ""}>
                <CatSprite
                  cat={active.cat}
                  pose={pose}
                  outfit={active.outfit}
                  size={active.big ? BIG_SPRITE_SIZE : SPRITE_SIZE}
                  flip={active.dir === -1 && isWalking}
                  decorative
                />
              </span>
              {!isWalking && (
                <span className="mb-1">
                  <CatToy toy={active.activity.toy} size={active.big ? 28 : 24} />
                </span>
              )}
              {active.activity.friend && (
                <span className={pose === "play" ? "cat-play-hop-alt" : ""}>
                  <CatSprite
                    cat={active.activity.friend}
                    pose={pose}
                    outfit={active.friendOutfit}
                    size={active.big ? 68 : 56}
                    flip={isWalking ? active.dir === -1 : true}
                    decorative
                  />
                </span>
              )}
            </button>
          )}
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
                <CatSprite cat={id} pose={isHappy ? "happy" : "sit"} outfit={PERCH_OUTFITS[id]} size={52} decorative />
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
  socks: "bowtie",
  mocha: "crown",
  nova: "halo",
};

interface StoredWardrobeState {
  wardrobe: Record<string, string>;
  unlockedCats: CatId[];
}

const DEFAULT_WARDROBE_RAW = "";

function subscribeWardrobe(cb: () => void) {
  window.addEventListener(CATS_WARDROBE_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(CATS_WARDROBE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

function readWardrobeRaw(): string {
  try {
    return localStorage.getItem(CATS_WARDROBE_KEY) ?? DEFAULT_WARDROBE_RAW;
  } catch {
    return DEFAULT_WARDROBE_RAW;
  }
}

function useCatWardrobe(): StoredWardrobeState {
  const raw = useSyncExternalStore(subscribeWardrobe, readWardrobeRaw, () => DEFAULT_WARDROBE_RAW);
  return useMemo(() => {
    if (!raw) return { wardrobe: {}, unlockedCats: [...CAT_IDS] };
    try {
      const parsed = JSON.parse(raw) as { wardrobe?: Record<string, string>; unlockedCats?: unknown[] };
      const unlocked = Array.isArray(parsed.unlockedCats) ? parsed.unlockedCats.filter(isCatId) : [];
      return {
        wardrobe: parsed.wardrobe && typeof parsed.wardrobe === "object" ? parsed.wardrobe : {},
        unlockedCats: unlocked.length >= CAT_IDS.length ? unlocked : [...CAT_IDS],
      };
    } catch {
      return { wardrobe: {}, unlockedCats: [...CAT_IDS] };
    }
  }, [raw]);
}

export function CatCrewPerch() {
  const { hydrated, enabled } = useCatsPreference();
  const { wardrobe, unlockedCats } = useCatWardrobe();
  const [petted, setPetted] = useState<CatId | null>(null);
  const [outfits, setOutfits] = useState<Record<CatId, CatOutfit | undefined>>(PERCH_OUTFITS);
  const petTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
  }, []);

  // Randomly swap one kitty's outfit every ~14s (only for cats set to Auto-swap in wardrobe).
  useEffect(() => {
    if (!hydrated || !enabled) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const autoCats = unlockedCats.filter((id) => resolveWardrobeOutfit(wardrobe, id).mode === "random");
      if (autoCats.length === 0) return;
      const cat = autoCats[Math.floor(Math.random() * autoCats.length)];
      setOutfits((prev) => {
        const cur = prev[cat];
        const choices: (CatOutfit | undefined)[] = [...CAT_OUTFIT_IDS, undefined].filter((o) => o !== cur);
        return { ...prev, [cat]: choices[Math.floor(Math.random() * choices.length)] };
      });
    }, 14_000);
    return () => window.clearInterval(timer);
  }, [enabled, hydrated, unlockedCats, wardrobe]);

  if (!hydrated || !enabled) return null;

  return (
    <div className="flex flex-wrap items-end justify-center gap-3 pt-1" aria-label="PXL's cat friends">
      {unlockedCats.map((id) => {
        const c = CATS[id];
        const pref = resolveWardrobeOutfit(wardrobe, id);
        const shownOutfit = pref.mode === "fixed" ? pref.outfit : pref.mode === "none" ? undefined : outfits[id];
        return (
          <button
            key={id}
            type="button"
            onClick={() => {
              setPetted(id);
              if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
              petTimerRef.current = window.setTimeout(() => setPetted((cur) => (cur === id ? null : cur)), 1400);
              if (pref.mode === "random") {
                setOutfits((prev) => {
                  const cur = prev[id];
                  const choices: (CatOutfit | undefined)[] = [...CAT_OUTFIT_IDS, undefined].filter((o) => o !== cur);
                  return { ...prev, [id]: choices[Math.floor(Math.random() * choices.length)] };
                });
              }
              summonCat(id);
            }}
            className="group flex flex-col items-center gap-0.5 transition-transform hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-amber"
            title={`${c.name} (${c.tagline}) — click to say hi!`}
          >
            <CatSprite cat={id} pose={petted === id ? "happy" : "sit"} outfit={shownOutfit} size={58} decorative />
            <span className="font-mono text-[10px] font-semibold text-ink/65 group-hover:text-ink">{c.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Trainer-chosen Lecture Friend cat greeting and cheering students on an Arena lecture page. */
export function LectureFriendCat({
  cat,
  finished,
  solvedCount,
  totalProblems,
}: {
  cat: CatId;
  finished: boolean;
  solvedCount: number;
  totalProblems: number;
}) {
  const { hydrated, enabled } = useCatsPreference();
  const { wardrobe } = useCatWardrobe();
  const [petted, setPetted] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  if (!hydrated || !enabled) return null;

  const profile = CATS[cat];
  const pref = resolveWardrobeOutfit(wardrobe, cat);
  const outfit = pref.mode === "fixed" ? pref.outfit : pref.mode === "none" ? undefined : PERCH_OUTFITS[cat];

  const line = petted
    ? `♥ ${PET_LINES[cat][0]}`
    : finished
      ? `${profile.name} is so proud — you finished this lecture! Time to flex those skills!`
      : totalProblems > 0 && solvedCount === totalProblems
        ? `ALL ${totalProblems} lecture problems solved! ${profile.name} is doing celebratory zoomies!`
        : totalProblems > 0 && solvedCount > 0
          ? `${solvedCount}/${totalProblems} problems down! ${profile.name} is cheering you on for the rest!`
          : `${profile.name} is your trainer's Lecture Friend today — click to pet for good luck!`;

  return (
    <div className="flex flex-wrap items-center gap-3 border-2 border-line bg-surface px-3 py-2 shadow-[2px_2px_0_0_var(--color-shadow)]">
      <button
        type="button"
        onClick={() => {
          setPetted(true);
          if (timerRef.current) window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(() => setPetted(false), 2200);
        }}
        className="shrink-0 cursor-pointer transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-amber"
        title={`Pet ${profile.name}`}
        aria-label={`Pet ${profile.name}, this lecture's cat friend`}
      >
        <CatSprite cat={cat} pose={petted || finished ? "happy" : "sit"} outfit={outfit} size={56} decorative />
      </button>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-pixel text-[9px]" style={{ color: profile.accent }}>
            {profile.name.toUpperCase()}
          </span>
          <span className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink/75">
            🐾 LECTURE FRIEND
          </span>
        </div>
        <p className="font-mono text-xs text-ink/85">{line}</p>
      </div>
    </div>
  );
}

/** Playful cat hanging out with a toy next to PXL in empty states across the Arena. */
export function EmptyStateCat({ mood = "idle" }: { mood?: "idle" | "happy" | "sleep" }) {
  const { hydrated, enabled } = useCatsPreference();
  const [petted, setPetted] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  if (!hydrated || !enabled) return null;

  const cat: CatId = mood === "sleep" ? "socks" : mood === "happy" ? "luna" : "whiskers";
  const toy = mood === "sleep" ? "box" : mood === "happy" ? "yarn" : "mouse";
  const pose: CatPose = petted ? "happy" : mood === "sleep" ? "sleep" : "play";

  return (
    <button
      type="button"
      onClick={() => {
        setPetted(true);
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setPetted(false), 1400);
        summonCat(cat);
      }}
      className="inline-flex cursor-pointer items-end gap-1 focus-visible:outline-2 focus-visible:outline-amber"
      title={`${CATS[cat].name} is keeping PXL company — click to pet!`}
      aria-label={`Pet ${CATS[cat].name}`}
    >
      <span className={pose === "play" ? "cat-play-hop" : ""}>
        <CatSprite cat={cat} pose={pose} outfit={PERCH_OUTFITS[cat]} size={56} decorative />
      </span>
      <span className="mb-0.5">
        <CatToy toy={toy} size={22} />
      </span>
    </button>
  );
}
