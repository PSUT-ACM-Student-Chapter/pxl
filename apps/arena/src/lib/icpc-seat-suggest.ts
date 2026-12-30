import { normalizeSeatKey } from "./icpc-seat-map";

export type SeatedTeamRef = {
  lab: string | null;
  seat: string | null;
};

/** Lightweight seat-only projection of a LabBlueprint for SSR-minimal walk-in seat suggestions. */
export type SeatBlueprintSummary = {
  name: string;
  seats: ReadonlyArray<{
    label: string;
    kind: "seat" | "desk" | "separator" | "landmark";
    row: number;
    col: number;
    blocked?: boolean;
  }>;
};

export type SuggestedSeat = {
  lab: string;
  seat: string;
  source: "blueprint" | "sequence";
};

function makeOccupiedKey(lab: string | null | undefined, seat: string | null | undefined): string {
  return `${normalizeSeatKey(lab)}::${normalizeSeatKey(seat)}`;
}

/**
 * Suggest the next available lab and seat for a walk-in team.
 * 1. Prefers open, non-blocked PC stations (`kind === "seat"`) from saved lab blueprints
 *    in natural lab/seat order.
 * 2. Falls back to incrementing the highest numbered seat in the last lab (in natural sort order),
 *    preserving prefix and zero-padding (e.g. `PC-08` -> `PC-09`).
 */
export function suggestNextOpenSeat(
  teams: readonly SeatedTeamRef[],
  blueprints: readonly SeatBlueprintSummary[],
): SuggestedSeat | null {
  const occupied = new Set<string>();
  for (const t of teams) {
    if (t.lab?.trim() && t.seat?.trim()) {
      occupied.add(makeOccupiedKey(t.lab, t.seat));
    }
  }

  // 1. Check saved lab blueprints in natural order
  if (blueprints.length > 0) {
    const sortedLabs = [...blueprints].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
    );
    for (const lab of sortedLabs) {
      const labName = lab.name.trim();
      if (!labName) continue;
      const openSeats = lab.seats
        .filter((s) => s.kind === "seat" && !s.blocked && s.label.trim().length > 0)
        .sort((a, b) => {
          if (a.row !== b.row) return a.row - b.row;
          if (a.col !== b.col) return a.col - b.col;
          return a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
        });
      for (const seat of openSeats) {
        const seatLabel = seat.label.trim();
        if (!occupied.has(makeOccupiedKey(labName, seatLabel))) {
          return { lab: labName, seat: seatLabel, source: "blueprint" };
        }
      }
    }
  }

  // 2. Fallback: find highest numeric seat in the last lab (natural sort order)
  const seatsByLab = new Map<string, string[]>();
  for (const t of teams) {
    const lab = t.lab?.trim();
    const seat = t.seat?.trim();
    if (!lab) continue;
    const list = seatsByLab.get(lab) ?? [];
    if (seat) list.push(seat);
    seatsByLab.set(lab, list);
  }
  if (seatsByLab.size === 0) return null;

  const labsSorted = Array.from(seatsByLab.keys()).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
  );
  const targetLab = labsSorted[labsSorted.length - 1]!;
  const seats = seatsByLab.get(targetLab) ?? [];

  let bestPrefix = "PC-";
  let bestWidth = 2;
  let maxNum = 0;
  for (const seat of seats) {
    const match = /^(.*?)(\d+)$/.exec(seat);
    if (!match) continue;
    const num = Number.parseInt(match[2]!, 10);
    if (Number.isFinite(num) && num >= maxNum) {
      maxNum = num;
      bestPrefix = match[1]!;
      bestWidth = match[2]!.length;
    }
  }

  let candidateNum = maxNum + 1;
  for (let i = 0; i < 500; i++) {
    const padded = String(candidateNum).padStart(bestWidth, "0");
    const candidateSeat = `${bestPrefix}${padded}`;
    if (!occupied.has(makeOccupiedKey(targetLab, candidateSeat))) {
      return { lab: targetLab, seat: candidateSeat, source: "sequence" };
    }
    candidateNum += 1;
  }
  return null;
}
