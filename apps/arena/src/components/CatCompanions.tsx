"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Badge, Button, Card } from "@pxl/ui";
import { Dialog } from "@pxl/ui/Dialog";
import {
  CAT_IDS,
  CAT_OUTFIT_IDS,
  CATS,
  CATS_DISABLED_KEY,
  CATS_PREF_EVENT,
  CATS_SELECTED_EVENT,
  CATS_SELECTED_KEY,
  CATS_SUMMON_EVENT,
  CATS_WARDROBE_EVENT,
  CATS_WARDROBE_KEY,
  IDLE_TRIGGER_MS,
  INITIAL_RANDOM_MAX_MS,
  INITIAL_RANDOM_MIN_MS,
  PET_LINES,
  RANDOM_MAX_MS,
  RANDOM_MIN_MS,
  isCatId,
  pickArenaCatTip,
  pickDisablePrompt,
  pickRandomCat,
  type CatId,
  type CatOutfit,
  type CatPose,
  type CatTip,
  type SelectedPetPreference,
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
  PET_CATCH_SNOW_EVENT,
  PET_SNACK_EVENT,
  PET_TOY_STATE_EVENT,
  markSkipDisableConfirmToday,
  matchSecretCodeBuffer,
  shouldSkipDisableConfirm,
  stepPetChase,
  type PetMotionState,
  type ToyBroadcast,
  type VerdictKind,
} from "@pxl/ui/pets/pet-toys";
import { CatSprite, CatToy, IcpcBalloonSprite } from "@pxl/ui/pets";
import { PandaSprite } from "@pxl/ui/pets";
import { PetToyOverlay } from "@pxl/ui/pets/PetToyOverlay";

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

function readSelectedPet(): SelectedPetPreference {
  try {
    const raw = window.localStorage.getItem(CATS_SELECTED_KEY);
    if (raw === "auto") return "auto";
    if (isCatId(raw)) return raw;
    return "auto";
  } catch {
    return "auto";
  }
}

function writeSelectedPet(next: SelectedPetPreference) {
  try {
    window.localStorage.setItem(CATS_SELECTED_KEY, next);
  } catch {
    // Ignore storage errors.
  }
  document.dispatchEvent(new Event(CATS_SELECTED_EVENT));
}

function subscribeSelectedPet(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === CATS_SELECTED_KEY) onChange();
  };
  document.addEventListener(CATS_SELECTED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    document.removeEventListener(CATS_SELECTED_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Reactive selected pet preference ("auto" or a specific CatId), synced across tabs. */
export function useSelectedPet() {
  const selected = useSyncExternalStore<SelectedPetPreference>(
    subscribeSelectedPet,
    readSelectedPet,
    () => "auto",
  );
  const setSelectedPet = useCallback((next: SelectedPetPreference) => writeSelectedPet(next), []);
  return { selectedPet: selected, setSelectedPet };
}

/** Dispatch an event to summon a specific (or selected/random) pet for a visit. */
export function summonCat(cat?: CatId) {
  document.dispatchEvent(new CustomEvent(CATS_SUMMON_EVENT, { detail: { cat } }));
}

function hasBlockingModal(): boolean {
  return Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Playful confirmation dialog built with @pxl/ui/Dialog whenever a user sends pets to nap. */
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

  if (!open) return null;
  const prompt = pickDisablePrompt(seed);

  return (
    <Dialog
      open={open}
      onClose={() => {
        setSkipToday(false);
        onKeep();
      }}
      title={prompt.title}
      icon="🐾"
      size="sm"
      footer={
        <>
          <Button
            variant="danger-outline"
            size="sm"
            onClick={() => {
              if (skipToday) markSkipDisableConfirmToday();
              setSkipToday(false);
              onConfirm();
            }}
          >
            {prompt.confirmLabel}
          </Button>
          <Button
            variant="primary"
            size="sm"
            autoFocus
            onClick={() => {
              setSkipToday(false);
              onKeep();
            }}
          >
            {prompt.keepLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-center">
        <div className="flex items-end justify-center gap-4 border-b border-line-soft pb-3">
          <CatSprite cat="luna" pose="sit" size={58} decorative />
          <CatSprite cat="whiskers" pose="sit" size={58} decorative />
          <CatSprite cat="socks" pose="sleep" size={58} decorative />
        </div>
        <p className="text-sm leading-relaxed text-ink/90">{prompt.body}</p>
        <p className="font-mono text-[11px] text-ink/65">
          You can wake them back up anytime from the Petting Zoo corner, Settings, or footer.
        </p>
        <label className="inline-flex cursor-pointer items-center justify-center gap-2 font-mono text-[11px] text-ink/75">
          <input
            type="checkbox"
            checked={skipToday}
            onChange={(e) => setSkipToday(e.target.checked)}
            className="h-3.5 w-3.5 accent-acm"
          />
          Don&apos;t ask again today
        </label>
      </div>
    </Dialog>
  );
}

type WalkPhase = "entering" | "resting" | "sleeping" | "leaving";

interface ActivePet {
  visitId: number;
  cat: CatId;
  /** True when the secret ICPC 2018 Beijing panda Bo is visiting. */
  isBo?: boolean;
  balloon?: "gold" | "green";
  boPose?: PandaPose;
  outfit?: CatOutfit;
  reason: "idle" | "random" | "summon";
  phase: WalkPhase;
  targetX: number;
  dir: 1 | -1;
  walkFrame: 0 | 1;
  chasing: boolean;
  staring: boolean;
  petted: boolean;
  petMessage: string | null;
  /** Tip text is hidden by default and only revealed when the user clicks "Tip" or triggers a secret. */
  tip: CatTip | null;
  showBubble: boolean;
}

const SPRITE_SIZE = 60;
const WALK_SPEED_PX_PER_SEC = 74;
const CHASE_SPEED_PX_PER_SEC = 205;

declare global {
  interface Window {
    PetCompanion?: {
      celebrate: (verdict?: VerdictKind) => void;
      showTip: () => void;
      summonBo: () => void;
    };
  }
}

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
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === CATS_WARDROBE_KEY) cb();
  };
  window.addEventListener(CATS_WARDROBE_EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CATS_WARDROBE_EVENT, cb);
    window.removeEventListener("storage", onStorage);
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
        unlockedCats: Array.from(new Set([...CAT_IDS, ...unlocked])),
      };
    } catch {
      return { wardrobe: {}, unlockedCats: [...CAT_IDS] };
    }
  }, [raw]);
}

