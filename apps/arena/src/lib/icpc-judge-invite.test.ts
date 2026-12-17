import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildJudgeHubUrl,
  buildJudgeJoinPath,
  buildJudgeJoinUrl,
  buildJudgeShortUrl,
  checkJudgeJoinRateLimit,
  classifyGoogleJudgeAdmissibility,
  computeInviteExpiryIso,
  computeJudgeAccessExpiry,
  formatRoomCode,
  generateClientToken,
  generateJudgeInviteCode,
  generateJudgeRoomCode,
  generatePairingCode,
  getJudgeJoinClientIp,
  getTrustedClientIp,
  hashClientToken,
  hashJudgeInvitePasscode,
  isJudgeInviteActive,
  isJudgeJoinRateLimited,
  JUDGE_ROOM_CODE_ALPHABET,
  judgeInviteKvKey,
  mintJudgeGoogleIntentCookieValue,
  mintJudgeRequestCookieValue,
  mintJudgeSeatSessionCookieValue,
  normalizeRoomCode,
  parseJudgeInviteConfig,
  projectJudgeRequestStatus,
  toJudgeInviteAdminView,
  verifyClientTokenHash,
  verifyJudgeGoogleIntentCookieValue,
  verifyJudgeInviteLinkCode,
  verifyJudgeInvitePasscode,
  verifyJudgeRequestCookieValue,
  verifyJudgeRoomCode,
  verifyJudgeSeatSessionCookieValue,
} from "./icpc-judge-invite-core";

process.env.APP_SECRET = process.env.APP_SECRET || "test-secret-that-is-definitely-at-least-32-chars-long";

