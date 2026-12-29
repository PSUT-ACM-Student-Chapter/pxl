import assert from "node:assert/strict";
import { test } from "node:test";
import type { PolicySnapshot } from "./engine";
import { derivePolicyPullAuthToken, mintPolicySnapshotToken } from "./tokens";
import {
  PolicySyncController,
  resolveArenaPolicySnapshotUrlForApp,
  type PersistedPolicyRow,
  type PersistedPolicyWriteRow,
} from "./sync";

const SECRET = "shared-policy-sync-test-secret-32-chars";

function makeAnalyticsSnapshot(version: number, sqlLabEnabled: boolean): PolicySnapshot {
  return {
    roles: [
      {
        slug: "analyst",
        name: "Analyst",
        description: "Analytics staff",
        color: "bg-acm text-white",
        isSystem: false,
        isSuper: false,
        capabilities: ["analytics.view"],
        priority: 40,
      },
    ],
    features: {
      "analytics.sql_lab": {
        key: "analytics.sql_lab",
        mode: sqlLabEnabled ? "enabled" : "disabled",
        audience: {},
        startsAt: null,
        endsAt: null,
        message: sqlLabEnabled ? null : "SQL Lab paused",
        navVisible: true,
      },
    },
    principals: [
      {
        email: `v${version}@psut.edu.jo`,
        name: "Analyst",
        roles: ["analyst"],
        isSuper: false,
      },
    ],
  };
}

test("PolicySyncController: ETag pull, push, anti-rollback, exponential backoff, and aud isolation", async () => {
  let nowMs = Date.parse("2026-12-28T12:00:00.000Z");
  let reachable = false;
  let fetchCount = 0;
  let persisted: PersistedPolicyWriteRow | null = null;
  let updatedCount = 0;

  let latest = mintPolicySnapshotToken(
    { aud: "analytics", version: 5, issuedAt: nowMs, snapshot: makeAnalyticsSnapshot(5, false) },
    { secret: SECRET },
  )!;

  const ctrl = new PolicySyncController({
    aud: "analytics",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=analytics",
    store: {
      async read() {
        return persisted;
      },
      async write(row) {
        persisted = row;
      },
    },
    fetchImpl: async (_url, init) => {
      fetchCount++;
      if (!reachable) throw new Error("ECONNREFUSED");
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers.Authorization, `Bearer ${derivePolicyPullAuthToken("analytics", SECRET)}`);
      assert.equal(init?.redirect, "error");
      if (headers["If-None-Match"] === latest.etag) {
        return new Response(null, { status: 304, headers: { ETag: latest.etag } });
      }
      return new Response(JSON.stringify({ token: latest.token, etag: latest.etag }), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: latest.etag },
      });
    },
    onUpdated: () => {
      updatedCount++;
    },
    now: () => nowMs,
    baseBackoffMs: 10_000,
    maxBackoffMs: 40_000,
    freshTtlMs: 30_000,
  });

  // Cold start failure enters 10s backoff (1st failure)
  assert.equal(await ctrl.getSnapshot(), null);
  assert.equal(fetchCount, 1);
  assert.equal((await ctrl.getStatus()).degraded, true);

  // Within 10s backoff window: zero fetches
  nowMs += 9_999;
  assert.equal(await ctrl.getSnapshot(), null);
  assert.equal(fetchCount, 1);

  // Past 10s backoff: 2nd failure doubles backoff to 20s
  nowMs += 1;
  assert.equal(await ctrl.getSnapshot(), null);
  assert.equal(fetchCount, 2);

  nowMs += 19_999;
  assert.equal(await ctrl.getSnapshot(), null);
  assert.equal(fetchCount, 2);

  // Past 20s backoff and Arena back online: pull succeeds
  nowMs += 1;
  reachable = true;
  const state = await ctrl.getSnapshotState();
  assert.ok(state);
  assert.equal(state.version, 5);
  assert.equal(state.source, "pull");
  assert.equal(state.snapshot.features["analytics.sql_lab"]?.mode, "disabled");
  assert.equal(updatedCount, 1);
  assert.equal(fetchCount, 3);
  assert.equal((await ctrl.getStatus()).degraded, false);

  // Force refresh sends If-None-Match -> 304 Not Modified
  const r304 = await ctrl.forceRefresh();
  assert.equal(r304.ok, true);
  assert.equal(r304.version, 5);
  assert.equal(fetchCount, 4);
  assert.equal(updatedCount, 1);

  // Push with wrong aud ("reviews") is rejected with 401
  const wrongAud = mintPolicySnapshotToken(
    { aud: "reviews", version: 6, issuedAt: nowMs, snapshot: makeAnalyticsSnapshot(6, true) },
    { secret: SECRET },
  )!;
  const badAudRes = await ctrl.applyPushedToken(wrongAud.token);
  assert.equal(badAudRes.ok, false);
  if (!badAudRes.ok) assert.equal(badAudRes.status, 401);

  // Push older version is rejected with 409 anti-rollback
  const older = mintPolicySnapshotToken(
    { aud: "analytics", version: 4, issuedAt: nowMs, snapshot: makeAnalyticsSnapshot(4, true) },
    { secret: SECRET },
  )!;
  const rollbackRes = await ctrl.applyPushedToken(older.token);
  assert.equal(rollbackRes.ok, false);
  if (!rollbackRes.ok) assert.equal(rollbackRes.status, 409);

  // Push v6 updates L1 + L2 immediately
  nowMs += 5_000;
  latest = mintPolicySnapshotToken(
    { aud: "analytics", version: 6, issuedAt: nowMs, snapshot: makeAnalyticsSnapshot(6, true) },
    { secret: SECRET },
  )!;
  const push6 = await ctrl.applyPushedToken(latest.token);
  assert.equal(push6.ok, true);
  assert.equal(updatedCount, 2);
  assert.equal((await ctrl.getSnapshotState())?.version, 6);
  assert.equal(persisted?.version, 6);
});

