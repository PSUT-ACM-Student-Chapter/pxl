import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildContestReadinessSnapshot,
  detectDbEngine,
  evaluateDbReadiness,
  evaluateNetworkReadiness,
  evaluateVpsReadiness,
  evaluateWorkerReadiness,
} from "./icpc-readiness-rules";

describe("icpc-readiness-rules (#832)", () => {
  it("detects PostgreSQL 16 vs PGlite cleanly", () => {
    const pg = detectDbEngine({ versionString: "PostgreSQL 16.4 (Debian 16.4-1)" });
    assert.equal(pg.engine, "postgres");
    assert.equal(pg.label, "PostgreSQL 16.4");

    const pgl = detectDbEngine({ versionString: "PostgreSQL 16.3 on wasm32-unknown-emscripten" });
    assert.equal(pgl.engine, "pglite");
    assert.match(pgl.label, /PGlite/);
  });

  it("warns on PGlite <= 30 teams and hard-fails on > 30 teams, prepare=true, or pool > 1", () => {
    const small = evaluateDbReadiness(
      { engine: "pglite", versionLabel: "PGlite", prepareEnabled: false, dbPoolMax: 1 },
      25,
    );
    assert.equal(small[0]?.status, "warn");

    const over30 = evaluateDbReadiness(
      { engine: "pglite", versionLabel: "PGlite", prepareEnabled: false, dbPoolMax: 1 },
      31,
    );
    assert.equal(over30[0]?.status, "fail");
    assert.match(over30[0]?.detail ?? "", /1 connection/i);

    const badPrep = evaluateDbReadiness(
      { engine: "pglite", versionLabel: "PGlite", prepareEnabled: true, dbPoolMax: 1 },
      10,
    );
    assert.equal(badPrep[0]?.status, "fail");

    const badPool = evaluateDbReadiness(
      { engine: "pglite", versionLabel: "PGlite", prepareEnabled: false, dbPoolMax: 5 },
      10,
    );
    assert.equal(badPool[0]?.status, "fail");
  });

  it("flags plain-HTTP Secure cookie mismatch as hard FAIL and offline cluster peers as BLOCKED", () => {
    const checks = evaluateNetworkReadiness({
      env: {
        NODE_ENV: "production",
        ARENA_PROFILE: "full",
        NEXT_PUBLIC_SITE_URL: "http://10.0.0.5:3000",
      },
      peers: [
        { nodeId: "lan-1", label: "Campus LAN", status: "offline", lastError: "VLAN blocked" },
      ],
    });
    assert.equal(checks.find((c) => c.id === "lan-http-cookie")?.status, "fail");
    assert.equal(checks.find((c) => c.id === "lan-peers")?.status, "blocked");
  });

  it("flags process_dev workers, clock skew, duplicate tokens, and high JUDGE_ERROR rate", () => {
    const checks = evaluateWorkerReadiness({
      enrolledTeams: 120,
      recentJudgeErrorCount: 4,
      recentTotalVerdicts: 20,
      workers: [
        {
          id: "w1",
          name: "lab-01",
          pool: "official",
          slots: 4,
          online: true,
          isolationMode: "process_dev",
          clockSkewSec: 75,
          duplicateTokenFlap: true,
        },
      ],
    });
    assert.equal(checks.find((c) => c.id === "workers-isolation")?.status, "fail");
    assert.equal(checks.find((c) => c.id === "workers-clock-skew")?.status, "fail");
    assert.equal(checks.find((c) => c.id === "workers-dup-token")?.status, "fail");
    assert.equal(checks.find((c) => c.id === "workers-judge-error-rate")?.status, "fail");
  });

  it("rolls up checks into 6 pillars and flags unscaled IDE cap / standard preset for 300 teams", () => {
    const vpsChecks = evaluateVpsReadiness({
      enrolledTeams: 300,
      ulimitNofile: 65536,
      somaxconn: 4096,
      eventLoopLagMs: 12,
      sseListeners: 280,
      sseCap: 500,
      scalingPreset: "standard",
      ideGlobalRunsPerHour: 2000,
      recommendedIdeRunsPerHour: 12000,
    });
    const snap = buildContestReadinessSnapshot({
      dbEngine: "postgres",
      dbEngineLabel: "PostgreSQL 16",
      checks: vpsChecks,
    });
    assert.equal(snap.pillars.length, 6);
    assert.equal(snap.overall, "fail");
    assert.equal(snap.pillars.find((p) => p.id === "vps")?.status, "fail");
    assert.equal(snap.pillars.find((p) => p.id === "ide")?.status, "warn");
  });
});
