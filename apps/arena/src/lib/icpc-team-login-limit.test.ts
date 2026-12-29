import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_MAX_IP_LOGIN_ATTEMPTS,
  DEFAULT_MAX_USER_LOGIN_ATTEMPTS,
  TEAM_LOGIN_WINDOW_MS,
  TeamLoginRateLimiter,
} from "./icpc-team-login-limit";

describe("TeamLoginRateLimiter (campus-NAT failed-only login protection)", () => {
  it("locks a team username after 5 failed attempts across any IP and clears on success", () => {
    const limiter = new TeamLoginRateLimiter();
    assert.equal(DEFAULT_MAX_USER_LOGIN_ATTEMPTS, 5);
    assert.equal(DEFAULT_MAX_IP_LOGIN_ATTEMPTS, 400);

    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      assert.deepEqual(
        limiter.check({ contestId: "c1", ip: `10.0.0.${i}`, username: "Team01", nowMs: t0 + i * 100 }),
        { allowed: true },
      );
      limiter.recordFailure({ contestId: "c1", ip: `10.0.0.${i}`, username: "Team01", nowMs: t0 + i * 100 });
    }

    // 6th attempt from yet another IP is blocked by per-(contest, username) cap.
    assert.deepEqual(
      limiter.check({ contestId: "c1", ip: "10.0.0.99", username: "team01", nowMs: t0 + 1_000 }),
      { allowed: false, reason: "user" },
    );

    // Other teams on the same IP are unaffected.
    assert.deepEqual(
      limiter.check({ contestId: "c1", ip: "10.0.0.1", username: "team02", nowMs: t0 + 1_000 }),
      { allowed: true },
    );

    // Window expiry restores access cleanly.
    assert.deepEqual(
      limiter.check({
        contestId: "c1",
        ip: "10.0.0.1",
        username: "team01",
        nowMs: t0 + TEAM_LOGIN_WINDOW_MS + 1_000,
      }),
      { allowed: true },
    );
  });

  it("never counts concurrent/in-flight or successful logins against the campus-NAT IP cap", () => {
    const limiter = new TeamLoginRateLimiter();
    const natIp = "192.168.10.1";
    const t0 = 2_000_000;

    // Simulate 300 teams checking + logging in concurrently behind 1 campus NAT IP.
    for (let i = 0; i < 300; i++) {
      assert.deepEqual(
        limiter.check({
          contestId: "c-nat",
          ip: natIp,
          username: `team_${i}`,
          maxIpAttempts: 10,
          nowMs: t0,
        }),
        { allowed: true },
      );
    }
    for (let i = 0; i < 300; i++) {
      limiter.recordSuccess({ contestId: "c-nat", username: `team_${i}` });
    }

    // Still 0 IP failures recorded -> 10 failures still fit before IP cap kicks in.
    for (let i = 0; i < 10; i++) {
      assert.deepEqual(
        limiter.check({
          contestId: "c-nat",
          ip: natIp,
          username: `typo_${i}`,
          maxIpAttempts: 10,
          nowMs: t0 + 1_000,
        }),
        { allowed: true },
      );
      limiter.recordFailure({
        contestId: "c-nat",
        ip: natIp,
        username: `typo_${i}`,
        nowMs: t0 + 1_000,
      });
    }

    assert.deepEqual(
      limiter.check({
        contestId: "c-nat",
        ip: natIp,
        username: "fresh_team",
        maxIpAttempts: 10,
        nowMs: t0 + 2_000,
      }),
      { allowed: false, reason: "ip" },
    );
  });

  it("blocks parallel brute-force bursts via in-flight per-username reservations and ignores fake usernames in userFailures", () => {
    const limiter = new TeamLoginRateLimiter({ maxUserKeys: 2 });
    const t0 = 3_000_000;

    // Acquire 5 concurrent in-flight slots for the same username -> 6th concurrent request is rejected immediately.
    const leases: Array<() => void> = [];
    for (let i = 0; i < 5; i++) {
      const res = limiter.tryAcquire({
        contestId: "c-par",
        ip: "10.1.1.1",
        username: "teamA",
        nowMs: t0,
      });
      assert.equal(res.allowed, true);
      if (res.allowed) leases.push(res.release);
    }
    assert.deepEqual(
      limiter.tryAcquire({ contestId: "c-par", ip: "10.1.1.2", username: "teamA", nowMs: t0 }),
      { allowed: false, reason: "user" },
    );
    for (const rel of leases) rel();

    // Lock real teamA with 5 failures.
    for (let i = 0; i < 5; i++) {
      limiter.recordFailure({ contestId: "c-par", ip: "10.1.1.1", username: "teamA", recordUser: true, nowMs: t0 });
    }
    // Spray nonexistent usernames with recordUser: false -> MUST NOT evict teamA's lockout.
    for (let i = 0; i < 10; i++) {
      limiter.recordFailure({
        contestId: "c-par",
        ip: "10.1.1.99",
        username: `fake_${i}`,
        recordUser: false,
        nowMs: t0,
      });
    }
    assert.deepEqual(
      limiter.check({ contestId: "c-par", ip: "10.1.1.1", username: "teamA", nowMs: t0 }),
      { allowed: false, reason: "user" },
    );
  });
});
