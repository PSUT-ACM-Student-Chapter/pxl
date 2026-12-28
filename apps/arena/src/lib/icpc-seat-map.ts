// Pure Visual Lab Blueprint / Seat Map model, validation, and team-to-seat matching helpers.

export type BlueprintSeatKind = "seat" | "desk" | "separator" | "landmark";
export type SeparatorOrientation = "vertical" | "horizontal";
export type LabOccupancyMode = "team" | "individual";
/** Orientation rotation in degrees (0..359, free rotation supported) */
export type SeatRotation = number;
export type LandmarkType = "door" | "board" | "pillar" | "wall" | "proctor" | "zone";

export type BlueprintSeat = {
  id: string;
  label: string;
  kind: BlueprintSeatKind;
  row: number;
  col: number;
  /** 0..100 horizontal percentage for floor-plan / freeform mode */
  xPct: number;
  /** 0..100 vertical percentage for floor-plan / freeform mode */
  yPct: number;
  /** World X coordinate (px) in 2D canvas mode */
  x?: number;
  /** World Y coordinate (px) in 2D canvas mode */
  y?: number;
  /** Item width (px) in 2D canvas mode */
  w?: number;
  /** Item height (px) in 2D canvas mode */
  h?: number;
  /** Orientation rotation in degrees (0..359) */
  rotation?: SeatRotation;
  /** Visual subtype for landmarks/obstacles on the canvas */
  landmarkType?: LandmarkType;
  /** Number of physical chairs/seats at this PC station (1..6, default 1) */
  seatCount?: number;
  /** When true, this PC is kept empty as a spacing buffer (skipped by Auto-Fill & seating) */
  blocked?: boolean;
  /** Divider orientation when kind === "separator" (default "vertical") */
  orientation?: SeparatorOrientation;
};

export type LabBlueprint = {
  id: string;
  name: string;
  mode: "canvas" | "grid" | "floorplan";
  rows: number;
  cols: number;
  /** Canvas world width in px (default 1200) */
  canvasWidth?: number;
  /** Canvas world height in px (default 800) */
  canvasHeight?: number;
  /** Snap grid step in px (default 20) */
  gridSize?: number;
  /** Whether seats in this lab hold teams or individual students (default "team") */
  occupancyMode?: LabOccupancyMode;
  /** Optional default prefix for newly placed PCs in this lab (e.g. "301-", "PC-") */
  seatPrefix?: string;
  /** Optional per-lab default PC station width in px (64..320, default 100) */
  defaultSeatWidth?: number;
  /** Optional per-lab default PC station height in px (48..240, default 72) */
  defaultSeatHeight?: number;
  /** Optional per-lab default desk width in px (40..480, default 120) */
  defaultDeskWidth?: number;
  /** Optional per-lab default desk height in px (24..320, default 60) */
  defaultDeskHeight?: number;
  /** Optional per-lab default gap between PCs when stamping a row (0..160, default 20) */
  rowStampGap?: number;
  /** Validated safe data:image/(png|jpeg|webp);base64,... URL for optional background floor plan */
  floorPlanDataUrl: string | null;
  seats: BlueprintSeat[];
};

export const MAX_BLUEPRINT_LABS = 20;
export const MAX_GRID_DIM = 20;
export const MAX_SEATS_PER_LAB = 400;
export const MAX_SEAT_CHAIRS = 6;
export const DEFAULT_CANVAS_WIDTH = 1200;
export const DEFAULT_CANVAS_HEIGHT = 800;
export const DEFAULT_CANVAS_GRID = 20;
export const MIN_CANVAS_WIDTH = 400;
export const MAX_CANVAS_WIDTH = 3600;
export const MIN_CANVAS_HEIGHT = 300;
export const MAX_CANVAS_HEIGHT = 2400;
export const MIN_SEAT_WIDTH = 64;
export const MAX_DEFAULT_SEAT_WIDTH = 320;
export const MIN_SEAT_HEIGHT = 48;
export const MAX_DEFAULT_SEAT_HEIGHT = 240;
export const MIN_DESK_WIDTH = 40;
export const MAX_DEFAULT_DESK_WIDTH = 480;
export const MIN_DESK_HEIGHT = 24;
export const MAX_DEFAULT_DESK_HEIGHT = 320;
export const DEFAULT_ROW_STAMP_GAP = 20;
export const MAX_ROW_STAMP_GAP = 160;
export const MAX_FLOORPLAN_DATA_URL_CHARS = 450_000; // ~330 KB raw image after base64
export const MAX_TOTAL_BLUEPRINTS_CHARS = 2_500_000; // 2.5 MB total KV row cap

export const ROOM_SIZE_PRESETS = [
  { id: "compact", label: "Compact Lab", width: 900, height: 600 },
  { id: "standard", label: "Standard Lab", width: 1200, height: 800 },
  { id: "wide", label: "Wide Lab", width: 1600, height: 800 },
  { id: "hall", label: "Large Hall", width: 2000, height: 1200 },
] as const;

export const SEAT_SIZE_PRESETS = [
  { id: "compact", label: "Compact", w: 80, h: 56 },
  { id: "standard", label: "Standard", w: 100, h: 72 },
  { id: "wide", label: "Wide Trio", w: 140, h: 80 },
] as const;

export function getLabDefaultSeatSize(
  lab: Pick<LabBlueprint, "defaultSeatWidth" | "defaultSeatHeight">,
): { w: number; h: number } {
  const w =
    typeof lab.defaultSeatWidth === "number" && Number.isFinite(lab.defaultSeatWidth)
      ? Math.max(MIN_SEAT_WIDTH, Math.min(MAX_DEFAULT_SEAT_WIDTH, Math.round(lab.defaultSeatWidth)))
      : 100;
  const h =
    typeof lab.defaultSeatHeight === "number" && Number.isFinite(lab.defaultSeatHeight)
      ? Math.max(MIN_SEAT_HEIGHT, Math.min(MAX_DEFAULT_SEAT_HEIGHT, Math.round(lab.defaultSeatHeight)))
      : 72;
  return { w, h };
}

export function getLabDefaultDeskSize(
  lab: Pick<LabBlueprint, "defaultDeskWidth" | "defaultDeskHeight">,
): { w: number; h: number } {
  const w =
    typeof lab.defaultDeskWidth === "number" && Number.isFinite(lab.defaultDeskWidth)
      ? Math.max(MIN_DESK_WIDTH, Math.min(MAX_DEFAULT_DESK_WIDTH, Math.round(lab.defaultDeskWidth)))
      : 120;
  const h =
    typeof lab.defaultDeskHeight === "number" && Number.isFinite(lab.defaultDeskHeight)
      ? Math.max(MIN_DESK_HEIGHT, Math.min(MAX_DEFAULT_DESK_HEIGHT, Math.round(lab.defaultDeskHeight)))
      : 60;
  return { w, h };
}

export function getLabRowStampGap(lab: Pick<LabBlueprint, "rowStampGap">): number {
  if (typeof lab.rowStampGap !== "number" || !Number.isFinite(lab.rowStampGap)) {
    return DEFAULT_ROW_STAMP_GAP;
  }
  return Math.max(0, Math.min(MAX_ROW_STAMP_GAP, Math.round(lab.rowStampGap)));
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function labBlueprintsKvKey(contestId: string): string {
  return `icpc:lab-blueprints:${contestId}`;
}

export function normalizeSeatKey(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function isSafeFloorPlanDataUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  if (url.length > MAX_FLOORPLAN_DATA_URL_CHARS) return false;
  return SAFE_DATA_IMAGE_RE.test(url);
}

/** Return the clamped chair/seat count for a PC station (0 for non-PC items). */
export function getSeatChairCount(seat: BlueprintSeat): number {
  if (seat.kind !== "seat") return 0;
  const raw = Number(seat.seatCount);
  if (!Number.isFinite(raw) || raw < 1) return 1;
  return Math.max(1, Math.min(MAX_SEAT_CHAIRS, Math.round(raw)));
}

/** Return only seats currently visible/active in the lab (clips out-of-bounds grid seats). */
export function getActiveBlueprintSeats(lab: LabBlueprint): BlueprintSeat[] {
  if (lab.mode !== "grid") return lab.seats;
  return lab.seats.filter(
    (s) => s.row >= 0 && s.row < lab.rows && s.col >= 0 && s.col < lab.cols,
  );
}

export type LabBlueprintSummary = {
  activePcs: number;
  blockedPcs: number;
  totalChairs: number;
  desks: number;
  separators: number;
  landmarks: number;
};

/** Summarize active PCs, blocked/buffer PCs, total chairs, desks, separators, and landmarks in a lab. */
export function summarizeLabBlueprint(lab: LabBlueprint): LabBlueprintSummary {
  const active = getActiveBlueprintSeats(lab);
  let activePcs = 0;
  let blockedPcs = 0;
  let totalChairs = 0;
  let desks = 0;
  let separators = 0;
  let landmarks = 0;
  for (const item of active) {
    if (item.kind === "seat") {
      if (item.blocked) {
        blockedPcs++;
      } else {
        activePcs++;
        totalChairs += getSeatChairCount(item);
      }
    } else if (item.kind === "desk") {
      desks++;
    } else if (item.kind === "separator") {
      separators++;
    } else if (item.kind === "landmark") {
      landmarks++;
    }
  }
  return { activePcs, blockedPcs, totalChairs, desks, separators, landmarks };
}

function parsePct(value: unknown, fallback = 50): number {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

function parseSeatKind(value: unknown): BlueprintSeatKind {
  if (value === "landmark" || value === "desk" || value === "separator") return value;
  return "seat";
}

function parseSeatCount(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(1, Math.min(MAX_SEAT_CHAIRS, Math.round(n)));
}

function gridCellPct(index: number, count: number): number {
  return Math.round(((index + 0.5) / Math.max(1, count)) * 1000) / 10;
}

/** Generate a clean row×col grid of physical seats with proportional xPct/yPct coordinates. */
export function generateGridSeats(
  rows: number,
  cols: number,
  prefix = "PC-",
  seatCount?: number,
): BlueprintSeat[] {
  const rCount = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(rows)));
  const cCount = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(cols)));
  const normalizedChairs = parseSeatCount(seatCount);
  const seats: BlueprintSeat[] = [];
  let num = 1;
  for (let r = 0; r < rCount; r++) {
    for (let c = 0; c < cCount; c++) {
      const label = prefix ? `${prefix}${String(num).padStart(2, "0")}` : `R${r + 1}-C${c + 1}`;
      seats.push({
        id: `s-${r}-${c}-${num}`,
        label,
        kind: "seat",
        row: r,
        col: c,
        xPct: gridCellPct(c, cCount),
        yPct: gridCellPct(r, rCount),
        ...(normalizedChairs !== undefined ? { seatCount: normalizedChairs } : {}),
      });
      num++;
    }
  }
  return seats;
}

/**
 * Extract a compact lab code/number from a lab name for composite seat numbering:
 * e.g. "Lab 301" -> "301", "Room B12" -> "B12", "Hall A" -> "A", "301" -> "301".
 */
