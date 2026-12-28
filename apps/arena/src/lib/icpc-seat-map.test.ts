import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  alignCanvasItems,
  batchUpdateCanvasItems,
  buildDefaultBlueprintsFromTeams,
  buildDefaultTemplateBlueprints,
  checkSeatAssignableInBlueprints,
  countItemsOutsideBounds,
  createCanvasSeatRow,
  duplicateCanvasItems,
  ensureCanvasLab,
  evaluateTeamSeatFit,
  extractLabCode,
  fitCanvasToContent,
  generateCanvasShapePreset,
  generateGridSeats,
  generatePresetGridSeats,
  getActiveBlueprintSeats,
  getLabDefaultDeskSize,
  getLabDefaultSeatSize,
  getLabRowStampGap,
  getSeatChairCount,
  isSafeFloorPlanDataUrl,
  isValidSeatMapTemplateId,
  matchTeamsToBlueprint,
  MAX_FLOORPLAN_DATA_URL_CHARS,
  moveCanvasItems,
  moveFreeformSeat,
  moveOrSwapGridSeat,
  nextUniqueSeatLabel,
  normalizeLabForGridMode,
  parseSeatMapTemplateIndex,
  planAutoFillSeats,
  renumberLabSeats,
  resizeCanvasItem,
  sanitizeTemplateDescription,
  sanitizeTemplateName,
  seatMapTemplateKvKey,
  summarizeBlueprintSet,
  summarizeLabBlueprint,
  validateLabBlueprints,
  type LabBlueprint,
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

  it("extracts compact lab codes and renumbers PCs using composite lab-seat schemes, directions, and buffer skipping", () => {
    assert.equal(extractLabCode("Lab 301"), "301");
    assert.equal(extractLabCode("Room B12"), "B12");
    assert.equal(extractLabCode("Hall A"), "A");
    assert.equal(extractLabCode("  "), "LAB");

    const baseLab: LabBlueprint = {
      id: "lab-301",
      name: "Lab 301",
      mode: "grid",
      rows: 2,
      cols: 3,
      floorPlanDataUrl: null,
      seats: generateGridSeats(2, 3, "PC-").map((s) =>
        s.row === 0 && s.col === 1 ? { ...s, blocked: true } : s,
      ),
    };

    // lab-num + skipBlocked keeps active seats sequential (301-01..301-05) and labels buffer PC BUF-01
    const labNum = renumberLabSeats(baseLab, { scheme: "lab-num", skipBlocked: true });
    assert.equal(labNum.seatPrefix, "301-");
    assert.equal(labNum.seats.find((s) => s.row === 0 && s.col === 0)?.label, "301-01");
    assert.equal(labNum.seats.find((s) => s.row === 0 && s.col === 1)?.label, "BUF-01");
    assert.equal(labNum.seats.find((s) => s.row === 0 && s.col === 2)?.label, "301-02");
    assert.equal(labNum.seats.find((s) => s.row === 1 && s.col === 0)?.label, "301-03");
    assert.equal(nextUniqueSeatLabel(labNum.seats, labNum.seatPrefix), "301-06");
    assert.equal(validateLabBlueprints([labNum]).ok, true);

    // lab-row-col produces 301-A01, 301-A02, 301-B01...
    const labRowCol = renumberLabSeats(baseLab, { scheme: "lab-row-col", skipBlocked: true });
    assert.equal(labRowCol.seats.find((s) => s.row === 0 && s.col === 0)?.label, "301-A01");
    assert.equal(labRowCol.seats.find((s) => s.row === 0 && s.col === 2)?.label, "301-A02");
    assert.equal(labRowCol.seats.find((s) => s.row === 1 && s.col === 0)?.label, "301-B01");

    // snake traversal reverses odd rows (row 1 goes col 2 -> col 1 -> col 0)
    const snake = renumberLabSeats(baseLab, { scheme: "lab-num", direction: "snake", skipBlocked: true });
    assert.equal(snake.seats.find((s) => s.row === 1 && s.col === 2)?.label, "301-03");
    assert.equal(snake.seats.find((s) => s.row === 1 && s.col === 0)?.label, "301-05");

    // 100+ PC hall uses 3-digit zero padding (301-001 .. 301-100)
    const bigLab: LabBlueprint = {
      id: "hall-100",
      name: "Lab 301",
      mode: "grid",
      rows: 10,
      cols: 10,
      floorPlanDataUrl: null,
      seats: generateGridSeats(10, 10, "PC-"),
    };
    const bigRenumbered = renumberLabSeats(bigLab, { scheme: "lab-num", skipBlocked: false });
    assert.equal(bigRenumbered.seats[0].label, "301-001");
    assert.equal(bigRenumbered.seats[99].label, "301-100");
    assert.equal(validateLabBlueprints([bigRenumbered]).ok, true);
  });

  it("supports team-pods preset, 1-3 member side-by-side seat fit evaluation, and team-size-aware auto-fill", () => {
    const podSeats = generatePresetGridSeats(2, 6, "team-pods", 3, "301-");
    // 6 cols with stride 3 -> cols 0 and 3 are active 3-chair PCs; cols 1,2,4,5 are blocked buffer PCs
    const activePods = podSeats.filter((s) => !s.blocked);
    const bufferPods = podSeats.filter((s) => s.blocked);
    assert.equal(activePods.length, 4);
    assert.equal(bufferPods.length, 8);
    assert.equal(activePods[0].label, "301-01");
    assert.equal(getSeatChairCount(activePods[0]), 3);

    // Evaluate fit for a 3-member team on a 1-chair PC with adjacent buffer vs blocked by divider
    const labFit: LabBlueprint = {
      id: "lab-fit",
      name: "Lab 301",
      mode: "grid",
      rows: 1,
      cols: 4,
      floorPlanDataUrl: null,
      seats: [
        { id: "s1", label: "301-01", kind: "seat", row: 0, col: 0, xPct: 12, yPct: 50, seatCount: 1 },
        { id: "b1", label: "BUF-01", kind: "seat", row: 0, col: 1, xPct: 37, yPct: 50, seatCount: 1, blocked: true },
        { id: "b2", label: "BUF-02", kind: "seat", row: 0, col: 2, xPct: 62, yPct: 50, seatCount: 1, blocked: true },
        { id: "s2", label: "301-02", kind: "seat", row: 0, col: 3, xPct: 87, yPct: 50, seatCount: 1 },
      ],
    };
    const team3: SeatMapTeam = {
      id: "t3",
      name: "Trio",
      lab: "Lab 301",
      seat: "301-01",
      category: "official",
      lastSeenAt: null,
      memberCount: 3,
    };
    const { teamBySeatId } = matchTeamsToBlueprint(labFit, [team3]);
    const fitAdjacent = evaluateTeamSeatFit(labFit, labFit.seats[0], team3, teamBySeatId);
    assert.equal(fitAdjacent.status, "adjacent");
    assert.equal(fitAdjacent.adjacentFreeSlots, 2);

    // Insert a divider at col 1 -> Trio now has tight fit
    const labDivided: LabBlueprint = {
      ...labFit,
      seats: labFit.seats.map((s) => (s.col === 1 ? { ...s, kind: "separator", label: "Divider" } : s)),
    };
    const fitTight = evaluateTeamSeatFit(labDivided, labDivided.seats[0], team3, teamBySeatId);
    assert.equal(fitTight.status, "tight");

    // Team-size-aware Auto-Fill places 3-person team into 3-chair PC and solo team into 1-chair PC
    const mixedLab: LabBlueprint = {
      id: "mixed",
      name: "Lab 301",
      mode: "grid",
      rows: 1,
      cols: 3,
      floorPlanDataUrl: null,
      seats: [
        { id: "p1", label: "301-01", kind: "seat", row: 0, col: 0, xPct: 16, yPct: 50, seatCount: 1 },
        { id: "p2", label: "301-02", kind: "seat", row: 0, col: 1, xPct: 50, yPct: 50, seatCount: 3 },
        { id: "p3", label: "301-03", kind: "seat", row: 0, col: 2, xPct: 84, yPct: 50, seatCount: 2 },
      ],
    };
    const mixedTeams: SeatMapTeam[] = [
      { id: "solo", name: "Aaron Solo", lab: null, seat: null, category: "official", lastSeenAt: null, memberCount: 1 },
      { id: "trio", name: "Zeta Trio", lab: null, seat: null, category: "official", lastSeenAt: null, memberCount: 3 },
      { id: "duo", name: "Mid Duo", lab: null, seat: null, category: "official", lastSeenAt: null, memberCount: 2 },
    ];
    const autoPlan = planAutoFillSeats(mixedLab, mixedTeams);
    assert.deepEqual(autoPlan, [
      { teamId: "trio", lab: "Lab 301", seat: "301-02" },
      { teamId: "duo", lab: "Lab 301", seat: "301-03" },
      { teamId: "solo", lab: "Lab 301", seat: "301-01" },
    ]);
  });

  it("validates, summarizes, and parses reusable seat map templates", () => {
    assert.equal(isValidSeatMapTemplateId("tpl_abc123"), true);
    assert.equal(isValidSeatMapTemplateId("main-labs-2026"), true);
    assert.equal(isValidSeatMapTemplateId("../bad"), false);
    assert.equal(isValidSeatMapTemplateId(""), false);
    assert.equal(seatMapTemplateKvKey("tpl_abc123"), "icpc:seat-map-template:tpl_abc123");

    assert.equal(sanitizeTemplateName("  PSUT   CS   Labs  "), "PSUT CS Labs");
    assert.equal(sanitizeTemplateDescription("  Spaced\n\t3-member  pods  "), "Spaced 3-member pods");

    const starter = buildDefaultTemplateBlueprints("Lab 301");
    assert.equal(starter.length, 1);
    assert.equal(starter[0].name, "Lab 301");
    assert.equal(starter[0].seatPrefix, "301-");
    assert.equal(starter[0].seats[0].label, "301-01");
    assert.deepEqual(summarizeBlueprintSet(starter), {
      labCount: 1,
      totalPcs: 24,
      totalChairs: 24,
    });

    const rawIndex = JSON.stringify([
      {
        id: "tpl_1",
        name: "  Main Labs ",
        description: "301 + 302",
        labCount: 2,
        totalPcs: 48,
        totalChairs: 96,
        updatedAt: "2026-12-01T10:00:00.000Z",
      },
      { id: "tpl_1", name: "Duplicate ID ignored" },
      { id: "INVALID ID!", name: "Bad ID ignored" },
      { id: "tpl_empty", name: "   " },
    ]);
    const parsed = parseSeatMapTemplateIndex(rawIndex);
    assert.equal(parsed.length, 1);
    assert.deepEqual(parsed[0], {
      id: "tpl_1",
      name: "Main Labs",
      description: "301 + 302",
      labCount: 2,
      totalPcs: 48,
      totalChairs: 96,
      updatedAt: "2026-12-01T10:00:00.000Z",
    });
    assert.deepEqual(parseSeatMapTemplateIndex("not-json"), []);
  });

  it("projects legacy grid/floorplan labs to 2D canvas and supports row stamping, group move, resize, align, and duplicate", () => {
    const legacyGrid: LabBlueprint = {
      id: "lab-l",
      name: "Lab L-Shape",
      mode: "grid",
      rows: 2,
      cols: 2,
      floorPlanDataUrl: null,
      seats: generateGridSeats(2, 2, "L-"),
    };
    const canvasLab = ensureCanvasLab(legacyGrid);
    assert.equal(canvasLab.mode, "canvas");
    assert.equal(canvasLab.seats.length, 4);
    assert.equal(typeof canvasLab.seats[0].x, "number");
    assert.equal(typeof canvasLab.seats[0].y, "number");
    assert.equal(canvasLab.seats[0].id, legacyGrid.seats[0].id);

    // Stamp a vertical row of 3 seats with collision-free labels
    const extraRow = createCanvasSeatRow({
      existingSeats: canvasLab.seats,
      startX: 600,
      startY: 120,
      count: 3,
      direction: "vertical",
      canvasWidth: 1200,
      canvasHeight: 800,
      prefix: "L-",
      idSeed: "row1",
    });
    assert.equal(extraRow.length, 3);
    assert.deepEqual(
      extraRow.map((s) => s.label),
      ["L-05", "L-06", "L-07"],
    );
    assert.ok((extraRow[1].y ?? 0) > (extraRow[0].y ?? 0));

    // Group move preserves relative offsets & clamps at boundary
    const allSeats = [...canvasLab.seats, ...extraRow];
    const rowIds = new Set(extraRow.map((s) => s.id));
    const moved = moveCanvasItems(allSeats, rowIds, 40, -20, { width: 1200, height: 800 }, 20);
    const movedFirst = moved.find((s) => s.id === extraRow[0].id)!;
    const movedSecond = moved.find((s) => s.id === extraRow[1].id)!;
    assert.equal(movedFirst.x, 640);
    assert.equal(movedFirst.y, 100);
    assert.equal((movedSecond.y ?? 0) - (movedFirst.y ?? 0), (extraRow[1].y ?? 0) - (extraRow[0].y ?? 0));

    // Resize wall/landmark
    const withWall = [
      ...moved,
      {
        id: "wall-1",
        label: "Wall",
        kind: "landmark" as const,
        landmarkType: "wall" as const,
        row: 0,
        col: 0,
        xPct: 30,
        yPct: 30,
        x: 300,
        y: 200,
        w: 200,
        h: 24,
      },
    ];
    const resized = resizeCanvasItem(withWall, "wall-1", 333, 45, { width: 1200, height: 800 }, 20);
    const wall = resized.find((s) => s.id === "wall-1")!;
    assert.equal(wall.w, 340);
    assert.equal(wall.h, 40);

    // Align left & duplicate
    const aligned = alignCanvasItems(
      resized,
      new Set([allSeats[0].id, extraRow[0].id]),
      "left",
      { width: 1200, height: 800 },
    );
    const a0 = aligned.find((s) => s.id === allSeats[0].id)!;
    const a1 = aligned.find((s) => s.id === extraRow[0].id)!;
    assert.equal(a0.x, a1.x);

    const dup = duplicateCanvasItems(aligned, new Set([extraRow[0].id]), { width: 1200, height: 800 }, 40, "L-", "dup1");
    assert.equal(dup.createdIds.length, 1);
    const dupSeat = dup.seats.find((s) => s.id === dup.createdIds[0])!;
    assert.equal(dupSeat.label, "L-08");
  });

  it("validates canvas blueprints, per-map occupancyMode, selective canvas renumbering, and spaced canvas auto-fill", () => {
    const rawCanvas: LabBlueprint = {
      id: "lab-c",
      name: "Lab 204",
      mode: "canvas",
      rows: 4,
      cols: 6,
      canvasWidth: 1200,
      canvasHeight: 800,
      gridSize: 20,
      occupancyMode: "individual",
      seatPrefix: "204-",
      floorPlanDataUrl: null,
      seats: [
        { id: "c1", label: "S1", kind: "seat", row: 0, col: 0, xPct: 10, yPct: 10, x: 100, y: 100, w: 100, h: 72, rotation: 90, seatCount: 1 },
        { id: "c2", label: "S2", kind: "seat", row: 0, col: 1, xPct: 20, yPct: 10, x: 220, y: 100, w: 100, h: 72, seatCount: 1 },
        { id: "c3", label: "S3", kind: "seat", row: 0, col: 2, xPct: 40, yPct: 10, x: 440, y: 100, w: 100, h: 72, seatCount: 1 },
      ],
    };

    const validated = validateLabBlueprints([rawCanvas]);
    assert.equal(validated.ok, true);
    if (!validated.ok) return;
    assert.equal(validated.blueprints[0].mode, "canvas");
    assert.equal(validated.blueprints[0].occupancyMode, "individual");
    assert.equal(validated.blueprints[0].seats[0].rotation, 90);

    // Selective renumbering only touches selected IDs
    const renumbered = renumberLabSeats(validated.blueprints[0], {
      scheme: "custom",
      customPrefix: "W-",
      onlySeatIds: new Set(["c2", "c3"]),
    });
    assert.deepEqual(
      renumbered.seats.map((s) => s.label),
      ["S1", "W-01", "W-02"],
    );

    // Individual mode always reports seat fit as "ok" even if team metadata has 3 members
    const fit = evaluateTeamSeatFit(
      renumbered,
      renumbered.seats[0],
      { id: "t1", name: "Solo", lab: "Lab 204", seat: "S1", category: "official", lastSeenAt: null, memberCount: 3 },
      new Map(),
    );
    assert.equal(fit.status, "ok");

    // Spaced auto-fill in canvas mode skips c2 (120px away from c1 < 160px) and picks c3 (340px away)
    const plan = planAutoFillSeats(
      renumbered,
      [
        { id: "t1", name: "Alpha", lab: null, seat: null, category: "official", lastSeenAt: null },
        { id: "t2", name: "Beta", lab: null, seat: null, category: "official", lastSeenAt: null },
      ],
      [renumbered],
      { spaced: true },
    );
    assert.deepEqual(plan, [
      { teamId: "t1", lab: "Lab 204", seat: "S1" },
      { teamId: "t2", lab: "Lab 204", seat: "W-02" },
    ]);
  });

  it("generates valid L-shape, U-shape, and Island Cluster weird-lab canvas presets", () => {
    for (const shape of ["l-shape", "u-shape", "islands"] as const) {
      const items = generateCanvasShapePreset(shape, { prefix: "301-", seatCount: 3 });
      const pcCount = items.filter((s) => s.kind === "seat").length;
      const landmarkOrDesk = items.filter((s) => s.kind !== "seat").length;
      assert.ok(pcCount >= 15, `${shape} should create at least 15 PCs`);
      assert.ok(landmarkOrDesk >= 2, `${shape} should include orientation landmarks/walls`);
      const validated = validateLabBlueprints([
        {
          id: `lab-${shape}`,
          name: `Lab ${shape}`,
          mode: "canvas",
          rows: 4,
          cols: 6,
          canvasWidth: 1200,
          canvasHeight: 800,
          floorPlanDataUrl: null,
          seats: items,
        },
      ]);
      assert.equal(validated.ok, true, `${shape} preset must pass validateLabBlueprints`);
    }
  });

  it("validates and clamps per-lab default seat/desk dimensions and rowStampGap without breaking legacy blueprints", () => {
    const validated = validateLabBlueprints([
      {
        id: "lab-sized",
        name: "Lab 305",
        mode: "canvas",
        rows: 4,
        cols: 6,
        canvasWidth: 1600,
        canvasHeight: 800,
        defaultSeatWidth: 140,
        defaultSeatHeight: 80,
        defaultDeskWidth: 200,
        defaultDeskHeight: 90,
        rowStampGap: 36,
        floorPlanDataUrl: null,
        seats: [],
      },
      {
        id: "lab-malformed",
        name: "Lab Legacy",
        mode: "canvas",
        rows: 4,
        cols: 6,
        defaultSeatWidth: null,
        defaultSeatHeight: "80",
        defaultDeskWidth: 9999,
        defaultDeskHeight: 5,
        rowStampGap: -20,
        floorPlanDataUrl: null,
        seats: [],
      },
    ]);
    assert.equal(validated.ok, true);
    if (!validated.ok) return;

    const sized = validated.blueprints[0];
    assert.deepEqual(getLabDefaultSeatSize(sized), { w: 140, h: 80 });
    assert.deepEqual(getLabDefaultDeskSize(sized), { w: 200, h: 90 });
    assert.equal(getLabRowStampGap(sized), 36);

    const malformed = validated.blueprints[1];
    assert.equal(malformed.defaultSeatWidth, undefined);
    assert.equal(malformed.defaultSeatHeight, undefined);
    assert.deepEqual(getLabDefaultSeatSize(malformed), { w: 100, h: 72 });
    assert.deepEqual(getLabDefaultDeskSize(malformed), { w: 480, h: 24 });
    assert.equal(getLabRowStampGap(malformed), 0);
  });

  it("stamps rows with custom seat dimensions and gap", () => {
    const row = createCanvasSeatRow({
      existingSeats: [],
      startX: 40,
      startY: 60,
      count: 3,
      direction: "horizontal",
      canvasWidth: 1200,
      canvasHeight: 800,
      seatWidth: 140,
      seatHeight: 80,
      gap: 30,
      prefix: "305-",
      idSeed: "r1",
    });
    assert.equal(row.length, 3);
    assert.equal(row[0].w, 140);
    assert.equal(row[0].h, 80);
    assert.equal(row[0].x, 40);
    assert.equal(row[1].x, 40 + 140 + 30);
    assert.equal(row[2].x, 40 + 2 * (140 + 30));
    // Wall clamping with custom seat dimensions and gap keeps all stamped seats inside canvas bounds
    const wallRow = createCanvasSeatRow({
      existingSeats: [],
      startX: 1000,
      startY: 60,
      count: 3,
      direction: "horizontal",
      canvasWidth: 1200,
      canvasHeight: 800,
      seatWidth: 140,
      seatHeight: 80,
      gap: 30,
      prefix: "305-",
      idSeed: "r2",
    });
    assert.equal(wallRow[0].x, 1000);
    assert.equal(wallRow[1].x, 1060); // clamped to 1200 - 140
    assert.equal(wallRow[2].x, 1060);
  });

  it("batch-updates size, chairs, buffer status, and default resets while clamping to bounds and protecting non-seats", () => {
    const seats = [
      { id: "s1", label: "PC-01", kind: "seat" as const, row: 0, col: 0, xPct: 10, yPct: 10, x: 100, y: 100, w: 100, h: 72, seatCount: 1 },
      { id: "s2", label: "PC-02", kind: "seat" as const, row: 0, col: 1, xPct: 90, yPct: 10, x: 740, y: 100, w: 100, h: 72, seatCount: 1 },
      { id: "d1", label: "Desk", kind: "desk" as const, row: 0, col: 2, xPct: 50, yPct: 50, x: 300, y: 300, w: 120, h: 60 },
    ];
    const selected = new Set(["s1", "s2", "d1"]);

    // Expanding s2 near the 800px right edge shifts x inward so s2 stays inside canvas bounds;
    // seatCount & blocked only apply to seats, never desks.
    const resized = batchUpdateCanvasItems(
      seats,
      selected,
      { w: 140, h: 80, seatCount: 3, blocked: true },
      { width: 800, height: 600 },
    );
    assert.equal(resized[0].w, 140);
    assert.equal(resized[0].h, 80);
    assert.equal(resized[0].seatCount, 3);
    assert.equal(resized[0].blocked, true);

    assert.equal(resized[1].w, 140);
    assert.equal(resized[1].x, 660); // 800 - 140
    assert.equal(resized[1].blocked, true);

    assert.equal(resized[2].w, 140);
    assert.equal(resized[2].h, 80);
    assert.equal(resized[2].seatCount, undefined);
    assert.equal(resized[2].blocked, undefined);

    // Reset to lab defaults restores seats and desks to their own defaults
    const reset = batchUpdateCanvasItems(
      resized,
      selected,
      { resetToDefaults: { seat: { w: 80, h: 56 }, desk: { w: 160, h: 50 } }, blocked: false },
      { width: 800, height: 600 },
    );
    assert.equal(reset[0].w, 80);
    assert.equal(reset[0].h, 56);
    assert.equal(reset[0].blocked, undefined);
    assert.equal(reset[2].w, 160);
    assert.equal(reset[2].h, 50);

    // Partial single-axis resize (w-only) preserves heterogeneous heights on seats vs desks
    const widthOnly = batchUpdateCanvasItems(
      reset,
      selected,
      { w: 132 },
      { width: 800, height: 600 },
    );
    assert.equal(widthOnly[0].w, 132);
    assert.equal(widthOnly[0].h, 56);
    assert.equal(widthOnly[2].w, 132);
    assert.equal(widthOnly[2].h, 50);

    // Per-kind minimum clamping & malformed NaN/out-of-range inputs
    const clampedMin = batchUpdateCanvasItems(
      widthOnly,
      selected,
      { w: -10, h: 0, seatCount: 99 },
      { width: 800, height: 600 },
    );
    assert.equal(clampedMin[0].w, 64); // MIN_SEAT_WIDTH
    assert.equal(clampedMin[0].h, 48); // MIN_SEAT_HEIGHT
    assert.equal(clampedMin[0].seatCount, 6); // MAX_SEAT_CHAIRS
    assert.equal(clampedMin[2].w, 20); // non-seat min
    assert.equal(clampedMin[2].h, 20);
    const nanPatch = batchUpdateCanvasItems(
      clampedMin,
      selected,
      { w: Number.NaN, h: Number.POSITIVE_INFINITY },
      { width: 800, height: 600 },
    );
    assert.equal(nanPatch, clampedMin);

    // onlyKind restricts size changes to seats while leaving desks intact; repeated no-op returns original reference
    const seatsOnly = batchUpdateCanvasItems(
      reset,
      selected,
      { w: 120, h: 76, onlyKind: "seat" },
      { width: 800, height: 600 },
    );
    assert.equal(seatsOnly[0].w, 120);
    assert.equal(seatsOnly[2].w, 160);
    const noop = batchUpdateCanvasItems(
      seatsOnly,
      selected,
      { w: 120, h: 76, onlyKind: "seat" },
      { width: 800, height: 600 },
    );
    assert.equal(noop, seatsOnly);
  });

  it("fits canvas room dimensions tightly around placed items, handles near-max bounds without crushing, and counts items outside proposed bounds", () => {
    const lab: LabBlueprint = {
      id: "lab-fit",
      name: "Lab Fit",
      mode: "canvas",
      rows: 4,
      cols: 6,
      canvasWidth: 2000,
      canvasHeight: 1200,
      gridSize: 20,
      floorPlanDataUrl: null,
      seats: [
        { id: "s1", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 25, yPct: 25, x: 500, y: 400, w: 100, h: 72 },
        { id: "s2", label: "PC-02", kind: "seat", row: 0, col: 1, xPct: 50, yPct: 50, x: 900, y: 620, w: 100, h: 72 },
      ],
    };

    assert.equal(countItemsOutsideBounds(lab, 900, 600), 1);
    assert.equal(countItemsOutsideBounds(lab, 1200, 800), 0);

    const fitted = fitCanvasToContent(lab, 80);
    // Content spans 500..1000 (w=500) and 400..692 (h=292); with 80px padding => 660 × 460 (grid-snapped)
    assert.equal(fitted.canvasWidth, 660);
    assert.equal(fitted.canvasHeight, 460);
    assert.equal(fitted.seats[0].id, "s1");
    assert.equal(fitted.seats[0].x, 80);
    assert.equal(fitted.seats[0].y, 80);
    assert.equal(fitted.seats[1].x, 480);
    assert.equal(fitted.seats[1].y, 300);

    // Re-fitting an already fitted lab returns the exact same reference (no redundant undo step)
    assert.equal(fitCanvasToContent(fitted, 80), fitted);

    // Content spanning 3560px near MAX_CANVAS_WIDTH (3600) centers with 20px margin instead of crushing right item
    const hugeLab: LabBlueprint = {
      ...lab,
      canvasWidth: 3600,
      seats: [
        { id: "h1", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 1, yPct: 10, x: 0, y: 100, w: 100, h: 72 },
        { id: "h2", label: "PC-02", kind: "seat", row: 0, col: 1, xPct: 98, yPct: 10, x: 3460, y: 100, w: 100, h: 72 },
      ],
    };
    const fittedHuge = fitCanvasToContent(hugeLab, 80);
    assert.equal(fittedHuge.canvasWidth, 3600);
    assert.equal(fittedHuge.seats[0].x, 20);
    assert.equal(fittedHuge.seats[1].x, 3480);
    assert.equal(fittedHuge.seats[1].x! - fittedHuge.seats[0].x!, 3460);

    // Empty lab is returned unchanged
    const empty = ensureCanvasLab({ ...lab, seats: [] });
    const fittedEmpty = fitCanvasToContent(empty);
    assert.equal(fittedEmpty.canvasWidth, empty.canvasWidth);
    assert.equal(fittedEmpty.canvasHeight, empty.canvasHeight);
  });
});
