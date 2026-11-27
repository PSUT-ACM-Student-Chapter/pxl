import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_HOME_LAYOUT,
  HOME_BLOCK_IDS,
  moveHomeBlock,
  normalizeHomeLayout,
  normalizeHomeOrder,
  parseHomeLayout,
  sameHomeLayout,
  shiftHomeBlock,
  toggleHomeBlock,
} from "./home-blocks";

test("normalizeHomeOrder falls back cleanly on empty or invalid input", () => {
  assert.deepEqual(normalizeHomeOrder(null), [...HOME_BLOCK_IDS]);
  assert.deepEqual(normalizeHomeOrder("daily"), [...HOME_BLOCK_IDS]);
  assert.deepEqual(normalizeHomeOrder(["bogus", 42]), [...HOME_BLOCK_IDS]);
});

test("normalizeHomeOrder deduplicates and appends missing blocks in fallback order", () => {
  const fallback = [...HOME_BLOCK_IDS].reverse();
  const res = normalizeHomeOrder(["week", "week", "unknown", "hiit"], fallback);
  assert.equal(res.length, HOME_BLOCK_IDS.length);
  assert.equal(res[0], "week");
  assert.equal(res[1], "hiit");
  assert.equal(new Set(res).size, HOME_BLOCK_IDS.length);
});

test("normalizeHomeLayout preserves valid hidden blocks and falls back cleanly", () => {
  assert.deepEqual(normalizeHomeLayout(null), DEFAULT_HOME_LAYOUT);
  const custom = normalizeHomeLayout({ order: ["live-feed", "hiit"], hidden: ["duels", "bogus", "duels"] });
  assert.equal(custom.order[0], "live-feed");
  assert.equal(custom.order[1], "hiit");
  assert.equal(custom.order.length, HOME_BLOCK_IDS.length);
  assert.deepEqual(custom.hidden, ["duels"]);
});

test("parseHomeLayout validates complete order and valid hidden list", () => {
  const reversed = [...HOME_BLOCK_IDS].reverse();
  assert.deepEqual(parseHomeLayout({ order: reversed, hidden: ["hiit", "live-feed"] }), {
    order: reversed,
    hidden: ["hiit", "live-feed"],
  });
  assert.equal(parseHomeLayout({ order: ["daily", "gitgud"], hidden: [] }), null);
  assert.equal(parseHomeLayout({ order: HOME_BLOCK_IDS, hidden: ["bogus"] }), null);
  assert.equal(parseHomeLayout({ order: HOME_BLOCK_IDS, hidden: ["hiit", "hiit"] }), null);
  assert.equal(parseHomeLayout(null), null);
});

test("moveHomeBlock reorders forward and backward without mutating input", () => {
  const start = [...HOME_BLOCK_IDS];
  const moved = moveHomeBlock(start, "live-feed", "hiit");
  assert.equal(moved[0], "live-feed");
  assert.equal(moved[1], "hiit");
  assert.deepEqual(start, [...HOME_BLOCK_IDS]);
});

test("shiftHomeBlock swaps adjacent items and clamps at edges", () => {
  assert.deepEqual(shiftHomeBlock(HOME_BLOCK_IDS, HOME_BLOCK_IDS[0], -1), [...HOME_BLOCK_IDS]);
  assert.deepEqual(shiftHomeBlock(HOME_BLOCK_IDS, HOME_BLOCK_IDS[HOME_BLOCK_IDS.length - 1], 1), [...HOME_BLOCK_IDS]);
  const shifted = shiftHomeBlock(HOME_BLOCK_IDS, "daily", -1);
  assert.equal(shifted[0], "daily");
  assert.equal(shifted[1], "hiit");
});

test("toggleHomeBlock adds and removes hidden block ids", () => {
  assert.deepEqual(toggleHomeBlock([], "hiit"), ["hiit"]);
  assert.deepEqual(toggleHomeBlock(["hiit", "duels"], "hiit"), ["duels"]);
});

test("sameHomeLayout compares order strictly and hidden as a set", () => {
  assert.equal(
    sameHomeLayout(
      { order: [...HOME_BLOCK_IDS], hidden: ["hiit", "duels"] },
      { order: [...HOME_BLOCK_IDS], hidden: ["duels", "hiit"] },
    ),
    true,
  );
  assert.equal(
    sameHomeLayout(
      { order: [...HOME_BLOCK_IDS], hidden: ["hiit"] },
      { order: [...HOME_BLOCK_IDS], hidden: [] },
    ),
    false,
  );
});
