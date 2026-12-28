import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import {
  clampUpstreamStatus,
  createWindowLimiter,
  MAX_FALLBACK_CODE_CHARS,
  MAX_FALLBACK_TESTS,
  proxyFallbackRun,
  readBoundedResponseText,
  resolveFallbackRunUrl,
  validateFallbackRunPayload,
} from "../../server/fallback-run.mjs";

const envOf = (vars: Record<string, string | undefined>): NodeJS.ProcessEnv =>
  vars as NodeJS.ProcessEnv;

describe("server/fallback-run helpers", () => {
  it("resolveFallbackRunUrl allows https and internal http hosts while rejecting external/metadata http", () => {
    assert.equal(resolveFallbackRunUrl(envOf({})), null);
    assert.equal(
      resolveFallbackRunUrl(envOf({ IDE_FALLBACK_RUN_URL: "https://backup.psutacm.com/api/ide/public-run" })),
      "https://backup.psutacm.com/api/ide/public-run",
    );
    assert.equal(
      resolveFallbackRunUrl(envOf({ IDE_FALLBACK_RUN_URL: "http://arena:3000/api/ide/public-run" })),
      "http://arena:3000/api/ide/public-run",
    );
    assert.equal(
      resolveFallbackRunUrl(envOf({ IDE_FALLBACK_RUN_URL: "http://127.0.0.1:4000/run" })),
      "http://127.0.0.1:4000/run",
    );
    // Reject non-internal plain HTTP (including cloud metadata IP & external domains)
    assert.equal(resolveFallbackRunUrl(envOf({ IDE_FALLBACK_RUN_URL: "http://169.254.169.254/latest/meta-data" })), null);
    assert.equal(resolveFallbackRunUrl(envOf({ IDE_FALLBACK_RUN_URL: "http://evil.example.com/run" })), null);
    assert.equal(resolveFallbackRunUrl(envOf({ IDE_FALLBACK_RUN_URL: "file:///etc/passwd" })), null);
  });

  it("createWindowLimiter enforces per-window limit and hard-caps bucket count", () => {
    const allow = createWindowLimiter(1_000, 2, 3);
    assert.equal(allow("ip-1", 100), true);
    assert.equal(allow("ip-1", 200), true);
    assert.equal(allow("ip-1", 300), false);
    // Resets after window elapses
    assert.equal(allow("ip-1", 1_200), true);

    // Fill remaining buckets up to maxBuckets=3 and force oldest eviction without error
    assert.equal(allow("ip-2", 1_210), true);
    assert.equal(allow("ip-3", 1_220), true);
    assert.equal(allow("ip-4", 1_230), true);
    // ip-1 was oldest and evicted, so it gets a fresh bucket
    assert.equal(allow("ip-1", 1_240), true);
  });

  it("validateFallbackRunPayload validates language, code size, and test input bounds", () => {
    const valid = validateFallbackRunPayload({
      language: "cpp",
      code: "int main(){return 0;}",
      inputs: [{ input: "1 2\n", expected: "3" }],
      extraField: "stripped",
    });
    assert.equal(valid.ok, true);
    assert.deepEqual(valid.payload, {
      language: "cpp",
      code: "int main(){return 0;}",
      inputs: [{ input: "1 2\n", expected: "3" }],
    });

    assert.equal(validateFallbackRunPayload(null).ok, false);
    assert.equal(validateFallbackRunPayload({ language: "rust", code: "fn main(){}", inputs: [{ input: "" }] }).ok, false);
    assert.equal(validateFallbackRunPayload({ language: "cpp", code: "", inputs: [{ input: "" }] }).ok, false);
    assert.equal(
      validateFallbackRunPayload({ language: "cpp", code: "a".repeat(MAX_FALLBACK_CODE_CHARS + 1), inputs: [{ input: "" }] }).ok,
      false,
    );
    assert.equal(validateFallbackRunPayload({ language: "cpp", code: "int main(){}", inputs: [] }).ok, false);
    assert.equal(
      validateFallbackRunPayload({
        language: "cpp",
        code: "int main(){}",
        inputs: Array.from({ length: MAX_FALLBACK_TESTS + 1 }, () => ({ input: "" })),
      }).ok,
      false,
    );
  });

  it("clampUpstreamStatus maps invalid or bodyless statuses to 502 while preserving normal statuses", () => {
    assert.equal(clampUpstreamStatus(200), 200);
    assert.equal(clampUpstreamStatus(429), 429);
    assert.equal(clampUpstreamStatus(503), 503);
    assert.equal(clampUpstreamStatus(204), 502);
    assert.equal(clampUpstreamStatus(205), 502);
    assert.equal(clampUpstreamStatus(304), 502);
    assert.equal(clampUpstreamStatus(101), 502);
    assert.equal(clampUpstreamStatus(700), 502);
  });

  it("readBoundedResponseText reads bodies within limit and rejects oversized streams", async () => {
    const okRes = new Response('{"ok":true}', { status: 200 });
    assert.equal(await readBoundedResponseText(okRes, 64), '{"ok":true}');

    const bigRes = new Response("x".repeat(200), { status: 200 });
    assert.equal(await readBoundedResponseText(bigRes, 100), null);
  });

  it("proxyFallbackRun forwards POST over real HTTP without premature abort after req body ends", async () => {
    // Upstream mock runner with a short async delay so Node auto-destroys IncomingMessage before upstream answers.
    const upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const received = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        setTimeout(() => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true, compile: "", runs: [{ stdout: received.language, exitCode: 0, ms: 5 }] }));
        }, 25);
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    const upstreamUrl = `http://127.0.0.1:${upstreamPort}/run`;

    const proxy = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const validated = validateFallbackRunPayload(parsed);
        assert.ok(validated.ok && validated.payload);
        void proxyFallbackRun({
          res,
          fallbackRunUrl: upstreamUrl,
          payload: validated.payload,
          timeoutMs: 5_000,
          sendJson: (r: http.ServerResponse, status: number, body: unknown) => {
            r.writeHead(status, { "content-type": "application/json" });
            r.end(JSON.stringify(body));
          },
        });
      });
    });

    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const proxyPort = (proxy.address() as AddressInfo).port;

    try {
      const resp = await fetch(`http://127.0.0.1:${proxyPort}/api/run-fallback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ language: "cpp", code: "int main(){}", inputs: [{ input: "" }] }),
      });
      assert.equal(resp.status, 200);
      const body = (await resp.json()) as { ok: boolean; runs: Array<{ stdout: string }> };
      assert.equal(body.ok, true);
      assert.equal(body.runs[0].stdout, "cpp");
    } finally {
      proxy.close();
      upstream.close();
    }
  });
});
