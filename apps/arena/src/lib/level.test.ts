import assert from "node:assert/strict";
import { test } from "node:test";
import { levelFor } from "./level";

test("levels need 100 GP more each time", () => {
  assert.deepEqual(levelFor(0), { level: 1, into: 0, need: 100, progress: 0 });
  assert.equal(levelFor(99).level, 1);
  assert.equal(levelFor(100).level, 2);
  assert.equal(levelFor(299).level, 2);
  assert.equal(levelFor(300).level, 3);
  assert.deepEqual(levelFor(450), { level: 3, into: 150, need: 300, progress: 0.5 });
  assert.equal(levelFor(-5).level, 1);
});

test("next Codeforces rank", async () => {
  const { nextCfRank } = await import("./level");
  assert.deepEqual(nextCfRank(1500), { name: "Expert", at: 1600, need: 100, progress: 0.5 });
  assert.equal(nextCfRank(1100)?.name, "Pupil");
  assert.equal(nextCfRank(3500), null);
  assert.equal(nextCfRank(null), null);
});