export function extractLabCode(labName: string | null | undefined): string {
  const clean = (labName ?? "").trim();
  if (!clean) return "LAB";
  // Strip common room prefixes like "Lab", "Room", "Hall", "Floor", "Wing"
  const stripped = clean.replace(/^(?:lab|laboratory|room|hall|auditorium|computer\s+lab)\s*[-:#]?\s*/i, "").trim();
  const candidate = stripped || clean;
  const compact = candidate.replace(/\s+/g, "-").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12);
  return compact || "LAB";
}

/** Generate the next collision-free seat label using the lab's prefix (defaults to "PC-"). */
export function nextUniqueSeatLabel(seats: readonly BlueprintSeat[], prefix = "PC-"): string {
  const cleanPrefix = prefix.trim().slice(0, 16) || "PC-";
  const used = new Set(
    seats.filter((s) => s.kind === "seat").map((s) => normalizeSeatKey(s.label)),
  );
  let n = 1;
  while (used.has(normalizeSeatKey(`${cleanPrefix}${String(n).padStart(2, "0")}`))) n++;
  return `${cleanPrefix}${String(n).padStart(2, "0")}`.slice(0, 32);
}

export type SeatNumberingScheme = "pc" | "lab-num" | "lab-row-col" | "row-col" | "custom";
export type SeatNumberingDirection = "row-ltr" | "row-rtl" | "col-ttb" | "snake";

export type RenumberLabSeatsOptions = {
  scheme: SeatNumberingScheme;
  direction?: SeatNumberingDirection;
  customPrefix?: string;
  skipBlocked?: boolean;
  startAt?: number;
  /** Optional subset of seat IDs to renumber (preserves all other seat labels). */
  onlySeatIds?: ReadonlySet<string>;
};

function rowIndexToLetters(row: number): string {
  let n = Math.max(0, Math.floor(row));
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/**
 * Renumber all (or selected) PC seats in a lab blueprint according to a composite numbering scheme
 * (e.g. `301-01`, `301-A01`, `A01`, `PC-01`, or custom prefix) and traversal order.
 * Preserves seat IDs so saving cascades renames cleanly to already-seated teams.
 */
export function renumberLabSeats(
  lab: LabBlueprint,
  options: RenumberLabSeatsOptions,
): LabBlueprint {
  const direction = options.direction ?? "row-ltr";
  const skipBlocked = options.skipBlocked ?? true;
  const startAt = Math.max(1, Math.min(999, Math.round(options.startAt ?? 1)));
  const labCode = extractLabCode(lab.name);
  const subset = options.onlySeatIds && options.onlySeatIds.size > 0 ? options.onlySeatIds : null;

  let resolvedPrefix = "PC-";
  if (options.scheme === "lab-num") {
    resolvedPrefix = `${labCode}-`;
  } else if (options.scheme === "lab-row-col") {
    resolvedPrefix = `${labCode}-`;
  } else if (options.scheme === "row-col") {
    resolvedPrefix = "";
  } else if (options.scheme === "custom") {
    const clean = (options.customPrefix ?? "").trim().slice(0, 16);
    resolvedPrefix = clean || `${labCode}-`;
  }

  const allPcSeats = lab.seats.filter((s) => s.kind === "seat");
  const pcSeats = subset ? allPcSeats.filter((s) => subset.has(s.id)) : allPcSeats;
  if (pcSeats.length === 0) {
    return { ...lab, seatPrefix: resolvedPrefix || "PC-" };
  }

  // Sort PCs by physical layout direction
  const sortedPcs = [...pcSeats].sort((a, b) => {
    if (lab.mode === "canvas") {
      const ax = a.x ?? (a.xPct / 100) * (lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH);
      const ay = a.y ?? (a.yPct / 100) * (lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT);
      const bx = b.x ?? (b.xPct / 100) * (lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH);
      const by = b.y ?? (b.yPct / 100) * (lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT);
      if (direction === "col-ttb") {
        const colBandA = Math.floor(ax / 60);
        const colBandB = Math.floor(bx / 60);
        return colBandA !== colBandB ? colBandA - colBandB : ay - by;
      }
      const bandA = Math.floor(ay / 48);
      const bandB = Math.floor(by / 48);
      if (bandA !== bandB) return bandA - bandB;
      if (direction === "row-rtl") return bx - ax;
      if (direction === "snake") return bandA % 2 === 1 ? bx - ax : ax - bx;
      return ax - bx;
    }

    if (lab.mode === "floorplan") {
      const bandA = Math.floor(a.yPct / 6);
      const bandB = Math.floor(b.yPct / 6);
      if (direction === "col-ttb") {
        const colBandA = Math.floor(a.xPct / 6);
        const colBandB = Math.floor(b.xPct / 6);
        return colBandA !== colBandB ? colBandA - colBandB : a.yPct - b.yPct;
      }
      if (bandA !== bandB) return bandA - bandB;
      if (direction === "row-rtl") return b.xPct - a.xPct;
      if (direction === "snake") return bandA % 2 === 1 ? b.xPct - a.xPct : a.xPct - b.xPct;
      return a.xPct - b.xPct;
    }

    if (direction === "col-ttb") {
      return a.col !== b.col ? a.col - b.col : a.row - b.row;
    }
    if (a.row !== b.row) return a.row - b.row;
    if (direction === "row-rtl") return b.col - a.col;
    if (direction === "snake") return a.row % 2 === 1 ? b.col - a.col : a.col - b.col;
    return a.col - b.col;
  });

  const activeTargets = skipBlocked ? sortedPcs.filter((s) => !s.blocked) : sortedPcs;
  const blockedTargets = skipBlocked ? sortedPcs.filter((s) => s.blocked) : [];

  const padWidth = activeTargets.length + startAt - 1 >= 100 ? 3 : 2;
  const newLabelById = new Map<string, string>();
  const usedNorm = new Set<string>();
  // Reserve labels of unselected seats when renumbering a subset
  if (subset) {
    for (const s of allPcSeats) {
      if (!subset.has(s.id)) usedNorm.add(normalizeSeatKey(s.label));
    }
  }

  const claimUnique = (candidate: string): string => {
    const trimmed = candidate.trim().slice(0, 32) || "PC-01";
    if (!usedNorm.has(normalizeSeatKey(trimmed))) {
      usedNorm.add(normalizeSeatKey(trimmed));
      return trimmed;
    }
    let suffix = 2;
    while (true) {
      const alt = `${trimmed.slice(0, 28)}-${suffix}`;
      if (!usedNorm.has(normalizeSeatKey(alt))) {
        usedNorm.add(normalizeSeatKey(alt));
        return alt;
      }
      suffix++;
    }
  };

  if (options.scheme === "lab-row-col" || options.scheme === "row-col") {
    // Compress distinct row bands to 0, 1, 2... so canvas labs always start at row A
    const bandIndexMap = new Map<number, number>();
    const rowCounters = new Map<number, number>();
    for (const s of activeTargets) {
      const rawBand =
        lab.mode === "grid"
          ? s.row
          : lab.mode === "canvas"
            ? Math.floor((s.y ?? (s.yPct / 100) * (lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT)) / 60)
            : Math.floor(s.yPct / 10);
      let rKey = bandIndexMap.get(rawBand);
      if (rKey === undefined) {
        rKey = lab.mode === "grid" ? rawBand : bandIndexMap.size;
        bandIndexMap.set(rawBand, rKey);
      }
      const countInRow = (rowCounters.get(rKey) ?? 0) + 1;
      rowCounters.set(rKey, countInRow);
      const rowLetters = rowIndexToLetters(rKey);
      const seatPart = `${rowLetters}${String(countInRow).padStart(2, "0")}`;
      const raw = options.scheme === "lab-row-col" ? `${labCode}-${seatPart}` : seatPart;
      newLabelById.set(s.id, claimUnique(raw));
    }
  } else {
    let num = startAt;
    for (const s of activeTargets) {
      const raw = `${resolvedPrefix}${String(num).padStart(padWidth, "0")}`;
      newLabelById.set(s.id, claimUnique(raw));
      num++;
    }
  }

  let bufNum = 1;
  for (const s of blockedTargets) {
    const raw = `BUF-${String(bufNum).padStart(2, "0")}`;
    newLabelById.set(s.id, claimUnique(raw));
    bufNum++;
  }

  return {
    ...lab,
    seatPrefix: resolvedPrefix || "PC-",
    seats: lab.seats.map((s) => {
      const next = newLabelById.get(s.id);
      return next ? { ...s, label: next } : s;
    }),
  };
}

export type LabLayoutPreset = "standard" | "aisle-dividers" | "checkerboard" | "team-pods";

/**
 * Generate a preset grid layout:
 * - "standard": full row×col grid of PCs
 * - "checkerboard": alternating active & buffer/blocked PCs so nobody sits side-by-side
 * - "aisle-dividers": center walkway aisle with privacy separators between PCs
 * - "team-pods": 3-chair team PCs with 1–2 adjacent buffer PCs in each row so 1–3 person teams always sit together
 */
export function generatePresetGridSeats(
  rows: number,
  cols: number,
  preset: LabLayoutPreset,
  seatCount?: number,
  prefix = "PC-",
): BlueprintSeat[] {
  const rCount = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(rows)));
  const cCount = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(cols)));
  const normalizedChairs = parseSeatCount(seatCount);
  const cleanPrefix = prefix.trim().slice(0, 16) || "PC-";

  if (preset === "standard") {
    return generateGridSeats(rCount, cCount, cleanPrefix, normalizedChairs);
  }

  if (preset === "checkerboard") {
    const seats = generateGridSeats(rCount, cCount, cleanPrefix, normalizedChairs);
    return seats.map((s) => ((s.row + s.col) % 2 === 1 ? { ...s, blocked: true } : s));
  }

  if (preset === "team-pods") {
    // Each 3-person team pod gets 1 active PC (default 3 chairs) + adjacent buffer PC(s) for side-by-side teammates
    const stride = cCount >= 4 ? 3 : 2;
    const podChairs = Math.max(3, normalizedChairs ?? 3);
    const seats: BlueprintSeat[] = [];
    let pcNum = 1;
    let bufNum = 1;
    for (let r = 0; r < rCount; r++) {
      for (let c = 0; c < cCount; c++) {
        const isPodPc = c % stride === 0;
        if (isPodPc) {
          seats.push({
            id: `s-${r}-${c}-${pcNum}`,
            label: `${cleanPrefix}${String(pcNum).padStart(2, "0")}`.slice(0, 32),
            kind: "seat",
            row: r,
            col: c,
            xPct: gridCellPct(c, cCount),
            yPct: gridCellPct(r, rCount),
            seatCount: Math.min(MAX_SEAT_CHAIRS, podChairs),
          });
          pcNum++;
        } else {
          seats.push({
            id: `buf-${r}-${c}-${bufNum}`,
            label: `BUF-${String(bufNum).padStart(2, "0")}`,
            kind: "seat",
            row: r,
            col: c,
            xPct: gridCellPct(c, cCount),
            yPct: gridCellPct(r, rCount),
            seatCount: 1,
            blocked: true,
          });
          bufNum++;
        }
      }
    }
    return seats;
  }

  // "aisle-dividers": center aisle column (when cols >= 3) + vertical dividers between PCs on wider sides
  const aisleCol = cCount >= 3 ? Math.floor(cCount / 2) : -1;
  const seats: BlueprintSeat[] = [];
  let pcNum = 1;
  let divNum = 1;

  for (let r = 0; r < rCount; r++) {
    for (let c = 0; c < cCount; c++) {
      if (c === aisleCol) continue; // open walkway aisle
      const sideStart = aisleCol >= 0 && c > aisleCol ? aisleCol + 1 : 0;
      const sideWidth =
        aisleCol >= 0 ? (c > aisleCol ? cCount - aisleCol - 1 : aisleCol) : cCount;
      const sideOffset = c - sideStart;
      const isSeparator = sideWidth >= 3 && sideOffset % 2 === 1 && sideOffset < sideWidth - 1;

      if (isSeparator) {
        seats.push({
          id: `sep-${r}-${c}-${divNum}`,
          label: "Divider",
          kind: "separator",
          orientation: "vertical",
          row: r,
          col: c,
          xPct: gridCellPct(c, cCount),
          yPct: gridCellPct(r, rCount),
        });
        divNum++;
      } else {
        seats.push({
          id: `s-${r}-${c}-${pcNum}`,
          label: `${cleanPrefix}${String(pcNum).padStart(2, "0")}`.slice(0, 32),
          kind: "seat",
          row: r,
          col: c,
          xPct: gridCellPct(c, cCount),
          yPct: gridCellPct(r, rCount),
          ...(normalizedChairs !== undefined ? { seatCount: normalizedChairs } : {}),
        });
        pcNum++;
      }
    }
  }
  return seats;
}

