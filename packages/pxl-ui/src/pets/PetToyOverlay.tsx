"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PettingZoo, type PettingZooPet } from "../PettingZoo";
import { CAT_IDS, CATS, type CatId } from "./cats";
import {
  PET_BAT_BALL_EVENT,
  PET_CATCH_SNOW_EVENT,
  PET_SNACK_EVENT,
  PET_TOY_STATE_EVENT,
  PET_TOYS_PREF_KEY,
  clampThrowVelocity,
  createSnowflakes,
  pickTargetSnowflake,
  stepBallPhysics,
  stepPendulum,
  stepSnowflakesInPlace,
  type BallKind,
  type BallState,
  type Snowflake,
  type ToyBroadcast,
  type ToyToolMode,
} from "./pet-toys";
import { CatFace, ToySprite } from "./CatSprite";
import { BoPropSprite } from "./PandaSprite";

const BALL_RADIUS = 18;
const LASER_TRAIL_LEN = 5;
const LASER_STILL_MS = 2000;
const SNOWFLAKE_COUNT = 18;

const EMPTY_TOY: ToyBroadcast = { mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false };

function readSavedBallKind(): BallKind {
  try {
    const raw = window.localStorage.getItem(PET_TOYS_PREF_KEY);
    if (!raw) return "yarn";
    const parsed = JSON.parse(raw) as { ballKind?: BallKind };
    return parsed.ballKind === "bell_ball" ? "bell_ball" : "yarn";
  } catch {
    return "yarn";
  }
}

function saveBallKind(kind: BallKind) {
  try {
    window.localStorage.setItem(PET_TOYS_PREF_KEY, JSON.stringify({ ballKind: kind }));
  } catch {
    // Ignore storage errors.
  }
}