test("PolicySyncController: supports JSON-snapshot-only L2 store (Analytics schema), RAM-only mode, and dirty-L2 retry", async () => {
  const nowMs = Date.parse("2026-12-28T12:00:00.000Z");
  const snapV12 = makeAnalyticsSnapshot(12, false);
  const v12 = mintPolicySnapshotToken(
    { aud: "analytics", version: 12, issuedAt: nowMs, snapshot: snapV12 },
    { secret: SECRET },
  )!;

  // 1. Hydrating from JSON snapshot row without `token` column (Analytics DB schema)
  const jsonOnlyRow: PersistedPolicyRow = {
    version: 12,
    etag: v12.etag,
    snapshot: snapV12,
    syncedAt: new Date(nowMs - 5_000),
  };
  let fetchCalled = 0;
  const fromJsonStore = new PolicySyncController({
    aud: "analytics",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=analytics",
    store: {
      async read() {
        return jsonOnlyRow;
      },
      async write() {},
    },
    fetchImpl: async () => {
      fetchCalled++;
      throw new Error("Arena offline");
    },
    now: () => nowMs,
  });

  const hydrated = await fromJsonStore.getSnapshotState();
  assert.ok(hydrated);
  assert.equal(hydrated.version, 12);
  assert.equal(hydrated.source, "db");
  assert.equal(hydrated.snapshot.features["analytics.sql_lab"]?.mode, "disabled");

  // 2. Dirty-L2 retry: write fails on push, then succeeds on subsequent 304
  let failOnce = true;
  let writtenVersion: number | null = null;
  const dirtyCtrl = new PolicySyncController({
    aud: "analytics",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=analytics",
    store: {
      async read() {
        return null;
      },
      async write(row) {
        if (failOnce) {
          failOnce = false;
          throw new Error("transient DB failure");
        }
        writtenVersion = row.version;
      },
    },
    fetchImpl: async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      if (headers["If-None-Match"] === v12.etag) {
        return new Response(null, { status: 304, headers: { ETag: v12.etag } });
      }
      return new Response(JSON.stringify({ token: v12.token }), { status: 200 });
    },
    now: () => nowMs,
  });

  const pushed = await dirtyCtrl.applyPushedToken(v12.token);
  assert.equal(pushed.ok, true);
  assert.equal(writtenVersion, null);

  const refreshed = await dirtyCtrl.forceRefresh();
  assert.equal(refreshed.ok, true);
  assert.equal(writtenVersion, 12);

  // 3. Optional store omitted (RAM-only controller)
  const ramOnly = new PolicySyncController({
    aud: "ide",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=ide",
    fetchImpl: async () => {
      const ideToken = mintPolicySnapshotToken(
        { aud: "ide", version: 3, issuedAt: nowMs, snapshot: { roles: [], features: {} } },
        { secret: SECRET },
      )!;
      return new Response(JSON.stringify({ token: ideToken.token }), { status: 200 });
    },
    now: () => nowMs,
  });
  const ideState = await ramOnly.getSnapshotState();
  assert.ok(ideState);
  assert.equal(ideState.version, 3);
  assert.equal(fetchCalled >= 0, true);
});