/**
 * Move an item in grid mode to (targetRow, targetCol).
 * If another item occupies the target cell, swaps their positions cleanly.
 */
export function moveOrSwapGridSeat(
  seats: readonly BlueprintSeat[],
  sourceId: string,
  targetRow: number,
  targetCol: number,
  rows: number,
  cols: number,
): BlueprintSeat[] {
  if (
    !Number.isInteger(targetRow) ||
    !Number.isInteger(targetCol) ||
    targetRow < 0 ||
    targetRow >= rows ||
    targetCol < 0 ||
    targetCol >= cols
  ) {
    return [...seats];
  }
  const source = seats.find((s) => s.id === sourceId);
  if (!source) return [...seats];
  if (source.row === targetRow && source.col === targetCol) return [...seats];

  const occupant = seats.find(
    (s) => s.id !== sourceId && s.row === targetRow && s.col === targetCol,
  );

  return seats.map((s) => {
    if (s.id === sourceId) {
      return {
        ...s,
        row: targetRow,
        col: targetCol,
        xPct: gridCellPct(targetCol, cols),
        yPct: gridCellPct(targetRow, rows),
      };
    }
    if (occupant && s.id === occupant.id) {
      return {
        ...s,
        row: source.row,
        col: source.col,
        xPct: gridCellPct(source.col, cols),
        yPct: gridCellPct(source.row, rows),
      };
    }
    return s;
  });
}

/** Move an item in freeform / floor-plan mode to clamped percentage coordinates. */
export function moveFreeformSeat(
  seats: readonly BlueprintSeat[],
  sourceId: string,
  xPct: number,
  yPct: number,
): BlueprintSeat[] {
  if (!Number.isFinite(xPct) || !Number.isFinite(yPct)) return [...seats];
  const clampedX = Math.max(2, Math.min(98, Math.round(xPct * 10) / 10));
  const clampedY = Math.max(2, Math.min(98, Math.round(yPct * 10) / 10));
  return seats.map((s) => (s.id === sourceId ? { ...s, xPct: clampedX, yPct: clampedY } : s));
}

// ---------------------------------------------------------------------------
// 2D Interactive Canvas Geometry & Layout Helpers
// ---------------------------------------------------------------------------

export function snapToCanvasGrid(value: number, gridSize = DEFAULT_CANVAS_GRID): number {
  const step = Math.max(1, Math.round(gridSize));
  return Math.round(value / step) * step;
}

export function defaultCanvasItemSize(
  kind: BlueprintSeatKind,
  orientation?: SeparatorOrientation,
  landmarkType?: LandmarkType,
): { w: number; h: number } {
  if (kind === "seat") return { w: 100, h: 72 };
  if (kind === "desk") return { w: 120, h: 60 };
  if (kind === "separator") {
    return orientation === "horizontal" ? { w: 140, h: 20 } : { w: 20, h: 120 };
  }
  switch (landmarkType) {
    case "board":
      return { w: 220, h: 36 };
    case "door":
      return { w: 80, h: 36 };
    case "pillar":
      return { w: 60, h: 60 };
    case "wall":
      return { w: 200, h: 24 };
    case "proctor":
      return { w: 140, h: 64 };
    case "zone":
    default:
      return { w: 140, h: 44 };
  }
}

export function inferLandmarkType(seat: Pick<BlueprintSeat, "kind" | "label" | "landmarkType">): LandmarkType {
  if (seat.landmarkType) return seat.landmarkType;
  const lower = seat.label.toLowerCase();
  if (lower.includes("door") || lower.includes("exit") || lower.includes("entrance")) return "door";
  if (lower.includes("board") || lower.includes("screen") || lower.includes("proj") || lower.includes("front")) return "board";
  if (lower.includes("pillar") || lower.includes("column") || lower.includes("post")) return "pillar";
  if (lower.includes("wall") || lower.includes("partition")) return "wall";
  if (lower.includes("proctor") || lower.includes("judge") || lower.includes("staff") || lower.includes("podium")) return "proctor";
  return "zone";
}

function syncItemPct(
  seat: BlueprintSeat,
  canvasWidth: number,
  canvasHeight: number,
): BlueprintSeat {
  const dims = defaultCanvasItemSize(seat.kind, seat.orientation, seat.landmarkType);
  const w = seat.w ?? dims.w;
  const h = seat.h ?? dims.h;
  const x = seat.x ?? 0;
  const y = seat.y ?? 0;
  const xPct = Math.max(0, Math.min(100, Math.round(((x + w / 2) / Math.max(1, canvasWidth)) * 1000) / 10));
  const yPct = Math.max(0, Math.min(100, Math.round(((y + h / 2) / Math.max(1, canvasHeight)) * 1000) / 10));
  return { ...seat, x, y, w, h, xPct, yPct };
}

/**
 * Normalize any lab blueprint (including legacy "grid" and "floorplan" labs) into
 * explicit 2D canvas coordinates without losing IDs, labels, or seat metadata.
 */
export function ensureCanvasLab(lab: LabBlueprint): LabBlueprint {
  const gridSize = Math.max(10, Math.min(80, Math.round(lab.gridSize ?? DEFAULT_CANVAS_GRID)));
  const occupancyMode: LabOccupancyMode = lab.occupancyMode === "individual" ? "individual" : "team";

  if (lab.mode === "canvas") {
    const canvasWidth = Math.max(MIN_CANVAS_WIDTH, Math.min(MAX_CANVAS_WIDTH, Math.round(lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH)));
    const canvasHeight = Math.max(MIN_CANVAS_HEIGHT, Math.min(MAX_CANVAS_HEIGHT, Math.round(lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT)));
    const seats = lab.seats.map((s) => {
      const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
      const w = Math.max(20, Math.min(canvasWidth, s.w ?? dims.w));
      const h = Math.max(20, Math.min(canvasHeight, s.h ?? dims.h));
      const rawX = s.x ?? snapToCanvasGrid((s.xPct / 100) * canvasWidth - w / 2, gridSize);
      const rawY = s.y ?? snapToCanvasGrid((s.yPct / 100) * canvasHeight - h / 2, gridSize);
      const x = Math.max(0, Math.min(canvasWidth - w, Math.round(rawX)));
      const y = Math.max(0, Math.min(canvasHeight - h, Math.round(rawY)));
      return syncItemPct({ ...s, x, y, w, h }, canvasWidth, canvasHeight);
    });
    return { ...lab, mode: "canvas", canvasWidth, canvasHeight, gridSize, occupancyMode, seats };
  }

  if (lab.mode === "grid") {
    const active = getActiveBlueprintSeats(lab);
    const padX = 60;
    const padY = 80;
    const stepX = 120;
    const stepY = 100;
    const neededW = padX * 2 + Math.max(1, lab.cols) * stepX;
    const neededH = padY * 2 + Math.max(1, lab.rows) * stepY;
    const canvasWidth = Math.max(DEFAULT_CANVAS_WIDTH, Math.min(MAX_CANVAS_WIDTH, snapToCanvasGrid(neededW, gridSize)));
    const canvasHeight = Math.max(DEFAULT_CANVAS_HEIGHT, Math.min(MAX_CANVAS_HEIGHT, snapToCanvasGrid(neededH, gridSize)));
    const seats = active.map((s) => {
      const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
      const w = s.w ?? dims.w;
      const h = s.h ?? dims.h;
      const cellX = padX + s.col * stepX;
      const cellY = padY + s.row * stepY;
      const x = Math.max(0, Math.min(canvasWidth - w, snapToCanvasGrid(cellX + (stepX - w) / 2, gridSize)));
      const y = Math.max(0, Math.min(canvasHeight - h, snapToCanvasGrid(cellY + (stepY - h) / 2, gridSize)));
      return syncItemPct({ ...s, x, y, w, h }, canvasWidth, canvasHeight);
    });
    return { ...lab, mode: "canvas", canvasWidth, canvasHeight, gridSize, occupancyMode, seats };
  }

  // Legacy floorplan -> canvas
  const canvasWidth = Math.max(MIN_CANVAS_WIDTH, Math.min(MAX_CANVAS_WIDTH, Math.round(lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH)));
  const canvasHeight = Math.max(MIN_CANVAS_HEIGHT, Math.min(MAX_CANVAS_HEIGHT, Math.round(lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT)));
  const seats = lab.seats.map((s) => {
    const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
    const w = s.w ?? dims.w;
    const h = s.h ?? dims.h;
    const x = Math.max(0, Math.min(canvasWidth - w, Math.round((s.xPct / 100) * canvasWidth - w / 2)));
    const y = Math.max(0, Math.min(canvasHeight - h, Math.round((s.yPct / 100) * canvasHeight - h / 2)));
    return syncItemPct({ ...s, x, y, w, h }, canvasWidth, canvasHeight);
  });
  return { ...lab, mode: "canvas", canvasWidth, canvasHeight, gridSize, occupancyMode, seats };
}

/** Stamp a horizontal or vertical row of N PC seats onto the canvas with collision-free labels. */
export function createCanvasSeatRow(options: {
  existingSeats: readonly BlueprintSeat[];
  startX: number;
  startY: number;
  count: number;
  direction: "horizontal" | "vertical";
  canvasWidth: number;
  canvasHeight: number;
  gap?: number;
  seatWidth?: number;
  seatHeight?: number;
  prefix?: string;
  seatCount?: number;
  blocked?: boolean;
  rotation?: SeatRotation;
  idSeed?: string;
}): BlueprintSeat[] {
  const count = Math.max(1, Math.min(30, Math.round(options.count)));
  const baseDims = defaultCanvasItemSize("seat");
  const seatW =
    typeof options.seatWidth === "number" && Number.isFinite(options.seatWidth)
      ? Math.max(MIN_SEAT_WIDTH, Math.min(Math.min(MAX_DEFAULT_SEAT_WIDTH, options.canvasWidth), Math.round(options.seatWidth)))
      : baseDims.w;
  const seatH =
    typeof options.seatHeight === "number" && Number.isFinite(options.seatHeight)
      ? Math.max(MIN_SEAT_HEIGHT, Math.min(Math.min(MAX_DEFAULT_SEAT_HEIGHT, options.canvasHeight), Math.round(options.seatHeight)))
      : baseDims.h;
  const gap = Math.max(0, Math.min(MAX_ROW_STAMP_GAP, Math.round(options.gap ?? DEFAULT_ROW_STAMP_GAP)));
  const seed = options.idSeed ?? Date.now().toString(36);
  const working: BlueprintSeat[] = [...options.existingSeats];
  const created: BlueprintSeat[] = [];

  for (let i = 0; i < count; i++) {
    if (working.length >= MAX_SEATS_PER_LAB) break;
    const rawX = options.direction === "horizontal" ? options.startX + i * (seatW + gap) : options.startX;
    const rawY = options.direction === "vertical" ? options.startY + i * (seatH + gap) : options.startY;
    const x = Math.max(0, Math.min(options.canvasWidth - seatW, Math.round(rawX)));
    const y = Math.max(0, Math.min(options.canvasHeight - seatH, Math.round(rawY)));
    const label = nextUniqueSeatLabel(working, options.blocked ? "BUF-" : options.prefix ?? "PC-");
    const item = syncItemPct(
      {
        id: `s-${seed}-${i + 1}`,
        label,
        kind: "seat",
        row: 0,
        col: i,
        xPct: 50,
        yPct: 50,
        x,
        y,
        w: seatW,
        h: seatH,
        ...(options.rotation ? { rotation: options.rotation } : {}),
        ...(options.seatCount !== undefined ? { seatCount: options.seatCount } : {}),
        ...(options.blocked ? { blocked: true } : {}),
      },
      options.canvasWidth,
      options.canvasHeight,
    );
    working.push(item);
    created.push(item);
  }
  return created;
}