describe("icpc-judge-invite", () => {
  it("generates unambiguous room & pairing codes and high-entropy link tokens", () => {
    const linkA = generateJudgeInviteCode();
    const linkB = generateJudgeInviteCode();
    assert.ok(linkA.length >= 20);
    assert.match(linkA, /^[A-Za-z0-9_-]+$/);
    assert.notEqual(linkA, linkB);

    for (let i = 0; i < 20; i++) {
      const room = generateJudgeRoomCode();
      const pair = generatePairingCode();
      assert.equal(room.length, 6);
      assert.equal(pair.length, 4);
      for (const ch of room + pair) {
        assert.ok(JUDGE_ROOM_CODE_ALPHABET.includes(ch), `unexpected char ${ch}`);
      }
      assert.doesNotMatch(room + pair, /[0O1IL]/);
    }
  });

  it("normalizes and formats 6-char room codes", () => {
    assert.equal(normalizeRoomCode("7k4-m9p"), "7K4M9P");
    assert.equal(normalizeRoomCode("  7k4 m9p!! "), "7K4M9P");
    assert.equal(formatRoomCode("7k4m9p"), "7K4-M9P");
    assert.equal(formatRoomCode("7K4"), "7K4");
    assert.equal(formatRoomCode(""), "");
  });

  it("parses KV config safely and strips passcodeHash from admin view", () => {
    const uid = "11111111-2222-3333-4444-555555555555";
    const parsed = parseJudgeInviteConfig(
      JSON.stringify({
        code: "judge-secret-link-token-1234",
        roomCode: "7k4-m9p",
        enabled: true,
        expiresAt: "2027-01-01T12:00:00.000Z",
        passcodeHash: "abcdef:0123456789",
        allowJudgeApprovals: true,
        allowExternalGuests: false,
        allowLabPass: true,
        grantDomjudge: true,
        createdAt: "2027-01-01T10:00:00.000Z",
        createdBy: uid,
      }),
    );
    assert.ok(parsed);
    assert.equal(parsed.roomCode, "7K4M9P");
    assert.equal(parsed.allowJudgeApprovals, true);
    assert.equal(parsed.allowExternalGuests, false);
    assert.equal(parsed.grantDomjudge, true);
    assert.equal(parsed.passcodeHash, "abcdef:0123456789");

    const view = toJudgeInviteAdminView(parsed);
    assert.ok(view);
    assert.equal(view.hasPasscode, true);
    assert.equal(view.formattedRoomCode, "7K4-M9P");
    assert.equal("passcodeHash" in view, false);

    assert.equal(parseJudgeInviteConfig(JSON.stringify({ code: "short", roomCode: "7K4M9P" })), null);
    assert.equal(parseJudgeInviteConfig(JSON.stringify({ code: "long-enough-secret", roomCode: "123" })), null);
    assert.equal(parseJudgeInviteConfig("not-json"), null);
  });

  it("verifies active link codes & room codes and rejects disabled or expired invites", () => {
    const nowMs = Date.parse("2026-12-17T12:00:00.000Z");
    const cfg = {
      code: "judge-secret-link-token-1234",
      roomCode: "7K4M9P",
      enabled: true,
      expiresAt: "2026-12-17T14:00:00.000Z",
      passcodeHash: null,
      allowJudgeApprovals: false,
      allowExternalGuests: true,
      allowLabPass: true,
      grantDomjudge: false,
      createdAt: "2026-12-17T12:00:00.000Z",
      createdBy: null,
    };

    assert.equal(isJudgeInviteActive(cfg, nowMs), true);
    assert.equal(verifyJudgeInviteLinkCode(cfg, "judge-secret-link-token-1234", nowMs), true);
    assert.equal(verifyJudgeInviteLinkCode(cfg, "wrong-link-token", nowMs), false);
    assert.equal(verifyJudgeRoomCode(cfg, "7k4-m9p", nowMs), true);
    assert.equal(verifyJudgeRoomCode(cfg, "7K4M9P", nowMs), true);
    assert.equal(verifyJudgeRoomCode(cfg, "999-999", nowMs), false);

    // Exact expiry boundary (expMs === nowMs) must fail closed
    const exactExpiry = Date.parse("2026-12-17T14:00:00.000Z");
    assert.equal(isJudgeInviteActive(cfg, exactExpiry), false);
    assert.equal(verifyJudgeInviteLinkCode(cfg, cfg.code, exactExpiry), false);
    assert.equal(verifyJudgeRoomCode(cfg, cfg.roomCode, exactExpiry), false);

    // Expired invite fails closed
    const afterExpiry = Date.parse("2026-12-17T14:00:01.000Z");
    assert.equal(isJudgeInviteActive(cfg, afterExpiry), false);
    assert.equal(verifyJudgeInviteLinkCode(cfg, cfg.code, afterExpiry), false);
    assert.equal(verifyJudgeRoomCode(cfg, cfg.roomCode, afterExpiry), false);

    // Disabled invite fails closed
    const disabled = { ...cfg, enabled: false };
    assert.equal(verifyJudgeInviteLinkCode(disabled, cfg.code, nowMs), false);
    assert.equal(verifyJudgeRoomCode(disabled, cfg.roomCode, nowMs), false);
  });

  it("hashes and verifies optional room passcodes in constant time and caps overly long input", async () => {
    const hash = await hashJudgeInvitePasscode("  Judge-Room-2026! ");
    const cfg = {
      code: "judge-secret-link-token-1234",
      roomCode: "7K4M9P",
      enabled: true,
      expiresAt: null,
      passcodeHash: hash,
      allowJudgeApprovals: false,
      allowExternalGuests: true,
      allowLabPass: true,
      grantDomjudge: false,
      createdAt: "2026-12-17T12:00:00.000Z",
      createdBy: null,
    };

    assert.equal(await verifyJudgeInvitePasscode(cfg, "Judge-Room-2026!"), true);
    assert.equal(await verifyJudgeInvitePasscode(cfg, "  Judge-Room-2026!  "), true);
    assert.equal(await verifyJudgeInvitePasscode(cfg, "judge-room-2026!"), false);
    assert.equal(await verifyJudgeInvitePasscode(cfg, ""), false);
    assert.equal(await verifyJudgeInvitePasscode(cfg, null), false);
    assert.equal(await verifyJudgeInvitePasscode(cfg, "x".repeat(500)), false);
    assert.equal(await verifyJudgeInvitePasscode({ ...cfg, passcodeHash: null }, null), true);
    assert.equal(await verifyJudgeInvitePasscode(null, "Judge-Room-2026!"), false);
  });

  it("classifies Google judge admissibility consistently and enforces allowExternalGuests", () => {
    const openStudent = classifyGoogleJudgeAdmissibility({
      email: "20230123@std.psut.edu.jo",
      studentDomain: "std.psut.edu.jo",
      allowlistOnly: false,
      isBootstrapAdmin: false,
      isAdminUser: false,
      hasValidAllowlist: false,
      allowExternalGuests: false,
    });
    assert.equal(openStudent.isStudent, true);
    assert.equal(openStudent.isExternalGuest, false);
    assert.equal(openStudent.allowed, true);

    // Permanent allowlisted trainer/faculty is NOT an external guest even when allowExternalGuests=false
    const permanentTrainer = classifyGoogleJudgeAdmissibility({
      email: "coach@example.com",
      studentDomain: "std.psut.edu.jo",
      allowlistOnly: false,
      isBootstrapAdmin: false,
      isAdminUser: false,
      hasValidAllowlist: true,
      allowExternalGuests: false,
    });
    assert.equal(permanentTrainer.isExternalGuest, false);
    assert.equal(permanentTrainer.allowed, true);

    // External guest with expired/missing allowlist is blocked when allowExternalGuests=false
    const blockedExternal = classifyGoogleJudgeAdmissibility({
      email: "alumni@gmail.com",
      studentDomain: "std.psut.edu.jo",
      allowlistOnly: false,
      isBootstrapAdmin: false,
      isAdminUser: false,
      hasValidAllowlist: false,
      allowExternalGuests: false,
    });
    assert.equal(blockedExternal.isExternalGuest, true);
    assert.equal(blockedExternal.allowed, false);

    // Same external guest is allowed when allowExternalGuests=true
    const allowedExternal = classifyGoogleJudgeAdmissibility({
      email: "alumni@gmail.com",
      studentDomain: "std.psut.edu.jo",
      allowlistOnly: false,
      isBootstrapAdmin: false,
      isAdminUser: false,
      hasValidAllowlist: false,
      allowExternalGuests: true,
    });
    assert.equal(allowedExternal.isExternalGuest, true);
    assert.equal(allowedExternal.allowed, true);
  });

  it("projects expired pending AND expired approved judge requests as expired", () => {
    const now = 2_000_000;
    assert.equal(projectJudgeRequestStatus("pending", now - 1, now), "expired");
    assert.equal(projectJudgeRequestStatus("pending", now, now), "expired");
    assert.equal(projectJudgeRequestStatus("approved", now - 1, now), "expired");
    assert.equal(projectJudgeRequestStatus("approved", now, now), "expired");
    assert.equal(projectJudgeRequestStatus("approved", now + 1000, now), "approved");
    assert.equal(projectJudgeRequestStatus("pending", now + 1000, now), "pending");
    assert.equal(projectJudgeRequestStatus("denied", now - 1, now), "denied");
    assert.equal(projectJudgeRequestStatus("revoked", now - 1, now), "revoked");
  });

  it("extracts trusted client IP preferring cf-connecting-ip, x-real-ip, and rightmost XFF", () => {
    assert.equal(
      getJudgeJoinClientIp(
        new Headers({
          "cf-connecting-ip": "198.51.100.10",
          "x-real-ip": "10.0.0.1",
          "x-forwarded-for": "1.2.3.4, 198.51.100.10",
        }),
      ),
      "198.51.100.10",
    );
    assert.equal(
      getJudgeJoinClientIp(new Headers({ "x-real-ip": "203.0.113.5", "x-forwarded-for": "1.1.1.1, 203.0.113.5" })),
      "203.0.113.5",
    );
    // Spoofed leftmost XFF must be ignored in favor of proxy-appended rightmost IP
    assert.equal(
      getJudgeJoinClientIp(new Headers({ "x-forwarded-for": "9.9.9.9, 198.51.100.77" })),
      "198.51.100.77",
    );
    assert.equal(getJudgeJoinClientIp(new Headers()), "unknown");
  });

  it("computes bounded invite and judge access expiry timestamps", () => {
    const nowMs = Date.parse("2026-12-17T10:00:00.000Z");
    const contestEnd = new Date("2026-12-17T15:00:00.000Z");

    assert.equal(computeInviteExpiryIso("2h", contestEnd.getTime(), nowMs), "2026-12-17T12:00:00.000Z");
    assert.equal(computeInviteExpiryIso("contest_end", contestEnd.getTime(), nowMs), "2026-12-17T15:30:00.000Z");
    assert.equal(computeInviteExpiryIso("none", contestEnd.getTime(), nowMs), null);

    // Ends in 5h -> endsAt + 4h = 9h from now (> 6h min)
    const normalExp = computeJudgeAccessExpiry(contestEnd, nowMs);
    assert.equal(normalExp.toISOString(), "2026-12-17T19:00:00.000Z");

    // Contest already ended -> clamped to at least 6h from now
    const pastEnd = new Date("2026-12-16T00:00:00.000Z");
    assert.equal(computeJudgeAccessExpiry(pastEnd, nowMs).toISOString(), "2026-12-17T16:00:00.000Z");

    // Far future contest -> capped at 7 days from now
    const farFuture = new Date("2027-06-01T00:00:00.000Z");
    assert.equal(computeJudgeAccessExpiry(farFuture, nowMs).toISOString(), "2026-12-24T10:00:00.000Z");
  });

  it("signs, verifies, and domain-separates judge Google intent, pending request, and lab seat cookies", () => {
    const nowSec = 1_800_000_000;
    const intentCookie = mintJudgeGoogleIntentCookieValue(
      { contestId: "c1", slug: "pcpc-2026", code: "secret-code-123" },
      nowSec,
    );
    const reqCookie = mintJudgeRequestCookieValue(
      { contestId: "c1", requestId: "r1", token: "tok-1" },
      nowSec,
    );
    const seatCookie = mintJudgeSeatSessionCookieValue(
      { contestId: "c1", requestId: "r1", token: "tok-1", expiresAt: new Date((nowSec + 3600) * 1000) },
      nowSec,
    );

    assert.equal(verifyJudgeGoogleIntentCookieValue(intentCookie, nowSec + 10)?.slug, "pcpc-2026");
    assert.equal(verifyJudgeGoogleIntentCookieValue(intentCookie, nowSec + 601), null);
    assert.equal(verifyJudgeGoogleIntentCookieValue(`${intentCookie}x`, nowSec + 10), null);

    // Cross-domain tokens MUST NOT verify across cookie types
    assert.equal(verifyJudgeSeatSessionCookieValue(reqCookie, nowSec + 10), null);
    assert.equal(verifyJudgeRequestCookieValue(seatCookie.value, nowSec + 10), null);
    assert.equal(verifyJudgeGoogleIntentCookieValue(reqCookie, nowSec + 10), null);

    assert.equal(verifyJudgeRequestCookieValue(reqCookie, nowSec + 10)?.requestId, "r1");
    assert.equal(verifyJudgeSeatSessionCookieValue(seatCookie.value, nowSec + 10)?.requestId, "r1");
    assert.equal(verifyJudgeSeatSessionCookieValue(seatCookie.value, nowSec + 3601), null);
  });

  it("verifies client token hashes, enforces fail-only & sliding-window rate limits, and evicts oldest buckets past cap", () => {
    const tok = generateClientToken();
    const hash = hashClientToken(tok);
    assert.equal(verifyClientTokenHash(tok, hash), true);
    assert.equal(verifyClientTokenHash(`${tok}-bad`, hash), false);

    const key = `test-rate-${Date.now()}`;
    const t0 = 1_700_000_000_000;
    assert.equal(isJudgeJoinRateLimited(key, 2, t0), false);
    assert.equal(checkJudgeJoinRateLimit(key, 2, t0), true);
    assert.equal(isJudgeJoinRateLimited(key, 2, t0 + 500), false);
    assert.equal(checkJudgeJoinRateLimit(key, 2, t0 + 1000), true);
    assert.equal(isJudgeJoinRateLimited(key, 2, t0 + 1500), true);
    assert.equal(checkJudgeJoinRateLimit(key, 2, t0 + 2000), false);
    // Window resets after 5 minutes
    assert.equal(isJudgeJoinRateLimited(key, 2, t0 + 5 * 60_000 + 1), false);
    assert.equal(checkJudgeJoinRateLimit(key, 2, t0 + 5 * 60_000 + 1), true);

    // Pushing > 2000 distinct keys evicts the oldest entry without unbounded growth
    const floodBase = t0 + 10 * 60_000;
    const evictedKey = `evict-first-${Date.now()}`;
    assert.equal(checkJudgeJoinRateLimit(evictedKey, 1, floodBase), true);
    assert.equal(checkJudgeJoinRateLimit(evictedKey, 1, floodBase + 1), false);
    for (let i = 0; i < 2005; i++) {
      assert.equal(checkJudgeJoinRateLimit(`flood-${floodBase}-${i}`, 1, floodBase + 2), true);
    }
    // After > MAX_RATE_KEYS newer keys, the oldest bucket was evicted and can succeed again
    assert.equal(checkJudgeJoinRateLimit(evictedKey, 1, floodBase + 3), true);
  });

  it("builds canonical judge onboarding paths and URLs", () => {
    assert.equal(judgeInviteKvKey("cid-1"), "icpc:judge-invite:cid-1");
    assert.equal(buildJudgeJoinPath("pcpc-2026", "abc123"), "/icpc/pcpc-2026/join-judge?code=abc123");
    assert.equal(
      buildJudgeJoinUrl("https://arena.psutacm.com/", "pcpc-2026", "abc123"),
      "https://arena.psutacm.com/icpc/pcpc-2026/join-judge?code=abc123",
    );
    assert.equal(
      buildJudgeShortUrl("https://arena.psutacm.com/", "PSUT26"),
      "https://arena.psutacm.com/c/PSUT26/judge",
    );
    assert.equal(buildJudgeHubUrl("https://arena.psutacm.com/"), "https://arena.psutacm.com/j");
  });

  it("extracts trusted client IP without trusting spoofed leftmost X-Forwarded-For", () => {
    assert.equal(getTrustedClientIp, getJudgeJoinClientIp);
    assert.equal(
      getTrustedClientIp(
        new Headers({
          "cf-connecting-ip": "198.51.100.7",
          "x-real-ip": "192.0.2.1",
          "x-forwarded-for": "1.2.3.4, 203.0.113.9",
        }),
      ),
      "198.51.100.7",
    );
    assert.equal(
      getTrustedClientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" })),
      "203.0.113.9",
    );
    assert.equal(getTrustedClientIp(new Headers()), "unknown");
  });
});
