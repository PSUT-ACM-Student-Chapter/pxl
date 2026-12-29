import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  derivePolicyPullAuthToken,
  derivePolicyPushAuthToken,
  mintPolicySnapshotToken,
  snapshotContentEtag,
  verifyPolicySnapshotToken,
} from "./tokens";

const SECRET = "test-pxl-policy-secret-at-least-32-chars";
const OTHER_SECRET = "another-secret-with-enough-length-32";

test("PolicySnapshot tokens enforce signature, audience, anti-rollback version, maxAge, and deterministic ETag", () => {
  const issuedAt = Date.parse("2026-12-24T12:00:00.000Z");
  const signed = mintPolicySnapshotToken(
    {
      aud: "reviews",
      version: 42,
      issuedAt,
      snapshot: {
        roles: [
          {
            slug: "moderator",
            name: "Moderator",
            description: "Reviews comments",
            color: "bg-signal text-white",
            isSystem: true,
            isSuper: false,
            capabilities: ["moderation.manage"],
            priority: 60,
          },
        ],
        features: {
          "reviews.submissions": {
            key: "reviews.submissions",
            mode: "disabled",
            audience: {},
            startsAt: null,
            endsAt: null,
            message: "Break",
            navVisible: true,
          },
        },
        principals: [
          {
            email: "Mod@std.psut.edu.jo",
            name: "Mona",
            roles: ["moderator", "moderator"],
            isSuper: false,
            featureOverrides: { exports: "allow" },
          },
        ],
      },
    },
    { secret: SECRET },
  );
  assert.ok(signed);
  assert.equal(signed.etag, snapshotContentEtag({ aud: "reviews", version: 42, snapshot: signed.payload.snapshot }));
  assert.match(signed.etag, /^"pxl-pol-[0-9a-f]{20}"$/);
  // Content ETag stays identical across advancing issuedAt so unchanged polls return HTTP 304
  const signedLater = mintPolicySnapshotToken(
    { aud: "reviews", version: 42, issuedAt: issuedAt + 60_000, snapshot: signed.payload.snapshot },
    { secret: SECRET },
  );
  assert.ok(signedLater);
  assert.equal(signedLater.etag, signed.etag);

  // Derived pull and push auth tokens are deterministic, domain-separated per app & direction, and distinct from raw secret
  const pullReviews = derivePolicyPullAuthToken("reviews", SECRET);
  const pullIde = derivePolicyPullAuthToken("ide", SECRET);
  const pushReviews = derivePolicyPushAuthToken("reviews", SECRET);
  const pushIde = derivePolicyPushAuthToken("ide", SECRET);
  assert.ok(pullReviews && pullIde && pushReviews && pushIde);
  assert.equal(pushReviews, derivePolicyPushAuthToken("reviews", SECRET));
  assert.notEqual(pullReviews, SECRET);
  assert.notEqual(pushReviews, SECRET);
  assert.notEqual(pullReviews, pullIde);
  assert.notEqual(pushReviews, pushIde);
  assert.notEqual(pushReviews, pullReviews);

  const ok = verifyPolicySnapshotToken(signed.token, {
    secret: SECRET,
    expectedAud: "reviews",
    minVersion: 42,
    maxAgeMs: 60_000,
    nowMs: issuedAt + 30_000,
  });
  assert.ok(ok);
  assert.equal(ok.version, 42);
  assert.equal(ok.snapshot.principals?.[0]?.email, "mod@std.psut.edu.jo");
  assert.deepEqual(ok.snapshot.principals?.[0]?.roles, ["moderator"]);
  assert.deepEqual(ok.snapshot.principals?.[0]?.featureOverrides, { exports: "allow" });

  // Anti-rollback rejects older version
  assert.equal(
    verifyPolicySnapshotToken(signed.token, { secret: SECRET, expectedAud: "reviews", minVersion: 43 }),
    null,
  );
  // Audience mismatch rejected
  assert.equal(
    verifyPolicySnapshotToken(signed.token, { secret: SECRET, expectedAud: "ide" }),
    null,
  );
  // Max age exceeded rejected
  assert.equal(
    verifyPolicySnapshotToken(signed.token, { secret: SECRET, expectedAud: "reviews", maxAgeMs: 60_000, nowMs: issuedAt + 61_000 }),
    null,
  );
  // Wrong secret rejected
  assert.equal(
    verifyPolicySnapshotToken(signed.token, { secret: OTHER_SECRET, expectedAud: "reviews" }),
    null,
  );
  // Short secret rejected on mint
  assert.equal(
    mintPolicySnapshotToken({ aud: "reviews", version: 1, snapshot: { roles: [], features: {} } }, { secret: "too-short" }),
    null,
  );
  // Cross-domain rejection: token signed under pxl-sso:v1 cannot verify as policy snapshot
  const fakeSsoEncoded = Buffer.from(JSON.stringify({ v: 1, aud: "reviews", version: 1, issuedAt, snapshot: { roles: [], features: {} } }), "utf8").toString("base64url");
  const fakeSsoSig = createHmac("sha256", SECRET).update(`pxl-sso:v1:${fakeSsoEncoded}`).digest("base64url");
  assert.equal(verifyPolicySnapshotToken(`${fakeSsoEncoded}.${fakeSsoSig}`, { secret: SECRET, expectedAud: "reviews" }), null);

  // Future-dated issuedAt beyond clock skew is rejected when maxAgeMs is set
  assert.equal(
    verifyPolicySnapshotToken(signed.token, {
      secret: SECRET,
      expectedAud: "reviews",
      maxAgeMs: 60_000,
      nowMs: issuedAt - 120_000,
    }),
    null,
  );
  // Unsafe integer versions rejected on mint
  assert.equal(
    mintPolicySnapshotToken(
      { aud: "reviews", version: Number.MAX_SAFE_INTEGER + 1, snapshot: { roles: [], features: {} } },
      { secret: SECRET },
    ),
    null,
  );
});

