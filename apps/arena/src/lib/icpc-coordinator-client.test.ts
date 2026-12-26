import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  ackCoordinatorJob,
  claimCoordinatorTickets,
  isCoordinatorCircuitOpen,
  isCoordinatorEnabled,
  parseCoordinatorConfig,
  pushCoordinatorTicket,
  resetCoordinatorCircuitForTests,
  verifyCoordinatorRequestAuth,
  verifyCoordinatorSecret,
} from "./icpc-coordinator-client";
import { hrwScore } from "./icpc-hrw";

describe("icpc-coordinator-client", () => {
  beforeEach(() => {
    resetCoordinatorCircuitForTests();
  });

  it("stays completely disabled when env vars are unset or malformed", () => {
    assert.equal(parseCoordinatorConfig({}), null);
    assert.equal(isCoordinatorEnabled({}), false);

    // Rejects short secrets (<16 chars), non-http schemes, embedded credentials, and query strings
    assert.equal(
      parseCoordinatorConfig({ PXL_COORDINATOR_URL: "http://127.0.0.1:8097", PXL_COORDINATOR_SECRET: "short" }),
      null,
    );
    assert.equal(
      parseCoordinatorConfig({
        PXL_COORDINATOR_URL: "ftp://127.0.0.1:8097",
        PXL_COORDINATOR_SECRET: "super-secret-token-1234",
      }),
      null,
    );
    assert.equal(
      parseCoordinatorConfig({
        PXL_COORDINATOR_URL: "http://user:pass@127.0.0.1:8097",
        PXL_COORDINATOR_SECRET: "super-secret-token-1234",
      }),
      null,
    );

    const valid = parseCoordinatorConfig({
      PXL_COORDINATOR_URL: "http://127.0.0.1:8097/",
      PXL_COORDINATOR_SECRET: "super-secret-token-1234",
    });
    assert.deepEqual(valid, {
      baseUrl: "http://127.0.0.1:8097",
      secret: "super-secret-token-1234",
    });
  });

  it("verifies coordinator bearer auth in constant time", () => {
    const secret = "pxl-coord-secret-0123456789";
    assert.equal(verifyCoordinatorSecret(secret, secret), true);
    assert.equal(verifyCoordinatorSecret("pxl-coord-secret-0123456780", secret), false);
    assert.equal(verifyCoordinatorSecret("short", secret), false);

    const reqOk = new Request("http://localhost/api/judge-workers/coordinator/pending", {
      headers: { Authorization: `Bearer ${secret}` },
    });
    assert.deepEqual(
      verifyCoordinatorRequestAuth(reqOk, { PXL_COORDINATOR_SECRET: secret }),
      { configured: true, authorized: true },
    );

    const reqBad = new Request("http://localhost/api/judge-workers/coordinator/pending", {
      headers: { Authorization: "Bearer wrong-token-01234567890" },
    });
    assert.deepEqual(
      verifyCoordinatorRequestAuth(reqBad, { PXL_COORDINATOR_SECRET: secret }),
      { configured: true, authorized: false },
    );

    assert.deepEqual(
      verifyCoordinatorRequestAuth(reqOk, {}),
      { configured: false, authorized: false },
    );
  });

  it("opens circuit breaker after 3 failures and falls back without calling fetch during cooldown", async () => {
    const cfg = { baseUrl: "http://127.0.0.1:8097", secret: "pxl-coord-secret-0123456789" };
    let calls = 0;
    const failingFetch = (async () => {
      calls += 1;
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;

    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) {
      const ok = await pushCoordinatorTicket(
        { jobId: `j-${i}`, kind: "submission", priority: 0, requiredPool: "official" },
        { config: cfg, fetchImpl: failingFetch, nowMs: t0 },
      );
      assert.equal(ok, false);
    }
    assert.equal(calls, 3);
    assert.equal(isCoordinatorCircuitOpen(t0 + 1_000), true);

    // During cooldown, claim and ack return immediately with zero network calls
    const claimed = await claimCoordinatorTickets(
      { workerId: "w1", pool: "official" },
      { config: cfg, fetchImpl: failingFetch, nowMs: t0 + 5_000 },
    );
    assert.equal(claimed, null);
    assert.equal(calls, 3);

    // After cooldown expires, a healthy response resets the circuit
    const okFetch = (async () =>
      new Response(JSON.stringify({ ok: true, removed: true }), { status: 200 })) as unknown as typeof fetch;
    const acked = await ackCoordinatorJob(
      { jobId: "j-0", attemptEpoch: 1 },
      { config: cfg, fetchImpl: okFetch, nowMs: t0 + 20_000 },
    );
    assert.equal(acked, true);
    assert.equal(isCoordinatorCircuitOpen(t0 + 20_000), false);
  });

  it("trips circuit breaker on 401/403 secret mismatch without leaking body streams", async () => {
    const cfg = { baseUrl: "http://127.0.0.1:8097", secret: "pxl-coord-secret-0123456789" };
    let calls = 0;
    const forbiddenFetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ ok: false, error: "forbidden" }), { status: 403 });
    }) as unknown as typeof fetch;

    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) {
      const ok = await pushCoordinatorTicket(
        { jobId: `auth-${i}`, kind: "submission", priority: 0, requiredPool: "official" },
        { config: cfg, fetchImpl: forbiddenFetch, nowMs: t0 },
      );
      assert.equal(ok, false);
    }
    assert.equal(calls, 3);
    assert.equal(isCoordinatorCircuitOpen(t0 + 1_000), true);
  });

  it("does not trip circuit breaker when caller AbortSignal cancels a long-poll", async () => {
    const cfg = { baseUrl: "http://127.0.0.1:8097", secret: "pxl-coord-secret-0123456789" };
    const ac = new AbortController();
    ac.abort();
    const abortingFetch = (async () => {
      throw new DOMException("Aborted", "AbortError");
    }) as unknown as typeof fetch;

    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 5; i++) {
      const claimed = await claimCoordinatorTickets(
        { workerId: "w1", pool: "official", eligiblePools: ["official"] },
        { config: cfg, fetchImpl: abortingFetch, nowMs: t0, signal: ac.signal },
      );
      assert.equal(claimed, null);
    }
    assert.equal(isCoordinatorCircuitOpen(t0 + 1_000), false);
  });

  it("rejects multi-byte UTF-8 secrets of matching JS string length without throwing RangeError", () => {
    const asciiSecret = "pxl-coord-secret"; // 16 UTF-16 code units, 16 UTF-8 bytes
    const multiByteSameLen = "é".repeat(16); // 16 UTF-16 code units, 32 UTF-8 bytes!
    assert.equal(multiByteSameLen.length, asciiSecret.length);
    assert.equal(verifyCoordinatorSecret(multiByteSameLen, asciiSecret), false);
  });

  it("rejects 3xx redirect responses and trips circuit breaker instead of leaking bearer secret", async () => {
    const cfg = { baseUrl: "http://127.0.0.1:8097", secret: "pxl-coord-secret-0123456789" };
    let observedRedirect: RequestRedirect | undefined;
    const redirectFetch = (async (_url: string, init?: RequestInit) => {
      observedRedirect = init?.redirect;
      return new Response(null, { status: 302, headers: { Location: "https://evil.example/" } });
    }) as unknown as typeof fetch;

    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) {
      const ok = await pushCoordinatorTicket(
        { jobId: `redir-${i}`, kind: "submission", priority: 0, requiredPool: "official" },
        { config: cfg, fetchImpl: redirectFetch, nowMs: t0 },
      );
      assert.equal(ok, false);
    }
    assert.equal(observedRedirect, "error");
    assert.equal(isCoordinatorCircuitOpen(t0 + 1_000), true);
  });

  it("produces deterministic HRW scores matching Go coordinator bit-for-bit", () => {
    const manifest = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    assert.equal(hrwScore("worker-1", manifest), 1343409129200801);
    assert.equal(hrwScore("worker-2", manifest), 6958600844718102);
  });
});
