import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDefaultBlueprintsFromTeams,
  checkSeatAssignableInBlueprints,
  generateGridSeats,
  generatePresetGridSeats,
  getActiveBlueprintSeats,
  getSeatChairCount,
  isSafeFloorPlanDataUrl,
  matchTeamsToBlueprint,
  MAX_FLOORPLAN_DATA_URL_CHARS,
  moveFreeformSeat,
  moveOrSwapGridSeat,
  normalizeLabForGridMode,
  planAutoFillSeats,
  summarizeLabBlueprint,
  validateLabBlueprints,
  type SeatMapTeam,
} from "./icpc-seat-map";

const sampleTeams: SeatMapTeam[] = [
  { id: "t1", name: "Alpha", lab: "Lab A", seat: "PC-01", category: "official", lastSeenAt: null },
  { id: "t2", name: "Beta", lab: null, seat: null, category: "official", lastSeenAt: null },
  { id: "t3", name: "Gamma", lab: "Lab B", seat: "PC-01", category: "official", lastSeenAt: null },
];

describe("icpc-seat-map", () => {
  it("generates row×col grid seats with proportional xPct/yPct coordinates", () => {
    const seats = generateGridSeats(2, 3, "A-", 3);
    assert.equal(seats.length, 6);
    assert.equal(seats[0].label, "A-01");
    assert.equal(seats[0].seatCount, 3);
    assert.equal(seats[5].label, "A-06");
    assert.equal(seats[5].row, 1);
    assert.equal(seats[5].col, 2);
  });

  it("validates blueprints and blocks unsafe SVG/script data URLs, duplicate labs, duplicate seats, and oversized payloads", () => {
    assert.equal(isSafeFloorPlanDataUrl("data:image/png;base64,iVBORw0KGgo="), true);
    assert.equal(isSafeFloorPlanDataUrl("data:image/svg+xml;base64,PHN2Zz4="), false);
    assert.equal(isSafeFloorPlanDataUrl("javascript:alert(1)"), false);

    const dup = validateLabBlueprints([
      { id: "1", name: "Lab A", mode: "grid", rows: 2, cols: 2, floorPlanDataUrl: null, seats: [] },
      { id: "2", name: "lab a", mode: "grid", rows: 2, cols: 2, floorPlanDataUrl: null, seats: [] },
    ]);
    assert.equal(dup.ok, false);

    const dupSeat = validateLabBlueprints([
      {
        id: "1",
        name: "Lab A",
        mode: "grid",
        rows: 2,
        cols: 2,
        floorPlanDataUrl: null,
        seats: [
          { id: "s1", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 0, yPct: 0 },
          { id: "s2", label: "pc-01", kind: "seat", row: 0, col: 1, xPct: 50, yPct: 50 },
        ],
      },
    ]);
    assert.equal(dupSeat.ok, false);

    const badImg = validateLabBlueprints([
      {
        id: "1",
        name: "Lab A",
        mode: "floorplan",
        rows: 2,
        cols: 2,
        floorPlanDataUrl: "data:image/svg+xml;base64,PHN2Zz4=",
        seats: [],
      },
    ]);
    assert.equal(badImg.ok, false);

    // Total payload cap: 7 labs × 400KB image = 2.8MB > 2.5MB
    const bigImg = `data:image/webp;base64,${"A".repeat(MAX_FLOORPLAN_DATA_URL_CHARS - 100)}`;
    const tooBig = validateLabBlueprints(
      Array.from({ length: 7 }, (_, i) => ({
        id: `lab-${i}`,
        name: `Lab ${i + 1}`,
        mode: "floorplan",
        rows: 2,
        cols: 2,
        floorPlanDataUrl: bigImg,
        seats: [],
      })),
    );
    assert.equal(tooBig.ok, false);

    // Preserves explicit xPct=0 / yPct=0, filters out-of-bounds grid seats, and validates desk/separator/seatCount/blocked
    const valid = validateLabBlueprints([
      {
        id: "1",
        name: "Lab A",
        mode: "grid",
        rows: 2,
        cols: 4,
        floorPlanDataUrl: null,
        seats: [
          { id: "s1", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 0, yPct: 0, seatCount: 3 },
          { id: "s2", label: "PC-02", kind: "seat", row: 0, col: 1, xPct: 25, yPct: 25, blocked: true, seatCount: 99 },
          { id: "d1", label: "", kind: "desk", row: 0, col: 2, xPct: 50, yPct: 25 },
          { id: "sep1", label: "", kind: "separator", row: 0, col: 3, xPct: 75, yPct: 25, orientation: "horizontal" },
          { id: "oob", label: "PC-99", kind: "seat", row: 5, col: 0, xPct: 50, yPct: 50 }, // out of bounds
        ],
      },
    ]);
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.blueprints[0].seats.length, 4);
      assert.equal(valid.blueprints[0].seats[0].xPct, 0);
      assert.equal(valid.blueprints[0].seats[0].yPct, 0);
      assert.equal(valid.blueprints[0].seats[0].seatCount, 3);
      assert.equal(valid.blueprints[0].seats[1].blocked, true);
      assert.equal(valid.blueprints[0].seats[1].seatCount, 6); // clamped to MAX_SEAT_CHAIRS
      assert.equal(valid.blueprints[0].seats[2].kind, "desk");
      assert.equal(valid.blueprints[0].seats[2].label, "Desk");
      assert.equal(valid.blueprints[0].seats[3].kind, "separator");
      assert.equal(valid.blueprints[0].seats[3].label, "Divider");
      assert.equal(valid.blueprints[0].seats[3].orientation, "horizontal");

      const summary = summarizeLabBlueprint(valid.blueprints[0]);
      assert.deepEqual(summary, {
        activePcs: 1,
        blockedPcs: 1,
        totalChairs: 3,
        desks: 1,
        separators: 1,
        landmarks: 0,
      });
    }
  });

  it("moves and swaps items in grid and freeform modes", () => {
    const seats = generateGridSeats(2, 3, "PC-");
    // Swap PC-01 (0,0) with PC-06 (1,2)
    const swapped = moveOrSwapGridSeat(seats, seats[0].id, 1, 2, 2, 3);
    const s0 = swapped.find((s) => s.id === seats[0].id)!;
    const s5 = swapped.find((s) => s.id === seats[5].id)!;
    assert.equal(s0.row, 1);
    assert.equal(s0.col, 2);
    assert.equal(s5.row, 0);
    assert.equal(s5.col, 0);

    // Move to empty cell after removing PC-02 (0,1)
    const withEmpty = seats.filter((s) => s.id !== seats[1].id);
    const moved = moveOrSwapGridSeat(withEmpty, seats[0].id, 0, 1, 2, 3);
    const movedS0 = moved.find((s) => s.id === seats[0].id)!;
    assert.equal(movedS0.row, 0);
    assert.equal(movedS0.col, 1);

    // Freeform clamping
    const freeMoved = moveFreeformSeat(seats, seats[0].id, 150, -10);
    assert.equal(freeMoved[0].xPct, 98);
    assert.equal(freeMoved[0].yPct, 2);
  });

  it("generates spaced lab presets (checkerboard and aisle-dividers)", () => {
    const checker = generatePresetGridSeats(2, 4, "checkerboard", 3);
    assert.equal(checker.length, 8);
    assert.equal(checker.filter((s) => !s.blocked).length, 4);
    assert.equal(checker.filter((s) => s.blocked).length, 4);
    assert.equal(getSeatChairCount(checker[0]), 3);

    const aisle = generatePresetGridSeats(2, 7, "aisle-dividers", 2);
    // 7 cols: col 3 is aisle (empty), cols 1 and 5 are vertical dividers, cols 0,2,4,6 are PCs -> 4 PCs + 2 dividers per row
    assert.equal(aisle.filter((s) => s.kind === "seat").length, 8);
    assert.equal(aisle.filter((s) => s.kind === "separator").length, 4);
    assert.equal(aisle.some((s) => s.col === 3), false);
  });

  it("matches teams to active seats case-insensitively, skips blocked seats, and supports spaced auto-fill", () => {
    const lab = {
      id: "lab-a",
      name: "Lab A",
      mode: "grid" as const,
      rows: 2,
      cols: 2,
      floorPlanDataUrl: null,
      seats: [
        ...generateGridSeats(2, 2, "PC-"),
        // Hidden out-of-bounds seat should be ignored by getActiveBlueprintSeats & matching
        { id: "oob", label: "PC-99", kind: "seat" as const, row: 5, col: 5, xPct: 90, yPct: 90 },
      ],
    };
    assert.equal(getActiveBlueprintSeats(lab).length, 4);

    const { teamBySeatId, unseatedTeams, otherLabTeams } = matchTeamsToBlueprint(lab, sampleTeams);
    assert.equal(teamBySeatId.size, 1);
    assert.equal(teamBySeatId.get(lab.seats[0].id)?.id, "t1");
    assert.deepEqual(
      unseatedTeams.map((t) => t.id),
      ["t2"],
    );
    assert.deepEqual(
      otherLabTeams.map((t) => t.id),
      ["t3"],
    );

    // When allBlueprints only contains Lab A, Gamma (in deleted Lab B) appears in unseatedTeams
    const withOrphan = matchTeamsToBlueprint(lab, sampleTeams, [lab]);
    assert.deepEqual(
      withOrphan.unseatedTeams.map((t) => t.id),
      ["t2", "t3"],
    );

    const plan = planAutoFillSeats(lab, sampleTeams);
    assert.deepEqual(plan, [{ teamId: "t2", lab: "Lab A", seat: "PC-02" }]);

    // Spaced auto-fill skips PC-02 (col 1, adjacent to occupied PC-01 at row 0, col 0) and picks PC-03 (row 1, col 0)
    const spacedPlan = planAutoFillSeats(lab, sampleTeams, undefined, { spaced: true });
    assert.deepEqual(spacedPlan, [{ teamId: "t2", lab: "Lab A", seat: "PC-03" }]);

    // Blocked seat is always skipped by auto-fill
    const labWithBlocked = {
      ...lab,
      seats: lab.seats.map((s) => (s.label === "PC-02" ? { ...s, blocked: true } : s)),
    };
    const nonBlockedPlan = planAutoFillSeats(labWithBlocked, sampleTeams);
    assert.deepEqual(nonBlockedPlan, [{ teamId: "t2", lab: "Lab A", seat: "PC-03" }]);
  });

  it("bootstraps deduplicated default blueprints with collision-free fallback seat labels", () => {
    const teamsWithCollisions: SeatMapTeam[] = [
      { id: "t1", name: "Alpha", lab: "Lab A", seat: "PC-05", category: "official", lastSeenAt: null },
      { id: "t2", name: "Beta", lab: "lab a", seat: "pc-05", category: "official", lastSeenAt: null },
      { id: "t3", name: "Gamma", lab: "Lab B", seat: "PC-01", category: "official", lastSeenAt: null },
    ];
    const defaults = buildDefaultBlueprintsFromTeams(teamsWithCollisions);
    assert.deepEqual(
      defaults.map((l) => l.name),
      ["Lab A", "Lab B"],
    );
    assert.equal(defaults[0].seats[0].label, "PC-05");
    // Must pass validateLabBlueprints with zero duplicate seat labels!
    const validated = validateLabBlueprints(defaults);
    assert.equal(validated.ok, true);
  });

  it("rejects duplicate grid cells, normalizes floorplan->grid coords, enforces server-side blocked/non-seat guards, and ignores NaN moves", () => {
    const dupCell = validateLabBlueprints([
      {
        id: "1",
        name: "Lab A",
        mode: "grid",
        rows: 2,
        cols: 2,
        floorPlanDataUrl: null,
        seats: [
          { id: "s1", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 10, yPct: 10 },
          { id: "s2", label: "PC-02", kind: "seat", row: 0, col: 0, xPct: 80, yPct: 80 },
        ],
      },
    ]);
    assert.equal(dupCell.ok, false);

    // Floorplan items all placed at (0,0) get cleanly spread onto distinct cells on GRID switch
    const normalized = normalizeLabForGridMode({
      id: "1",
      name: "Lab A",
      mode: "floorplan",
      rows: 2,
      cols: 2,
      floorPlanDataUrl: null,
      seats: [
        { id: "s1", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 10, yPct: 10 },
        { id: "s2", label: "PC-02", kind: "seat", row: 0, col: 0, xPct: 80, yPct: 80, blocked: true },
        { id: "d1", label: "Desk", kind: "desk", row: 0, col: 0, xPct: 50, yPct: 50 },
      ],
    });
    assert.equal(validateLabBlueprints([normalized]).ok, true);

    // Server-side assignability guard rejects blocked PCs and non-PC items, allows active PCs
    assert.equal(checkSeatAssignableInBlueprints([normalized], "Lab A", "PC-01").ok, true);
    assert.equal(checkSeatAssignableInBlueprints([normalized], "Lab A", "PC-02").ok, false);
    assert.equal(checkSeatAssignableInBlueprints([normalized], "Lab A", "Desk").ok, false);

    // NaN coordinates leave seats untouched
    const nanGrid = moveOrSwapGridSeat(normalized.seats, "s1", Number.NaN, 1, 2, 2);
    assert.deepEqual(nanGrid, normalized.seats);
    const nanFree = moveFreeformSeat(normalized.seats, "s1", Number.NaN, 50);
    assert.deepEqual(nanFree, normalized.seats);
  });
});
