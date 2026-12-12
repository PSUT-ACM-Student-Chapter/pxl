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
import {
  BO_BAMBOO_LINES,
  BO_GLASSES_LINES,
  BO_PET_LINES,
  BO_PROFILE,
  BO_SECRET_UNLOCK_LINE,
  PANDA_SUMMON_EVENT,
  ammanClock,
  boCameoChance,
  pickBoArenaLine,
  pickBoVerdictLine,
  type PandaPose,
} from "@/lib/panda";
import {
  PET_BAT_BALL_EVENT,
  PET_SNACK_EVENT,
  PET_TOY_STATE_EVENT,
  markSkipDisableConfirmToday,
  matchSecretCodeBuffer,
  shouldSkipDisableConfirm,
  type ToyBroadcast,
  type VerdictKind,
} from "@/lib/pet-toys";
import { CatFace, CatSprite, CatToy, IcpcBalloonSprite } from "./CatSprite";
import { PandaFace, PandaSprite } from "./PandaSprite";
import { PetToyOverlay } from "./PetToyOverlay";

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
  const [skipToday, setSkipToday] = useState(false);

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
          No actual pets are harmed. You can invite them back anytime from Settings, Help, or the footer.
        </p>
        <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 font-mono text-[11px] text-ink/75">
          <input
            type="checkbox"
            checked={skipToday}
            onChange={(e) => setSkipToday(e.target.checked)}
            className="h-3.5 w-3.5 accent-acm"
          />
          Don&apos;t ask again today
        </label>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={() => {
              setSkipToday(false);
              onKeep();
            }}
            className="btn px-3.5 py-2 text-[10px]"
          >
            {prompt.keepLabel}
          </button>
          <button
            type="button"
            onClick={() => {
              if (skipToday) markSkipDisableConfirmToday();
              setSkipToday(false);
              onConfirm();
            }}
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
type EdgePlacement = "bottom" | "top";

