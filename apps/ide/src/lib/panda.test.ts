import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BO_DUCK_PROFILE,
  BO_IDE_LINES,
  BO_PET_LINES,
  BO_PROFILE,
  boIdeCameoChance,
  matchesBoRunTrigger,
  matchesBoSecretQuery,
  pickBoIdeLine,
  replyAsBo,
} from "./panda";
import { pickRunFinishedReaction } from "./rubber-duck";

describe("Secret panda Bo (IDE)", () => {
  it("defines Bo's profile, duck guest persona, and lines", () => {
    assert.equal(BO_PROFILE.name, "Bo");
    assert.equal(BO_DUCK_PROFILE.id, "bo");
    assert.ok(BO_PET_LINES.length >= 3);
    assert.ok(BO_IDE_LINES.length >= 3);
  });

  it("matches secret duck queries and Beijing/World Finals run triggers", () => {
    assert.equal(matchesBoSecretQuery("panda"), true);
    assert.equal(matchesBoSecretQuery("Hey Bo"), true);
    assert.equal(matchesBoSecretQuery("world finals"), true);
    assert.equal(matchesBoSecretQuery("wrong answer"), false);

    assert.equal(matchesBoRunTrigger('// Beijing 2018\nint main(){}', ""), true);
    assert.equal(matchesBoRunTrigger("int main(){}", "Hello World Finals!"), true);
    assert.equal(matchesBoRunTrigger("int main(){}", "42"), false);
  });

  it("boosts IDE cameo chance at late night and 20:18 Amman time", () => {
    const afternoon = new Date("2026-05-01T14:00:00Z");
    assert.equal(boIdeCameoChance(afternoon), 0.025);

    const lateNight = new Date("2026-05-01T23:00:00Z");
    assert.equal(boIdeCameoChance(lateNight), 0.06);

    const beijingMinute = new Date("2026-05-01T17:18:00Z");
    assert.equal(boIdeCameoChance(beijingMinute), 0.35);
    assert.equal(pickBoIdeLine(beijingMinute).id, "bo-ide-2018");
  });

  it("replies in character as Bo in rubber-duck chat", () => {
    assert.match(replyAsBo("getting TLE in my loop", 0), /clock|O\(N/i);
    assert.match(replyAsBo("int overflow on mod", 0), /64-bit|long long/i);
    const first = replyAsBo("something feels off", 0);
    const second = replyAsBo("still off", 0, first);
    assert.notEqual(second, first);
  });

  it("triggers Bo on clean runs when boTrigger is set or on a rare secret roll", () => {
    const triggered = pickRunFinishedReaction("success", 1, { boTrigger: true, rand: () => 0.5 });
    assert.ok(triggered);
    assert.equal(triggered.buddy, "bo");

    const rareRoll = pickRunFinishedReaction("success", 2, { rand: () => 0.01 });
    assert.ok(rareRoll);
    assert.equal(rareRoll.buddy, "bo");

    // Retry outcomes never trigger Bo
    const retry = pickRunFinishedReaction("retry", 3, { boTrigger: true, force: true, rand: () => 0.1 });
    assert.ok(retry);
    assert.notEqual(retry.buddy, "bo");
  });
});