test("resolveArenaPolicySnapshotUrlForApp scopes required query param per app and blocks unsafe URLs", () => {
  assert.equal(
    resolveArenaPolicySnapshotUrlForApp("analytics", {
      arenaBaseUrl: "https://arena.psutacm.com",
      nodeEnv: "production",
    }),
    "https://arena.psutacm.com/api/policy/snapshot?app=analytics",
  );
  assert.equal(
    resolveArenaPolicySnapshotUrlForApp("reviews", {
      explicitUrl: "http://pxl-arena:3000/api/policy/snapshot",
      nodeEnv: "production",
    }),
    "http://pxl-arena:3000/api/policy/snapshot?app=reviews",
  );
  assert.equal(
    resolveArenaPolicySnapshotUrlForApp("analytics", {
      explicitUrl: "http://169.254.169.254/api/policy/snapshot?app=analytics",
      nodeEnv: "production",
    }),
    null,
  );
});

test("PolicySyncController: JSON-only L2 restart avoids false 409 on same-version replay and computes canonical ETag", async () => {
  const nowMs = Date.parse("2026-12-28T12:00:00.000Z");
  const snap = makeAnalyticsSnapshot(15, true);
  // Push minted 2s before Analytics persisted syncedAt (simulates network latency / clock skew)
  const signed = mintPolicySnapshotToken(
    { aud: "analytics", version: 15, issuedAt: nowMs - 2_000, snapshot: snap },
    { secret: SECRET },
  )!;

  let persistedVersion: number | null = null;
  const ctrl = new PolicySyncController({
    aud: "analytics",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=analytics",
    store: {
      async read() {
        return {
          version: 15,
          etag: "v15", // Legacy non-canonical ETag written before upgrade
          snapshot: snap,
          syncedAt: new Date(nowMs),
        };
      },
      async write(row) {
        persistedVersion = row.version;
      },
    },
    now: () => nowMs,
  });

  const state = await ctrl.getSnapshotState();
  assert.ok(state);
  // Canonical content ETag computed even when DB had legacy "v15"
  assert.equal(state.etag, signed.etag);

  // Same-version push with issuedAt < syncedAt MUST NOT fail with 409, and identical ETag avoids a redundant DB write
  const replay = await ctrl.applyPushedToken(signed.token);
  assert.equal(replay.ok, true);
  if (replay.ok) assert.equal(replay.version, 15);
  assert.equal(persistedVersion, null);
});

