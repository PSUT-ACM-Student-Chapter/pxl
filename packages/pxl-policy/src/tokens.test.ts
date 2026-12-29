import assert from "node:assert/strict";
import { test } from "node:test";
import {
  derivePolicyPullAuthToken,
  derivePolicyPushAuthToken,
  isValidSsoState,
  mintAnalyticsSsoToken,
  mintJudgeSsoToken,
  mintPolicySnapshotToken,
  mintReviewsSsoToken,
  mintStateBoundSsoToken,
  resolveAllowedSsoOrigin,
  snapshotContentEtag,
  verifyAnalyticsSsoToken,
  verifyJudgeSsoToken,
  verifyPolicySnapshotToken,
  verifyReviewsSsoToken,
  verifyStateBoundSsoToken,
} from "./tokens";

const SECRET = "test-pxl-policy-secret-at-least-32-chars";
const OTHER_SECRET = "another-secret-with-enough-length-32";

test("Reviews, Judge, and Analytics SSO tokens round-trip with strict audience & secret isolation", () => {
  const now = Date.parse("2026-12-24T12:00:00.000Z");

  const reviewsToken = mintReviewsSsoToken(
    {
      portal: "admin",
      sub: "u-1",
      email: "Admin@std.psut.edu.jo",
      name: "Alice",
      handle: "alice",
      roles: ["admin", "committee", "admin"],
      isSuper: true,
    },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(reviewsToken);

  const verifiedReviews = verifyReviewsSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 30_000 });
  assert.ok(verifiedReviews);
  assert.equal(verifiedReviews.email, "admin@std.psut.edu.jo");
  assert.deepEqual(verifiedReviews.roles, ["admin", "committee"]);
  assert.equal(verifiedReviews.isSuper, true);

  // Expiry, wrong secret, tampering, cross-audience
  assert.equal(verifyReviewsSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 61_000 }), null);
  assert.equal(verifyReviewsSsoToken(reviewsToken, { secret: OTHER_SECRET, nowMs: now + 1000 }), null);
  assert.equal(verifyJudgeSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 1000 }), null);
  assert.equal(verifyAnalyticsSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 1000 }), null);
  assert.equal(verifyPolicySnapshotToken(reviewsToken, { secret: SECRET, expectedAud: "reviews" }), null);

  // Judge token enforces CSRF state
  const state = "csrf-state-token-123456";
  assert.equal(
    mintJudgeSsoToken(
      { sub: "u-2", email: "judge@std.psut.edu.jo", name: "Bob", handle: null, roles: ["icpc-judge"], isSuper: false, state: "short" },
      { secret: SECRET, nowMs: now },
    ),
    null,
  );
  const judgeToken = mintJudgeSsoToken(
    { sub: "u-2", email: "Judge@std.psut.edu.jo", name: "Bob", handle: null, roles: ["icpc-judge"], isSuper: false, state },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(judgeToken);
  const verifiedJudge = verifyJudgeSsoToken(judgeToken, { secret: SECRET, nowMs: now + 10_000 });
  assert.ok(verifiedJudge);
  assert.equal(verifiedJudge.aud, "judge");
  assert.equal(verifiedJudge.state, state);
  assert.equal(verifyReviewsSsoToken(judgeToken, { secret: SECRET, nowMs: now + 10_000 }), null);
  assert.equal(verifyAnalyticsSsoToken(judgeToken, { secret: SECRET, nowMs: now + 10_000 }), null);

  // Analytics token enforces CSRF state and strict aud: "analytics" isolation
  assert.equal(
    mintAnalyticsSsoToken(
      { sub: "u-3", email: "staff@std.psut.edu.jo", name: "Carol", handle: "carol", roles: ["committee"], isSuper: false, state: "tiny" },
      { secret: SECRET, nowMs: now },
    ),
    null,
  );
  const analyticsToken = mintAnalyticsSsoToken(
    { sub: "u-3", email: "Staff@std.psut.edu.jo", name: "Carol", handle: "carol", roles: ["committee", "committee"], isSuper: false, state },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(analyticsToken);
  const verifiedAnalytics = verifyAnalyticsSsoToken(analyticsToken, { secret: SECRET, nowMs: now + 10_000 });
  assert.ok(verifiedAnalytics);
  assert.equal(verifiedAnalytics.aud, "analytics");
  assert.equal(verifiedAnalytics.email, "staff@std.psut.edu.jo");
  assert.deepEqual(verifiedAnalytics.roles, ["committee"]);
  assert.equal(verifiedAnalytics.state, state);
  assert.equal(verifyAnalyticsSsoToken(analyticsToken, { secret: SECRET, nowMs: now + 61_000 }), null);
  assert.equal(verifyAnalyticsSsoToken(analyticsToken, { secret: OTHER_SECRET, nowMs: now + 10_000 }), null);
  assert.equal(verifyJudgeSsoToken(analyticsToken, { secret: SECRET, nowMs: now + 10_000 }), null);
  assert.equal(verifyReviewsSsoToken(analyticsToken, { secret: SECRET, nowMs: now + 10_000 }), null);
});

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
  // Cross-protocol rejection: snapshot token cannot verify as SSO token
  assert.equal(verifyReviewsSsoToken(signed.token, { secret: SECRET, nowMs: issuedAt }), null);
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

