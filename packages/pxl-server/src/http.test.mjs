import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWindowLimiter,
  isSafeInternalHostname,
  parseBearerToken,
  readBoundedText,
  readJsonObject,
  resolveBaseUrl,
  resolveClientIp,
  safeRelativeRedirectPath,
  verifyCronBearerToken,
  verifySameOriginRequest,
} from "./http.mjs";

test("isSafeInternalHostname allows loopback and single-label Docker hosts, blocks IPs and dotted domains", () => {
  for (const ok of ["localhost", "127.0.0.1", "::1", "[::1]", "pxl-arena", "arena", "db1"]) {
    assert.equal(isSafeInternalHostname(ok), true, `Expected allowed: ${ok}`);
  }
  for (const bad of [
    "",
    "169.254.169.254",
    "10.0.0.1",
    "192.168.1.1",
    "arena.psutacm.com",
    "evil.localhost",
    "-bad-start",
    "bad-end-",
    "fe80::1",
    "a".repeat(64),
  ]) {
    assert.equal(isSafeInternalHostname(bad), false, `Expected rejected: ${bad}`);
  }
});

test("safeRelativeRedirectPath blocks open-redirect bypasses and canonicalizes safe paths", () => {
  assert.equal(safeRelativeRedirectPath("/admin?tab=users#top"), "/admin?tab=users#top");
  assert.equal(safeRelativeRedirectPath("/login"), "/login");
  assert.equal(safeRelativeRedirectPath("//evil.example/phish", "/home"), "/home");
  assert.equal(safeRelativeRedirectPath("/\\evil.example", "/home"), "/home");
  assert.equal(safeRelativeRedirectPath("https://evil.example/admin", "/home"), "/home");
  assert.equal(safeRelativeRedirectPath("javascript:alert(1)", "/home"), "/home");
  assert.equal(safeRelativeRedirectPath("/ok\r\nSet-Cookie: x=1", "/home"), "/home");
  assert.equal(safeRelativeRedirectPath(null, "/default"), "/default");
});

test("parseBearerToken and verifyCronBearerToken validate Bearer headers in constant time", () => {
  const secret = "cron-secret-with-at-least-24-characters";
  assert.equal(parseBearerToken(`Bearer ${secret}`), secret);
  assert.equal(parseBearerToken(`bearer   ${secret}  `), secret);
  assert.equal(parseBearerToken("Basic abc"), null);
  assert.equal(parseBearerToken("Bearer two words"), null);
  assert.equal(parseBearerToken("Bearer bad\r\nheader"), null);

  assert.equal(verifyCronBearerToken(`Bearer ${secret}`, secret), true);
  assert.equal(verifyCronBearerToken(`Bearer ${secret}x`, secret), false);
  assert.equal(verifyCronBearerToken("Bearer short-secret", "short-secret"), false);
  assert.equal(verifyCronBearerToken("Bearer short-secret", "short-secret", 8), true);
});

test("verifySameOriginRequest enforces Sec-Fetch-Site and canonical Origin/Referer allowlists", () => {
  const allowed = ["https://analytics.psutacm.com"];

  const okOrigin = new Request("https://analytics.psutacm.com/api/dashboards", {
    method: "POST",
    headers: { origin: "https://analytics.psutacm.com", "sec-fetch-site": "same-origin" },
  });
  assert.deepEqual(verifySameOriginRequest(okOrigin, allowed), { ok: true, origin: "https://analytics.psutacm.com" });

  const okReferer = new Request("https://analytics.psutacm.com/api/dashboards", {
    method: "POST",
    headers: { referer: "https://analytics.psutacm.com/settings?x=1" },
  });
  assert.deepEqual(verifySameOriginRequest(okReferer, allowed), { ok: true, origin: "https://analytics.psutacm.com" });

  const crossSite = new Request("https://analytics.psutacm.com/api/dashboards", {
    method: "POST",
    headers: { origin: "https://analytics.psutacm.com", "sec-fetch-site": "cross-site" },
  });
  assert.equal(verifySameOriginRequest(crossSite, allowed).ok, false);

  const foreignOrigin = new Request("https://analytics.psutacm.com/api/dashboards", {
    method: "POST",
    headers: { origin: "https://evil.example" },
  });
  assert.equal(verifySameOriginRequest(foreignOrigin, allowed).ok, false);

  const missingHeaders = new Request("https://analytics.psutacm.com/api/dashboards", { method: "POST" });
  assert.equal(verifySameOriginRequest(missingHeaders, allowed).ok, false);
});