export type CanvasShapePreset = "l-shape" | "u-shape" | "islands";

/**
 * Generate non-rectangular weird-lab starter layouts directly in 2D canvas coordinates:
 * - "l-shape": L-shaped room with structural walls, board, door, and top + left seating wings
 * - "u-shape": U-shaped perimeter benches facing inward with board at front and door at back
 * - "islands": 4 collaborative 4-PC island clusters around shared desks
 */
export function generateCanvasShapePreset(
  shape: CanvasShapePreset,
  options?: { prefix?: string; seatCount?: number; canvasWidth?: number; canvasHeight?: number },
): BlueprintSeat[] {
  const canvasWidth = options?.canvasWidth ?? DEFAULT_CANVAS_WIDTH;
  const canvasHeight = options?.canvasHeight ?? DEFAULT_CANVAS_HEIGHT;
  const prefix = (options?.prefix ?? "PC-").trim().slice(0, 16) || "PC-";
  const seatCount = parseSeatCount(options?.seatCount) ?? 1;
  const out: BlueprintSeat[] = [];
  let seatIdx = 1;
  let objIdx = 1;

  const addSeat = (x: number, y: number, rotation?: SeatRotation) => {
    const dims = defaultCanvasItemSize("seat");
    const label = `${prefix}${String(seatIdx).padStart(2, "0")}`.slice(0, 32);
    out.push(
      syncItemPct(
        {
          id: `s-${shape}-${seatIdx}`,
          label,
          kind: "seat",
          row: 0,
          col: seatIdx - 1,
          xPct: 50,
          yPct: 50,
          x,
          y,
          w: dims.w,
          h: dims.h,
          ...(rotation ? { rotation } : {}),
          seatCount,
        },
        canvasWidth,
        canvasHeight,
      ),
    );
    seatIdx++;
  };

  const addLandmark = (
    landmarkType: LandmarkType,
    label: string,
    x: number,
    y: number,
    w?: number,
    h?: number,
  ) => {
    const dims = defaultCanvasItemSize("landmark", undefined, landmarkType);
    out.push(
      syncItemPct(
        {
          id: `lm-${shape}-${objIdx++}`,
          label,
          kind: "landmark",
          landmarkType,
          row: 0,
          col: 0,
          xPct: 50,
          yPct: 50,
          x,
          y,
          w: w ?? dims.w,
          h: h ?? dims.h,
        },
        canvasWidth,
        canvasHeight,
      ),
    );
  };

  const addDesk = (x: number, y: number, w: number, h: number) => {
    out.push(
      syncItemPct(
        {
          id: `d-${shape}-${objIdx++}`,
          label: "Table",
          kind: "desk",
          row: 0,
          col: 0,
          xPct: 50,
          yPct: 50,
          x,
          y,
          w,
          h,
        },
        canvasWidth,
        canvasHeight,
      ),
    );
  };

  if (shape === "l-shape") {
    addLandmark("board", "Board / Screen", 420, 20, 260, 36);
    addLandmark("door", "Door", 960, 20, 80, 36);
    // Inner cutout walls forming the L-shape
    addLandmark("wall", "Wall", 520, 340, 560, 24);
    addLandmark("wall", "Wall", 520, 360, 24, 380);
    // Top wing (2 rows × 7 seats)
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 7; c++) {
        addSeat(120 + c * 120, 100 + r * 100, 0);
      }
    }
    // Left lower wing (3 rows × 3 seats)
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        addSeat(120 + c * 120, 360 + r * 100, 0);
      }
    }
    return out;
  }

  if (shape === "u-shape") {
    addLandmark("board", "Board / Screen", 460, 20, 280, 36);
    addLandmark("proctor", "Proctor Desk", 520, 100, 160, 60);
    addLandmark("door", "Door", 560, 720, 80, 36);
    // Left arm facing right (90°)
    for (let i = 0; i < 5; i++) addSeat(120, 140 + i * 100, 90);
    // Right arm facing left (270°)
    for (let i = 0; i < 5; i++) addSeat(980, 140 + i * 100, 270);
    // Bottom crossbar facing front (0°)
    for (let i = 0; i < 5; i++) addSeat(260 + i * 140, 580, 0);
    return out;
  }

  // "islands": 4 collaborative 4-PC island clusters around shared desks
  addLandmark("board", "Board / Screen", 460, 20, 280, 36);
  addLandmark("door", "Door", 1040, 720, 80, 36);
  const origins = [
    { x: 140, y: 120 },
    { x: 640, y: 120 },
    { x: 140, y: 440 },
    { x: 640, y: 440 },
  ];
  for (const o of origins) {
    // Top pair facing down (180°), shared table in middle, bottom pair facing up (0°)
    addSeat(o.x, o.y, 180);
    addSeat(o.x + 140, o.y, 180);
    addDesk(o.x, o.y + 84, 240, 40);
    addSeat(o.x, o.y + 136, 0);
    addSeat(o.x + 140, o.y + 136, 0);
  }
  return out;
}

/** Move 1 or more selected items together by (dx, dy), clamped to canvas bounds. */
export function moveCanvasItems(
  seats: readonly BlueprintSeat[],
  itemIds: ReadonlySet<string>,
  dx: number,
  dy: number,
  bounds: { width: number; height: number },
  snapGrid?: number,
): BlueprintSeat[] {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || itemIds.size === 0) return [...seats];
  const selected = seats.filter((s) => itemIds.has(s.id));
  if (selected.length === 0) return [...seats];

  // Clamp group delta so the relative layout of multi-selected items never collapses at canvas edges
  let minAllowedDx = -Infinity;
  let maxAllowedDx = Infinity;
  let minAllowedDy = -Infinity;
  let maxAllowedDy = Infinity;
  for (const s of selected) {
    const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
    const x = s.x ?? 0;
    const y = s.y ?? 0;
    const w = s.w ?? dims.w;
    const h = s.h ?? dims.h;
    minAllowedDx = Math.max(minAllowedDx, -x);
    maxAllowedDx = Math.min(maxAllowedDx, bounds.width - w - x);
    minAllowedDy = Math.max(minAllowedDy, -y);
    maxAllowedDy = Math.min(maxAllowedDy, bounds.height - h - y);
  }

  let appliedDx = Math.max(minAllowedDx, Math.min(maxAllowedDx, dx));
  let appliedDy = Math.max(minAllowedDy, Math.min(maxAllowedDy, dy));
  if (snapGrid && snapGrid > 1) {
    appliedDx = snapToCanvasGrid(appliedDx, snapGrid);
    appliedDy = snapToCanvasGrid(appliedDy, snapGrid);
    appliedDx = Math.max(minAllowedDx, Math.min(maxAllowedDx, appliedDx));
    appliedDy = Math.max(minAllowedDy, Math.min(maxAllowedDy, appliedDy));
  }

  return seats.map((s) => {
    if (!itemIds.has(s.id)) return s;
    const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
    const w = s.w ?? dims.w;
    const h = s.h ?? dims.h;
    const nextX = Math.max(0, Math.min(bounds.width - w, Math.round((s.x ?? 0) + appliedDx)));
    const nextY = Math.max(0, Math.min(bounds.height - h, Math.round((s.y ?? 0) + appliedDy)));
    return syncItemPct({ ...s, x: nextX, y: nextY, w, h }, bounds.width, bounds.height);
  });
}

/** Normalize any degree angle into 0..359. */
export function normalizeRotation(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const mod = Math.round(deg) % 360;
  return mod < 0 ? mod + 360 : mod;
}

/** Resize a single canvas item (wall, desk, landmark, separator, etc.) clamped to safe bounds. */
export function resizeCanvasItem(
  seats: readonly BlueprintSeat[],
  itemId: string,
  width: number,
  height: number,
  bounds: { width: number; height: number },
  snapGrid?: number,
): BlueprintSeat[] {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return [...seats];
  return seats.map((s) => {
    if (s.id !== itemId) return s;
    const rawW = snapGrid && snapGrid > 1 ? snapToCanvasGrid(width, snapGrid) : Math.round(width);
    const rawH = snapGrid && snapGrid > 1 ? snapToCanvasGrid(height, snapGrid) : Math.round(height);
    const minW = s.kind === "seat" ? 64 : 20;
    const minH = s.kind === "seat" ? 48 : 20;
    const x = s.x ?? 0;
    const y = s.y ?? 0;
    const w = Math.max(minW, Math.min(bounds.width - x, Math.min(1200, rawW)));
    const h = Math.max(minH, Math.min(bounds.height - y, Math.min(1200, rawH)));
    return syncItemPct({ ...s, w, h }, bounds.width, bounds.height);
  });
}

/** Resize a single canvas item by updating both (x, y) and (w, h) — used by all 4 corner handles. */
export function resizeCanvasItemRect(
  seats: readonly BlueprintSeat[],
  itemId: string,
  rect: { x: number; y: number; w: number; h: number },
  bounds: { width: number; height: number },
  snapGrid?: number,
): BlueprintSeat[] {
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.w) ||
    !Number.isFinite(rect.h)
  ) {
    return [...seats];
  }
  return seats.map((s) => {
    if (s.id !== itemId) return s;
    const minW = s.kind === "seat" ? 64 : 20;
    const minH = s.kind === "seat" ? 48 : 20;
    const rawX = snapGrid && snapGrid > 1 ? snapToCanvasGrid(rect.x, snapGrid) : Math.round(rect.x);
    const rawY = snapGrid && snapGrid > 1 ? snapToCanvasGrid(rect.y, snapGrid) : Math.round(rect.y);
    const rawW = snapGrid && snapGrid > 1 ? snapToCanvasGrid(rect.w, snapGrid) : Math.round(rect.w);
    const rawH = snapGrid && snapGrid > 1 ? snapToCanvasGrid(rect.h, snapGrid) : Math.round(rect.h);
    const x = Math.max(0, Math.min(bounds.width - minW, rawX));
    const y = Math.max(0, Math.min(bounds.height - minH, rawY));
    const w = Math.max(minW, Math.min(bounds.width - x, Math.min(1200, rawW)));
    const h = Math.max(minH, Math.min(bounds.height - y, Math.min(1200, rawH)));
    return syncItemPct({ ...s, x, y, w, h }, bounds.width, bounds.height);
  });
}

