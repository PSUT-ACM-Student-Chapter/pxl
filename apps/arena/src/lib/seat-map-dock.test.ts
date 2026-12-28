import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampFloatingDockPos,
  DEFAULT_TOOL_DOCK_PREFS,
  DOCK_EDGE_MARGIN_PX,
  DOCK_SNAP_THRESHOLD_PX,
  nextDockEdge,
  parseToolDockPrefs,
  resolveDockSnapEdge,
} from "./seat-map-dock";

describe("seat-map-dock", () => {
  it("clamps floating coordinates strictly inside viewport bounds", () => {
    const clampedNeg = clampFloatingDockPos(-100, -50, 140, 320, 1280, 720, 12);
    assert.deepEqual(clampedNeg, { x: DOCK_EDGE_MARGIN_PX, y: DOCK_EDGE_MARGIN_PX });

    const clampedFar = clampFloatingDockPos(2000, 1500, 140, 320, 1280, 720, 12);
    assert.deepEqual(clampedFar, {
      x: 1280 - 140 - DOCK_EDGE_MARGIN_PX,
      y: 720 - 320 - DOCK_EDGE_MARGIN_PX,
    });

    // Respects custom top inset and non-finite inputs
    const clampedNaN = clampFloatingDockPos(Number.NaN, Number.POSITIVE_INFINITY, 100, 200, 800, 600, 56);
    assert.deepEqual(clampedNaN, { x: DOCK_EDGE_MARGIN_PX, y: 56 });
  });

  it("handles tiny viewports smaller than the dock without throwing or returning NaN", () => {
    const res = clampFloatingDockPos(50, 50, 300, 600, 240, 400, 12);
    assert.deepEqual(res, { x: DOCK_EDGE_MARGIN_PX, y: DOCK_EDGE_MARGIN_PX });
  });

  it("snaps to nearest edge at exact threshold boundary and stays floating beyond it", () => {
    assert.equal(resolveDockSnapEdge(DOCK_SNAP_THRESHOLD_PX, 200, 120, 300, 1280, 800), "left");
    assert.equal(resolveDockSnapEdge(DOCK_SNAP_THRESHOLD_PX + 1, 200, 120, 300, 1280, 800), "floating");
    assert.equal(resolveDockSnapEdge(1116, 200, 120, 300, 1280, 800), "right");
    assert.equal(resolveDockSnapEdge(500, 480, 120, 300, 1280, 800), "bottom");
    assert.equal(resolveDockSnapEdge(400, 180, 120, 300, 1280, 800), "floating");
  });

  it("allows floating a tall vertical dock on a shorter 768p viewport without false bottom-snapping", () => {
    // 520px tall stage with a 496px tall vertical dock clamped to y=12 (distBottom = 12px)
    assert.equal(
      resolveDockSnapEdge(400, 12, 140, 496, 1280, 520, DOCK_SNAP_THRESHOLD_PX, { x: 430, y: 60 }),
      "floating",
    );
    assert.equal(
      resolveDockSnapEdge(400, 12, 140, 496, 1280, 520, DOCK_SNAP_THRESHOLD_PX),
      "floating",
    );
    // Genuine drag to bottom edge still snaps to bottom when pointer reaches bottom zone
    assert.equal(
      resolveDockSnapEdge(400, 12, 140, 496, 1280, 520, DOCK_SNAP_THRESHOLD_PX, { x: 430, y: 490 }),
      "bottom",
    );
  });

  it("cycles dock edges cleanly left -> bottom -> right -> left", () => {
    assert.equal(nextDockEdge("left"), "bottom");
    assert.equal(nextDockEdge("bottom"), "right");
    assert.equal(nextDockEdge("right"), "left");
    assert.equal(nextDockEdge("floating"), "left");
  });

  it("parses valid and malformed localStorage JSON safely (rejecting null/empty/boolean coords)", () => {
    assert.deepEqual(parseToolDockPrefs(null), DEFAULT_TOOL_DOCK_PREFS);
    assert.deepEqual(parseToolDockPrefs("{bad json"), DEFAULT_TOOL_DOCK_PREFS);
    assert.deepEqual(parseToolDockPrefs("[]"), DEFAULT_TOOL_DOCK_PREFS);
    assert.deepEqual(
      parseToolDockPrefs(
        JSON.stringify({ mode: "bottom", compact: true, x: 240.6, y: -10, drawerSide: "left" }),
      ),
      { mode: "bottom", compact: true, x: 241, y: 0, drawerSide: "left" },
    );
    assert.deepEqual(
      parseToolDockPrefs(JSON.stringify({ mode: "top", compact: "yes", x: "nope", drawerSide: "center" })),
      DEFAULT_TOOL_DOCK_PREFS,
    );
    assert.deepEqual(
      parseToolDockPrefs(JSON.stringify({ mode: "floating", x: null, y: "" })),
      { ...DEFAULT_TOOL_DOCK_PREFS, mode: "floating" },
    );
    assert.deepEqual(
      parseToolDockPrefs(JSON.stringify({ mode: "floating", x: false, y: true })),
      { ...DEFAULT_TOOL_DOCK_PREFS, mode: "floating" },
    );
  });
});
