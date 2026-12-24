"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import { ToySprite } from "./CatSprite";
import { BoPropSprite } from "./PandaSprite";

const BALL_RADIUS = 18;
const LASER_TRAIL_LEN = 6;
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
 * Interactive physics toy & cursor-tool overlay for PXL IDE:
 * - Throwable bouncing yarn/bell ball with 2D gravity, wall/floor bounce, and pet batting
 * - Laser pointer cursor with pixel trail and 2s stationary pounce detection
 * - Feather wand cursor with damped pendulum sway physics
 * - Bamboo / cat-grass snack button
 * Respects pointer-events so normal clicks, typing, and selection stay unobstructed.
 */
export function PetToyOverlay({ enabled, floorOffset = 34 }: { enabled: boolean; floorOffset?: number }) {
  const [mode, setMode] = useState<ToyToolMode>("none");
  const [ballKind, setBallKind] = useState<BallKind>("yarn");
  const [ball, setBall] = useState<BallState | null>(null);
  const [dragging, setDragging] = useState(false);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [trail, setTrail] = useState<{ x: number; y: number }[]>([]);
  const [wandAngle, setWandAngle] = useState(0);
  const [snackPulse, setSnackPulse] = useState(false);

  const ballRef = useRef<BallState | null>(null);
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

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    ballRef.current = ball;
  }, [ball]);

  useEffect(() => {
    const t = window.setTimeout(() => setBallKind(readSavedBallKind()), 0);
    return () => window.clearTimeout(t);
  }, []);

  // Reset when companions are disabled.
  useEffect(() => {
    if (!enabled) {
      const t = window.setTimeout(() => {
        setMode("none");
        setBall(null);
        setCursor(null);
        setTrail([]);
      }, 0);
      dispatchToyState({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
      return () => window.clearTimeout(t);
    }
  }, [enabled]);

  // Escape turns off any active cursor tool.
  useEffect(() => {
    if (mode === "none") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest?.(".cm-editor")) return;
      setMode("none");
      setBall(null);
      setTrail([]);
      dispatchToyState({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  // Listen for pet batting/nudging the ball to keep the chase loop going.
  useEffect(() => {
    const onBat = (e: Event) => {
      const detail = (e as CustomEvent<{ dir?: number }>).detail;
      const cur = ballRef.current;
      if (!cur || draggingRef.current) return;
      const dir = detail?.dir ?? (Math.random() < 0.5 ? 1 : -1);
      const next: BallState = {
        ...cur,
        vx: dir * (280 + Math.random() * 220),
        vy: -(320 + Math.random() * 220),
      };
      ballRef.current = next;
      setBall(next);
    };
    document.addEventListener(PET_BAT_BALL_EVENT, onBat);
    return () => document.removeEventListener(PET_BAT_BALL_EVENT, onBat);
  }, []);

  // Ball 2D physics loop (skips redundant state updates & broadcasts once resting).
  useEffect(() => {
    if (!enabled || mode !== "ball" || !ball) return;
    let raf = 0;
    let prev = performance.now();
    let wasMoving = true;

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
        if (moved || wasMoving) {
          wasMoving = moved;
          ballRef.current = next;
          setBall(next);
          dispatchToyState({ mode: "ball", x: next.x, y: next.y, vx: next.vx, vy: next.vy, active: true });
        }
      }
      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [ball !== null, enabled, floorOffset, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Laser pointer & Feather wand tracking + pendulum physics.
  useEffect(() => {
    if (!enabled || (mode !== "laser" && mode !== "wand")) return;
    let raf = 0;
    let prev = performance.now();
    cursorRef.current = { x: 0, y: 0, vx: 0, lastMove: prev };
    let lastSentX = -1;
    let lastSentY = -1;
    let lastSentStill = false;

    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      const dt = Math.max(0.004, (now - cursorRef.current.lastMove) / 1000);
      const vx = cursorRef.current.x > 0 ? (e.clientX - cursorRef.current.x) / dt : 0;
      cursorRef.current = { x: e.clientX, y: e.clientY, vx, lastMove: now };
      setCursor({ x: e.clientX, y: e.clientY });
      if (mode === "laser") {
        setTrail((t) => [...t.slice(-(LASER_TRAIL_LEN - 1)), { x: e.clientX, y: e.clientY }]);
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const c = cursorRef.current;
      if (mode === "wand") {
        const prevAngle = pendulumRef.current.angle;
        const nextP = stepPendulum(prevAngle, pendulumRef.current.vel, c.vx, dt);
        pendulumRef.current = { angle: nextP.angle, vel: nextP.angularVel };
        if (Math.abs(nextP.angle - prevAngle) > 0.002) {
          setWandAngle(nextP.angle);
        }
        c.vx *= 0.85;
      }
      const laserStill = mode === "laser" && now - c.lastMove >= LASER_STILL_MS;
      if ((c.x > 0 || c.y > 0) && (c.x !== lastSentX || c.y !== lastSentY || laserStill !== lastSentStill)) {
        lastSentX = c.x;
        lastSentY = c.y;
        lastSentStill = laserStill;
        dispatchToyState({ mode, x: c.x, y: c.y, vx: c.vx, vy: 0, laserStill, active: true });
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
  }, [enabled, mode]);

  // Global drag listeners while throwing the ball (handles pointercancel and window blur).
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      const samples = dragSamplesRef.current;
      samples.push({ x: e.clientX, y: e.clientY, t: now });
      if (samples.length > 5) samples.shift();
      setBall((cur) => {
        if (!cur) return null;
        const next = { ...cur, x: e.clientX, y: e.clientY, vx: 0, vy: 0 };
        ballRef.current = next;
        return next;
      });
      dispatchToyState({ mode: "ball", x: e.clientX, y: e.clientY, vx: 0, vy: 0, active: true });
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
      setBall((cur) => {
        if (!cur) return null;
        const next = { ...cur, vx, vy };
        ballRef.current = next;
        return next;
      });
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
  }, [dragging]);

  const toggleBall = useCallback(() => {
    if (mode === "ball") {
      setMode("none");
      setBall(null);
      dispatchToyState({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
      return;
    }
    const nextKind: BallKind = ballKind === "yarn" ? "bell_ball" : "yarn";
    setBallKind(nextKind);
    saveBallKind(nextKind);
    const startBall: BallState = {
      x: Math.round(window.innerWidth * 0.55),
      y: Math.round(window.innerHeight * 0.42),
      vx: (Math.random() < 0.5 ? 1 : -1) * 260,
      vy: -220,
      radius: BALL_RADIUS,
      kind: nextKind,
      rotation: 0,
    };
    ballRef.current = startBall;
    setBall(startBall);
    setMode("ball");
  }, [ballKind, mode]);

  const toggleCursorMode = useCallback((next: "laser" | "wand") => {
    setBall(null);
    setTrail([]);
    const target: ToyToolMode = modeRef.current === next ? "none" : next;
    modeRef.current = target;
    setMode(target);
    if (target === "none") {
      dispatchToyState({ mode: "none", x: 0, y: 0, vx: 0, vy: 0, active: false });
    }
  }, []);

  const snackTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (snackTimerRef.current) window.clearTimeout(snackTimerRef.current);
  }, []);

  const feedSnack = useCallback(() => {
    setSnackPulse(true);
    if (snackTimerRef.current) window.clearTimeout(snackTimerRef.current);
    snackTimerRef.current = window.setTimeout(() => setSnackPulse(false), 700);
    document.dispatchEvent(new CustomEvent(PET_SNACK_EVENT, { detail: { item: "cat_grass" } }));
  }, []);

  if (!enabled) return null;

  return (
    <>
      {/* Throwable bouncing ball */}
      {mode === "ball" && ball && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Drag and throw pet ball"
          title="Drag & flick to throw! Pets will chase and bat it."
          onPointerDown={(e) => {
            e.preventDefault();
            draggingRef.current = true;
            setDragging(true);
            dragSamplesRef.current = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
          }}
          style={{
            transform: `translate3d(${Math.round(ball.x - ball.radius)}px, ${Math.round(ball.y - ball.radius)}px, 0) rotate(${Math.round(ball.rotation)}deg)`,
            width: ball.radius * 2,
            height: ball.radius * 2,
          }}
          className={`fixed top-0 left-0 z-40 touch-none select-none ${dragging ? "cursor-grabbing scale-110" : "cursor-grab"}`}
        >
          <ToySprite toy={ball.kind} size={ball.radius * 2} />
        </div>
      )}

      {/* Laser pointer dot + fading pixel trail */}
      {mode === "laser" && cursor && (
        <div className="pointer-events-none fixed inset-0 z-40" aria-hidden="true">
          {trail.map((pt, idx) => (
            <span
              key={idx}
              style={{
                transform: `translate3d(${Math.round(pt.x - 3)}px, ${Math.round(pt.y - 3)}px, 0)`,
                opacity: ((idx + 1) / (trail.length + 1)) * 0.45,
              }}
              className="fixed top-0 left-0 block h-1.5 w-1.5 bg-[#ff1e3c]"
            />
          ))}
          <span
            style={{ transform: `translate(${Math.round(cursor.x - 5)}px, ${Math.round(cursor.y - 5)}px)` }}
            className="fixed top-0 left-0 block h-2.5 w-2.5 bg-[#ff1e3c] shadow-[0_0_8px_2px_rgba(255,30,60,0.85)]"
          >
            <span className="block h-1 w-1 bg-white" />
          </span>
        </div>
      )}

      {/* Feather wand with damped pendulum sway */}
      {mode === "wand" && cursor && (
        <div
          aria-hidden="true"
          style={{
            transform: `translate(${Math.round(cursor.x - 8)}px, ${Math.round(cursor.y - 8)}px) rotate(${(wandAngle * 42).toFixed(1)}deg)`,
            transformOrigin: "8px 8px",
          }}
          className="pointer-events-none fixed top-0 left-0 z-40"
        >
          <ToySprite toy="feather_wand" size={44} />
        </div>
      )}

      {/* Compact unobtrusive toy toolbar */}
      <div
        role="toolbar"
        aria-label="Pet toys"
        className="fixed right-3 bottom-9 z-30 flex items-center gap-1 border-2 border-line bg-panel/95 px-1.5 py-1 shadow-[2px_2px_0_0_var(--color-shadow)]"
      >
        <button
          type="button"
          onClick={toggleBall}
          className={`cursor-pointer border px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
            mode === "ball" ? "border-line bg-amber text-ink font-bold" : "border-transparent text-ink/80 hover:border-line/40"
          }`}
          title={mode === "ball" ? "Put ball away (Esc)" : "Toss a bouncing yarn/bell ball"}
          aria-pressed={mode === "ball"}
        >
          {ballKind === "bell_ball" ? "🔔" : "🧶"}
        </button>
        <button
          type="button"
          onClick={() => toggleCursorMode("laser")}
          className={`cursor-pointer border px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
            mode === "laser" ? "border-line bg-amber text-ink font-bold" : "border-transparent text-ink/80 hover:border-line/40"
          }`}
          title={mode === "laser" ? "Turn off laser pointer (Esc)" : "Laser pointer mode"}
          aria-pressed={mode === "laser"}
        >
          🔴
        </button>
        <button
          type="button"
          onClick={() => toggleCursorMode("wand")}
          className={`cursor-pointer border px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
            mode === "wand" ? "border-line bg-amber text-ink font-bold" : "border-transparent text-ink/80 hover:border-line/40"
          }`}
          title={mode === "wand" ? "Put feather wand away (Esc)" : "Feather wand mode"}
          aria-pressed={mode === "wand"}
        >
          🪶
        </button>
          <button
          type="button"
          onClick={feedSnack}
          className={`inline-flex cursor-pointer items-center justify-center border border-transparent px-1.5 py-0.5 font-mono text-[11px] text-ink/80 hover:border-line/40 ${
            snackPulse ? "cat-toy-bounce" : ""
          }`}
          title="Give bamboo / cat grass treat"
          aria-label="Give bamboo or cat grass treat"
        >
          <BoPropSprite kind="bamboo_stalk" size={16} />
        </button>
      </div>
    </>
  );
}
