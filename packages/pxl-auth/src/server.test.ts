import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  buildCorsHeaders,
  generateSsoState,
  isValidSsoState,
  mintAnalyticsSsoToken,
  mintIdeSsoToken,
  mintJudgeSsoToken,
  mintReviewsSsoToken,
  mintStateBoundSsoToken,
  PXL_CROSS_APP_ORIGINS,
  PXL_SESSION_PROBE_ORIGINS,
  resolveAllowedCorsOrigin,
  resolveAllowedSsoOrigin,
  signVersionedSessionCookie,
  ssoNoStoreHeaders,
  verifyAnalyticsSsoToken,
  verifyIdeSsoToken,
  verifyJudgeSsoToken,
  verifyReviewsSsoToken,
  verifyStateBoundSsoToken,
  verifyVersionedSessionCookie,
} from "./server";

const SECRET = "test-pxl-auth-secret-at-least-32-chars";
const OTHER_SECRET = "another-secret-with-enough-length-32";

test("Reviews, Judge, Analytics, and IDE SSO tokens enforce CSRF state, nonce, expiry, and audience isolation", () => {
  const now = Date.parse("2026-12-28T12:00:00.000Z");
  const state = generateSsoState();
  assert.equal(isValidSsoState(state), true);
  assert.equal(isValidSsoState("short"), false);
  assert.equal(isValidSsoState("invalid chars!@#123456"), false);

  // Reviews token now requires valid CSRF state
  assert.equal(
    mintReviewsSsoToken(
      {
        portal: "admin",
        sub: "u-1",
        email: "Admin@std.psut.edu.jo",
        name: "Alice",
        handle: "alice",
        roles: ["admin"],
        isSuper: true,
        state: "bad",
      },
      { secret: SECRET, nowMs: now },
    ),
    null,
  );

  const reviewsToken = mintReviewsSsoToken(
    {
      portal: "admin",
      sub: "u-1",
      email: "Admin@std.psut.edu.jo",
      name: "Alice",
      handle: "alice",
      roles: ["admin", "committee", "admin"],
      isSuper: true,
      state,
    },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(reviewsToken);

  const verifiedReviews = verifyReviewsSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 30_000 });
  assert.ok(verifiedReviews);
  assert.equal(verifiedReviews.aud, "reviews");
  assert.equal(verifiedReviews.portal, "admin");
  assert.equal(verifiedReviews.email, "admin@std.psut.edu.jo");
  assert.deepEqual(verifiedReviews.roles, ["admin", "committee"]);
  assert.equal(verifiedReviews.state, state);
  assert.ok(verifiedReviews.nonce.length >= 8);

  // Expiry, wrong secret, tampering, cross-audience
  assert.equal(verifyReviewsSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 61_000 }), null);
  assert.equal(verifyReviewsSsoToken(reviewsToken, { secret: OTHER_SECRET, nowMs: now + 1000 }), null);
  assert.equal(verifyJudgeSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 1000 }), null);
  assert.equal(verifyAnalyticsSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 1000 }), null);
  assert.equal(verifyIdeSsoToken(reviewsToken, { secret: SECRET, nowMs: now + 1000 }), null);

  // Oversized / malformed tokens rejected
  assert.equal(verifyReviewsSsoToken(`${"a".repeat(9_000)}.${"b".repeat(43)}`, { secret: SECRET }), null);
  assert.equal(verifyReviewsSsoToken("a.b.c", { secret: SECRET }), null);
  assert.equal(verifyReviewsSsoToken("onlyonepart", { secret: SECRET }), null);

  // Judge token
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

  // Analytics token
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

  // IDE token + generic state-bound token
  const ideToken = mintIdeSsoToken(
    { sub: "u-4", email: "Coder@std.psut.edu.jo", name: "Dana", handle: "dana", roles: [], isSuper: false, state },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(ideToken);
  const verifiedIde = verifyIdeSsoToken(ideToken, { secret: SECRET, nowMs: now + 5_000 });
  assert.ok(verifiedIde);
  assert.equal(verifiedIde.aud, "ide");
  assert.equal(verifyStateBoundSsoToken("judge", ideToken, { secret: SECRET, nowMs: now + 5_000 }), null);

  const customTok = mintStateBoundSsoToken(
    "analytics",
    { sub: "u-9", email: "Staff@psut.edu.jo", name: "Dana", handle: null, roles: ["committee"], isSuper: false, state },
    { secret: SECRET, nowMs: now },
  );
  assert.ok(customTok);
  assert.equal(verifyStateBoundSsoToken("analytics", customTok, { secret: SECRET, nowMs: now + 5_000 })?.sub, "u-9");
});

