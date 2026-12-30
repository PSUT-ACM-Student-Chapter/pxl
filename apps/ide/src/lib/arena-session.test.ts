import assert from "node:assert/strict";
import test from "node:test";
import {
  ARENA_SESSION_AUTHED_FOCUS_THROTTLE_MS,
  ARENA_SESSION_FOCUS_THROTTLE_MS,
  ARENA_TOKEN_REFRESH_LEAD_MS,
  classifyAuthStorageEvent,
  ideSessionEndpointUrl,
  parseArenaAuthMeta,
  requestArenaIdeSession,
  resolveArenaProbeTokenDecision,
  serializeArenaAuthMeta,
  shouldAutoProbeArenaSession,
  shouldRefreshArenaToken,
} from "./arena-session";
import { storageKeysForTarget } from "./arena-target";

test("ideSessionEndpointUrl trims trailing slashes", () => {
  assert.equal(ideSessionEndpointUrl("https://arena.psutacm.com/"), "https://arena.psutacm.com/api/ide/session");
  assert.equal(ideSessionEndpointUrl("https://dev-arena.psutacm.com"), "https://dev-arena.psutacm.com/api/ide/session");
});

test("parseArenaAuthMeta validates method and finite positive expiresAt", () => {
  assert.deepEqual(parseArenaAuthMeta(serializeArenaAuthMeta({ method: "cookie", expiresAt: 12345 })), {
    method: "cookie",
    expiresAt: 12345,
  });
  assert.deepEqual(parseArenaAuthMeta(JSON.stringify({ method: "redirect" })), { method: "redirect" });
  assert.equal(parseArenaAuthMeta(JSON.stringify({ method: "invalid" })), null);
  assert.equal(parseArenaAuthMeta("not-json"), null);
  assert.equal(parseArenaAuthMeta(null), null);
});

test("shouldRefreshArenaToken triggers when <30m remains or token/expiry missing", () => {
  const now = 1_000_000;
  assert.equal(shouldRefreshArenaToken(null, false, now), true);
  assert.equal(shouldRefreshArenaToken(null, true, now), true);
  assert.equal(shouldRefreshArenaToken({ method: "cookie", expiresAt: now + ARENA_TOKEN_REFRESH_LEAD_MS + 1 }, true, now), false);
  assert.equal(shouldRefreshArenaToken({ method: "cookie", expiresAt: now + ARENA_TOKEN_REFRESH_LEAD_MS }, true, now), true);
  assert.equal(shouldRefreshArenaToken({ method: "cookie", expiresAt: now - 1 }, true, now), true);
});

test("shouldAutoProbeArenaSession enforces ICPC lab isolation, disconnect pause, focus throttle, and cookie vs redirect rules", () => {
  const now = 5_000_000;
  // Never auto-probe while an ICPC lab-PC session is active.
  assert.equal(
    shouldAutoProbeArenaSession({
      hasToken: false,
      meta: null,
      paused: false,
      hasStandaloneIcpc: true,
      now,
      trigger: "mount",
    }),
    false,
  );
  // Respect explicit Disconnect pause.
  assert.equal(
    shouldAutoProbeArenaSession({
      hasToken: false,
      meta: null,
      paused: true,
      hasStandaloneIcpc: false,
      now,
      trigger: "mount",
    }),
    false,
  );
  // Signed-out mount probes; focus is throttled to 60s; interval does not spam while signed out.
  assert.equal(
    shouldAutoProbeArenaSession({ hasToken: false, meta: null, paused: false, hasStandaloneIcpc: false, now, trigger: "mount" }),
    true,
  );
  assert.equal(
    shouldAutoProbeArenaSession({
      hasToken: false,
      meta: null,
      paused: false,
      hasStandaloneIcpc: false,
      now,
      lastProbeAt: now - ARENA_SESSION_FOCUS_THROTTLE_MS + 1,
      trigger: "focus",
    }),
    false,
  );
  assert.equal(
    shouldAutoProbeArenaSession({
      hasToken: false,
      meta: null,
      paused: false,
      hasStandaloneIcpc: false,
      now,
      lastProbeAt: now - ARENA_SESSION_FOCUS_THROTTLE_MS,
      trigger: "focus",
    }),
    true,
  );
  assert.equal(
    shouldAutoProbeArenaSession({ hasToken: false, meta: null, paused: false, hasStandaloneIcpc: false, now, trigger: "interval" }),
    false,
  );
  // Cookie-backed fresh token uses 5m focus throttle (saves lab NAT Postgres load) and skips interval until near expiry.
  const freshCookie = { method: "cookie" as const, expiresAt: now + 90 * 60_000 };
  assert.equal(
    shouldAutoProbeArenaSession({
      hasToken: true,
      meta: freshCookie,
      paused: false,
      hasStandaloneIcpc: false,
      now,
      lastProbeAt: now - ARENA_SESSION_AUTHED_FOCUS_THROTTLE_MS + 1,
      trigger: "focus",
    }),
    false,
  );
  assert.equal(
    shouldAutoProbeArenaSession({
      hasToken: true,
      meta: freshCookie,
      paused: false,
      hasStandaloneIcpc: false,
      now,
      lastProbeAt: now - ARENA_SESSION_AUTHED_FOCUS_THROTTLE_MS,
      trigger: "focus",
    }),
    true,
  );
  assert.equal(
    shouldAutoProbeArenaSession({ hasToken: true, meta: freshCookie, paused: false, hasStandaloneIcpc: false, now, trigger: "interval" }),
    false,
  );
  const expiringCookie = { method: "cookie" as const, expiresAt: now + 10 * 60_000 };
  assert.equal(
    shouldAutoProbeArenaSession({ hasToken: true, meta: expiringCookie, paused: false, hasStandaloneIcpc: false, now, trigger: "interval" }),
    true,
  );
  // Redirect-backed token skips focus checks when fresh (strict cookie-blocking browser protection).
  const freshRedirect = { method: "redirect" as const, expiresAt: now + 6 * 3600_000 };
  assert.equal(
    shouldAutoProbeArenaSession({ hasToken: true, meta: freshRedirect, paused: false, hasStandaloneIcpc: false, now, trigger: "focus" }),
    false,
  );
});

