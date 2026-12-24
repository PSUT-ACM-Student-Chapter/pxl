import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  clearWorkerPeersForTest,
  listWorkerPeers,
  mintPeerCasAuthTokens,
  normalizePeerSite,
  removeWorkerPeer,
  resolvePeerSite,
  upsertWorkerPeer,
  validateLanPeerUrl,
} from "./icpc-worker-peers";

describe("icpc-worker-peers LAN P2P CAS registry (#591)", () => {
  beforeEach(() => {
    process.env.APP_SECRET = "test-app-secret-for-icpc-worker-peers-32-chars-minimum";
    clearWorkerPeersForTest();
  });

  it("allows only private RFC1918 / valid IPv6 ULA / dev loopback IPs with non-privileged ports", () => {
    assert.equal(validateLanPeerUrl("http://192.168.1.42:8092"), "http://192.168.1.42:8092");
    assert.equal(validateLanPeerUrl("http://10.0.5.12:8092/"), "http://10.0.5.12:8092");
    assert.equal(validateLanPeerUrl("http://172.20.1.8:9000"), "http://172.20.1.8:9000");
    assert.equal(validateLanPeerUrl("http://[fd12:3456::1]:8092"), "http://[fd12:3456::1]:8092");
    assert.equal(validateLanPeerUrl("http://127.0.0.1:8092"), "http://127.0.0.1:8092");
    assert.equal(validateLanPeerUrl("http://[::1]:8092"), "http://[::1]:8092");

    // SSRF, non-ULA IPv6, IPv4-mapped IPv6, and unsafe targets MUST be rejected
    assert.equal(validateLanPeerUrl("http://169.254.169.254:8092"), null);
    assert.equal(validateLanPeerUrl("http://0.0.0.0:8092"), null);
    assert.equal(validateLanPeerUrl("http://[fc::1]:8092"), null);
    assert.equal(validateLanPeerUrl("http://[fd0::1]:8092"), null);
    assert.equal(validateLanPeerUrl("http://[::ffff:169.254.169.254]:8092"), null);
    assert.equal(validateLanPeerUrl("https://arena.psutacm.com:8092"), null);
    assert.equal(validateLanPeerUrl("http://8.8.8.8:8092"), null);
    assert.equal(validateLanPeerUrl("http://192.168.1.42:80"), null);
    assert.equal(validateLanPeerUrl("http://user:pass@192.168.1.42:8092"), null);
    assert.equal(validateLanPeerUrl("http://192.168.1.42:8092/evil"), null);
  });

  it("normalizes peerSite tags and fails closed on explicit none/off/invalid values", () => {
    assert.equal(normalizePeerSite("PSUT-Lab-A"), "psut-lab-a");
    assert.equal(normalizePeerSite("room_301"), "room_301");
    assert.equal(normalizePeerSite(""), null);
    assert.equal(normalizePeerSite("none"), null);
    assert.equal(normalizePeerSite("off"), null);
    assert.equal(normalizePeerSite("bad site!"), null);

    // Omitted/blank uses fallback; explicit none/off/invalid fails closed to null
    assert.equal(resolvePeerSite(undefined, "default"), "default");
    assert.equal(resolvePeerSite("   ", "lab-a"), "lab-a");
    assert.equal(resolvePeerSite("none", "default"), null);
    assert.equal(resolvePeerSite("off", "lab-a"), null);
    assert.equal(resolvePeerSite("bad site!", "default"), null);
    assert.equal(
      upsertWorkerPeer({
        workerId: "w-disabled",
        scopedContestId: "contest-A",
        peerSite: "none",
        pool: "official",
        peerUrl: "http://192.168.1.10:8092",
      }),
      false,
    );
  });

  it("enforces strict contest scope AND LAN peerSite equality, excluding remote/VPS workers without a site", () => {
    const t0 = 1_700_000_000_000;
    assert.equal(
      upsertWorkerPeer({
        workerId: "w-lab-a",
        scopedContestId: "contest-A",
        peerSite: "lab-a",
        pool: "official",
        peerUrl: "http://192.168.1.10:8092",
        nowMs: t0,
      }),
      true,
    );
    assert.equal(
      upsertWorkerPeer({
        workerId: "w-lab-b",
        scopedContestId: "contest-A",
        peerSite: "lab-b",
        pool: "official",
        peerUrl: "http://10.0.2.10:8092",
        nowMs: t0,
      }),
      true,
    );
    assert.equal(
      upsertWorkerPeer({
        workerId: "w-other-contest",
        scopedContestId: "contest-B",
        peerSite: "lab-a",
        pool: "official",
        peerUrl: "http://192.168.1.11:8092",
        nowMs: t0,
      }),
      true,
    );
    assert.equal(
      upsertWorkerPeer({
        workerId: "w-global",
        scopedContestId: null,
        peerSite: "lab-a",
        pool: "official",
        peerUrl: "http://192.168.1.15:8092",
        nowMs: t0,
      }),
      true,
    );
    // IDE workers are never admitted into secret testcase P2P sharing
    assert.equal(
      upsertWorkerPeer({
        workerId: "w-ide",
        scopedContestId: null,
        peerSite: "lab-a",
        pool: "ide",
        peerUrl: "http://192.168.1.12:8092",
        nowMs: t0,
      }),
      false,
    );

    // Contest-A worker in lab-a sees ONLY contest-A lab-a peers (NOT lab-b, NOT contest-B, NOT global)
    const forLabA = listWorkerPeers({
      excludeWorkerId: "w-3",
      scopedContestId: "contest-A",
      peerSite: "lab-a",
      nowMs: t0 + 10_000,
    });
    assert.deepEqual(
      forLabA.map((p) => p.workerId),
      ["w-lab-a"],
    );

    // VPS / remote home worker with peerSite: null gets ZERO LAN peers (no 500ms dial timeouts!)
    const forVps = listWorkerPeers({
      excludeWorkerId: "w-vps",
      scopedContestId: "contest-A",
      peerSite: null,
      nowMs: t0 + 10_000,
    });
    assert.equal(forVps.length, 0);

    // Self excluded
    assert.equal(
      listWorkerPeers({ excludeWorkerId: "w-lab-a", scopedContestId: "contest-A", peerSite: "lab-a", nowMs: t0 + 10_000 }).length,
      0,
    );

    // TTL expiration (> 3 min)
    assert.equal(
      listWorkerPeers({ excludeWorkerId: "w-3", scopedContestId: "contest-A", peerSite: "lab-a", nowMs: t0 + 4 * 60_000 }).length,
      0,
    );

    removeWorkerPeer("w-lab-a");
  });

  it("rotates domain-separated HMAC P2P auth tokens per contest and site", () => {
    const t1 = 1_700_000_000_000;
    const tok1 = mintPeerCasAuthTokens("contest-A", "lab-a", t1);
    const tok2 = mintPeerCasAuthTokens("contest-A", "lab-a", t1 + 60 * 60_000);
    const tokOtherSite = mintPeerCasAuthTokens("contest-A", "lab-b", t1);
    const tokNoSite = mintPeerCasAuthTokens("contest-A", null, t1);

    assert.ok(tok1 && tok2 && tokOtherSite);
    assert.equal(tokNoSite, null);
    assert.equal(tok2.previous, tok1.current);
    assert.notEqual(tok2.current, tok1.current);
    assert.notEqual(tok1.current, tokOtherSite.current);
  });
});
