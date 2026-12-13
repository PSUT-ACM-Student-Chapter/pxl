import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DUCK_BUDDIES, DUCK_BUDDY_IDS, DUCK_QUICK_PROMPTS, pickRunFinishedReaction, replyToDuckMessage } from "./rubber-duck";

describe("IDE rubber-duck debugging buddies", () => {
  it("defines Luna, Whiskers, Socks, and Quackers with distinct voices and quick prompts", () => {
    assert.deepEqual([...DUCK_BUDDY_IDS], ["luna", "whiskers", "socks", "quackers"]);
    for (const id of DUCK_BUDDY_IDS) {
      const b = DUCK_BUDDIES[id];
      assert.ok(b.greeting.length > 10);
      assert.ok(b.squeakLine.length > 5);
      assert.ok(b.celebration.length > 10);
    }
    assert.ok(DUCK_QUICK_PROMPTS.length >= 4);
  });

  it("returns keyword-tailored Socratic debugging replies for common CP bugs", () => {
    const tle = replyToDuckMessage("whiskers", "I am getting TLE in my loop", 0);
    assert.match(tle, /complexity|loop|O\(N/i);

    const overflow = replyToDuckMessage("luna", "maybe int overflow on 1e9 multiplication", 0);
    assert.match(overflow, /overflow|long long|1LL/i);

    const crash = replyToDuckMessage("socks", "getting a segfault out of bounds", 0);
    assert.match(crash, /indices|empty|i = 0/i);

    const quack = replyToDuckMessage("quackers", "my bfs graph is wrong", 0);
    assert.match(quack, /quack/i);

    const hi = replyToDuckMessage("luna", "hi luna", 0);
    assert.doesNotMatch(hi, /binary search/i);

    const waFor = replyToDuckMessage("luna", "Wrong Answer for n = 5", 0);
    assert.match(waFor, /WA|trace/i);
  });

  it("rotates general Socratic prompts without repeating the last reply", () => {
    const first = replyToDuckMessage("luna", "my code is acting weird", 0);
    const second = replyToDuckMessage("luna", "still acting weird", 0, first);
    assert.notEqual(second, first);
    assert.equal(replyToDuckMessage("socks", "   ", 0), DUCK_BUDDIES.socks.greeting);
  });

  it("pickRunFinishedReaction randomly triggers Quackers quacks or cat meows and can stay quiet", () => {
    assert.equal(pickRunFinishedReaction("success", 1, { rand: () => 0.99 }), null);

    const duckRetry = pickRunFinishedReaction("retry", 2, { force: true, rand: () => 0.1 });
    assert.ok(duckRetry);
    assert.equal(duckRetry.buddy, "quackers");
    assert.equal(duckRetry.outcome, "retry");

    const catSuccess = pickRunFinishedReaction("success", 3, { force: true, rand: () => 0.6 });
    assert.ok(catSuccess);
    assert.notEqual(catSuccess.buddy, "quackers");
    assert.equal(catSuccess.outcome, "success");
  });
});