interface ActiveCat {
  visitId: number;
  cat: CatId;
  /** True when the secret ICPC 2018 Beijing panda Bo is visiting instead of a cat. */
  isBo?: boolean;
  /** Which viewport edge this companion strolls along. */
  edge: EdgePlacement;
  /** Optional floating ICPC balloon (gold for Beijing 2018 unlock, green for AC). */
  balloon?: "gold" | "green";
  /** Optional signature Bo pose (1st_solve, eat_bamboo, coding, gold_medal, celebrate, tired_2am, duck_debug). */
  boPose?: PandaPose;
  /** True when actively chasing a thrown ball or cursor tool. */
  chasing?: boolean;
  /** True when laser dot is stationary for >= 2s and pet sits staring intently. */
  staring?: boolean;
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
const CHASE_SPEED_PX_PER_SEC = 215;
const MAX_CONCURRENT_COMPANIONS = 3;

declare global {
  interface Window {
    PetCompanion?: {
      celebrate: (verdict?: VerdictKind) => void;
      showTip: () => void;
      summonBo: () => void;
    };
  }
}

/**
 * Global roaming companions for PXL Arena: Luna, Whiskers, Socks (and rarely
 * Bo) stroll along the bottom or top edges after inactivity, on random
 * pass-bys, or when summoned — multiple friends can visit at once without
 * dismissing each other.
 */
export function CatCompanions() {
  const pathname = usePathname();
  const { hydrated, enabled, setDisabled } = useCatsPreference();
  const [actives, setActives] = useState<ActiveCat[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);

  const activesRef = useRef<ActiveCat[]>([]);
  const visitSeqRef = useRef(0);
  const hoveredIdsRef = useRef<Set<number>>(new Set());
  const scheduledRestRef = useRef<Set<number>>(new Set());
  const lastCatRef = useRef<CatId | undefined>(undefined);
  const lastTipRef = useRef<string | undefined>(undefined);
  const lastActivityRef = useRef<number>(0);
  const pathnameRef = useRef(pathname);
  const petTimersRef = useRef<Map<number, number>>(new Map());
  const bubbleTimersRef = useRef<Map<number, number>>(new Map());
  const leaveTimersRef = useRef<Map<number, number>>(new Map());
  const toyStateRef = useRef<ToyBroadcast>({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
  const lastBatAtRef = useRef<number>(0);
  const boClickRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const secretBufRef = useRef<string>("");

  useEffect(() => {
    activesRef.current = actives;
    const liveIds = new Set(actives.map((a) => a.visitId));
    for (const id of hoveredIdsRef.current) {
      if (!liveIds.has(id)) hoveredIdsRef.current.delete(id);
    }
    for (const id of scheduledRestRef.current) {
      if (!liveIds.has(id)) scheduledRestRef.current.delete(id);
    }
  }, [actives]);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const clearTimersFor = useCallback((visitId: number) => {
    const pt = petTimersRef.current.get(visitId);
    if (pt) window.clearTimeout(pt);
    petTimersRef.current.delete(visitId);

    const bt = bubbleTimersRef.current.get(visitId);
    if (bt) window.clearTimeout(bt);
    bubbleTimersRef.current.delete(visitId);

    const lt = leaveTimersRef.current.get(visitId);
    if (lt) window.clearTimeout(lt);
    leaveTimersRef.current.delete(visitId);

    scheduledRestRef.current.delete(visitId);
    hoveredIdsRef.current.delete(visitId);
  }, []);

  const clearAllTimers = useCallback(() => {
    for (const t of petTimersRef.current.values()) window.clearTimeout(t);
    for (const t of bubbleTimersRef.current.values()) window.clearTimeout(t);
    for (const t of leaveTimersRef.current.values()) window.clearTimeout(t);
    petTimersRef.current.clear();
    bubbleTimersRef.current.clear();
    leaveTimersRef.current.clear();
    scheduledRestRef.current.clear();
    hoveredIdsRef.current.clear();
  }, []);

  const sendOneHome = useCallback(
    (visitId: number) => {
      clearTimersFor(visitId);
      setActives((list) =>
        list.flatMap((cur) => {
          if (cur.visitId !== visitId) return [cur];
          if (cur.faceOnly || prefersReducedMotion()) return [];
          if (cur.phase === "leaving") return [cur];
          return [
            {
              ...cur,
              phase: "leaving" as const,
              showBubble: false,
              petted: false,
              petMessage: null,
            },
          ];
        }),
      );
    },
    [clearTimersFor],
  );

  const spawnCat = useCallback(
    (
      reason: "idle" | "random" | "summon" | "theme",
      forcedCat?: CatId,
      override?: { outfit?: CatOutfit; tip?: CatTip; instant?: boolean; forceBo?: boolean; forToy?: boolean },
    ) => {
      if (!enabled) return;
      if (document.hidden || (!override?.forceBo && hasBlockingModal())) return;

      const existing = activesRef.current.filter((a) => a.phase !== "leaving");
      if (existing.length >= MAX_CONCURRENT_COMPANIONS && reason !== "summon" && reason !== "theme") return;

      const vw = window.innerWidth;
      const edge: EdgePlacement = "bottom";

      const inContestPath = pathnameRef.current.startsWith("/contest-mode");
      const isBo =
        !inContestPath &&
        (Boolean(override?.forceBo) ||
          (!forcedCat &&
            !override?.forToy &&
            !existing.some((a) => a.isBo) &&
            (reason === "random" || reason === "idle") &&
            Math.random() < boCameoChance(pathnameRef.current)));

      let nextEntry: ActiveCat;

      if (isBo) {
        const nowDate = new Date();
        const boLine = pickBoArenaLine(pathnameRef.current, nowDate, lastTipRef.current);
        lastTipRef.current = boLine.id;
        const initialBoPose: PandaPose | undefined =
          ammanClock(nowDate).hour < 5 ? "tired_2am" : Math.random() < 0.35 ? "coding" : undefined;
        const faceOnly = !override?.forceBo && !override?.forToy && reason !== "idle" && Math.random() < 0.35;
        const big = !faceOnly && vw >= 640 && Math.random() < 0.35;
        const spriteSize = big ? BIG_SPRITE_SIZE : SPRITE_SIZE;
        const reduced = prefersReducedMotion() || Boolean(override?.instant) || faceOnly;
        const fromLeft = Math.random() < 0.5;
        const dir: 1 | -1 = fromLeft ? 1 : -1;
        const groupWidth = spriteSize + 24;
        const margin = Math.min(120, Math.max(40, vw * 0.12));
        const maxX = Math.max(16, vw - groupWidth - 16);
        const targetX = reduced
          ? Math.max(16, vw - spriteSize - 32)
          : Math.min(maxX, Math.round(margin + Math.random() * Math.max(40, maxX - margin)));
        const startX = reduced ? targetX : fromLeft ? -groupWidth - 8 : vw + 8;

        visitSeqRef.current += 1;
        nextEntry = {
          visitId: visitSeqRef.current,
          cat: "socks",
          isBo: true,
          edge,
          boPose: initialBoPose,
          activity: { toy: "box", caption: "Bo quietly wandered in wearing his ICPC 2018 Beijing shirt." },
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
          tip: { id: boLine.id, cat: "socks", kind: "praise", text: boLine.text },
          showBubble: reduced,
        };
      } else {
        const onScreenCats = new Set(existing.filter((a) => !a.isBo).map((a) => a.cat));
        const unusedPool = CAT_IDS.filter((id) => !onScreenCats.has(id));
        const cat =
          forcedCat ??
          pickRandomCat(lastCatRef.current, Math.random, unusedPool.length > 0 ? unusedPool : CAT_IDS);
        lastCatRef.current = cat;

        const outfit = override?.outfit ?? pickRandomOutfit(0.32);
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
        const friendOutfit = activity.friend ? pickRandomOutfit(0.25) : undefined;
        const faceOnly = !override?.forToy && reason !== "idle" && (reason === "theme" || Math.random() < 0.42);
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
        nextEntry = {
          visitId: visitSeqRef.current,
          cat,
          edge,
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
        };
      }

      setActives((prev) => {
        if (prev.length >= MAX_CONCURRENT_COMPANIONS) {
          const dropCount = prev.length - (MAX_CONCURRENT_COMPANIONS - 1);
          for (let i = 0; i < dropCount; i++) {
            clearTimersFor(prev[i].visitId);
          }
          return [...prev.slice(dropCount), nextEntry];
        }
        return [...prev, nextEntry];
      });
    },
    [clearTimersFor, enabled],
  );

  // Stop immediately when disabled.
  useEffect(() => {
    if (!enabled) {
      clearAllTimers();
      const t = window.setTimeout(() => setActives([]), 0);
      return () => window.clearTimeout(t);
    }
  }, [clearAllTimers, enabled]);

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
        if (activesRef.current.filter((a) => a.phase !== "leaving").length < MAX_CONCURRENT_COMPANIONS) {
          spawnCat("idle");
        }
      }, IDLE_TRIGGER_MS);

      // Gently wake any napping idle companions when the user returns.
      for (const a of activesRef.current) {
        if (a.reason === "idle" && a.phase === "sleeping") {
          sendOneHome(a.visitId);
        }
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
        const liveCount = activesRef.current.filter((a) => a.phase !== "leaving").length;
        if (liveCount < MAX_CONCURRENT_COMPANIONS && Date.now() - lastActivityRef.current < IDLE_TRIGGER_MS - 3000) {
          spawnCat("random");
        }
        scheduleRandom(false);
      }, delay);
    };

    const onSummon = (e: Event) => {
      const detail = (e as CustomEvent<{ cat?: CatId }>).detail;
      spawnCat("summon", detail?.cat);
    };

    const onSummonBo = () => {
      spawnCat("summon", undefined, { forceBo: true });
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
    document.addEventListener(PANDA_SUMMON_EVENT, onSummonBo);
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
      document.removeEventListener(PANDA_SUMMON_EVENT, onSummonBo);
      document.removeEventListener("pxl:theme", onTheme);
      clearAllTimers();
    };
  }, [clearAllTimers, enabled, hydrated, sendOneHome, spawnCat]);

  // Interactive toy listener (ball / laser / wand), bamboo snack bonus, secret "icpc"/"2018" code, and window.PetCompanion API.
  const [toyActive, setToyActive] = useState(false);
  useEffect(() => {
    if (!hydrated || !enabled) return;

    const onToyState = (e: Event) => {
      const detail = (e as CustomEvent<ToyBroadcast>).detail;
      if (!detail) return;
      const wasActive = toyStateRef.current.active;
      toyStateRef.current = detail;
      if (detail.active !== wasActive) setToyActive(detail.active);
      // If a toy just activated and no full-body bottom companion is out, invite one to play!
      if (detail.active && !wasActive) {
        const hasBottomWalker = activesRef.current.some(
          (a) => a.edge === "bottom" && !a.faceOnly && a.phase !== "leaving",
        );
        if (!hasBottomWalker) spawnCat("summon", undefined, { forToy: true, instant: true });
      }
    };

    const onSnack = () => {
      const line = BO_BAMBOO_LINES[Math.floor(Math.random() * BO_BAMBOO_LINES.length)] ?? BO_BAMBOO_LINES[0];
      const hasBo = activesRef.current.some((a) => a.isBo && a.phase !== "leaving");
      if (!hasBo) {
        spawnCat("summon", undefined, { forceBo: true, instant: true });
      }
      window.setTimeout(() => {
        setActives((list) =>
          list.map((c) =>
            c.isBo
              ? { ...c, phase: "resting", boPose: "eat_bamboo", petted: true, petMessage: line, showBubble: true }
              : c,
          ),
        );
      }, hasBo ? 0 : 40);
    };

    const onSecretKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return;
      secretBufRef.current = (secretBufRef.current + e.key).slice(-8);
      if (matchSecretCodeBuffer(secretBufRef.current)) {
        secretBufRef.current = "";
        spawnCat("summon", undefined, { forceBo: true, instant: true });
        setActives((list) =>
          list.map((c) =>
            c.isBo
              ? {
                  ...c,
                  balloon: "gold",
                  boPose: "1st_solve",
                  petted: true,
                  petMessage: BO_SECRET_UNLOCK_LINE,
                  tip: { ...c.tip, text: BO_SECRET_UNLOCK_LINE },
                  showBubble: true,
                }
              : c,
          ),
        );
      }
    };

    window.PetCompanion = {
      celebrate: (verdict: VerdictKind = "AC") => {
        const line = pickBoVerdictLine(verdict);
        const existingBo = activesRef.current.some((a) => a.isBo && a.phase !== "leaving");
        if (!existingBo) spawnCat("summon", undefined, { forceBo: true, instant: true });
        window.setTimeout(() => {
          setActives((list) =>
            list.map((c) =>
              c.isBo
                ? {
                    ...c,
                    phase: "resting",
                    balloon: verdict === "AC" ? "green" : undefined,
                    boPose: verdict === "AC" ? "celebrate" : "duck_debug",
                    petted: verdict === "AC",
                    petMessage: verdict === "AC" ? "🎉 ACCEPTED!" : null,
                    tip: { ...c.tip, text: line },
                    showBubble: true,
                  }
                : c,
            ),
          );
        }, 40);
      },
      showTip: () => {
        spawnCat("summon");
      },
      summonBo: () => {
        spawnCat("summon", undefined, { forceBo: true });
      },
    };

    document.addEventListener(PET_TOY_STATE_EVENT, onToyState);
    document.addEventListener(PET_SNACK_EVENT, onSnack);
    window.addEventListener("keydown", onSecretKey);

    return () => {
      document.removeEventListener(PET_TOY_STATE_EVENT, onToyState);
      document.removeEventListener(PET_SNACK_EVENT, onSnack);
      window.removeEventListener("keydown", onSecretKey);
      delete window.PetCompanion;
    };
  }, [enabled, hydrated, spawnCat]);

  // Single shared rAF walk + interactive toy chase loop.
  const hasMoving = actives.some((a) => a.phase === "entering" || a.phase === "leaving") || (toyActive && actives.length > 0);
  useEffect(() => {
    if (!hasMoving) return;
    let raf = 0;
    let prev = performance.now();
    let strideAcc = 0;

    const tick = (now: number) => {
      const list = activesRef.current;
      const toy = toyStateRef.current;
      const chasingNow = toy.active && toy.mode !== "none";
      if (!chasingNow && !list.some((a) => a.phase === "entering" || a.phase === "leaving")) return;

      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      strideAcc += dt;
      const flipStride = strideAcc >= (chasingNow ? 0.13 : 0.22);
      if (flipStride) strideAcc = 0;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let changed = false;
      const nextList: ActiveCat[] = [];
      for (const cur of list) {
        if (chasingNow && cur.edge === "bottom" && !cur.faceOnly && cur.phase !== "leaving") {
          const spriteSize = cur.big ? BIG_SPRITE_SIZE : SPRITE_SIZE;
          const centerX = cur.x + spriteSize / 2;
          const dx = toy.x - centerX;
          const absDx = Math.abs(dx);
          const dir: 1 | -1 = dx >= 0 ? 1 : -1;
          const nextFrame: 0 | 1 = flipStride ? (cur.walkFrame === 0 ? 1 : 0) : cur.walkFrame;

          if (toy.mode === "laser" && toy.laserStill && absDx > 36) {
            if (!cur.staring || cur.chasing || cur.dir !== dir) {
              changed = true;
              nextList.push({ ...cur, phase: "resting", dir, chasing: false, staring: true });
            } else {
              nextList.push(cur);
            }
            continue;
          }

          if (absDx > 28) {
            const step = Math.min(absDx, CHASE_SPEED_PX_PER_SEC * dt);
            const nextX = Math.max(8, Math.min(vw - spriteSize - 8, cur.x + dir * step));
            changed = true;
            nextList.push({
              ...cur,
              x: nextX,
              dir,
              walkFrame: nextFrame,
              phase: "resting",
              chasing: true,
              staring: false,
              showBubble: false,
            });
          } else {
            // Caught up to the ball / laser / wand -> play & bat ball!
            if (toy.mode === "ball" && toy.y > vh - 110 && Math.abs(toy.vy) < 220 && now - lastBatAtRef.current > 1800) {
              lastBatAtRef.current = now;
              document.dispatchEvent(new CustomEvent(PET_BAT_BALL_EVENT, { detail: { dir } }));
            }
            if (cur.chasing || cur.staring || cur.dir !== dir) {
              changed = true;
              nextList.push({ ...cur, dir, phase: "resting", chasing: false, staring: false });
            } else {
              nextList.push(cur);
            }
          }
          continue;
        }

        if (cur.phase !== "entering" && cur.phase !== "leaving") {
          if (cur.chasing || cur.staring) {
            changed = true;
            nextList.push({ ...cur, chasing: false, staring: false });
          } else {
            nextList.push(cur);
          }
          continue;
        }
        changed = true;
        const nextX = cur.x + cur.dir * WALK_SPEED_PX_PER_SEC * dt;
        const nextFrame: 0 | 1 = flipStride ? (cur.walkFrame === 0 ? 1 : 0) : cur.walkFrame;

        if (cur.phase === "entering") {
          const arrived = cur.dir === 1 ? nextX >= cur.targetX : nextX <= cur.targetX;
          nextList.push(
            arrived
              ? { ...cur, x: cur.targetX, phase: "resting", showBubble: true, chasing: false, staring: false }
              : { ...cur, x: nextX, walkFrame: nextFrame, chasing: false, staring: false },
          );
        } else {
          const groupWidth = (cur.big ? BIG_SPRITE_SIZE : SPRITE_SIZE) + (cur.activity.friend ? 96 : 36);
          const gone = cur.dir === 1 ? nextX > vw + 16 : nextX < -groupWidth - 16;
          if (!gone) nextList.push({ ...cur, x: nextX, walkFrame: nextFrame });
        }
      }

      if (changed) {
        activesRef.current = nextList;
        setActives(nextList);
      }

      if (chasingNow || nextList.some((a) => a.phase === "entering" || a.phase === "leaving")) {
        raf = window.requestAnimationFrame(tick);
      }
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [hasMoving]);

  // Schedule auto-hide / sleep / leave for each companion once it arrives in "resting".
  useEffect(() => {
    for (const item of actives) {
      if (item.phase !== "resting" || scheduledRestRef.current.has(item.visitId)) continue;
      scheduledRestRef.current.add(item.visitId);
      const vid = item.visitId;
      const reason = item.reason;

      const scheduleAutoHide = () => {
        const t = window.setTimeout(() => {
          if (hoveredIdsRef.current.has(vid) || toyStateRef.current.active) {
            scheduleAutoHide();
            return;
          }
          if (reason === "idle") {
            setActives((list) =>
              list.map((c) => (c.visitId === vid ? { ...c, showBubble: false, phase: "sleeping" } : c)),
            );
          } else {
            setActives((list) => list.map((c) => (c.visitId === vid ? { ...c, showBubble: false } : c)));
            const lt = window.setTimeout(() => {
              if (!hoveredIdsRef.current.has(vid) && !toyStateRef.current.active) sendOneHome(vid);
            }, 900);
            leaveTimersRef.current.set(vid, lt);
          }
        }, 9500);
        bubbleTimersRef.current.set(vid, t);
      };

      scheduleAutoHide();
    }
  }, [actives, sendOneHome]);

  const handlePet = (visitId: number) => {
    setActives((list) =>
      list.map((cur) => {
        if (cur.visitId !== visitId) return cur;
        if (cur.isBo) {
          const now = Date.now();
          const streak = now - boClickRef.current.lastAt < 2200 ? boClickRef.current.count + 1 : 1;
          boClickRef.current = { count: streak, lastAt: now };

          if (streak >= 5) {
            boClickRef.current = { count: 0, lastAt: now };
            return {
              ...cur,
              phase: "resting",
              balloon: "gold",
              boPose: "gold_medal",
              petted: true,
              petMessage: "🏆 ICPC 2018 World Finals Gold Medal!",
              tip: { ...cur.tip, text: BO_SECRET_UNLOCK_LINE },
              showBubble: true,
            };
          }
          if (streak === 3) {
            const obs = BO_GLASSES_LINES[Math.floor(Math.random() * BO_GLASSES_LINES.length)] ?? BO_GLASSES_LINES[0];
            return {
              ...cur,
              phase: "resting",
              boPose: "coding",
              petted: true,
              petMessage: "👓 Glasses adjusted!",
              tip: { ...cur.tip, text: obs },
              showBubble: true,
            };
          }

          const petMessage = BO_PET_LINES[Math.floor(Math.random() * BO_PET_LINES.length)] ?? BO_PET_LINES[0];
          const nextLine = cur.showBubble
            ? pickBoArenaLine(pathnameRef.current, new Date(), cur.tip.id)
            : null;
          if (nextLine) lastTipRef.current = nextLine.id;
          return {
            ...cur,
            phase: "resting",
            petted: true,
            petMessage,
            tip: nextLine ? { ...cur.tip, id: nextLine.id, text: nextLine.text } : cur.tip,
            showBubble: true,
          };
        }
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
      }),
    );
    const prevTimer = petTimersRef.current.get(visitId);
    if (prevTimer) window.clearTimeout(prevTimer);
    const pt = window.setTimeout(() => {
      setActives((list) => list.map((c) => (c.visitId === visitId ? { ...c, petted: false } : c)));
      petTimersRef.current.delete(visitId);
    }, 1800);
    petTimersRef.current.set(visitId, pt);
  };

  const handleNextTip = (visitId: number) => {
    setActives((list) =>
      list.map((cur) => {
        if (cur.visitId !== visitId) return cur;
        if (cur.isBo) {
          const nextLine = pickBoArenaLine(pathnameRef.current, new Date(), cur.tip.id);
          lastTipRef.current = nextLine.id;
          return {
            ...cur,
            tip: { ...cur.tip, id: nextLine.id, text: nextLine.text },
            petMessage: null,
            showBubble: true,
          };
        }
        const nextTip = pickArenaCatTip(cur.cat, pathnameRef.current, cur.tip.id);
        lastTipRef.current = nextTip.id;
        return { ...cur, tip: nextTip, petMessage: null, showBubble: true };
      }),
    );
  };

  const openDisableModal = () => {
    if (shouldSkipDisableConfirm()) {
      setDisabled(true);
      return;
    }
    setPromptSeed((s) => s + 1);
    setConfirmOpen(true);
  };

  if (!hydrated) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const bubbleWidth = 280;

  return (
    <>
      <PetToyOverlay enabled={enabled && !pathname.startsWith("/contest-mode")} />
      {enabled &&
        actives.map((active) => {
          const isBo = Boolean(active.isBo);
          const isTop = active.edge === "top";
          const profile = isBo ? BO_PROFILE : CATS[active.cat];
          const friendProfile = !isBo && active.activity.friend ? CATS[active.activity.friend] : null;
          const isWalking = active.phase === "entering" || active.phase === "leaving" || Boolean(active.chasing);
          const pose: CatPose = active.petted
            ? "happy"
            : active.staring
              ? "sit"
              : isWalking
                ? active.walkFrame === 0
                  ? "walk1"
                  : "walk2"
                : active.phase === "sleeping"
                  ? "sleep"
                  : "play";
          const pandaPose: PandaPose = isWalking
            ? active.walkFrame === 0
              ? "walk1"
              : "walk2"
            : active.staring
              ? "sit"
              : active.boPose
                ? active.boPose
                : active.petted
                  ? "happy"
                  : active.phase === "sleeping"
                    ? "sleep"
                    : "play";
          const motionClass = active.chasing
            ? "pet-chase-bob"
            : isWalking
              ? "pet-walk-bob"
              : active.phase === "sleeping"
                ? ""
                : "pet-idle-breathe";

          const bubbleLeft = Math.max(
            12,
            Math.min(vw - bubbleWidth - 12, active.x + SPRITE_SIZE / 2 - bubbleWidth / 2),
          );
          const bubbleOffsetClass = isTop
            ? active.faceOnly
              ? "top-2"
              : active.big
                ? "top-[84px]"
                : "top-[70px]"
            : active.faceOnly
              ? "bottom-3"
              : active.big
                ? "bottom-[84px]"
                : "bottom-[70px]";

          return (
            <div
              key={active.visitId}
              aria-live="polite"
              className={`pointer-events-none fixed inset-x-0 z-30 ${isTop ? "top-14 md:top-16" : "bottom-16 md:bottom-1"}`}
              onPointerEnter={() => {
                hoveredIdsRef.current.add(active.visitId);
              }}
              onPointerLeave={() => {
                hoveredIdsRef.current.delete(active.visitId);
              }}
            >
              {/* Auto tip speech bubble (with peeking face when faceOnly is true) */}
              {active.showBubble && (
                <div
                  style={{ left: bubbleLeft, width: bubbleWidth }}
                  className={`cat-bubble pointer-events-auto absolute border-2 border-line bg-panel p-2.5 text-xs text-ink shadow-[3px_3px_0_0_var(--color-shadow)] ${bubbleOffsetClass}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        className="inline-flex items-center gap-1 border border-line px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-white"
                        style={{ backgroundColor: profile.accent }}
                      >
                        {isBo ? "🐼" : "🐾"} {profile.name}
                        {!active.faceOnly && friendProfile ? ` & ${friendProfile.name}` : ""}
                      </span>
                      <span className="border border-line/40 bg-surface px-1 py-0.5 font-mono text-[9px] font-semibold text-ink/80">
                        {isBo ? "🎋 SECRET" : `${MESSAGE_KIND_META[active.tip.kind].icon} ${MESSAGE_KIND_META[active.tip.kind].label}`}
                      </span>
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleNextTip(active.visitId)}
                        className="px-1 font-mono text-[11px] text-ink/70 hover:text-acm"
                        title="Another tip"
                        aria-label="Next tip"
                      >
                        ↻
                      </button>
                      <button
                        type="button"
                        onClick={() => sendOneHome(active.visitId)}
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
                        onClick={() => handlePet(active.visitId)}
                        className="shrink-0 cursor-pointer border-2 border-line/40 bg-surface p-1.5 transition-transform hover:-translate-y-0.5 hover:border-line focus-visible:outline-2 focus-visible:outline-amber"
                        aria-label={`Pet ${profile.name}`}
                        title={`Click to pet ${profile.name}!`}
                      >
                        {isBo ? (
                          <PandaFace happy={active.petted} gold={active.balloon === "gold"} size={62} decorative />
                        ) : (
                          <CatFace cat={active.cat} happy={active.petted} outfit={active.outfit} size={62} decorative />
                        )}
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
                        onClick={() => sendOneHome(active.visitId)}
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

              {/* Full-body roaming pixel companion */}
              {!active.faceOnly && (
                <button
                  type="button"
                  onClick={() => handlePet(active.visitId)}
                  style={{ transform: `translate3d(${active.x.toFixed(1)}px, 0, 0)` }}
                  className="pet-walker-gpu pointer-events-auto inline-flex cursor-pointer items-end gap-1.5 p-1 focus-visible:outline-2 focus-visible:outline-amber"
                  aria-label={`Pet ${profile.name}${friendProfile ? ` and ${friendProfile.name}` : ""} (${profile.tagline})`}
                  title={isBo ? "Click Bo to pet (3× adjusts glasses, 5× Beijing surprise!)" : `Click to pet ${profile.name} or get a tip`}
                >
                  {isBo ? (
                    <span className={`relative inline-flex items-end ${motionClass}`}>
                      <PandaSprite
                        pose={pandaPose}
                        size={active.big ? BIG_SPRITE_SIZE : SPRITE_SIZE}
                        flip={active.dir === -1 && isWalking}
                        decorative
                      />
                      {active.balloon && pandaPose !== "1st_solve" && pandaPose !== "celebrate" && (
                        <span className="-ml-2 mb-6">
                          <IcpcBalloonSprite tone={active.balloon} size={24} />
                        </span>
                      )}
                    </span>
                  ) : (
                    <>
                      <span className={pose === "play" ? "cat-play-hop" : motionClass}>
                        <CatSprite
                          cat={active.cat}
                          pose={pose}
                          outfit={active.outfit}
                          size={active.big ? BIG_SPRITE_SIZE : SPRITE_SIZE}
                          flip={active.dir === -1 && isWalking}
                          decorative
                        />
                      </span>
                      {!isWalking && !toyActive && (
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
                    </>
                  )}
                </button>
              )}
            </div>
          );
        })}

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
            if (shouldSkipDisableConfirm()) {
              setDisabled(true);
              return;
            }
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
                if (shouldSkipDisableConfirm()) {
                  setDisabled(true);
                  return;
                }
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
const PERCH_OUTFITS: Record<CatId, CatOutfit | undefined> = {
  luna: undefined,
  whiskers: "scarf",
  socks: undefined,
  mocha: undefined,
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
