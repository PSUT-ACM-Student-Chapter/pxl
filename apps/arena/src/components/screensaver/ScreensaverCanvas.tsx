"use client";

import { useEffect, useRef } from "react";
import {
  matchKonami,
  matchSecretWord,
  type MazePlayMode,
  type PongPlayMode,
  type ScreensaverMode,
  type SecretTrigger,
} from "@/lib/screensaver";
import { ScreensaverEngine } from "./engine";

export type ScreensaverActions = {
  trigger: (t: SecretTrigger) => void;
  moveMaze: (dx: number, dy: number) => void;
  newMaze: () => void;
};

export type ScreensaverCanvasProps = {
  mode: ScreensaverMode;
  showClock: boolean;
  scanlines: boolean;
  speed: number;
  pongPlayMode?: PongPlayMode;
  mazePlayMode?: MazePlayMode;
  paused?: boolean;
  interactive?: boolean;
  className?: string;
  onSecretToast?: (msg: string) => void;
  actionsRef?: React.MutableRefObject<ScreensaverActions | null>;
};

export function ScreensaverCanvas({
  mode,
  showClock,
  scanlines,
  speed,
  pongPlayMode = "auto",
  mazePlayMode = "auto",
  paused = false,
  interactive = true,
  className = "",
  onSecretToast,
  actionsRef,
}: ScreensaverCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<ScreensaverEngine | null>(null);
  const pausedRef = useRef(paused);
  const modeRef = useRef(mode);
  const pongPlayRef = useRef(pongPlayMode);
  const mazePlayRef = useRef(mazePlayMode);
  const onToastRef = useRef(onSecretToast);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    modeRef.current = mode;
    pongPlayRef.current = pongPlayMode;
    mazePlayRef.current = mazePlayMode;
  }, [mode, pongPlayMode, mazePlayMode]);

  useEffect(() => {
    onToastRef.current = onSecretToast;
  }, [onSecretToast]);

  // Create engine and run 60fps loop once per mount.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const engine = new ScreensaverEngine({
      mode,
      showClock,
      speed,
      reducedMotion,
      pongPlayMode,
      mazePlayMode,
      onToast: (msg) => onToastRef.current?.(msg),
    });
    engineRef.current = engine;
    if (actionsRef) {
      actionsRef.current = {
        trigger: (t) => engine.triggerSecret(t),
        moveMaze: (dx, dy) => engine.moveMaze(dx, dy),
        newMaze: () => engine.regenerateMaze(),
      };
    }

    let dirty = true;
    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      engine.resize(w, h);
      dirty = true;
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);

    let rafId = 0;
    let lastTs = performance.now();
    const frame = (ts: number) => {
      const dt = (ts - lastTs) / 1000;
      lastTs = ts;
      if (!pausedRef.current) {
        const now = new Date();
        engine.update(dt, now);
        engine.render(ctx, now);
        dirty = false;
      } else if (dirty) {
        engine.render(ctx, new Date());
        dirty = false;
      }
      rafId = window.requestAnimationFrame(frame);
    };
    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      if (actionsRef) actionsRef.current = null;
      engineRef.current = null;
    };
    // Initial engine bootstrap only; option updates go through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push prop changes into the running engine without tearing down the canvas.
  useEffect(() => {
    engineRef.current?.setOptions({ mode, showClock, speed, pongPlayMode, mazePlayMode });
  }, [mode, showClock, speed, pongPlayMode, mazePlayMode]);

  // Keyboard listener for secret words, Konami code, manual Maze, and 1P/2P Pong.
  useEffect(() => {
    if (!interactive) return;
    let wordBuf = "";
    let konamiBuf: string[] = [];

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const curMode = modeRef.current;
      const isArrow = e.code.startsWith("Arrow");

      // Prevent accidental page scrolling when playing Maze/Pong or in fullscreen.
      if (
        isArrow &&
        (Boolean(document.fullscreenElement) ||
          (curMode === "maze" && mazePlayRef.current === "manual") ||
          (curMode === "pong" && pongPlayRef.current !== "auto"))
      ) {
        e.preventDefault();
      }

      // Manual Maze movement (Arrows or WASD)
      if (curMode === "maze" && mazePlayRef.current === "manual") {
        if (e.code === "ArrowUp" || e.code === "KeyW") engineRef.current?.moveMaze(0, -1);
        else if (e.code === "ArrowDown" || e.code === "KeyS") engineRef.current?.moveMaze(0, 1);
        else if (e.code === "ArrowLeft" || e.code === "KeyA") engineRef.current?.moveMaze(-1, 0);
        else if (e.code === "ArrowRight" || e.code === "KeyD") engineRef.current?.moveMaze(1, 0);
      }

      engineRef.current?.setKey(e.code, true);

      const konami = matchKonami(konamiBuf, e.key);
      konamiBuf = konami.nextBuffer;
      if (konami.matched) {
        engineRef.current?.triggerSecret("konami");
        return;
      }

      // Avoid triggering short secret words while actively steering with WASD in Maze/Pong.
      const usingWasdToPlay =
        (curMode === "maze" && mazePlayRef.current === "manual") ||
        (curMode === "pong" && pongPlayRef.current !== "auto");
      if (!usingWasdToPlay) {
        const word = matchSecretWord(wordBuf, e.key);
        wordBuf = word.nextBuffer;
        if (word.trigger) {
          engineRef.current?.triggerSecret(word.trigger);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      engineRef.current?.setKey(e.code, false);
    };

    const onBlur = () => {
      engineRef.current?.clearKeys();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [interactive]);

  return (
    <div className={`relative overflow-hidden select-none bg-[#050914] ${className}`}>
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair touch-none"
        onPointerMove={(e) => {
          if (!interactive) return;
          const rect = e.currentTarget.getBoundingClientRect();
          engineRef.current?.setPointer(e.clientX - rect.left, e.clientY - rect.top, true);
        }}
        onPointerLeave={() => {
          engineRef.current?.setPointer(-9999, -9999, false);
        }}
        onPointerDown={(e) => {
          if (!interactive) return;
          const rect = e.currentTarget.getBoundingClientRect();
          engineRef.current?.handleClick(e.clientX - rect.left, e.clientY - rect.top);
        }}
      />
      {scanlines && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0.24) 0 1px, transparent 1px 3px), radial-gradient(circle at center, transparent 58%, rgba(0, 0, 0, 0.42) 100%)",
          }}
        />
      )}
    </div>
  );
}
