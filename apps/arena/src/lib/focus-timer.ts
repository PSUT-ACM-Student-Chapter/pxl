export type FocusTimerKind = "stopwatch" | "pomodoro";

export const POMODORO_MS = 25 * 60 * 1000;

export type FocusTimerSnapshot = {
  kind: FocusTimerKind;
  running: boolean;
  accumulatedMs: number;
  startedAtMs: number | null;
  pomodoroDone: boolean;
};

/** Create a clean initial stopwatch or 25-minute Pomodoro timer snapshot. */
export function createFocusTimerState(kind: FocusTimerKind = "stopwatch"): FocusTimerSnapshot {
  return {
    kind,
    running: false,
    accumulatedMs: 0,
    startedAtMs: null,
    pomodoroDone: false,
  };
}

/** Format a non-negative second count as `MM:SS` or `H:MM:SS`. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Compute live wall-clock elapsed ms, displayed seconds, and Pomodoro completion status. */
export function computeFocusTimerDisplay(
  state: FocusTimerSnapshot,
  nowMs: number,
): { elapsedMs: number; displayedSec: number; completed: boolean } {
  const rawTotal =
    state.running && state.startedAtMs !== null
      ? state.accumulatedMs + Math.max(0, nowMs - state.startedAtMs)
      : state.accumulatedMs;
  const completed = state.kind === "pomodoro" && (state.pomodoroDone || rawTotal >= POMODORO_MS);
  const elapsedMs = state.kind === "pomodoro" ? Math.min(POMODORO_MS, rawTotal) : rawTotal;
  const displayedSec =
    state.kind === "pomodoro"
      ? Math.max(0, Math.ceil((POMODORO_MS - elapsedMs) / 1000))
      : Math.floor(elapsedMs / 1000);
  return { elapsedMs, displayedSec, completed };
}

/** Start or pause the wall-clock timer, firing Pomodoro completion if paused at or past 25m. */
export function toggleFocusTimer(state: FocusTimerSnapshot, nowMs: number): FocusTimerSnapshot {
  if (state.running && state.startedAtMs !== null) {
    const rawTotal = state.accumulatedMs + Math.max(0, nowMs - state.startedAtMs);
    const done = state.kind === "pomodoro" && rawTotal >= POMODORO_MS;
    return {
      ...state,
      running: false,
      startedAtMs: null,
      accumulatedMs: state.kind === "pomodoro" ? Math.min(POMODORO_MS, rawTotal) : rawTotal,
      pomodoroDone: state.pomodoroDone || done,
    };
  }

  const restartPomodoro = state.kind === "pomodoro" && (state.pomodoroDone || state.accumulatedMs >= POMODORO_MS);
  return {
    ...state,
    running: true,
    accumulatedMs: restartPomodoro ? 0 : state.accumulatedMs,
    pomodoroDone: restartPomodoro ? false : state.pomodoroDone,
    startedAtMs: nowMs,
  };
}

/** Mark a Pomodoro timer as completed at 25:00. */
export function completeFocusPomodoro(state: FocusTimerSnapshot): FocusTimerSnapshot {
  if (state.kind !== "pomodoro") return state;
  return {
    ...state,
    running: false,
    startedAtMs: null,
    accumulatedMs: POMODORO_MS,
    pomodoroDone: true,
  };
}

/**
 * Pure reference counter for active `FocusModeShell` instances so mounting/unmounting
 * an inactive shell never clobbers another active shell's `data-focus-mode="on"`.
 */
export function createFocusShellCounter() {
  let count = 0;
  return {
    enter(): number {
      count += 1;
      return count;
    },
    leave(): number {
      count = Math.max(0, count - 1);
      return count;
    },
    get active(): number {
      return count;
    },
  };
}
