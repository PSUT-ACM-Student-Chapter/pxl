import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { countJudgehosts, evaluateIcpcHealth } from "./icpc-health";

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

describe("countJudgehosts", () => {
  const NOW = 1_700_000_000;

  it("ignores DOMjudge's unpolled example-judgehost1 fixture and hidden hosts", () => {
    const res = countJudgehosts(
      [
        { hostname: "example-judgehost1", enabled: false, hidden: false, polltime: null },
        { hostname: "pxl-judgehost-1", enabled: true, hidden: false, polltime: NOW - 10 },
        { hostname: "pxl-judgehost-2", enabled: true, hidden: false, polltime: NOW - 30 },
        { hostname: "retired-host", enabled: false, hidden: true, polltime: null },
      ],
      NOW,
    );
    assert.deepEqual(res, { active: 2, total: 2 });
  });

  it("still counts real disabled or stale judgehosts in total so outages stay visible", () => {
    const res = countJudgehosts(
      [
        { hostname: "pxl-judgehost-1", enabled: true, hidden: false, polltime: NOW - 15 },
        { hostname: "pxl-judgehost-2", enabled: true, hidden: false, polltime: NOW - 300 },
        { hostname: "pxl-judgehost-3", enabled: false, hidden: false, polltime: NOW - 5 },
      ],
      NOW,
    );
    assert.deepEqual(res, { active: 1, total: 3 });
  });

  it("counts example-judgehost1 if it has actually polled and handles string/zero polltime", () => {
    assert.deepEqual(
      countJudgehosts(
        [
          { hostname: "example-judgehost1", enabled: false, hidden: false, polltime: 0 },
          { hostname: "example-judgehost1", enabled: false, hidden: false, polltime: "" },
          { hostname: "pxl-judgehost-1", enabled: true, hidden: false, polltime: String(NOW - 5) },
        ],
        NOW,
      ),
      { active: 1, total: 1 },
    );
    assert.deepEqual(
      countJudgehosts(
        [{ hostname: "example-judgehost1", enabled: true, hidden: false, polltime: NOW - 5 }],
        NOW,
      ),
      { active: 1, total: 1 },
    );
  });
});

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

  it("evaluates disk free space thresholds (ok, low -> degraded, critical -> down) and passes through judgehosts", () => {
    const GB = 1024 * 1024 * 1024;
    const healthy = evaluateIcpcHealth({
      ...BASE,
      diskFreeBytes: 40 * GB,
      diskTotalBytes: 100 * GB,
      judgehosts: [{ hostname: "jh-1", enabled: true, polltime: 1700000000, online: true }],
    });
    assert.equal(healthy.ok, true);
    assert.equal(healthy.checks.disk.status, "ok");
    assert.equal(healthy.checks.disk.freeGb, 40);
    assert.equal(healthy.checks.disk.usedPct, 60);
    assert.equal(healthy.checks.domjudge.judgehosts.length, 1);

    const low = evaluateIcpcHealth({ ...BASE, diskFreeBytes: 3.5 * GB, diskTotalBytes: 25 * GB });
    assert.equal(low.ok, true);
    assert.equal(low.status, "degraded");
    assert.equal(low.checks.disk.status, "low");

    const critical = evaluateIcpcHealth({ ...BASE, diskFreeBytes: 1.2 * GB, diskTotalBytes: 100 * GB });
    assert.equal(critical.ok, false);
    assert.equal(critical.status, "down");
    assert.equal(critical.checks.disk.status, "critical");
  });
});
