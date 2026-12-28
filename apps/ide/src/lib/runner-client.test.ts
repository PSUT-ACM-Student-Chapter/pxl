import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  executeRemoteRun,
  parseFallbackRunUrls,
  resetRunnerFailover,
  SERVER_FALLBACK_RUN_PATH,
  shouldFailoverStatus,
} from "./runner-client";

const SAMPLE_PAYLOAD = {
  language: "cpp" as const,
  code: "#include <iostream>\nint main(){std::cout<<42;}",
  inputs: [{ input: "" }],
};

describe("parseFallbackRunUrls", () => {
  it("parses, validates, deduplicates, and excludes primary URL", () => {
    const urls = parseFallbackRunUrls(
      "https://backup1.psutacm.com/api/ide/public-run/",
      "https://arena.psutacm.com/api/ide/public-run, https://backup1.psutacm.com/api/ide/public-run, ftp://bad.example/run, not-a-url, https://backup2.psutacm.com/api/ide/public-run",
      "https://arena.psutacm.com/api/ide/public-run",
    );
    assert.deepEqual(urls, [
      "https://backup1.psutacm.com/api/ide/public-run/",
      "https://backup2.psutacm.com/api/ide/public-run",
    ]);
  });
});

describe("shouldFailoverStatus", () => {
  it("fails over on 502/503/504 and Cloudflare 52x codes only", () => {
    assert.equal(shouldFailoverStatus(502), true);
    assert.equal(shouldFailoverStatus(503), true);
    assert.equal(shouldFailoverStatus(504), true);
    assert.equal(shouldFailoverStatus(522), true);
    assert.equal(shouldFailoverStatus(200), false);
    assert.equal(shouldFailoverStatus(400), false);
    assert.equal(shouldFailoverStatus(429), false);
  });
});

describe("executeRemoteRun", () => {
  beforeEach(() => {
    resetRunnerFailover();
  });

  it("uses primary Arena runner and sends auth token when healthy", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seen.push({ url: String(input), auth: headers.get("authorization") });
      return new Response(
        JSON.stringify({
          ok: true,
          compile: "",
          runs: [{ stdout: "42", stderr: "", exitCode: 0, ms: 12, verdict: "ok", truncated: false }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const outcome = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      fallbackUrls: ["https://backup.psutacm.com/api/ide/public-run"],
      authToken: "secret-arena-token",
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
    });

    assert.equal(outcome.usedFallback, false);
    assert.equal(outcome.reachable, true);
    assert.equal(outcome.primaryReachable, true);
    assert.equal(outcome.data.ok, true);
    assert.deepEqual(seen, [
      { url: "https://arena.psutacm.com/api/ide/public-run", auth: "Bearer secret-arena-token" },
    ]);
  });

  it("fails over on network error without leaking auth token to cross-origin fallback", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seen.push({ url, auth: headers.get("authorization") });
      if (url === "https://arena.psutacm.com/api/ide/public-run") {
        throw new TypeError("Failed to fetch");
      }
      return new Response(
        JSON.stringify({
          ok: true,
          compile: "",
          runs: [{ stdout: "42", stderr: "", exitCode: 0, ms: 20, verdict: "ok", truncated: false }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const outcome = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      fallbackUrls: ["https://backup.psutacm.com/api/ide/public-run"],
      authToken: "secret-arena-token",
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
      nowMs: 1_000,
    });

    assert.equal(outcome.usedFallback, true);
    assert.equal(outcome.reachable, true);
    assert.equal(outcome.primaryReachable, false);
    assert.equal(outcome.data.ok, true);
    assert.deepEqual(seen, [
      { url: "https://arena.psutacm.com/api/ide/public-run", auth: "Bearer secret-arena-token" },
      { url: "https://backup.psutacm.com/api/ide/public-run", auth: null },
    ]);
  });

  it("fails over to server /api/run-fallback proxy on HTTP 503 and uses sticky cooldown briefly", async () => {
    const seen: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      if (url === "https://arena.psutacm.com/api/ide/public-run") {
        return new Response(JSON.stringify({ ok: false, error: "Upstream unavailable" }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          compile: "",
          runs: [{ stdout: "42", stderr: "", exitCode: 0, ms: 18, verdict: "ok", truncated: false }],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const first = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      serverFallbackAvailable: true,
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
      nowMs: 10_000,
    });
    assert.equal(first.usedFallback, true);
    assert.deepEqual(seen, ["https://arena.psutacm.com/api/ide/public-run", SERVER_FALLBACK_RUN_PATH]);

    // Second run within 30s cooldown skips dead primary first.
    seen.length = 0;
    const second = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      serverFallbackAvailable: true,
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
      nowMs: 15_000,
    });
    assert.equal(second.usedFallback, true);
    assert.deepEqual(seen, [SERVER_FALLBACK_RUN_PATH]);
  });

  it("lazily probes /api/policy when primary fails and uses /api/run-fallback if enabled", async () => {
    const seen: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      if (url === "https://arena.psutacm.com/api/ide/public-run") {
        throw new TypeError("Network down");
      }
      if (url === "/api/policy") {
        return new Response(JSON.stringify({ ok: true, fallbackRunAvailable: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          compile: "",
          runs: [{ stdout: "42", stderr: "", exitCode: 0, ms: 15, verdict: "ok", truncated: false }],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const outcome = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
      nowMs: 20_000,
    });
    assert.equal(outcome.usedFallback, true);
    assert.equal(outcome.data.ok, true);
    assert.deepEqual(seen, [
      "https://arena.psutacm.com/api/ide/public-run",
      "/api/policy",
      SERVER_FALLBACK_RUN_PATH,
    ]);
  });

  it("does not cache /api/policy as unavailable on transient HTTP 503", async () => {
    let policyCalls = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://arena.psutacm.com/api/ide/public-run") {
        throw new TypeError("Network down");
      }
      if (url === "/api/policy") {
        policyCalls++;
        if (policyCalls === 1) {
          return new Response("upstream down", { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true, fallbackRunAvailable: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          compile: "",
          runs: [{ stdout: "ok", stderr: "", exitCode: 0, ms: 10, verdict: "ok", truncated: false }],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const first = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
      nowMs: 30_000,
    });
    assert.equal(first.reachable, false);
    assert.equal(policyCalls, 1);

    // Next attempt retries /api/policy and succeeds once IDE server recovers.
    const second = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
      nowMs: 31_000,
    });
    assert.equal(second.reachable, true);
    assert.equal(second.usedFallback, true);
    assert.equal(second.data.ok, true);
    assert.equal(policyCalls, 2);
  });

  it("normalizes malformed JSON null responses into a structured ok:false error", async () => {
    const mockFetch = (async () => new Response("null", { status: 200 })) as typeof fetch;

    const outcome = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
    });

    assert.equal(outcome.reachable, true);
    assert.equal(outcome.data.ok, false);
  });

  it("does not fail over on HTTP 429 rate-limit response from primary", async () => {
    const seen: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ ok: false, error: "Rate limited" }), { status: 429 });
    }) as typeof fetch;

    const outcome = await executeRemoteRun({
      primaryUrl: "https://arena.psutacm.com/api/ide/public-run",
      fallbackUrls: ["https://backup.psutacm.com/api/ide/public-run"],
      payload: SAMPLE_PAYLOAD,
      fetchImpl: mockFetch,
    });

    assert.equal(outcome.usedFallback, false);
    assert.equal(outcome.reachable, true);
    assert.equal(outcome.data.ok, false);
    assert.deepEqual(seen, ["https://arena.psutacm.com/api/ide/public-run"]);
  });
});
