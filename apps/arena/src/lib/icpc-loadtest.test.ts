import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLoadTestCommands,
  checkIcpcLabOriginCompatibility,
  evaluatePlaybookBenchmarks,
  getLoadTestPreset,
  isLoadTestEnvironmentAllowed,
  LOADTEST_PRESETS,
  normalizeLoadTestPayload,
} from "./icpc-loadtest-core";
import {
  clearLoadTestTelemetry,
  extractBearerToken,
  getLoadTestTelemetry,
  mintLoadTestToken,
  readTextWithLimit,
  recordLoadTestTelemetry,
  verifyLoadTestToken,
} from "./icpc-loadtest";
import { isPathAllowedInLanProfile } from "./lan-profile";
import type { TopologySnapshot } from "./icpc-topology-rules";

const TEST_SECRET = "0123456789abcdef0123456789abcdef-loadtest-test-secret";

function withAppSecret(fn: () => void) {
  const prev = process.env.APP_SECRET;
  process.env.APP_SECRET = TEST_SECRET;
  try {
    fn();
  } finally {
    if (prev === undefined) delete process.env.APP_SECRET;
    else process.env.APP_SECRET = prev;
  }
}

describe("icpc-loadtest-core", () => {
  it("hard-blocks all production psutacm.com domains and APP_ENV=production even with loopback APP_URL", () => {
    for (const prodUrl of [
      "https://arena.psutacm.com",
      "arena.psutacm.com",
      "https://judge.psutacm.com",
      "https://psutacm.com",
      "https://www.psutacm.com",
    ]) {
      assert.equal(
        isLoadTestEnvironmentAllowed({
          NODE_ENV: "production",
          NEXT_PUBLIC_APP_URL: prodUrl,
          PXL_ALLOW_LOADTEST: "1",
          ARENA_PROFILE: "lan-contest",
          APP_ENV: "dev",
        }),
        false,
        `expected ${prodUrl} to always be blocked`,
      );
      assert.equal(
        isLoadTestEnvironmentAllowed({
          NODE_ENV: "development",
          APP_URL: prodUrl,
        }),
        false,
        `expected APP_URL=${prodUrl} to always be blocked`,
      );
      assert.equal(
        isLoadTestEnvironmentAllowed({ NODE_ENV: "development" }, [prodUrl]),
        false,
        `expected extraOrigin=${prodUrl} to always be blocked`,
      );
    }

    assert.equal(
      isLoadTestEnvironmentAllowed({
        NODE_ENV: "production",
        APP_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://contest.example.org",
      }),
      false,
    );
    // Regression: APP_ENV=production + internal loopback APP_URL must stay blocked.
    assert.equal(
      isLoadTestEnvironmentAllowed({
        NODE_ENV: "production",
        APP_ENV: "production",
        APP_URL: "http://127.0.0.1:3000",
      }),
      false,
    );
    // Regression: APP_ENV=production must override ARENA_PROFILE=lan-contest for live LAN contests.
    assert.equal(
      isLoadTestEnvironmentAllowed({
        NODE_ENV: "production",
        APP_ENV: "production",
        ARENA_PROFILE: "lan-contest",
        NEXT_PUBLIC_APP_URL: "http://192.168.10.5:3000",
      }),
      false,
    );
    // Regression: untrusted/internal extraOrigins (request Host / localhost request.url) must NEVER grant allow.
    assert.equal(
      isLoadTestEnvironmentAllowed(
        {
          NODE_ENV: "production",
          NEXT_PUBLIC_APP_URL: "https://custom-prod.example.org",
        },
        ["staging-spoof.example.org", "http://localhost:3000/api/icpc/x/loadtest/telemetry"],
      ),
      false,
    );
  });

  it("allows local dev, dev/staging sites, LAN profile, and private IPs", () => {
    assert.equal(
      isLoadTestEnvironmentAllowed({ NODE_ENV: "development" }),
      true,
    );
    assert.equal(
      isLoadTestEnvironmentAllowed({
        NODE_ENV: "production",
        ARENA_PROFILE: "lan-contest",
        NEXT_PUBLIC_APP_URL: "http://192.168.10.5:3000",
      }),
      true,
    );
    assert.equal(
      isLoadTestEnvironmentAllowed({
        NODE_ENV: "production",
        APP_ENV: "dev",
        NEXT_PUBLIC_APP_URL: "https://dev-arena.psutacm.com",
      }),
      true,
    );
    assert.equal(
      isLoadTestEnvironmentAllowed({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://staging-arena.example.org",
      }),
      true,
    );
    assert.equal(
      isLoadTestEnvironmentAllowed({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
      }),
      true,
    );
    assert.equal(
      isLoadTestEnvironmentAllowed({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://custom-lab.example.org",
        PXL_ALLOW_LOADTEST: "1",
      }),
      true,
    );
  });

  it("flags *.psutacm.com origins as CLI-only for standalone icpc-lab compatibility", () => {
    assert.equal(
      checkIcpcLabOriginCompatibility("http://127.0.0.1:3000").compatible,
      true,
    );
    assert.equal(
      checkIcpcLabOriginCompatibility("http://192.168.1.50:3000").compatible,
      true,
    );
    assert.equal(
      checkIcpcLabOriginCompatibility("https://dev-arena.psutacm.com").compatible,
      false,
    );
  });

  it("normalizes pxl-worker --json reports, icpc-lab snapshots, and strips prototype-polluting endpoint keys", () => {
    // 1. pxl-worker --json Report shape + prototype-pollution + IDE 503 shedding subtraction
    const evilJson = JSON.parse(
      '{"baseUrl":"http://127.0.0.1:3000","slug":"regional-2026","teams":300,"elapsedMs":60000,"loggedInTeams":300,"sseConnected":295,"sseDrops":0,"cacheHitRatioPct":94.2,"totalRequests":4800,"totalErrors":0,"ideShed503":40,"ideRate429":5,"endpoints":{"__proto__":{"count":99},"constructor":{"count":99},"ide_run":{"count":55,"ok2xx":55,"notMod304":0,"errors":0,"p50Ms":5,"p95Ms":12,"p99Ms":20},"state":{"count":1800,"ok2xx":120,"notMod304":1680,"errors":0,"p50Ms":12,"p95Ms":42,"p99Ms":78},"scoreboard":{"count":1800,"ok2xx":150,"notMod304":1650,"errors":0,"p50Ms":15,"p95Ms":55,"p99Ms":92},"submit":{"count":180,"ok2xx":180,"notMod304":0,"errors":0,"p50Ms":22,"p95Ms":64,"p99Ms":110}}}',
    ) as unknown;
    const workerSnap = normalizeLoadTestPayload(evilJson);
    assert.ok(workerSnap);
    assert.equal(workerSnap.source, "pxl-worker");
    assert.equal(workerSnap.running, false);
    assert.equal(workerSnap.final, true);
    assert.equal(workerSnap.submittedOk, 180);
    assert.equal(workerSnap.subsPerMinActual, 180);
    assert.equal(workerSnap.ideOk, 10);
    assert.equal(workerSnap.ideShed503, 40);
    assert.equal(workerSnap.stateP95Ms, 42);
    assert.equal(workerSnap.scoreboardP95Ms, 55);
    assert.equal(Object.hasOwn(workerSnap.endpoints, "__proto__"), false);
    assert.equal(Object.hasOwn(workerSnap.endpoints, "constructor"), false);

    // 2. icpc-lab /api/report.json Snapshot shape (including series subsPerMinActual)
    const labSnap = normalizeLoadTestPayload({
      running: false,
      activeScenario: "kickoff_300",
      config: { spectatorCount: 300, subsPerMin: 180 },
      manifestSummary: { teamCount: 300 },
      series: [{ subsPerMinActual: 174.5 }],
      stats: {
        submitAttempts: 200,
        submittedOk: 200,
        submitServerErrors: 0,
        submitNetworkErrors: 0,
        submitP50Ms: 25,
        submitP95Ms: 70,
        submitP99Ms: 120,
        pollRequests: 3000,
        pollErrors: 0,
        lowChurnPollCond: 2000,
        lowChurnCacheHitPct: 96.4,
        stateP95Ms: 38,
        scoreboardP95Ms: 62,
        sseConnected: 300,
        sseEvicted: 0,
        sseReconnects: 0,
        verdictsReceived: 200,
        verdictsMatched: 200,
      },
    });
    assert.ok(labSnap);
    assert.equal(labSnap.source, "icpc-lab");
    assert.equal(labSnap.cacheHitRatioPct, 96.4);
    assert.equal(labSnap.verdictAccuracyPct, 100);
    assert.equal(labSnap.subsPerMinActual, 174.5);
    assert.equal(labSnap.totalErrors, 0);

    // 3. Invalid payload returns null
    assert.equal(normalizeLoadTestPayload({ hello: "world" }), null);
    assert.equal(normalizeLoadTestPayload(null), null);
  });

  it("grades telemetry & topology against LARGE_CONTEST_PLAYBOOK targets", () => {
    const goodSnap = normalizeLoadTestPayload({
      source: "icpc-lab",
      running: true,
      teams: 300,
      loggedInTeams: 300,
      sseConnected: 300,
      sseDrops: 0,
      cacheHitRatioPct: 95.5,
      totalRequests: 5000,
      totalErrors: 0,
      stateP95Ms: 44,
      scoreboardP95Ms: 88,
    });
    const fakeTopology = {
      arena: { cpuPct: 38, ramPct: 45, eventLoopLagMs: 4 },
    } as unknown as TopologySnapshot;

    const passGrade = evaluatePlaybookBenchmarks(goodSnap, fakeTopology);
    assert.equal(passGrade.overall, "pass");
    assert.equal(passGrade.passedCount, 5);

    const badSnap = normalizeLoadTestPayload({
      source: "pxl-worker",
      running: false,
      teams: 300,
      sseConnected: 200,
      sseDrops: 18,
      cacheHitRatioPct: 45,
      totalRequests: 1000,
      totalErrors: 80,
      stateP95Ms: 420,
      scoreboardP95Ms: 650,
    });
    const hotTopology = {
      arena: { cpuPct: 92, ramPct: 80, eventLoopLagMs: 45 },
    } as unknown as TopologySnapshot;
    const failGrade = evaluatePlaybookBenchmarks(badSnap, hotTopology);
    assert.equal(failGrade.overall, "fail");
    assert.equal(failGrade.passedCount, 0);
  });

  it("builds safely shell-quoted commands and masks secrets when requested", () => {
    const preset = getLoadTestPreset("kickoff_300");
    assert.equal(preset.teams, 300);
    assert.equal(LOADTEST_PRESETS.length, 6);

    const cmds = buildLoadTestCommands({
      origin: "http://127.0.0.1:3000/",
      slug: "psut-2026",
      preset,
      password: "staging'pass",
      reportUrl: "http://127.0.0.1:3000/api/icpc/psut-2026/loadtest/telemetry",
      runToken: "tok.sig",
    });
    assert.match(cmds.icpcLabCommand, /\.\/icpc-lab --manifest 'psut-2026-lab-manifest\.json'/);
    assert.match(cmds.workerCliCommand, /PXL_LOADTEST_PASSWORD='staging'\\''pass'/);
    assert.match(cmds.workerCliCommand, /PXL_LOADTEST_RUN_TOKEN='tok\.sig'/);
    assert.match(cmds.workerCliCommand, /--report-url 'http:\/\/127\.0\.0\.1:3000\/api\/icpc\/psut-2026\/loadtest\/telemetry'/);
    assert.match(cmds.workerCliJsonCommand, /--json > loadtest-report\.json/);

    const masked = buildLoadTestCommands({
      origin: "http://127.0.0.1:3000/",
      slug: "psut-2026",
      preset,
      password: "staging-secret-pass",
      reportUrl: "http://127.0.0.1:3000/api/icpc/psut-2026/loadtest/telemetry",
      runToken: "tok.secret-sig",
      maskSecrets: true,
    });
    assert.equal(masked.workerCliCommand.includes("staging-secret-pass"), false);
    assert.equal(masked.workerCliCommand.includes("tok.secret-sig"), false);
  });

  it("allows load-test studio & API routes under Slim LAN profile", () => {
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/admin/load-test"), true);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/loadtest/telemetry"), true);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/loadtest/control"), true);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/loadtest/manifest"), true);
  });
});

