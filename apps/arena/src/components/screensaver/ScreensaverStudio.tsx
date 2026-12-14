"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MODE_CATALOG,
  SCREENSAVER_MODES,
  type MazePlayMode,
  type PongPlayMode,
  type ScreensaverMode,
  type ScreensaverSpeed,
} from "@/lib/screensaver";
import { useScreensaverPrefs } from "./IdleScreensaverProvider";
import { ScreensaverCanvas, type ScreensaverActions } from "./ScreensaverCanvas";

const IDLE_MINUTE_OPTIONS = [1, 3, 5, 10, 15] as const;
const SPEED_OPTIONS: { value: ScreensaverSpeed; label: string }[] = [
  { value: 0.75, label: "0.75×" },
  { value: 1, label: "1×" },
  { value: 1.5, label: "1.5×" },
];

export function ScreensaverStudio() {
  const [prefs, updatePrefs] = useScreensaverPrefs();
  const [mode, setMode] = useState<ScreensaverMode>("cats-bugs");
  const [pongPlayMode, setPongPlayMode] = useState<PongPlayMode>("auto");
  const [mazePlayMode, setMazePlayMode] = useState<MazePlayMode>("auto");
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [showSecrets, setShowSecrets] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<ScreensaverActions | null>(null);
  const hudTimerRef = useRef<number>(0);
  const toastTimerRef = useRef<number>(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const activelyPlayingGame =
    (mode === "maze" && mazePlayMode === "manual") || (mode === "pong" && pongPlayMode !== "auto");

  // Auto-shuffle modes every 45 seconds when enabled (paused while actively playing a mini-game).
  useEffect(() => {
    if (!prefs.autoShuffle || paused || activelyPlayingGame) return;
    const id = window.setInterval(() => {
      setMode((cur) => {
        const idx = SCREENSAVER_MODES.indexOf(cur);
        return SCREENSAVER_MODES[(idx + 1) % SCREENSAVER_MODES.length];
      });
    }, 45_000);
    return () => window.clearInterval(id);
  }, [prefs.autoShuffle, paused, activelyPlayingGame]);

  // Track browser fullscreen changes.
  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      setHudVisible(true);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await stageRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      document.dispatchEvent(new Event("pxl:screensaver-preview"));
    }
  }, []);

  // Auto-hide floating HUD in fullscreen after 2.5s of idle pointer.
  const nudgeHud = useCallback(() => {
    setHudVisible(true);
    window.clearTimeout(hudTimerRef.current);
    if (isFullscreen) {
      hudTimerRef.current = window.setTimeout(() => setHudVisible(false), 2500);
    }
  }, [isFullscreen]);

  useEffect(() => {
    return () => {
      window.clearTimeout(hudTimerRef.current);
      window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Page keyboard shortcuts: 1-7 modes, Space pause, F fullscreen.
  // Single-letter C/S shortcuts are intentionally omitted so typing "ac" / "pspsps" never collides.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key >= "1" && e.key <= "7") {
        const next = SCREENSAVER_MODES[Number(e.key) - 1];
        if (next) setMode(next);
      } else if (e.code === "Space") {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === "f" || e.key === "F") {
        void toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleFullscreen]);

  const activeMeta = MODE_CATALOG.find((m) => m.id === mode) ?? MODE_CATALOG[0];

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-pixel text-[10px] tracking-widest text-acm-dark uppercase">PXL CRT LAB</p>
          <h1 className="mt-1 font-pixel text-lg text-title sm:text-xl">SCREENSAVER STUDIO</h1>
          <p className="mt-1 text-sm text-ink/75">
            Pick a mode, play Maze or 2P Pong, click around with PXL &amp; the cats, or enable the 5-min Arena idle screen.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => document.dispatchEvent(new Event("pxl:screensaver-preview"))}
            className="border-2 border-control bg-surface px-3 py-2 font-pixel text-[10px] text-ink shadow-pixel-sm hover:bg-sky/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
          >
            PREVIEW OVERLAY
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="border-2 border-control bg-crt px-3 py-2 font-pixel text-[10px] text-phosphor shadow-pixel-sm hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor"
          >
            ⛶ FULLSCREEN [F]
          </button>
        </div>
      </div>

      {/* Live Interactive CRT Stage */}
      <section aria-label="Screensaver stage" className="window overflow-hidden">
        <div className="window-bar justify-between">
          <span className="flex items-center gap-2">
            <span aria-hidden>{activeMeta.icon}</span>
            <span>{activeMeta.label.toUpperCase()}</span>
            {paused && (
              <span className="border border-line bg-amber px-1.5 py-0.5 text-[8px] text-console">PAUSED</span>
            )}
          </span>
          <span className="hidden font-term text-base font-normal text-ink/65 md:inline">
            {activeMeta.description}
          </span>
        </div>

        <div
          ref={stageRef}
          onPointerMove={nudgeHud}
          className={`relative w-full bg-[#050914] ${isFullscreen ? "h-dvh" : "h-[56vh] min-h-[360px] max-h-[640px]"}`}
        >
          <ScreensaverCanvas
            mode={mode}
            showClock={prefs.showClock}
            scanlines={prefs.scanlines}
            speed={prefs.speed}
            pongPlayMode={pongPlayMode}
            mazePlayMode={mazePlayMode}
            paused={paused}
            onSecretToast={showToast}
            actionsRef={actionsRef}
            className="h-full w-full"
          />

          {/* Live Easter-egg / victory toast */}
          {toast && (
            <div
              role="status"
              className="pointer-events-none absolute top-4 left-1/2 z-20 -translate-x-1/2 border-2 border-phosphor bg-crt/95 px-3.5 py-1.5 font-term text-lg text-phosphor shadow-pixel-sm"
            >
              {toast}
            </div>
          )}

          {/* Fullscreen-only top-left mode switcher + Pong/Maze play controls (auto-hides) */}
          {isFullscreen && (
            <div
              className={`absolute top-3 left-3 z-20 flex max-w-[74%] flex-col items-start gap-1.5 transition-opacity duration-300 ${
                hudVisible ? "opacity-90 hover:opacity-100" : "pointer-events-none opacity-0"
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5 border border-phosphor/40 bg-console/75 px-2.5 py-1.5 backdrop-blur-sm">
                {MODE_CATALOG.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`border px-2 py-0.5 font-term text-base leading-none transition focus-visible:outline-2 focus-visible:outline-phosphor ${
                      mode === m.id
                        ? "border-phosphor bg-crt text-phosphor"
                        : "border-glow/20 text-glow/80 hover:border-glow/60 hover:text-paper"
                    }`}
                  >
                    <span aria-hidden>{m.icon}</span> {m.shortLabel}
                  </button>
                ))}
              </div>

              {mode === "pong" && (
                <div className="flex flex-wrap items-center gap-1.5 border border-phosphor/50 bg-console/80 px-2.5 py-1.5 font-term text-base backdrop-blur-sm">
                  <span className="font-pixel text-[8px] text-glow/80">PONG:</span>
                  {(
                    [
                      { id: "auto", label: "🤖 CPU" },
                      { id: "1p", label: "🎮 1P vs CPU" },
                      { id: "2p", label: "⚔️ 2P (W/S · ↑/↓)" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPongPlayMode(opt.id)}
                      aria-pressed={pongPlayMode === opt.id}
                      className={`border px-2 py-0.5 leading-none transition focus-visible:outline-2 focus-visible:outline-phosphor ${
                        pongPlayMode === opt.id
                          ? "border-phosphor bg-crt text-phosphor"
                          : "border-glow/25 text-glow/80 hover:border-phosphor/70 hover:text-paper"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {mode === "maze" && (
                <div className="flex flex-wrap items-center gap-1.5 border border-phosphor/50 bg-console/80 px-2.5 py-1.5 font-term text-base backdrop-blur-sm">
                  <span className="font-pixel text-[8px] text-glow/80">MAZE:</span>
                  {(
                    [
                      { id: "auto", label: "🤖 Watch BFS" },
                      { id: "manual", label: "🧭 Play Manual (Arrows/WASD)" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMazePlayMode(opt.id)}
                      aria-pressed={mazePlayMode === opt.id}
                      className={`border px-2 py-0.5 leading-none transition focus-visible:outline-2 focus-visible:outline-phosphor ${
                        mazePlayMode === opt.id
                          ? "border-phosphor bg-crt text-phosphor"
                          : "border-glow/25 text-glow/80 hover:border-phosphor/70 hover:text-paper"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => actionsRef.current?.newMaze()}
                    className="border border-glow/30 bg-navy/70 px-2 py-0.5 leading-none text-glow hover:border-phosphor hover:text-phosphor focus-visible:outline-2 focus-visible:outline-phosphor"
                  >
                    🔄 New
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Touch D-pad inside the stage for manual Maze on phones & tablets (works in fullscreen too!) */}
          {mode === "maze" && mazePlayMode === "manual" && (
            <div
              className="absolute right-3 bottom-3 z-20 grid grid-cols-3 gap-1 sm:[@media(pointer:fine)]:hidden"
              aria-label="Maze directional pad"
            >
              <span />
              <button
                type="button"
                onClick={() => actionsRef.current?.moveMaze(0, -1)}
                className="grid min-h-11 min-w-11 place-items-center border-2 border-phosphor/70 bg-console/80 font-mono text-base font-bold text-phosphor active:bg-crt"
                aria-label="Move up"
              >
                ↑
              </button>
              <span />
              <button
                type="button"
                onClick={() => actionsRef.current?.moveMaze(-1, 0)}
                className="grid min-h-11 min-w-11 place-items-center border-2 border-phosphor/70 bg-console/80 font-mono text-base font-bold text-phosphor active:bg-crt"
                aria-label="Move left"
              >
                ←
              </button>
              <button
                type="button"
                onClick={() => actionsRef.current?.moveMaze(0, 1)}
                className="grid min-h-11 min-w-11 place-items-center border-2 border-phosphor/70 bg-console/80 font-mono text-base font-bold text-phosphor active:bg-crt"
                aria-label="Move down"
              >
                ↓
              </button>
              <button
                type="button"
                onClick={() => actionsRef.current?.moveMaze(1, 0)}
                className="grid min-h-11 min-w-11 place-items-center border-2 border-phosphor/70 bg-console/80 font-mono text-base font-bold text-phosphor active:bg-crt"
                aria-label="Move right"
              >
                →
              </button>
            </div>
          )}

          {/* Sleek, subtly faded right-side vertical dock — keeps the bottom floor 100% clear for cats & Panda Bo! */}
          <div
            className={`absolute top-3 right-3 z-20 flex flex-col items-stretch gap-1.5 border border-phosphor/35 bg-console/65 p-1.5 font-term text-sm backdrop-blur-sm transition-opacity duration-300 ${
              isFullscreen
                ? hudVisible
                  ? "opacity-85 hover:opacity-100"
                  : "pointer-events-none opacity-0"
                : "opacity-85 sm:opacity-45 sm:hover:opacity-100 focus-within:opacity-100"
            }`}
          >
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="flex items-center justify-center gap-1 border border-phosphor/70 bg-crt/90 px-2.5 py-1 text-phosphor hover:brightness-110 focus-visible:outline-2 focus-visible:outline-phosphor"
              title="Toggle Fullscreen (F)"
            >
              <span aria-hidden>{isFullscreen ? "✕" : "⛶"}</span>
              <span>{isFullscreen ? "Exit" : "Full"}</span>
            </button>
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="border border-glow/25 bg-navy/70 px-2.5 py-0.5 text-glow hover:border-phosphor hover:text-phosphor focus-visible:outline-2 focus-visible:outline-phosphor"
              title="Play / Pause (Space)"
            >
              {paused ? "▶ Play" : "⏸ Pause"}
            </button>
            <button
              type="button"
              onClick={() => updatePrefs({ showClock: !prefs.showClock })}
              aria-pressed={prefs.showClock}
              className={`border px-2.5 py-0.5 focus-visible:outline-2 focus-visible:outline-phosphor ${
                prefs.showClock
                  ? "border-phosphor/70 bg-crt/85 text-phosphor"
                  : "border-glow/25 bg-navy/70 text-glow/75 hover:border-glow/60"
              }`}
              title="Toggle living clock"
            >
              🕒 Clock
            </button>
            <button
              type="button"
              onClick={() => updatePrefs({ scanlines: !prefs.scanlines })}
              aria-pressed={prefs.scanlines}
              className={`border px-2.5 py-0.5 focus-visible:outline-2 focus-visible:outline-phosphor ${
                prefs.scanlines
                  ? "border-phosphor/70 bg-crt/85 text-phosphor"
                  : "border-glow/25 bg-navy/70 text-glow/75 hover:border-glow/60"
              }`}
              title="Toggle CRT scanlines"
            >
              ▤ CRT
            </button>
            <button
              type="button"
              onClick={() => updatePrefs({ autoShuffle: !prefs.autoShuffle })}
              aria-pressed={prefs.autoShuffle}
              className={`border px-2.5 py-0.5 focus-visible:outline-2 focus-visible:outline-phosphor ${
                prefs.autoShuffle
                  ? "border-amber bg-amber/20 text-amber"
                  : "border-glow/25 bg-navy/70 text-glow/75 hover:border-glow/60"
              }`}
              title="Cycle modes every 45s"
            >
              🔀 Auto
            </button>
          </div>
        </div>

        {/* Contextual Play-Mode Bar for Verdict Pong & Maze Runner (normal view) */}
        {mode === "pong" && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t-2 border-line/20 bg-panel px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-pixel text-[9px] text-title">PONG MODE:</span>
              {(
                [
                  { id: "auto", label: "🤖 Watch (CPU)" },
                  { id: "1p", label: "🎮 1P vs CPU" },
                  { id: "2p", label: "⚔️ 2P Local" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPongPlayMode(opt.id)}
                  aria-pressed={pongPlayMode === opt.id}
                  className={`border-2 px-2.5 py-1 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm ${
                    pongPlayMode === opt.id
                      ? "border-control bg-crt text-phosphor shadow-pixel-sm"
                      : "border-line/30 bg-surface text-ink hover:border-control"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="font-mono text-xs text-ink/75">
              {pongPlayMode === "auto"
                ? "Relax & watch two PXLs smash verdict bricks."
                : pongPlayMode === "1p"
                  ? "P1: W / S, ↑ / ↓, or Mouse · Right: CPU"
                  : "P1 (Green): W / S · P2 (Cyan): ↑ / ↓"}
            </span>
          </div>
        )}

        {mode === "maze" && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t-2 border-line/20 bg-panel px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-pixel text-[9px] text-title">MAZE MODE:</span>
              {(
                [
                  { id: "auto", label: "🤖 Watch (BFS)" },
                  { id: "manual", label: "🧭 Play Manual" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMazePlayMode(opt.id)}
                  aria-pressed={mazePlayMode === opt.id}
                  className={`border-2 px-2.5 py-1 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm ${
                    mazePlayMode === opt.id
                      ? "border-control bg-crt text-phosphor shadow-pixel-sm"
                      : "border-line/30 bg-surface text-ink hover:border-control"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => actionsRef.current?.newMaze()}
                className="border-2 border-line/35 bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:border-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
              >
                🔄 New Maze
              </button>
            </div>

            <span className="font-mono text-xs text-ink/75">
              {mazePlayMode === "manual"
                ? "Move PXL with Arrows / WASD (or on-screen D-pad on touch devices)."
                : "Watching PXL solve with BFS shortest path."}
            </span>
          </div>
        )}
      </section>

      {/* Mode Picker Grid */}
      <section aria-label="Choose screensaver mode" className="window p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-pixel text-xs text-title">CHOOSE A MODE</h2>
          <div className="flex items-center gap-1.5 text-xs">
            <span className="font-medium text-ink/70">Speed:</span>
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updatePrefs({ speed: opt.value })}
                aria-pressed={prefs.speed === opt.value}
                className={`border-2 px-2 py-0.5 font-mono text-xs font-semibold ${
                  prefs.speed === opt.value
                    ? "border-control bg-crt text-phosphor"
                    : "border-line/30 bg-surface text-ink hover:border-line"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {MODE_CATALOG.map((m, idx) => {
            const selected = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                aria-pressed={selected}
                className={`group flex flex-col items-start gap-1 border-2 p-3 text-left transition ${
                  selected
                    ? "border-control bg-crt text-paper shadow-pixel-sm"
                    : "border-line/30 bg-surface text-ink hover:border-control hover:bg-sky/30"
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="text-xl leading-none" aria-hidden>
                    {m.icon}
                  </span>
                  <div className="flex items-center gap-1">
                    {(m.id === "pong" || m.id === "maze") && (
                      <span
                        className={`border px-1 py-0.5 font-pixel text-[7px] ${
                          selected
                            ? "border-amber bg-amber/20 text-amber"
                            : "border-acm-dark/40 bg-sky/40 text-acm-dark"
                        }`}
                      >
                        PLAYABLE
                      </span>
                    )}
                    <span
                      className={`border px-1.5 py-0.5 font-mono text-[10px] ${
                        selected ? "border-phosphor/60 text-phosphor" : "border-ink/20 text-ink/50"
                      }`}
                    >
                      {idx + 1}
                    </span>
                  </div>
                </div>
                <span className={`mt-1 font-pixel text-[10px] ${selected ? "text-phosphor" : "text-title"}`}>
                  {m.label}
                </span>
                <span className={`text-xs leading-snug ${selected ? "text-glow/85" : "text-ink/70"}`}>
                  {m.description}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Two-column lower grid: Global Arena Inactivity Setting + Easter Eggs & Summons */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Global Arena Inactivity Screensaver */}
        <section aria-label="Arena inactivity screensaver settings" className="window p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-pixel text-xs text-title">ARENA IDLE SCREEN</h2>
              <p className="mt-1 text-sm text-ink/75">
                Off by default. When enabled, leaving any page in the Arena idle automatically fades in the screensaver.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.idleEnabled}
              onClick={() => updatePrefs({ idleEnabled: !prefs.idleEnabled })}
              className={`shrink-0 border-2 border-control px-3.5 py-2 font-pixel text-[10px] shadow-pixel-sm transition ${
                prefs.idleEnabled ? "bg-phosphor text-console" : "bg-surface text-ink/75 hover:bg-sky/40"
              }`}
            >
              {prefs.idleEnabled ? "ON" : "OFF"}
            </button>
          </div>

          <div className="mt-4 space-y-3 border-t-2 border-ink/10 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink">Activate after</span>
              <div className="flex flex-wrap gap-1.5">
                {IDLE_MINUTE_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => updatePrefs({ idleMinutes: mins })}
                    aria-pressed={prefs.idleMinutes === mins}
                    className={`border-2 px-2.5 py-1 font-mono text-xs font-semibold ${
                      prefs.idleMinutes === mins
                        ? "border-control bg-navy text-phosphor"
                        : "border-line/30 bg-surface text-ink hover:border-line"
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="idle-mode-select" className="text-sm font-semibold text-ink">
                Inactivity scene
              </label>
              <select
                id="idle-mode-select"
                value={prefs.idleMode}
                onChange={(e) => updatePrefs({ idleMode: e.target.value as ScreensaverMode })}
                className="border-2 border-control bg-surface px-2.5 py-1.5 text-sm font-medium text-ink"
              >
                {MODE_CATALOG.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.icon} {m.label}
                  </option>
                ))}
              </select>
            </div>

            <p className="text-xs text-ink/65">
              Saved in this browser. Applies to every page in PXL Arena and pauses automatically in background tabs.
            </p>
          </div>
        </section>

        {/* Easter Eggs & Playful Summons */}
        <section aria-label="Easter eggs and toys" className="window p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-pixel text-xs text-title">GUESTS &amp; EASTER EGGS</h2>
              <p className="mt-1 text-sm text-ink/75">
                Summon Panda Bo, startle PXL with the Shy Ghost, or trigger fun chaos right on the stage.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSecrets((s) => !s)}
              className="shrink-0 border-2 border-line/40 bg-surface px-2.5 py-1 font-mono text-xs font-semibold text-ink hover:border-control"
            >
              {showSecrets ? "Hide hints" : "Secret hints?"}
            </button>
          </div>

          <div className="mt-3.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => actionsRef.current?.trigger("bo")}
              className="border-2 border-control bg-surface px-3 py-1.5 text-sm font-semibold text-ink shadow-pixel-sm hover:bg-sky/40"
            >
              🐼 Summon Panda Bo
            </button>
            <button
              type="button"
              onClick={() => actionsRef.current?.trigger("boo")}
              className="border-2 border-control bg-surface px-3 py-1.5 text-sm font-semibold text-ink shadow-pixel-sm hover:bg-sky/40"
            >
              👻 Summon Shy Ghost
            </button>
            <button
              type="button"
              onClick={() => actionsRef.current?.trigger("pspsps")}
              className="border-2 border-control bg-surface px-3 py-1.5 text-sm font-semibold text-ink shadow-pixel-sm hover:bg-sky/40"
            >
              🐱 pspsps!
            </button>
            <button
              type="button"
              onClick={() => actionsRef.current?.trigger("ac")}
              className="border-2 border-control bg-surface px-3 py-1.5 text-sm font-semibold text-ink shadow-pixel-sm hover:bg-sky/40"
            >
              🎈 AC Balloons
            </button>
            <button
              type="button"
              onClick={() => actionsRef.current?.trigger("tle")}
              className="border-2 border-control bg-surface px-3 py-1.5 text-sm font-semibold text-ink shadow-pixel-sm hover:bg-sky/40"
            >
              ⏱ TLE Slow-Mo
            </button>
            <button
              type="button"
              onClick={() => actionsRef.current?.trigger("wa")}
              className="border-2 border-control bg-surface px-3 py-1.5 text-sm font-semibold text-ink shadow-pixel-sm hover:bg-sky/40"
            >
              🐛 Bug Swarm
            </button>
          </div>

          {showSecrets && (
            <div className="mt-3.5 space-y-1.5 border-2 border-line/25 bg-surface p-3 text-xs text-ink/80">
              <p>
                <strong>Typed words:</strong> Just type <code className="font-mono font-semibold">bo</code>,{" "}
                <code className="font-mono font-semibold">boo</code>,{" "}
                <code className="font-mono font-semibold">pspsps</code>,{" "}
                <code className="font-mono font-semibold">ac</code>,{" "}
                <code className="font-mono font-semibold">tle</code>, or{" "}
                <code className="font-mono font-semibold">wa</code> anywhere on this page.
              </p>
              <p>
                <strong>Konami Code:</strong> Press the arrow &amp; letter keys in order —{" "}
                <code className="font-mono font-semibold">↑ ↑ ↓ ↓ ← → ← → B A</code> — for Grandmaster Rainbow Mode!
              </p>
              <p>
                <strong>Click toys:</strong> Click PXL to swap seasonal outfits, click cats to make them purr, click Panda Bo for bamboo hearts, or hover near Boo to make it freeze &amp; hide!
              </p>
              <p>
                <strong>Clock secrets:</strong> Watch at <strong>13:37</strong> or during the <strong>3:00 AM</strong> witching hour.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