function dispatchToyState(payload: ToyBroadcast) {
  document.dispatchEvent(new CustomEvent<ToyBroadcast>(PET_TOY_STATE_EVENT, { detail: payload }));
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Unified Petting Zoo corner & interactive physics toy overlay for PXL Arena and PXL IDE.
 * Uses `@pxl/ui/PettingZoo` for the corner picker and direct DOM transforms inside
 * `requestAnimationFrame` for jitter-free 60 FPS ball, laser, wand, and snow motion.
 */
export function PetToyOverlay<TCat extends CatId = CatId>({
  enabled,
  visible = true,
  pets = CAT_IDS as readonly TCat[],
  selectedPet,
  onSelectPet,
  onToggleEnabled,
  onWakeSilent,
  floorOffset = 18,
  mobileFloorOffset,
  shopHref,
  shopLabel,
  duckOpen = false,
  onToggleDuck,
  positionClassName = "right-3 bottom-8",
}: {
  enabled: boolean;
  visible?: boolean;
  pets?: readonly TCat[];
  selectedPet: "auto" | TCat;
  onSelectPet: (pet: "auto" | TCat) => void;
  onToggleEnabled: () => void;
  onWakeSilent?: () => void;
  floorOffset?: number;
  /** Optional minimum floor offset on viewports narrower than 768px (e.g. `72` to clear Arena's mobile nav bar). */
  mobileFloorOffset?: number;
  shopHref?: string;
  shopLabel?: string;
  duckOpen?: boolean;
  onToggleDuck?: () => void;
  positionClassName?: string;
}) {
  const [mode, setMode] = useState<ToyToolMode>("none");
  const [ballKind, setBallKind] = useState<BallKind>("yarn");
  const [ballActive, setBallActive] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [cursorVisible, setCursorVisible] = useState(false);

  const ballRef = useRef<BallState | null>(null);
  const ballElRef = useRef<HTMLDivElement | null>(null);
  const laserDotRef = useRef<HTMLSpanElement | null>(null);
  const laserTrailRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const laserTrailPtsRef = useRef<{ x: number; y: number }[]>([]);
  const wandElRef = useRef<HTMLDivElement | null>(null);
  const snowRef = useRef<Snowflake[]>([]);
  const snowElRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const draggingRef = useRef(false);
  const dragSamplesRef = useRef<{ x: number; y: number; t: number }[]>([]);
  const cursorRef = useRef<{ x: number; y: number; vx: number; lastMove: number }>({
    x: 0,
    y: 0,
    vx: 0,
    lastMove: 0,
  });
  const pendulumRef = useRef<{ angle: number; vel: number }>({ angle: 0, vel: 0 });
  const modeRef = useRef<ToyToolMode>("none");
  const snackTimerRef = useRef<number | null>(null);
  const kickBallLoopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const t = window.setTimeout(() => setBallKind(readSavedBallKind()), 0);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    return () => {
      if (snackTimerRef.current) window.clearTimeout(snackTimerRef.current);
    };
  }, []);

  const effectiveFloorOffset = useCallback(
    () =>
      typeof window !== "undefined" && mobileFloorOffset !== undefined && window.innerWidth < 768
        ? Math.max(floorOffset, mobileFloorOffset)
        : floorOffset,
    [floorOffset, mobileFloorOffset],
  );

  const clearToy = useCallback(() => {
    if (modeRef.current === "ball") {
      const nextKind: BallKind = ballKind === "yarn" ? "bell_ball" : "yarn";
      setBallKind(nextKind);
      saveBallKind(nextKind);
    }
    modeRef.current = "none";
    ballRef.current = null;
    draggingRef.current = false;
    laserTrailPtsRef.current = [];
    snowRef.current = [];
    setMode("none");
    setBallActive(false);
    setDragging(false);
    setCursorVisible(false);
    dispatchToyState(EMPTY_TOY);
  }, [ballKind]);

  // Reset active toy whenever pets are disabled or hidden.
  useEffect(() => {
    if (!enabled || !visible) {
      const t = window.setTimeout(() => clearToy(), 0);
      return () => window.clearTimeout(t);
    }
  }, [clearToy, enabled, visible]);

  // Escape turns off any active toy tool (without interfering with CodeMirror or open popovers).
  useEffect(() => {
    if (mode === "none") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest?.(".cm-editor")) return;
      clearToy();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clearToy, mode]);

  const applyBallTransform = useCallback((b: BallState) => {
    const el = ballElRef.current;
    if (!el) return;
    el.style.transform = `translate3d(${(b.x - b.radius).toFixed(1)}px, ${(b.y - b.radius).toFixed(1)}px, 0) rotate(${Math.round(b.rotation)}deg)`;
  }, []);

  // Listen for pet batting/nudging the ball to keep play lively.
  useEffect(() => {
    const onBat = (e: Event) => {
      const detail = (e as CustomEvent<{ dir?: number }>).detail;
      const cur = ballRef.current;
      if (!cur || draggingRef.current) return;
      const dir = detail?.dir ?? (Math.random() < 0.5 ? 1 : -1);
      ballRef.current = {
        ...cur,
        vx: dir * (260 + Math.random() * 200),
        vy: -(300 + Math.random() * 180),
      };
      kickBallLoopRef.current?.();
    };
    document.addEventListener(PET_BAT_BALL_EVENT, onBat);
    return () => document.removeEventListener(PET_BAT_BALL_EVENT, onBat);
  }, []);

  // Ball 2D physics loop (pauses when resting, dragging, or tab hidden; broadcasts cleanup on unmount/mode change).
  useEffect(() => {
    if (!enabled || !visible || mode !== "ball" || !ballActive) return;
    let raf = 0;
    let prev = performance.now();
    let lastBroadcast = 0;

    if (ballRef.current) {
      applyBallTransform(ballRef.current);
      dispatchToyState({
        mode: "ball",
        x: ballRef.current.x,
        y: ballRef.current.y,
        vx: ballRef.current.vx,
        vy: ballRef.current.vy,
        active: true,
      });
    }

    const tick = (now: number) => {
      raf = 0;
      const cur = ballRef.current;
      if (!cur || modeRef.current !== "ball" || document.hidden || draggingRef.current) return;

      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;

      const next = stepBallPhysics(cur, dt, {
        width: window.innerWidth,
        height: window.innerHeight,
        floorOffset: effectiveFloorOffset(),
      });
      const moved =
        Math.abs(next.x - cur.x) > 0.05 ||
        Math.abs(next.y - cur.y) > 0.05 ||
        Math.abs(next.vx) > 0.5 ||
        Math.abs(next.vy) > 0.5;
      ballRef.current = next;
      if (moved) {
        applyBallTransform(next);
        if (now - lastBroadcast >= 32) {
          lastBroadcast = now;
          dispatchToyState({ mode: "ball", x: next.x, y: next.y, vx: next.vx, vy: next.vy, active: true });
        }
        raf = window.requestAnimationFrame(tick);
      } else {
        applyBallTransform(next);
        dispatchToyState({ mode: "ball", x: next.x, y: next.y, vx: 0, vy: 0, active: true });
      }
    };

    const startLoop = () => {
      if (raf || document.hidden || modeRef.current !== "ball" || draggingRef.current) return;
      prev = performance.now();
      raf = window.requestAnimationFrame(tick);
    };
    kickBallLoopRef.current = startLoop;

    const onVisibility = () => {
      if (!document.hidden) startLoop();
    };

    document.addEventListener("visibilitychange", onVisibility);
    startLoop();
    return () => {
      kickBallLoopRef.current = null;
      document.removeEventListener("visibilitychange", onVisibility);
      if (raf) window.cancelAnimationFrame(raf);
      dispatchToyState(EMPTY_TOY);
    };
  }, [applyBallTransform, ballActive, effectiveFloorOffset, enabled, mode, visible]);

  // Laser pointer & Feather wand tracking (pauses when tab hidden, decays stationary laser trail).
  useEffect(() => {
    if (!enabled || !visible || (mode !== "laser" && mode !== "wand")) return;
    let raf = 0;
    let prev = performance.now();
    let seenPointer = false;
    cursorRef.current = { x: 0, y: 0, vx: 0, lastMove: prev };
    pendulumRef.current = { angle: 0, vel: 0 };
    laserTrailPtsRef.current = [];
    let lastSentX = -1;
    let lastSentY = -1;
    let lastSentStill = false;

    const startLoop = () => {
      if (raf || document.hidden) return;
      prev = performance.now();
      raf = window.requestAnimationFrame(tick);
    };

    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      const dt = Math.max(0.004, (now - cursorRef.current.lastMove) / 1000);
      const vx = seenPointer ? (e.clientX - cursorRef.current.x) / dt : 0;
      cursorRef.current = { x: e.clientX, y: e.clientY, vx, lastMove: now };
      if (!seenPointer) {
        seenPointer = true;
        setCursorVisible(true);
      }
      if (mode === "laser") {
        const pts = laserTrailPtsRef.current;
        pts.push({ x: e.clientX, y: e.clientY });
        if (pts.length > LASER_TRAIL_LEN) pts.shift();
      }
      startLoop();
    };

    const tick = (now: number) => {
      if (document.hidden || (modeRef.current !== "laser" && modeRef.current !== "wand")) {
        raf = 0;
        return;
      }
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const c = cursorRef.current;

      let keepRunning = false;
      if (seenPointer) {
        if (mode === "laser") {
          if (laserDotRef.current) {
            laserDotRef.current.style.transform = `translate3d(${Math.round(c.x - 5)}px, ${Math.round(c.y - 5)}px, 0)`;
          }
          const pts = laserTrailPtsRef.current;
          if (now - c.lastMove > 90 && pts.length > 0) {
            pts.shift();
          }
          for (let i = 0; i < LASER_TRAIL_LEN; i++) {
            const el = laserTrailRefs.current[i];
            const pt = pts[i];
            if (!el) continue;
            if (pt) {
              el.style.opacity = String(((i + 1) / (pts.length + 1)) * 0.45);
              el.style.transform = `translate3d(${Math.round(pt.x - 3)}px, ${Math.round(pt.y - 3)}px, 0)`;
            } else {
              el.style.opacity = "0";
            }
          }
          const laserStill = now - c.lastMove >= LASER_STILL_MS;
          if (c.x !== lastSentX || c.y !== lastSentY || laserStill !== lastSentStill) {
            lastSentX = c.x;
            lastSentY = c.y;
            lastSentStill = laserStill;
            dispatchToyState({ mode, x: c.x, y: c.y, vx: c.vx, vy: 0, laserStill, active: true });
          }
          keepRunning = !laserStill || pts.length > 0;
        } else if (mode === "wand") {
          const nextP = stepPendulum(pendulumRef.current.angle, pendulumRef.current.vel, c.vx, dt);
          pendulumRef.current = { angle: nextP.angle, vel: nextP.angularVel };
          c.vx *= 0.85;
          if (wandElRef.current) {
            wandElRef.current.style.transform = `translate3d(${Math.round(c.x - 8)}px, ${Math.round(c.y - 8)}px, 0) rotate(${(nextP.angle * 42).toFixed(1)}deg)`;
          }
          if (c.x !== lastSentX || c.y !== lastSentY) {
            lastSentX = c.x;
            lastSentY = c.y;
            dispatchToyState({ mode, x: c.x, y: c.y, vx: c.vx, vy: 0, active: true });
          }
          keepRunning = Math.abs(nextP.angle) > 0.004 || Math.abs(nextP.angularVel) > 0.01 || Math.abs(c.vx) > 2;
        }
      }

      if (keepRunning) {
        raf = window.requestAnimationFrame(tick);
      } else {
        raf = 0;
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) window.cancelAnimationFrame(raf);
      dispatchToyState(EMPTY_TOY);
    };
  }, [enabled, mode, visible]);

  // Global drag listeners while throwing the ball.
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      const samples = dragSamplesRef.current;
      samples.push({ x: e.clientX, y: e.clientY, t: now });
      if (samples.length > 5) samples.shift();
      const cur = ballRef.current;
      if (cur) {
        const next = { ...cur, x: e.clientX, y: e.clientY, vx: 0, vy: 0 };
        ballRef.current = next;
        applyBallTransform(next);
        dispatchToyState({ mode: "ball", x: e.clientX, y: e.clientY, vx: 0, vy: 0, active: true });
      }
    };
    const onUp = () => {
      draggingRef.current = false;
      setDragging(false);
      const samples = dragSamplesRef.current;
      let vx = 0;
      let vy = -260;
      if (samples.length >= 2) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        const dt = Math.max(0.016, (last.t - first.t) / 1000);
        const clamped = clampThrowVelocity((last.x - first.x) / dt, (last.y - first.y) / dt);
        vx = clamped.vx;
        vy = clamped.vy;
      }
      dragSamplesRef.current = [];
      if (ballRef.current) {
        ballRef.current = { ...ballRef.current, vx, vy };
        kickBallLoopRef.current?.();
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onUp, { passive: true });
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [applyBallTransform, dragging]);

  // Interactive snow flurry loop (zero-GC in-place step, pauses on hidden tab, respects reduced motion).
  useEffect(() => {
    if (!enabled || !visible || mode !== "snow") return;
    let raf = 0;
    let prev = performance.now();
    let lastBroadcast = 0;
    const reduced = prefersReducedMotion();
    snowRef.current = createSnowflakes(SNOWFLAKE_COUNT, window.innerWidth, window.innerHeight);

    const onCatch = (e: Event) => {
      const flakeId = (e as CustomEvent<{ flakeId?: number }>).detail?.flakeId;
      if (typeof flakeId !== "number") return;
      const vw = window.innerWidth;
      for (const f of snowRef.current) {
        if (f.id === flakeId) {
          f.x = Math.round(24 + Math.random() * Math.max(80, vw - 180));
          f.y = -16;
          break;
        }
      }
    };

    const onClickDrop = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, a, input, textarea, select, [role='dialog'], .cm-editor")) return;
      const flakes = snowRef.current;
      if (flakes.length === 0) return;
      const start = Math.floor(Math.random() * flakes.length);
      for (let i = 0; i < 3; i++) {
        const f = flakes[(start + i) % flakes.length];
        f.x = Math.max(16, Math.min(window.innerWidth - 24, e.clientX + (i - 1) * 26));
        f.y = Math.max(8, e.clientY - 24 + i * 10);
      }
    };

    const tick = (now: number) => {
      if (modeRef.current !== "snow") return;
      if (document.hidden) {
        raf = 0;
        return;
      }
      const dt = Math.min(0.05, (now - prev) / 1000) * (reduced ? 0.35 : 1);
      prev = now;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      stepSnowflakesInPlace(snowRef.current, dt, { width: vw, height: vh, floorOffset: effectiveFloorOffset() }, now / 1000);

      for (let i = 0; i < snowRef.current.length; i++) {
        const el = snowElRefs.current[i];
        const f = snowRef.current[i];
        if (!el) continue;
        el.style.transform = `translate3d(${f.x.toFixed(1)}px, ${f.y.toFixed(1)}px, 0)`;
      }

      if (!reduced && now - lastBroadcast >= 48) {
        lastBroadcast = now;
        const target = pickTargetSnowflake(snowRef.current, vh, vw);
        if (target) {
          dispatchToyState({
            mode: "snow",
            x: target.x,
            y: target.y,
            vx: 0,
            vy: target.vy,
            flakeId: target.id,
            active: true,
          });
        }
      }

      raf = window.requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (!document.hidden && !raf && modeRef.current === "snow") {
        prev = performance.now();
        raf = window.requestAnimationFrame(tick);
      }
    };

    document.addEventListener(PET_CATCH_SNOW_EVENT, onCatch);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pointerdown", onClickDrop, { passive: true });
    raf = window.requestAnimationFrame(tick);
    return () => {
      document.removeEventListener(PET_CATCH_SNOW_EVENT, onCatch);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointerdown", onClickDrop);
      if (raf) window.cancelAnimationFrame(raf);
      snowRef.current = [];
      dispatchToyState(EMPTY_TOY);
    };
  }, [effectiveFloorOffset, enabled, mode, visible]);

  const wakeForToy = useCallback(() => {
    if (!enabled) {
      if (onWakeSilent) onWakeSilent();
      else onToggleEnabled();
    }
  }, [enabled, onToggleEnabled, onWakeSilent]);

  const toggleBall = useCallback(() => {
    wakeForToy();
    if (modeRef.current === "ball") {
      clearToy();
      return;
    }
    const startBall: BallState = {
      x: Math.round(window.innerWidth * 0.55),
      y: Math.round(window.innerHeight * 0.44),
      vx: (Math.random() < 0.5 ? 1 : -1) * 240,
      vy: -200,
      radius: BALL_RADIUS,
      kind: ballKind,
      rotation: 0,
    };
    ballRef.current = startBall;
    modeRef.current = "ball";
    setCursorVisible(false);
    setBallActive(true);
    setMode("ball");
  }, [ballKind, clearToy, wakeForToy]);

  const toggleCursorMode = useCallback(
    (next: "laser" | "wand") => {
      wakeForToy();
      ballRef.current = null;
      setBallActive(false);
      setCursorVisible(false);
      const target: ToyToolMode = modeRef.current === next ? "none" : next;
      modeRef.current = target;
      setMode(target);
      if (target === "none") dispatchToyState(EMPTY_TOY);
    },
    [wakeForToy],
  );

  const toggleSnow = useCallback(() => {
    wakeForToy();
    ballRef.current = null;
    setBallActive(false);
    setCursorVisible(false);
    const target: ToyToolMode = modeRef.current === "snow" ? "none" : "snow";
    modeRef.current = target;
    setMode(target);
    if (target === "none") dispatchToyState(EMPTY_TOY);
  }, [wakeForToy]);

  const feedSnack = useCallback(() => {
    const wasEnabled = enabled;
    wakeForToy();
    if (snackTimerRef.current) window.clearTimeout(snackTimerRef.current);
    snackTimerRef.current = window.setTimeout(() => {
      document.dispatchEvent(new CustomEvent(PET_SNACK_EVENT, { detail: { item: "cat_grass" } }));
    }, wasEnabled ? 0 : 60);
  }, [enabled, wakeForToy]);

  const zooPets: PettingZooPet[] = useMemo(
    () =>
      pets.map((id) => ({
        id,
        name: CATS[id].name,
        tagline: CATS[id].tagline,
        accent: CATS[id].accent,
        rare: CATS[id].rare,
        icon: <CatFace cat={id} size={28} decorative />,
      })),
    [pets],
  );

  if (!visible) return null;

  const activePetId = selectedPet !== "auto" && pets.includes(selectedPet) ? selectedPet : null;
  const activePetIcon = !enabled ? (
    <span aria-hidden className="text-xs">
      🐾
    </span>
  ) : activePetId ? (
    <CatFace cat={activePetId} size={20} decorative />
  ) : (
    <span aria-hidden className="text-xs">
      🐾
    </span>
  );
  const activePetLabel = !enabled ? "Pets off" : activePetId ? CATS[activePetId].name : "Petting Zoo";

  return (
    <>
      {/* Throwable bouncing ball */}
      {enabled && mode === "ball" && ballActive && (
        <div
          ref={ballElRef}
          role="button"
          tabIndex={0}
          aria-label="Drag and throw pet ball (or press Enter to toss)"
          title="Drag & flick to throw (or press Enter to toss)! Your pet will chase and bat it."
          onPointerDown={(e) => {
            e.preventDefault();
            draggingRef.current = true;
            setDragging(true);
            dragSamplesRef.current = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (ballRef.current) {
                ballRef.current = {
                  ...ballRef.current,
                  vx: (Math.random() < 0.5 ? 1 : -1) * (280 + Math.random() * 180),
                  vy: -360,
                };
                kickBallLoopRef.current?.();
              }
            }
          }}
          style={{
            width: BALL_RADIUS * 2,
            height: BALL_RADIUS * 2,
            transform: "translate3d(-100px, -100px, 0)",
          }}
          className={`pet-walker-gpu fixed top-0 left-0 z-40 touch-none select-none focus-visible:outline-3 focus-visible:outline-amber ${
            dragging ? "cursor-grabbing scale-110" : "cursor-grab"
          }`}
        >
          <ToySprite toy={ballKind} size={BALL_RADIUS * 2} />
        </div>
      )}

      {/* Laser pointer dot + fading pixel trail */}
      {enabled && mode === "laser" && cursorVisible && (
        <div className="pointer-events-none fixed inset-0 z-40" aria-hidden="true">
          {Array.from({ length: LASER_TRAIL_LEN }, (_, idx) => (
            <span
              key={idx}
              ref={(el) => {
                laserTrailRefs.current[idx] = el;
              }}
              style={{ opacity: 0, transform: "translate3d(-100px, -100px, 0)" }}
              className="pet-walker-gpu fixed top-0 left-0 block h-1.5 w-1.5 bg-[#ff1e3c]"
            />
          ))}
          <span
            ref={laserDotRef}
            style={{ transform: "translate3d(-100px, -100px, 0)" }}
            className="pet-walker-gpu fixed top-0 left-0 block h-2.5 w-2.5 bg-[#ff1e3c] shadow-[0_0_8px_2px_rgba(255,30,60,0.85)]"
          >
            <span className="block h-1 w-1 bg-white" />
          </span>
        </div>
      )}

      {/* Feather wand with damped pendulum sway */}
      {enabled && mode === "wand" && cursorVisible && (
        <div
          ref={wandElRef}
          aria-hidden="true"
          style={{ transform: "translate3d(-100px, -100px, 0)", transformOrigin: "8px 8px" }}
          className="pet-walker-gpu pointer-events-none fixed top-0 left-0 z-40"
        >
          <ToySprite toy="feather_wand" size={44} />
        </div>
      )}

      {/* Interactive pixel snow flurry (crisp white with theme-safe contrast on light & dark backgrounds) */}
      {enabled && mode === "snow" && (
        <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden" aria-hidden="true">
          {Array.from({ length: SNOWFLAKE_COUNT }, (_, idx) => (
            <span
              key={idx}
              ref={(el) => {
                snowElRefs.current[idx] = el;
              }}
              style={{
                width: idx % 3 === 0 ? 8 : 6,
                height: idx % 3 === 0 ? 8 : 6,
                transform: "translate3d(-40px, -40px, 0)",
              }}
              className="pet-walker-gpu fixed top-0 left-0 block border border-acm/75 bg-white/95 shadow-[0_0_4px_rgba(0,133,202,0.35)] dark:border-white/75 dark:bg-white/95 dark:shadow-[0_0_6px_rgba(255,255,255,0.45)]"
            />
          ))}
        </div>
      )}

      <PettingZoo
        enabled={enabled}
        pets={zooPets}
        selectedPetId={activePetId ?? "auto"}
        onSelectPet={(id) => onSelectPet(id === "auto" ? "auto" : (id as TCat))}
        activeToy={mode}
        ballKind={ballKind}
        onToggleBall={toggleBall}
        onToggleLaser={() => toggleCursorMode("laser")}
        onToggleWand={() => toggleCursorMode("wand")}
        onToggleSnow={toggleSnow}
        onClearToy={clearToy}
        onFeedTreat={feedSnack}
        treatIcon={<BoPropSprite kind="bamboo_stalk" size={16} />}
        activePetIcon={activePetIcon}
        activePetLabel={activePetLabel}
        onToggleEnabled={onToggleEnabled}
        shopHref={shopHref}
        shopLabel={shopLabel}
        extraAction={
          onToggleDuck
            ? {
                label: duckOpen ? "Close Duck" : "Duck Debug",
                icon: "🦆",
                active: duckOpen,
                title: "Talk through a bug with your pet & rubber ducky",
                onClick: onToggleDuck,
              }
            : undefined
        }
        positionClassName={positionClassName}
      />
    </>
  );
}
