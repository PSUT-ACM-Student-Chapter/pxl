import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mintJudgeSsoToken,
  mintSsoToken,
  resolveAnalyticsSsoOrigin,
  resolveJudgeSsoOrigin,
  resolveReviewsSsoOrigin,
  resolveTrustedJudgeOrigin,
  verifyJudgeSsoToken,
  verifySsoToken,
} from "./sso";

const SECRET = "test-sso-secret-at-least-32-chars-long";

test("mintSsoToken and verifySsoToken round-trip with CSRF state and reject tampering or expiry", () => {
  const now = Date.parse("2026-12-02T10:00:00.000Z");
  const state = "reviews-csrf-state-123456";
  assert.equal(
    mintSsoToken(
      {
        portal: "admin",
        sub: "user-123",
        email: "Admin@std.psut.edu.jo",
        name: "Alice",
        handle: "alice_cp",
        roles: ["admin", "committee"],
        isSuper: true,
        state: "short",
      },
      { secret: SECRET, nowMs: now },
    ),
    null,
  );
  const token = mintSsoToken(
    {
      portal: "admin",
      sub: "user-123",
      email: "Admin@std.psut.edu.jo",
      name: "Alice",
      handle: "alice_cp",
      roles: ["admin", "committee"],
      isSuper: true,
      state,
    },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(token);

  const verified = verifySsoToken(token, { secret: SECRET, nowMs: now + 30_000 });
  assert.ok(verified);
  assert.equal(verified.email, "admin@std.psut.edu.jo");
  assert.equal(verified.portal, "admin");
  assert.equal(verified.state, state);
  assert.equal(verified.isSuper, true);
  assert.deepEqual(verified.roles, ["admin", "committee"]);

  // Expired after 60s
  assert.equal(verifySsoToken(token, { secret: SECRET, nowMs: now + 61_000 }), null);
  // Wrong secret
  assert.equal(verifySsoToken(token, { secret: "another-secret-with-enough-length", nowMs: now + 1000 }), null);
  // Tampered payload
  const [body, sig] = token.split(".");
  assert.equal(verifySsoToken(`${body}x.${sig}`, { secret: SECRET, nowMs: now + 1000 }), null);
  // Cross-audience isolation: Reviews token must NOT verify as Judge token
  assert.equal(verifyJudgeSsoToken(token, { secret: SECRET, nowMs: now + 1000 }), null);
});

test("mintJudgeSsoToken and verifyJudgeSsoToken enforce aud=judge, CSRF state, and expiry", () => {
  const now = Date.parse("2026-12-23T12:00:00.000Z");
  const state = "csrf-state-token-123456";
  // Rejects missing/short state
  assert.equal(
    mintJudgeSsoToken(
      {
        sub: "u-judge",
        email: "Judge@std.psut.edu.jo",
        name: "Chief Judge",
        handle: "chief_j",
        roles: ["icpc-judge"],
        isSuper: false,
        state: "short",
      },
      { secret: SECRET, nowMs: now },
    ),
    null,
  );
  const token = mintJudgeSsoToken(
    {
      sub: "u-judge",
      email: "Judge@std.psut.edu.jo",
      name: "Chief Judge",
      handle: "chief_j",
      roles: ["icpc-judge"],
      isSuper: false,
      state,
    },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(token);
  const verified = verifyJudgeSsoToken(token, { secret: SECRET, nowMs: now + 15_000 });
  assert.ok(verified);
  assert.equal(verified.aud, "judge");
  assert.equal(verified.state, state);
  assert.equal(verified.email, "judge@std.psut.edu.jo");
  assert.equal(verified.isSuper, false);
  // Must NOT verify as a Reviews token
  assert.equal(verifySsoToken(token, { secret: SECRET, nowMs: now + 15_000 }), null);
  // Expired
  assert.equal(verifyJudgeSsoToken(token, { secret: SECRET, nowMs: now + 61_000 }), null);
});

test("resolveReviewsSsoOrigin, resolveJudgeSsoOrigin, and resolveTrustedJudgeOrigin reject external origins", () => {
  assert.equal(resolveReviewsSsoOrigin(null, "https://reviews.psutacm.com"), "https://reviews.psutacm.com");
  assert.equal(resolveReviewsSsoOrigin("https://reviews.psutacm.com/admin", "https://reviews.psutacm.com"), "https://reviews.psutacm.com");
  assert.equal(resolveReviewsSsoOrigin("https://evil.example.com", "https://reviews.psutacm.com"), null);

  assert.equal(resolveJudgeSsoOrigin(null, { envJudgeUrl: "https://judge.psutacm.com", nodeEnv: "production" }), "https://judge.psutacm.com");
  assert.equal(resolveJudgeSsoOrigin("https://judge.psutacm.com/judge", { envJudgeUrl: "https://judge.psutacm.com", nodeEnv: "production" }), "https://judge.psutacm.com");
  assert.equal(resolveJudgeSsoOrigin("https://judge2.psutacm.com:443", { envJudgeHosts: "judge2.psutacm.com:443", nodeEnv: "production" }), "https://judge2.psutacm.com");
  assert.equal(resolveJudgeSsoOrigin("https://evil.example.com", { envJudgeUrl: "https://judge.psutacm.com", nodeEnv: "production" }), null);

  assert.equal(
    resolveTrustedJudgeOrigin(new Headers({ host: "judge2.psutacm.com:443" }), {
      envJudgeUrl: "https://judge.psutacm.com",
      envJudgeHosts: "judge2.psutacm.com",
      nodeEnv: "production",
    }),
    "https://judge2.psutacm.com",
  );
  assert.equal(
    resolveTrustedJudgeOrigin(new Headers({ host: "evil.example.com" }), {
      envJudgeUrl: "https://judge.psutacm.com",
      nodeEnv: "production",
    }),
    "https://judge.psutacm.com",
  );

  assert.equal(
    resolveAnalyticsSsoOrigin(null, { envAnalyticsUrl: "https://analytics.psutacm.com", nodeEnv: "production" }),
    "https://analytics.psutacm.com",
  );
  assert.equal(
    resolveAnalyticsSsoOrigin("https://analytics.psutacm.com/login", {
      envAnalyticsUrl: "https://analytics.psutacm.com",
      nodeEnv: "production",
    }),
    "https://analytics.psutacm.com",
  );
  assert.equal(
    resolveAnalyticsSsoOrigin("https://evil.example.com", {
      envAnalyticsUrl: "https://analytics.psutacm.com",
      nodeEnv: "production",
    }),
    null,
  );
});
