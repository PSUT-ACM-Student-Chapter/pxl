"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Badge, Button } from "@pxl/ui";
import { Dialog } from "@pxl/ui/Dialog";
import { captureIdeEvent } from "@/components/PostHogAnalytics";
import {
  CAT_IDS,
  CAT_OUTFIT_IDS,
  CAT_OUTFITS,
  CATS,
  CATS_DISABLED_KEY,
  CATS_PREF_EVENT,
  CATS_SELECTED_EVENT,
  CATS_SELECTED_KEY,
  IDLE_TRIGGER_MS,
  INITIAL_RANDOM_MAX_MS,
  INITIAL_RANDOM_MIN_MS,
  PET_LINES,
  RANDOM_MAX_MS,
  RANDOM_MIN_MS,
  isCatId,
  pickDisablePrompt,
  pickIdeCatTip,
  pickRandomCat,
  type CatId,
  type CatOutfit,
  type CatPose,
  type IdeCatTip,
  type SelectedPetPreference,
} from "@/lib/cats";
import {
  BO_BAMBOO_LINES,
  BO_GLASSES_LINES,
  BO_PET_LINES,
  BO_PROFILE,
  BO_SECRET_UNLOCK_LINE,
  boIdeCameoChance,
  pickBoIdeLine,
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
import { CatSprite, IcpcBalloonSprite } from "@pxl/ui/pets";
import { PandaSprite } from "@pxl/ui/pets";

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
export function useIdeCatsPreference() {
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
export function useIdeSelectedPet() {
  const selectedPet = useSyncExternalStore<SelectedPetPreference>(
    subscribeSelectedPet,
    readSelectedPet,
    () => "auto",
  );
  const setSelectedPet = useCallback((next: SelectedPetPreference) => writeSelectedPet(next), []);
  return { selectedPet, setSelectedPet };
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Playful confirmation dialog built with @pxl/ui/Dialog whenever a user sends IDE pets to nap. */
export function IdeDisableCatsModal({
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
          You can wake them back up anytime from the Petting Zoo corner or ⚙ Prefs.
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

export interface ActiveIdeCat {
  visitId: number;
  cat: CatId;
  /** True when the secret ICPC 2018 Beijing panda Bo is visiting. */
  isBo?: boolean;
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
  /** Silent until clicked or secret unlock. */
  tip: IdeCatTip | null;
  showBubble: boolean;
  balloon?: "gold" | "green";
  boPose?: PandaPose;
}

const SPRITE_SIZE = 54;
const WALK_SPEED = 74;
const CHASE_SPEED = 205;

const DEFAULT_OUTFITS: Record<CatId, CatOutfit | undefined> = {
  luna: undefined,
  whiskers: "scarf",
  socks: undefined,
};

export function useIdeCatController({
  presenting,
  blocked,
  contestMode = false,
}: {
  presenting: boolean;
  blocked: boolean;
  contestMode?: boolean;
}) {
  const { hydrated, enabled, setDisabled } = useIdeCatsPreference();
  const { selectedPet, setSelectedPet } = useIdeSelectedPet();
  const [active, setActive] = useState<ActiveIdeCat | null>(null);
  const [bubbleX, setBubbleX] = useState(80);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);
  const [toyActive, setToyActive] = useState(false);
  const [bubbleSeq, setBubbleSeq] = useState(0);

  const activeRef = useRef<ActiveIdeCat | null>(null);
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
  const pendingSummonRef = useRef<CatId | "auto" | null>(null);
  const selectedPetRef = useRef<SelectedPetPreference>(selectedPet);
  const layoutRef = useRef({ presenting, blocked, contestMode, enabled });
  const petTimerRef = useRef<number | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const kickLoopRef = useRef<(() => void) | null>(null);
  const toyRef = useRef<ToyBroadcast>({
    mode: "none",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    active: false,
  });
  const boClicksRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const lastBatRef = useRef(0);
  const secretBufRef = useRef("");

  useEffect(() => {
    activeRef.current = active;
    if (!active) hoveredRef.current = false;
  }, [active]);

  useEffect(() => {
    selectedPetRef.current = selectedPet;
  }, [selectedPet]);

  useEffect(() => {
    layoutRef.current = { presenting, blocked, contestMode, enabled };
  }, [presenting, blocked, contestMode, enabled]);

  const clearVisitTimers = useCallback(() => {
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    petTimerRef.current = null;
    bubbleTimerRef.current = null;
    leaveTimerRef.current = null;
  }, []);

  const dismissCat = useCallback(() => {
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

  const pickTargetX = (vw: number) => {
    const minX = Math.min(80, Math.max(20, Math.round(vw * 0.08)));
    const maxX = Math.max(minX + 20, vw - SPRITE_SIZE - 190);
    return Math.round(minX + Math.random() * Math.max(20, maxX - minX));
  };

  const spawnCat = useCallback(
    (
      reason: "idle" | "random" | "summon",
      forcedCat?: CatId,
      override?: {
        instant?: boolean;
        forceBo?: boolean;
        forToy?: boolean;
        showBubble?: boolean;
        petMessage?: string | null;
        tip?: IdeCatTip | null;
        balloon?: "gold" | "green";
        boPose?: PandaPose;
        petted?: boolean;
      },
    ) => {
      const { presenting: pres, blocked: blk, contestMode: inContest, enabled: isOn } = layoutRef.current;
      if (!isOn || pres || blk || document.hidden) return;
      if (activeRef.current && activeRef.current.phase !== "leaving" && reason !== "summon") return;

      clearVisitTimers();
      hoveredRef.current = false;

      const vw = window.innerWidth;
      const isBo =
        !inContest &&
        (Boolean(override?.forceBo) ||
          (!forcedCat &&
            selectedPetRef.current === "auto" &&
            !override?.forToy &&
            (reason === "random" || reason === "idle") &&
            Math.random() < boIdeCameoChance()));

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
        const entry: ActiveIdeCat = {
          visitId: visitSeqRef.current,
          cat: "socks",
          isBo: true,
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
          balloon: override?.balloon,
          boPose: override?.boPose,
        };
        activeRef.current = entry;
        setActive(entry);
        return;
      }

      const preferred = selectedPetRef.current;
      const cat: CatId =
        forcedCat ?? (preferred !== "auto" ? preferred : pickRandomCat(lastCatRef.current));
      lastCatRef.current = cat;

      const entry: ActiveIdeCat = {
        visitId: visitSeqRef.current,
        cat,
        outfit: DEFAULT_OUTFITS[cat],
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
    [clearVisitTimers],
  );

  // Apply initial DOM position synchronously before paint whenever a new visit mounts.
  const activeVisitId = active?.visitId;
  useLayoutEffect(() => {
    if (!activeVisitId) return;
    if (walkerRef.current) {
      walkerRef.current.style.transform = `translate3d(${motionRef.current.x.toFixed(1)}px, 0, 0)`;
    }
  }, [activeVisitId]);

  // Summon right after re-enabling pets.
  useEffect(() => {
    if (enabled && hydrated && pendingSummonRef.current !== null) {
      const target = pendingSummonRef.current;
      pendingSummonRef.current = null;
      const t = window.setTimeout(() => spawnCat("summon", target === "auto" ? undefined : target), 100);
      return () => window.clearTimeout(t);
    }
  }, [enabled, hydrated, spawnCat]);

  // Clear immediately when disabled or in presentation/contest mode (resets ghost toy state too).
  useEffect(() => {
    if (!enabled || presenting || blocked) {
      clearVisitTimers();
      hoveredRef.current = false;
      toyRef.current = { mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false };
      activeRef.current = null;
      const t = window.setTimeout(() => {
        setToyActive(false);
        setActive(null);
      }, 0);
      return () => window.clearTimeout(t);
    }
  }, [blocked, clearVisitTimers, enabled, presenting]);

  // 90s idle trigger + calm random pass-by scheduler.
  useEffect(() => {
    if (!hydrated || !enabled || presenting || blocked) return;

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

      if (activeRef.current?.reason === "idle" && activeRef.current.phase === "sleeping") {
        dismissCat();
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

    resetIdle();
    scheduleRandom(true);

    window.addEventListener("pointerdown", resetIdle, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("keydown", resetIdle, { passive: true });
    window.addEventListener("touchstart", resetIdle, { passive: true });

    return () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      if (randomTimer) window.clearTimeout(randomTimer);
      window.removeEventListener("pointerdown", resetIdle);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", resetIdle);
      window.removeEventListener("touchstart", resetIdle);
      clearVisitTimers();
    };
  }, [blocked, clearVisitTimers, dismissCat, enabled, hydrated, presenting, spawnCat]);

  // Toy listener, treat/bamboo snack Easter egg, secret "icpc"/"2018" code, and window.PetCompanion API.
  useEffect(() => {
    if (!hydrated || !enabled || presenting || blocked) return;

    const onToyState = (e: Event) => {
      const detail = (e as CustomEvent<ToyBroadcast>).detail;
      if (!detail) return;
      const wasActive = toyRef.current.active;
      toyRef.current = detail;
      if (detail.active !== wasActive) setToyActive(detail.active);
      if (!detail.active && wasActive) {
        motionRef.current = { ...motionRef.current, vx: 0, chasing: false, staring: false };
        setActive((prev) => (prev && (prev.chasing || prev.staring) ? { ...prev, chasing: false, staring: false } : prev));
        return;
      }
      if (detail.active && !wasActive) {
        const cur = activeRef.current;
        if (!cur || cur.phase === "leaving") {
          spawnCat("summon", undefined, { forToy: true, instant: true });
        } else if (cur.showBubble) {
          setActive((prev) => (prev ? { ...prev, showBubble: false } : null));
        }
      }
      if (detail.active) kickLoopRef.current?.();
    };

    const onSnack = () => {
      const cur = activeRef.current;
      if (cur && cur.phase !== "leaving" && !cur.isBo) {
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
      if (!layoutRef.current.contestMode) {
        const line = BO_BAMBOO_LINES[Math.floor(Math.random() * BO_BAMBOO_LINES.length)] ?? BO_BAMBOO_LINES[0];
        spawnCat("summon", undefined, {
          forceBo: true,
          instant: true,
          boPose: "eat_bamboo",
          petted: true,
          petMessage: line,
          showBubble: true,
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          Boolean(target.closest(".cm-editor")))
      ) {
        return;
      }
      if (e.key.length !== 1) return;
      secretBufRef.current = (secretBufRef.current + e.key).slice(-8);
      if (matchSecretCodeBuffer(secretBufRef.current) && !layoutRef.current.contestMode) {
        secretBufRef.current = "";
        spawnCat("summon", undefined, {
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

    const api = {
      celebrate: (verdict: VerdictKind = "AC") => {
        const line = pickBoVerdictLine(verdict);
        spawnCat("summon", undefined, {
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
          const tip = pickIdeCatTip(cur.cat, lastTipRef.current);
          lastTipRef.current = tip.id;
          setBubbleX(motionRef.current.x);
          setBubbleSeq((s) => s + 1);
          setActive((prev) => (prev ? { ...prev, tip, showBubble: true } : null));
        } else {
          const preferred = selectedPetRef.current;
          const cat = preferred !== "auto" ? preferred : pickRandomCat(lastCatRef.current);
          const tip = pickIdeCatTip(cat, lastTipRef.current);
          lastTipRef.current = tip.id;
          spawnCat("summon", cat, { instant: true, tip, showBubble: true });
        }
      },
      summonBo: () => {
        spawnCat("summon", undefined, { forceBo: true });
      },
    };
    (window as unknown as { PetCompanion?: typeof api }).PetCompanion = api;

    document.addEventListener(PET_TOY_STATE_EVENT, onToyState);
    document.addEventListener(PET_SNACK_EVENT, onSnack);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener(PET_TOY_STATE_EVENT, onToyState);
      document.removeEventListener(PET_SNACK_EVENT, onSnack);
      window.removeEventListener("keydown", onKeyDown);
      delete (window as unknown as { PetCompanion?: typeof api }).PetCompanion;
    };
  }, [blocked, enabled, hydrated, presenting, spawnCat]);

  // Smooth GPU-composited rAF movement loop (identical to Arena's zero-jank engine).
  const activePhase = active?.phase;
  const isLoopNeeded =
    !presenting && !blocked && active !== null && (activePhase === "entering" || activePhase === "leaving" || toyActive);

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

      const toy = toyRef.current;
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
          maxSpeed: CHASE_SPEED,
          laserStill: toy.mode === "laser" && Boolean(toy.laserStill),
        });
        motionRef.current = nextM;

        if (walkerRef.current) {
          walkerRef.current.style.transform = `translate3d(${nextM.x.toFixed(1)}px, 0, 0)`;
        }

        const centerX = nextM.x + SPRITE_SIZE / 2;
        if (
          toy.mode === "ball" &&
          Math.abs(toy.x - centerX) < 34 &&
          toy.y > vh - 125 &&
          Math.abs(toy.vy) < 220 &&
          now - lastBatRef.current > 1800
        ) {
          lastBatRef.current = now;
          document.dispatchEvent(new CustomEvent(PET_BAT_BALL_EVENT, { detail: { dir: nextM.dir } }));
        } else if (
          toy.mode === "snow" &&
          Math.abs(toy.x - centerX) < 36 &&
          toy.y > vh - 160 &&
          now - lastBatRef.current > 950
        ) {
          lastBatRef.current = now;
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

      strideAcc += dt;
      let nextFrame: 0 | 1 = lastFrame;
      if (strideAcc >= 0.24) {
        strideAcc = 0;
        nextFrame = lastFrame === 0 ? 1 : 0;
      }

      const nextX = m.x + cur.dir * WALK_SPEED * dt;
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

  // Auto-hide open click bubble after 6.5s (resets on fresh click/tip).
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

  // Auto-nap on idle visits or leave calmly after resting.
  useEffect(() => {
    if (activePhase !== "resting") return;
    const cur = activeRef.current;
    if (!cur) return;

    const stayMs = cur.reason === "summon" ? 45_000 : 18_000;
    const scheduleLeave = () => {
      leaveTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current || toyRef.current.active || activeRef.current?.showBubble) {
          scheduleLeave();
          return;
        }
        if (cur.reason === "idle") {
          setActive((prev) => (prev ? { ...prev, phase: "sleeping", showBubble: false } : null));
        } else {
          dismissCat();
        }
      }, stayMs);
    };

    scheduleLeave();
    return () => {
      if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    };
  }, [activePhase, activeVisitId, dismissCat]);

  const petCat = useCallback(() => {
    const cur = activeRef.current;
    if (!cur || cur.phase === "leaving") return;
    captureIdeEvent("ide_pet_interacted", { action: "pet", pet: cur.isBo ? "bo" : cur.cat });
    setBubbleX(motionRef.current.x);
    setBubbleSeq((s) => s + 1);

    setActive((prev) => {
      if (!prev) return null;
      if (prev.isBo) {
        const now = Date.now();
        const streak = now - boClicksRef.current.lastAt < 2200 ? boClicksRef.current.count + 1 : 1;
        boClicksRef.current = { count: streak, lastAt: now };

        if (streak >= 5) {
          boClicksRef.current = { count: 0, lastAt: now };
          return {
            ...prev,
            phase: "resting",
            petted: true,
            balloon: "gold",
            boPose: "gold_medal",
            petMessage: "🏆 Beijing 2018 World Finals Gold Medal!",
            tip: { id: "bo-gold", cat: "socks", kind: "praise", text: BO_SECRET_UNLOCK_LINE },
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
      setActive((curState) => (curState ? { ...curState, petted: false } : null));
    }, 1800);
  }, []);

  const askTip = useCallback(() => {
    setBubbleX(motionRef.current.x);
    setBubbleSeq((s) => s + 1);
    setActive((cur) => {
      if (!cur) return null;
      if (cur.isBo) {
        const nextLine = pickBoIdeLine(new Date(), cur.tip?.id ?? lastTipRef.current);
        lastTipRef.current = nextLine.id;
        return {
          ...cur,
          tip: { id: nextLine.id, cat: "socks", kind: "praise", text: nextLine.text },
          showBubble: true,
        };
      }
      const tip = pickIdeCatTip(cur.cat, cur.tip?.id ?? lastTipRef.current);
      lastTipRef.current = tip.id;
      return { ...cur, tip, showBubble: true };
    });
  }, []);

  const closeBubble = useCallback(() => {
    setActive((cur) => (cur ? { ...cur, showBubble: false, petMessage: null } : null));
  }, []);

  const selectPet = useCallback(
    (next: SelectedPetPreference) => {
      setSelectedPet(next);
      if (!enabled) {
        pendingSummonRef.current = next;
        setDisabled(false);
      } else {
        spawnCat("summon", next === "auto" ? undefined : next);
      }
    },
    [enabled, setDisabled, setSelectedPet, spawnCat],
  );

  const wakeSilent = useCallback(() => {
    pendingSummonRef.current = null;
    setDisabled(false);
  }, [setDisabled]);

  const requestToggle = useCallback(() => {
    if (enabled) {
      if (shouldSkipDisableConfirm()) {
        setDisabled(true);
        return;
      }
      setPromptSeed((s) => s + 1);
      setConfirmOpen(true);
    } else {
      pendingSummonRef.current = selectedPetRef.current;
      setDisabled(false);
    }
  }, [enabled, setDisabled]);

  const confirmDisable = useCallback(() => {
    setDisabled(true);
    setConfirmOpen(false);
  }, [setDisabled]);

  const cancelDisable = useCallback(() => {
    setConfirmOpen(false);
  }, []);

  const setHovered = useCallback((h: boolean) => {
    hoveredRef.current = h;
  }, []);

  return {
    hydrated,
    enabled,
    selectedPet,
    selectPet,
    wakeSilent,
    active,
    walkerRef,
    bubbleX,
    confirmOpen,
    promptSeed,
    petCat,
    askTip,
    closeBubble,
    dismissCat,
    requestToggle,
    confirmDisable,
    cancelDisable,
    setHovered,
  };
}

/** Smooth bottom-edge roaming companion for PXL IDE (silent until clicked). */
export function IdeCatWalker({
  active,
  walkerRef,
  bubbleX,
  onPet,
  onAskTip,
  onCloseBubble,
  onHoverChange,
}: {
  active: ActiveIdeCat;
  walkerRef: React.RefObject<HTMLButtonElement | null>;
  bubbleX: number;
  onPet: () => void;
  onAskTip: () => void;
  onCloseBubble: () => void;
  onHoverChange: (hovered: boolean) => void;
}) {
  const isBo = Boolean(active.isBo);
  const profile = isBo ? BO_PROFILE : CATS[active.cat];
  const isWalking = active.phase === "entering" || active.phase === "leaving" || active.chasing;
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
          : "sit";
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
            : "sit";
  const motionClass = active.chasing
    ? "pet-chase-bob"
    : isWalking
      ? "pet-walk-bob"
      : active.phase === "sleeping"
        ? ""
        : "pet-idle-breathe";

  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const bubbleWidth = 264;
  const bubbleLeft = Math.max(
    12,
    Math.min(vw - bubbleWidth - 12, Math.round(bubbleX + SPRITE_SIZE / 2 - bubbleWidth / 2)),
  );

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-7 z-30"
      onPointerEnter={() => onHoverChange(true)}
      onPointerLeave={() => onHoverChange(false)}
    >
      {active.showBubble && (
        <div
          style={{ left: bubbleLeft, width: bubbleWidth }}
          className="cat-bubble pointer-events-auto absolute bottom-[60px] rounded-[2px] border-2 border-line bg-panel p-2.5 text-xs text-ink shadow-[var(--shadow-pixel-sm)]"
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
                onClick={onAskTip}
                className="cursor-pointer rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink/70 hover:bg-subtle hover:text-acm focus-visible:outline-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                title="Ask for a tip"
              >
                💡 Tip
              </button>
              <Button
                size="icon"
                variant="ghost"
                onClick={onCloseBubble}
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
          {active.tip && <p className="mt-1 leading-relaxed text-ink/90">{active.tip.text}</p>}
        </div>
      )}

      <button
        ref={walkerRef}
        type="button"
        onClick={onPet}
        className="pet-walker-gpu pointer-events-auto inline-flex cursor-pointer items-end p-1 focus-visible:outline-2 focus-visible:outline-amber"
        aria-label={`Pet ${profile.name} (${profile.tagline})`}
        title={
          isBo
            ? "Click Bo to pet (3× adjusts glasses, 5× Beijing surprise!)"
            : `Click to pet ${profile.name}`
        }
      >
        {isBo ? (
          <span className={`inline-flex items-end gap-0.5 ${motionClass}`}>
            <PandaSprite
              pose={pandaPose}
              size={SPRITE_SIZE}
              flip={active.dir === -1 && (isWalking || active.staring)}
              animate={false}
              decorative
            />
            {active.balloon && pandaPose !== "1st_solve" && pandaPose !== "celebrate" && (
              <span className="mb-3">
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
  );
}

const DEFAULT_WAIT_OUTFITS: Record<CatId, CatOutfit | undefined> = {
  luna: undefined,
  whiskers: undefined,
  socks: "bowtie",
};

/**
 * Calm waiting state in the IDE OUTPUT panel before the first run.
 * Clicking any cat pets them and picks them as your active Petting Zoo buddy.
 */
export function IdeWaitingCats({
  enabled,
  running,
  selectedPet,
  onSelectPet,
  onOpenDuck,
}: {
  enabled: boolean;
  running: boolean;
  selectedPet: SelectedPetPreference;
  onSelectPet: (pet: CatId) => void;
  onOpenDuck?: () => void;
}) {
  const [petted, setPetted] = useState<CatId | null>(null);
  const [outfits, setOutfits] = useState<Record<CatId, CatOutfit | undefined>>(DEFAULT_WAIT_OUTFITS);
  const [boast, setBoast] = useState<string | null>(null);
  const petTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    };
  }, []);

  if (!enabled) {
    return (
      <p className="px-1 py-4 text-center text-sm text-ink/60">
        {running ? "Running…" : "Press ▶ Run (Ctrl/⌘+Enter) and the output shows up here."}
      </p>
    );
  }

  const pickAndPet = (id: CatId) => {
    setPetted(id);
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    petTimerRef.current = window.setTimeout(() => setPetted((cur) => (cur === id ? null : cur)), 1400);
    const cur = outfits[id];
    const idx = cur ? CAT_OUTFIT_IDS.indexOf(cur) : -1;
    const next = idx + 1 >= CAT_OUTFIT_IDS.length ? undefined : CAT_OUTFIT_IDS[idx + 1];
    setOutfits((prev) => ({ ...prev, [id]: next }));
    setBoast(next ? CAT_OUTFITS[next].boast(CATS[id].name) : `${CATS[id].name} is keeping it classic!`);
    onSelectPet(id);
  };

  return (
    <div className="my-0.5 flex flex-col items-center gap-1 rounded-[2px] border-[1.5px] border-dashed border-line-soft bg-surface px-1.5 py-1.5 text-center sm:px-2.5 sm:py-2">
      <div className="flex flex-wrap items-end justify-center gap-1 sm:gap-2.5">
        {CAT_IDS.map((id) => {
          const c = CATS[id];
          const pose: CatPose = petted === id ? "happy" : "sit";
          const isSelected = selectedPet === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => pickAndPet(id)}
              aria-pressed={isSelected}
              className={`group flex cursor-pointer flex-col items-center gap-0.5 rounded-[2px] px-1 py-0.5 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-amber sm:px-1.5 ${
                isSelected ? "bg-sky/40 ring-1 ring-acm" : ""
              }`}
              title={`Click to pick & pet ${c.name}`}
            >
              <span className={running ? "pet-walk-bob" : ""}>
                <CatSprite cat={id} pose={pose} outfit={outfits[id]} size={32} decorative />
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-title">
                <span
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-[1px]"
                  style={{ backgroundColor: c.accent }}
                  aria-hidden="true"
                />
                {c.name}
              </span>
            </button>
          );
        })}
      </div>
      <p className="font-mono text-[11px] leading-snug text-ink/80">
        {running ? "Compiling & running…" : "▶ Run (Ctrl/⌘+Enter) · pick a pet"}
      </p>
      {boast && <p className="font-mono text-[11px] font-semibold text-acm-dark">{boast}</p>}
      {!running && onOpenDuck && (
        <Button
          size="sm"
          variant="secondary"
          onClick={onOpenDuck}
          className="max-w-full"
          title="Talk through a bug with a pet & rubber ducky"
        >
          🦆 <span className="hidden sm:inline">Rubber </span>Duck Debug
        </Button>
      )}
    </div>
  );
}
