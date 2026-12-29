import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hmacSha256Base64Url,
  hmacSha256Hex,
  safeEqual,
  signSessionToken,
  verifySessionToken,
} from "./session.mjs";

const SECRET = "pxl-server-test-secret-with-32-plus-chars";
const OTHER_SECRET = "other-pxl-server-secret-with-32-plus-chars";

test("safeEqual and HMAC helpers verify deterministically and reject short secrets", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual(null, "abc"), false);

  const hex = hmacSha256Hex(SECRET, "hello");
  assert.match(hex, /^[0-9a-f]{64}$/);
  assert.equal(hex, hmacSha256Hex(SECRET, "hello"));
  assert.notEqual(hex, hmacSha256Hex(OTHER_SECRET, "hello"));

  const b64 = hmacSha256Base64Url(SECRET, "hello");
  assert.equal(b64.length, 43);

  assert.throws(() => hmacSha256Hex("too-short", "hello"));
  assert.throws(() => hmacSha256Base64Url("too-short", "hello"));
});

test("signSessionToken and verifySessionToken enforce domain separation, expiry, tampering, size caps, and safe keys", () => {
  const now = Date.parse("2026-12-28T12:00:00.000Z");

  const token = signSessionToken(
    { userId: "u-1", sv: 3 },
    { secret: SECRET, domain: "arena:session", ttlMs: 60_000, nowMs: now },
  );
  assert.ok(token);

  const verified = verifySessionToken(token, {
    secret: SECRET,
    domain: "arena:session",
    nowMs: now + 30_000,
  });
  assert.ok(verified);
  assert.equal(verified.domain, "arena:session");
  assert.deepEqual(verified.data, { userId: "u-1", sv: 3 });

  // Cross-domain rejection even with the same secret!
  assert.equal(
    verifySessionToken(token, { secret: SECRET, domain: "reviews:admin", nowMs: now + 30_000 }),
    null,
  );
  // Wrong secret rejected
  assert.equal(
    verifySessionToken(token, { secret: OTHER_SECRET, domain: "arena:session", nowMs: now + 30_000 }),
    null,
  );
  // Expired rejected (including exact boundary exp === nowMs)
  assert.equal(
    verifySessionToken(token, { secret: SECRET, domain: "arena:session", nowMs: now + 60_000 }),
    null,
  );
  // Tampered payload rejected
  const [body, sig] = token.split(".");
  assert.equal(
    verifySessionToken(`${body}x.${sig}`, { secret: SECRET, domain: "arena:session", nowMs: now + 1_000 }),
    null,
  );
  // Oversized payload rejected on sign
  assert.equal(
    signSessionToken({ big: "x".repeat(5000) }, { secret: SECRET, domain: "arena:session", ttlMs: 60_000 }),
    null,
  );
  // Prototype-pollution payload rejected on sign
  const badObj = JSON.parse('{"__proto__":{"admin":true}}');
  assert.equal(
    signSessionToken(badObj, { secret: SECRET, domain: "arena:session", ttlMs: 60_000 }),
    null,
  );

  // Depth > 16 fails closed (prevents depth-17 __proto__ bypass)
  let deep = JSON.parse('{"__proto__":{"polluted":true}}');
  for (let i = 0; i < 18; i++) deep = { nested: deep };
  assert.equal(
    signSessionToken(deep, { secret: SECRET, domain: "arena:session", ttlMs: 60_000 }),
    null,
  );

  // Circular reference returns null cleanly instead of throwing
  const cyclic = { a: 1 };
  cyclic.self = cyclic;
  assert.equal(
    signSessionToken(cyclic, { secret: SECRET, domain: "arena:session", ttlMs: 60_000 }),
    null,
  );

  // Custom toJSON() injecting __proto__ is caught and rejected
  const sneaky = {
    toJSON() {
      return JSON.parse('{"__proto__":{"admin":true}}');
    },
  };
  assert.equal(
    signSessionToken(sneaky, { secret: SECRET, domain: "arena:session", ttlMs: 60_000 }),
    null,
  );

  // Valid shared non-cyclic object reference (DAG) MUST succeed
  const sharedRole = { slug: "admin" };
  const dagToken = signSessionToken(
    { primary: sharedRole, backup: sharedRole },
    { secret: SECRET, domain: "arena:session", ttlMs: 60_000, nowMs: now },
  );
  assert.ok(dagToken);
  const verifiedDag = verifySessionToken(dagToken, { secret: SECRET, domain: "arena:session", nowMs: now + 1_000 });
  assert.deepEqual(verifiedDag?.data, { primary: { slug: "admin" }, backup: { slug: "admin" } });

  // nowMs: NaN MUST fail closed (never bypass expiry)
  assert.equal(
    verifySessionToken(token, { secret: SECRET, domain: "arena:session", nowMs: Number.NaN }),
    null,
  );
});