test("tokens reject oversized/malformed strings, strip prototype keys, and fail closed on invalid feature modes", () => {
  // Oversized & malformed SSO tokens rejected immediately
  assert.equal(verifyReviewsSsoToken("a".repeat(9_000) + "." + "b".repeat(43), { secret: SECRET }), null);
  assert.equal(verifyReviewsSsoToken("a.b.c", { secret: SECRET }), null);
  assert.equal(verifyReviewsSsoToken("onlyonepart", { secret: SECRET }), null);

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

test("mintStateBoundSsoToken, isValidSsoState, and resolveAllowedSsoOrigin enforce canonical allowlists", () => {
  const now = Date.parse("2026-12-28T12:00:00.000Z");
  const state = "valid-csrf-state-123456";
  assert.equal(isValidSsoState(state), true);
  assert.equal(isValidSsoState("short"), false);
  assert.equal(isValidSsoState("invalid chars!@#123456"), false);

  const tok = mintStateBoundSsoToken(
    "analytics",
    { sub: "u-9", email: "Staff@psut.edu.jo", name: "Dana", handle: null, roles: ["committee"], isSuper: false, state },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(tok);
  const verified = verifyStateBoundSsoToken("analytics", tok, { secret: SECRET, nowMs: now + 5_000 });
  assert.ok(verified);
  assert.equal(verified.aud, "analytics");
  assert.equal(verifyStateBoundSsoToken("judge", tok, { secret: SECRET, nowMs: now + 5_000 }), null);

  // Canonical allowlist matching
  assert.equal(
    resolveAllowedSsoOrigin(null, { defaultOrigin: "https://reviews.psutacm.com", nodeEnv: "production" }),
    "https://reviews.psutacm.com",
  );
  assert.equal(
    resolveAllowedSsoOrigin("https://reviews.psutacm.com/admin?foo=1", {
      defaultOrigin: "https://reviews.psutacm.com",
      nodeEnv: "production",
    }),
    "https://reviews.psutacm.com",
  );
  assert.equal(
    resolveAllowedSsoOrigin("https://user:pass@reviews.psutacm.com/admin", {
      defaultOrigin: "https://reviews.psutacm.com",
      nodeEnv: "production",
    }),
    null,
  );
  assert.equal(
    resolveAllowedSsoOrigin("https://evil.example.com", {
      defaultOrigin: "https://reviews.psutacm.com",
      nodeEnv: "production",
    }),
    null,
  );
  assert.equal(
    resolveAllowedSsoOrigin("https://judge2.psutacm.com:443/judge", {
      defaultOrigin: "https://judge.psutacm.com",
      extraHosts: "judge2.psutacm.com:443, bad host",
      nodeEnv: "production",
    }),
    "https://judge2.psutacm.com",
  );
  assert.equal(
    resolveAllowedSsoOrigin("http://localhost:3004/login", {
      defaultOrigin: "https://analytics.psutacm.com",
      nodeEnv: "development",
    }),
    "http://localhost:3004",
  );
  assert.equal(
    resolveAllowedSsoOrigin("http://localhost:3004/login", {
      defaultOrigin: "https://analytics.psutacm.com",
      nodeEnv: "production",
    }),
    null,
  );
  // Reject plaintext http envUrl in production, credentialed envUrl, and port 0 in dev
  assert.equal(
    resolveAllowedSsoOrigin(null, {
      defaultOrigin: "https://reviews.psutacm.com",
      envUrl: "http://reviews.psutacm.com",
      nodeEnv: "production",
    }),
    "https://reviews.psutacm.com",
  );
  assert.equal(
    resolveAllowedSsoOrigin(null, {
      defaultOrigin: "https://reviews.psutacm.com",
      envUrl: "https://user:pass@custom.psutacm.com",
      nodeEnv: "production",
    }),
    "https://reviews.psutacm.com",
  );
  assert.equal(
    resolveAllowedSsoOrigin("http://localhost:0/login", {
      defaultOrigin: "https://analytics.psutacm.com",
      nodeEnv: "development",
    }),
    null,
  );
});

