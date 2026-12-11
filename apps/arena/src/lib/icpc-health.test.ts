import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateIcpcHealth } from "./icpc-health";

const BASE = {
  dbOk: true,
  domjudgeConfigured: true,
  domjudgeReachable: true,
  domjudgeVersion: "8.3.1",
  activeJudgehosts: 2,
  totalJudgehosts: 2,
  storageWritable: true,
  chunkStagingWritable: true,
  chunkStagingUsedBytes: 10 * 1024 * 1024,
  chunkStagingQuotaBytes: 512 * 1024 * 1024,
  runningContests: 0,
  runningDomjudgeContests: 0,
  checkedAtIso: "2026-12-10T18:00:00.000Z",
};

describe("evaluateIcpcHealth", () => {
  it("returns ok when DB, DOMjudge with active judgehosts, storage, and staging are healthy", () => {
    const report = evaluateIcpcHealth(BASE);
    assert.equal(report.ok, true);
    assert.equal(report.status, "ok");
    assert.equal(report.checks.domjudge.status, "ok");
    assert.equal(report.checks.domjudge.activeJudgehosts, 2);
  });

  it("treats unconfigured DOMjudge as ok when idle, but down when a DOMjudge contest is running", () => {
    const idle = evaluateIcpcHealth({ ...BASE, domjudgeConfigured: false, domjudgeReachable: false, activeJudgehosts: 0 });
    assert.equal(idle.ok, true);
    assert.equal(idle.status, "ok");
    assert.equal(idle.checks.domjudge.status, "unconfigured");

    const running = evaluateIcpcHealth({
      ...BASE,
      domjudgeConfigured: false,
      domjudgeReachable: false,
      activeJudgehosts: 0,
      runningContests: 1,
      runningDomjudgeContests: 1,
    });
    assert.equal(running.ok, false);
    assert.equal(running.status, "down");
  });

  it("marks 0 active judgehosts as degraded when idle and down when a contest is running", () => {
    const idle = evaluateIcpcHealth({ ...BASE, activeJudgehosts: 0, totalJudgehosts: 2 });
    assert.equal(idle.ok, true);
    assert.equal(idle.status, "degraded");
    assert.equal(idle.checks.domjudge.status, "no_judgehosts");

    const live = evaluateIcpcHealth({ ...BASE, activeJudgehosts: 0, totalJudgehosts: 2, runningDomjudgeContests: 1 });
    assert.equal(live.ok, false);
    assert.equal(live.status, "down");
  });

  it("fails when DOMjudge is unreachable, DB is down, or storage is unwritable", () => {
    assert.equal(evaluateIcpcHealth({ ...BASE, domjudgeReachable: false }).ok, false);
    assert.equal(evaluateIcpcHealth({ ...BASE, dbOk: false }).ok, false);
    assert.equal(evaluateIcpcHealth({ ...BASE, storageWritable: false }).ok, false);
    assert.equal(evaluateIcpcHealth({ ...BASE, chunkStagingWritable: false }).ok, false);
  });

  it("flags chunk staging as degraded when usage exceeds 85% of quota", () => {
    const report = evaluateIcpcHealth({ ...BASE, chunkStagingUsedBytes: 460 * 1024 * 1024 });
    assert.equal(report.ok, true);
    assert.equal(report.status, "degraded");
    assert.equal(report.checks.chunkStaging.status, "high");
  });
});
