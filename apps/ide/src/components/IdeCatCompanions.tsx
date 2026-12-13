"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CAT_IDS,
  CAT_OUTFIT_IDS,
  CAT_OUTFITS,
  CATS,
  CATS_DISABLED_KEY,
  CATS_PREF_EVENT,
  IDLE_TRIGGER_MS,
  INITIAL_RANDOM_MAX_MS,
  INITIAL_RANDOM_MIN_MS,
  MESSAGE_KIND_META,
  PET_LINES,
  RANDOM_MAX_MS,
  RANDOM_MIN_MS,
  describeErrorForCat,
  pickDisablePrompt,
  pickIdeActivity,
  pickIdeCatSpot,
  pickIdeCatTip,
  pickIdeThemeReaction,
  pickRandomCat,
  pickRandomOutfit,
  type CatId,
  type CatOutfit,
  type CatPose,
  type IdeCatSpot,
  type IdeCatTip,
  type IdePlayActivity,
} from "@/lib/cats";
import type { Diagnostic } from "@/lib/ide-diagnostics";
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

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Funny confirmation modal shown whenever a user tries to turn off the IDE cats. */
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
      aria-labelledby="ide-disable-cats-title"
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
        <h2
          id="ide-disable-cats-title"
          className="mt-3.5 text-center font-pixel text-[10px] leading-relaxed tracking-widest text-title"
        >
          {prompt.title}
        </h2>
        <p className="mt-2.5 text-center text-sm leading-relaxed text-ink/90">{prompt.body}</p>
        <p className="mt-2 text-center font-mono text-[11px] text-ink/65">
          No actual pets are harmed. You can invite them back anytime from ⚙ Prefs or the status bar.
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
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 font-mono text-xs">
          <button
            type="button"
            autoFocus
            onClick={() => {
              setSkipToday(false);
              onKeep();
            }}
            className="border-2 border-line bg-acm px-3.5 py-1.5 font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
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
            className="border-2 border-line bg-signal px-3.5 py-1.5 font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
          >
            {prompt.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

type WalkPhase = "walking-to-stop" | "resting" | "sleeping" | "leaving";

export interface ActiveIdeCat {
  visitId: number;
  cat: CatId;
  /** True when the secret ICPC 2018 Beijing panda Bo is visiting instead of a cat. */
  isBo?: boolean;
  outfit?: CatOutfit;
  friendOutfit?: CatOutfit;
  spot: IdeCatSpot;
  reason: "idle" | "random" | "summon" | "error" | "theme";
  phase: WalkPhase;
  activity: IdePlayActivity;
  /** Used when spot === "walk": horizontal position in px from viewport left. */
  x: number;
  /** Used when spot === "walk": vertical drop offset from editor bottom (starts negative, walks down to 0). */
  dropY: number;
  targetX: number;
  dir: 1 | -1;
  walkFrame: 0 | 1;
  petted: boolean;
  petMessage: string | null;
  tip: IdeCatTip;
  showBubble: boolean;
  /** Used when spot === "error": viewport coordinates anchored near the error line inside the editor. */
  errorAnchor?: { top: number; right: number; line: number; visible: boolean };
  errorDiag?: Diagnostic;
  /** Optional ICPC balloon carried by Bo (gold on secret unlock, green on AC). */
  balloon?: "gold" | "green";
  /** Optional signature Bo pose (1st_solve, eat_bamboo, coding, gold_medal, celebrate, tired_2am, duck_debug). */
  boPose?: PandaPose;
  /** True while actively chasing a thrown ball, laser dot, or feather wand. */
  chasing?: boolean;
  /** True while staring intently at a stationary laser dot before pouncing. */
  staring?: boolean;
}

const SPRITE_SIZE = 54;
const WALK_SPEED = 78;
const CHASE_SPEED = 210;

/** Locate the viewport coordinates of a given 1-based line inside the CodeMirror editor. */
function findErrorLineAnchor(line: number): { top: number; right: number; line: number; visible: boolean } | null {
  const editor = document.querySelector<HTMLElement>(".cm-editor");
  if (!editor) return null;
  const edRect = editor.getBoundingClientRect();
  if (edRect.width < 120 || edRect.height < 80) return null;

  const maxTop = Math.max(edRect.top + 8, edRect.bottom - 175);
  const target = String(line);
  const gutters = editor.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement");
  for (const g of gutters) {
    if (g.textContent?.trim() === target) {
      const r = g.getBoundingClientRect();
      if (r.height > 0 && r.bottom >= edRect.top && r.top <= edRect.bottom) {
        const clampedTop = Math.max(edRect.top + 8, Math.min(maxTop, r.top - 10));
        return { top: Math.round(clampedTop), right: Math.round(window.innerWidth - edRect.right + 14), line, visible: true };
      }
    }
  }

  return {
    top: Math.round(edRect.top + 14),
    right: Math.round(window.innerWidth - edRect.right + 14),
    line,
    visible: false,
  };
}

export function useIdeCatController({
  showExplorer,
  showIo,
  presenting,
  blocked,
  contestMode = false,
  firstError,
}: {
  showExplorer: boolean;
  showIo: boolean;
  presenting: boolean;
  blocked: boolean;
  contestMode?: boolean;
  firstError: Diagnostic | null;
}) {
  const { hydrated, enabled, setDisabled } = useIdeCatsPreference();
  const [active, setActive] = useState<ActiveIdeCat | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [promptSeed, setPromptSeed] = useState(0);

  const activeRef = useRef<ActiveIdeCat | null>(null);
  const visitSeqRef = useRef(0);
  const hoveredRef = useRef(false);
  const lastCatRef = useRef<CatId | undefined>(undefined);
  const lastTipRef = useRef<string | undefined>(undefined);
  const lastErrorKeyRef = useRef<string | null>(null);
  const lastActivityRef = useRef<number>(0);
  const pendingSummonRef = useRef(false);
  const layoutRef = useRef({ showExplorer, showIo, presenting, blocked, contestMode, firstError, enabled });
  const petTimerRef = useRef<number | null>(null);
  const autoHideTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const toyRef = useRef<ToyBroadcast>({
    mode: "none",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    active: false,
  });
  const boClicksRef = useRef(0);
  const lastBatRef = useRef(0);
  const secretBufRef = useRef("");

  useEffect(() => {
    activeRef.current = active;
    if (!active) hoveredRef.current = false;
  }, [active]);

  useEffect(() => {
    layoutRef.current = { showExplorer, showIo, presenting, blocked, contestMode, firstError, enabled };
  }, [showExplorer, showIo, presenting, blocked, contestMode, firstError, enabled]);

  const clearVisitTimers = useCallback(() => {
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    if (autoHideTimerRef.current) window.clearTimeout(autoHideTimerRef.current);
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    petTimerRef.current = null;
    autoHideTimerRef.current = null;
    leaveTimerRef.current = null;
  }, []);

  const dismissCat = useCallback(() => {
    clearVisitTimers();
    hoveredRef.current = false;
    setActive((cur) => {
      if (!cur) return null;
      if (cur.spot !== "walk" || prefersReducedMotion()) return null;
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

  const spawnErrorCat = useCallback(
    (diag: Diagnostic) => {
      const { presenting: pres, blocked: blk, enabled: isOn } = layoutRef.current;
      if (!isOn || pres || blk || document.hidden) return;
      const anchor = findErrorLineAnchor(diag.line);
      if (!anchor) return;

      clearVisitTimers();
      hoveredRef.current = false;
      const cat = pickRandomCat(lastCatRef.current);
      lastCatRef.current = cat;
      const reaction = describeErrorForCat(cat, diag);
      const friend = Math.random() < 0.35 ? pickRandomCat(cat) : undefined;
      const outfit = pickRandomOutfit(0.32);
      const friendOutfit = friend ? pickRandomOutfit(0.25) : undefined;

      visitSeqRef.current += 1;
      setActive({
        visitId: visitSeqRef.current,
        cat,
        outfit,
        friendOutfit,
        spot: "error",
        reason: "error",
        phase: "resting",
        activity: {
          toy: reaction.toy,
          friend,
          caption: reaction.caption,
        },
        x: 0,
        dropY: 0,
        targetX: 0,
        dir: 1,
        walkFrame: 0,
        petted: false,
        petMessage: null,
        tip: {
          id: `err-${diag.line}`,
          cat,
          kind: "tip",
          text: reaction.text,
        },
        showBubble: true,
        errorAnchor: anchor,
        errorDiag: diag,
      });
    },
    [clearVisitTimers],
  );

  const spawnCat = useCallback(
    (
      reason: "idle" | "random" | "summon" | "theme",
      forcedCat?: CatId,
      override?: { outfit?: CatOutfit; tip?: IdeCatTip; caption?: string },
    ) => {
      const {
        showExplorer: exp,
        showIo: io,
        presenting: pres,
        blocked: blk,
        contestMode: inContest,
        firstError: err,
        enabled: isOn,
      } = layoutRef.current;
      if (!isOn || pres || blk || document.hidden) return;
      if (activeRef.current && reason !== "summon" && reason !== "theme") return;

      if (err && reason === "random" && Math.random() < 0.45) {
        spawnErrorCat(err);
        return;
      }

      clearVisitTimers();
      hoveredRef.current = false;
      const vw = window.innerWidth;
      const isMobile = vw < 768;

      const isBo =
        !inContest &&
        !forcedCat &&
        (reason === "random" || reason === "idle") &&
        Math.random() < boIdeCameoChance();

      if (isBo) {
        const boLine = pickBoIdeLine(new Date(), lastTipRef.current);
        lastTipRef.current = boLine.id;
        const spot = pickIdeCatSpot({ showExplorer: exp, showIo: io, isMobile });
        const reduced = prefersReducedMotion();
        visitSeqRef.current += 1;
        const boActivity: IdePlayActivity = {
          toy: "box",
          caption: "Bo quietly peeks in wearing his ICPC 2018 Beijing shirt.",
        };
        const boTip: IdeCatTip = { id: boLine.id, cat: "socks", kind: "praise", text: boLine.text };

        if (spot === "files" || spot === "io") {
          setActive({
            visitId: visitSeqRef.current,
            cat: "socks",
            isBo: true,
            spot,
            reason,
            phase: "resting",
            activity: boActivity,
            x: 0,
            dropY: 0,
            targetX: 0,
            dir: 1,
            walkFrame: 0,
            petted: false,
            petMessage: null,
            tip: boTip,
            showBubble: true,
          });
          return;
        }

        const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
        const maxX = Math.max(16, vw - SPRITE_SIZE - 36);
        const startX = Math.min(maxX, Math.max(16, Math.round(vw * (0.38 + Math.random() * 0.24))));
        const targetX =
          dir === 1
            ? Math.min(maxX, Math.round(vw * (0.64 + Math.random() * 0.16)))
            : Math.max(16, Math.min(maxX, Math.round(vw * (0.14 + Math.random() * 0.16))));

        setActive({
          visitId: visitSeqRef.current,
          cat: "socks",
          isBo: true,
          spot: "walk",
          reason,
          phase: reduced ? "resting" : "walking-to-stop",
          activity: boActivity,
          x: reduced ? targetX : startX,
          dropY: reduced ? 0 : -44,
          targetX,
          dir,
          walkFrame: 0,
          petted: false,
          petMessage: null,
          tip: boTip,
          showBubble: reduced,
        });
        return;
      }

      const cat = forcedCat ?? pickRandomCat(lastCatRef.current);
      lastCatRef.current = cat;

      const outfit = override?.outfit ?? pickRandomOutfit(0.32);
      const baseActivity = pickIdeActivity(cat);
      const activity: IdePlayActivity = override?.caption
        ? { ...baseActivity, friend: undefined, caption: override.caption }
        : baseActivity;
      const friendOutfit = activity.friend ? pickRandomOutfit(0.25) : undefined;

      let tip: IdeCatTip;
      if (override?.tip) {
        tip = override.tip;
      } else if (outfit && Math.random() < 0.32) {
        tip = {
          id: `outfit-${cat}-${outfit}`,
          cat,
          kind: "outfit",
          text: CAT_OUTFITS[outfit].boast(CATS[cat].name),
        };
      } else {
        tip = pickIdeCatTip(cat, lastTipRef.current);
        lastTipRef.current = tip.id;
      }

      const spot = pickIdeCatSpot({ showExplorer: exp, showIo: io, isMobile });
      const reduced = prefersReducedMotion() || reason === "theme";
      visitSeqRef.current += 1;

      if (spot === "files" || spot === "io") {
        setActive({
          visitId: visitSeqRef.current,
          cat,
          outfit,
          friendOutfit,
          spot,
          reason,
          phase: "resting",
          activity,
          x: 0,
          dropY: 0,
          targetX: 0,
          dir: 1,
          walkFrame: 0,
          petted: false,
          petMessage: null,
          tip,
          showBubble: true,
        });
        return;
      }

      // Walk mode (both sidebars closed or mobile): start near the bottom-middle
      // of the editor and walk down & out toward a random side, clamped to viewport.
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const groupWidth = activity.friend ? 148 : SPRITE_SIZE + 36;
      const maxX = Math.max(16, vw - groupWidth - 16);
      const startX = Math.min(maxX, Math.max(16, Math.round(vw * (0.38 + Math.random() * 0.24))));
      const targetX =
        dir === 1
          ? Math.min(maxX, Math.round(vw * (0.64 + Math.random() * 0.16)))
          : Math.max(16, Math.min(maxX, Math.round(vw * (0.14 + Math.random() * 0.16))));

      setActive({
        visitId: visitSeqRef.current,
        cat,
        outfit,
        friendOutfit,
        spot: "walk",
        reason,
        phase: reduced ? "resting" : "walking-to-stop",
        activity,
        x: reduced ? targetX : startX,
        dropY: reduced ? 0 : -44,
        targetX,
        dir,
        walkFrame: 0,
        petted: false,
        petMessage: null,
        tip,
        showBubble: reduced,
      });
    },
    [clearVisitTimers, spawnErrorCat],
  );

  const spawnBoSpecial = useCallback(
    (opts: {
      text: string;
      caption?: string;
      balloon?: "gold" | "green";
      boPose?: PandaPose;
      petted?: boolean;
      spot?: "walk" | "auto";
    }) => {
      const { showExplorer: exp, showIo: io, presenting: pres, blocked: blk, contestMode: inContest, enabled: isOn } =
        layoutRef.current;
      if (!isOn || pres || blk || inContest || document.hidden) return;
      clearVisitTimers();
      hoveredRef.current = false;
      const vw = window.innerWidth;
      const isMobile = vw < 768;
      const spot = opts.spot === "walk" ? "walk" : pickIdeCatSpot({ showExplorer: exp, showIo: io, isMobile });
      visitSeqRef.current += 1;
      const boActivity: IdePlayActivity = {
        toy: "box",
        caption: opts.caption ?? "Bo adjusts his round glasses — Beijing 2018 World Finals energy.",
      };
      const boTip: IdeCatTip = {
        id: `bo-special-${visitSeqRef.current}`,
        cat: "socks",
        kind: "praise",
        text: opts.text,
      };
      const targetX = Math.max(24, Math.min(vw - SPRITE_SIZE - 48, Math.round(vw * 0.48)));
      setActive({
        visitId: visitSeqRef.current,
        cat: "socks",
        isBo: true,
        spot: spot === "files" || spot === "io" ? spot : "walk",
        reason: "summon",
        phase: "resting",
        activity: boActivity,
        x: targetX,
        dropY: 0,
        targetX,
        dir: 1,
        walkFrame: 0,
        petted: Boolean(opts.petted),
        petMessage: null,
        tip: boTip,
        showBubble: true,
        balloon: opts.balloon,
        boPose: opts.boPose,
      });
    },
    [clearVisitTimers],
  );

  // Summon a cat right after the user re-enables cats (avoids stale closure).
  useEffect(() => {
    if (enabled && hydrated && pendingSummonRef.current) {
      pendingSummonRef.current = false;
      const t = window.setTimeout(() => spawnCat("summon"), 120);
      return () => window.clearTimeout(t);
    }
  }, [enabled, hydrated, spawnCat]);

  // When a new compiler/runtime error arrives from the output, pop a cat right next to that line!
  useEffect(() => {
    if (!hydrated || !enabled || presenting || blocked) return;
    if (!firstError) {
      lastErrorKeyRef.current = null;
      if (activeRef.current?.spot === "error") {
        const t = window.setTimeout(() => setActive(null), 0);
        return () => window.clearTimeout(t);
      }
      return;
    }
    const key = `${firstError.line}:${firstError.message}`;
    if (key === lastErrorKeyRef.current) return;
    lastErrorKeyRef.current = key;
    const t = window.setTimeout(() => spawnErrorCat(firstError), 350);
    return () => window.clearTimeout(t);
  }, [blocked, enabled, firstError, hydrated, presenting, spawnErrorCat]);

  // If disabled or entering presentation mode, clear immediately.
  useEffect(() => {
    if (!enabled || presenting || blocked) {
      clearVisitTimers();
      hoveredRef.current = false;
      const t = window.setTimeout(() => setActive(null), 0);
      return () => window.clearTimeout(t);
    }
  }, [blocked, clearVisitTimers, enabled, presenting]);

  // If a sidebar closes while a cat is perched inside it, dismiss cleanly.
  useEffect(() => {
    const cur = activeRef.current;
    if (!cur) return;
    if ((cur.spot === "files" && !showExplorer) || (cur.spot === "io" && !showIo)) {
      clearVisitTimers();
      hoveredRef.current = false;
      const t = window.setTimeout(() => setActive(null), 0);
      return () => window.clearTimeout(t);
    }
  }, [clearVisitTimers, showExplorer, showIo]);

  // Keep IdeErrorCat anchored accurately when scrolling the editor or resizing panels/window.
  const spot = active?.spot;
  const errorLine = active?.errorAnchor?.line;
  useEffect(() => {
    if (spot !== "error" || !errorLine) return;
    const syncAnchor = () => {
      const next = findErrorLineAnchor(errorLine);
      if (!next) return;
      setActive((cur) => (cur && cur.spot === "error" ? { ...cur, errorAnchor: next } : cur));
    };
    const scroller = document.querySelector<HTMLElement>(".cm-scroller");
    scroller?.addEventListener("scroll", syncAnchor, { passive: true });
    window.addEventListener("resize", syncAnchor, { passive: true });
    return () => {
      scroller?.removeEventListener("scroll", syncAnchor);
      window.removeEventListener("resize", syncAnchor);
    };
  }, [spot, errorLine, showExplorer, showIo]);

  // 1-minute inactivity trigger + random pop-up / pass-by timer + theme-switch listener.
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

    const onTheme = (e: Event) => {
      const detail = (e as CustomEvent<{ id?: string; label?: string; dark?: boolean }>).detail;
      if (!detail || typeof detail.label !== "string" || typeof detail.dark !== "boolean") return;
      const cat = pickRandomCat(lastCatRef.current);
      const reaction = pickIdeThemeReaction(cat, {
        id: detail.id ?? "",
        label: detail.label,
        dark: detail.dark,
      });
      spawnCat("theme", cat, {
        outfit: reaction.outfit,
        caption: reaction.caption,
        tip: {
          id: `theme-${detail.id ?? detail.label}-${cat}`,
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
    window.addEventListener("touchstart", resetIdle, { passive: true });
    document.addEventListener("pxl:theme", onTheme);

    return () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      if (randomTimer) window.clearTimeout(randomTimer);
      window.removeEventListener("pointerdown", resetIdle);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", resetIdle);
      window.removeEventListener("touchstart", resetIdle);
      document.removeEventListener("pxl:theme", onTheme);
      clearVisitTimers();
    };
  }, [blocked, clearVisitTimers, dismissCat, enabled, hydrated, presenting, spawnCat]);

  // Listen for interactive toy broadcasts, bamboo snack button, secret "icpc"/"2018" code,
  // and expose window.PetCompanion for IDE verdict celebrations & tips.
  useEffect(() => {
    if (!hydrated || !enabled || presenting || blocked) return;

    const onToyState = (e: Event) => {
      const detail = (e as CustomEvent<ToyBroadcast>).detail;
      if (!detail) return;
      toyRef.current = detail;
      const hasActiveToy = detail.active && detail.mode !== "none";
      if (hasActiveToy) {
        const cur = activeRef.current;
        if (!cur || cur.spot !== "walk") {
          const vw = window.innerWidth;
          const cat = pickRandomCat(lastCatRef.current);
          lastCatRef.current = cat;
          visitSeqRef.current += 1;
          const targetX = detail.x;
          const startX = Math.max(24, Math.min(vw - SPRITE_SIZE - 24, Math.round(vw * 0.25)));
          const dir: 1 | -1 = targetX >= startX ? 1 : -1;
          setActive({
            visitId: visitSeqRef.current,
            cat,
            outfit: pickRandomOutfit(0.32),
            spot: "walk",
            reason: "summon",
            phase: "walking-to-stop",
            activity: pickIdeActivity(cat),
            x: startX,
            dropY: 0,
            targetX,
            dir,
            walkFrame: 0,
            petted: false,
            petMessage: null,
            tip: pickIdeCatTip(cat, lastTipRef.current),
            showBubble: false,
            chasing: true,
          });
        } else if (cur.phase === "resting" || cur.phase === "sleeping") {
          setActive((prev) =>
            prev && prev.spot === "walk"
              ? { ...prev, phase: "walking-to-stop", showBubble: false, chasing: true }
              : prev,
          );
        }
      }
    };

    const onSnack = () => {
      const cur = activeRef.current;
      if (cur?.isBo) {
        const msg = BO_BAMBOO_LINES[Math.floor(Math.random() * BO_BAMBOO_LINES.length)] ?? BO_BAMBOO_LINES[0];
        setActive((prev) =>
          prev
            ? {
                ...prev,
                boPose: "eat_bamboo",
                petted: true,
                petMessage: msg,
                showBubble: true,
                phase: "resting",
              }
            : prev,
        );
        if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
        petTimerRef.current = window.setTimeout(() => {
          setActive((prev) => (prev ? { ...prev, petted: false } : null));
        }, 2600);
        return;
      }
      if (!layoutRef.current.contestMode) {
        const msg = BO_BAMBOO_LINES[Math.floor(Math.random() * BO_BAMBOO_LINES.length)] ?? BO_BAMBOO_LINES[0];
        spawnBoSpecial({
          text: msg,
          caption: "Bo caught the scent of fresh bamboo from Peking University!",
          boPose: "eat_bamboo",
          petted: true,
        });
        return;
      }
      if (cur) {
        setActive((prev) =>
          prev
            ? {
                ...prev,
                petted: true,
                petMessage: "Crunch crunch! Fresh cat grass acquired. +10 debugging focus!",
                showBubble: true,
                phase: "resting",
              }
            : prev,
        );
      } else {
        spawnCat("summon");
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
        spawnBoSpecial({
          text: BO_SECRET_UNLOCK_LINE,
          caption: "Bo unlocked the 2018 ICPC Beijing World Finals gold balloon!",
          balloon: "gold",
          boPose: "1st_solve",
          petted: true,
        });
      }
    };

    const api = {
      celebrate: (verdict: VerdictKind = "AC") => {
        const line = pickBoVerdictLine(verdict);
        spawnBoSpecial({
          text: line,
          caption:
            verdict === "AC"
              ? "Bo celebrates your Accepted verdict with an ICPC balloon bundle!"
              : `Bo sits calmly beside his rubber duck to debug ${verdict}.`,
          balloon: verdict === "AC" ? "green" : undefined,
          boPose: verdict === "AC" ? "celebrate" : "duck_debug",
          petted: verdict === "AC",
        });
      },
      showTip: () => {
        const cur = activeRef.current;
        if (cur?.isBo) {
          const nextLine = pickBoIdeLine(new Date(), cur.tip.id);
          lastTipRef.current = nextLine.id;
          setActive((prev) =>
            prev ? { ...prev, tip: { ...prev.tip, id: nextLine.id, text: nextLine.text }, showBubble: true } : prev,
          );
        } else {
          spawnCat("summon");
        }
      },
      summonBo: () => {
        const line = pickBoIdeLine(new Date(), lastTipRef.current);
        lastTipRef.current = line.id;
        spawnBoSpecial({ text: line.text });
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
  }, [blocked, enabled, hydrated, presenting, spawnBoSpecial, spawnCat]);

  // Smooth walk & toy-chase loop when spot === "walk".
  const phase = active?.phase;
  const visitId = active?.visitId;
  useEffect(() => {
    if (spot !== "walk" || (phase !== "walking-to-stop" && phase !== "leaving")) return;
    let raf = 0;
    let prev = performance.now();
    let strideAcc = 0;

    const tick = (now: number) => {
      const cur = activeRef.current;
      if (!cur || cur.spot !== "walk" || (cur.phase !== "walking-to-stop" && cur.phase !== "leaving")) return;

      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;

      const toy = toyRef.current;
      const vw = window.innerWidth;
      const chaseTargetX =
        cur.phase === "walking-to-stop" && toy.active && toy.mode !== "none"
          ? toy.x - SPRITE_SIZE / 2
          : null;

      const isChasing = chaseTargetX !== null;
      const strideInterval = isChasing ? 0.11 : 0.22;
      strideAcc += dt;
      const flipStride = strideAcc >= strideInterval;
      if (flipStride) strideAcc = 0;
      const nextFrame: 0 | 1 = flipStride ? (cur.walkFrame === 0 ? 1 : 0) : cur.walkFrame;

      if (isChasing) {
        const clampedTarget = Math.max(12, Math.min(vw - SPRITE_SIZE - 12, chaseTargetX));
        const dx = clampedTarget - cur.x;
        const absDx = Math.abs(dx);
        const dir: 1 | -1 = dx >= 0 ? 1 : -1;
        const laserStaring = toy.mode === "laser" && Boolean(toy.laserStill) && absDx < 42;

        if (toy.mode === "ball" && absDx < 38 && Math.abs(toy.vx) < 260 && now - lastBatRef.current > 1800) {
          lastBatRef.current = now;
          document.dispatchEvent(new CustomEvent(PET_BAT_BALL_EVENT, { detail: { dir } }));
        }

        const step = Math.min(absDx, CHASE_SPEED * dt);
        const nextX = laserStaring ? cur.x : cur.x + dir * step;
        const nextChasing = absDx > 10 && !laserStaring;
        const nextWalkFrame = nextChasing ? nextFrame : cur.walkFrame;
        if (
          Math.abs(nextX - cur.x) > 0.05 ||
          dir !== cur.dir ||
          nextWalkFrame !== cur.walkFrame ||
          nextChasing !== Boolean(cur.chasing) ||
          laserStaring !== Boolean(cur.staring)
        ) {
          const next: ActiveIdeCat = {
            ...cur,
            x: nextX,
            dropY: 0,
            dir,
            walkFrame: nextWalkFrame,
            chasing: nextChasing,
            staring: laserStaring,
          };
          activeRef.current = next;
          setActive(next);
        }
        raf = window.requestAnimationFrame(tick);
        return;
      }

      const nextX = cur.x + cur.dir * WALK_SPEED * dt;
      const nextDrop = cur.dropY < 0 ? Math.min(0, cur.dropY + 65 * dt) : 0;

      if (cur.phase === "walking-to-stop") {
        const arrived = cur.dir === 1 ? nextX >= cur.targetX : nextX <= cur.targetX;
        const next: ActiveIdeCat =
          arrived && nextDrop === 0
            ? { ...cur, x: cur.targetX, dropY: 0, phase: "resting", showBubble: true, chasing: false, staring: false }
            : {
                ...cur,
                x: arrived ? cur.targetX : nextX,
                dropY: nextDrop,
                walkFrame: nextFrame,
                chasing: false,
                staring: false,
              };
        activeRef.current = next;
        setActive(next);
        if (arrived && nextDrop === 0) return;
      } else {
        const groupWidth = SPRITE_SIZE + (cur.activity.friend ? 94 : 36);
        const gone = cur.dir === 1 ? nextX > vw + 40 : nextX < -groupWidth - 24;
        const next: ActiveIdeCat | null = gone ? null : { ...cur, x: nextX, dropY: 0, walkFrame: nextFrame };
        activeRef.current = next;
        setActive(next);
        if (gone) return;
      }

      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [phase, spot, visitId]);

  // Auto-hide / sleep / leave lifecycle once resting.
  useEffect(() => {
    if (phase !== "resting") return;
    const cur = activeRef.current;
    if (!cur) return;

    const scheduleAutoHide = () => {
      autoHideTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current) {
          scheduleAutoHide();
          return;
        }
        if (cur.reason === "idle") {
          setActive((prev) =>
            prev
              ? { ...prev, phase: "sleeping", showBubble: prev.spot !== "walk" }
              : null,
          );
        } else if (cur.spot === "walk") {
          setActive((prev) => (prev ? { ...prev, showBubble: false } : null));
          leaveTimerRef.current = window.setTimeout(() => {
            if (!hoveredRef.current) dismissCat();
          }, 800);
        } else {
          setActive(null);
        }
      }, cur.spot === "walk" ? 10_000 : 14_000);
    };

    scheduleAutoHide();
    return () => {
      if (autoHideTimerRef.current) window.clearTimeout(autoHideTimerRef.current);
      if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    };
  }, [dismissCat, phase, visitId]);

  const petCat = useCallback(() => {
    setActive((cur) => {
      if (!cur) return null;
      if (cur.isBo) {
        boClicksRef.current += 1;
        const count = boClicksRef.current;
        if (count % 5 === 0) {
          return {
            ...cur,
            phase: "resting",
            petted: true,
            balloon: "gold",
            boPose: "gold_medal",
            petMessage: "🏆 Beijing 2018 World Finals Gold Medal unlocked!",
            tip: { ...cur.tip, id: `bo-gold-${count}`, text: BO_SECRET_UNLOCK_LINE },
            showBubble: true,
          };
        }
        if (count % 3 === 0) {
          const obs = BO_GLASSES_LINES[Math.floor(Math.random() * BO_GLASSES_LINES.length)] ?? BO_GLASSES_LINES[0];
          return {
            ...cur,
            phase: "resting",
            boPose: "coding",
            petted: true,
            petMessage: "👓 Bo adjusts his round glasses…",
            tip: { ...cur.tip, id: `bo-glasses-${count}`, text: obs },
            showBubble: true,
          };
        }
        const petMessage = BO_PET_LINES[Math.floor(Math.random() * BO_PET_LINES.length)] ?? BO_PET_LINES[0];
        const nextLine = cur.showBubble ? pickBoIdeLine(new Date(), cur.tip.id) : null;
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
      const nextTip = cur.showBubble ? pickIdeCatTip(cur.cat, cur.tip.id) : cur.tip;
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
  }, []);

  const nextTip = useCallback(() => {
    setActive((cur) => {
      if (!cur) return null;
      if (cur.isBo) {
        const nextLine = pickBoIdeLine(new Date(), cur.tip.id);
        lastTipRef.current = nextLine.id;
        return {
          ...cur,
          tip: { ...cur.tip, id: nextLine.id, text: nextLine.text },
          petMessage: null,
          showBubble: true,
        };
      }
      const tip = pickIdeCatTip(cur.cat, cur.tip.id);
      lastTipRef.current = tip.id;
      return { ...cur, tip, petMessage: null, showBubble: true };
    });
  }, []);

  const shuffleScene = useCallback(() => {
    spawnCat("summon");
  }, [spawnCat]);

  const requestToggle = useCallback(() => {
    if (enabled) {
      if (shouldSkipDisableConfirm()) {
        setDisabled(true);
        return;
      }
      setPromptSeed((s) => s + 1);
      setConfirmOpen(true);
    } else {
      pendingSummonRef.current = true;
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
    active,
    confirmOpen,
    promptSeed,
    petCat,
    nextTip,
    shuffleScene,
    dismissCat,
    requestToggle,
    confirmDisable,
    cancelDisable,
    setHovered,
  };
}

/**
 * Cozy square nook rendered under Files or under Input/Output. Shows the cat(s)
 * actively playing with a pixel toy or having a silly two-cat playdate, plus an
 * auto tip, praise, or funny joke.
 */
export function IdeCatNook({
  active,
  onPet,
  onNextTip,
  onShuffle,
  onDismiss,
  onRequestDisable,
  onHoverChange,
}: {
  active: ActiveIdeCat;
  onPet: () => void;
  onNextTip: () => void;
  onShuffle: () => void;
  onDismiss: () => void;
  onRequestDisable: () => void;
  onHoverChange: (hovered: boolean) => void;
}) {
  const isBo = Boolean(active.isBo);
  const profile = isBo ? BO_PROFILE : CATS[active.cat];
  const friendProfile = !isBo && active.activity.friend ? CATS[active.activity.friend] : null;
  const pose: CatPose = active.petted
    ? "happy"
    : active.phase === "sleeping"
      ? "sleep"
      : "play";
  const kindMeta = MESSAGE_KIND_META[active.tip.kind];

  return (
    <div
      className="shrink-0 border-t-2 border-line/35 bg-panel p-2"
      onPointerEnter={() => onHoverChange(true)}
      onPointerLeave={() => onHoverChange(false)}
    >
      <div className="cat-nook border-2 border-line bg-surface p-2.5 text-xs text-ink shadow-[2px_2px_0_0_var(--color-shadow)]">
        {/* Header bar: companion name(s), message kind badge, and quick controls */}
        <div className="flex items-center justify-between gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-1">
            <span
              className="inline-flex items-center gap-1 border border-line px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-white"
              style={{ backgroundColor: profile.accent }}
            >
              {isBo ? "🐼" : "🐾"} {profile.name}
              {friendProfile ? ` & ${friendProfile.name}` : ""}
            </span>
            <span className="border border-line/40 bg-panel px-1 py-0.5 font-mono text-[9px] font-semibold text-ink/80">
              {isBo ? "🎋 SECRET" : `${kindMeta.icon} ${kindMeta.label}`}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={onShuffle}
              className="px-1 font-mono text-[11px] text-ink/70 hover:text-acm"
              title="New silly scene"
              aria-label="New silly scene"
            >
              🎲
            </button>
            <button
              type="button"
              onClick={onNextTip}
              className="px-1 font-mono text-[11px] text-ink/70 hover:text-acm"
              title="Next tip, praise, or joke"
              aria-label="Next message"
            >
              ↻
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="px-1 font-mono text-sm leading-none text-ink/70 hover:text-ink"
              title="Dismiss for now"
              aria-label={`Dismiss ${profile.name}`}
            >
              ×
            </button>
          </div>
        </div>

        {/* Mini pixel stage: close-up face on theme/solo tips, or playful full-body scene! */}
        {!active.activity.friend && (active.reason === "theme" || active.visitId % 3 === 0) ? (
          <div className="mt-2 flex items-start gap-2.5">
            <button
              type="button"
              onClick={onPet}
              className="shrink-0 cursor-pointer border-2 border-line/35 bg-panel p-1.5 transition-transform hover:-translate-y-0.5 hover:border-line focus-visible:outline-2 focus-visible:outline-amber"
              aria-label={`Pet ${profile.name}`}
              title={`Click to pet ${profile.name}!`}
            >
              {isBo ? (
                <PandaFace happy={active.petted} gold={active.balloon === "gold"} size={58} decorative />
              ) : (
                <CatFace cat={active.cat} happy={active.petted} outfit={active.outfit} size={58} decorative />
              )}
            </button>
            <div className="min-w-0 flex-1 space-y-1">
              {active.petMessage && (
                <p className="font-mono text-[11px] font-semibold text-acm-dark">♥ {active.petMessage}</p>
              )}
              <p className="leading-snug text-ink/90">{active.tip.text}</p>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={onPet}
              className="mt-2 flex w-full cursor-pointer flex-col items-center justify-center gap-1 border-2 border-line/35 bg-panel px-2 py-2 text-center transition-colors hover:border-line focus-visible:outline-2 focus-visible:outline-amber"
              aria-label={`Pet ${profile.name}${friendProfile ? ` and ${friendProfile.name}` : ""}`}
              title="Click to pet!"
            >
              <div className="flex items-end justify-center gap-2">
                {isBo ? (
                  <span className="pet-idle-breathe inline-flex items-end gap-1">
                    <PandaSprite
                      pose={
                        active.boPose ??
                        (active.petted ? "happy" : active.phase === "sleeping" ? "sleep" : "play")
                      }
                      size={56}
                      decorative
                    />
                    {active.balloon && active.boPose !== "1st_solve" && active.boPose !== "celebrate" && (
                      <span className="mb-2">
                        <IcpcBalloonSprite tone={active.balloon} size={24} />
                      </span>
                    )}
                  </span>
                ) : (
                  <>
                    <span className={pose === "play" ? "cat-play-hop" : ""}>
                      <CatSprite cat={active.cat} pose={pose} outfit={active.outfit} size={48} decorative />
                    </span>
                    <span className="mb-1">
                      <CatToy toy={active.activity.toy} size={22} />
                    </span>
                    {active.activity.friend && (
                      <span className={pose === "play" ? "cat-play-hop-alt" : ""}>
                        <CatSprite cat={active.activity.friend} pose={pose} outfit={active.friendOutfit} size={46} flip decorative />
                      </span>
                    )}
                  </>
                )}
              </div>
              <span className="font-mono text-[10px] italic text-ink/70">{active.activity.caption}</span>
            </button>

            <div className="mt-2 space-y-1">
              {active.petMessage && (
                <p className="font-mono text-[11px] font-semibold text-acm-dark">♥ {active.petMessage}</p>
              )}
              <p className="leading-snug text-ink/90">{active.tip.text}</p>
            </div>
          </>
        )}

        <div className="mt-2 flex items-center justify-between gap-2 border-t border-line/15 pt-1.5 font-mono text-[10px] text-ink/60">
          <span>Click stage to pet!</span>
          <button type="button" onClick={onRequestDisable} className="underline hover:text-signal">
            Turn off cats
          </button>
        </div>
      </div>
    </div>
  );
}

/** Walking overlay used in the IDE when both Files and I/O sidebars are closed (or on mobile). */
export function IdeCatWalker({
  active,
  onPet,
  onNextTip,
  onShuffle,
  onDismiss,
  onRequestDisable,
  onHoverChange,
}: {
  active: ActiveIdeCat;
  onPet: () => void;
  onNextTip: () => void;
  onShuffle: () => void;
  onDismiss: () => void;
  onRequestDisable: () => void;
  onHoverChange: (hovered: boolean) => void;
}) {
  const isBo = Boolean(active.isBo);
  const profile = isBo ? BO_PROFILE : CATS[active.cat];
  const friendProfile = !isBo && active.activity.friend ? CATS[active.activity.friend] : null;
  const isWalking = active.phase === "walking-to-stop" || active.phase === "leaving";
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
  const kindMeta = MESSAGE_KIND_META[active.tip.kind];

  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const bubbleWidth = 280;
  const bubbleLeft = Math.max(
    12,
    Math.min(vw - bubbleWidth - 12, active.x + SPRITE_SIZE / 2 - bubbleWidth / 2),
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
          className="cat-bubble pointer-events-auto absolute bottom-[62px] border-2 border-line bg-panel p-2.5 text-xs text-ink shadow-[3px_3px_0_0_var(--color-shadow)]"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="flex min-w-0 flex-wrap items-center gap-1">
              <span
                className="inline-flex items-center gap-1 border border-line px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-white"
                style={{ backgroundColor: profile.accent }}
              >
                {isBo ? "🐼" : "🐾"} {profile.name}
                {friendProfile ? ` & ${friendProfile.name}` : ""}
              </span>
              <span className="border border-line/40 bg-surface px-1 py-0.5 font-mono text-[9px] font-semibold text-ink/80">
                {isBo ? "🎋 SECRET" : `${kindMeta.icon} ${kindMeta.label}`}
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={onShuffle}
                className="px-1 font-mono text-[11px] text-ink/70 hover:text-acm"
                title="New silly scene"
                aria-label="New silly scene"
              >
                🎲
              </button>
              <button
                type="button"
                onClick={onNextTip}
                className="px-1 font-mono text-[11px] text-ink/70 hover:text-acm"
                title="Next tip, praise, or joke"
                aria-label="Next message"
              >
                ↻
              </button>
              <button
                type="button"
                onClick={onDismiss}
                className="px-1 font-mono text-sm leading-none text-ink/70 hover:text-ink"
                title={`Dismiss ${profile.name}`}
                aria-label={`Dismiss ${profile.name}`}
              >
                ×
              </button>
            </div>
          </div>
          <p className="mt-1 font-mono text-[10px] italic text-ink/65">{active.activity.caption}</p>
          {active.petMessage && (
            <p className="mt-1 font-mono text-[11px] font-semibold text-acm-dark">♥ {active.petMessage}</p>
          )}
          <p className="mt-1 leading-relaxed text-ink/90">{active.tip.text}</p>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-line/15 pt-1.5 font-mono text-[10px] text-ink/60">
            <span>Click {profile.name} to pet!</span>
            <button type="button" onClick={onRequestDisable} className="underline hover:text-signal">
              Turn off cats
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={onPet}
        style={{ transform: `translate3d(${active.x.toFixed(1)}px, ${active.dropY.toFixed(1)}px, 0)` }}
        className="pet-walker-gpu pointer-events-auto inline-flex cursor-pointer items-end gap-1 p-1 focus-visible:outline-2 focus-visible:outline-amber"
        aria-label={`Pet ${profile.name}${friendProfile ? ` and ${friendProfile.name}` : ""}`}
        title={`Click to pet ${profile.name}!`}
      >
        {isBo ? (
          <span className={`inline-flex items-end gap-0.5 ${motionClass}`}>
            <PandaSprite
              pose={pandaPose}
              size={SPRITE_SIZE}
              flip={active.dir === -1 && isWalking}
              decorative
            />
            {active.balloon && pandaPose !== "1st_solve" && pandaPose !== "celebrate" && (
              <span className="mb-3">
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
                size={SPRITE_SIZE}
                flip={active.dir === -1 && isWalking}
                decorative
              />
            </span>
            {!isWalking && (
              <span className="mb-1">
                <CatToy toy={active.activity.toy} size={22} />
              </span>
            )}
            {active.activity.friend && (
              <span className={pose === "play" ? "cat-play-hop-alt" : ""}>
                <CatSprite
                  cat={active.activity.friend}
                  pose={pose}
                  outfit={active.friendOutfit}
                  size={46}
                  flip={isWalking ? active.dir === -1 : true}
                  decorative
                />
              </span>
            )}
          </>
        )}
      </button>
    </div>
  );
}

/**
 * Perched right next to the error line inside the code editor when a compile
 * or runtime error shows up in the output.
 */
export function IdeErrorCat({
  active,
  onPet,
  onJumpToError,
  onOpenDuck,
  onDismiss,
  onRequestDisable,
  onHoverChange,
}: {
  active: ActiveIdeCat;
  onPet: () => void;
  onJumpToError: (d: Diagnostic) => void;
  onOpenDuck?: (cat: CatId, context: string) => void;
  onDismiss: () => void;
  onRequestDisable: () => void;
  onHoverChange: (hovered: boolean) => void;
}) {
  if (!active.errorAnchor) return null;
  const profile = CATS[active.cat];
  const friendProfile = active.activity.friend ? CATS[active.activity.friend] : null;
  const pose: CatPose = active.petted ? "happy" : "play";

  return (
    <div
      aria-live="polite"
      style={{ top: active.errorAnchor.top, right: active.errorAnchor.right }}
      className="pointer-events-none fixed z-30 flex flex-col items-end gap-1.5"
      onPointerEnter={() => onHoverChange(true)}
      onPointerLeave={() => onHoverChange(false)}
    >
      <div className="cat-bubble pointer-events-auto w-64 border-2 border-signal bg-panel p-2.5 text-xs text-ink shadow-[3px_3px_0_0_var(--color-shadow)]">
        <div className="flex items-center justify-between gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-1">
            <span
              className="inline-flex items-center gap-1 border border-line px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-white"
              style={{ backgroundColor: profile.accent }}
            >
              🐾 {profile.name}
              {friendProfile ? ` & ${friendProfile.name}` : ""}
            </span>
            <span className="border border-line bg-signal px-1 py-0.5 font-mono text-[9px] font-bold text-white">
              🐛 LINE {active.errorAnchor.line}
            </span>
          </span>
          <button
            type="button"
            onClick={onDismiss}
            className="px-1 font-mono text-sm leading-none text-ink/70 hover:text-ink"
            title="Dismiss"
            aria-label={`Dismiss ${profile.name}`}
          >
            ×
          </button>
        </div>

        <div className="mt-1.5 flex items-center gap-2">
          <button
            type="button"
            onClick={onPet}
            className="inline-flex shrink-0 cursor-pointer items-end gap-1 border-2 border-line/35 bg-surface p-1 transition-colors hover:border-line focus-visible:outline-2 focus-visible:outline-amber"
            aria-label={`Pet ${profile.name}`}
            title={`Click to pet ${profile.name}!`}
          >
            <span className={pose === "play" ? "cat-play-hop" : ""}>
              <CatSprite cat={active.cat} pose={pose} outfit={active.outfit} size={40} decorative />
            </span>
            <CatToy toy={active.activity.toy} size={18} />
            {active.activity.friend && (
              <span className={pose === "play" ? "cat-play-hop-alt" : ""}>
                <CatSprite cat={active.activity.friend} pose={pose} outfit={active.friendOutfit} size={36} flip decorative />
              </span>
            )}
          </button>
          <div className="min-w-0 flex-1 space-y-1">
            {active.petMessage && (
              <p className="font-mono text-[10px] font-semibold text-acm-dark">♥ {active.petMessage}</p>
            )}
            <p className="leading-snug text-ink/90">{active.tip.text}</p>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line/15 pt-1.5 font-mono text-[10px]">
          <div className="flex items-center gap-2.5">
            {active.errorDiag ? (
              <button
                type="button"
                onClick={() => onJumpToError(active.errorDiag!)}
                className="font-semibold text-acm-dark hover:underline"
              >
                Jump to line {active.errorAnchor.line} ▶
              </button>
            ) : (
              <span className="text-ink/60">{active.activity.caption}</span>
            )}
            {onOpenDuck && (
              <button
                type="button"
                onClick={() => {
                  const ctx = active.errorDiag
                    ? `Line ${active.errorDiag.line}: ${active.errorDiag.message}`
                    : `Error on line ${active.errorAnchor!.line}`;
                  onOpenDuck(active.cat, ctx);
                }}
                className="font-semibold text-ink/80 hover:text-acm hover:underline"
                title="Talk this bug out with the cat & rubber ducky"
              >
                🦆 Talk it out
              </button>
            )}
          </div>
          <button type="button" onClick={onRequestDisable} className="text-ink/60 underline hover:text-signal">
            Turn off cats
          </button>
        </div>
      </div>
    </div>
  );
}

const DEFAULT_WAIT_OUTFITS: Record<CatId, CatOutfit | undefined> = {
  luna: undefined,
  whiskers: undefined,
  socks: "bowtie",
};

/**
 * Shown in the IDE OUTPUT panel while waiting for your first run (or while
 * compiling/running), with Luna, Whiskers & Socks rocking cool outfits!
 * Clicking any cat pets them and cycles their outfit.
 */
export function IdeWaitingCats({
  enabled,
  running,
  onSummon,
  onOpenDuck,
}: {
  enabled: boolean;
  running: boolean;
  onSummon: () => void;
  onOpenDuck?: () => void;
}) {
  const [petted, setPetted] = useState<CatId | null>(null);
  const [outfits, setOutfits] = useState<Record<CatId, CatOutfit | undefined>>(DEFAULT_WAIT_OUTFITS);
  const [boast, setBoast] = useState<string | null>(null);
  const petTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
  }, []);

  // Randomly swap one cat's outfit every ~14s so the crew keeps changing clothes.
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const cat = CAT_IDS[Math.floor(Math.random() * CAT_IDS.length)];
      setOutfits((prev) => {
        const cur = prev[cat];
        const choices: (CatOutfit | undefined)[] = [...CAT_OUTFIT_IDS, undefined].filter((o) => o !== cur);
        const next = choices[Math.floor(Math.random() * choices.length)];
        return { ...prev, [cat]: next };
      });
    }, 14_000);
    return () => window.clearInterval(id);
  }, [enabled]);

  if (!enabled) {
    return (
      <p className="px-1 py-4 text-center text-sm text-ink/60">
        {running ? "Running…" : "Press ▶ Run (Ctrl/⌘+Enter) and the output shows up here."}
      </p>
    );
  }

  const cycleOutfit = (id: CatId) => {
    setPetted(id);
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    petTimerRef.current = window.setTimeout(() => setPetted((cur) => (cur === id ? null : cur)), 1400);
    const cur = outfits[id];
    const idx = cur ? CAT_OUTFIT_IDS.indexOf(cur) : -1;
    const next = idx + 1 >= CAT_OUTFIT_IDS.length ? undefined : CAT_OUTFIT_IDS[idx + 1];
    setOutfits((prev) => ({ ...prev, [id]: next }));
    setBoast(next ? CAT_OUTFITS[next].boast(CATS[id].name) : `${CATS[id].name} is keeping it au naturel!`);
  };

  return (
    <div className="my-2 flex flex-col items-center gap-2 border-2 border-dashed border-line/35 bg-surface px-3 py-4 text-center">
      <div className="flex items-end justify-center gap-3 pt-2">
        {CAT_IDS.map((id, i) => {
          const c = CATS[id];
          const pose: CatPose = petted === id ? "happy" : running ? "play" : "sit";
          return (
            <button
              key={id}
              type="button"
              onClick={() => cycleOutfit(id)}
              className="group flex flex-col items-center gap-0.5 transition-transform hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-amber"
              title={`Click ${c.name} to pet & swap outfits!`}
            >
              <span className={running ? (i % 2 === 0 ? "cat-play-hop" : "cat-play-hop-alt") : ""}>
                <CatSprite cat={id} pose={pose} outfit={outfits[id]} size={64} decorative />
              </span>
              <span className="font-mono text-[10px] font-semibold" style={{ color: c.accent }}>
                {c.name}
              </span>
            </button>
          );
        })}
      </div>
      <p className="font-mono text-xs text-ink/80">
        {running
          ? "Compiling & running… Luna, Whiskers & Socks are cheering for AC!"
          : "Luna, Whiskers & Socks are waiting for your code — press ▶ Run (Ctrl/⌘+Enter)!"}
      </p>
      {boast ? (
        <p className="font-mono text-[11px] font-semibold text-acm-dark">{boast}</p>
      ) : (
        <p className="font-mono text-[10px] text-ink/55">Click any kitty to pet &amp; try on cool outfits!</p>
      )}
      {!running && (
        <div className="mt-0.5 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onSummon}
            className="border border-line/50 bg-panel px-2 py-0.5 font-mono text-[10px] text-ink/75 hover:border-acm hover:text-acm"
          >
            🎲 Playtime / tip
          </button>
          {onOpenDuck && (
            <button
              type="button"
              onClick={onOpenDuck}
              className="border border-line/50 bg-panel px-2 py-0.5 font-mono text-[10px] text-ink/75 hover:border-acm hover:text-acm"
              title="Talk through a bug with a cat & rubber ducky"
            >
              🦆 Rubber Duck
            </button>
          )}
        </div>
      )}
    </div>
  );
}
