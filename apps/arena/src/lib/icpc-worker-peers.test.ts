import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  clearWorkerPeersForTest,
  listWorkerPeers,
  mintPeerCasAuthTokens,
  removeWorkerPeer,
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

  it("enforces strict contest scope equality, excludes self and IDE workers, and expires stale peers", () => {
    const t0 = 1_700_000_000_000;
    assert.equal(
      upsertWorkerPeer({
        workerId: "w-1",
        scopedContestId: "contest-A",
        pool: "official",
        peerUrl: "http://192.168.1.10:8092",
        nowMs: t0,
      }),
      true,
    );
    assert.equal(
      upsertWorkerPeer({
        workerId: "w-2",
        scopedContestId: "contest-B",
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
        pool: "ide",
        peerUrl: "http://192.168.1.12:8092",
        nowMs: t0,
      }),
      false,
    );

    // Contest-A worker sees ONLY contest-A peers (NOT contest-B and NOT global!)
    const forContestA = listWorkerPeers({ excludeWorkerId: "w-3", scopedContestId: "contest-A", nowMs: t0 + 10_000 });
    assert.deepEqual(
      forContestA.map((p) => p.workerId),
      ["w-1"],
    );

    // Global worker sees ONLY global peers (NOT contest-A!)
    const forGlobal = listWorkerPeers({ excludeWorkerId: "w-g2", scopedContestId: null, nowMs: t0 + 10_000 });
    assert.deepEqual(
      forGlobal.map((p) => p.workerId),
      ["w-global"],
    );

    // Self excluded
    assert.equal(listWorkerPeers({ excludeWorkerId: "w-1", scopedContestId: "contest-A", nowMs: t0 + 10_000 }).length, 0);

    // TTL expiration (> 3 min)
    assert.equal(listWorkerPeers({ excludeWorkerId: "w-3", scopedContestId: "contest-A", nowMs: t0 + 4 * 60_000 }).length, 0);

    removeWorkerPeer("w-1");
  });

  it("rotates domain-separated HMAC P2P auth tokens hourly with previous-window grace", () => {
    const t1 = 1_700_000_000_000;
    const tok1 = mintPeerCasAuthTokens("contest-A", t1);
    const tok2 = mintPeerCasAuthTokens("contest-A", t1 + 60 * 60_000);
    const tokGlobal = mintPeerCasAuthTokens(null, t1);
    assert.equal(tok2.previous, tok1.current);
    assert.notEqual(tok2.current, tok1.current);
    assert.notEqual(tok1.current, tokGlobal.current);
  });
});
