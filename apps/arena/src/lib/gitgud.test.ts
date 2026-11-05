import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePosition, positionLabel, positionTag } from "./gitgud";

test("BY LETTER positions round-trip through the stored topic", () => {
  assert.equal(positionTag("div2", "D"), "@div2:D");
  assert.deepEqual(parsePosition("@div2:D"), { div: "div2", letter: "D" });
  assert.equal(positionLabel(parsePosition("@edu:B")!), "Educational B");
  // Ordinary topics and junk aren't positions.
  assert.equal(parsePosition("greedy"), null);
  assert.equal(parsePosition(null), null);
  assert.equal(parsePosition("@div9:D"), null);
  assert.equal(parsePosition("@div2:Z"), null);
});
