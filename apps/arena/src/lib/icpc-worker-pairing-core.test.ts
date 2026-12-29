import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  acquirePairingAttemptSlot,
  formatPairingCode,
  generateSixDigitPairingCode,
  normalizePairingCode,
  PAIRING_MAX_FAILURES_PER_IP,
  PAIRING_MAX_GLOBAL_FAILURES,
  PAIRING_WINDOW_MS,
  pairingCodeKvKey,
  refundPairingAttemptSlot,
  resetPairingRateLimiterForTests,
} from "./icpc-worker-pairing-core";

describe("icpc-worker-pairing-core", () => {
  it("generates, normalizes, formats, and HMAC-hashes 6-digit pairing codes", () => {
    const code = generateSixDigitPairingCode();
    assert.match(code, /^\d{6}$/);
    assert.equal(normalizePairingCode(` ${code.slice(0, 3)} - ${code.slice(3)} `), code);
    assert.equal(formatPairingCode(code), `${code.slice(0, 3)}-${code.slice(3)}`);
    assert.equal(normalizePairingCode("12345"), null);
    assert.equal(normalizePairingCode("1234567"), null);
    assert.equal(normalizePairingCode("12ab56"), null);

    const k1 = pairingCodeKvKey("123456", "secret-a");
    const k2 = pairingCodeKvKey("123-456", "secret-a");
    const k3 = pairingCodeKvKey("123456", "secret-b");
    assert.equal(k1, k2);
    assert.notEqual(k1, k3);
    assert.ok(!k1.includes("123456"));
  });

  it("enforces atomic per-IP and global brute-force limits, refunds successes, and resets after window", () => {
    resetPairingRateLimiterForTests();
    const t0 = 1_700_000_000_000;

    // Valid redemptions refund their slot so volunteers can pair many PCs from one lab NAT IP
    for (let i = 0; i < 25; i++) {
      assert.equal(acquirePairingAttemptSlot("10.0.0.1", t0 + i * 100).ok, true);
      refundPairingAttemptSlot("10.0.0.1");
    }

    // Concurrent/sequential failures lock out after PAIRING_MAX_FAILURES_PER_IP
    for (let i = 0; i < PAIRING_MAX_FAILURES_PER_IP; i++) {
      assert.equal(acquirePairingAttemptSlot("10.0.0.1", t0 + i * 1000).ok, true);
    }
    assert.equal(acquirePairingAttemptSlot("10.0.0.1", t0 + 10_000).ok, false);
    // Another IP is still allowed until global cap is reached
    assert.equal(acquirePairingAttemptSlot("10.0.0.2", t0 + 10_000).ok, true);

    // Exhaust remaining global cap across distinct IPs
    for (let i = PAIRING_MAX_FAILURES_PER_IP + 1; i < PAIRING_MAX_GLOBAL_FAILURES; i++) {
      assert.equal(acquirePairingAttemptSlot(`10.0.1.${i}`, t0 + 15_000).ok, true);
    }
    assert.equal(acquirePairingAttemptSlot("10.0.9.9", t0 + 20_000).ok, false);

    // After 5m window expires, both IP and global limits lift cleanly
    assert.equal(acquirePairingAttemptSlot("10.0.0.1", t0 + PAIRING_WINDOW_MS + 30_000).ok, true);
  });
});
