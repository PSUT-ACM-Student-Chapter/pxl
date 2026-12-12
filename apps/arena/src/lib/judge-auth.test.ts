import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildClearJudgeSessionCookie,
  buildCloudflareAccessGroupPayload,
  buildJudgeSessionCookie,
  consumeHandoffNonce,
  diagnoseForwardAuthFailure,
  extractForwardAuthSecrets,
  formatCloudflareError,
  isHtmlNavigationRequest,
  JUDGE_CALLBACK_PATH,
  JUDGE_SESSION_COOKIE,
  mintJudgeHandoffToken,
  parseCookieHeader,
  resolveArenaUrl,
  resolveDomjudgeUrl,
  sanitizeJudgeNext,
  signJudgeSession,
  verifyForwardAuthSecret,
  verifyJudgeHandoffToken,
  verifyJudgeSession,
} from "./judge-auth";

process.env.APP_SECRET = process.env.APP_SECRET || "test-secret-that-is-definitely-at-least-32-chars-long";

describe("judge-auth", () => {
  it("resolves valid HTTPS DOMjudge and Arena origins and rejects bad URLs", () => {
    assert.equal(resolveDomjudgeUrl("https://judge.psutacm.com/jury"), "https://judge.psutacm.com");
    assert.equal(resolveDomjudgeUrl("  https://judge.psutacm.com/  "), "https://judge.psutacm.com");
    assert.equal(resolveDomjudgeUrl("http://judge.psutacm.com"), null);
    assert.equal(resolveDomjudgeUrl("javascript:alert(1)"), null);
    assert.equal(resolveDomjudgeUrl(""), null);

    assert.equal(resolveArenaUrl("https://arena.psutacm.com/"), "https://arena.psutacm.com");
    assert.equal(resolveArenaUrl("http://arena.psutacm.com"), null);
  });

  it("verifies ForwardAuth shared secret in constant time and fails closed", () => {
    const secret = "a-strong-shared-secret-123456";
    assert.equal(verifyForwardAuthSecret(secret, secret), true);
    assert.equal(verifyForwardAuthSecret("wrong-secret-1234567890", secret), false);
    assert.equal(verifyForwardAuthSecret(null, secret), false);
    assert.equal(verifyForwardAuthSecret("short", "short"), false);
    assert.equal(verifyForwardAuthSecret(secret, ""), false);
  });

  it("extracts ForwardAuth secrets including unencoded '+' in base64 query params and diagnoses failures", () => {
    const base64Secret = "AbCd+EfGh/IjKlMnOpQrSt==";
    const rawUrl = new URL(`https://arena.psutacm.com/api/judge-auth/verify?secret=${base64Secret}`);
    const candidates = extractForwardAuthSecrets(rawUrl, null);
    assert.equal(
      candidates.some((c) => verifyForwardAuthSecret(c, base64Secret)),
      true,
    );

    const encodedUrl = new URL(
      `https://arena.psutacm.com/api/judge-auth/verify?secret=${encodeURIComponent(base64Secret)}`,
    );
    const encodedCandidates = extractForwardAuthSecrets(encodedUrl, null);
    assert.equal(
      encodedCandidates.some((c) => verifyForwardAuthSecret(c, base64Secret)),
      true,
    );

    assert.equal(diagnoseForwardAuthFailure([], ""), "server_secret_missing_or_short");
    assert.equal(diagnoseForwardAuthFailure([], base64Secret), "request_secret_missing");
    assert.equal(diagnoseForwardAuthFailure(["wrong-secret-123456"], base64Secret), "secret_mismatch");
  });

  it("formats actionable Cloudflare Access API errors", () => {
    const authErr = formatCloudflareError("GET", "policy", 403, [{ code: 10000, message: "Authentication error" }]);
    assert.match(authErr, /Cloudflare GET policy \(403\): Authentication error \(10000\)/);
    assert.match(authErr, /Access: Apps and Policies → Edit/);

    const groupErr = formatCloudflareError("PUT", "group", 401, [{ code: 10000, message: "Authentication error" }]);
    assert.match(groupErr, /Cloudflare PUT group \(401\)/);
    assert.match(groupErr, /Organizations, Identity Providers, and Groups → Edit/);

    const otherErr = formatCloudflareError("PUT", "policy", 500, [{ message: "Internal error" }]);
    assert.equal(otherErr, "Cloudflare PUT policy (500): Internal error");
  });

  it("sanitizes relative next paths and blocks open redirects, traversal, and callback loops", () => {
    assert.equal(sanitizeJudgeNext("/jury/submissions?cid=3"), "/jury/submissions?cid=3");
    assert.equal(sanitizeJudgeNext(null), "/jury");
    assert.equal(sanitizeJudgeNext("https://evil.com/jury"), "/jury");
    assert.equal(sanitizeJudgeNext("//evil.com/jury"), "/jury");
    assert.equal(sanitizeJudgeNext("/\\evil.com"), "/jury");
    assert.equal(sanitizeJudgeNext("/jury\\evil"), "/jury");
    assert.equal(sanitizeJudgeNext("/jury\r\nSet-Cookie: x=1"), "/jury");
    assert.equal(sanitizeJudgeNext(`${JUDGE_CALLBACK_PATH}?token=abc`), "/jury");
    assert.equal(sanitizeJudgeNext(`/./${JUDGE_CALLBACK_PATH.slice(1)}?token=abc`), "/jury");
    assert.equal(sanitizeJudgeNext(`/${"a".repeat(600)}`), "/jury");
  });

  it("mints, verifies, and enforces single-use consumption on handoff tokens", () => {
    const now = 1_700_000_000_000;
    const token = mintJudgeHandoffToken({ sub: "user-123", sessionVersion: 4 }, { nowMs: now, ttlMs: 60_000 });
    const parsed = verifyJudgeHandoffToken(token, { nowMs: now + 30_000 });
    assert.ok(parsed);
    assert.equal(parsed.sub, "user-123");
    assert.equal(parsed.sv, 4);

    assert.equal(consumeHandoffNonce(parsed.nonce, parsed.exp, now + 1000), true);
    assert.equal(consumeHandoffNonce(parsed.nonce, parsed.exp, now + 2000), false);

    assert.equal(verifyJudgeHandoffToken(token, { nowMs: now + 60_001 }), null);
    assert.equal(verifyJudgeHandoffToken(`${token}x`, { nowMs: now + 1000 }), null);
    assert.equal(verifyJudgeHandoffToken("not.a.valid.token", { nowMs: now }), null);
  });

  it("signs and verifies judge_session cookies with expiry and tamper protection", () => {
    const now = 1_700_000_000_000;
    const cookieVal = signJudgeSession("user-456", 2, now + 3600_000);
    const verified = verifyJudgeSession(cookieVal, now + 1000);
    assert.deepEqual(verified, { id: "user-456", version: 2, expires: now + 3600_000 });

    assert.equal(verifyJudgeSession(cookieVal, now + 3600_000), null);
    assert.equal(verifyJudgeSession(cookieVal.replace("user-456", "user-999"), now + 1000), null);
    assert.equal(verifyJudgeSession(undefined, now), null);
  });

  it("parses Cookie headers accurately", () => {
    const header = `foo=bar; ${JUDGE_SESSION_COOKIE}=abc.1.2.sig; other=baz=qux`;
    assert.equal(parseCookieHeader(header, JUDGE_SESSION_COOKIE), "abc.1.2.sig");
    assert.equal(parseCookieHeader(header, "other"), "baz=qux");
    assert.equal(parseCookieHeader(header, "missing"), null);
    assert.equal(parseCookieHeader(null, JUDGE_SESSION_COOKIE), null);
  });

  it("builds strict host-only Set-Cookie headers without Domain attribute", () => {
    const set = buildJudgeSessionCookie("tok", 43200, true);
    assert.match(set, /^judge_session=tok;/);
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Lax/);
    assert.match(set, /Path=\//);
    assert.match(set, /Max-Age=43200/);
    assert.match(set, /Secure/);
    assert.doesNotMatch(set, /Domain=/i);

    const cleared = buildClearJudgeSessionCookie(false);
    assert.match(cleared, /Max-Age=0/);
    assert.doesNotMatch(cleared, /Secure/);
    assert.doesNotMatch(cleared, /Domain=/i);
  });

  it("detects browser HTML navigations vs AJAX/CORS/static requests", () => {
    assert.equal(isHtmlNavigationRequest(new Headers({ accept: "text/html,application/xhtml+xml" }), "GET"), true);
    assert.equal(isHtmlNavigationRequest(new Headers({ accept: "text/html", "sec-fetch-mode": "navigate" }), "GET"), true);
    assert.equal(isHtmlNavigationRequest(new Headers({ accept: "application/json" }), "GET"), false);
    assert.equal(isHtmlNavigationRequest(new Headers({ accept: "text/html", "x-requested-with": "XMLHttpRequest" }), "GET"), false);
    assert.equal(isHtmlNavigationRequest(new Headers({ accept: "text/html", "sec-fetch-mode": "cors" }), "GET"), false);
    assert.equal(isHtmlNavigationRequest(new Headers({ accept: "text/html" }), "POST"), false);
  });

  it("preserves existing Cloudflare Reusable Policy and Access Group rules while replacing email includes", () => {
    const policyPayload = buildCloudflareAccessGroupPayload(
      {
        name: "DOMjudgeJury",
        decision: "allow",
        session_duration: "24h",
        include: [{ email: { email: "old@psutacm.com" } }, { ip: { ip: "198.51.100.1/32" } }],
        exclude: [{ geo: { country_code: "XX" } }],
        require: [{ auth_method: { auth_method: "mfa" } }],
      },
      ["  Alice@std.psut.edu.jo ", "bob@psutacm.com", "alice@std.psut.edu.jo", "bad@", "not-an-email"],
      "policy",
    );
    assert.deepEqual(policyPayload, {
      name: "DOMjudgeJury",
      decision: "allow",
      session_duration: "24h",
      include: [
        { ip: { ip: "198.51.100.1/32" } },
        { email: { email: "alice@std.psut.edu.jo" } },
        { email: { email: "bob@psutacm.com" } },
      ],
      exclude: [{ geo: { country_code: "XX" } }],
      require: [{ auth_method: { auth_method: "mfa" } }],
    });

    const groupPayload = buildCloudflareAccessGroupPayload(
      {
        name: "PXL DOMjudge Jury",
        include: [{ email: { email: "old@psutacm.com" } }],
        is_default: false,
      },
      ["alice@std.psut.edu.jo"],
      "group",
    );
    assert.deepEqual(groupPayload, {
      name: "PXL DOMjudge Jury",
      include: [{ email: { email: "alice@std.psut.edu.jo" } }],
      is_default: false,
    });
  });
});