test("versioned session cookie codec matches Arena and Reviews wire format and rejects tampering/expiry", () => {
  const signFn = (payload: string) => createHmac("sha256", SECRET).update(payload).digest("base64url");
  const now = 1_750_000_000_000;
  const expires = now + 60_000;

  const arenaCookie = signVersionedSessionCookie({ prefix: "session", id: "user-1", version: 3, expires }, signFn);
  assert.equal(arenaCookie, `user-1.3.${expires}.${signFn(`session:user-1:3:${expires}`)}`);

  const parsed = verifyVersionedSessionCookie(arenaCookie, { prefix: "session", signFn, nowMs: now + 10_000 });
  assert.deepEqual(parsed, { id: "user-1", version: 3, expires });

  // Domain/role prefix separation (admin cookie cannot verify as trainer or session)
  assert.equal(verifyVersionedSessionCookie(arenaCookie, { prefix: "admin", signFn, nowMs: now + 10_000 }), null);
  assert.equal(verifyVersionedSessionCookie(arenaCookie, { prefix: "trainer", signFn, nowMs: now + 10_000 }), null);

  // Expiry & tampering rejected
  assert.equal(verifyVersionedSessionCookie(arenaCookie, { prefix: "session", signFn, nowMs: expires + 1 }), null);
  assert.equal(verifyVersionedSessionCookie(`${arenaCookie}x`, { prefix: "session", signFn, nowMs: now }), null);
  assert.equal(verifyVersionedSessionCookie("user-1.3.9999999999999", { prefix: "session", signFn, nowMs: now }), null);
  assert.equal(verifyVersionedSessionCookie("user-1.-1.9999999999999.sig", { prefix: "session", signFn, nowMs: now }), null);
});

test("resolveAllowedSsoOrigin, resolveAllowedCorsOrigin, and buildCorsHeaders enforce canonical allowlists", () => {
  assert.deepEqual(ssoNoStoreHeaders(), { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });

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
  assert.equal(
    resolveAllowedSsoOrigin(null, {
      defaultOrigin: "https://reviews.psutacm.com",
      envUrl: "http://reviews.psutacm.com",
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

  // CORS allowlist & header builder
  assert.equal(
    resolveAllowedCorsOrigin("https://psutacm.com", {
      allowedOrigins: PXL_SESSION_PROBE_ORIGINS,
      nodeEnv: "production",
    }),
    "https://psutacm.com",
  );
  assert.equal(
    resolveAllowedCorsOrigin("https://reviews.psutacm.com", {
      allowedOrigins: PXL_CROSS_APP_ORIGINS,
      nodeEnv: "production",
    }),
    "https://reviews.psutacm.com",
  );
  assert.equal(
    resolveAllowedCorsOrigin("https://evil.example.com", {
      allowedOrigins: PXL_CROSS_APP_ORIGINS,
      nodeEnv: "production",
    }),
    null,
  );
  assert.equal(
    resolveAllowedCorsOrigin("http://localhost:3002", {
      allowedOrigins: PXL_SESSION_PROBE_ORIGINS,
      nodeEnv: "development",
    }),
    "http://localhost:3002",
  );
  // Operator-configured LAN HTTP origins work in production only when allowExplicitHttp is enabled
  assert.equal(
    resolveAllowedCorsOrigin("http://127.0.0.1:3000", {
      extraOriginsCsv: "http://127.0.0.1:3000,http://localhost:3000",
      nodeEnv: "production",
    }),
    null,
  );
  assert.equal(
    resolveAllowedCorsOrigin("http://127.0.0.1:3000", {
      extraOriginsCsv: "http://127.0.0.1:3000,http://localhost:3000",
      allowExplicitHttp: true,
      nodeEnv: "production",
    }),
    "http://127.0.0.1:3000",
  );
  assert.equal(
    resolveAllowedCorsOrigin("http://evil.example.com", {
      extraOriginsCsv: "http://127.0.0.1:3000",
      allowExplicitHttp: true,
      nodeEnv: "production",
    }),
    null,
  );
  assert.deepEqual(
    buildCorsHeaders("https://ide.psutacm.com", {
      methods: "GET, OPTIONS",
      credentials: true,
      allowHeaders: "Authorization",
      maxAge: 86400,
      cacheControl: "no-store",
    }),
    {
      "Cache-Control": "no-store",
      Vary: "Origin",
      "Access-Control-Allow-Origin": "https://ide.psutacm.com",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization",
      "Access-Control-Max-Age": "86400",
    },
  );
  assert.deepEqual(buildCorsHeaders(null, { cacheControl: "no-store" }), {
    "Cache-Control": "no-store",
    Vary: "Origin",
  });
});
