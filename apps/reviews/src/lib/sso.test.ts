import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { resolveReviewsOrigin, verifySsoToken } from "./sso";

const SECRET = "test-sso-secret-at-least-32-chars-long";

function makeToken(payload: Record<string, unknown>, secret = SECRET) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(`pxl-sso:v1:${encoded}`).digest("base64url");
  return `${encoded}.${sig}`;
}

test("verifySsoToken accepts valid CSRF-bound Arena tokens and rejects missing state, expired, or bad signatures", () => {
  const now = Date.parse("2026-12-02T10:00:00.000Z");
  const state = "csrf-state-token-123456";
  const token = makeToken({
    v: 1,
    aud: "reviews",
    portal: "trainer",
    sub: "u-1",
    email: "Trainer@std.psut.edu.jo",
    name: "Bob",
    handle: "bob_cp",
    roles: [],
    isSuper: false,
    state,
    exp: now + 60_000,
    nonce: "nonce-12345678",
  });

  const ok = verifySsoToken(token, { secret: SECRET, nowMs: now + 10_000 });
  assert.ok(ok);
  assert.equal(ok.portal, "trainer");
  assert.equal(ok.email, "trainer@std.psut.edu.jo");
  assert.equal(ok.state, state);

  // Missing CSRF state is rejected
  const stateless = makeToken({
    v: 1,
    aud: "reviews",
    portal: "trainer",
    sub: "u-1",
    email: "Trainer@std.psut.edu.jo",
    name: "Bob",
    handle: "bob_cp",
    roles: [],
    isSuper: false,
    exp: now + 60_000,
    nonce: "nonce-12345678",
  });
  assert.equal(verifySsoToken(stateless, { secret: SECRET, nowMs: now + 10_000 }), null);

  assert.equal(verifySsoToken(token, { secret: SECRET, nowMs: now + 65_000 }), null);
  assert.equal(verifySsoToken(token, { secret: "wrong-secret-0123456789", nowMs: now + 10_000 }), null);
});

test("resolveReviewsOrigin rejects untrusted host origins and falls back to canonical Reviews origin", () => {
  assert.equal(resolveReviewsOrigin("https://reviews.psutacm.com/admin"), "https://reviews.psutacm.com");
  assert.equal(resolveReviewsOrigin("https://evil.example.com"), "https://reviews.psutacm.com");
  assert.equal(resolveReviewsOrigin(null), "https://reviews.psutacm.com");
});
