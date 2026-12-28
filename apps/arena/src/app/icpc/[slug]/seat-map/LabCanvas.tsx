"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  defaultCanvasItemSize,
  evaluateTeamSeatFit,
  getLabDefaultSeatSize,
  getLabRowStampGap,
  getSeatChairCount,
  inferLandmarkType,
  moveCanvasItems,
  normalizeRotation,
  resizeCanvasItemRect,
  snapToCanvasGrid,
  type BlueprintSeat,
  type LabBlueprint,
  type SeatMapTeam,
} from "@/lib/icpc-seat-map";
import {
  BoardMountSvg,
  DoorSwingSvg,
  DualMonitorDeskSvg,
  SeatWorkstationSvg,
} from "./SeatMapIcons";

export type CanvasTool =
  | "select"
  | "hand"
  | "seat"
  | "row"
  | "blocked"
  | "desk"
  | "wall"
  | "board"
  | "door"
  | "proctor"
  | "erase";

export type CanvasLiveBalloon = {
  id: string;
  teamId: string;
  status: "unclaimed" | "claimed";
  claimedBy: string | null;
  balloonCount: number;
  isFirstSolve: boolean;
  isFirstEverSolve: boolean;
  prizeLabel: string | null;
  problemLetter: string;
  balloonColor: string;
  balloonLabel: string;
};

type MarqueeRect = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
};

type DrawBoxState = {
  pointerId: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  unsnapped: boolean;
};

type DragMoveState = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  ids: Set<string>;
  dx: number;
  dy: number;
  moved: boolean;
  unsnapped: boolean;
};

type ResizeCorner = "nw" | "ne" | "sw" | "se";

type ResizeState = {
  pointerId: number;
  itemId: string;
  corner: ResizeCorner;
  rotation: number;
  minW: number;
  minH: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  startW: number;
  startH: number;
  x: number;
  y: number;
  w: number;
  h: number;
  unsnapped: boolean;
};

type RotateState = {
  pointerId: number;
  itemId: string;
  centerX: number;
  centerY: number;
  angle: number;
  freeAngle: boolean;
};

type PanState = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPanX: number;
  startPanY: number;
};

function getItemBox(seat: BlueprintSeat) {
  const dims = defaultCanvasItemSize(seat.kind, seat.orientation, seat.landmarkType);
  return {
    x: seat.x ?? 0,
    y: seat.y ?? 0,
    w: seat.w ?? dims.w,
    h: seat.h ?? dims.h,
  };
}