test("readBoundedText and readJsonObject enforce byte caps and reject prototype-pollution keys", async () => {
  const okReq = new Request("https://pxl.example/api", {
    method: "POST",
    body: JSON.stringify({ name: "PXL", nested: { count: 3 } }),
  });
  const okJson = await readJsonObject(okReq, 1024);
  assert.equal(okJson.ok, true);
  if (okJson.ok) assert.deepEqual(okJson.data, { name: "PXL", nested: { count: 3 } });

  // Byte cap enforced on streaming body even without Content-Length
  const largeStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("a".repeat(40)));
      controller.enqueue(new TextEncoder().encode("b".repeat(40)));
      controller.close();
    },
  });
  const overRes = await readBoundedText(new Response(largeStream), 50);
  assert.equal(overRes.ok, false);
  if (!overRes.ok) assert.equal(overRes.status, 413);

  // Prototype-pollution keys rejected at top-level and nested depths
  for (const badPayload of [
    '{"__proto__":{"isAdmin":true}}',
    '{"nested":{"constructor":{"prototype":{"polluted":1}}}}',
    '{"prototype":1}',
  ]) {
    const res = await readJsonObject(new Request("https://pxl.example/api", { method: "POST", body: badPayload }), 1024);
    assert.equal(res.ok, false, `Expected rejection for: ${badPayload}`);
    if (!res.ok) assert.equal(res.status, 400);
  }

  // Non-object JSON rejected
  const arrRes = await readJsonObject(new Request("https://pxl.example/api", { method: "POST", body: "[1,2,3]" }), 1024);
  assert.equal(arrRes.ok, false);
});

test("createWindowLimiter bounds memory via bucket eviction and resets after window", () => {
  const limiter = createWindowLimiter(10_000, 2, 3);
  assert.equal(limiter("ip1", 1000), true);
  assert.equal(limiter("ip1", 1001), true);
  assert.equal(limiter("ip1", 1002), false);

  // Fill cap with ip2, ip3, then ip4 evicts oldest (ip1)
  assert.equal(limiter("ip2", 1003), true);
  assert.equal(limiter("ip3", 1004), true);
  assert.equal(limiter("ip4", 1005), true);

  // ip1 was evicted, so it gets a fresh bucket
  assert.equal(limiter("ip1", 1006), true);

  // Window reset
  assert.equal(limiter("ip1", 20_000), true);
});

test("resolveClientIp prefers cf-connecting-ip and rightmost x-forwarded-for hop", () => {
  assert.equal(
    resolveClientIp(new Headers({ "cf-connecting-ip": "203.0.113.5", "x-forwarded-for": "1.1.1.1, 2.2.2.2" })),
    "203.0.113.5",
  );
  // Rightmost valid hop ignores spoofed leftmost client XFF
  assert.equal(resolveClientIp({ "x-forwarded-for": "198.51.100.99, 203.0.113.42" }), "203.0.113.42");
  assert.equal(resolveClientIp({ "x-real-ip": "2001:db8::1" }), "2001:db8::1");
  assert.equal(resolveClientIp({ "x-forwarded-for": "not an ip!!" }, "fallback"), "fallback");
});

