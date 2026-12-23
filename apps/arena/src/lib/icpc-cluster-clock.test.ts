import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareHlc,
  formatHlc,
  generateNodeKeypair,
  hlcReceive,
  hlcTick,
  isValidUlid,
  mintNodeToken,
  newUlid,
  parseHlc,
  signEd25519,
  verifyEd25519,
  verifyNodeTokenHash,
} from "./icpc-cluster-clock";

describe("icpc-cluster-clock", () => {
  it("generates strictly monotonic sortable ULIDs within the same millisecond", () => {
    const ids = Array.from({ length: 50 }, () => newUlid(1_760_000_000_000));
    for (let i = 0; i < ids.length; i++) {
      assert.ok(isValidUlid(ids[i]!));
      if (i > 0) {
        assert.ok(ids[i]! > ids[i - 1]!, `expected ${ids[i]} > ${ids[i - 1]}`);
      }
    }
  });

  it("maintains HLC causal ordering under backward and drifted clocks", () => {
    const t1 = hlcTick(null, "cloud-1", 10_000);
    const t2 = hlcTick(t1, "cloud-1", 9_500); // physical clock stepped backward
    assert.ok(compareHlc(formatHlc(t2), formatHlc(t1)) > 0);

    // Remote node with clock ahead by 5s -> receive advances causal clock
    const remote = hlcTick(null, "lan-1", 15_000);
    const merged = hlcReceive(t2, remote, "cloud-1", 10_000);
    assert.ok(compareHlc(formatHlc(merged), formatHlc(remote)) > 0);
    assert.deepEqual(parseHlc(formatHlc(merged)), merged);

    // Wild remote clock (+10 hours) is clamped to prevent cluster clock poisoning
    const wildRemote = hlcTick(null, "bad-pc", 10_000 + 10 * 3_600_000);
    const clamped = hlcReceive(t2, wildRemote, "cloud-1", 10_000);
    assert.ok(clamped.wallMs <= 10_000 + 60_000);
  });

  it("signs and verifies Ed25519 payloads and constant-time node token hashes", () => {
    const { publicKeyPem, privateKeyPem } = generateNodeKeypair();
    const payload = JSON.stringify({ eventId: newUlid(), type: "submission_created" });
    const sig = signEd25519(payload, privateKeyPem);
    assert.equal(verifyEd25519(payload, sig, publicKeyPem), true);
    assert.equal(verifyEd25519(payload + "!", sig, publicKeyPem), false);

    const { token, tokenHash } = mintNodeToken();
    assert.equal(verifyNodeTokenHash(token, tokenHash), true);
    assert.equal(verifyNodeTokenHash(token + "x", tokenHash), false);
  });
});