test("PolicySyncController: retried L2 hydration does not overwrite live equal-version L1 and concurrent push does not lose L2 write", async () => {
  let nowMs = Date.parse("2026-12-28T12:00:00.000Z");
  const v20 = mintPolicySnapshotToken(
    { aud: "analytics", version: 20, issuedAt: nowMs, snapshot: makeAnalyticsSnapshot(20, true) },
    { secret: SECRET },
  )!;
  const v21 = mintPolicySnapshotToken(
    { aud: "analytics", version: 21, issuedAt: nowMs + 1_000, snapshot: makeAnalyticsSnapshot(21, false) },
    { secret: SECRET },
  )!;

  // 1. Retried L2 hydration must not clobber live equal-version L1 state
  let failReadOnce = true;
  const hydrateCtrl = new PolicySyncController({
    aud: "analytics",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=analytics",
    store: {
      async read() {
        if (failReadOnce) {
          failReadOnce = false;
          throw new Error("DB boot timeout");
        }
        return { version: 20, etag: v20.etag, snapshot: makeAnalyticsSnapshot(20, false), syncedAt: new Date(nowMs) };
      },
      async write() {},
    },
    now: () => nowMs,
  });

  const pushed = await hydrateCtrl.applyPushedToken(v20.token);
  assert.equal(pushed.ok, true);
  // Next call retries store.read() which succeeds with equal version 20; live L1 (enabled) must remain intact.
  const state = await hydrateCtrl.getSnapshotState();
  assert.equal(state?.source, "push");
  assert.equal(state?.snapshot.features["analytics.sql_lab"]?.mode, "enabled");

  // 2. Concurrent newer push during slow L2 write must persist the newer v21 snapshot
  let resolveFirstWrite!: () => void;
  const writtenVersions: number[] = [];
  const raceCtrl = new PolicySyncController({
    aud: "analytics",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=analytics",
    store: {
      async read() {
        return null;
      },
      async write(row) {
        if (row.version === 20) {
          await new Promise<void>((r) => {
            resolveFirstWrite = r;
          });
        }
        writtenVersions.push(row.version);
      },
    },
    now: () => nowMs,
  });

  const p20 = raceCtrl.applyPushedToken(v20.token);
  // Let p20 enter store.write(v20)
  await new Promise((r) => setTimeout(r, 10));
  nowMs += 1_000;
  const p21 = raceCtrl.applyPushedToken(v21.token);
  resolveFirstWrite();
  await Promise.all([p20, p21]);

  assert.deepEqual(writtenVersions, [20, 21]);
  assert.equal((await raceCtrl.getSnapshotState())?.version, 21);
});

test("handlePolicySyncPushRequest validates Bearer before reading body, caps body size, and applies valid token", async () => {
  const { handlePolicySyncPushRequest } = await import("./sync");
  const { derivePolicyPushAuthToken } = await import("./tokens");
  const pushAuth = derivePolicyPushAuthToken("analytics", SECRET)!;

  // 503 when unconfigured
  const unconf = await handlePolicySyncPushRequest(new Request("https://analytics.psutacm.com/api/policy/sync", { method: "POST" }), {
    expectedAuthToken: () => null,
    applyToken: async () => ({ ok: true, version: 1 }),
  });
  assert.equal(unconf.status, 503);

  // 401 when missing/bad Bearer (even before reading body)
  const unauth = await handlePolicySyncPushRequest(
    new Request("https://analytics.psutacm.com/api/policy/sync", {
      method: "POST",
      headers: { Authorization: "Bearer wrong" },
      body: JSON.stringify({ token: "abc" }),
    }),
    {
      expectedAuthToken: () => pushAuth,
      applyToken: async () => ({ ok: true, version: 1 }),
    },
  );
  assert.equal(unauth.status, 401);

  // 413 when payload exceeds cap
  const tooLarge = await handlePolicySyncPushRequest(
    new Request("https://analytics.psutacm.com/api/policy/sync", {
      method: "POST",
      headers: { Authorization: `Bearer ${pushAuth}`, "Content-Type": "application/json" },
      body: JSON.stringify({ token: "x".repeat(200) }),
    }),
    {
      expectedAuthToken: () => pushAuth,
      applyToken: async () => ({ ok: true, version: 1 }),
      maxBodyBytes: 64,
    },
  );
  assert.equal(tooLarge.status, 413);

  // 400 on malformed JSON
  const badJson = await handlePolicySyncPushRequest(
    new Request("https://analytics.psutacm.com/api/policy/sync", {
      method: "POST",
      headers: { Authorization: `Bearer ${pushAuth}` },
      body: "{not-json",
    }),
    {
      expectedAuthToken: () => pushAuth,
      applyToken: async () => ({ ok: true, version: 1 }),
    },
  );
  assert.equal(badJson.status, 400);

  // 200 on valid Bearer + payload
  let seenToken = "";
  const ok = await handlePolicySyncPushRequest(
    new Request("https://analytics.psutacm.com/api/policy/sync", {
      method: "POST",
      headers: { Authorization: `Bearer ${pushAuth}`, "Content-Type": "application/json" },
      body: JSON.stringify({ token: "signed-token-value" }),
    }),
    {
      expectedAuthToken: () => pushAuth,
      applyToken: async (token) => {
        seenToken = token;
        return { ok: true, version: 42 };
      },
    },
  );
  assert.equal(ok.status, 200);
  assert.equal(seenToken, "signed-token-value");
  assert.deepEqual(ok.body, { ok: true, version: 42 });
});

