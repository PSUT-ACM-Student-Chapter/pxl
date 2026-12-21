import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  downloadPolygonLinuxPackage,
  downloadPolygonLinuxPackageToFile,
  listPolygonProblemPackages,
  pickLatestReadyLinuxPackage,
  PolygonApiError,
  signPolygonParams,
} from "./polygon-client";

describe("polygon-client", () => {
  it("computes deterministic SHA-512 apiSig with lexicographically sorted params and optional pin", () => {
    const params = signPolygonParams(
      "contest.problems",
      { contestId: 42150 },
      { apiKey: "myKey", apiSecret: "mySecret" },
      { rand: "123456", timeSec: 1700000000 },
    );

    const expectedHash = crypto
      .createHash("sha512")
      .update("123456/contest.problems?apiKey=myKey&contestId=42150&time=1700000000#mySecret", "utf8")
      .digest("hex");

    assert.equal(params.get("apiKey"), "myKey");
    assert.equal(params.get("contestId"), "42150");
    assert.equal(params.get("time"), "1700000000");
    assert.equal(params.get("pin"), null);
    assert.equal(params.get("apiSig"), `123456${expectedHash}`);

    const pinned = signPolygonParams(
      "contest.problems",
      { contestId: 42150 },
      { apiKey: "myKey", apiSecret: "mySecret", pin: " 9876 " },
      { rand: "abcdef", timeSec: 1700000000 },
    );
    const expectedPinnedHash = crypto
      .createHash("sha512")
      .update("abcdef/contest.problems?apiKey=myKey&contestId=42150&pin=9876&time=1700000000#mySecret", "utf8")
      .digest("hex");
    assert.equal(pinned.get("pin"), "9876");
    assert.equal(pinned.get("apiSig"), `abcdef${expectedPinnedHash}`);
  });

  it("picks the highest-revision READY linux package and ignores standard/failed packages", () => {
    const picked = pickLatestReadyLinuxPackage([
      { id: 10, revision: 12, creationTimeSeconds: 100, state: "READY", type: "standard" },
      { id: 11, revision: 10, creationTimeSeconds: 101, state: "READY", type: "linux" },
      { id: 12, revision: 14, creationTimeSeconds: 102, state: "FAILED", type: "linux" },
      { id: 13, revision: 13, creationTimeSeconds: 103, state: "READY", type: "linux" },
      { id: 14, revision: 13, creationTimeSeconds: 104, state: "READY", type: "linux" },
    ]);
    assert.ok(picked);
    assert.equal(picked.id, 14);
    assert.equal(picked.revision, 13);

    assert.equal(
      pickLatestReadyLinuxPackage([
        { id: 1, revision: 1, creationTimeSeconds: 100, state: "READY", type: "standard" },
      ]),
      null,
    );
  });

  it("retries on Polygon Call limit exceeded and HTTP 429 during package listing", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) {
        return new Response(JSON.stringify({ status: "FAILED", comment: "Call limit exceeded" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      if (calls === 2) {
        return new Response("Too Many Requests", { status: 429 });
      }
      return new Response(
        JSON.stringify({
          status: "OK",
          result: [{ id: 99, revision: 5, creationTimeSeconds: 100, state: "READY", type: "linux" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const pkgs = await listPolygonProblemPackages(123, { apiKey: "k", apiSecret: "s" }, { retryDelaysMs: [1, 1] });
      assert.equal(calls, 3);
      assert.equal(pkgs.length, 1);
      assert.equal(pkgs[0].id, 99);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("retries once when Polygon package download returns a transient HTTP 502", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) {
        return new Response("Bad Gateway", { status: 502, headers: { "content-type": "text/plain" } });
      }
      return new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
        status: 200,
        headers: { "content-type": "application/zip" },
      });
    }) as typeof fetch;

    try {
      const bytes = await downloadPolygonLinuxPackage(123, 456, { apiKey: "k", apiSecret: "s" }, 10_000, {
        retryDelaysMs: [1],
      });
      assert.equal(calls, 2);
      assert.deepEqual(Array.from(bytes), [0x50, 0x4b, 0x05, 0x06]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("streams package to disk, recovers from mid-stream socket reset, and cleans up on size cap", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "pxl-poly-test-"));
    const destPath = path.join(tmpDir, "pkg.zip");
    const originalFetch = globalThis.fetch;
    let calls = 0;

    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) {
        const flaky = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([0x50, 0x4b]));
            const err = Object.assign(new Error("socket reset"), { code: "ECONNRESET" });
            controller.error(err);
          },
        });
        return new Response(flaky, {
          status: 200,
          headers: { "content-type": "application/zip", "content-length": "6" },
        });
      }
      return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x05, 0x06]), {
        status: 200,
        headers: { "content-type": "application/zip", "content-length": "6" },
      });
    }) as typeof fetch;

    try {
      const progressEvents: number[] = [];
      const res = await downloadPolygonLinuxPackageToFile(123, 456, { apiKey: "k", apiSecret: "s" }, destPath, {
        retryDelaysMs: [1],
        onProgress: ({ downloadedBytes }) => progressEvents.push(downloadedBytes),
      });
      assert.equal(calls, 2);
      assert.equal(res.bytes, 6);
      assert.ok(progressEvents.includes(6));
      assert.deepEqual(Array.from(await readFile(destPath)), [0x50, 0x4b, 0x03, 0x04, 0x05, 0x06]);

      // Enforce maxBytes and ensure partial temp file is removed on failure.
      await assert.rejects(
        () =>
          downloadPolygonLinuxPackageToFile(123, 456, { apiKey: "k", apiSecret: "s" }, destPath, {
            maxBytes: 4,
            retryDelaysMs: [1],
          }),
        (err: unknown) => err instanceof PolygonApiError && err.status === 413,
      );
      await assert.rejects(() => stat(destPath));
    } finally {
      globalThis.fetch = originalFetch;
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("retries empty 200 package downloads and respects AbortSignal during backoff and Retry-After", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "pxl-poly-empty-"));
    const destPath = path.join(tmpDir, "empty-retry.zip");
    const originalFetch = globalThis.fetch;
    let calls = 0;

    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) {
        return new Response(new Uint8Array(0), {
          status: 200,
          headers: { "content-type": "application/zip" },
        });
      }
      return new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
        status: 200,
        headers: { "content-type": "application/zip" },
      });
    }) as typeof fetch;

    try {
      const fileRes = await downloadPolygonLinuxPackageToFile(123, 456, { apiKey: "k", apiSecret: "s" }, destPath, {
        retryDelaysMs: [1],
      });
      assert.equal(calls, 2);
      assert.equal(fileRes.bytes, 4);

      calls = 0;
      const memBytes = await downloadPolygonLinuxPackage(123, 456, { apiKey: "k", apiSecret: "s" }, 10_000, {
        retryDelaysMs: [1],
      });
      assert.equal(calls, 2);
      assert.deepEqual(Array.from(memBytes), [0x50, 0x4b, 0x05, 0x06]);

      // Abort during a Retry-After backoff rejects promptly without waiting for the retry window.
      let retryCalls = 0;
      globalThis.fetch = (async () => {
        retryCalls++;
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "retry-after": "5" },
        });
      }) as typeof fetch;

      const ac = new AbortController();
      const startedAt = Date.now();
      setTimeout(() => ac.abort(), 25);
      await assert.rejects(
        () =>
          listPolygonProblemPackages(
            123,
            { apiKey: "k", apiSecret: "s" },
            { retryDelaysMs: [10], signal: ac.signal },
          ),
        (err: unknown) => err instanceof DOMException && err.name === "AbortError",
      );
      assert.equal(retryCalls, 1);
      assert.ok(Date.now() - startedAt < 1000, "backoff should abort promptly");
    } finally {
      globalThis.fetch = originalFetch;
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