export type CanvasAlignAxis =
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "center-x"
  | "center-y"
  | "distribute-x"
  | "distribute-y";

/** Align or evenly distribute 2+ selected canvas items. */
export function alignCanvasItems(
  seats: readonly BlueprintSeat[],
  itemIds: ReadonlySet<string>,
  axis: CanvasAlignAxis,
  bounds: { width: number; height: number },
): BlueprintSeat[] {
  const selected = seats.filter((s) => itemIds.has(s.id));
  if (selected.length < 2) return [...seats];

  const getBox = (s: BlueprintSeat) => {
    const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
    return { id: s.id, x: s.x ?? 0, y: s.y ?? 0, w: s.w ?? dims.w, h: s.h ?? dims.h };
  };
  const boxes = selected.map(getBox);
  const posById = new Map<string, { x: number; y: number }>();

  if (axis === "left") {
    const minX = Math.min(...boxes.map((b) => b.x));
    for (const b of boxes) posById.set(b.id, { x: minX, y: b.y });
  } else if (axis === "right") {
    const maxRight = Math.max(...boxes.map((b) => b.x + b.w));
    for (const b of boxes) posById.set(b.id, { x: Math.max(0, maxRight - b.w), y: b.y });
  } else if (axis === "top") {
    const minY = Math.min(...boxes.map((b) => b.y));
    for (const b of boxes) posById.set(b.id, { x: b.x, y: minY });
  } else if (axis === "bottom") {
    const maxBottom = Math.max(...boxes.map((b) => b.y + b.h));
    for (const b of boxes) posById.set(b.id, { x: b.x, y: Math.max(0, maxBottom - b.h) });
  } else if (axis === "center-x") {
    const avgCx = boxes.reduce((acc, b) => acc + b.x + b.w / 2, 0) / boxes.length;
    for (const b of boxes) {
      posById.set(b.id, { x: Math.max(0, Math.min(bounds.width - b.w, Math.round(avgCx - b.w / 2))), y: b.y });
    }
  } else if (axis === "center-y") {
    const avgCy = boxes.reduce((acc, b) => acc + b.y + b.h / 2, 0) / boxes.length;
    for (const b of boxes) {
      posById.set(b.id, { x: b.x, y: Math.max(0, Math.min(bounds.height - b.h, Math.round(avgCy - b.h / 2))) });
    }
  } else if (axis === "distribute-x" && boxes.length >= 3) {
    const sorted = [...boxes].sort((a, b) => a.x - b.x);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalW = sorted.reduce((acc, b) => acc + b.w, 0);
    const span = last.x + last.w - first.x;
    const gap = (span - totalW) / (sorted.length - 1);
    let cursor = first.x;
    for (const b of sorted) {
      posById.set(b.id, { x: Math.max(0, Math.min(bounds.width - b.w, Math.round(cursor))), y: b.y });
      cursor += b.w + gap;
    }
  } else if (axis === "distribute-y" && boxes.length >= 3) {
    const sorted = [...boxes].sort((a, b) => a.y - b.y);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalH = sorted.reduce((acc, b) => acc + b.h, 0);
    const span = last.y + last.h - first.y;
    const gap = (span - totalH) / (sorted.length - 1);
    let cursor = first.y;
    for (const b of sorted) {
      posById.set(b.id, { x: b.x, y: Math.max(0, Math.min(bounds.height - b.h, Math.round(cursor))) });
      cursor += b.h + gap;
    }
  }

  return seats.map((s) => {
    const next = posById.get(s.id);
    if (!next) return s;
    return syncItemPct({ ...s, x: next.x, y: next.y }, bounds.width, bounds.height);
  });
}

/** Duplicate 1 or more selected canvas items with fresh IDs and collision-free seat labels. */
export function duplicateCanvasItems(
  seats: readonly BlueprintSeat[],
  itemIds: ReadonlySet<string>,
  bounds: { width: number; height: number },
  offset = 40,
  seatPrefix?: string,
  idSeed?: string,
): { seats: BlueprintSeat[]; createdIds: string[] } {
  const selected = seats.filter((s) => itemIds.has(s.id));
  if (selected.length === 0) return { seats: [...seats], createdIds: [] };

  const seed = idSeed ?? Date.now().toString(36);
  const working: BlueprintSeat[] = [...seats];
  const createdIds: string[] = [];

  for (let i = 0; i < selected.length; i++) {
    if (working.length >= MAX_SEATS_PER_LAB) break;
    const src = selected[i];
    const dims = defaultCanvasItemSize(src.kind, src.orientation, src.landmarkType);
    const w = src.w ?? dims.w;
    const h = src.h ?? dims.h;
    const x = Math.max(0, Math.min(bounds.width - w, Math.round((src.x ?? 0) + offset)));
    const y = Math.max(0, Math.min(bounds.height - h, Math.round((src.y ?? 0) + offset)));
    const label =
      src.kind === "seat"
        ? nextUniqueSeatLabel(working, src.blocked ? "BUF-" : seatPrefix ?? "PC-")
        : src.label;
    const id = `${src.kind === "seat" ? "s" : "i"}-${seed}-${i + 1}`;
    const copy = syncItemPct({ ...src, id, label, x, y, w, h }, bounds.width, bounds.height);
    working.push(copy);
    createdIds.push(id);
  }

  return { seats: working, createdIds };
}

export type BatchCanvasItemPatch = {
  /** Uniform width in px to apply to selected items (clamped per kind & canvas bounds) */
  w?: number;
  /** Uniform height in px to apply to selected items (clamped per kind & canvas bounds) */
  h?: number;
  /** Reset each selected item to default dimensions for its kind (respecting lab seat/desk defaults) */
  resetToDefaults?: { seat: { w: number; h: number }; desk: { w: number; h: number } };
  /** Restrict size updates to a single item kind (e.g. "seat" when applying PC presets on mixed selections) */
  onlyKind?: BlueprintSeatKind;
  /** Apply physical chair count (1..MAX_SEAT_CHAIRS) to selected PC seats only */
  seatCount?: number;
  /** Apply buffer/blocked flag to selected PC seats only */
  blocked?: boolean;
};

/**
 * Apply batch size, chair count, or buffer/active updates to a set of selected items
 * in one undoable step, clamping resized boxes cleanly inside canvas bounds.
 * Returns the original array reference when no item actually changes.
 */
export function batchUpdateCanvasItems(
  seats: readonly BlueprintSeat[],
  itemIds: ReadonlySet<string>,
  patch: BatchCanvasItemPatch,
  bounds: { width: number; height: number },
): BlueprintSeat[] {
  if (itemIds.size === 0) return seats as BlueprintSeat[];
  const hasW = typeof patch.w === "number" && Number.isFinite(patch.w);
  const hasH = typeof patch.h === "number" && Number.isFinite(patch.h);
  const hasSizePatch = Boolean(patch.resetToDefaults) || hasW || hasH;
  const hasSeatCount = typeof patch.seatCount === "number" && Number.isFinite(patch.seatCount);
  const nextChairs = hasSeatCount
    ? Math.max(1, Math.min(MAX_SEAT_CHAIRS, Math.round(patch.seatCount!)))
    : undefined;
  const hasBlocked = typeof patch.blocked === "boolean";

  let changed = false;
  const next = seats.map((s) => {
    if (!itemIds.has(s.id)) return s;
    const applySizeToThis = hasSizePatch && (!patch.onlyKind || s.kind === patch.onlyKind);
    const applySeatPropsToThis = s.kind === "seat" && (nextChairs !== undefined || hasBlocked);
    if (!applySizeToThis && !applySeatPropsToThis) return s;

    let updated = s;
    if (applySizeToThis) {
      const baseDims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
      const minW = s.kind === "seat" ? MIN_SEAT_WIDTH : 20;
      const minH = s.kind === "seat" ? MIN_SEAT_HEIGHT : 20;
      const maxW = Math.min(1200, bounds.width);
      const maxH = Math.min(1200, bounds.height);

      let nextW = s.w ?? baseDims.w;
      let nextH = s.h ?? baseDims.h;
      if (patch.resetToDefaults) {
        if (s.kind === "seat") {
          nextW = patch.resetToDefaults.seat.w;
          nextH = patch.resetToDefaults.seat.h;
        } else if (s.kind === "desk") {
          nextW = patch.resetToDefaults.desk.w;
          nextH = patch.resetToDefaults.desk.h;
        } else {
          nextW = baseDims.w;
          nextH = baseDims.h;
        }
      } else {
        if (hasW) nextW = Math.round(patch.w!);
        if (hasH) nextH = Math.round(patch.h!);
      }

      const w = Math.max(minW, Math.min(maxW, nextW));
      const h = Math.max(minH, Math.min(maxH, nextH));
      const curX = Math.round(s.x ?? 0);
      const curY = Math.round(s.y ?? 0);
      // Shift x/y inward if expanding an item near the right or bottom wall
      const x = Math.max(0, Math.min(bounds.width - w, curX));
      const y = Math.max(0, Math.min(bounds.height - h, curY));

      if (x !== s.x || y !== s.y || w !== s.w || h !== s.h) {
        updated = syncItemPct({ ...updated, x, y, w, h }, bounds.width, bounds.height);
        changed = true;
      }
    }

    if (applySeatPropsToThis) {
      if (nextChairs !== undefined && updated.seatCount !== nextChairs) {
        updated = { ...updated, seatCount: nextChairs };
        changed = true;
      }
      if (hasBlocked) {
        const nextBlocked = patch.blocked ? true : undefined;
        if (updated.blocked !== nextBlocked) {
          updated = { ...updated, blocked: nextBlocked };
          changed = true;
        }
      }
    }

    return updated;
  });

  return changed ? next : (seats as BlueprintSeat[]);
}

/** Count how many canvas items extend beyond a proposed (width, height) room boundary. */
export function countItemsOutsideBounds(
  lab: LabBlueprint,
  nextWidth: number,
  nextHeight: number,
): number {
  let count = 0;
  for (const s of lab.seats) {
    const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
    const x = s.x ?? 0;
    const y = s.y ?? 0;
    const w = s.w ?? dims.w;
    const h = s.h ?? dims.h;
    if (x + w > nextWidth || y + h > nextHeight) count++;
  }
  return count;
}

/**
 * Trim or expand a canvas lab's dimensions tightly around its current items with uniform padding,
 * shifting items cleanly inside the fitted room while preserving all IDs and labels.
 */
