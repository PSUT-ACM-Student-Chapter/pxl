import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LabBlueprint } from "./icpc-seat-map";
import { suggestNextOpenSeat } from "./icpc-seat-suggest";

const SAMPLE_BLUEPRINTS: LabBlueprint[] = [
  {
    id: "lab-301",
    name: "Lab 301",
    mode: "grid",
    rows: 2,
    cols: 2,
    floorPlanDataUrl: null,
    seats: [
      { id: "s1", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 10, yPct: 10 },
      { id: "s2", label: "PC-02", kind: "seat", row: 0, col: 1, xPct: 50, yPct: 10, blocked: true },
      { id: "s3", label: "PC-03", kind: "seat", row: 1, col: 0, xPct: 10, yPct: 50 },
      { id: "d1", label: "Proctor", kind: "landmark", row: 1, col: 1, xPct: 50, yPct: 50 },
    ],
  },
  {
    id: "lab-302",
    name: "Lab 302",
    mode: "grid",
    rows: 1,
    cols: 1,
    floorPlanDataUrl: null,
    seats: [{ id: "s4", label: "PC-01", kind: "seat", row: 0, col: 0, xPct: 10, yPct: 10 }],
  },
];

describe("icpc-seat-suggest", () => {
  it("picks the first unoccupied non-blocked blueprint PC station across labs", () => {
    const first = suggestNextOpenSeat(
      [{ lab: "lab 301", seat: "pc-01" }],
      SAMPLE_BLUEPRINTS,
    );
    // Skips PC-01 (occupied) and PC-02 (blocked) -> picks PC-03
    assert.deepEqual(first, { lab: "Lab 301", seat: "PC-03", source: "blueprint" });

    const overflow = suggestNextOpenSeat(
      [
        { lab: "Lab 301", seat: "PC-01" },
        { lab: "Lab 301", seat: "PC-03" },
      ],
      SAMPLE_BLUEPRINTS,
    );
    assert.deepEqual(overflow, { lab: "Lab 302", seat: "PC-01", source: "blueprint" });
  });

  it("falls back to incrementing numbered seats when no blueprints exist", () => {
    const next = suggestNextOpenSeat(
      [
        { lab: "Lab 301", seat: "PC-01" },
        { lab: "Lab 301", seat: "PC-09" },
      ],
      [],
    );
    assert.deepEqual(next, { lab: "Lab 301", seat: "PC-10", source: "sequence" });

    const padded = suggestNextOpenSeat([{ lab: "Hall A", seat: "A-04" }], []);
    assert.deepEqual(padded, { lab: "Hall A", seat: "A-05", source: "sequence" });

    assert.equal(suggestNextOpenSeat([], []), null);
  });
});
