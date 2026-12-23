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

test("stays healthy when native IDE workers are online even if fallback Piston is down", () => {
  const report = evaluateDeps({
    dbOk: true,
    pistonConfigured: true,
    pistonOk: false,
    nativeIdePoolEnabled: true,
    nativeWorkersOnline: 3,
    lastSyncAt: new Date(NOW - 5 * 60_000),
    nowMs: NOW,
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.piston, { ok: true, status: "fallback_down" });
  assert.deepEqual(report.nativeWorkers, { ok: true, online: 3, enabled: true });
});

test("fails when both native IDE workers (0 online) and configured Piston are unavailable", () => {
  const report = evaluateDeps({
    dbOk: true,
    pistonConfigured: true,
    pistonOk: false,
    nativeIdePoolEnabled: true,
    nativeWorkersOnline: 0,
    lastSyncAt: new Date(NOW - 5 * 60_000),
    nowMs: NOW,
  });
  assert.equal(report.ok, false);
  assert.deepEqual(report.piston, { ok: false, status: "down" });
  assert.deepEqual(report.nativeWorkers, { ok: false, online: 0, enabled: true });
});
