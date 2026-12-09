import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyGp, parseTleExport, tlePoints } from "./tle-legacy-rules";

test("TLE points follow the bot's table and clamp at both ends", () => {
  assert.deepEqual([-700, -400, -300, -100, 0, 100, 200, 300, 800].map(tlePoints), [1, 1, 2, 5, 8, 12, 17, 23, 23]);
});

test("legacy GP is the Arena base GP with no bonuses", () => {
  assert.equal(legacyGp([0]), 15); // 10 × 1.5 at your own rating
  assert.equal(legacyGp([300]), 30); // 20 × 1.5
  assert.equal(legacyGp([-300]), 8); // 5 × 1.5, rounded
  assert.equal(legacyGp([3000]), 60); // capped at 40 × 1.5
  assert.equal(legacyGp([-3000]), 2); // floor of 1 × 1.5, rounded
  assert.equal(legacyGp([0, 300]), 45);
  assert.equal(legacyGp([]), 0);
});

test("the export parses, converts and flags score mismatches", () => {
  const r = parseTleExport(
    JSON.stringify([
      { discordId: "231468572856025098", handles: ["DarkVoidd"], score: 31, deltas: [0, 300] },
      { discordId: "262951118227767296", handles: ["zei"], score: 99, deltas: [0] },
    ]),
  );
  assert.ok(r.ok);
  assert.deepEqual(r.rows[0], { discordId: "231468572856025098", handles: ["DarkVoidd"], solved: 2, gp: 45 });
  assert.deepEqual(r.mismatches, ["zei"]);
});

test("bad exports are refused", () => {
  assert.equal(parseTleExport("mkdir -p ~/tle-archive").ok, false);
  assert.equal(parseTleExport("[]").ok, false);
  assert.equal(parseTleExport(JSON.stringify([{ discordId: "abc", handles: [], score: 0, deltas: [] }])).ok, false);
  assert.equal(parseTleExport(JSON.stringify([{ discordId: "12345", handles: [], score: 1, deltas: [1.5] }])).ok, false);
  const dup = { discordId: "12345", handles: [], score: 0, deltas: [] };
  assert.equal(parseTleExport(JSON.stringify([dup, dup])).ok, false);
});
