// Pure layout, clamping, edge-snapping, and persistence helpers for the Seat Map floating Tool Dock.

export type ToolDockMode = "left" | "right" | "bottom" | "floating";
export type DrawerSide = "left" | "right";

export type ToolDockPrefs = {
  mode: ToolDockMode;
  compact: boolean;
  x: number;
  y: number;
  drawerSide: DrawerSide;
};

export const SEAT_MAP_DOCK_STORAGE_KEY = "pxl:seat-map:dock-v1";
export const DOCK_SNAP_THRESHOLD_PX = 44;
export const DOCK_EDGE_MARGIN_PX = 12;

export const DEFAULT_TOOL_DOCK_PREFS: ToolDockPrefs = {
  mode: "left",
  compact: false,
  x: 16,
  y: 72,
  drawerSide: "right",
};

/**
 * Clamp floating dock coordinates strictly inside the visible workspace area
 * (below the top studio bar and inside viewport edges) so it can never be lost off-screen.
 */
export function clampFloatingDockPos(
  x: number,
  y: number,
  dockWidth: number,
  dockHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  topInset = DOCK_EDGE_MARGIN_PX,
): { x: number; y: number } {
  const safeW = Math.max(0, dockWidth);
  const safeH = Math.max(0, dockHeight);
  const minX = DOCK_EDGE_MARGIN_PX;
  const minY = Math.max(DOCK_EDGE_MARGIN_PX, topInset);
  const maxX = Math.max(minX, viewportWidth - safeW - DOCK_EDGE_MARGIN_PX);
  const maxY = Math.max(minY, viewportHeight - safeH - DOCK_EDGE_MARGIN_PX);
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, Number.isFinite(x) ? x : minX))),
    y: Math.round(Math.max(minY, Math.min(maxY, Number.isFinite(y) ? y : minY))),
  };
}

/**
 * Determine whether a dragged dock released at (x, y) should snap to an edge
 * ("left", "right", or "bottom") or stay freely positioned ("floating").
 *
 * When `pointer` (container-relative cursor coords) is supplied, bottom snapping uses
 * cursor proximity to the bottom edge so a tall vertical dock on a shorter screen
 * (e.g. 768p laptop) can still be floated freely near the top/center of the canvas.
 */
export function resolveDockSnapEdge(
  x: number,
  y: number,
  dockWidth: number,
  dockHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  snapThreshold = DOCK_SNAP_THRESHOLD_PX,
  pointer?: { x: number; y: number },
): ToolDockMode {
  const distLeft = x;
  const distRight = viewportWidth - (x + dockWidth);
  const distBottom = pointer
    ? viewportHeight - pointer.y
    : y > DOCK_EDGE_MARGIN_PX + snapThreshold
      ? viewportHeight - (y + dockHeight)
      : Number.POSITIVE_INFINITY;

  const candidates: Array<{ edge: Exclude<ToolDockMode, "floating">; dist: number }> = [
    { edge: "left", dist: distLeft },
    { edge: "right", dist: distRight },
    { edge: "bottom", dist: distBottom },
  ];
  candidates.sort((a, b) => a.dist - b.dist);
  const nearest = candidates[0];
  if (nearest && nearest.dist <= snapThreshold) {
    return nearest.edge;
  }
  return "floating";
}

/** Cycle dock edge cleanly via keyboard/button: left -> bottom -> right -> left. */
export function nextDockEdge(current: ToolDockMode): Exclude<ToolDockMode, "floating"> {
  if (current === "left") return "bottom";
  if (current === "bottom") return "right";
  return "left";
}

/** Safely parse persisted dock preferences from localStorage JSON with strict bounds. */
export function parseToolDockPrefs(raw: string | null | undefined): ToolDockPrefs {
  if (!raw) return { ...DEFAULT_TOOL_DOCK_PREFS };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...DEFAULT_TOOL_DOCK_PREFS };
    }
    const obj = parsed as Record<string, unknown>;
    const mode: ToolDockMode =
      obj.mode === "left" || obj.mode === "right" || obj.mode === "bottom" || obj.mode === "floating"
        ? obj.mode
        : DEFAULT_TOOL_DOCK_PREFS.mode;
    const compact = typeof obj.compact === "boolean" ? obj.compact : DEFAULT_TOOL_DOCK_PREFS.compact;
    const x =
      typeof obj.x === "number" && Number.isFinite(obj.x)
        ? Math.max(0, Math.min(8000, Math.round(obj.x)))
        : DEFAULT_TOOL_DOCK_PREFS.x;
    const y =
      typeof obj.y === "number" && Number.isFinite(obj.y)
        ? Math.max(0, Math.min(8000, Math.round(obj.y)))
        : DEFAULT_TOOL_DOCK_PREFS.y;
    const drawerSide: DrawerSide = obj.drawerSide === "left" ? "left" : "right";
    return { mode, compact, x, y, drawerSide };
  } catch {
    return { ...DEFAULT_TOOL_DOCK_PREFS };
  }
}