function resolveCatOutfitForVisit(cat: CatId, wardrobe: Record<string, string>): CatOutfit | undefined {
  const pref = resolveWardrobeOutfit(wardrobe, cat);
  if (pref.mode === "fixed") return pref.outfit;
  if (pref.mode === "none") return undefined;
  return PERCH_OUTFITS[cat];
}

/**
 * Organized global companion manager for PXL Arena:
 * - One calm pet at a time (the user's chosen pet from the Petting Zoo, or gentle mix)
 * - Silent until clicked (no auto-opening tip bubbles or random face popups)
 * - Direct DOM-ref GPU transform movement with smooth hysteresis (zero 60fps React jank)
 * - Bo the ICPC 2018 Beijing panda stays a secret Easter egg
 */
export function CatCompanions() {
  const pathname = usePathname();
  const { hydrated, enabled, setDisabled } = useCatsPreference();
  const { selectedPet, setSelectedPet } = useSelectedPet();
  const { wardrobe, unlockedCats } = useCatWardrobe();

  const [active, setActive] = useState<ActivePet | null>(null);
  const [bubbleX, setBubbleX] = useState(80);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);
  const [toyActive, setToyActive] = useState(false);
  const [bubbleSeq, setBubbleSeq] = useState(0);

  const activeRef = useRef<ActivePet | null>(null);
  const walkerRef = useRef<HTMLButtonElement | null>(null);
  const motionRef = useRef<PetMotionState>({
    x: 40,
    vx: 0,
    dir: 1,
    chasing: false,
    staring: false,
    lastFlipAt: 0,
  });
  const visitSeqRef = useRef(0);
  const hoveredRef = useRef(false);
  const lastCatRef = useRef<CatId | undefined>(undefined);
  const lastTipRef = useRef<string | undefined>(undefined);
  const lastActivityRef = useRef<number>(0);
  const pathnameRef = useRef(pathname);
  const selectedPetRef = useRef<SelectedPetPreference>(selectedPet);
  const unlockedCatsRef = useRef<CatId[]>(unlockedCats);
  const wardrobeRef = useRef<Record<string, string>>(wardrobe);
  const petTimerRef = useRef<number | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const wakeTimerRef = useRef<number | null>(null);
  const kickLoopRef = useRef<(() => void) | null>(null);
  const toyStateRef = useRef<ToyBroadcast>({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
  const lastBatAtRef = useRef<number>(0);
  const boClickRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const secretBufRef = useRef<string>("");

  useEffect(() => {
    activeRef.current = active;
    if (!active) hoveredRef.current = false;
  }, [active]);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    selectedPetRef.current = selectedPet;
  }, [selectedPet]);

  useEffect(() => {
    unlockedCatsRef.current = unlockedCats;
  }, [unlockedCats]);

  useEffect(() => {
    wardrobeRef.current = wardrobe;
  }, [wardrobe]);

  const clearTimers = useCallback(() => {
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
    petTimerRef.current = null;
    bubbleTimerRef.current = null;
    leaveTimerRef.current = null;
    wakeTimerRef.current = null;
  }, []);

  const sendHome = useCallback(() => {
    clearTimers();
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
  }, [clearTimers]);

  const pickTargetX = (vw: number) => {
    // Keep clear of the bottom-right Petting Zoo pill (~170px).
    const minX = Math.min(80, Math.max(20, Math.round(vw * 0.08)));
    const maxX = Math.max(minX + 20, vw - SPRITE_SIZE - 190);
    return Math.round(minX + Math.random() * Math.max(20, maxX - minX));
  };

  const spawnPet = useCallback(
    (
      reason: "idle" | "random" | "summon",
      forcedCat?: CatId,
      override?: {
        instant?: boolean;
        forceBo?: boolean;
        forToy?: boolean;
        showBubble?: boolean;
        petMessage?: string | null;
        tip?: CatTip | null;
        balloon?: "gold" | "green";
        boPose?: PandaPose;
        petted?: boolean;
      },
    ) => {
      if (!enabled) return;
      if (document.hidden || (!override?.forceBo && hasBlockingModal())) return;
      if (activeRef.current && activeRef.current.phase !== "leaving" && reason !== "summon") return;

      clearTimers();
      hoveredRef.current = false;

      const vw = window.innerWidth;
      const inContestPath = pathnameRef.current.startsWith("/contest-mode");
      const isBo =
        !inContestPath &&
        (Boolean(override?.forceBo) ||
          (!forcedCat &&
            selectedPetRef.current === "auto" &&
            !override?.forToy &&
            (reason === "random" || reason === "idle") &&
            Math.random() < boCameoChance(pathnameRef.current)));

      const reduced = prefersReducedMotion() || Boolean(override?.instant);
      const targetX = pickTargetX(vw);
      const fromLeft = Math.random() < 0.5;
      const dir: 1 | -1 = fromLeft ? 1 : -1;
      const startX = reduced ? targetX : fromLeft ? -SPRITE_SIZE - 12 : vw + 12;

      motionRef.current = {
        x: startX,
        vx: 0,
        dir,
        chasing: false,
        staring: false,
        lastFlipAt: 0,
      };
      setBubbleX(targetX);
      visitSeqRef.current += 1;

      if (isBo) {
        const nowDate = new Date();
        const initialBoPose: PandaPose | undefined =
          override?.boPose ?? (ammanClock(nowDate).hour < 5 ? "tired_2am" : undefined);
        const boEntry: ActivePet = {
          visitId: visitSeqRef.current,
          cat: "socks",
          isBo: true,
          balloon: override?.balloon,
          boPose: initialBoPose,
          reason,
          phase: reduced ? "resting" : "entering",
          targetX,
          dir,
          walkFrame: 0,
          chasing: false,
          staring: false,
          petted: Boolean(override?.petted),
          petMessage: override?.petMessage ?? null,
          tip: override?.tip ?? null,
          showBubble: Boolean(override?.showBubble),
        };
        activeRef.current = boEntry;
        setActive(boEntry);
        return;
      }

      const pool = unlockedCatsRef.current.length > 0 ? unlockedCatsRef.current : CAT_IDS;
      const preferred = selectedPetRef.current;
      const cat: CatId =
        forcedCat ??
        (preferred !== "auto" && pool.includes(preferred)
          ? preferred
          : pickRandomCat(lastCatRef.current, Math.random, pool));
      lastCatRef.current = cat;

      const outfit = resolveCatOutfitForVisit(cat, wardrobeRef.current);

      const entry: ActivePet = {
        visitId: visitSeqRef.current,
        cat,
        outfit,
        reason,
        phase: reduced ? "resting" : "entering",
        targetX,
        dir,
        walkFrame: 0,
        chasing: false,
        staring: false,
        petted: Boolean(override?.petted),
        petMessage: override?.petMessage ?? null,
        tip: override?.tip ?? null,
        showBubble: Boolean(override?.showBubble),
      };
      activeRef.current = entry;
      setActive(entry);
    },
    [clearTimers, enabled],
  );

  // Apply initial DOM position synchronously before paint whenever a new visit mounts.
  const activeVisitId = active?.visitId;
  useLayoutEffect(() => {
    if (!activeVisitId) return;
    if (walkerRef.current) {
      walkerRef.current.style.transform = `translate3d(${motionRef.current.x.toFixed(1)}px, 0, 0)`;
    }
  }, [activeVisitId]);

  // Stop immediately when disabled or entering /contest-mode (resets ghost toy state too).
  const inContestPath = pathname.startsWith("/contest-mode");
  useEffect(() => {
    if (!enabled || inContestPath) {
      clearTimers();
      toyStateRef.current = { mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false };
      activeRef.current = null;
      const t = window.setTimeout(() => {
        setToyActive(false);
        setActive(null);
      }, 0);
      return () => window.clearTimeout(t);
    }
  }, [clearTimers, enabled, inContestPath]);

  // Activity tracking (90s idle) + calm random pass-by scheduler + summon listeners.
  useEffect(() => {
    if (!hydrated || !enabled || inContestPath) return;

    lastActivityRef.current = Date.now();
    let idleTimer: number | null = null;
    let randomTimer: number | null = null;
    let lastMoveStamp = 0;

    const resetIdle = () => {
      lastActivityRef.current = Date.now();
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        if (!activeRef.current) spawnPet("idle");
      }, IDLE_TRIGGER_MS);

      if (activeRef.current?.reason === "idle" && activeRef.current.phase === "sleeping") {
        sendHome();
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
          spawnPet("random");
        }
        scheduleRandom(false);
      }, delay);
    };

    const onSummon = (e: Event) => {
      const detail = (e as CustomEvent<{ cat?: CatId }>).detail;
      spawnPet("summon", detail?.cat);
    };

    const onSummonBo = () => {
      spawnPet("summon", undefined, { forceBo: true });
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
      clearTimers();
    };
  }, [clearTimers, enabled, hydrated, inContestPath, sendHome, spawnPet]);

  // Interactive toy listener, bamboo snack Easter egg, secret "icpc"/"2018" code, and window.PetCompanion API.
  useEffect(() => {
    if (!hydrated || !enabled || inContestPath) return;

    const onToyState = (e: Event) => {
      const detail = (e as CustomEvent<ToyBroadcast>).detail;
      if (!detail) return;
      const wasActive = toyStateRef.current.active;
      toyStateRef.current = detail;
      if (detail.active !== wasActive) setToyActive(detail.active);
      if (!detail.active && wasActive) {
        motionRef.current = { ...motionRef.current, vx: 0, chasing: false, staring: false };
        setActive((prev) => (prev && (prev.chasing || prev.staring) ? { ...prev, chasing: false, staring: false } : prev));
        return;
      }
      if (detail.active && !wasActive) {
        const cur = activeRef.current;
        if (!cur || cur.phase === "leaving") {
          spawnPet("summon", undefined, { forToy: true, instant: true });
        } else if (cur.showBubble) {
          setActive((prev) => (prev ? { ...prev, showBubble: false } : null));
        }
      }
      if (detail.active) kickLoopRef.current?.();
    };

    const onSnack = () => {
      const line = BO_BAMBOO_LINES[Math.floor(Math.random() * BO_BAMBOO_LINES.length)] ?? BO_BAMBOO_LINES[0];
      const cur = activeRef.current;
      if (cur && cur.phase !== "leaving" && !cur.isBo) {
        // Feed the user's active pet a cute treat reaction!
        const lines = PET_LINES[cur.cat];
        const msg = lines[Math.floor(Math.random() * lines.length)] ?? lines[0];
        setBubbleX(motionRef.current.x);
        setBubbleSeq((s) => s + 1);
        setActive((prev) =>
          prev ? { ...prev, phase: "resting", petted: true, petMessage: `🌿 ${msg}`, showBubble: true } : null,
        );
        if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
        petTimerRef.current = window.setTimeout(() => {
          setActive((prev) => (prev ? { ...prev, petted: false } : null));
        }, 2000);
        return;
      }
      // If Bo is visiting or no cat is out, fresh bamboo secretly tempts Bo out!
      spawnPet("summon", undefined, {
        forceBo: true,
        instant: true,
        boPose: "eat_bamboo",
        petted: true,
        petMessage: line,
        showBubble: true,
      });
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
        spawnPet("summon", undefined, {
          forceBo: true,
          instant: true,
          balloon: "gold",
          boPose: "1st_solve",
          petted: true,
          petMessage: BO_SECRET_UNLOCK_LINE,
          showBubble: true,
        });
      }
    };

    window.PetCompanion = {
      celebrate: (verdict: VerdictKind = "AC") => {
        const line = pickBoVerdictLine(verdict);
        spawnPet("summon", undefined, {
          forceBo: true,
          instant: true,
          balloon: verdict === "AC" ? "green" : undefined,
          boPose: verdict === "AC" ? "celebrate" : "duck_debug",
          petted: verdict === "AC",
          petMessage: verdict === "AC" ? "🎉 ACCEPTED!" : null,
          tip: { id: `bo-verdict-${verdict}`, cat: "socks", kind: "praise", text: line },
          showBubble: true,
        });
      },
      showTip: () => {
        const cur = activeRef.current;
        if (cur && cur.phase !== "leaving") {
          const tip = pickArenaCatTip(cur.cat, pathnameRef.current, lastTipRef.current);
          lastTipRef.current = tip.id;
          setBubbleX(motionRef.current.x);
          setBubbleSeq((s) => s + 1);
          setActive((prev) => (prev ? { ...prev, tip, showBubble: true } : null));
        } else {
          const preferred = selectedPetRef.current;
          const cat = preferred !== "auto" ? preferred : pickRandomCat(lastCatRef.current);
          const tip = pickArenaCatTip(cat, pathnameRef.current, lastTipRef.current);
          lastTipRef.current = tip.id;
          spawnPet("summon", cat, { instant: true, tip, showBubble: true });
        }
      },
      summonBo: () => {
        spawnPet("summon", undefined, { forceBo: true });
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
  }, [enabled, hydrated, inContestPath, spawnPet]);

  // Smooth GPU-composited rAF movement loop (updates DOM transform directly; React state only on discrete changes).
  const activePhase = active?.phase;
  const isLoopNeeded =
    !inContestPath && active !== null && (activePhase === "entering" || activePhase === "leaving" || toyActive);

  useEffect(() => {
    if (!isLoopNeeded || prefersReducedMotion()) return;
    let raf = 0;
    let prev = performance.now();
    let strideAcc = 0;
    let lastFrame: 0 | 1 = activeRef.current?.walkFrame ?? 0;
    let lastDir: 1 | -1 = activeRef.current?.dir ?? 1;
    let lastChasing = activeRef.current?.chasing ?? false;
    let lastStaring = activeRef.current?.staring ?? false;
    let lastPhase = activeRef.current?.phase ?? "resting";

    const tick = (now: number) => {
      raf = 0;
      if (document.hidden) return;
      const cur = activeRef.current;
      if (!cur) return;

      const toy = toyStateRef.current;
      const chasingToy = toy.active && toy.mode !== "none" && cur.phase !== "leaving";
      if (!chasingToy && cur.phase !== "entering" && cur.phase !== "leaving") return;

      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const m = motionRef.current;

      if (chasingToy) {
        const nextM = stepPetChase(m, {
          targetX: toy.x,
          spriteWidth: SPRITE_SIZE,
          viewportWidth: vw,
          dt,
          nowMs: now,
          maxSpeed: CHASE_SPEED_PX_PER_SEC,
          laserStill: toy.mode === "laser" && Boolean(toy.laserStill),
        });
        motionRef.current = nextM;

        if (walkerRef.current) {
          walkerRef.current.style.transform = `translate3d(${nextM.x.toFixed(1)}px, 0, 0)`;
        }

        // Bat resting/low ball or catch falling snowflake when close
        const centerX = nextM.x + SPRITE_SIZE / 2;
        if (
          toy.mode === "ball" &&
          Math.abs(toy.x - centerX) < 34 &&
          toy.y > vh - 110 &&
          Math.abs(toy.vy) < 220 &&
          now - lastBatAtRef.current > 1800
        ) {
          lastBatAtRef.current = now;
          document.dispatchEvent(new CustomEvent(PET_BAT_BALL_EVENT, { detail: { dir: nextM.dir } }));
        } else if (
          toy.mode === "snow" &&
          Math.abs(toy.x - centerX) < 36 &&
          toy.y > vh - 145 &&
          now - lastBatAtRef.current > 950
        ) {
          lastBatAtRef.current = now;
          document.dispatchEvent(new CustomEvent(PET_CATCH_SNOW_EVENT, { detail: { flakeId: toy.flakeId } }));
          setActive((p) => (p ? { ...p, petted: true } : null));
          if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
          petTimerRef.current = window.setTimeout(() => {
            setActive((p) => (p ? { ...p, petted: false } : null));
          }, 650);
        }

        let nextFrame: 0 | 1 = lastFrame;
        if (nextM.chasing) {
          strideAcc += dt;
          if (strideAcc >= 0.14) {
            strideAcc = 0;
            nextFrame = lastFrame === 0 ? 1 : 0;
          }
        } else {
          strideAcc = 0;
        }

        if (
          nextFrame !== lastFrame ||
          nextM.dir !== lastDir ||
          nextM.chasing !== lastChasing ||
          nextM.staring !== lastStaring ||
          lastPhase !== "resting"
        ) {
          lastFrame = nextFrame;
          lastDir = nextM.dir;
          lastChasing = nextM.chasing;
          lastStaring = nextM.staring;
          lastPhase = "resting";
          setActive((p) =>
            p
              ? {
                  ...p,
                  phase: "resting",
                  dir: nextM.dir,
                  walkFrame: nextFrame,
                  chasing: nextM.chasing,
                  staring: nextM.staring,
                  showBubble: false,
                }
              : null,
          );
        }

        const shouldContinue =
          nextM.chasing ||
          Math.abs(nextM.vx) > 0.5 ||
          toy.mode === "snow" ||
          (toy.mode === "ball" && (Math.abs(toy.vx) > 0.5 || Math.abs(toy.vy) > 0.5));
        if (shouldContinue) {
          raf = window.requestAnimationFrame(tick);
        }
        return;
      }

      // Entering or leaving stroll (smooth constant pace, zero jitter).
      strideAcc += dt;
      let nextFrame: 0 | 1 = lastFrame;
      if (strideAcc >= 0.24) {
        strideAcc = 0;
        nextFrame = lastFrame === 0 ? 1 : 0;
      }

      const nextX = m.x + cur.dir * WALK_SPEED_PX_PER_SEC * dt;
      motionRef.current = { ...m, x: nextX, dir: cur.dir, chasing: false, staring: false };
      if (walkerRef.current) {
        walkerRef.current.style.transform = `translate3d(${nextX.toFixed(1)}px, 0, 0)`;
      }

      if (cur.phase === "entering") {
        const arrived = cur.dir === 1 ? nextX >= cur.targetX : nextX <= cur.targetX;
        if (arrived) {
          motionRef.current.x = cur.targetX;
          if (walkerRef.current) {
            walkerRef.current.style.transform = `translate3d(${cur.targetX.toFixed(1)}px, 0, 0)`;
          }
          lastPhase = "resting";
          lastChasing = false;
          lastStaring = false;
          setActive((p) => (p ? { ...p, phase: "resting", chasing: false, staring: false } : null));
          return;
        }
        if (nextFrame !== lastFrame) {
          lastFrame = nextFrame;
          setActive((p) => (p ? { ...p, walkFrame: nextFrame } : null));
        }
      } else if (cur.phase === "leaving") {
        const gone = cur.dir === 1 ? nextX > vw + 20 : nextX < -SPRITE_SIZE - 20;
        if (gone) {
          activeRef.current = null;
          setActive(null);
          return;
        }
        if (nextFrame !== lastFrame) {
          lastFrame = nextFrame;
          setActive((p) => (p ? { ...p, walkFrame: nextFrame } : null));
        }
      }

      raf = window.requestAnimationFrame(tick);
    };

    const start = () => {
      if (document.hidden || raf) return;
      prev = performance.now();
      raf = window.requestAnimationFrame(tick);
    };
    kickLoopRef.current = start;
    const onVisibility = () => {
      if (document.hidden) {
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
      } else {
        start();
      }
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      kickLoopRef.current = null;
      document.removeEventListener("visibilitychange", onVisibility);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [activePhase, activeVisitId, isLoopNeeded]);

  // Auto-hide open click bubbles after 6.5s (pauses on hover; resets timer on fresh click/tip).
  const isBubbleShown = Boolean(active?.showBubble);
  useEffect(() => {
    if (!isBubbleShown) return;
    const schedule = () => {
      bubbleTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current) {
          schedule();
          return;
        }
        setActive((cur) => (cur ? { ...cur, showBubble: false, petMessage: null } : null));
      }, 6500);
    };
    schedule();
    return () => {
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    };
  }, [isBubbleShown, activeVisitId, bubbleSeq]);

  // Auto-nap on idle visits or leave calmly after a quiet rest (only for random visits, never while playing with a toy).
  useEffect(() => {
    if (activePhase !== "resting") return;
    const cur = activeRef.current;
    if (!cur) return;

    const stayMs = cur.reason === "summon" ? 45_000 : 18_000;
    const scheduleLeave = () => {
      leaveTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current || toyStateRef.current.active || activeRef.current?.showBubble) {
          scheduleLeave();
          return;
        }
        if (cur.reason === "idle") {
          setActive((p) => (p ? { ...p, phase: "sleeping", showBubble: false } : null));
        } else {
          sendHome();
        }
      }, stayMs);
    };

    scheduleLeave();
    return () => {
      if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    };
  }, [activePhase, activeVisitId, sendHome]);

  const handlePet = () => {
    const cur = activeRef.current;
    if (!cur || cur.phase === "leaving") return;
    setBubbleX(motionRef.current.x);
    setBubbleSeq((s) => s + 1);

    setActive((prev) => {
      if (!prev) return null;
      if (prev.isBo) {
        const now = Date.now();
        const streak = now - boClickRef.current.lastAt < 2200 ? boClickRef.current.count + 1 : 1;
        boClickRef.current = { count: streak, lastAt: now };

        if (streak >= 5) {
          boClickRef.current = { count: 0, lastAt: now };
          return {
            ...prev,
            phase: "resting",
            balloon: "gold",
            boPose: "gold_medal",
            petted: true,
            petMessage: "🏆 ICPC 2018 World Finals Gold Medal!",
            tip: { id: "bo-secret", cat: "socks", kind: "praise", text: BO_SECRET_UNLOCK_LINE },
            showBubble: true,
          };
        }
        if (streak === 3) {
          const obs = BO_GLASSES_LINES[Math.floor(Math.random() * BO_GLASSES_LINES.length)] ?? BO_GLASSES_LINES[0];
          return {
            ...prev,
            phase: "resting",
            boPose: "coding",
            petted: true,
            petMessage: "👓 Glasses adjusted!",
            tip: { id: "bo-glasses", cat: "socks", kind: "praise", text: obs },
            showBubble: true,
          };
        }

        const petMessage = BO_PET_LINES[Math.floor(Math.random() * BO_PET_LINES.length)] ?? BO_PET_LINES[0];
        return {
          ...prev,
          phase: "resting",
          petted: true,
          petMessage,
          tip: null,
          showBubble: true,
        };
      }

      const lines = PET_LINES[prev.cat];
      const petMessage = lines[Math.floor(Math.random() * lines.length)] ?? lines[0];
      return {
        ...prev,
        phase: "resting",
        petted: true,
        petMessage,
        tip: null,
        showBubble: true,
      };
    });

    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    petTimerRef.current = window.setTimeout(() => {
      setActive((prev) => (prev ? { ...prev, petted: false } : null));
    }, 1800);
  };

  const handleAskTip = () => {
    setBubbleX(motionRef.current.x);
    setBubbleSeq((s) => s + 1);
    setActive((cur) => {
      if (!cur) return null;
      if (cur.isBo) {
        const nextLine = pickBoArenaLine(pathnameRef.current, new Date(), cur.tip?.id ?? lastTipRef.current);
        lastTipRef.current = nextLine.id;
        return {
          ...cur,
          tip: { id: nextLine.id, cat: "socks", kind: "praise", text: nextLine.text },
          showBubble: true,
        };
      }
      const nextTip = pickArenaCatTip(cur.cat, pathnameRef.current, cur.tip?.id ?? lastTipRef.current);
      lastTipRef.current = nextTip.id;
      return { ...cur, tip: nextTip, showBubble: true };
    });
  };

  const openDisableModal = useCallback(() => {
    if (shouldSkipDisableConfirm()) {
      setDisabled(true);
      return;
    }
    setPromptSeed((s) => s + 1);
    setConfirmOpen(true);
  }, [setDisabled]);

  const handleWakeSilent = useCallback(() => {
    if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
    wakeTimerRef.current = null;
    setDisabled(false);
  }, [setDisabled]);

  const handleToggleEnabled = useCallback(() => {
    if (enabled) {
      openDisableModal();
    } else {
      setDisabled(false);
      if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
      wakeTimerRef.current = window.setTimeout(() => {
        wakeTimerRef.current = null;
        summonCat();
      }, 100);
    }
  }, [enabled, openDisableModal, setDisabled]);

  const handleSelectPet = useCallback(
    (next: SelectedPetPreference) => {
      setSelectedPet(next);
      if (!enabled) {
        setDisabled(false);
        if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
        wakeTimerRef.current = window.setTimeout(() => {
          wakeTimerRef.current = null;
          summonCat(next === "auto" ? undefined : next);
        }, 80);
      } else {
        spawnPet("summon", next === "auto" ? undefined : next);
      }
    },
    [enabled, setDisabled, setSelectedPet, spawnPet],
  );

  if (!hydrated) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const bubbleWidth = 264;
  const bubbleLeft = Math.max(
    12,
    Math.min(vw - bubbleWidth - 12, Math.round(bubbleX + SPRITE_SIZE / 2 - bubbleWidth / 2)),
  );

  const isBo = Boolean(active?.isBo);
  const profile = active ? (isBo ? BO_PROFILE : CATS[active.cat]) : null;
  const isWalking = Boolean(
    active && (active.phase === "entering" || active.phase === "leaving" || active.chasing),
  );
  const pose: CatPose = !active
    ? "sit"
    : active.petted
      ? "happy"
      : active.staring
        ? "sit"
        : isWalking
          ? active.walkFrame === 0
            ? "walk1"
            : "walk2"
          : active.phase === "sleeping"
            ? "sleep"
            : "sit";
  const pandaPose: PandaPose = !active
    ? "sit"
    : isWalking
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
              : "sit";
  const motionClass = !active
    ? ""
    : active.chasing
      ? "pet-chase-bob"
      : isWalking
        ? "pet-walk-bob"
        : active.phase === "sleeping"
          ? ""
          : "pet-idle-breathe";

  return (
    <>
      <PetToyOverlay
        enabled={enabled}
        visible={!inContestPath}
        pets={unlockedCats}
        selectedPet={selectedPet}
        onSelectPet={handleSelectPet}
        onToggleEnabled={handleToggleEnabled}
        onWakeSilent={handleWakeSilent}
        mobileFloorOffset={72}
        shopHref="/shop"
        shopLabel="Cat Shop"
        positionClassName="right-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-3"
      />

      {enabled && !inContestPath && active && profile && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 md:bottom-2"
          onPointerEnter={() => {
            hoveredRef.current = true;
          }}
          onPointerLeave={() => {
            hoveredRef.current = false;
          }}
        >
          {/* Compact on-click bubble (silent until user clicks/pets or triggers a secret) */}
          {active.showBubble && (
            <div
              style={{ left: bubbleLeft, width: bubbleWidth }}
              className="cat-bubble pointer-events-auto absolute bottom-[66px] rounded-[2px] border-2 border-line bg-panel p-2.5 text-xs text-ink shadow-[var(--shadow-pixel-sm)]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Badge tone="info">
                    {isBo ? "🐼" : "🐾"} {profile.name}
                  </Badge>
                  {isBo && <Badge tone="warning">Secret</Badge>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={handleAskTip}
                    className="cursor-pointer rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink/70 hover:bg-subtle hover:text-acm focus-visible:outline-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                    title="Ask for a tip"
                  >
                    💡 Tip
                  </button>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => setActive((p) => (p ? { ...p, showBubble: false, petMessage: null } : null))}
                    className="h-6 w-6 text-sm leading-none pointer-coarse:h-11 pointer-coarse:w-11"
                    aria-label={`Close ${profile.name}'s message`}
                  >
                    ×
                  </Button>
                </div>
              </div>

              {active.petMessage && (
                <p className="mt-1.5 font-mono text-[11px] font-semibold text-acm-dark">♥ {active.petMessage}</p>
              )}

              {active.tip && (
                <p className="mt-1 leading-relaxed text-ink/90">{active.tip.text}</p>
              )}

              {active.tip?.href && (
                <div className="mt-2 border-t border-line-soft pt-1.5">
                  <Link
                    href={active.tip.href}
                    onClick={sendHome}
                    className="font-mono text-[11px] font-semibold text-acm-dark hover:underline"
                  >
                    {active.tip.hrefLabel ?? "OPEN ▶"}
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Smooth GPU-driven roaming pet */}
          <button
            ref={walkerRef}
            type="button"
            onClick={handlePet}
            className="pet-walker-gpu pointer-events-auto inline-flex cursor-pointer items-end p-1 focus-visible:outline-2 focus-visible:outline-amber"
            aria-label={`Pet ${profile.name} (${profile.tagline})`}
            title={
              isBo
                ? "Click Bo to pet (3× adjusts glasses, 5× Beijing surprise!)"
                : `Click to pet ${profile.name}`
            }
          >
            {isBo ? (
              <span className={`relative inline-flex items-end ${motionClass}`}>
                <PandaSprite
                  pose={pandaPose}
                  size={SPRITE_SIZE}
                  flip={active.dir === -1 && (isWalking || active.staring)}
                  animate={false}
                  decorative
                />
                {active.balloon && pandaPose !== "1st_solve" && pandaPose !== "celebrate" && (
                  <span className="-ml-2 mb-6">
                    <IcpcBalloonSprite tone={active.balloon} size={22} />
                  </span>
                )}
              </span>
            ) : (
              <span className={motionClass}>
                <CatSprite
                  cat={active.cat}
                  pose={pose}
                  outfit={active.outfit}
                  size={SPRITE_SIZE}
                  flip={active.dir === -1 && (isWalking || active.staring)}
                  animate={false}
                  decorative
                />
              </span>
            )}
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

/** Compact footer button to toggle pets on/off. */
export function CatFooterButton() {
  const { hydrated, enabled, setDisabled } = useCatsPreference();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);
  const wakeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
    };
  }, []);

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
            if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
            wakeTimerRef.current = window.setTimeout(() => {
              wakeTimerRef.current = null;
              summonCat();
            }, 100);
          }
        }}
        className="hover:text-paper hover:underline"
        title={enabled ? "Send PXL's pets to nap" : "Wake PXL's pets up"}
      >
        🐾 {enabled ? "Pets: on" : "Pets: off"}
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
 * Settings & Help panel card built with @pxl/ui primitives: lets visitors pick their
 * active pet (synced with the Petting Zoo corner) or toggle pets on/off.
 */
