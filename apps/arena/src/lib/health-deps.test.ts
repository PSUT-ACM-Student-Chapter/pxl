import assert from "node:assert/strict";
import { test } from "node:test";
import { CF_SYNC_MAX_AGE_MS, evaluateDeps } from "./health-deps";

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);

test("returns ok when db, piston, and recent cf sync are all healthy", () => {
  const report = evaluateDeps({
    dbOk: true,
    pistonConfigured: true,
    pistonOk: true,
    lastSyncAt: new Date(NOW - 15 * 60_000),
    nowMs: NOW,
  });
  assert.deepEqual(report, {
    ok: true,
    db: { ok: true },
    piston: { ok: true, status: "ok" },
    cfSync: { ok: true, status: "ok", ageMinutes: 15 },
  });
});

test("treats unconfigured piston as healthy so local dev does not fail", () => {
  const report = evaluateDeps({
    dbOk: true,
    pistonConfigured: false,
    pistonOk: false,
    lastSyncAt: new Date(NOW - 5 * 60_000),
    nowMs: NOW,
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.piston, { ok: true, status: "unconfigured" });
});

test("fails when configured piston is down", () => {
  const report = evaluateDeps({
    dbOk: true,
    pistonConfigured: true,
    pistonOk: false,
    lastSyncAt: new Date(NOW - 5 * 60_000),
    nowMs: NOW,
  });
  assert.equal(report.ok, false);
  assert.deepEqual(report.piston, { ok: false, status: "down" });
});

test("fails when cf sync is stale (>2h) or never ran", () => {
  const stale = evaluateDeps({
    dbOk: true,
    pistonConfigured: false,
    pistonOk: false,
    lastSyncAt: new Date(NOW - CF_SYNC_MAX_AGE_MS - 60_000),
    nowMs: NOW,
  });
  assert.equal(stale.ok, false);
  assert.deepEqual(stale.cfSync, { ok: false, status: "stale", ageMinutes: 121 });

  const never = evaluateDeps({
    dbOk: true,
    pistonConfigured: false,
    pistonOk: false,
    lastSyncAt: null,
    nowMs: NOW,
  });
  assert.equal(never.ok, false);
  assert.deepEqual(never.cfSync, { ok: false, status: "never", ageMinutes: null });
});

test("fails when db is down", () => {
  const report = evaluateDeps({
    dbOk: false,
    pistonConfigured: true,
    pistonOk: true,
    lastSyncAt: new Date(NOW - 5 * 60_000),
    nowMs: NOW,
  });
  assert.equal(report.ok, false);
  assert.deepEqual(report.db, { ok: false });
});
