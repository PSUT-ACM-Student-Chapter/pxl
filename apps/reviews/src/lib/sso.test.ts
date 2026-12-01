import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { verifySsoToken } from "./sso";

const SECRET = "test-sso-secret-at-least-32-chars-long";

function makeToken(payload: Record<string, unknown>, secret = SECRET) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(`pxl-sso:v1:${encoded}`).digest("base64url");
  return `${encoded}.${sig}`;
}

test("verifySsoToken accepts valid Arena tokens and rejects expired or bad signatures", () => {
  const now = Date.parse("2026-12-02T10:00:00.000Z");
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
    exp: now + 60_000,
    nonce: "abc",
  });

  const ok = verifySsoToken(token, { secret: SECRET, nowMs: now + 10_000 });
  assert.ok(ok);
  assert.equal(ok.portal, "trainer");
  assert.equal(ok.email, "trainer@std.psut.edu.jo");

  assert.equal(verifySsoToken(token, { secret: SECRET, nowMs: now + 65_000 }), null);
  assert.equal(verifySsoToken(token, { secret: "wrong-secret-0123456789", nowMs: now + 10_000 }), null);
});
