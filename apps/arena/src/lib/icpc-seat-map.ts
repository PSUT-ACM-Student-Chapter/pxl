// Pure Visual Lab Blueprint / Seat Map model, validation, and team-to-seat matching helpers.

export type BlueprintSeatKind = "seat" | "landmark";

export type BlueprintSeat = {
  id: string;
  label: string;
  kind: BlueprintSeatKind;
  row: number;
  col: number;
  /** 0..100 horizontal percentage for floor-plan mode */
  xPct: number;
  /** 0..100 vertical percentage for floor-plan mode */
  yPct: number;
};

export type LabBlueprint = {
  id: string;
  name: string;
  mode: "grid" | "floorplan";
  rows: number;
  cols: number;
  /** Validated safe data:image/(png|jpeg|webp);base64,... URL for floor-plan mode */
  floorPlanDataUrl: string | null;
  seats: BlueprintSeat[];
};

export const MAX_BLUEPRINT_LABS = 20;
export const MAX_GRID_DIM = 20;
export const MAX_SEATS_PER_LAB = 400;
export const MAX_FLOORPLAN_DATA_URL_CHARS = 450_000; // ~330 KB raw image after base64
export const MAX_TOTAL_BLUEPRINTS_CHARS = 2_500_000; // 2.5 MB total KV row cap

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

/** Return only seats currently visible/active in the lab (clips out-of-bounds grid seats). */
export function getActiveBlueprintSeats(lab: LabBlueprint): BlueprintSeat[] {
  if (lab.mode !== "grid") return lab.seats;
  return lab.seats.filter(
    (s) => s.row >= 0 && s.row < lab.rows && s.col >= 0 && s.col < lab.cols,
  );
}

function parsePct(value: unknown, fallback = 50): number {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

/** Generate a clean row×col grid of physical seats with proportional xPct/yPct coordinates. */
export function generateGridSeats(rows: number, cols: number, prefix = "PC-"): BlueprintSeat[] {
  const rCount = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(rows)));
  const cCount = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(cols)));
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
        xPct: Math.round(((c + 0.5) / cCount) * 1000) / 10,
        yPct: Math.round(((r + 0.5) / rCount) * 1000) / 10,
      });
      num++;
    }
  }
  return seats;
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

    const id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim().slice(0, 64)
        : `lab-${i + 1}`;
    const mode = obj.mode === "floorplan" ? "floorplan" : "grid";
    const rows = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(Number(obj.rows) || 4)));
    const cols = Math.max(1, Math.min(MAX_GRID_DIM, Math.round(Number(obj.cols) || 6)));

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

    const seats: BlueprintSeat[] = [];
    const seenSeatLabels = new Set<string>();
    for (let sIdx = 0; sIdx < rawSeats.length; sIdx++) {
      const sRaw = rawSeats[sIdx];
      if (!sRaw || typeof sRaw !== "object") continue;
      const s = sRaw as Record<string, unknown>;
      const kind: BlueprintSeatKind = s.kind === "landmark" ? "landmark" : "seat";
      const label = typeof s.label === "string" ? s.label.trim().slice(0, 32) : "";
      if (!label) continue;
      const row = Math.max(0, Math.min(MAX_GRID_DIM - 1, Math.round(Number(s.row) || 0)));
      const col = Math.max(0, Math.min(MAX_GRID_DIM - 1, Math.round(Number(s.col) || 0)));
      if (mode === "grid" && (row >= rows || col >= cols)) continue;

      if (kind === "seat") {
        const normLabel = normalizeSeatKey(label);
        if (seenSeatLabels.has(normLabel)) {
          return { ok: false, error: `Duplicate seat label "${label}" in lab "${name}".` };
        }
        seenSeatLabels.add(normLabel);
      }

      const xPct = parsePct(s.xPct, 50);
      const yPct = parsePct(s.yPct, 50);
      seats.push({
        id:
          typeof s.id === "string" && s.id.trim()
            ? s.id.trim().slice(0, 64)
            : `seat-${sIdx + 1}`,
        label,
        kind,
        row,
        col,
        xPct,
        yPct,
      });
    }

    out.push({ id, name, mode, rows, cols, floorPlanDataUrl, seats });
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
};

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

/** Plan 1-click auto-placement of unseated teams into open physical seats in a lab. */
export function planAutoFillSeats(
  lab: LabBlueprint,
  teams: readonly SeatMapTeam[],
  allBlueprints?: readonly LabBlueprint[],
): Array<{ teamId: string; lab: string; seat: string }> {
  const { teamBySeatId, unseatedTeams } = matchTeamsToBlueprint(lab, teams, allBlueprints);
  const emptySeats = getActiveBlueprintSeats(lab)
    .filter((s) => s.kind === "seat" && !teamBySeatId.has(s.id))
    .sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));

  const sortedTeams = [...unseatedTeams].sort((a, b) => a.name.localeCompare(b.name));
  const assignments: Array<{ teamId: string; lab: string; seat: string }> = [];
  const count = Math.min(emptySeats.length, sortedTeams.length);
  for (let i = 0; i < count; i++) {
    assignments.push({
      teamId: sortedTeams[i].id,
      lab: lab.name,
      seat: emptySeats[i].label,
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
