import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BO_ARENA_LINES,
  BO_PET_LINES,
  BO_PROFILE,
  ammanClock,
  boCameoChance,
  matchesBoSecretQuery,
  pickBoArenaLine,
} from "./panda";

describe("Secret panda Bo (Arena)", () => {
  it("defines Bo's profile, pet lines, and Arena lines", () => {
    assert.equal(BO_PROFILE.name, "Bo");
    assert.ok(BO_PET_LINES.length >= 3);
    assert.ok(BO_ARENA_LINES.length >= 5);
  });

  it("matches secret queries for Bo, panda, Beijing, and World Finals", () => {
    assert.equal(matchesBoSecretQuery("panda"), true);
    assert.equal(matchesBoSecretQuery("Beijing"), true);
    assert.equal(matchesBoSecretQuery("bo"), true);
    assert.equal(matchesBoSecretQuery("ICPC 2018"), true);
    assert.equal(matchesBoSecretQuery("world finals"), true);
    assert.equal(matchesBoSecretQuery("binary search"), false);
    assert.equal(matchesBoSecretQuery("leaderboard"), false);
  });

  it("boosts Bo's cameo chance on contest pages, late night, and 20:18 Amman time", () => {
    // 14:00 UTC = 17:00 Amman (regular afternoon)
    const afternoon = new Date("2026-05-01T14:00:00Z");
    assert.equal(boCameoChance("/", afternoon), 0.025);
    assert.equal(boCameoChance("/icpc/spring", afternoon), 0.08);
    assert.equal(boCameoChance("/contest-mode", afternoon), 0);

    // 23:00 UTC = 02:00 Amman (late night)
    const lateNight = new Date("2026-05-01T23:00:00Z");
    assert.equal(ammanClock(lateNight).hour, 2);
    assert.equal(boCameoChance("/", lateNight), 0.06);

    // 17:18 UTC = 20:18 Amman (2018 nod!)
    const beijingMinute = new Date("2026-05-01T17:18:00Z");
    assert.deepEqual(ammanClock(beijingMinute), { hour: 20, minute: 18 });
    assert.equal(boCameoChance("/", beijingMinute), 0.35);
    assert.equal(pickBoArenaLine("/", beijingMinute).id, "bo-2018");
  });

  it("avoids repeating the previous Bo line", () => {
    const afternoon = new Date("2026-05-01T14:00:00Z");
    const first = pickBoArenaLine("/icpc", afternoon, undefined, () => 0.1);
    const second = pickBoArenaLine("/icpc", afternoon, first.id, () => 0.1);
    assert.notEqual(second.id, first.id);
  });
});