export function CatPreferenceToggle() {
  const { hydrated, enabled, setDisabled } = useCatsPreference();
  const { selectedPet, setSelectedPet } = useSelectedPet();
  const { unlockedCats } = useCatWardrobe();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);
  const [pettedCat, setPettedCat] = useState<CatId | null>(null);
  const petTimerRef = useRef<number | null>(null);
  const wakeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
      if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
    };
  }, []);

  if (!hydrated) return null;

  const selectCard = (id: CatId) => {
    setPettedCat(id);
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    petTimerRef.current = window.setTimeout(() => setPettedCat((cur) => (cur === id ? null : cur)), 1400);
    setSelectedPet(id);
    if (!enabled) {
      setDisabled(false);
      if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
      wakeTimerRef.current = window.setTimeout(() => {
        wakeTimerRef.current = null;
        summonCat(id);
      }, 100);
    } else {
      summonCat(id);
    }
  };

  return (
    <>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-title">🐾 Petting Zoo Companions</p>
              <Badge tone={enabled ? "success" : "neutral"}>{enabled ? "Awake" : "Napping"}</Badge>
            </div>
            <p className="text-xs text-ink/75">
              Pick your favorite pet below or from the bottom-right Petting Zoo corner. They roam quietly until you click them.
            </p>
          </div>
          <Button
            size="sm"
            variant={enabled ? "secondary" : "primary"}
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
                if (wakeTimerRef.current) window.clearTimeout(wakeTimerRef.current);
                wakeTimerRef.current = window.setTimeout(() => {
                  wakeTimerRef.current = null;
                  summonCat();
                }, 100);
              }
            }}
          >
            {enabled ? "Send to nap" : "Wake pets up 🐾"}
          </Button>
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          {unlockedCats.map((id) => {
            const c = CATS[id];
            const isHappy = pettedCat === id;
            const isSelected = enabled && selectedPet === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => selectCard(id)}
                aria-pressed={isSelected}
                className={`flex cursor-pointer items-center gap-2.5 rounded-[2px] border-[1.5px] p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-amber ${
                  isSelected
                    ? "border-acm bg-sky/45 shadow-[var(--shadow-pixel-sm)]"
                    : "border-line-soft bg-panel hover:border-line/60 hover:bg-subtle"
                }`}
                title={`Select ${c.name} as your active pet`}
              >
                <CatSprite cat={id} pose={isHappy ? "happy" : "sit"} outfit={PERCH_OUTFITS[id]} size={50} decorative />
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 font-mono text-xs font-bold text-title">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-[1px]"
                      style={{ backgroundColor: c.accent }}
                      aria-hidden="true"
                    />
                    {c.name}
                  </p>
                  <p className="text-[11px] leading-snug text-ink/75">{c.tagline}</p>
                </div>
              </button>
            );
          })}
        </div>
      </Card>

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
 * Compact crew sitting next to PXL on the Arena home hero.
 * Clicking a cat pets them and selects them as your active companion.
 */
