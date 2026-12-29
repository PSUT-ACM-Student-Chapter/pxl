import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_HOME_LAYOUT,
  HOME_BLOCK_IDS,
  HOME_LAYOUT_PRESETS,
  matchHomePreset,
  moveHomeBlock,
  normalizeHomeLayout,
  normalizeHomeOrder,
  parseHomeLayout,
  presetHomeLayout,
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
  assert.ok(DEFAULT_HOME_LAYOUT.hidden.includes("todo"), "todo card is hidden by default");
  assert.deepEqual(
    HOME_BLOCK_IDS.filter((id) => !DEFAULT_HOME_LAYOUT.hidden.includes(id)),
    ["hiit", "daily", "gitgud", "week"],
    "default home keeps the calm 3-card core plus active HIIT banner",
  );
  const custom = normalizeHomeLayout({ order: ["live-feed", "hiit"], hidden: ["duels", "bogus", "duels"] });
  assert.equal(custom.order[0], "live-feed");
  assert.equal(custom.order[1], "hiit");
  assert.equal(custom.order.length, HOME_BLOCK_IDS.length);
  // live-feed was explicitly present in order (so stays visible); absent default-hidden blocks inherit hidden state.
  assert.deepEqual(custom.hidden, ["duels", "next-round", "training", "todo", "updates"]);
});

test("normalizeHomeLayout keeps newly added opt-in blocks hidden on legacy layouts, but respects explicit opt-in", () => {
  const legacyOrder = HOME_BLOCK_IDS.filter((id) => id !== "todo");
  const fromLegacy = normalizeHomeLayout({ order: legacyOrder, hidden: ["updates", "live-feed"] });
  assert.ok(fromLegacy.hidden.includes("todo"), "legacy layout inherits todo as hidden");
  assert.ok(!fromLegacy.hidden.includes("duels"), "legacy layout keeps explicitly ordered blocks visible");

  const optedIn = normalizeHomeLayout({ order: [...HOME_BLOCK_IDS], hidden: ["updates", "live-feed"] });
  assert.ok(!optedIn.hidden.includes("todo"), "explicitly opted-in layout keeps todo visible");
  assert.ok(!optedIn.hidden.includes("training"), "explicitly opted-in layout keeps training visible");

  const missingOrder = normalizeHomeLayout({ hidden: ["duels"] });
  assert.ok(missingOrder.hidden.includes("todo"), "missing order still inherits default-hidden todo");
  assert.ok(missingOrder.hidden.includes("duels"), "missing order preserves explicit hidden blocks");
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

test("HOME_LAYOUT_PRESETS are all parseable and matchHomePreset identifies presets across available blocks", () => {
  for (const preset of HOME_LAYOUT_PRESETS) {
    const parsed = parseHomeLayout(presetHomeLayout(preset.id));
    assert.ok(parsed, `preset ${preset.id} must be a valid full HomeLayoutConfig`);
    assert.equal(matchHomePreset(parsed), preset.id);
  }
  // Mutating returned preset clone does not mutate HOME_LAYOUT_PRESETS
  const competeClone = presetHomeLayout("compete");
  competeClone.order.reverse();
  competeClone.hidden.push("daily");
  assert.equal(matchHomePreset(presetHomeLayout("compete")), "compete");

  // Differing hidden state & order on an unavailable block ("hiit") is ignored
  const availableWithoutHiit = HOME_BLOCK_IDS.filter((id) => id !== "hiit");
  const baseCompete = presetHomeLayout("compete");
  const shiftedUnavailable = {
    order: ["hiit" as const, ...baseCompete.order.filter((id) => id !== "hiit")],
    hidden: baseCompete.hidden.includes("hiit")
      ? baseCompete.hidden.filter((id) => id !== "hiit")
      : [...baseCompete.hidden, "hiit" as const],
  };
  assert.equal(matchHomePreset(shiftedUnavailable, availableWithoutHiit), "compete");

  // Matching hidden set with swapped visible order does NOT match
  const swappedOrder = presetHomeLayout("all");
  [swappedOrder.order[0], swappedOrder.order[1]] = [swappedOrder.order[1]!, swappedOrder.order[0]!];
  assert.equal(matchHomePreset(swappedOrder), null);

  // Matching order with one extra hidden block does NOT match
  const extraHidden = presetHomeLayout("all");
  extraHidden.hidden.push("daily");
  assert.equal(matchHomePreset(extraHidden), null);

  // Custom layout returns null
  const custom = {
    order: [...HOME_BLOCK_IDS],
    hidden: ["daily", "gitgud"] as (typeof HOME_BLOCK_IDS)[number][],
  };
  assert.equal(matchHomePreset(custom), null);
});