describe("icpc-loadtest server tokens, streaming body cap & telemetry ring", () => {
  it("mints and verifies scoped HMAC tokens and rejects tampering or cross-scope reuse", () => {
    withAppSecret(() => {
      const teleTok = mintLoadTestToken("contest-1", "telemetry", 300);
      const ctrlTok = mintLoadTestToken("contest-1", "control", 300);

      assert.ok(verifyLoadTestToken(teleTok, "telemetry", "contest-1"));
      assert.equal(verifyLoadTestToken(teleTok, "control", "contest-1"), null);
      assert.equal(verifyLoadTestToken(teleTok, "telemetry", "contest-2"), null);
      assert.equal(verifyLoadTestToken(`${teleTok}x`, "telemetry", "contest-1"), null);
      assert.ok(verifyLoadTestToken(ctrlTok, "control", "contest-1"));

      const req = new Request("http://127.0.0.1:3000/test", {
        headers: { Authorization: `Bearer ${teleTok}` },
      });
      assert.equal(extractBearerToken(req), teleTok);
      assert.equal(
        extractBearerToken(new Request("http://127.0.0.1:3000/test", { headers: { Authorization: "Bearer   " } })),
        null,
      );
    });
  });

  it("enforces streaming byte limits even without Content-Length", async () => {
    const okReq = new Request("http://127.0.0.1:3000/test", {
      method: "POST",
      body: '{"ok":true}',
    });
    const okRes = await readTextWithLimit(okReq, 64);
    assert.equal(okRes.ok, true);
    if (okRes.ok) assert.equal(okRes.text, '{"ok":true}');

    const bigReq = new Request("http://127.0.0.1:3000/test", {
      method: "POST",
      body: "a".repeat(256),
    });
    const bigRes = await readTextWithLimit(bigReq, 64);
    assert.equal(bigRes.ok, false);
    if (!bigRes.ok) assert.equal(bigRes.status, 413);
  });

  it("stores bounded telemetry samples in memory and marks stale running streams", () => {
    const cid = "contest-ring-test";
    clearLoadTestTelemetry(cid);
    const baseMs = 1_700_000_000_000;

    for (let i = 0; i < 140; i++) {
      const snap = normalizeLoadTestPayload(
        {
          source: "icpc-lab",
          running: true,
          teams: 300,
          sseConnected: 290,
          totalRequests: i * 10,
          totalErrors: 0,
          subsPerMinActual: i,
          stateP95Ms: 30,
          cacheHitRatioPct: 95,
        },
        { nowIso: new Date(baseMs + i * 1000).toISOString() },
      )!;
      recordLoadTestTelemetry(cid, snap, baseMs + i * 1000);
    }

    const fresh = getLoadTestTelemetry(cid, baseMs + 141_000);
    assert.ok(fresh.latest);
    assert.equal(fresh.latest.running, true);
    assert.equal(fresh.stale, false);
    assert.equal(fresh.samples.length, 120);

    // After 20s without heartbeat, running flag flips to false & stale=true
    const staleRes = getLoadTestTelemetry(cid, baseMs + 165_000);
    assert.equal(staleRes.stale, true);
    assert.equal(staleRes.latest?.running, false);

    clearLoadTestTelemetry(cid);
    assert.equal(getLoadTestTelemetry(cid).latest, null);
  });
});
