import assert from "node:assert/strict";
import { test } from "node:test";
import { mintSsoToken, resolveReviewsSsoOrigin, verifySsoToken } from "./sso";

const SECRET = "test-sso-secret-at-least-32-chars-long";

test("mintSsoToken and verifySsoToken round-trip and reject tampering or expiry", () => {
  const now = Date.parse("2026-12-02T10:00:00.000Z");
  const token = mintSsoToken(
    {
      portal: "admin",
      sub: "user-123",
      email: "Admin@std.psut.edu.jo",
      name: "Alice",
      handle: "alice_cp",
      roles: ["admin", "committee"],
      isSuper: true,
    },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(token);

  const verified = verifySsoToken(token, { secret: SECRET, nowMs: now + 30_000 });
  assert.ok(verified);
  assert.equal(verified.email, "admin@std.psut.edu.jo");
  assert.equal(verified.portal, "admin");
  assert.equal(verified.isSuper, true);
  assert.deepEqual(verified.roles, ["admin", "committee"]);

  // Expired after 60s
  assert.equal(verifySsoToken(token, { secret: SECRET, nowMs: now + 61_000 }), null);
  // Wrong secret
  assert.equal(verifySsoToken(token, { secret: "another-secret-with-enough-length", nowMs: now + 1000 }), null);
  // Tampered payload
  const [body, sig] = token.split(".");
  assert.equal(verifySsoToken(`${body}x.${sig}`, { secret: SECRET, nowMs: now + 1000 }), null);
});

test("resolveReviewsSsoOrigin rejects arbitrary external origins", () => {
  assert.equal(resolveReviewsSsoOrigin(null, "https://reviews.psutacm.com"), "https://reviews.psutacm.com");
  assert.equal(resolveReviewsSsoOrigin("https://reviews.psutacm.com/admin", "https://reviews.psutacm.com"), "https://reviews.psutacm.com");
  assert.equal(resolveReviewsSsoOrigin("https://evil.example.com", "https://reviews.psutacm.com"), null);
});
