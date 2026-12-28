"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_ROW_STAMP_GAP } from "@/lib/icpc-seat-map";
import {
  clampFloatingDockPos,
  DOCK_EDGE_MARGIN_PX,
  DOCK_SNAP_THRESHOLD_PX,
  nextDockEdge,
  resolveDockSnapEdge,
  type ToolDockMode,
  type ToolDockPrefs,
} from "@/lib/seat-map-dock";
import { ClampedNumberInput } from "./ClampedNumberInput";
import type { CanvasTool } from "./LabCanvas";
import { ToolIcon } from "./SeatMapIcons";

export type ToolButtonMeta = {
  id: CanvasTool;
  label: string;
  key: string;
  hint: string;
};

type PendingDrag = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  offsetX: number;
  offsetY: number;
};

type DragState = {
  pointerId: number;
  offsetX: number;
  offsetY: number;
  x: number;
  y: number;
  snapPreview: ToolDockMode;
};

const DRAG_SLOP_PX = 4;

/**
 * Floating & edge-snappable tool dock for Seat Map Full-Screen Studio Mode.
 * Supports free dragging anywhere in the workspace, snapping to Left / Right / Bottom edges,
 * compact icon-only toggle, and inline Row Stamp controls without leaking events to the canvas.
 */
export function ToolDock({
  labId,
  tools,
  activeTool,
  onSelectTool,
  prefs,
  onChangePrefs,
  containerRef,
  rowStampCount,
  rowStampGap,
  rowStampDirection,
  onChangeRowStampCount,
  onChangeRowStampGap,
  onToggleRowStampDirection,
}: {
  labId: string;
  tools: readonly ToolButtonMeta[];
  activeTool: CanvasTool;
  onSelectTool: (tool: CanvasTool) => void;
  prefs: ToolDockPrefs;
  onChangePrefs: (updater: (prev: ToolDockPrefs) => ToolDockPrefs) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
  rowStampCount: number;
  rowStampGap: number;
  rowStampDirection: "horizontal" | "vertical";
  onChangeRowStampCount: (count: number) => void;
  onChangeRowStampGap: (gap: number) => void;
  onToggleRowStampDirection: () => void;
}) {
  const dockRef = useRef<HTMLDivElement | null>(null);
  const pendingDragRef = useRef<PendingDrag | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const clampCurrentFloatingPos = useCallback(() => {
    const container = containerRef.current;
    const dock = dockRef.current;
    if (!container || !dock) return;
    const cRect = container.getBoundingClientRect();
    const dRect = dock.getBoundingClientRect();
    if (cRect.width < 40 || cRect.height < 40) return;
    onChangePrefs((prev) => {
      if (prev.mode !== "floating") return prev;
      const clamped = clampFloatingDockPos(
        prev.x,
        prev.y,
        dRect.width,
        dRect.height,
        cRect.width,
        cRect.height,
      );
      if (clamped.x === prev.x && clamped.y === prev.y) return prev;
      return { ...prev, x: clamped.x, y: clamped.y };
    });
  }, [containerRef, onChangePrefs]);

  // Clamp persisted floating dock on mount, layout changes (compact / Row tool), and container resize
  useEffect(() => {
    if (prefs.mode !== "floating") return;
    const id = setTimeout(() => clampCurrentFloatingPos(), 0);
    const container = containerRef.current;
    const dock = dockRef.current;
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => clampCurrentFloatingPos());
      if (container) observer.observe(container);
      if (dock) observer.observe(dock);
      return () => {
        clearTimeout(id);
        observer.disconnect();
      };
    }
    window.addEventListener("resize", clampCurrentFloatingPos);
    return () => {
      clearTimeout(id);
      window.removeEventListener("resize", clampCurrentFloatingPos);
    };
  }, [prefs.mode, prefs.compact, activeTool, containerRef, clampCurrentFloatingPos]);

  const isHorizontal = !drag && prefs.mode === "bottom";

  const computeDragPosition = (
    clientX: number,
    clientY: number,
    offsetX: number,
    offsetY: number,
  ): { x: number; y: number; snapPreview: ToolDockMode } | null => {
    const container = containerRef.current;
    const dock = dockRef.current;
    if (!container || !dock) return null;
    const cRect = container.getBoundingClientRect();
    const dRect = dock.getBoundingClientRect();
    const rawX = clientX - cRect.left - offsetX;
    const rawY = clientY - cRect.top - offsetY;
    const clamped = clampFloatingDockPos(
      rawX,
      rawY,
      dRect.width,
      dRect.height,
      cRect.width,
      cRect.height,
    );
    const snapPreview = resolveDockSnapEdge(
      clamped.x,
      clamped.y,
      dRect.width,
      dRect.height,
      cRect.width,
      cRect.height,
      DOCK_SNAP_THRESHOLD_PX,
      { x: clientX - cRect.left, y: clientY - cRect.top },
    );
    return { x: clamped.x, y: clamped.y, snapPreview };
  };

  const handleGripPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const dock = dockRef.current;
    if (!dock) return;
    e.stopPropagation();
    e.preventDefault();
    const dRect = dock.getBoundingClientRect();
    const rawOffsetX = e.clientX - dRect.left;
    const rawOffsetY = e.clientY - dRect.top;
    // When lifting out of horizontal bottom mode, anchor cursor near the top-left grip once drag begins.
    const offsetX = prefs.mode === "bottom" ? Math.min(rawOffsetX, 44) : rawOffsetX;
    const offsetY = prefs.mode === "bottom" ? Math.min(rawOffsetY, 24) : rawOffsetY;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable on this device
    }
    pendingDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      offsetX,
      offsetY,
    };
  };

  const handleGripPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pending = pendingDragRef.current;
    if (!drag && pending && pending.pointerId === e.pointerId) {
      e.stopPropagation();
      if (Math.hypot(e.clientX - pending.startClientX, e.clientY - pending.startClientY) < DRAG_SLOP_PX) {
        return;
      }
      const next = computeDragPosition(e.clientX, e.clientY, pending.offsetX, pending.offsetY);
      if (!next) return;
      setDrag({
        pointerId: pending.pointerId,
        offsetX: pending.offsetX,
        offsetY: pending.offsetY,
        ...next,
      });
      return;
    }

    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const next = computeDragPosition(e.clientX, e.clientY, drag.offsetX, drag.offsetY);
    if (!next) return;
    setDrag((prev) => {
      if (!prev) return null;
      if (prev.x === next.x && prev.y === next.y && prev.snapPreview === next.snapPreview) {
        return prev;
      }
      return { ...prev, ...next };
    });
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (pendingDragRef.current?.pointerId === e.pointerId) {
      pendingDragRef.current = null;
    }
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (commit) {
      const next = computeDragPosition(e.clientX, e.clientY, drag.offsetX, drag.offsetY);
      const finalX = next?.x ?? drag.x;
      const finalY = next?.y ?? drag.y;
      const nextMode = next?.snapPreview ?? drag.snapPreview;
      onChangePrefs((prev) => ({
        ...prev,
        mode: nextMode,
        x: finalX,
        y: finalY,
      }));
    }
    setDrag(null);
  };

  // Position classes / inline styles based on active dock mode or live drag
  let positionClass = "";
  let positionStyle: React.CSSProperties | undefined;

  if (drag) {
    positionStyle = { left: drag.x, top: drag.y };
  } else if (prefs.mode === "left") {
    positionClass = "left-3 top-1/2 -translate-y-1/2 max-h-[calc(100%-24px)]";
  } else if (prefs.mode === "right") {
    // Keep clear of the bottom-right Zoom / Fit / Fullscreen bar even on shorter laptop viewports
    positionClass = "right-3 top-[calc(50%-28px)] -translate-y-1/2 max-h-[calc(100%-76px)]";
  } else if (prefs.mode === "bottom") {
    // Anchor bottom-left on desktop so >= 228px remains clear on the right for Zoom / Fit / Fullscreen controls
    positionClass = "bottom-3 left-3 max-w-[calc(100%-24px)] sm:max-w-[calc(100%-240px)]";
  } else {
    positionStyle = {
      left: Math.max(DOCK_EDGE_MARGIN_PX, prefs.x),
      top: Math.max(DOCK_EDGE_MARGIN_PX, prefs.y),
    };
  }

  const dockCycleLabel =
    prefs.mode === "left"
      ? "Dock to bottom"
      : prefs.mode === "bottom"
        ? "Dock to right"
        : "Dock to left";

  return (
    <>
      {/* Subtle snap zone indicator while dragging close to an edge */}
      {drag && drag.snapPreview !== "floating" && (
        <div
          aria-hidden
          className={`pointer-events-none absolute z-20 rounded-md border-2 border-dashed border-acm bg-acm/10 transition-all ${
            drag.snapPreview === "left"
              ? "bottom-4 left-2 top-4 w-16"
              : drag.snapPreview === "right"
                ? "bottom-16 right-2 top-4 w-16"
                : "bottom-2 left-3 h-14 w-[min(640px,calc(100%-240px))]"
          }`}
        />
      )}

      <div
        ref={dockRef}
        role="toolbar"
        aria-label="Canvas drawing tools"
        aria-orientation={isHorizontal ? "horizontal" : "vertical"}
        style={positionStyle}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        className={`pointer-events-auto absolute z-30 flex rounded-lg border-2 border-line bg-surface/95 shadow-[3px_3px_0_0_var(--color-shadow)] backdrop-blur-xs print:hidden ${
          isHorizontal
            ? "flex-row items-center gap-1 p-1.5"
            : "max-h-[calc(100%-24px)] flex-col gap-1 p-1.5"
        } ${drag ? "opacity-95 ring-2 ring-acm" : ""} ${positionClass}`}
      >
        {/* Drag Grip + Quick Dock & Compact Controls */}
        <div
          className={`flex shrink-0 items-center justify-between gap-1 ${
            isHorizontal
              ? "border-r border-line/25 pr-1.5"
              : "border-b border-line/25 pb-1"
          }`}
        >
          <div
            onPointerDown={handleGripPointerDown}
            onPointerMove={handleGripPointerMove}
            onPointerUp={(e) => finishDrag(e, true)}
            onPointerCancel={(e) => finishDrag(e, false)}
            onLostPointerCapture={(e) => finishDrag(e, false)}
            title="Drag to move tools anywhere, or drag near an edge to dock"
            className="flex cursor-grab touch-none select-none items-center gap-1 rounded px-1 py-0.5 font-mono text-[10px] font-bold text-ink/60 hover:bg-panel hover:text-ink active:cursor-grabbing"
          >
            <span aria-hidden className="tracking-tighter">⋮⋮</span>
            {!prefs.compact && !isHorizontal && <span>TOOLS</span>}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() =>
                onChangePrefs((prev) => ({ ...prev, mode: nextDockEdge(prev.mode) }))
              }
              title={dockCycleLabel}
              aria-label={dockCycleLabel}
              className="flex h-6 w-6 items-center justify-center rounded font-mono text-[11px] text-ink/70 hover:bg-panel hover:text-ink"
            >
              {prefs.mode === "left" ? "⤓" : prefs.mode === "bottom" ? "⇥" : "⇤"}
            </button>
            <button
              type="button"
              onClick={() => onChangePrefs((prev) => ({ ...prev, compact: !prev.compact }))}
              title={prefs.compact ? "Show tool labels" : "Compact icon-only mode"}
              aria-label={prefs.compact ? "Show tool labels" : "Compact icon-only mode"}
              aria-pressed={prefs.compact}
              className={`flex h-6 w-6 items-center justify-center rounded font-mono text-[10px] font-bold hover:bg-panel ${
                prefs.compact ? "bg-acm/15 text-acm" : "text-ink/70 hover:text-ink"
              }`}
            >
              {prefs.compact ? "Aa" : "▪"}
            </button>
          </div>
        </div>

        {/* Tool Buttons */}
        <div
          className={`flex min-w-0 gap-1 ${
            isHorizontal
              ? "flex-row items-center overflow-x-auto"
              : "flex-col overflow-y-auto"
          }`}
        >
          {tools.map((t) => {
            const active = activeTool === t.id;
            const iconTone =
              !active && t.id === "blocked"
                ? "text-rose-800 dark:text-rose-200"
                : !active && t.id === "erase"
                  ? "text-rose-700 dark:text-rose-300"
                  : "";
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTool(t.id)}
                title={t.hint}
                aria-label={`${t.label} (${t.key})`}
                aria-pressed={active}
                className={`flex shrink-0 items-center gap-1.5 rounded-md border font-mono text-xs transition-all ${
                  prefs.compact ? "justify-center p-1.5" : "px-2 py-1.5"
                } ${
                  active
                    ? "border-acm bg-acm font-bold text-white shadow-[0_0_10px_rgba(0,133,202,0.4)]"
                    : "border-transparent bg-transparent text-ink/90 hover:border-line/35 hover:bg-panel"
                }`}
              >
                <ToolIcon tool={t.id} className={`h-4 w-4 shrink-0 ${iconTone}`} />
                {!prefs.compact && (
                  <>
                    <span className="whitespace-nowrap">{t.label}</span>
                    <kbd
                      className={`ml-auto rounded px-1 py-0.5 text-[9px] font-bold leading-none ${
                        active ? "bg-white/25 text-white" : "border border-line/25 bg-panel text-ink/60"
                      }`}
                    >
                      {t.key}
                    </kbd>
                  </>
                )}
              </button>
            );
          })}
        </div>

        {/* Inline Row Stamp Options when Row tool is active */}
        {activeTool === "row" && (
          <div
            className={`flex shrink-0 items-center gap-1.5 rounded border border-acm/50 bg-acm/10 px-1.5 py-1 font-mono text-[11px] ${
              isHorizontal ? "ml-0.5 flex-row" : "mt-0.5 flex-col"
            }`}
          >
            <label className="flex items-center gap-1">
              <span className="font-bold text-acm">{prefs.compact ? "#" : "Count"}</span>
              <input
                type="number"
                aria-label="Row stamp seat count"
                min={2}
                max={20}
                value={rowStampCount}
                onChange={(e) =>
                  onChangeRowStampCount(Math.max(2, Math.min(20, Number(e.target.value) || 4)))
                }
                className="w-11 rounded border border-line/50 bg-surface px-1 py-0.5 text-center text-ink"
              />
            </label>
            <label className="flex items-center gap-1" title="Spacing between stamped seats (px)">
              <span className="font-bold text-acm">{prefs.compact ? "↔" : "Gap"}</span>
              <ClampedNumberInput
                resetKey={`${labId}:dock-gap`}
                value={rowStampGap}
                min={0}
                max={MAX_ROW_STAMP_GAP}
                step={4}
                onCommit={onChangeRowStampGap}
                ariaLabel="Row stamp spacing in pixels"
                className="w-11 rounded border border-line/50 bg-surface px-1 py-0.5 text-center text-ink"
              />
            </label>
            <button
              type="button"
              onClick={onToggleRowStampDirection}
              title="Toggle row stamp direction"
              aria-label={`Row stamp direction: ${rowStampDirection}. Click to toggle.`}
              className="rounded border border-line/50 bg-surface px-1.5 py-0.5 font-bold text-ink hover:bg-panel"
            >
              {rowStampDirection === "horizontal"
                ? prefs.compact
                  ? "↔"
                  : "↔ Row"
                : prefs.compact
                  ? "↕"
                  : "↕ Col"}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
