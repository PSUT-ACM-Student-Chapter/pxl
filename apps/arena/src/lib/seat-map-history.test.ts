import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LabBlueprint } from "./icpc-seat-map";
import {
  COALESCE_WINDOW_MS,
  createBlueprintHistoryState,
  historyReducer,
  MAX_UNDO_HISTORY,
} from "./seat-map-history";

function makeLab(name: string): LabBlueprint[] {
  return [{ id: "lab-1", name, mode: "canvas", floorPlanDataUrl: null, rows: 4, cols: 4, seats: [] }];
}

describe("seat-map historyReducer", () => {
  it("coalesces rapid commits with the same coalesceKey within 900ms into one undo snapshot", () => {
    let state = createBlueprintHistoryState(makeLab("A"));
    state = historyReducer(state, {
      type: "COMMIT",
      updater: () => makeLab("AB"),
      coalesceKey: "lab-name",
      nowMs: 1_000,
    });
    assert.equal(state.undoStack.length, 1);
    assert.equal(state.undoStack[0][0].name, "A");

    state = historyReducer(state, {
      type: "COMMIT",
      updater: () => makeLab("ABC"),
      coalesceKey: "lab-name",
      nowMs: 1_000 + COALESCE_WINDOW_MS,
    });
    assert.equal(state.undoStack.length, 1);
    assert.equal(state.blueprints[0].name, "ABC");
    assert.equal(state.undoStack[0][0].name, "A");
  });

  it("pushes a new undo snapshot after the coalesce window expires or when the key changes", () => {
    let state = createBlueprintHistoryState(makeLab("A"));
    state = historyReducer(state, {
      type: "COMMIT",
      updater: () => makeLab("AB"),
      coalesceKey: "lab-name",
      nowMs: 1_000,
    });
    // Beyond 900ms window -> new snapshot
    state = historyReducer(state, {
      type: "COMMIT",
      updater: () => makeLab("ABC"),
      coalesceKey: "lab-name",
      nowMs: 1_000 + COALESCE_WINDOW_MS + 1,
    });
    assert.equal(state.undoStack.length, 2);

    // Different key immediately -> new snapshot
    state = historyReducer(state, {
      type: "COMMIT",
      updater: () => makeLab("ABCD"),
      coalesceKey: "seat-prefix",
      nowMs: 1_000 + COALESCE_WINDOW_MS + 10,
    });
    assert.equal(state.undoStack.length, 3);
  });

  it("resets coalescing after UNDO, REDO, and MARK_SAVED", () => {
    let state = createBlueprintHistoryState(makeLab("A"));
    state = historyReducer(state, {
      type: "COMMIT",
      updater: () => makeLab("AB"),
      coalesceKey: "lab-name",
      nowMs: 1_000,
    });
    state = historyReducer(state, { type: "MARK_SAVED" });
    assert.equal(state.dirty, false);
    assert.equal(state.lastCoalesceKey, null);

    // Same key within 900ms after save must push a fresh snapshot
    state = historyReducer(state, {
      type: "COMMIT",
      updater: () => makeLab("ABC"),
      coalesceKey: "lab-name",
      nowMs: 1_100,
    });
    assert.equal(state.undoStack.length, 2);

    state = historyReducer(state, { type: "UNDO" });
    assert.equal(state.blueprints[0].name, "AB");
    assert.equal(state.lastCoalesceKey, null);

    state = historyReducer(state, {
      type: "COMMIT",
      updater: () => makeLab("AB2"),
      coalesceKey: "lab-name",
      nowMs: 1_200,
    });
    assert.equal(state.undoStack.length, 2);
    assert.equal(state.redoStack.length, 0);
  });

  it("caps undoStack at MAX_UNDO_HISTORY and ignores identity updaters", () => {
    let state = createBlueprintHistoryState(makeLab("0"));
    const same = historyReducer(state, { type: "COMMIT", updater: (prev) => prev, nowMs: 1_000 });
    assert.equal(same, state);

    for (let i = 1; i <= MAX_UNDO_HISTORY + 10; i++) {
      state = historyReducer(state, {
        type: "COMMIT",
        updater: () => makeLab(String(i)),
        nowMs: i * 2_000,
      });
    }
    assert.equal(state.undoStack.length, MAX_UNDO_HISTORY);
    assert.equal(state.blueprints[0].name, String(MAX_UNDO_HISTORY + 10));
  });
});
