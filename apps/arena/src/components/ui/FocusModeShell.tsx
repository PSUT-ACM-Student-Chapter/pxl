"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { setHtmlData } from "@/components/nav/prefs";
import {
  completeFocusPomodoro,
  computeFocusTimerDisplay,
  createFocusShellCounter,
  createFocusTimerState,
  formatClock,
  toggleFocusTimer,
  type FocusTimerSnapshot,
} from "@/lib/focus-timer";
import { FOCUS_MODE_DATA_KEY } from "@/lib/route-chrome";

export type FocusModeState = {
  focused: boolean;
  blindSolve: boolean;
};

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber";

// Ref-count active FocusModeShell instances so unmounting an inactive shell
// never clobbers another active shell's `<html data-focus-mode="on">`.
const focusShellCounter = createFocusShellCounter();

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function hasOpenModalDialog(): boolean {
  return Boolean(document.querySelector("dialog[open], [role='dialog'][aria-modal='true']"));
}

function BlindSolveButton({
  blindSolve,
  onToggle,
  compact = false,
}: {
  blindSolve: boolean;
  onToggle: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={blindSolve}
      onClick={onToggle}
      title="Hide problem ratings and algorithm tags so practice feels like a real contest"
      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[2px] border-2 px-2.5 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${
        compact ? "min-h-8" : "min-h-9"
      } ${FOCUS_RING} ${
        blindSolve
          ? "border-line bg-amber text-console"
          : "border-line-soft bg-surface text-ink/80 hover:border-line hover:text-title"
      }`}
    >
      <span aria-hidden>{blindSolve ? "🙈" : "👁"}</span>
      <span>{blindSolve ? "Blind Solve: ON" : "Blind Solve"}</span>
    </button>
  );
}

/**
 * Leaf timer display & controls. Owns the 1s tick interval so ticking never
 * re-renders `FocusModeShell` or its `children` workspace, and automatically
 * stops ticking whenever Focus Mode is exited while preserving wall-clock state.
 */
function FocusTimerControls({
  snap,
  onSwitchKind,
  onToggleRunning,
  onReset,
  onComplete,
}: {
  snap: FocusTimerSnapshot;
  onSwitchKind: () => void;
  onToggleRunning: () => void;
  onReset: () => void;
  onComplete: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!snap.running) return;
    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      if (computeFocusTimerDisplay(snap, now).completed) {
        onComplete();
      }
    };
    const immediate = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(id);
    };
  }, [snap, onComplete]);

  const { elapsedMs, displayedSec, completed } = computeFocusTimerDisplay(snap, nowMs);
  const pomodoroDone = snap.kind === "pomodoro" && (snap.pomodoroDone || completed);

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5 rounded-[2px] border-2 border-line-soft bg-surface px-2 py-1 text-xs">
      <button
        type="button"
        onClick={onSwitchKind}
        aria-label={
          snap.kind === "stopwatch"
            ? "Timer mode: Stopwatch. Click to switch to 25-minute Pomodoro"
            : "Timer mode: 25-minute Pomodoro. Click to switch to Stopwatch"
        }
        title={snap.kind === "stopwatch" ? "Switch to 25-min Pomodoro countdown" : "Switch to solve stopwatch"}
        className={`inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-[2px] px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-ink/75 hover:bg-panel hover:text-title pointer-coarse:min-h-11 ${FOCUS_RING}`}
      >
        <span aria-hidden>{snap.kind === "stopwatch" ? "⏱" : "🍅"}</span>
        <span>{snap.kind === "stopwatch" ? "Stopwatch" : "25m"}</span>
      </button>
      <span
        className={`font-mono text-sm font-bold tabular-nums ${pomodoroDone ? "text-signal" : "text-title"}`}
        aria-live="off"
      >
        {formatClock(displayedSec)}
      </span>
      <button
        type="button"
        onClick={onToggleRunning}
        aria-label={snap.running ? "Pause timer" : "Start timer"}
        className={`inline-flex min-h-8 cursor-pointer items-center rounded-[2px] border border-line-soft bg-panel px-2 py-0.5 font-mono text-[11px] font-semibold text-title hover:border-line pointer-coarse:min-h-11 ${FOCUS_RING}`}
      >
        {snap.running ? "Pause" : "Start"}
      </button>
      {(elapsedMs > 0 || pomodoroDone) && (
        <button
          type="button"
          onClick={onReset}
          aria-label="Reset timer"
          className={`inline-flex min-h-8 cursor-pointer items-center rounded-[2px] px-1.5 py-0.5 font-mono text-[11px] text-ink/70 hover:bg-panel hover:text-title pointer-coarse:min-h-11 ${FOCUS_RING}`}
        >
          Reset
        </button>
      )}
      <span className="sr-only" aria-live="polite">
        {pomodoroDone ? "25 minute Pomodoro session complete. Take a short break." : ""}
      </span>
    </div>
  );
}

/**
 * Reusable Calm Retro Focus Mode Shell (`#654` & `#655`).
 *
 * Keeps children mounted in place while toggling `data-focus-mode="on"` on `<html>`
 * so scroll position, form state, timers, and revealed hints are preserved with zero flicker.
 * Supports `Shift+F` to toggle, `Esc` to exit, optional Blind Solve (hide ratings & tags),
 * and a built-in wall-clock Solve Stopwatch / Pomodoro timer (or custom `timerSlot` for races).
 */
export function FocusModeShell({
  title,
  subtitle,
  mode = "practice",
  defaultFocused = false,
  allowBlindSolve = false,
  initialBlindSolve = false,
  showTimer = true,
  timerSlot,
  statusSlot,
  actionsSlot,
  triggerLabel = "Focus",
  wide = false,
  children,
}: {
  title: string;
  subtitle?: string;
  mode?: "practice" | "race" | "study";
  defaultFocused?: boolean;
  allowBlindSolve?: boolean;
  initialBlindSolve?: boolean;
  showTimer?: boolean;
  timerSlot?: ReactNode;
  statusSlot?: ReactNode;
  actionsSlot?: ReactNode;
  triggerLabel?: string;
  /** Preserve wider viewport width (72rem) for multi-column brackets or standings tables. */
  wide?: boolean;
  children: ReactNode | ((state: FocusModeState) => ReactNode);
}) {
  const [focused, setFocused] = useState(defaultFocused);
  const [blindSolve, setBlindSolve] = useState(initialBlindSolve);
  const [announcement, setAnnouncement] = useState("");
  const [timerSnap, setTimerSnap] = useState<FocusTimerSnapshot>(() => createFocusTimerState("stopwatch"));
  const savedScrollRef = useRef<number | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const exitBtnRef = useRef<HTMLButtonElement | null>(null);
  const isRegisteredActiveRef = useRef(false);

  const builtInTimerEnabled = showTimer && !timerSlot;

  // Reset built-in timer whenever showTimer flips off (e.g., finishing/abandoning a Git Gud quest).
  useEffect(() => {
    if (builtInTimerEnabled) return;
    const id = window.setTimeout(() => {
      setTimerSnap((prev) => (prev.running || prev.accumulatedMs > 0 || prev.pomodoroDone ? createFocusTimerState(prev.kind) : prev));
    }, 0);
    return () => window.clearTimeout(id);
  }, [builtInTimerEnabled]);

  const switchTimerKind = useCallback(() => {
    setTimerSnap((prev) => createFocusTimerState(prev.kind === "stopwatch" ? "pomodoro" : "stopwatch"));
  }, []);

  const toggleTimerRunning = useCallback(() => {
    setTimerSnap((prev) => toggleFocusTimer(prev, Date.now()));
  }, []);

  const resetTimer = useCallback(() => {
    setTimerSnap((prev) => createFocusTimerState(prev.kind));
  }, []);

  const completePomodoro = useCallback(() => {
    setTimerSnap((prev) => completeFocusPomodoro(prev));
  }, []);

  const enterFocus = useCallback(() => {
    if (typeof window !== "undefined") {
      savedScrollRef.current = window.scrollY;
    }
    setFocused(true);
    setAnnouncement(`${title} Focus Mode enabled. Press Escape to exit.`);
    if (typeof window !== "undefined") {
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      window.requestAnimationFrame(() => exitBtnRef.current?.focus());
    }
  }, [title]);

  const exitFocus = useCallback(() => {
    setFocused(false);
    setAnnouncement(`${title} Focus Mode exited.`);
    if (typeof window !== "undefined") {
      const y = savedScrollRef.current;
      savedScrollRef.current = null;
      window.requestAnimationFrame(() => {
        if (y !== null) window.scrollTo({ top: y, behavior: "auto" });
        triggerBtnRef.current?.focus();
      });
    }
  }, [title]);

  const toggleBlindSolve = useCallback(() => {
    setBlindSolve((v) => !v);
  }, []);

  // Ref-counted sync of <html data-focus-mode="on"> so multiple shells never clobber each other
  // and SSR-preapplied focus mode is cleanly cleared when this shell mounts unfocused.
  useEffect(() => {
    if (focused) {
      if (!isRegisteredActiveRef.current) {
        focusShellCounter.enter();
        isRegisteredActiveRef.current = true;
      }
      setHtmlData(FOCUS_MODE_DATA_KEY, "on");
    } else {
      if (isRegisteredActiveRef.current) {
        focusShellCounter.leave();
        isRegisteredActiveRef.current = false;
      }
      if (focusShellCounter.active === 0) {
        setHtmlData(FOCUS_MODE_DATA_KEY, null);
      }
    }
    return () => {
      if (isRegisteredActiveRef.current) {
        focusShellCounter.leave();
        isRegisteredActiveRef.current = false;
        if (focusShellCounter.active === 0) {
          setHtmlData(FOCUS_MODE_DATA_KEY, null);
        }
      }
    };
  }, [focused]);

  // Keyboard shortcuts: Esc exits Focus Mode (unless a modal dialog is open); Shift+F toggles it.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && focused) {
        if (hasOpenModalDialog()) return;
        e.preventDefault();
        exitFocus();
        return;
      }
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "F" || e.key === "f")) {
        if (isEditableTarget(e.target) || hasOpenModalDialog()) return;
        e.preventDefault();
        if (focused) exitFocus();
        else enterFocus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focused, enterFocus, exitFocus]);

  const modeBadge = mode === "race" ? "RACE FOCUS" : mode === "study" ? "STUDY FOCUS" : "FOCUS MODE";

  const state: FocusModeState = {
    focused,
    blindSolve,
  };

  return (
    <div
      data-focus-wide={focused && wide ? "true" : undefined}
      className={focused ? "space-y-4" : "space-y-3"}
    >
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>

      {focused ? (
        <div
          role="region"
          aria-label={`${title} focus bar`}
          data-focus-shell="active"
          className="sticky top-2 z-30 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border-[3px] border-line bg-panel px-3 py-2 shadow-[4px_4px_0_0_var(--color-shadow)]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              ref={exitBtnRef}
              type="button"
              onClick={exitFocus}
              className={`inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[2px] border-2 border-line bg-surface px-2.5 py-1 font-mono text-xs font-semibold text-title hover:bg-subtle pointer-coarse:min-h-11 ${FOCUS_RING}`}
            >
              <span aria-hidden>←</span>
              <span>Exit Focus</span>
              <kbd className="hidden rounded-[2px] border border-line-soft bg-panel px-1 text-[10px] text-ink/75 sm:inline">Esc</kbd>
            </button>
            <span className="hidden shrink-0 border border-line bg-navy px-1.5 py-0.5 font-pixel text-[7px] text-paper sm:inline-block">
              {modeBadge}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-title">{title}</p>
              {subtitle && <p className="hidden truncate text-xs text-ink/70 sm:block">{subtitle}</p>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {statusSlot}
            {allowBlindSolve && <BlindSolveButton blindSolve={blindSolve} onToggle={toggleBlindSolve} />}
            {timerSlot ??
              (builtInTimerEnabled ? (
                <FocusTimerControls
                  snap={timerSnap}
                  onSwitchKind={switchTimerKind}
                  onToggleRunning={toggleTimerRunning}
                  onReset={resetTimer}
                  onComplete={completePomodoro}
                />
              ) : null)}
            {actionsSlot}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {allowBlindSolve && <BlindSolveButton blindSolve={blindSolve} onToggle={toggleBlindSolve} compact />}
          <button
            ref={triggerBtnRef}
            type="button"
            onClick={enterFocus}
            title="Enter distraction-free Focus Mode (Shift+F)"
            className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-[2px] border-2 border-line bg-surface px-2.5 py-1 text-xs font-semibold text-title shadow-[2px_2px_0_0_var(--color-shadow)] transition-colors hover:bg-panel pointer-coarse:min-h-11 ${FOCUS_RING}`}
          >
            <span aria-hidden>◎</span>
            <span>{triggerLabel}</span>
            <kbd className="hidden rounded-[2px] border border-line-soft bg-panel px-1 font-mono text-[10px] text-ink/70 sm:inline">
              ⇧F
            </kbd>
          </button>
        </div>
      )}

      {typeof children === "function" ? children(state) : children}
    </div>
  );
}
