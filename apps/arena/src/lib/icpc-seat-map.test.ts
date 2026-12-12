import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDefaultBlueprintsFromTeams,
  generateGridSeats,
  getActiveBlueprintSeats,
  isSafeFloorPlanDataUrl,
  matchTeamsToBlueprint,
  MAX_FLOORPLAN_DATA_URL_CHARS,
  planAutoFillSeats,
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
    const seats = generateGridSeats(2, 3, "A-");
    assert.equal(seats.length, 6);
    assert.equal(seats[0].label, "A-01");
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

    // Preserves explicit xPct=0 / yPct=0 and filters out-of-bounds grid seats
    const valid = validateLabBlueprints([
      {
        id: "1",
        name: "Lab A",
        mode: "grid",
        rows: 1,
        cols: 2,
        floorPlanDataUrl: null,
        seats: [
          { id: "s1", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 0, yPct: 0 },
          { id: "s2", label: "PC-02", kind: "seat", row: 1, col: 0, xPct: 50, yPct: 50 }, // out of bounds
        ],
      },
    ]);
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.blueprints[0].seats.length, 1);
      assert.equal(valid.blueprints[0].seats[0].xPct, 0);
      assert.equal(valid.blueprints[0].seats[0].yPct, 0);
    }
  });

  it("matches teams to active seats case-insensitively, exposes orphaned-lab teams, and auto-fills empty seats", () => {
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
});
