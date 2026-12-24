"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PettingZoo, type PettingZooPet } from "@pxl/ui/PettingZoo";
import { CAT_IDS, CATS, type CatId, type SelectedPetPreference } from "@/lib/cats";
import {
  PET_BAT_BALL_EVENT,
  PET_SNACK_EVENT,
  PET_TOY_STATE_EVENT,
  PET_TOYS_PREF_KEY,
  clampThrowVelocity,
  stepBallPhysics,
  stepPendulum,
  type BallKind,
  type BallState,
  type ToyBroadcast,
  type ToyToolMode,
} from "@/lib/pet-toys";
import { CatFace, ToySprite } from "./CatSprite";
import { BoPropSprite } from "./PandaSprite";

const BALL_RADIUS = 18;
const LASER_TRAIL_LEN = 5;
const LASER_STILL_MS = 2000;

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

/**
 * Unified Petting Zoo corner & interactive physics toy overlay for PXL IDE.
 * Uses @pxl/ui/PettingZoo for the corner picker + Rubber Duck launcher and direct
 * DOM transforms inside requestAnimationFrame for smooth 60 FPS toy motion.
 */
export function PetToyOverlay({
  enabled,
  visible = true,
  selectedPet,
  onSelectPet,
  onToggleEnabled,
  duckOpen = false,
  onToggleDuck,
  floorOffset = 34,
}: {
  enabled: boolean;
  visible?: boolean;
  selectedPet: SelectedPetPreference;
  onSelectPet: (pet: SelectedPetPreference) => void;
  onToggleEnabled: () => void;
  duckOpen?: boolean;
  onToggleDuck?: () => void;
  floorOffset?: number;
}) {
  const [mode, setMode] = useState<ToyToolMode>("none");
  const [ballKind, setBallKind] = useState<BallKind>("yarn");
  const [ballActive, setBallActive] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [cursorVisible, setCursorVisible] = useState(false);
  const [snackPulse, setSnackPulse] = useState(false);

  const ballRef = useRef<BallState | null>(null);
  const ballElRef = useRef<HTMLDivElement | null>(null);
  const laserDotRef = useRef<HTMLSpanElement | null>(null);
  const laserTrailRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const laserTrailPtsRef = useRef<{ x: number; y: number }[]>([]);
  const wandElRef = useRef<HTMLDivElement | null>(null);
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

  const clearToy = useCallback(() => {
    modeRef.current = "none";
    ballRef.current = null;
    draggingRef.current = false;
    laserTrailPtsRef.current = [];
    setMode("none");
    setBallActive(false);
    setDragging(false);
    setCursorVisible(false);
    dispatchToyState({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
  }, []);

  // Reset active toy whenever pets are disabled or hidden.
  useEffect(() => {
    if (!enabled || !visible) {
      const t = window.setTimeout(() => clearToy(), 0);
      return () => window.clearTimeout(t);
    }
  }, [clearToy, enabled, visible]);

  // Escape turns off any active toy tool (without interfering with CodeMirror).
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

  // Listen for pet batting/nudging the ball.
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
    };
    document.addEventListener(PET_BAT_BALL_EVENT, onBat);
    return () => document.removeEventListener(PET_BAT_BALL_EVENT, onBat);
  }, []);

  // Ball 2D physics loop using direct DOM transform updates.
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
      const cur = ballRef.current;
      if (!cur || modeRef.current !== "ball") return;
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;

      if (!draggingRef.current) {
        const next = stepBallPhysics(cur, dt, {
          width: window.innerWidth,
          height: window.innerHeight,
          floorOffset,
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
        }
      }
      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [applyBallTransform, ballActive, enabled, floorOffset, mode, visible]);

  // Laser pointer & Feather wand tracking with direct DOM updates.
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
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const c = cursorRef.current;

      if (seenPointer) {
        if (mode === "laser") {
          if (laserDotRef.current) {
            laserDotRef.current.style.transform = `translate3d(${Math.round(c.x - 5)}px, ${Math.round(c.y - 5)}px, 0)`;
          }
          const pts = laserTrailPtsRef.current;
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
        } else if (mode === "wand") {
          const nextP = stepPendulum(pendulumRef.current.angle, pendulumRef.current.vel, c.vx, dt);
          pendulumRef.current = { angle: nextP.angle, vel: nextP.angularVel };
          c.vx *= 0.85;
          if (wandElRef.current) {
            wandElRef.current.style.transform = `translate3d(${Math.round(c.x - 8)}px, ${Math.round(c.y - 8)}px, 0) rotate(${(nextP.angle * 42).toFixed(1)}deg)`;
          }
        }

        const laserStill = mode === "laser" && now - c.lastMove >= LASER_STILL_MS;
        if (c.x !== lastSentX || c.y !== lastSentY || laserStill !== lastSentStill) {
          lastSentX = c.x;
          lastSentY = c.y;
          lastSentStill = laserStill;
          dispatchToyState({ mode, x: c.x, y: c.y, vx: c.vx, vy: 0, laserStill, active: true });
        }
      }
      raf = window.requestAnimationFrame(tick);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.cancelAnimationFrame(raf);
      dispatchToyState({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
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

  const toggleBall = useCallback(() => {
    if (!enabled) onToggleEnabled();
    if (modeRef.current === "ball") {
      clearToy();
      return;
    }
    const nextKind: BallKind = ballKind === "yarn" ? "bell_ball" : "yarn";
    setBallKind(nextKind);
    saveBallKind(nextKind);
    const startBall: BallState = {
      x: Math.round(window.innerWidth * 0.55),
      y: Math.round(window.innerHeight * 0.44),
      vx: (Math.random() < 0.5 ? 1 : -1) * 240,
      vy: -200,
      radius: BALL_RADIUS,
      kind: nextKind,
      rotation: 0,
    };
    ballRef.current = startBall;
    modeRef.current = "ball";
    setCursorVisible(false);
    setBallActive(true);
    setMode("ball");
  }, [ballKind, clearToy, enabled, onToggleEnabled]);

  const toggleCursorMode = useCallback(
    (next: "laser" | "wand") => {
      if (!enabled) onToggleEnabled();
      ballRef.current = null;
      setBallActive(false);
      setCursorVisible(false);
      const target: ToyToolMode = modeRef.current === next ? "none" : next;
      modeRef.current = target;
      setMode(target);
      if (target === "none") {
        dispatchToyState({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
      }
    },
    [enabled, onToggleEnabled],
  );

  const feedSnack = useCallback(() => {
    if (!enabled) onToggleEnabled();
    setSnackPulse(true);
    if (snackTimerRef.current) window.clearTimeout(snackTimerRef.current);
    snackTimerRef.current = window.setTimeout(() => setSnackPulse(false), 700);
    window.setTimeout(() => {
      document.dispatchEvent(new CustomEvent(PET_SNACK_EVENT, { detail: { item: "cat_grass" } }));
    }, enabled ? 0 : 80);
  }, [enabled, onToggleEnabled]);

  const zooPets: PettingZooPet[] = useMemo(
    () =>
      CAT_IDS.map((id) => ({
        id,
        name: CATS[id].name,
        tagline: CATS[id].tagline,
        accent: CATS[id].accent,
        icon: <CatFace cat={id} size={28} decorative />,
      })),
    [],
  );

  if (!visible) return null;

  const activePetId = selectedPet !== "auto" && CAT_IDS.includes(selectedPet) ? selectedPet : null;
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
          aria-label="Drag and throw pet ball"
          title="Drag & flick to throw! Your pet will chase and bat it."
          onPointerDown={(e) => {
            e.preventDefault();
            draggingRef.current = true;
            setDragging(true);
            dragSamplesRef.current = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
          }}
          style={{
            width: BALL_RADIUS * 2,
            height: BALL_RADIUS * 2,
          }}
          className={`pet-walker-gpu fixed top-0 left-0 z-40 touch-none select-none ${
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
              style={{ opacity: 0 }}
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

      <PettingZoo
        enabled={enabled}
        pets={zooPets}
        selectedPetId={activePetId ?? "auto"}
        onSelectPet={(id) => onSelectPet(id === "auto" ? "auto" : (id as CatId))}
        activeToy={mode}
        ballKind={ballKind}
        onToggleBall={toggleBall}
        onToggleLaser={() => toggleCursorMode("laser")}
        onToggleWand={() => toggleCursorMode("wand")}
        onClearToy={clearToy}
        onFeedTreat={feedSnack}
        treatIcon={<BoPropSprite kind="bamboo_stalk" size={16} />}
        treatPulsing={snackPulse}
        activePetIcon={activePetIcon}
        activePetLabel={activePetLabel}
        onToggleEnabled={onToggleEnabled}
        extraAction={
          onToggleDuck
            ? {
                label: duckOpen ? "Close Rubber Duck" : "Rubber Duck Debug",
                icon: "🦆",
                active: duckOpen,
                title: "Talk through a bug with your pet & rubber ducky",
                onClick: onToggleDuck,
              }
            : undefined
        }
        positionClassName="right-3 bottom-8"
      />
    </>
  );
}