export function fitCanvasToContent(lab: LabBlueprint, padding = 80): LabBlueprint {
  const canvasLab = ensureCanvasLab(lab);
  if (canvasLab.seats.length === 0) return canvasLab;

  const grid = canvasLab.gridSize ?? DEFAULT_CANVAS_GRID;
  const pad = Math.max(20, Math.min(240, snapToCanvasGrid(padding, grid)));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of canvasLab.seats) {
    const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
    const x = s.x ?? 0;
    const y = s.y ?? 0;
    const w = s.w ?? dims.w;
    const h = s.h ?? dims.h;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }

  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const nextWidth = Math.max(
    MIN_CANVAS_WIDTH,
    Math.min(MAX_CANVAS_WIDTH, snapToCanvasGrid(contentW + pad * 2, grid)),
  );
  const nextHeight = Math.max(
    MIN_CANVAS_HEIGHT,
    Math.min(MAX_CANVAS_HEIGHT, snapToCanvasGrid(contentH + pad * 2, grid)),
  );

  // Center content safely inside [0, nextWidth - contentW] so items near MAX_CANVAS_WIDTH/HEIGHT never crush into walls
  const maxOriginX = Math.max(0, nextWidth - contentW);
  const maxOriginY = Math.max(0, nextHeight - contentH);
  const targetOriginX = Math.max(0, Math.min(maxOriginX, snapToCanvasGrid((nextWidth - contentW) / 2, grid)));
  const targetOriginY = Math.max(0, Math.min(maxOriginY, snapToCanvasGrid((nextHeight - contentH) / 2, grid)));
  const shiftX = targetOriginX - minX;
  const shiftY = targetOriginY - minY;

  let anySeatChanged = false;
  const nextSeats = canvasLab.seats.map((s) => {
    const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
    const w = Math.min(nextWidth, s.w ?? dims.w);
    const h = Math.min(nextHeight, s.h ?? dims.h);
    const x = Math.max(0, Math.min(nextWidth - w, Math.round((s.x ?? 0) + shiftX)));
    const y = Math.max(0, Math.min(nextHeight - h, Math.round((s.y ?? 0) + shiftY)));
    if (x !== s.x || y !== s.y || w !== s.w || h !== s.h) {
      anySeatChanged = true;
    }
    return syncItemPct({ ...s, x, y, w, h }, nextWidth, nextHeight);
  });

  if (
    lab.mode === "canvas" &&
    nextWidth === canvasLab.canvasWidth &&
    nextHeight === canvasLab.canvasHeight &&
    !anySeatChanged
  ) {
    return lab;
  }

  return {
    ...canvasLab,
    canvasWidth: nextWidth,
    canvasHeight: nextHeight,
    seats: nextSeats,
  };
}

/**
 * Resolve any colliding or out-of-bounds `(row, col)` coordinates when switching a lab from
 * freeform/floorplan mode back to grid mode, placing each item in its nearest open cell.
 */
export function normalizeLabForGridMode(lab: LabBlueprint): LabBlueprint {
  let rows = Math.max(1, Math.min(MAX_GRID_DIM, lab.rows));
  let cols = Math.max(1, Math.min(MAX_GRID_DIM, lab.cols));
  while (rows * cols < lab.seats.length && (rows < MAX_GRID_DIM || cols < MAX_GRID_DIM)) {
    if (cols <= rows && cols < MAX_GRID_DIM) cols++;
    else if (rows < MAX_GRID_DIM) rows++;
    else break;
  }

  const occupied = new Set<string>();
  const nextSeats: BlueprintSeat[] = [];

  for (const s of lab.seats) {
    const inBounds = s.row >= 0 && s.row < rows && s.col >= 0 && s.col < cols;
    const desiredRow = inBounds
      ? s.row
      : Math.max(0, Math.min(rows - 1, Math.floor((s.yPct / 100) * rows)));
    const desiredCol = inBounds
      ? s.col
      : Math.max(0, Math.min(cols - 1, Math.floor((s.xPct / 100) * cols)));

    let chosenRow = desiredRow;
    let chosenCol = desiredCol;
    if (occupied.has(`${chosenRow}:${chosenCol}`)) {
      let bestDist = Infinity;
      let found = false;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (occupied.has(`${r}:${c}`)) continue;
          const dist = Math.abs(r - desiredRow) + Math.abs(c - desiredCol);
          if (dist < bestDist) {
            bestDist = dist;
            chosenRow = r;
            chosenCol = c;
            found = true;
          }
        }
      }
      if (!found) continue;
    }

    occupied.add(`${chosenRow}:${chosenCol}`);
    nextSeats.push({ ...s, row: chosenRow, col: chosenCol });
  }

  return { ...lab, mode: "grid", rows, cols, seats: nextSeats };
}

/**
 * Server-side guard: verify that a target (labName, seatLabel) is not a blocked buffer PC
 * or non-PC blueprint item (desk/separator/landmark). Unknown labs/seats remain allowed so
 * admins can still type freeform seat labels when no blueprint is configured.
 */
export function checkSeatAssignableInBlueprints(
  blueprints: readonly LabBlueprint[],
  labName: string,
  seatLabel: string,
): { ok: true } | { ok: false; error: string } {
  const normLab = normalizeSeatKey(labName);
  const lab = blueprints.find((b) => normalizeSeatKey(b.name) === normLab);
  if (!lab) return { ok: true };
  const normSeat = normalizeSeatKey(seatLabel);
  const active = getActiveBlueprintSeats(lab);
  const match = active.find((s) => normalizeSeatKey(s.label) === normSeat);
  if (!match) return { ok: true };
  if (match.kind !== "seat") {
    return { ok: false, error: `"${match.label}" in ${lab.name} is a ${match.kind}, not a PC seat.` };
  }
  if (match.blocked) {
    return {
      ok: false,
      error: `${match.label} in ${lab.name} is marked as a Buffer / Blocked PC. Unblock it first to seat a team.`,
    };
  }
  return { ok: true };
}

function parseRotation(value: unknown): SeatRotation | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  const norm = normalizeRotation(n);
  return norm === 0 ? undefined : norm;
}

function parseLandmarkType(value: unknown): LandmarkType | undefined {
  if (
    value === "door" ||
    value === "board" ||
    value === "pillar" ||
    value === "wall" ||
    value === "proctor" ||
    value === "zone"
  ) {
    return value;
  }
  return undefined;
}

/** Validate and sanitize an untrusted array of lab blueprints before storing in kv. */
export function validateLabBlueprints(
  input: unknown,
): { ok: true; blueprints: LabBlueprint[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) {
    return { ok: false, error: "Blueprints must be an array." };
  }
  if (input.length > MAX_BLUEPRINT_LABS) {
    return { ok: false, error: `Maximum ${MAX_BLUEPRINT_LABS} labs per contest.` };
  }

  const seenLabNames = new Set<string>();
  const seenLabIds = new Set<string>();
  const out: LabBlueprint[] = [];

  for (let i = 0; i < input.length; i++) {
    const raw = input[i];
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: `Invalid lab entry at index ${i}.` };
    }
    const obj = raw as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 60) : "";
    if (!name) return { ok: false, error: "Every lab blueprint must have a name." };
    const normName = normalizeSeatKey(name);
    if (seenLabNames.has(normName)) {
      return { ok: false, error: `Duplicate lab name "${name}".` };
    }
    seenLabNames.add(normName);

    let id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim().slice(0, 64)
        : `lab-${i + 1}`;
    if (seenLabIds.has(id)) id = `lab-${i + 1}-${seenLabIds.size + 1}`;
    seenLabIds.add(id);
    const mode: LabBlueprint["mode"] =
      obj.mode === "canvas" ? "canvas" : obj.mode === "floorplan" ? "floorplan" : "grid";
    const rows = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(Number(obj.rows) || 4)));
    const cols = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(Number(obj.cols) || 6)));
    const canvasWidth =
      obj.canvasWidth !== undefined && Number.isFinite(Number(obj.canvasWidth))
        ? Math.max(MIN_CANVAS_WIDTH, Math.min(MAX_CANVAS_WIDTH, Math.round(Number(obj.canvasWidth))))
        : undefined;
    const canvasHeight =
      obj.canvasHeight !== undefined && Number.isFinite(Number(obj.canvasHeight))
        ? Math.max(MIN_CANVAS_HEIGHT, Math.min(MAX_CANVAS_HEIGHT, Math.round(Number(obj.canvasHeight))))
        : undefined;
    const gridSize =
      obj.gridSize !== undefined && Number.isFinite(Number(obj.gridSize))
        ? Math.max(10, Math.min(80, Math.round(Number(obj.gridSize))))
        : undefined;
    const occupancyMode: LabOccupancyMode | undefined =
      obj.occupancyMode === "individual"
        ? "individual"
        : obj.occupancyMode === "team"
          ? "team"
          : undefined;
    const seatPrefix =
      typeof obj.seatPrefix === "string" && obj.seatPrefix.trim()
        ? obj.seatPrefix.trim().slice(0, 16)
        : undefined;
    const defaultSeatWidth =
      typeof obj.defaultSeatWidth === "number" && Number.isFinite(obj.defaultSeatWidth)
        ? Math.max(MIN_SEAT_WIDTH, Math.min(MAX_DEFAULT_SEAT_WIDTH, Math.round(obj.defaultSeatWidth)))
        : undefined;
    const defaultSeatHeight =
      typeof obj.defaultSeatHeight === "number" && Number.isFinite(obj.defaultSeatHeight)
        ? Math.max(MIN_SEAT_HEIGHT, Math.min(MAX_DEFAULT_SEAT_HEIGHT, Math.round(obj.defaultSeatHeight)))
        : undefined;
    const defaultDeskWidth =
      typeof obj.defaultDeskWidth === "number" && Number.isFinite(obj.defaultDeskWidth)
        ? Math.max(MIN_DESK_WIDTH, Math.min(MAX_DEFAULT_DESK_WIDTH, Math.round(obj.defaultDeskWidth)))
        : undefined;
    const defaultDeskHeight =
      typeof obj.defaultDeskHeight === "number" && Number.isFinite(obj.defaultDeskHeight)
        ? Math.max(MIN_DESK_HEIGHT, Math.min(MAX_DEFAULT_DESK_HEIGHT, Math.round(obj.defaultDeskHeight)))
        : undefined;
    const rowStampGap =
      typeof obj.rowStampGap === "number" && Number.isFinite(obj.rowStampGap)
        ? Math.max(0, Math.min(MAX_ROW_STAMP_GAP, Math.round(obj.rowStampGap)))
        : undefined;

    let floorPlanDataUrl: string | null = null;
    if (typeof obj.floorPlanDataUrl === "string" && obj.floorPlanDataUrl.length > 0) {
      if (!isSafeFloorPlanDataUrl(obj.floorPlanDataUrl)) {
        return {
          ok: false,
          error: `Floor plan image for "${name}" must be a PNG, JPEG, or WebP under 330 KB.`,
        };
      }
      floorPlanDataUrl = obj.floorPlanDataUrl;
    }

    const rawSeats = Array.isArray(obj.seats) ? obj.seats : [];
    if (rawSeats.length > MAX_SEATS_PER_LAB) {
      return {
        ok: false,
        error: `Lab "${name}" exceeds the ${MAX_SEATS_PER_LAB}-seat limit.`,
      };
    }

    const effectiveCanvasW = canvasWidth ?? DEFAULT_CANVAS_WIDTH;
    const effectiveCanvasH = canvasHeight ?? DEFAULT_CANVAS_HEIGHT;

    const seats: BlueprintSeat[] = [];
    const seenSeatLabels = new Set<string>();
    const seenSeatIds = new Set<string>();
    const seenGridCells = new Set<string>();
    for (let sIdx = 0; sIdx < rawSeats.length; sIdx++) {
      const sRaw = rawSeats[sIdx];
      if (!sRaw || typeof sRaw !== "object") continue;
      const s = sRaw as Record<string, unknown>;
      const kind = parseSeatKind(s.kind);
      const rawLabel = typeof s.label === "string" ? s.label.trim().slice(0, 32) : "";
      const label =
        rawLabel ||
        (kind === "separator" ? "Divider" : kind === "desk" ? "Desk" : kind === "landmark" ? "Zone" : "");
      if (!label) continue;
      const row = Math.max(0, Math.min(MAX_GRID_DIM - 1, Math.round(Number(s.row) || 0)));
      const col = Math.max(0, Math.min(MAX_GRID_DIM - 1, Math.round(Number(s.col) || 0)));
      if (mode === "grid") {
        if (row >= rows || col >= cols) continue;
        const cellKey = `${row}:${col}`;
        if (seenGridCells.has(cellKey)) {
          return {
            ok: false,
            error: `Duplicate grid cell (${row + 1}, ${col + 1}) in lab "${name}".`,
          };
        }
        seenGridCells.add(cellKey);
      }

      if (kind === "seat") {
        const normLabel = normalizeSeatKey(label);
        if (seenSeatLabels.has(normLabel)) {
          return { ok: false, error: `Duplicate seat label "${label}" in lab "${name}".` };
        }
        seenSeatLabels.add(normLabel);
      }

      const xPct = parsePct(s.xPct, 50);
      const yPct = parsePct(s.yPct, 50);
      const seatCount = kind === "seat" ? parseSeatCount(s.seatCount) : undefined;
      const blocked = kind === "seat" && s.blocked === true ? true : undefined;
      const orientation: SeparatorOrientation | undefined =
        kind === "separator"
          ? s.orientation === "horizontal"
            ? "horizontal"
            : "vertical"
          : undefined;
      const rotation = parseRotation(s.rotation);
      const landmarkType = kind === "landmark" ? parseLandmarkType(s.landmarkType) : undefined;

      const defaultDims = defaultCanvasItemSize(kind, orientation, landmarkType);
      const w =
        s.w !== undefined && Number.isFinite(Number(s.w))
          ? Math.max(20, Math.min(effectiveCanvasW, Math.min(1200, Math.round(Number(s.w)))))
          : undefined;
      const h =
        s.h !== undefined && Number.isFinite(Number(s.h))
          ? Math.max(20, Math.min(effectiveCanvasH, Math.min(1200, Math.round(Number(s.h)))))
          : undefined;
      const effW = w ?? defaultDims.w;
      const effH = h ?? defaultDims.h;
      const x =
        s.x !== undefined && Number.isFinite(Number(s.x))
          ? Math.max(0, Math.min(effectiveCanvasW - effW, Math.round(Number(s.x))))
          : undefined;
      const y =
        s.y !== undefined && Number.isFinite(Number(s.y))
          ? Math.max(0, Math.min(effectiveCanvasH - effH, Math.round(Number(s.y))))
          : undefined;

      let seatId =
        typeof s.id === "string" && s.id.trim()
          ? s.id.trim().slice(0, 64)
          : `seat-${sIdx + 1}`;
      if (seenSeatIds.has(seatId)) seatId = `seat-${sIdx + 1}-${seenSeatIds.size + 1}`;
      seenSeatIds.add(seatId);

      seats.push({
        id: seatId,
        label,
        kind,
        row,
        col,
        xPct,
        yPct,
        ...(x !== undefined ? { x } : {}),
        ...(y !== undefined ? { y } : {}),
        ...(w !== undefined ? { w } : {}),
        ...(h !== undefined ? { h } : {}),
        ...(rotation !== undefined ? { rotation } : {}),
        ...(landmarkType !== undefined ? { landmarkType } : {}),
        ...(seatCount !== undefined ? { seatCount } : {}),
        ...(blocked ? { blocked: true } : {}),
        ...(orientation ? { orientation } : {}),
      });
    }

    out.push({
      id,
      name,
      mode,
      rows,
      cols,
      ...(canvasWidth !== undefined ? { canvasWidth } : {}),
      ...(canvasHeight !== undefined ? { canvasHeight } : {}),
      ...(gridSize !== undefined ? { gridSize } : {}),
      ...(occupancyMode !== undefined ? { occupancyMode } : {}),
      ...(seatPrefix ? { seatPrefix } : {}),
      ...(defaultSeatWidth !== undefined ? { defaultSeatWidth } : {}),
      ...(defaultSeatHeight !== undefined ? { defaultSeatHeight } : {}),
      ...(defaultDeskWidth !== undefined ? { defaultDeskWidth } : {}),
      ...(defaultDeskHeight !== undefined ? { defaultDeskHeight } : {}),
      ...(rowStampGap !== undefined ? { rowStampGap } : {}),
      floorPlanDataUrl,
      seats,
    });
  }

  if (JSON.stringify(out).length > MAX_TOTAL_BLUEPRINTS_CHARS) {
    return {
      ok: false,
      error: "Total blueprint payload exceeds 2.5 MB. Compress or remove large floor plan images.",
    };
  }

  return { ok: true, blueprints: out };
}