test("requestArenaIdeSession handles authenticated, unauthenticated, and network failure cleanly", async () => {
  const authed = await requestArenaIdeSession("https://arena.psutacm.com", async (input, init) => {
    assert.equal(input, "https://arena.psutacm.com/api/ide/session");
    assert.equal(init?.method, "POST");
    assert.equal(init?.credentials, "include");
    return new Response(
      JSON.stringify({
        ok: true,
        authenticated: true,
        token: "tok.sig",
        expiresAt: "2026-12-29T00:00:00.000Z",
        user: { id: "u1", handle: "alice", name: "Alice" },
      }),
      { status: 200 },
    );
  });
  assert.equal(authed.ok, true);
  if (authed.ok && authed.authenticated) {
    assert.equal(authed.token, "tok.sig");
    assert.equal(authed.user.id, "u1");
    assert.equal(authed.expiresAtMs, Date.parse("2026-12-29T00:00:00.000Z"));
  } else {
    assert.fail("Expected authenticated response");
  }

  const unauthed = await requestArenaIdeSession("https://arena.psutacm.com", async () =>
    new Response(JSON.stringify({ ok: true, authenticated: false, token: null, expiresAt: null, user: null }), { status: 200 }),
  );
  assert.deepEqual(unauthed, { ok: true, authenticated: false });

  const offline = await requestArenaIdeSession("https://arena.psutacm.com", async () => {
    throw new Error("network down");
  });
  assert.deepEqual(offline, { ok: false });
});

test("classifyAuthStorageEvent scopes multi-tab storage events to current target keys", () => {
  const prod = storageKeysForTarget("default");
  const dev = storageKeysForTarget("dev");
  assert.equal(classifyAuthStorageEvent(prod.arenaToken, prod), "token");
  assert.equal(classifyAuthStorageEvent(prod.arenaAuthMeta, prod), "meta");
  assert.equal(classifyAuthStorageEvent(prod.autoSignInPaused, prod), "paused");
  assert.equal(classifyAuthStorageEvent(dev.arenaToken, prod), null);
  assert.equal(classifyAuthStorageEvent(prod.files, prod), null);
});

test("resolveArenaProbeTokenDecision replaces stored token when owner is unknown or switched, and keeps matching fresh token", () => {
  const now = 1_700_000_000_000;
  const freshMeta = { method: "cookie" as const, expiresAt: now + ARENA_TOKEN_REFRESH_LEAD_MS + 60_000 };

  // Shared lab browser: Account A left a fresh token without syncing (lastUserId=null), then Account B signs in.
  assert.deepEqual(
    resolveArenaProbeTokenDecision({
      liveToken: "tokA",
      liveUserId: null,
      lastUserId: null,
      probeUserId: "user-b",
      liveMeta: freshMeta,
      now,
    }),
    {
      accountSwitched: false,
      tokenOwnerUnknown: true,
      identityChanged: true,
      needsTokenWrite: true,
    },
  );

  // Explicit account switch: lastUserId belongs to Account A, probe returns Account B.
  assert.deepEqual(
    resolveArenaProbeTokenDecision({
      liveToken: "tokA",
      liveUserId: null,
      lastUserId: "user-a",
      probeUserId: "user-b",
      liveMeta: freshMeta,
      now,
    }),
    {
      accountSwitched: true,
      tokenOwnerUnknown: false,
      identityChanged: true,
      needsTokenWrite: true,
    },
  );

  // Returning signed-in visitor: fresh token belongs to the same user -> no redundant token write.
  assert.deepEqual(
    resolveArenaProbeTokenDecision({
      liveToken: "tokA",
      liveUserId: null,
      lastUserId: "user-a",
      probeUserId: "user-a",
      liveMeta: freshMeta,
      now,
    }),
    {
      accountSwitched: false,
      tokenOwnerUnknown: false,
      identityChanged: false,
      needsTokenWrite: false,
    },
  );
});