test("resolveBaseUrl enforces HTTPS envUrl in production and validates host headers", () => {
  assert.equal(
    resolveBaseUrl({ envUrl: "https://arena.psutacm.com/", nodeEnv: "production" }),
    "https://arena.psutacm.com",
  );
  assert.equal(
    resolveBaseUrl({
      envUrl: "http://arena.psutacm.com",
      headers: new Headers({ host: "arena.psutacm.com" }),
      nodeEnv: "production",
    }),
    "https://arena.psutacm.com",
  );
  assert.equal(
    resolveBaseUrl({
      headers: new Headers({ host: "evil host/inject" }),
      fallback: "https://arena.psutacm.com",
      nodeEnv: "production",
    }),
    "https://arena.psutacm.com",
  );
  assert.equal(
    resolveBaseUrl({ envUrl: "http://localhost:3004/", nodeEnv: "development" }),
    "http://localhost:3004",
  );
});

test("http security regressions: numeric/hex/octal IPv4 SSRF, IPv6/malformed hosts, net.isIP, locked streams, empty CSRF allowlist", async () => {
  // Single-label decimal/octal/hex IPv4 coercions (including 169.254.169.254) MUST be blocked
  for (const bypass of ["2852039166", "0xa9fea9fe", "025177524776", "2130706433", "0x7f000001", "0", "0x"]) {
    assert.equal(isSafeInternalHostname(bypass), false, `Expected SSRF bypass blocked: ${bypass}`);
  }

  // Empty CSRF allowlist fails closed even with Sec-Fetch-Site: same-origin
  const req = new Request("https://analytics.psutacm.com/api/x", {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin" },
  });
  assert.equal(verifySameOriginRequest(req, []).ok, false);

  // Origin with trailing path rejected
  const weirdOrigin = new Request("https://analytics.psutacm.com/api/x", {
    method: "POST",
    headers: { origin: "https://analytics.psutacm.com/path" },
  });
  assert.equal(verifySameOriginRequest(weirdOrigin, ["https://analytics.psutacm.com"]).ok, false);

  // Locked stream returns 400 cleanly instead of throwing
  const resp = new Response("hello");
  const lock = resp.body.getReader();
  const lockedRes = await readBoundedText(resp, 1024);
  assert.equal(lockedRes.ok, false);
  if (!lockedRes.ok) assert.equal(lockedRes.status, 400);
  lock.releaseLock();

  // resolveClientIp uses net.isIP, strips ports, supports bracketed IPv6, and respects trustCloudflare: false
  assert.equal(resolveClientIp({ "x-forwarded-for": "deadbeef, 999.999.999.999" }, "fallback"), "fallback");
  assert.equal(resolveClientIp({ "x-forwarded-for": "203.0.113.5:54321" }), "203.0.113.5");
  assert.equal(resolveClientIp({ "x-forwarded-for": "[2001:db8::1]:443" }), "2001:db8::1");
  assert.equal(
    resolveClientIp(
      { "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "203.0.113.9" },
      { trustCloudflare: false },
    ),
    "203.0.113.9",
  );

  // resolveBaseUrl rejects malformed DNS/port 0/numeric IPs, supports bracketed IPv6 & empty x-forwarded-host fallback
  assert.equal(
    resolveBaseUrl({ headers: { "x-forwarded-host": "", host: "arena.psutacm.com" }, nodeEnv: "production" }),
    "https://arena.psutacm.com",
  );
  assert.equal(
    resolveBaseUrl({ headers: { host: "[::1]:3000" }, nodeEnv: "development" }),
    "http://[::1]:3000",
  );
  for (const badHost of ["evil..com", ".evil.com", "example.com:0", "example.com:99999", "2130706433", "0x7f000001"]) {
    assert.equal(
      resolveBaseUrl({ headers: { host: badHost }, fallback: "https://arena.psutacm.com", nodeEnv: "production" }),
      "https://arena.psutacm.com",
      `Expected bad host rejected: ${badHost}`,
    );
  }
  // Explicit empty fallback MUST return "" rather than silently substituting http://localhost:3000
  assert.equal(
    resolveBaseUrl({ headers: { host: "evil..com" }, fallback: "", nodeEnv: "production" }),
    "",
  );
});