export function parseLabBlueprints(raw: string | null | undefined): LabBlueprint[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    const res = validateLabBlueprints(parsed);
    return res.ok ? res.blueprints : [];
  } catch {
    return [];
  }
}

export type SeatMapTeam = {
  id: string;
  name: string;
  lab: string | null;
  seat: string | null;
  category: string;
  lastSeenAt: string | null;
  /** Number of contestants on this team (typically 1–3 in ICPC) */
  memberCount?: number;
  /** Display names of team members for seat-map inspection and check-in */
  memberNames?: string[];
};

export type TeamSeatFit = {
  memberCount: number;
  pcChairs: number;
  adjacentFreeSlots: number;
  status: "ok" | "adjacent" | "tight";
};

/**
 * Evaluate whether a team of 1–3 members can all sit together at `seat`:
 * - "ok": PC station itself has enough physical chairs (`seatCount >= memberCount`)
 * - "adjacent": PC has fewer chairs, but contiguous empty/buffer seats sit right next to it in the same row
 * - "tight": not enough chairs at this PC or adjacent in-row slots for all teammates to sit side-by-side
 */
export function evaluateTeamSeatFit(
  lab: LabBlueprint,
  seat: BlueprintSeat,
  team: SeatMapTeam,
  teamBySeatId: ReadonlyMap<string, SeatMapTeam>,
): TeamSeatFit {
  if (lab.occupancyMode === "individual") {
    return { memberCount: 1, pcChairs: getSeatChairCount(seat), adjacentFreeSlots: 0, status: "ok" };
  }
  const memberCount = Math.max(1, Math.round(team.memberCount ?? 1));
  const pcChairs = getSeatChairCount(seat);
  if (pcChairs >= memberCount) {
    return { memberCount, pcChairs, adjacentFreeSlots: 0, status: "ok" };
  }

  if (lab.mode === "canvas") {
    const sx = seat.x ?? 0;
    const sy = seat.y ?? 0;
    const sw = seat.w ?? defaultCanvasItemSize(seat.kind).w;
    const sh = seat.h ?? defaultCanvasItemSize(seat.kind).h;
    const scx = sx + sw / 2;
    const scy = sy + sh / 2;
    let adjacentFreeSlots = 0;
    for (const s of lab.seats) {
      if (s.id === seat.id) continue;
      if (s.kind !== "seat" && s.kind !== "desk") continue;
      if (s.kind === "seat" && teamBySeatId.has(s.id)) continue;
      const dims = defaultCanvasItemSize(s.kind, s.orientation, s.landmarkType);
      const ncx = (s.x ?? 0) + (s.w ?? dims.w) / 2;
      const ncy = (s.y ?? 0) + (s.h ?? dims.h) / 2;
      if (Math.abs(ncy - scy) <= 60 && Math.abs(ncx - scx) <= 160) {
        adjacentFreeSlots += 1;
      }
    }
    return {
      memberCount,
      pcChairs,
      adjacentFreeSlots,
      status: pcChairs + adjacentFreeSlots >= memberCount ? "adjacent" : "tight",
    };
  }

  if (lab.mode !== "grid") {
    return { memberCount, pcChairs, adjacentFreeSlots: 0, status: "tight" };
  }

  const byRowCol = new Map<string, BlueprintSeat>();
  for (const s of getActiveBlueprintSeats(lab)) {
    byRowCol.set(`${s.row}:${s.col}`, s);
  }

  // Count contiguous free/buffer seats immediately left and right in the same row
  // (stop at dividers, landmarks, aisles/empty gaps beyond 1, or another occupied team)
  let adjacentFreeSlots = 0;
  for (const dir of [-1, 1] as const) {
    let c = seat.col + dir;
    while (c >= 0 && c < lab.cols && adjacentFreeSlots < memberCount - pcChairs) {
      const neighbor = byRowCol.get(`${seat.row}:${c}`);
      if (!neighbor) break; // aisle / walkway breaks side-by-side seating
      if (neighbor.kind === "separator" || neighbor.kind === "landmark") break;
      if (neighbor.kind === "seat") {
        if (teamBySeatId.has(neighbor.id)) break; // occupied by another team
        adjacentFreeSlots += 1;
      } else if (neighbor.kind === "desk") {
        adjacentFreeSlots += 1;
      }
      c += dir;
    }
  }

  return {
    memberCount,
    pcChairs,
    adjacentFreeSlots,
    status: pcChairs + adjacentFreeSlots >= memberCount ? "adjacent" : "tight",
  };
}

/** Match teams onto active seats for a given lab blueprint (case-insensitive lab + seat match). */
export function matchTeamsToBlueprint<T extends SeatMapTeam>(
  lab: LabBlueprint,
  teams: readonly T[],
  allBlueprints?: readonly LabBlueprint[],
): {
  teamBySeatId: Map<string, T>;
  unseatedTeams: T[];
  otherLabTeams: T[];
} {
  const normLab = normalizeSeatKey(lab.name);
  const knownLabNames = allBlueprints
    ? new Set(allBlueprints.map((b) => normalizeSeatKey(b.name)))
    : null;

  const activeSeats = getActiveBlueprintSeats(lab);
  const seatIdByNormLabel = new Map<string, string>();
  for (const s of activeSeats) {
    if (s.kind === "seat") {
      seatIdByNormLabel.set(normalizeSeatKey(s.label), s.id);
    }
  }

  const teamBySeatId = new Map<string, T>();
  const unseatedTeams: T[] = [];
  const otherLabTeams: T[] = [];

  for (const t of teams) {
    if (!t.lab || !t.seat) {
      unseatedTeams.push(t);
      continue;
    }
    const teamNormLab = normalizeSeatKey(t.lab);
    if (teamNormLab !== normLab) {
      // Teams pointing to a deleted/unknown lab stay visible in Unseated Teams so admins can re-seat them.
      if (knownLabNames && !knownLabNames.has(teamNormLab)) {
        unseatedTeams.push(t);
      } else {
        otherLabTeams.push(t);
      }
      continue;
    }
    const matchedSeatId = seatIdByNormLabel.get(normalizeSeatKey(t.seat));
    if (matchedSeatId && !teamBySeatId.has(matchedSeatId)) {
      teamBySeatId.set(matchedSeatId, t);
    } else {
      unseatedTeams.push(t);
    }
  }

  return { teamBySeatId, unseatedTeams, otherLabTeams };
}

/**
 * Plan 1-click auto-placement of unseated teams into open, non-blocked physical PCs in a lab.
 * - When `options.spaced` is true, skips PCs immediately adjacent to already-occupied or planned PCs
 *   (same row, col ± 1 in grid mode; within 160px in canvas mode; within 12% distance in floor-plan mode).
 * - When `options.respectTeamSize` is true (default when any team has `memberCount > 1` in team mode), places
 *   larger teams (3 → 2 → 1 members) first into PCs with `seatCount >= memberCount` and ensures
 *   enough side-by-side spacing when `spaced` is enabled so teammates always sit next to each other.
 */
