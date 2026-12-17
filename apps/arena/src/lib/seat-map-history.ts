import type { LabBlueprint } from "./icpc-seat-map";

export const MAX_UNDO_HISTORY = 40;
export const COALESCE_WINDOW_MS = 900;

export type BlueprintHistoryState = {
  blueprints: LabBlueprint[];
  undoStack: LabBlueprint[][];
  redoStack: LabBlueprint[][];
  dirty: boolean;
  lastCoalesceKey: string | null;
  lastCoalesceAtMs: number;
};

export type BlueprintHistoryAction =
  | { type: "COMMIT"; updater: (prev: LabBlueprint[]) => LabBlueprint[]; coalesceKey?: string; nowMs?: number }
  | { type: "UNDO" }
  | { type: "REDO" }
  | { type: "REVERT"; saved: LabBlueprint[] }
  | { type: "MARK_SAVED" }
  | { type: "MARK_DIRTY" }
  | { type: "REPLACE_SAVED"; next: LabBlueprint[] };

export function createBlueprintHistoryState(blueprints: LabBlueprint[]): BlueprintHistoryState {
  return {
    blueprints,
    undoStack: [],
    redoStack: [],
    dirty: false,
    lastCoalesceKey: null,
    lastCoalesceAtMs: 0,
  };
}

export function historyReducer(
  state: BlueprintHistoryState,
  action: BlueprintHistoryAction,
): BlueprintHistoryState {
  switch (action.type) {
    case "COMMIT": {
      const next = action.updater(state.blueprints);
      if (next === state.blueprints) return state;
      const nowMs = action.nowMs ?? Date.now();
      const canCoalesce =
        Boolean(action.coalesceKey) &&
        state.lastCoalesceKey === action.coalesceKey &&
        state.undoStack.length > 0 &&
        nowMs - state.lastCoalesceAtMs <= COALESCE_WINDOW_MS;
      return {
        blueprints: next,
        undoStack: canCoalesce
          ? state.undoStack
          : [...state.undoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.blueprints],
        redoStack: [],
        dirty: true,
        lastCoalesceKey: action.coalesceKey ?? null,
        lastCoalesceAtMs: action.coalesceKey ? nowMs : 0,
      };
    }
    case "UNDO": {
      if (state.undoStack.length === 0) return state;
      const last = state.undoStack[state.undoStack.length - 1];
      return {
        blueprints: last,
        undoStack: state.undoStack.slice(0, -1),
        redoStack: [...state.redoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.blueprints],
        dirty: true,
        lastCoalesceKey: null,
        lastCoalesceAtMs: 0,
      };
    }
    case "REDO": {
      if (state.redoStack.length === 0) return state;
      const next = state.redoStack[state.redoStack.length - 1];
      return {
        blueprints: next,
        undoStack: [...state.undoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.blueprints],
        redoStack: state.redoStack.slice(0, -1),
        dirty: true,
        lastCoalesceKey: null,
        lastCoalesceAtMs: 0,
      };
    }
    case "REVERT": {
      return {
        blueprints: action.saved,
        undoStack: [...state.undoStack.slice(-(MAX_UNDO_HISTORY - 1)), state.blueprints],
        redoStack: [],
        dirty: false,
        lastCoalesceKey: null,
        lastCoalesceAtMs: 0,
      };
    }
    case "MARK_SAVED":
      return { ...state, dirty: false, lastCoalesceKey: null, lastCoalesceAtMs: 0 };
    case "MARK_DIRTY":
      return { ...state, dirty: true };
    case "REPLACE_SAVED":
      return createBlueprintHistoryState(action.next);
  }
}