export function CatCrewPerch() {
  const { hydrated, enabled } = useCatsPreference();
  const { setSelectedPet } = useSelectedPet();
  const { wardrobe, unlockedCats } = useCatWardrobe();
  const [petted, setPetted] = useState<CatId | null>(null);
  const [outfits, setOutfits] = useState<Record<CatId, CatOutfit | undefined>>(PERCH_OUTFITS);
  const petTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    };
  }, []);

  // Gently swap one kitty's outfit occasionally (only for cats set to Auto-swap in wardrobe).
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
    }, 24_000);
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
              setSelectedPet(id);
              summonCat(id);
            }}
            className="group flex cursor-pointer flex-col items-center gap-0.5 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-amber"
            title={`${c.name} (${c.tagline}) — click to pick & say hi!`}
          >
            <CatSprite cat={id} pose={petted === id ? "happy" : "sit"} outfit={shownOutfit} size={56} decorative />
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

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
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
        ? `ALL ${totalProblems} lecture problems solved! ${profile.name} is celebrating!`
        : totalProblems > 0 && solvedCount > 0
          ? `${solvedCount}/${totalProblems} problems down! ${profile.name} is cheering you on!`
          : `${profile.name} is your trainer's Lecture Friend today — click to pet for good luck!`;

  return (
    <Card padding="sm" className="flex flex-wrap items-center gap-3">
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
        <CatSprite cat={cat} pose={petted || finished ? "happy" : "sit"} outfit={outfit} size={54} decorative />
      </button>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 font-pixel text-[9px] text-title">
            <span
              className="inline-block h-2 w-2 shrink-0 rounded-[1px]"
              style={{ backgroundColor: profile.accent }}
              aria-hidden="true"
            />
            {profile.name.toUpperCase()}
          </span>
          <Badge tone="neutral">🐾 Lecture Friend</Badge>
        </div>
        <p className="font-mono text-xs text-ink/85">{line}</p>
      </div>
    </Card>
  );
}

/** Playful cat hanging out with a toy next to PXL in empty states across the Arena. */
export function EmptyStateCat({ mood = "idle" }: { mood?: "idle" | "happy" | "sleep" }) {
  const { hydrated, enabled } = useCatsPreference();
  const [petted, setPetted] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!hydrated || !enabled) return null;

  const cat: CatId = mood === "sleep" ? "socks" : mood === "happy" ? "luna" : "whiskers";
  const toy = mood === "sleep" ? "box" : mood === "happy" ? "yarn" : "mouse";
  const pose: CatPose = petted ? "happy" : mood === "sleep" ? "sleep" : "sit";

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
      <span className="pet-idle-breathe">
        <CatSprite cat={cat} pose={pose} outfit={PERCH_OUTFITS[cat]} size={54} decorative />
      </span>
      <span className="mb-0.5">
        <CatToy toy={toy} size={22} />
      </span>
    </button>
  );
}
