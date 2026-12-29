import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  POMODORO_MS,
  completeFocusPomodoro,
  computeFocusTimerDisplay,
  createFocusShellCounter,
  createFocusTimerState,
  formatClock,
  toggleFocusTimer,
} from "./focus-timer";

describe("focus-timer pure helpers", () => {
  it("formats MM:SS and H:MM:SS cleanly including negative/fractional bounds", () => {
    assert.equal(formatClock(-5), "00:00");
    assert.equal(formatClock(0), "00:00");
    assert.equal(formatClock(65.9), "01:05");
    assert.equal(formatClock(25 * 60), "25:00");
    assert.equal(formatClock(3661), "1:01:01");
  });

  it("tracks wall-clock stopwatch across background gaps and pause/resume", () => {
    const start = toggleFocusTimer(createFocusTimerState("stopwatch"), 1_000);
    assert.equal(start.running, true);
    // Simulate tab backgrounded for 125 seconds
    const mid = computeFocusTimerDisplay(start, 126_000);
    assert.equal(mid.elapsedMs, 125_000);
    assert.equal(mid.displayedSec, 125);
    assert.equal(mid.completed, false);

    const paused = toggleFocusTimer(start, 126_000);
    assert.equal(paused.running, false);
    assert.equal(paused.accumulatedMs, 125_000);
    assert.equal(computeFocusTimerDisplay(paused, 999_000).displayedSec, 125);

    const resumed = toggleFocusTimer(paused, 200_000);
    assert.equal(computeFocusTimerDisplay(resumed, 210_000).displayedSec, 135);
  });

  it("caps Pomodoro at 25:00 and sets pomodoroDone even when paused past expiry", () => {
    const start = toggleFocusTimer(createFocusTimerState("pomodoro"), 0);
    assert.equal(computeFocusTimerDisplay(start, 0).displayedSec, 1500);
    assert.equal(computeFocusTimerDisplay(start, 60_000).displayedSec, 1440);

    // Paused after tab was backgrounded past 25 minutes
    const pausedLate = toggleFocusTimer(start, POMODORO_MS + 90_000);
    assert.equal(pausedLate.running, false);
    assert.equal(pausedLate.accumulatedMs, POMODORO_MS);
    assert.equal(pausedLate.pomodoroDone, true);
    assert.equal(computeFocusTimerDisplay(pausedLate, POMODORO_MS + 95_000).displayedSec, 0);

    // Restarting a completed Pomodoro resets to 25:00
    const restarted = toggleFocusTimer(pausedLate, POMODORO_MS + 100_000);
    assert.equal(restarted.running, true);
    assert.equal(restarted.accumulatedMs, 0);
    assert.equal(restarted.pomodoroDone, false);
    assert.equal(computeFocusTimerDisplay(restarted, POMODORO_MS + 100_000).displayedSec, 1500);

    // Explicit completion clamps cleanly
    const completed = completeFocusPomodoro(restarted);
    assert.equal(completed.running, false);
    assert.equal(completed.pomodoroDone, true);
    assert.equal(completed.accumulatedMs, POMODORO_MS);
  });

  it("ref-counts active FocusModeShell instances without underflow", () => {
    const counter = createFocusShellCounter();
    assert.equal(counter.active, 0);
    assert.equal(counter.leave(), 0);
    assert.equal(counter.enter(), 1);
    assert.equal(counter.enter(), 2);
    assert.equal(counter.leave(), 1);
    assert.equal(counter.leave(), 0);
    assert.equal(counter.leave(), 0);
  });
});