/** Return true if a CSS hex color is perceptually light (needs dark foreground text). */
function isLightHex(color: string): boolean {
  const hex = color.trim().replace(/^#/, "");
  if (hex.length !== 6 && hex.length !== 3) return false;
  const full =
    hex.length === 3
      ? `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
      : hex;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  return (r * 299 + g * 587 + b * 114) / 1000 > 155;
}

function isEditableInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

function isDrawableShapeTool(tool: CanvasTool): boolean {
  return tool === "wall" || tool === "desk" || tool === "board" || tool === "door" || tool === "proctor";
}

export function LabCanvas({
  lab,
  editable,
  assignMode,
  tool,
  snapEnabled,
  lockBackground = false,
  rowStampCount,
  rowStampDirection,
  selectedIds,
  onChangeSelection,
  onCommitSeats,
  onPlaceAt,
  onEraseItem,
  onRenameItem,
  onSeatClick,
  onDropTeamOnSeat,
  teamBySeatId,
  balloonsByTeamId,
  printCounts,
  serverNowMs,
  searchQuery,
  highlightTeamId,
  focusRequest,
  showLiveTelemetry,
  isFullscreen = false,
  onToggleFullscreen,
  hideHintBar = false,
  shiftReadoutRight = false,
  onInteractingChange,
}: {
  lab: LabBlueprint;
  editable: boolean;
  assignMode: boolean;
  tool: CanvasTool;
  snapEnabled: boolean;
  lockBackground?: boolean;
  rowStampCount: number;
  rowStampDirection: "horizontal" | "vertical";
  selectedIds: ReadonlySet<string>;
  onChangeSelection: (next: Set<string>) => void;
  onCommitSeats: (nextSeats: BlueprintSeat[]) => void;
  onPlaceAt: (worldX: number, worldY: number, box?: { w: number; h: number }) => void;
  onEraseItem: (itemId: string) => void;
  onRenameItem?: (itemId: string, nextLabel: string) => void;
  onSeatClick: (seat: BlueprintSeat) => void;
  onDropTeamOnSeat?: (teamId: string, seat: BlueprintSeat) => void;
  teamBySeatId: ReadonlyMap<string, SeatMapTeam>;
  balloonsByTeamId: ReadonlyMap<string, CanvasLiveBalloon[]>;
  printCounts: Record<string, number>;
  serverNowMs: number;
  searchQuery: string;
  highlightTeamId?: string | null;
  focusRequest?: { seatId: string; seq: number } | null;
  showLiveTelemetry: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  hideHintBar?: boolean;
  shiftReadoutRight?: boolean;
  onInteractingChange?: (interacting: boolean) => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasW = lab.canvasWidth ?? 1200;
  const canvasH = lab.canvasHeight ?? 800;
  const gridSize = lab.gridSize ?? 20;

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [dragMove, setDragMove] = useState<DragMoveState | null>(null);
  const [resizeState, setResizeState] = useState<ResizeState | null>(null);
  const [rotateState, setRotateState] = useState<RotateState | null>(null);
  const [panState, setPanState] = useState<PanState | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [drawBox, setDrawBox] = useState<DrawBoxState | null>(null);
  const [dragOverSeatId, setDragOverSeatId] = useState<string | null>(null);
  const [hoverWorld, setHoverWorld] = useState<{ x: number; y: number } | null>(null);
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineEditValue, setInlineEditValue] = useState("");
  const isCanvasBusy = Boolean(dragMove || resizeState || rotateState || drawBox || inlineEditId);

  useEffect(() => {
    onInteractingChange?.(isCanvasBusy);
  }, [isCanvasBusy, onInteractingChange]);

  useEffect(() => {
    return () => onInteractingChange?.(false);
  }, [onInteractingChange]);

  const activeTouchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    startZoom: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom],
  );

  const fitToView = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;

    let minX = 0;
    let minY = 0;
    let maxX = canvasW;
    let maxY = canvasH;
    if (lab.seats.length > 0 && !lab.floorPlanDataUrl) {
      minX = Infinity;
      minY = Infinity;
      maxX = -Infinity;
      maxY = -Infinity;
      for (const s of lab.seats) {
        const b = getItemBox(s);
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.w);
        maxY = Math.max(maxY, b.y + b.h);
      }
      minX = Math.max(0, minX - 48);
      minY = Math.max(0, minY - 48);
      maxX = Math.min(canvasW, maxX + 48);
      maxY = Math.min(canvasH, maxY + 48);
    }

    const contentW = Math.max(240, maxX - minX);
    const contentH = Math.max(180, maxY - minY);
    const pad = 28;
    const nextZoom = Math.max(
      0.3,
      Math.min(1.4, Math.min((rect.width - pad * 2) / contentW, (rect.height - pad * 2) / contentH)),
    );
    const roundedZoom = Math.round(nextZoom * 100) / 100;
    const nextPanX = Math.round((rect.width - contentW * roundedZoom) / 2 - minX * roundedZoom);
    const nextPanY = Math.round((rect.height - contentH * roundedZoom) / 2 - minY * roundedZoom);
    setZoom(roundedZoom);
    setPan({ x: nextPanX, y: nextPanY });
  }, [canvasW, canvasH, lab.seats, lab.floorPlanDataUrl]);

  const zoomBy = useCallback((delta: number) => {
    const vp = viewportRef.current;
    const rect = vp?.getBoundingClientRect();
    const cx = rect ? rect.width / 2 : 400;
    const cy = rect ? rect.height / 2 : 300;
    setZoom((prevZoom) => {
      const nextZoom = Math.max(0.25, Math.min(2.2, Math.round((prevZoom + delta) * 100) / 100));
      const ratio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: Math.round(cx - (cx - prevPan.x) * ratio),
        y: Math.round(cy - (cy - prevPan.y) * ratio),
      }));
      return nextZoom;
    });
  }, []);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const labSeatsRef = useRef(lab.seats);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    panRef.current = pan;
  }, [pan]);
  useEffect(() => {
    labSeatsRef.current = lab.seats;
  }, [lab.seats]);

  const seedPinchFromActiveTouches = useCallback(() => {
    if (activeTouchPointersRef.current.size !== 2) {
      pinchStartRef.current = null;
      return;
    }
    const pts = Array.from(activeTouchPointersRef.current.values());
    const rect = viewportRef.current?.getBoundingClientRect();
    const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
    const midX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
    const midY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);
    pinchStartRef.current = {
      dist,
      midX,
      midY,
      startZoom: zoomRef.current,
      startPanX: panRef.current.x,
      startPanY: panRef.current.y,
    };
  }, []);

  // Global touch-pointer cleanup so pointers lifted outside viewport or on non-capturing tools never leak
  useEffect(() => {
    const onGlobalTouchEnd = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return;
      if (!activeTouchPointersRef.current.has(e.pointerId)) return;
      activeTouchPointersRef.current.delete(e.pointerId);
      if (activeTouchPointersRef.current.size === 2) {
        seedPinchFromActiveTouches();
      } else {
        pinchStartRef.current = null;
      }
    };
    window.addEventListener("pointerup", onGlobalTouchEnd);
    window.addEventListener("pointercancel", onGlobalTouchEnd);
    return () => {
      window.removeEventListener("pointerup", onGlobalTouchEnd);
      window.removeEventListener("pointercancel", onGlobalTouchEnd);
    };
  }, [seedPinchFromActiveTouches]);

  // Fit whenever switching labs
  const lastFittedLabIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastFittedLabIdRef.current === lab.id) return;
    lastFittedLabIdRef.current = lab.id;
    const id = setTimeout(() => fitToView(), 0);
    return () => clearTimeout(id);
  }, [lab.id, fitToView]);

  // Refit cleanly when entering or exiting Full-Screen Studio Mode
  const prevFullscreenRef = useRef(isFullscreen);
  useEffect(() => {
    if (prevFullscreenRef.current === isFullscreen) return;
    const id = setTimeout(() => {
      fitToView();
      prevFullscreenRef.current = isFullscreen;
    }, 30);
    return () => clearTimeout(id);
  }, [isFullscreen, fitToView]);

  // Focus/center on requested seat — fires strictly once per focusRequest.seq so user zoom/pan is never hijacked
  const lastHandledFocusSeqRef = useRef<number | null>(null);
  useEffect(() => {
    if (!focusRequest || focusRequest.seq === lastHandledFocusSeqRef.current) return;
    const target = labSeatsRef.current.find((s) => s.id === focusRequest.seatId);
    const vp = viewportRef.current;
    if (!target || !vp) return;
    lastHandledFocusSeqRef.current = focusRequest.seq;
    const rect = vp.getBoundingClientRect();
    const box = getItemBox(target);
    const targetZoom = Math.max(zoomRef.current, 1.0);
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const id = setTimeout(() => {
      setZoom(targetZoom);
      setPan({
        x: Math.round(rect.width / 2 - cx * targetZoom),
        y: Math.round(rect.height / 2 - cy * targetZoom),
      });
    }, 0);
    return () => clearTimeout(id);
  }, [focusRequest]);

  // Spacebar pan + viewport zoom/fit shortcuts (+, -, 0, F, Shift+F) + window blur safety
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableInput(e.target)) return;
      if (e.code === "Space") {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomBy(0.15);
      } else if (e.key === "-") {
        e.preventDefault();
        zoomBy(-0.15);
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom(1);
      } else if (e.key.toLowerCase() === "f") {
        if (e.shiftKey && onToggleFullscreen) {
          e.preventDefault();
          onToggleFullscreen();
        } else if (!e.shiftKey) {
          e.preventDefault();
          fitToView();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    const onBlur = () => setSpacePressed(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [zoomBy, fitToView, onToggleFullscreen]);

  // Wheel zoom centered on cursor
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      setZoom((prevZoom) => {
        const nextZoom = Math.max(0.25, Math.min(2.2, Math.round(prevZoom * factor * 100) / 100));
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => ({
          x: Math.round(mouseX - (mouseX - prevPan.x) * ratio),
          y: Math.round(mouseY - (mouseY - prevPan.y) * ratio),
        }));
        return nextZoom;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const isPanTool = !editable || assignMode || tool === "hand" || spacePressed;
  const isPlaceTool =
    editable &&
    !assignMode &&
    !spacePressed &&
    (tool === "seat" ||
      tool === "row" ||
      tool === "blocked" ||
      tool === "desk" ||
      tool === "wall" ||
      tool === "board" ||
      tool === "door" ||
      tool === "proctor");

  const handleViewportPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch") return;
    activeTouchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activeTouchPointersRef.current.size === 2) {
      seedPinchFromActiveTouches();
      setPanState(null);
      setDragMove(null);
      setMarquee(null);
      setDrawBox(null);
      setRotateState(null);
      setResizeState(null);
      for (const pid of activeTouchPointersRef.current.keys()) {
        try {
          e.currentTarget.setPointerCapture(pid);
        } catch {
          // ignore
        }
      }
      e.stopPropagation();
    } else if (activeTouchPointersRef.current.size > 2) {
      pinchStartRef.current = null;
      e.stopPropagation();
    }
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (inlineEditId) setInlineEditId(null);
    if (e.pointerType === "touch" && activeTouchPointersRef.current.size >= 2) return;

    if (e.button === 1 || isPanTool) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanState({
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      });
      return;
    }

    if (e.button !== 0) return;
    const world = clientToWorld(e.clientX, e.clientY);

    if (isPlaceTool) {
      const useSnap = snapEnabled && !e.shiftKey;
      const wx = Math.max(0, Math.min(canvasW, useSnap ? snapToCanvasGrid(world.x, gridSize) : Math.round(world.x)));
      const wy = Math.max(0, Math.min(canvasH, useSnap ? snapToCanvasGrid(world.y, gridSize) : Math.round(world.y)));

      if (isDrawableShapeTool(tool)) {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrawBox({
          pointerId: e.pointerId,
          startX: wx,
          startY: wy,
          currentX: wx,
          currentY: wy,
          unsnapped: e.shiftKey,
        });
        return;
      }

      onPlaceAt(wx, wy);
      return;
    }

    if (editable && !assignMode && tool === "select") {
      e.currentTarget.setPointerCapture(e.pointerId);
      if (!e.shiftKey) onChangeSelection(new Set());
      setMarquee({ startX: world.x, startY: world.y, currentX: world.x, currentY: world.y });
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch" && activeTouchPointersRef.current.has(e.pointerId)) {
      activeTouchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchPointersRef.current.size >= 2) {
        if (activeTouchPointersRef.current.size === 2 && pinchStartRef.current) {
          const pts = Array.from(activeTouchPointersRef.current.values());
          const rect = viewportRef.current?.getBoundingClientRect();
          const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
          const midX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
          const midY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);
          const p0 = pinchStartRef.current;
          const nextZoom = Math.max(
            0.25,
            Math.min(2.2, Math.round(p0.startZoom * (dist / p0.dist) * 100) / 100),
          );
          const ratio = nextZoom / p0.startZoom;
          setZoom(nextZoom);
          setPan({
            x: Math.round(midX - (p0.midX - p0.startPanX) * ratio),
            y: Math.round(midY - (p0.midY - p0.startPanY) * ratio),
          });
        }
        return;
      }
    }

    if (panState && panState.pointerId === e.pointerId) {
      setPan({
        x: panState.startPanX + (e.clientX - panState.startClientX),
        y: panState.startPanY + (e.clientY - panState.startClientY),
      });
      return;
    }

    if (rotateState && rotateState.pointerId === e.pointerId) {
      const world = clientToWorld(e.clientX, e.clientY);
      const rad = Math.atan2(world.y - rotateState.centerY, world.x - rotateState.centerX);
      // Top-center handle is at -90deg in atan2, so add 90deg so pointing straight up = 0deg
      const rawDeg = (rad * 180) / Math.PI + 90;
      const freeAngle = e.shiftKey;
      const snappedDeg = freeAngle ? Math.round(rawDeg) : Math.round(rawDeg / 15) * 15;
      setRotateState((prev) =>
        prev ? { ...prev, angle: normalizeRotation(snappedDeg), freeAngle } : null,
      );
      return;
    }

    if (drawBox && drawBox.pointerId === e.pointerId) {
      const world = clientToWorld(e.clientX, e.clientY);
      const unsnapped = e.shiftKey;
      const useSnap = snapEnabled && !unsnapped;
      const cx = Math.max(0, Math.min(canvasW, useSnap ? snapToCanvasGrid(world.x, gridSize) : Math.round(world.x)));
      const cy = Math.max(0, Math.min(canvasH, useSnap ? snapToCanvasGrid(world.y, gridSize) : Math.round(world.y)));
      setDrawBox((prev) => (prev ? { ...prev, currentX: cx, currentY: cy, unsnapped } : null));
      return;
    }

    if (dragMove && dragMove.pointerId === e.pointerId) {
      const rawDx = (e.clientX - dragMove.startClientX) / zoom;
      const rawDy = (e.clientY - dragMove.startClientY) / zoom;
      const moved = dragMove.moved || Math.hypot(rawDx, rawDy) > 3;
      const unsnapped = e.shiftKey;
      const useSnap = snapEnabled && !unsnapped;
      const dx = useSnap ? snapToCanvasGrid(rawDx, gridSize) : Math.round(rawDx);
      const dy = useSnap ? snapToCanvasGrid(rawDy, gridSize) : Math.round(rawDy);
      setDragMove((prev) => (prev ? { ...prev, dx, dy, moved, unsnapped } : null));
      return;
    }

    if (resizeState && resizeState.pointerId === e.pointerId) {
      const unsnapped = e.shiftKey;
      const useSnap = snapEnabled && !unsnapped;
      const worldDx = (e.clientX - resizeState.startClientX) / zoom;
      const worldDy = (e.clientY - resizeState.startClientY) / zoom;

      // Project world drag delta into the item's local rotated coordinate frame
      const rad = (resizeState.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const localRawDx = worldDx * cos + worldDy * sin;
      const localRawDy = -worldDx * sin + worldDy * cos;
      const localDx = useSnap ? snapToCanvasGrid(localRawDx, gridSize) : Math.round(localRawDx);
      const localDy = useSnap ? snapToCanvasGrid(localRawDy, gridSize) : Math.round(localRawDy);

      const signX = resizeState.corner === "se" || resizeState.corner === "ne" ? 1 : -1;
      const signY = resizeState.corner === "se" || resizeState.corner === "sw" ? 1 : -1;

      const maxW = Math.min(1200, canvasW);
      const maxH = Math.min(1200, canvasH);
      const nextW = Math.max(resizeState.minW, Math.min(maxW, Math.round(resizeState.startW + signX * localDx)));
      const nextH = Math.max(resizeState.minH, Math.min(maxH, Math.round(resizeState.startH + signY * localDy)));

      // Shift center in local space by half the size change toward the dragged corner so the opposite corner stays fixed in world space
      const dW = nextW - resizeState.startW;
      const dH = nextH - resizeState.startH;
      const localShiftX = (signX * dW) / 2;
      const localShiftY = (signY * dH) / 2;
      const worldShiftX = localShiftX * cos - localShiftY * sin;
      const worldShiftY = localShiftX * sin + localShiftY * cos;

      const startCx = resizeState.startX + resizeState.startW / 2;
      const startCy = resizeState.startY + resizeState.startH / 2;
      const nextX = Math.max(0, Math.min(canvasW - nextW, Math.round(startCx + worldShiftX - nextW / 2)));
      const nextY = Math.max(0, Math.min(canvasH - nextH, Math.round(startCy + worldShiftY - nextH / 2)));

      setResizeState((prev) =>
        prev ? { ...prev, x: nextX, y: nextY, w: nextW, h: nextH, unsnapped } : null,
      );
      return;
    }

    if (marquee) {
      const world = clientToWorld(e.clientX, e.clientY);
      setMarquee((prev) => (prev ? { ...prev, currentX: world.x, currentY: world.y } : null));
      return;
    }

    if (isPlaceTool && tool === "row") {
      const world = clientToWorld(e.clientX, e.clientY);
      const nextHx = snapEnabled ? snapToCanvasGrid(world.x, gridSize) : Math.round(world.x);
      const nextHy = snapEnabled ? snapToCanvasGrid(world.y, gridSize) : Math.round(world.y);
      setHoverWorld((prev) => (prev && prev.x === nextHx && prev.y === nextHy ? prev : { x: nextHx, y: nextHy }));
    } else if (hoverWorld) {
      setHoverWorld(null);
    }
  };

  const handleViewportPointerCancel = (e?: React.PointerEvent<HTMLDivElement>) => {
    if (e && e.pointerType === "touch") {
      activeTouchPointersRef.current.delete(e.pointerId);
      if (activeTouchPointersRef.current.size === 2) seedPinchFromActiveTouches();
      else pinchStartRef.current = null;
    } else {
      activeTouchPointersRef.current.clear();
      pinchStartRef.current = null;
    }
    setPanState(null);
    setRotateState(null);
    setDrawBox(null);
    setDragMove(null);
    setResizeState(null);
    setMarquee(null);
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") {
      const wasPinching = Boolean(pinchStartRef.current);
      activeTouchPointersRef.current.delete(e.pointerId);
      if (activeTouchPointersRef.current.size === 2) {
        seedPinchFromActiveTouches();
        return;
      }
      if (wasPinching && activeTouchPointersRef.current.size < 2) {
        pinchStartRef.current = null;
        return;
      }
    }
    if (panState && panState.pointerId === e.pointerId) {
      setPanState(null);
      return;
    }

    if (rotateState && rotateState.pointerId === e.pointerId) {
      const finalAngle = normalizeRotation(rotateState.angle);
      const nextSeats = lab.seats.map((s) =>
        s.id === rotateState.itemId
          ? { ...s, rotation: finalAngle === 0 ? undefined : finalAngle }
          : s,
      );
      onCommitSeats(nextSeats);
      setRotateState(null);
      return;
    }

    if (drawBox && drawBox.pointerId === e.pointerId) {
      const x = Math.min(drawBox.startX, drawBox.currentX);
      const y = Math.min(drawBox.startY, drawBox.currentY);
      const w = Math.abs(drawBox.currentX - drawBox.startX);
      const h = Math.abs(drawBox.currentY - drawBox.startY);
      if (w >= 24 || h >= 24) {
        onPlaceAt(x, y, { w: Math.max(20, w), h: Math.max(20, h) });
      } else {
        onPlaceAt(drawBox.startX, drawBox.startY);
      }
      setDrawBox(null);
      return;
    }

    if (dragMove && dragMove.pointerId === e.pointerId) {
      if (dragMove.moved && (dragMove.dx !== 0 || dragMove.dy !== 0)) {
        const useSnap = snapEnabled && !dragMove.unsnapped;
        const nextSeats = moveCanvasItems(
          lab.seats,
          dragMove.ids,
          dragMove.dx,
          dragMove.dy,
          { width: canvasW, height: canvasH },
          useSnap ? gridSize : undefined,
        );
        onCommitSeats(nextSeats);
      }
      setDragMove(null);
      return;
    }

    if (resizeState && resizeState.pointerId === e.pointerId) {
      if (
        resizeState.x !== resizeState.startX ||
        resizeState.y !== resizeState.startY ||
        resizeState.w !== resizeState.startW ||
        resizeState.h !== resizeState.startH
      ) {
        // Deltas are already snapped during drag; pass undefined for snapGrid to avoid anchor jump
        const nextSeats = resizeCanvasItemRect(
          lab.seats,
          resizeState.itemId,
          { x: resizeState.x, y: resizeState.y, w: resizeState.w, h: resizeState.h },
          { width: canvasW, height: canvasH },
        );
        onCommitSeats(nextSeats);
      }
      setResizeState(null);
      return;
    }

    if (marquee) {
      const left = Math.min(marquee.startX, marquee.currentX);
      const right = Math.max(marquee.startX, marquee.currentX);
      const top = Math.min(marquee.startY, marquee.currentY);
      const bottom = Math.max(marquee.startY, marquee.currentY);
      if (right - left > 4 || bottom - top > 4) {
        const next = new Set(e.shiftKey ? selectedIds : []);
        for (const s of lab.seats) {
          if (lockBackground && s.kind !== "seat") continue;
          const b = getItemBox(s);
          const overlaps = b.x < right && b.x + b.w > left && b.y < bottom && b.y + b.h > top;
          if (overlaps) next.add(s.id);
        }
        onChangeSelection(next);
      }
      setMarquee(null);
    }
  };

  // Smart alignment snap guides while dragging
  const smartGuides = useMemo(() => {
    if (!dragMove || !dragMove.moved) return { xs: [] as number[], ys: [] as number[] };
    const moving = lab.seats.filter((s) => dragMove.ids.has(s.id));
    if (moving.length === 0) return { xs: [] as number[], ys: [] as number[] };

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const m of moving) {
      const b = getItemBox(m);
      minX = Math.min(minX, b.x + dragMove.dx);
      maxX = Math.max(maxX, b.x + dragMove.dx + b.w);
      minY = Math.min(minY, b.y + dragMove.dy);
      maxY = Math.max(maxY, b.y + dragMove.dy + b.h);
    }
    const cx = Math.round((minX + maxX) / 2);
    const cy = Math.round((minY + maxY) / 2);

    const xs = new Set<number>();
    const ys = new Set<number>();
    const tol = 4;

    for (const other of lab.seats) {
      if (dragMove.ids.has(other.id)) continue;
      const ob = getItemBox(other);
      const ocx = Math.round(ob.x + ob.w / 2);
      const ocy = Math.round(ob.y + ob.h / 2);
      if (Math.abs(minX - ob.x) <= tol) xs.add(ob.x);
      if (Math.abs(maxX - (ob.x + ob.w)) <= tol) xs.add(ob.x + ob.w);
      if (Math.abs(cx - ocx) <= tol) xs.add(ocx);
      if (Math.abs(minY - ob.y) <= tol) ys.add(ob.y);
      if (Math.abs(maxY - (ob.y + ob.h)) <= tol) ys.add(ob.y + ob.h);
      if (Math.abs(cy - ocy) <= tol) ys.add(ocy);
    }
    return { xs: Array.from(xs).slice(0, 4), ys: Array.from(ys).slice(0, 4) };
  }, [dragMove, lab.seats]);

  const normQuery = searchQuery.trim().toLowerCase();

  // Sort rendering order so walls/zones render underneath seats
  const orderedSeats = useMemo(() => {
    const rank = (s: BlueprintSeat) => {
      if (s.kind === "landmark" && inferLandmarkType(s) === "zone") return 0;
      if (s.kind === "desk" || s.kind === "separator" || s.kind === "landmark") return 1;
      return 2;
    };
    return [...lab.seats].sort((a, b) => rank(a) - rank(b));
  }, [lab.seats]);

  // Precompute seat fit once per lab/team change instead of inside .map() on every pointermove frame
  const fitBySeatId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateTeamSeatFit>>();
    for (const s of lab.seats) {
      if (s.kind !== "seat") continue;
      const t = teamBySeatId.get(s.id);
      if (t) map.set(s.id, evaluateTeamSeatFit(lab, s, t, teamBySeatId));
    }
    return map;
  }, [lab, teamBySeatId]);

  const cursorClass = panState
    ? "cursor-grabbing"
    : rotateState
      ? "cursor-grabbing"
      : isPanTool
        ? "cursor-grab"
        : isPlaceTool
          ? "cursor-crosshair"
          : tool === "erase"
            ? "cursor-not-allowed"
            : "cursor-default";

  const commitInlineRename = (itemId: string) => {
    const trimmed = inlineEditValue.trim().slice(0, 32);
    if (trimmed && onRenameItem) {
      onRenameItem(itemId, trimmed);
    }
    setInlineEditId(null);
  };

  const handleScale = Math.min(2.2, Math.max(1, Math.round((1 / zoom) * 100) / 100));
  const cornerHandleStyle = { transform: `scale(${handleScale})` };
  const drawBoxW = drawBox ? Math.max(20, Math.abs(drawBox.currentX - drawBox.startX)) : 0;
  const drawBoxH = drawBox ? Math.max(20, Math.abs(drawBox.currentY - drawBox.startY)) : 0;

  return (
    <div
      className={`relative overflow-hidden bg-panel ${
        isFullscreen
          ? "h-full w-full"
          : "border-2 border-line shadow-[4px_4px_0_0_var(--color-shadow)]"
      }`}
    >
      {/* Floating Zoom, Fit & Fullscreen Controls */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        className={`pointer-events-auto absolute right-3 z-20 flex items-center gap-1 rounded-md border-2 border-line bg-surface/95 px-1.5 py-1 font-mono text-xs text-ink shadow-[2px_2px_0_0_var(--color-shadow)] print:hidden ${
          isFullscreen ? "bottom-3" : "top-3"
        }`}
      >
        <button
          type="button"
          onClick={() => zoomBy(-0.15)}
          className="rounded px-1.5 py-0.5 font-bold hover:bg-panel"
          title="Zoom out (-)"
          aria-label="Zoom out"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => setZoom(1)}
          className="min-w-[44px] rounded px-1 py-0.5 text-center text-[11px] hover:bg-panel"
          title="Reset zoom to 100% (0)"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => zoomBy(0.15)}
          className="rounded px-1.5 py-0.5 font-bold hover:bg-panel"
          title="Zoom in (+)"
          aria-label="Zoom in"
        >
          +
        </button>
        <span className="mx-0.5 h-4 w-px bg-line/30" />
        <button
          type="button"
          onClick={fitToView}
          className="rounded px-1.5 py-0.5 text-[11px] font-bold hover:bg-panel"
          title="Fit lab to screen (F)"
        >
          FIT
        </button>
        {onToggleFullscreen && (
          <>
            <span className="mx-0.5 h-4 w-px bg-line/30" />
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="rounded px-1.5 py-0.5 text-[11px] font-bold hover:bg-panel"
              title={isFullscreen ? "Exit Full-Screen Studio (Shift+F)" : "Full-Screen Studio Mode (Shift+F)"}
              aria-label={isFullscreen ? "Exit Full-Screen Studio" : "Enter Full-Screen Studio"}
              aria-pressed={isFullscreen}
            >
              {isFullscreen ? "⤡" : "⤢"}
            </button>
          </>
        )}
      </div>

      {/* Live drag / resize / rotate / draw readout pill */}
      {(rotateState || resizeState || drawBox || (dragMove && dragMove.moved)) && (
        <div
          className={`pointer-events-none absolute top-3 z-20 rounded border-2 border-acm bg-surface/95 px-2.5 py-1 font-mono text-xs font-bold text-title shadow-[2px_2px_0_0_var(--color-shadow)] ${
            shiftReadoutRight ? "right-3" : "left-3"
          }`}
        >
          {rotateState
            ? `↻ ${rotateState.angle}°${rotateState.freeAngle ? " (free 1°)" : " (15° snap · Shift for free)"}`
            : drawBox
              ? `Draw ${drawBoxW} × ${drawBoxH} px${drawBox.unsnapped ? " (free)" : ""}`
              : resizeState
                ? `${resizeState.w} × ${resizeState.h} px${resizeState.unsnapped ? " (free)" : ""}`
                : `Δ ${dragMove!.dx >= 0 ? "+" : ""}${dragMove!.dx}, ${dragMove!.dy >= 0 ? "+" : ""}${dragMove!.dy} px${dragMove!.unsnapped ? " (free)" : ""}`}
        </div>
      )}

      {/* Subtle hint bar bottom-left */}
      {!hideHintBar && (
        <div className="pointer-events-none absolute bottom-2 left-3 z-20 hidden rounded border border-line/30 bg-surface/90 px-2 py-0.5 font-mono text-[10px] text-ink/70 sm:block print:hidden">
          {editable && !assignMode
            ? "Drag 4 corners to resize · Drag top ↻ handle to rotate freely (Shift = 1°) · Double-click to rename"
            : "Drag to pan · Scroll or +/- to zoom · F to fit · Click a seat to inspect"}
        </div>
      )}

      {/* Interactive Stage */}
      <div
        ref={viewportRef}
        onPointerDownCapture={handleViewportPointerDownCapture}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerCancel}
        onLostPointerCapture={(e) => {
          if (e.pointerType !== "touch") return;
          activeTouchPointersRef.current.delete(e.pointerId);
          if (activeTouchPointersRef.current.size === 2) seedPinchFromActiveTouches();
          else pinchStartRef.current = null;
        }}
        onPointerLeave={() => {
          if (hoverWorld) setHoverWorld(null);
        }}
        className={`relative w-full select-none touch-none overflow-hidden ${
          isFullscreen ? "h-full print:h-[600px]" : "h-[62vh] min-h-[440px] max-h-[760px]"
        } ${cursorClass}`}
      >
        {/* Transformed World Plane */}
        <div
          style={{
            width: canvasW,
            height: canvasH,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "0 0",
            backgroundImage:
              "radial-gradient(circle, color-mix(in srgb, var(--color-ink) 20%, transparent) 1.2px, transparent 1.2px)",
            backgroundSize: `${gridSize}px ${gridSize}px`,
          }}
          className="relative border-2 border-dashed border-line/40 bg-surface"
        >
          {/* Optional background floor plan image */}
          {lab.floorPlanDataUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={lab.floorPlanDataUrl}
              alt={`${lab.name} floor plan`}
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-45"
            />
          )}

          {/* Smart Alignment Snap Guides */}
          {smartGuides.xs.map((gx) => (
            <div
              key={`gx-${gx}`}
              style={{ left: gx, top: 0, height: canvasH }}
              className="pointer-events-none absolute z-30 w-px border-l border-dashed border-acm"
            />
          ))}
          {smartGuides.ys.map((gy) => (
            <div
              key={`gy-${gy}`}
              style={{ left: 0, top: gy, width: canvasW }}
              className="pointer-events-none absolute z-30 h-px border-t border-dashed border-acm"
            />
          ))}

          {/* Ghost preview for Row Stamp tool */}
          {isPlaceTool && tool === "row" && hoverWorld && (() => {
            const dims = getLabDefaultSeatSize(lab);
            const gap = getLabRowStampGap(lab);
            return (
              <div className="pointer-events-none">
                {Array.from({ length: rowStampCount }).map((_, idx) => {
                  const rawGx =
                    rowStampDirection === "horizontal"
                      ? hoverWorld.x + idx * (dims.w + gap)
                      : hoverWorld.x;
                  const rawGy =
                    rowStampDirection === "vertical"
                      ? hoverWorld.y + idx * (dims.h + gap)
                      : hoverWorld.y;
                  const gx = Math.max(0, Math.min(canvasW - dims.w, Math.round(rawGx)));
                  const gy = Math.max(0, Math.min(canvasH - dims.h, Math.round(rawGy)));
                  const clamped = gx !== Math.round(rawGx) || gy !== Math.round(rawGy);
                  return (
                    <div
                      key={idx}
                      style={{ left: gx, top: gy, width: dims.w, height: dims.h }}
                      className={`absolute rounded-md border-2 border-dashed ${
                        clamped
                          ? "border-signal bg-signal/15"
                          : "border-acm bg-acm/15"
                      }`}
                    />
                  );
                })}
              </div>
            );
          })()}

          {/* Live Click-Drag Draw Box Preview */}
          {drawBox && (
            <div
              style={{
                left: Math.min(drawBox.startX, drawBox.currentX),
                top: Math.min(drawBox.startY, drawBox.currentY),
                width: drawBoxW,
                height: drawBoxH,
              }}
              className="pointer-events-none absolute z-30 rounded border-2 border-dashed border-acm bg-acm/20"
            />
          )}

          {/* Render all canvas items */}
          {orderedSeats.map((item) => {
            const box = getItemBox(item);
            const isLockedBgItem = editable && !assignMode && lockBackground && item.kind !== "seat";
            const isSelected = selectedIds.has(item.id);
            const isDraggingThis = Boolean(dragMove && dragMove.ids.has(item.id));
            const isResizingThis = resizeState?.itemId === item.id;
            const isRotatingThis = rotateState?.itemId === item.id;

            const renderX = isResizingThis
              ? resizeState!.x
              : isDraggingThis
                ? box.x + (dragMove?.dx ?? 0)
                : box.x;
            const renderY = isResizingThis
              ? resizeState!.y
              : isDraggingThis
                ? box.y + (dragMove?.dy ?? 0)
                : box.y;
            const renderW = isResizingThis ? resizeState!.w : box.w;
            const renderH = isResizingThis ? resizeState!.h : box.h;
            const renderRotation = isRotatingThis
              ? rotateState!.angle
              : normalizeRotation(item.rotation ?? 0);

            const team = item.kind === "seat" ? teamBySeatId.get(item.id) : undefined;
            const isHighlightedTeam = Boolean(highlightTeamId && team?.id === highlightTeamId);
            const teamBalloons = team && showLiveTelemetry ? balloonsByTeamId.get(team.id) ?? [] : [];
            const teamPrints = team && showLiveTelemetry ? printCounts[team.id] ?? 0 : 0;
            const isOnline =
              showLiveTelemetry &&
              Boolean(team?.lastSeenAt && serverNowMs - Date.parse(team.lastSeenAt) < 90_000);
            const fit = item.kind === "seat" ? fitBySeatId.get(item.id) ?? null : null;
            const chairs = getSeatChairCount(item);

            const matchesSearch =
              normQuery.length > 0 &&
              (item.label.toLowerCase().includes(normQuery) ||
                (team?.name.toLowerCase().includes(normQuery) ?? false) ||
                (team?.memberNames?.some((m) => m.toLowerCase().includes(normQuery)) ?? false));
            const dimmedBySearch = normQuery.length > 0 && !matchesSearch;

            const handleItemPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
              if (isLockedBgItem) return;
              if (inlineEditId === item.id) {
                e.stopPropagation();
                return;
              }
              if (e.button === 1 || spacePressed || tool === "hand") return;
              e.stopPropagation();

              if (editable && !assignMode && tool === "erase") {
                onEraseItem(item.id);
                return;
              }

              if (editable && !assignMode && tool === "select") {
                let nextSel: Set<string>;
                if (e.shiftKey) {
                  nextSel = new Set(selectedIds);
                  if (nextSel.has(item.id)) nextSel.delete(item.id);
                  else nextSel.add(item.id);
                } else if (selectedIds.has(item.id)) {
                  nextSel = new Set(selectedIds);
                } else {
                  nextSel = new Set([item.id]);
                }
                onChangeSelection(nextSel);

                viewportRef.current?.setPointerCapture(e.pointerId);
                setDragMove({
                  pointerId: e.pointerId,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  ids: nextSel,
                  dx: 0,
                  dy: 0,
                  moved: false,
                  unsnapped: e.shiftKey,
                });
                return;
              }

              onSeatClick(item);
            };

            const startCornerResize = (e: React.PointerEvent<HTMLDivElement>, corner: ResizeCorner) => {
              e.stopPropagation();
              if (!editable || assignMode || isLockedBgItem) return;
              viewportRef.current?.setPointerCapture(e.pointerId);
              setResizeState({
                pointerId: e.pointerId,
                itemId: item.id,
                corner,
                rotation: normalizeRotation(item.rotation ?? 0),
                minW: item.kind === "seat" ? 64 : 20,
                minH: item.kind === "seat" ? 48 : 20,
                startClientX: e.clientX,
                startClientY: e.clientY,
                startX: box.x,
                startY: box.y,
                startW: box.w,
                startH: box.h,
                x: box.x,
                y: box.y,
                w: box.w,
                h: box.h,
                unsnapped: e.shiftKey,
              });
            };

            const startRotate = (e: React.PointerEvent<HTMLDivElement>) => {
              e.stopPropagation();
              if (!editable || assignMode || isLockedBgItem) return;
              viewportRef.current?.setPointerCapture(e.pointerId);
              setRotateState({
                pointerId: e.pointerId,
                itemId: item.id,
                centerX: box.x + box.w / 2,
                centerY: box.y + box.h / 2,
                angle: normalizeRotation(item.rotation ?? 0),
                freeAngle: e.shiftKey,
              });
            };

            const isDropTarget = assignMode && item.kind === "seat" && !item.blocked;
            const showTransformHandles =
              editable && !assignMode && !isLockedBgItem && isSelected && selectedIds.size === 1;

            const lmType = item.kind === "landmark" ? inferLandmarkType(item) : null;

            // Visual container classes matching the Lab Seatmap UI Kit (dark & light)
            let surfaceClass = "";
            let surfaceStyle: React.CSSProperties = {};
            if (item.kind === "seat") {
              if (item.blocked) {
                surfaceClass =
                  "rounded-md border-2 border-dashed border-signal/60 text-ink/60";
                surfaceStyle = {
                  backgroundImage:
                    "repeating-linear-gradient(-45deg, color-mix(in srgb, var(--color-signal) 12%, transparent) 0 6px, transparent 6px 12px)",
                };
              } else if (isHighlightedTeam) {
                surfaceClass =
                  "rounded-md border-2 border-acm bg-acm/20 text-title shadow-[0_0_14px_rgba(0,133,202,0.5)]";
              } else if (team) {
                surfaceClass =
                  "rounded-md border-2 border-acm bg-acm/10 text-ink shadow-[0_0_12px_rgba(0,133,202,0.35)]";
              } else {
                surfaceClass =
                  "rounded-md border border-line/55 bg-surface/95 text-ink/85 hover:border-acm";
              }
            } else if (item.kind === "desk") {
              surfaceClass =
                "rounded-md border border-line/60 bg-panel/85 text-ink/85";
            } else if (item.kind === "separator" || lmType === "wall" || lmType === "pillar") {
              surfaceClass = "rounded-sm border-2 border-line/80 text-title";
              surfaceStyle = {
                backgroundImage:
                  "repeating-linear-gradient(-45deg, color-mix(in srgb, var(--color-ink) 28%, transparent) 0 5px, color-mix(in srgb, var(--color-ink) 8%, transparent) 5px 10px)",
              };
            } else if (lmType === "door") {
              surfaceClass = "text-ink/85";
            } else if (lmType === "board") {
              surfaceClass = "text-title";
            } else {
              // Zone / Proctor
              surfaceClass =
                "rounded-lg border-2 border-dashed border-acm/70 bg-acm/8 text-title";
            }

            const selectionBoxClass = isSelected
              ? "outline outline-2 outline-acm outline-offset-2 z-20"
              : "";
            const searchRing = matchesSearch
              ? "ring-3 ring-amber ring-offset-2 ring-offset-surface z-20"
              : "";
            const dropRing =
              dragOverSeatId === item.id ? "ring-3 ring-phosphor bg-phosphor/20" : "";

            return (
              <div
                key={item.id}
                style={{
                  left: renderX,
                  top: renderY,
                  width: renderW,
                  height: renderH,
                  transform: renderRotation ? `rotate(${renderRotation}deg)` : undefined,
                  transformOrigin: "center center",
                }}
                onPointerDown={handleItemPointerDown}
                onDoubleClick={(e) => {
                  if (!editable || assignMode || isLockedBgItem || !onRenameItem) return;
                  e.stopPropagation();
                  setInlineEditId(item.id);
                  setInlineEditValue(item.label);
                }}
                onDragOver={
                  isDropTarget
                    ? (e) => {
                        e.preventDefault();
                        if (dragOverSeatId !== item.id) setDragOverSeatId(item.id);
                      }
                    : undefined
                }
                onDragLeave={
                  isDropTarget
                    ? () => {
                        if (dragOverSeatId === item.id) setDragOverSeatId(null);
                      }
                    : undefined
                }
                onDrop={
                  isDropTarget && onDropTeamOnSeat
                    ? (e) => {
                        e.preventDefault();
                        setDragOverSeatId(null);
                        const teamId = e.dataTransfer.getData("text/x-icpc-team-id");
                        if (teamId) onDropTeamOnSeat(teamId, item);
                      }
                    : undefined
                }
                className={`absolute transition-opacity ${selectionBoxClass} ${searchRing} ${dropRing} ${
                  isLockedBgItem ? "pointer-events-none opacity-80" : ""
                } ${dimmedBySearch ? "opacity-30" : "opacity-100"}`}
              >
                {/* Actual Visual Card */}
                <div
                  style={surfaceStyle}
                  className={`relative flex h-full w-full flex-col justify-between ${surfaceClass}`}
                >
                  {inlineEditId === item.id ? (
                    <div className="flex h-full w-full items-center justify-center p-1">
                      <input
                        type="text"
                        autoFocus
                        maxLength={32}
                        value={inlineEditValue}
                        onChange={(e) => setInlineEditValue(e.target.value)}
                        onBlur={() => commitInlineRename(item.id)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") commitInlineRename(item.id);
                          else if (e.key === "Escape") setInlineEditId(null);
                        }}
                        className="w-full rounded border border-acm bg-surface px-1 py-0.5 text-center font-mono text-xs font-bold text-title outline-none"
                      />
                    </div>
                  ) : item.kind === "seat" ? (
                    <>
                      {/* Floating Label + Status Pill above the seat (UI Kit style) */}
                      <div
                        style={
                          renderRotation > 90 && renderRotation < 270
                            ? { transform: "rotate(180deg)" }
                            : undefined
                        }
                        className="pointer-events-none absolute -top-5 left-0 right-0 flex items-center justify-between gap-1 font-mono text-[9px] leading-none"
                      >
                        <span className="truncate font-bold text-title">{item.label}</span>
                        {item.blocked ? (
                          <span className="rounded bg-signal/20 px-1 py-0.5 text-[8px] font-bold text-signal">
                            BUFFER
                          </span>
                        ) : isHighlightedTeam ? (
                          <span className="rounded bg-acm px-1 py-0.5 text-[8px] font-bold text-white">
                            ★ YOU
                          </span>
                        ) : team ? (
                          <span className="flex items-center gap-0.5 rounded bg-acm/20 px-1 py-0.5 text-[8px] font-bold text-acm">
                            {isOnline && (
                              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            )}
                            SEATED
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-[8px] font-bold text-emerald-700 dark:text-emerald-300">
                            OPEN
                          </span>
                        )}
                      </div>

                      {/* Top-down Workstation SVG (Monitor + Keyboard + Office Chair(s)) */}
                      <div className="flex-1 overflow-visible px-1 pt-0.5">
                        <SeatWorkstationSvg
                          occupied={Boolean(team)}
                          blocked={Boolean(item.blocked)}
                          chairCount={lab.occupancyMode === "individual" ? 1 : chairs}
                        />
                      </div>

                      {/* Bottom strip: Team Name / Balloons / Prints / Fit Warning */}
                      {(team || teamBalloons.length > 0 || teamPrints > 0 || fit?.status === "tight") && (
                        <div
                          style={
                            renderRotation > 90 && renderRotation < 270
                              ? { transform: "rotate(180deg)" }
                              : undefined
                          }
                          className="flex items-center justify-between gap-1 overflow-hidden px-1 pb-0.5 font-mono text-[9px] leading-none"
                        >
                          <span className="truncate font-bold text-title" title={team?.name}>
                            {team?.name}
                          </span>
                          <span className="flex shrink-0 items-center gap-0.5">
                            {teamBalloons.slice(0, 2).map((b) => (
                              <span
                                key={b.id}
                                title={`Balloon ${b.problemLetter}`}
                                style={{
                                  backgroundColor: b.balloonColor,
                                  color: isLightHex(b.balloonColor) ? "#13162b" : "#ffffff",
                                }}
                                className="inline-flex h-3 min-w-3 items-center justify-center rounded-full border border-ink/40 px-0.5 text-[7px] font-bold"
                              >
                                {b.problemLetter}
                              </span>
                            ))}
                            {teamPrints > 0 && <span className="text-[8px]">🖨{teamPrints}</span>}
                            {fit?.status === "tight" && (
                              <span title="Tight fit" className="font-bold text-signal">
                                ⚠
                              </span>
                            )}
                          </span>
                        </div>
                      )}
                    </>
                  ) : item.kind === "desk" ? (
                    <div className="relative h-full w-full p-1">
                      <DualMonitorDeskSvg />
                      <span className="pointer-events-none absolute -top-4 left-0 truncate font-mono text-[9px] font-bold uppercase text-ink/70">
                        {item.label}
                      </span>
                    </div>
                  ) : lmType === "door" ? (
                    <div className="relative h-full w-full">
                      <DoorSwingSvg />
                      <span className="pointer-events-none absolute -bottom-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[8px] font-bold uppercase text-ink/70">
                        {item.label}
                      </span>
                    </div>
                  ) : lmType === "board" ? (
                    <div className="relative flex h-full w-full flex-col items-center justify-center">
                      <BoardMountSvg />
                      <span className="pointer-events-none absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[9px] font-bold uppercase text-title">
                        {item.label}
                      </span>
                    </div>
                  ) : item.kind === "separator" || lmType === "wall" || lmType === "pillar" ? (
                    <div className="flex h-full w-full items-center justify-center overflow-hidden font-mono text-[9px] font-bold uppercase tracking-wider opacity-80">
                      {renderW >= 54 && renderH >= 20 ? item.label : ""}
                    </div>
                  ) : (
                    /* Zone / Proctor floating pill on top border (UI Kit ZONE style) */
                    <div className="relative h-full w-full">
                      <span className="pointer-events-none absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-acm px-2 py-0.5 font-mono text-[9px] font-bold uppercase text-white shadow-sm">
                        {item.label}
                      </span>
                    </div>
                  )}
                </div>

                {/* 4 Corner Resize Handles (NW, NE, SW, SE) + Top-Center Free Rotate Handle (↻) */}
                {showTransformHandles && (
                  <>
                    {/* Top-center Rotate stem + circular handle (cleared above seat label) */}
                    <div
                      style={{ transform: `translateX(-50%) scale(${handleScale})`, transformOrigin: "bottom center" }}
                      className="pointer-events-none absolute -top-11 left-1/2 z-30 flex flex-col items-center"
                    >
                      <div
                        onPointerDown={startRotate}
                        title="Drag to rotate freely (15° snap · hold Shift for 1°)"
                        className="pointer-events-auto flex h-6 w-6 cursor-grab items-center justify-center rounded-full border-2 border-white bg-acm text-[11px] font-bold text-white shadow-md hover:scale-110 active:cursor-grabbing"
                      >
                        ↻
                      </div>
                      <div className="h-5 w-0.5 bg-acm" />
                    </div>

                    {/* NW Corner */}
                    <div
                      onPointerDown={(e) => startCornerResize(e, "nw")}
                      style={cornerHandleStyle}
                      title="Drag to resize (top-left)"
                      className="absolute -left-2 -top-2 z-30 h-3.5 w-3.5 cursor-nwse-resize rounded-xs border-2 border-white bg-acm shadow-sm"
                    />
                    {/* NE Corner */}
                    <div
                      onPointerDown={(e) => startCornerResize(e, "ne")}
                      style={cornerHandleStyle}
                      title="Drag to resize (top-right)"
                      className="absolute -right-2 -top-2 z-30 h-3.5 w-3.5 cursor-nesw-resize rounded-xs border-2 border-white bg-acm shadow-sm"
                    />
                    {/* SW Corner */}
                    <div
                      onPointerDown={(e) => startCornerResize(e, "sw")}
                      style={cornerHandleStyle}
                      title="Drag to resize (bottom-left)"
                      className="absolute -bottom-2 -left-2 z-30 h-3.5 w-3.5 cursor-nesw-resize rounded-xs border-2 border-white bg-acm shadow-sm"
                    />
                    {/* SE Corner */}
                    <div
                      onPointerDown={(e) => startCornerResize(e, "se")}
                      style={cornerHandleStyle}
                      title="Drag to resize (bottom-right)"
                      className="absolute -bottom-2 -right-2 z-30 h-3.5 w-3.5 cursor-nwse-resize rounded-xs border-2 border-white bg-acm shadow-sm"
                    />
                  </>
                )}
              </div>
            );
          })}

          {/* Marquee Box-Selection Overlay */}
          {marquee && (
            <div
              style={{
                left: Math.min(marquee.startX, marquee.currentX),
                top: Math.min(marquee.startY, marquee.currentY),
                width: Math.abs(marquee.currentX - marquee.startX),
                height: Math.abs(marquee.currentY - marquee.startY),
              }}
              className="pointer-events-none absolute z-30 border-2 border-acm bg-acm/15"
            />
          )}
        </div>
      </div>
    </div>
  );
}
