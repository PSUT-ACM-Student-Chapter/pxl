import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SETUP_ORDER,
  moveSetupBlock,
  normalizeSetupOrder,
  parseSetupOrder,
  sameSetupOrder,
  SETUP_BLOCK_IDS,
  shiftSetupBlock,
} from "./setup-blocks";

test("default setup order places Discord right after handle verification", () => {
  assert.deepEqual(DEFAULT_SETUP_ORDER, ["handle", "discord", "apikey", "settings", "notifications"]);
});

test("normalizeSetupOrder handles invalid input, duplicates, and missing sections", () => {
  assert.deepEqual(normalizeSetupOrder(null), DEFAULT_SETUP_ORDER);
  assert.deepEqual(normalizeSetupOrder(["notifications", "bogus", "discord", "discord"]), [
    "notifications",
    "discord",
    "handle",
    "apikey",
    "settings",
  ]);
});

test("parseSetupOrder accepts exact permutations and rejects partial, duplicate, or unknown arrays", () => {
  const reversed = [...SETUP_BLOCK_IDS].reverse();
  assert.deepEqual(parseSetupOrder(reversed), reversed);
  assert.equal(parseSetupOrder(["handle", "discord"]), null);
  assert.equal(parseSetupOrder(["handle", "discord", "apikey", "settings", "bogus"]), null);
  assert.equal(parseSetupOrder(["handle", "handle", "apikey", "settings", "notifications"]), null);
  assert.equal(parseSetupOrder(null), null);
});

test("moveSetupBlock, shiftSetupBlock, and sameSetupOrder behave as expected", () => {
  const moved = moveSetupBlock(DEFAULT_SETUP_ORDER, "notifications", "discord");
  assert.deepEqual(moved, ["handle", "notifications", "discord", "apikey", "settings"]);
  assert.deepEqual(shiftSetupBlock(DEFAULT_SETUP_ORDER, "discord", -1), ["discord", "handle", "apikey", "settings", "notifications"]);
  assert.deepEqual(shiftSetupBlock(DEFAULT_SETUP_ORDER, "handle", -1), DEFAULT_SETUP_ORDER);
  assert.equal(sameSetupOrder(DEFAULT_SETUP_ORDER, [...DEFAULT_SETUP_ORDER]), true);
  assert.equal(sameSetupOrder(DEFAULT_SETUP_ORDER, moved), false);
});
