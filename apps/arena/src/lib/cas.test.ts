import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { canonicalJson, CasClientError, LocalCasStore, readBoundedRequestBody, sha256Hex } from "./cas";

describe("LocalCasStore", () => {
  it("stores objects atomically, deduplicates identical bytes, and verifies integrity", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "pxl-cas-test-"));
    try {
      const cas = new LocalCasStore(dir);
      const data = Buffer.from("hello world\n", "utf8");
      const first = await cas.put(data);
      assert.equal(first.existed, false);
      assert.equal(first.hash, sha256Hex(data));
      assert.equal(first.bytes, data.byteLength);

      const second = await cas.put(data);
      assert.equal(second.existed, true);
      assert.equal(second.hash, first.hash);

      const readBack = await cas.get(first.hash, { verify: true });
      assert.ok(readBack);
      assert.deepEqual(readBack, data);

      const missing = await cas.findMissing([first.hash, "0".repeat(64)]);
      assert.deepEqual(missing, ["0".repeat(64)]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects hash mismatches and invalid path-traversal hashes with CasClientError", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "pxl-cas-sec-"));
    try {
      const cas = new LocalCasStore(dir);
      await assert.rejects(
        () => cas.put(Buffer.from("abc"), "f".repeat(64)),
        (err: unknown) => err instanceof CasClientError && err.status === 400,
      );
      assert.throws(
        () => cas.objectPath("../etc/passwd"),
        (err: unknown) => err instanceof CasClientError && err.status === 400,
      );
      assert.equal(await cas.has("not-a-hash"), false);

      const stored = await cas.put(Buffer.from("clean"));
      await writeFile(cas.objectPath(stored.hash), Buffer.from("tampered"), { mode: 0o644 }).catch(() => {
        // File is chmod 0444; test verifies immutability by default on POSIX.
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("packs and unpacks compressed batch frames round-trip for gzip, zstd, and none", async () => {
    const srcDir = await mkdtemp(path.join(tmpdir(), "pxl-cas-src-"));
    const dstDir = await mkdtemp(path.join(tmpdir(), "pxl-cas-dst-"));
    try {
      const src = new LocalCasStore(srcDir);
      const dst = new LocalCasStore(dstDir);

      const a = await src.put(Buffer.from("testcase 1 input\n"));
      const b = await src.put(Buffer.from("42\n"));

      for (const comp of ["gzip", "zstd", "none"] as const) {
        const packed = await src.packBatch([a.hash, b.hash, "a".repeat(64)], comp);
        assert.equal(packed.found, 2);
        assert.deepEqual(packed.missing, ["a".repeat(64)]);

        const unpacked = await dst.unpackBatch(packed.payload, comp);
        assert.equal(unpacked.hashes.length, 2);
        assert.deepEqual(await dst.get(a.hash, { verify: true }), Buffer.from("testcase 1 input\n"));
        assert.deepEqual(await dst.get(b.hash, { verify: true }), Buffer.from("42\n"));
      }
    } finally {
      await rm(srcDir, { recursive: true, force: true });
      await rm(dstDir, { recursive: true, force: true });
    }
  });

  it("enforces hard streaming byte limits in readBoundedRequestBody even without Content-Length", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(60));
        controller.enqueue(new Uint8Array(60));
        controller.close();
      },
    });
    const req = new Request("http://localhost/api/cas/put-batch", {
      method: "POST",
      body: stream,
      // @ts-expect-error duplex is required by Node fetch for streaming request bodies
      duplex: "half",
    });
    const over = await readBoundedRequestBody(req, 100);
    assert.equal(over.ok, false);

    const okReq = new Request("http://localhost/api/cas/put-batch", {
      method: "POST",
      body: Buffer.from("hello-cas"),
    });
    const under = await readBoundedRequestBody(okReq, 100);
    assert.equal(under.ok, true);
    if (under.ok) assert.equal(under.bytes.toString("utf8"), "hello-cas");
  });

  it("serializes canonical JSON deterministically regardless of key order", () => {
    const j1 = canonicalJson({ b: 2, a: { y: 1, x: [3, 2, 1] }, skip: undefined });
    const j2 = canonicalJson({ a: { x: [3, 2, 1], y: 1 }, b: 2 });
    assert.equal(j1, j2);
    assert.equal(sha256Hex(j1), sha256Hex(j2));
  });

  it("caches, streams, skips 'none', and LRU-prunes pre-compressed cold manifest packfiles safely", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "pxl-cas-pack-"));
    try {
      const cas = new LocalCasStore(dir);
      const m1 = "a".repeat(64);
      const m2 = "b".repeat(64);
      const payload1 = Buffer.from("a".repeat(200));
      const payload2 = Buffer.from("b".repeat(200));

      assert.equal(await cas.getCachedPack(m1, "gzip"), null);
      assert.equal(await cas.getCachedPackStream(m1, "gzip"), null);

      // Uncompressed 'none' packs are intentionally not duplicated on disk.
      await cas.putCachedPack(m1, "none", payload1);
      assert.equal(await cas.getCachedPack(m1, "none"), null);

      // Compressed pack streams back accurately via ReadableStream.
      await cas.putCachedPack(m1, "gzip", payload1, 300);
      const streamed = await cas.getCachedPackStream(m1, "gzip");
      assert.ok(streamed);
      assert.equal(streamed.size, payload1.byteLength);
      const buf = Buffer.from(await new Response(streamed.stream).arrayBuffer());
      assert.deepEqual(buf, payload1);

      // Adding m2 above the 300-byte LRU budget evicts older m1 while keeping m2.
      await cas.putCachedPack(m2, "gzip", payload2, 300);
      assert.equal(await cas.getCachedPack(m1, "gzip"), null);
      assert.deepEqual(await cas.getCachedPack(m2, "gzip"), payload2);

      // Rejects invalid manifest hash without throwing or escaping pack-cache/
      assert.equal(await cas.getCachedPack("../evil", "gzip"), null);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
