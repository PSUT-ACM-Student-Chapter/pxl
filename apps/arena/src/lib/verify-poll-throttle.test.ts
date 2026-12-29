import assert from "node:assert/strict";
import { test } from "node:test";
import { HandlePollThrottle } from "./verify-poll-throttle";

test("HandlePollThrottle enforces per-user gap, global concurrency, and post-completion global gap", () => {
  const throttle = new HandlePollThrottle({ userGapMs: 10_000, globalGapMs: 5_000, maxTrackedUsers: 10 });

  assert.equal(throttle.tryAcquirePoll("u1", 10_000), true);
  // While u1 is in-flight, both u1 (manual/poll) and u2 (global) are blocked.
  assert.equal(throttle.tryAcquireManual("u1"), false);
  assert.equal(throttle.tryAcquirePoll("u2", 10_500), false);

  // Release after a 6-second CF call at t=16_000; global post-completion gap lasts until t=21_000.
  throttle.releasePoll("u1", true, 16_000);
  assert.equal(throttle.tryAcquirePoll("u2", 18_000), false, "post-completion global gap blocks immediate next poll");
  assert.equal(throttle.tryAcquirePoll("u2", 21_000), true, "another user can poll once post-completion gap elapses");

  // Releasing without hitting CF (e.g. no active check row) does not push the global cooldown forward.
  throttle.releasePoll("u2", false, 21_100);
  assert.equal(throttle.tryAcquirePoll("u3", 21_200), true);
  throttle.releasePoll("u3", true, 22_000);

  // Same user u1 was recorded at t=10_000, so at t=28_000 (after global gap) u1 can poll again.
  assert.equal(throttle.tryAcquirePoll("u1", 28_000), true);
  throttle.releasePoll("u1", true, 28_500);
  // Immediately after, u1 is blocked by per-user gap even after global gap expires.
  assert.equal(throttle.tryAcquirePoll("u1", 34_000), false);
  assert.equal(throttle.tryAcquirePoll("u1", 38_000), true);
  throttle.releasePoll("u1", false, 38_000);
});

test("HandlePollThrottle hard-caps tracked user map size even under tight bursts", () => {
  const throttle = new HandlePollThrottle({ userGapMs: 60_000, globalGapMs: 0, maxTrackedUsers: 5 });
  for (let i = 0; i < 20; i++) {
    assert.equal(throttle.tryAcquirePoll(`user-${i}`, 100_000 + i), true);
    throttle.releasePoll(`user-${i}`, false, 100_000 + i);
    assert.ok(throttle.trackedUserCount <= 5, `tracked map size ${throttle.trackedUserCount} exceeded cap 5`);
  }
  assert.equal(throttle.trackedUserCount, 5);
});
