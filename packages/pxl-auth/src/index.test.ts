import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isAllowedBrowserOrigin,
  normalizeOrigin,
  probeArenaIdeSession,
  probeArenaSession,
  sanitizeSafeNextPath,
  SSO_PAUSE_COOKIE,
  SSO_PAUSE_MAX_AGE_SEC,
} from "./index";

test("sanitizeSafeNextPath accepts safe relative paths and rejects open redirects or auth loops", () => {
  assert.equal(sanitizeSafeNextPath("/judge"), "/judge");
  assert.equal(sanitizeSafeNextPath("/forms/spring?step=2#top"), "/forms/spring?step=2#top");
  assert.equal(sanitizeSafeNextPath(null), null);
  assert.equal(sanitizeSafeNextPath(""), null);
  assert.equal(sanitizeSafeNextPath("https://evil.com"), null);
  assert.equal(sanitizeSafeNextPath("//evil.com/path"), null);
  assert.equal(sanitizeSafeNextPath("/\\evil.com"), null);
  assert.equal(sanitizeSafeNextPath("/ok\r\nSet-Cookie: a=1"), null);
  assert.equal(sanitizeSafeNextPath("/login"), null);
  assert.equal(sanitizeSafeNextPath("/login?next=/"), null);
  assert.equal(sanitizeSafeNextPath("/auth/google"), null);
  assert.equal(sanitizeSafeNextPath(`/${"a".repeat(600)}`), null);
  assert.equal(sanitizeSafeNextPath("/admin", { disallowedPrefixes: ["/admin"] }), null);
});

test("normalizeOrigin and isAllowedBrowserOrigin enforce canonical allowlists", () => {
  assert.equal(normalizeOrigin("https://arena.psutacm.com/login"), "https://arena.psutacm.com");
  assert.equal(normalizeOrigin("http://arena.psutacm.com"), null);
  assert.equal(normalizeOrigin("http://localhost:3000", { allowHttp: true }), "http://localhost:3000");
  assert.equal(normalizeOrigin("https://user:pass@arena.psutacm.com"), null);
  assert.equal(normalizeOrigin("http://localhost:0", { allowHttp: true }), null);

  assert.equal(
    isAllowedBrowserOrigin("https://psutacm.com", ["https://psutacm.com", "https://ide.psutacm.com"]),
    "https://psutacm.com",
  );
  assert.equal(
    isAllowedBrowserOrigin("https://evil.example.com", ["https://psutacm.com"]),
    null,
  );
  assert.equal(
    isAllowedBrowserOrigin("http://localhost:3002", ["https://psutacm.com"], { allowLocalhost: true }),
    "http://localhost:3002",
  );
  assert.equal(
    isAllowedBrowserOrigin("http://127.0.0.1:3002", ["https://psutacm.com"], { allowLocalhost: false }),
    null,
  );
});

test("probeArenaSession and probeArenaIdeSession parse valid responses and degrade cleanly on errors", async () => {
  assert.equal(SSO_PAUSE_COOKIE, "pxl_sso_paused");
  assert.equal(SSO_PAUSE_MAX_AGE_SEC, 3600);

  const okSession = await probeArenaSession("https://arena.psutacm.com/", {
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://arena.psutacm.com/api/auth/session");
      assert.equal(init?.credentials, "include");
      return new Response(
        JSON.stringify({ signedIn: true, name: "Alice", handle: "alice", profileUrl: "https://arena.psutacm.com/u/alice" }),
        { status: 200 },
      );
    },
  });
  assert.deepEqual(okSession, {
    signedIn: true,
    name: "Alice",
    handle: "alice",
    profileUrl: "https://arena.psutacm.com/u/alice",
  });

  const unsafeProfile = await probeArenaSession("https://arena.psutacm.com/", {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ signedIn: true, name: "Alice", handle: "alice", profileUrl: "javascript:alert(1)" }),
        { status: 200 },
      ),
  });
  assert.deepEqual(unsafeProfile, {
    signedIn: true,
    name: "Alice",
    handle: "alice",
    profileUrl: "https://arena.psutacm.com",
  });

  const signedOut = await probeArenaSession("https://arena.psutacm.com", {
    fetchImpl: async () => new Response(JSON.stringify({ signedIn: false }), { status: 200 }),
  });
  assert.deepEqual(signedOut, { signedIn: false });

  const failed = await probeArenaSession("https://arena.psutacm.com", {
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(failed, null);

  const expIso = "2026-12-29T12:00:00.000Z";
  const ideOk = await probeArenaIdeSession("https://arena.psutacm.com", {
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://arena.psutacm.com/api/ide/session");
      assert.equal(init?.method, "POST");
      assert.equal(init?.credentials, "include");
      return new Response(
        JSON.stringify({
          ok: true,
          authenticated: true,
          token: "tok-123",
          expiresAt: expIso,
          user: { id: "u-1", name: "Alice", handle: "alice" },
        }),
        { status: 200 },
      );
    },
  });
  assert.equal(ideOk.ok, true);
  assert.equal(ideOk.ok && ideOk.authenticated, true);
  if (ideOk.ok && ideOk.authenticated) {
    assert.equal(ideOk.token, "tok-123");
    assert.equal(ideOk.expiresAtMs, Date.parse(expIso));
    assert.equal(ideOk.user.handle, "alice");
  }

  const ideMalformed = await probeArenaIdeSession("https://arena.psutacm.com", {
    fetchImpl: async () => new Response(JSON.stringify({ ok: true, authenticated: true }), { status: 200 }),
  });
  assert.deepEqual(ideMalformed, { ok: false });

  const ideErr = await probeArenaIdeSession("https://arena.psutacm.com", {
    fetchImpl: async () => new Response("err", { status: 503 }),
  });
  assert.deepEqual(ideErr, { ok: false });
});
