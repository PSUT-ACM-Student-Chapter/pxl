import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, utimes, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { LocalCasStore } from "./cas";
import {
  collectOrderedManifestBlobs,
  decodeMissingHashesFromBitset,
  encodeHaveBitset,
  MIN_CAS_GC_GRACE_MS,
  parseBase64Bitset,
  sweepUnreferencedCasObjects,
} from "./cas-packfile";
import type { MerkleTestcaseGroupNode, ProblemRevisionManifest } from "./icpc-merkle";

describe("CAS bitset manifest diffing & packfile ordering", () => {
  it("produces deterministic blob order and round-trips compact bitsets accurately", () => {
    const h = (n: number) => n.toString(16).padStart(64, "0");
    const manifest: ProblemRevisionManifest = {
      schema: 1,
      problemId: "p1",
      revision: 1,
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      judgeSpecHash: h(99),
      checker: {
        kind: "custom",
        flags: null,
        files: [
          { path: "b.cpp", sha256: h(3), bytes: 10 },
          { path: "a.cpp", sha256: h(2), bytes: 10 },
        ],
      },
      statementPdfHash: null,
      groups: [
        { name: "secret", treeHash: h(5), count: 1 },
        { name: "sample", treeHash: h(4), count: 1 },
      ],
      totalTestcases: 2,
    };
    const groups: MerkleTestcaseGroupNode[] = [
      { schema: 1, name: "secret", cases: [{ ordinal: 1, name: "s1", inHash: h(8), inBytes: 4, ansHash: h(9), ansBytes: 4 }] },
      { schema: 1, name: "sample", cases: [{ ordinal: 1, name: "t1", inHash: h(6), inBytes: 4, ansHash: h(7), ansBytes: 4 }] },
    ];

    const ordered = collectOrderedManifestBlobs(h(1), manifest, groups);
    assert.deepEqual(ordered, [h(1), h(2), h(3), h(4), h(6), h(7), h(5), h(8), h(9)]);

    // Caller already has manifest + checker + sample blobs (indices 0,1,2,3,4,5) -> needs secret (6,7,8)
    const haveSet = new Set(ordered.slice(0, 6));
    const bitset = encodeHaveBitset(ordered, haveSet);
    assert.equal(bitset.byteLength, 2); // ceil(9 / 8) = 2 bytes!
    const b64 = Buffer.from(bitset).toString("base64");
    const decoded = parseBase64Bitset(b64);
    assert.ok(decoded);
    const missing = decodeMissingHashesFromBitset(ordered, decoded);
    assert.deepEqual(missing, [h(5), h(8), h(9)]);

    // Omitted bitset requests all blobs
    assert.deepEqual(decodeMissingHashesFromBitset(ordered, null), ordered);
    // Rejects invalid base64 and malformed padding
    assert.equal(parseBase64Bitset("not valid!"), null);
    assert.equal(parseBase64Bitset("===="), null);
    assert.equal(parseBase64Bitset("A"), null);
    assert.equal(parseBase64Bitset("AA=A"), null);
    assert.equal(parseBase64Bitset("a+b_"), null);
  });
});

describe("CAS mark-and-sweep garbage collector safety invariants", () => {
  it("preserves referenced and recent objects, skips symlinks, and sweeps only aged unreferenced blobs", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "pxl-cas-gc-"));
    try {
      const cas = new LocalCasStore(tmp);
      const keepRef = await cas.put(Buffer.from("referenced-testcase"));
      const keepRecent = await cas.put(Buffer.from("recent-unreferenced-upload"));
      const oldGarbage = await cas.put(Buffer.from("stale-unreferenced-blob"));

      const nowMs = Date.now();
      const oldTime = new Date(nowMs - 20 * 24 * 60 * 60_000);
      await utimes(cas.objectPath(oldGarbage.hash), oldTime, oldTime);
      await utimes(cas.objectPath(keepRef.hash), oldTime, oldTime);

      // Plant a stale tmp file and a symlink outside CAS
      const outside = path.join(tmp, "outside.txt");
      await writeFile(outside, "keep-me");
      const symHash = "f".repeat(64);
      const symPath = cas.objectPath(symHash);
      await mkdir(path.dirname(symPath), { recursive: true });
      await symlink(outside, symPath);

      const staleTmp = path.join(tmp, "tmp", "orphan.tmp");
      await writeFile(staleTmp, "partial");
      await utimes(staleTmp, oldTime, oldTime);

      const referenced = new Set([keepRef.hash]);

      // Dry-run must NOT delete anything
      const dry = await sweepUnreferencedCasObjects(cas, referenced, {
        dryRun: true,
        gracePeriodMs: MIN_CAS_GC_GRACE_MS,
        nowMs,
      });
      assert.equal(dry.dryRun, true);
      assert.equal(dry.eligibleObjects, 1);
      assert.equal(dry.deletedObjects, 0);
      assert.equal(dry.skippedRecentObjects, 1);
      assert.equal(dry.cleanedTmpFiles, 1);
      assert.equal(await cas.has(oldGarbage.hash), true);

      // Real sweep deletes ONLY oldGarbage and staleTmp
      const real = await sweepUnreferencedCasObjects(cas, referenced, {
        dryRun: false,
        gracePeriodMs: MIN_CAS_GC_GRACE_MS,
        nowMs,
      });
      assert.equal(real.deletedObjects, 1);
      assert.equal(await cas.has(oldGarbage.hash), false);
      assert.equal(await cas.has(keepRef.hash), true);
      assert.equal(await cas.has(keepRecent.hash), true);

      // Verify pack-cache sweep removes aged unreferenced manifest packs while keeping referenced ones.
      const keepManifest = "1".repeat(64);
      const staleManifest = "2".repeat(64);
      await cas.putCachedPack(keepManifest, "gzip", Buffer.from("keep-pack"));
      await cas.putCachedPack(staleManifest, "gzip", Buffer.from("stale-pack"));
      await utimes(path.join(tmp, "pack-cache", `${keepManifest}.gzip`), oldTime, oldTime);
      await utimes(path.join(tmp, "pack-cache", `${staleManifest}.gzip`), oldTime, oldTime);

      const packSweep = await sweepUnreferencedCasObjects(cas, new Set([keepRef.hash, keepManifest]), {
        dryRun: false,
        gracePeriodMs: MIN_CAS_GC_GRACE_MS,
        nowMs,
      });
      assert.equal(packSweep.deletedObjects, 1);
      assert.ok(await cas.getCachedPack(keepManifest, "gzip"));
      assert.equal(await cas.getCachedPack(staleManifest, "gzip"), null);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