test("PolicySnapshot tokens reject oversized/malformed strings, strip prototype keys, and fail closed on invalid feature modes", () => {
  // Malformed tokens rejected immediately
  assert.equal(verifyPolicySnapshotToken("a.b.c", { secret: SECRET, expectedAud: "reviews" }), null);
  assert.equal(verifyPolicySnapshotToken("onlyonepart", { secret: SECRET, expectedAud: "reviews" }), null);

  // Build a signed snapshot containing __proto__ keys and an invalid feature mode
  const rawFeatures = JSON.parse(
    '{"__proto__":{"mode":"enabled"},"bad_mode":{"mode":"future_restrictive","audience":{},"startsAt":null,"endsAt":null,"message":null,"navVisible":true}}',
  );
  const rawOverrides = JSON.parse('{"__proto__":"allow","exports":"allow"}');
  const signed = mintPolicySnapshotToken(
    {
      aud: "reviews",
      version: 5,
      issuedAt: 1_700_000_000_000,
      snapshot: {
        roles: [],
        features: rawFeatures,
        principals: [{ email: "a@psut.edu.jo", roles: [], featureOverrides: rawOverrides }],
      },
    },
    { secret: SECRET },
  );
  assert.ok(signed);
  const verified = verifyPolicySnapshotToken(signed.token, { secret: SECRET, expectedAud: "reviews" });
  assert.ok(verified);
  assert.equal(Object.getPrototypeOf(verified.snapshot.features), Object.prototype);
  assert.equal(Object.hasOwn(verified.snapshot.features, "__proto__"), false);
  // Unrecognized mode fails closed to "disabled"
  assert.equal(verified.snapshot.features.bad_mode?.mode, "disabled");
  assert.equal(Object.hasOwn(verified.snapshot.principals?.[0]?.featureOverrides ?? {}, "__proto__"), false);
  assert.equal(verified.snapshot.principals?.[0]?.featureOverrides?.exports, "allow");

  // Standalone maxFutureSkewMs works even without maxAgeMs
  assert.equal(
    verifyPolicySnapshotToken(signed.token, {
      secret: SECRET,
      expectedAud: "reviews",
      maxFutureSkewMs: 30_000,
      nowMs: 1_700_000_000_000 - 45_000,
    }),
    null,
  );

  // Oversized snapshot fails fast at mint time instead of producing an unverifiable token
  assert.equal(
    mintPolicySnapshotToken(
      {
        aud: "reviews",
        version: 1,
        snapshot: {
          roles: [],
          features: {
            huge: {
              key: "huge",
              mode: "disabled",
              audience: {},
              startsAt: null,
              endsAt: null,
              message: "x".repeat(400_000),
              navVisible: true,
            },
          },
        },
      },
      { secret: SECRET },
    ),
    null,
  );

  // Corrupted/malformed snapshot entries reject the whole snapshot so subscribers keep last-known-good
  const badFeature = mintPolicySnapshotToken(
    {
      aud: "reviews",
      version: 6,
      snapshot: { roles: [], features: { broken: "not-an-object" as unknown as never } },
    },
    { secret: SECRET },
  );
  assert.ok(badFeature);
  assert.equal(verifyPolicySnapshotToken(badFeature.token, { secret: SECRET, expectedAud: "reviews" }), null);

  const badPrincipal = mintPolicySnapshotToken(
    {
      aud: "reviews",
      version: 7,
      snapshot: { roles: [], features: {}, principals: [{ email: "no-at-sign", roles: [] }] },
    },
    { secret: SECRET },
  );
  assert.ok(badPrincipal);
  assert.equal(verifyPolicySnapshotToken(badPrincipal.token, { secret: SECRET, expectedAud: "reviews" }), null);
});