export function planAutoFillSeats(
  lab: LabBlueprint,
  teams: readonly SeatMapTeam[],
  allBlueprints?: readonly LabBlueprint[],
  options?: { spaced?: boolean; respectTeamSize?: boolean },
): Array<{ teamId: string; lab: string; seat: string }> {
  const { teamBySeatId, unseatedTeams } = matchTeamsToBlueprint(lab, teams, allBlueprints);
  const activeSeats = getActiveBlueprintSeats(lab);
  const emptySeats = activeSeats
    .filter((s) => s.kind === "seat" && !s.blocked && !teamBySeatId.has(s.id))
    .sort((a, b) => {
      if (lab.mode === "canvas") {
        const ay = a.y ?? (a.yPct / 100) * (lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT);
        const by = b.y ?? (b.yPct / 100) * (lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT);
        const ax = a.x ?? (a.xPct / 100) * (lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH);
        const bx = b.x ?? (b.xPct / 100) * (lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH);
        const bandA = Math.floor(ay / 48);
        const bandB = Math.floor(by / 48);
        return bandA !== bandB ? bandA - bandB : ax - bx;
      }
      if (lab.mode === "floorplan") {
        const bandA = Math.floor(a.yPct / 5);
        const bandB = Math.floor(b.yPct / 5);
        return bandA !== bandB ? bandA - bandB : a.xPct - b.xPct;
      }
      return a.row !== b.row ? a.row - b.row : a.col - b.col;
    });

  if (unseatedTeams.length === 0 || emptySeats.length === 0) return [];

  const isIndividual = lab.occupancyMode === "individual";
  const hasVariedSizes = !isIndividual && unseatedTeams.some((t) => (t.memberCount ?? 1) > 1);
  const respectTeamSize = options?.respectTeamSize ?? hasVariedSizes;

  const sortedTeams = [...unseatedTeams].sort((a, b) => {
    if (respectTeamSize) {
      const sizeDiff = (b.memberCount ?? 1) - (a.memberCount ?? 1);
      if (sizeDiff !== 0) return sizeDiff;
    }
    return a.name.localeCompare(b.name);
  });

  const taken: Array<{ seat: BlueprintSeat; extraReach: number }> = activeSeats
    .filter((s) => s.kind === "seat" && teamBySeatId.has(s.id))
    .map((seat) => {
      const t = teamBySeatId.get(seat.id);
      const members = isIndividual ? 1 : Math.max(1, t?.memberCount ?? 1);
      const overflow = Math.max(0, members - getSeatChairCount(seat));
      return { seat, extraReach: overflow };
    });

  const usedSeatIds = new Set<string>();
  const assignments: Array<{ teamId: string; lab: string; seat: string }> = [];

  const isSeatTooClose = (candidate: BlueprintSeat, teamMembers: number): boolean => {
    if (!options?.spaced) return false;
    const candOverflow = Math.max(0, teamMembers - getSeatChairCount(candidate));
    return taken.some(({ seat: other, extraReach }) => {
      if (lab.mode === "canvas") {
        const ox = other.x ?? (other.xPct / 100) * (lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH);
        const oy = other.y ?? (other.yPct / 100) * (lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT);
        const cx = candidate.x ?? (candidate.xPct / 100) * (lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH);
        const cy = candidate.y ?? (candidate.yPct / 100) * (lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT);
        return Math.hypot(ox - cx, oy - cy) < 160;
      }
      if (lab.mode === "grid") {
        if (other.row !== candidate.row) return false;
        const minGap = 1 + Math.max(candOverflow, extraReach);
        return Math.abs(other.col - candidate.col) <= minGap;
      }
      return Math.hypot(other.xPct - candidate.xPct, other.yPct - candidate.yPct) < 12;
    });
  };

  for (const team of sortedTeams) {
    const members = isIndividual ? 1 : Math.max(1, team.memberCount ?? 1);
    const available = emptySeats.filter(
      (s) => !usedSeatIds.has(s.id) && !isSeatTooClose(s, members),
    );
    if (available.length === 0) break;

    let picked: BlueprintSeat | undefined;
    if (respectTeamSize) {
      // First pass: pick the tightest-fitting PC that directly seats all team members
      const directFits = available.filter((s) => getSeatChairCount(s) >= members);
      if (directFits.length > 0) {
        directFits.sort((a, b) => {
          const chairDiff = getSeatChairCount(a) - getSeatChairCount(b);
          if (chairDiff !== 0) return chairDiff;
          if (lab.mode === "canvas") {
            const ay = a.y ?? 0;
            const by = b.y ?? 0;
            return Math.floor(ay / 48) !== Math.floor(by / 48) ? ay - by : (a.x ?? 0) - (b.x ?? 0);
          }
          return a.row !== b.row ? a.row - b.row : a.col - b.col;
        });
        picked = directFits[0];
      }
    }
    if (!picked) {
      picked = available[0];
    }

    usedSeatIds.add(picked.id);
    taken.push({
      seat: picked,
      extraReach: Math.max(0, members - getSeatChairCount(picked)),
    });
    assignments.push({
      teamId: team.id,
      lab: lab.name,
      seat: picked.label,
    });
  }

  return assignments;
}

/** Build starter lab blueprints from existing teams' `lab` names when no blueprints exist yet. */
export function buildDefaultBlueprintsFromTeams(teams: readonly SeatMapTeam[]): LabBlueprint[] {
  const labNameByNorm = new Map<string, string>();
  for (const t of teams) {
    const trimmed = t.lab?.trim();
    if (!trimmed) continue;
    const norm = normalizeSeatKey(trimmed);
    if (!labNameByNorm.has(norm)) labNameByNorm.set(norm, trimmed);
  }
  const labNames = Array.from(labNameByNorm.values()).sort().slice(0, MAX_BLUEPRINT_LABS);

  if (labNames.length === 0) {
    return [
      {
        id: "lab-1",
        name: "Lab 1",
        mode: "grid",
        rows: 4,
        cols: 6,
        floorPlanDataUrl: null,
        seats: generateGridSeats(4, 6, "PC-"),
      },
    ];
  }

  return labNames.map((name, idx) => {
    const labTeams = teams.filter((t) => normalizeSeatKey(t.lab) === normalizeSeatKey(name));
    const seatByNorm = new Map<string, string>();
    for (const t of labTeams) {
      const trimmed = t.seat?.trim();
      if (!trimmed) continue;
      const norm = normalizeSeatKey(trimmed);
      if (!seatByNorm.has(norm)) seatByNorm.set(norm, trimmed);
    }
    const seatLabels = Array.from(seatByNorm.values()).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );

    const cols = Math.min(8, Math.max(4, Math.ceil(Math.sqrt(Math.max(12, seatLabels.length)))));
    const rows = Math.min(MAX_GRID_DIM, Math.max(3, Math.ceil(Math.max(12, seatLabels.length) / cols)));

    const seats = generateGridSeats(rows, cols, "PC-");
    const usedNormLabels = new Set<string>();
    // Preserve existing assigned seat labels in order so already-seated teams map cleanly immediately!
    const preservedCount = Math.min(seatLabels.length, seats.length);
    for (let i = 0; i < preservedCount; i++) {
      seats[i] = { ...seats[i], label: seatLabels[i] };
      usedNormLabels.add(normalizeSeatKey(seatLabels[i]));
    }
    // Fill remaining seats with collision-free PC-NN labels
    let nextNum = 1;
    for (let i = preservedCount; i < seats.length; i++) {
      let candidate = `PC-${String(nextNum).padStart(2, "0")}`;
      while (usedNormLabels.has(normalizeSeatKey(candidate))) {
        nextNum++;
        candidate = `PC-${String(nextNum).padStart(2, "0")}`;
      }
      seats[i] = { ...seats[i], label: candidate };
      usedNormLabels.add(normalizeSeatKey(candidate));
      nextNum++;
    }

    return {
      id: `lab-${idx + 1}`,
      name,
      mode: "grid",
      rows,
      cols,
      floorPlanDataUrl: null,
      seats,
    };
  });
}

// ---------------------------------------------------------------------------
// Reusable Seat Map Templates (pre-contest lab configurations)
// ---------------------------------------------------------------------------

export const SEAT_MAP_TEMPLATES_INDEX_KEY = "icpc:seat-map-templates";
export const MAX_SEAT_MAP_TEMPLATES = 30;
export const MAX_TEMPLATE_NAME_CHARS = 80;
export const MAX_TEMPLATE_DESC_CHARS = 240;
export const SEAT_MAP_TEMPLATE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type SeatMapTemplateMeta = {
  id: string;
  name: string;
  description: string;
  labCount: number;
  totalPcs: number;
  totalChairs: number;
  updatedAt: string;
};

export function seatMapTemplateKvKey(templateId: string): string {
  return `icpc:seat-map-template:${templateId}`;
}

export function isValidSeatMapTemplateId(id: string | null | undefined): id is string {
  return typeof id === "string" && SEAT_MAP_TEMPLATE_ID_RE.test(id);
}

export function sanitizeTemplateName(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_TEMPLATE_NAME_CHARS);
}

export function sanitizeTemplateDescription(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_TEMPLATE_DESC_CHARS);
}

/** Aggregate lab count, active PCs, and total chairs across a set of lab blueprints. */
export function summarizeBlueprintSet(blueprints: readonly LabBlueprint[]): {
  labCount: number;
  totalPcs: number;
  totalChairs: number;
} {
  let totalPcs = 0;
  let totalChairs = 0;
  for (const lab of blueprints) {
    const s = summarizeLabBlueprint(lab);
    totalPcs += s.activePcs;
    totalChairs += s.totalChairs;
  }
  return { labCount: blueprints.length, totalPcs, totalChairs };
}

/** Parse and sanitize the lightweight seat-map template index stored in `kv`. */
export function parseSeatMapTemplateIndex(raw: string | null | undefined): SeatMapTemplateMeta[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: SeatMapTemplateMeta[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const id = typeof obj.id === "string" ? obj.id.trim() : "";
      if (!isValidSeatMapTemplateId(id) || seen.has(id)) continue;
      const name = sanitizeTemplateName(typeof obj.name === "string" ? obj.name : "");
      if (!name) continue;
      seen.add(id);
      const description = sanitizeTemplateDescription(typeof obj.description === "string" ? obj.description : "");
      const labCount = Math.max(0, Math.min(MAX_BLUEPRINT_LABS, Math.round(Number(obj.labCount) || 0)));
      const totalPcs = Math.max(0, Math.round(Number(obj.totalPcs) || 0));
      const totalChairs = Math.max(0, Math.round(Number(obj.totalChairs) || 0));
      const updatedAt =
        typeof obj.updatedAt === "string" && !Number.isNaN(Date.parse(obj.updatedAt))
          ? obj.updatedAt
          : new Date(0).toISOString();
      out.push({ id, name, description, labCount, totalPcs, totalChairs, updatedAt });
      if (out.length >= MAX_SEAT_MAP_TEMPLATES) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Build a starter 1-lab blueprint for a newly created reusable seat map template. */
export function buildDefaultTemplateBlueprints(labName = "Lab 1"): LabBlueprint[] {
  const cleanName = labName.trim().slice(0, 60) || "Lab 1";
  const prefix = `${extractLabCode(cleanName)}-`;
  return [
    ensureCanvasLab({
      id: "lab-1",
      name: cleanName,
      mode: "grid",
      rows: 4,
      cols: 6,
      seatPrefix: prefix,
      floorPlanDataUrl: null,
      seats: generateGridSeats(4, 6, prefix),
    }),
  ];
}

