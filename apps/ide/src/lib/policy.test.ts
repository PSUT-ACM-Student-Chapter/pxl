import assert from "node:assert/strict";
import { test } from "node:test";
import { mintPolicySnapshotToken } from "@pxl/policy/tokens";
import {
  baselineIdePolicyForAuth,
  DEFAULT_IDE_POLICY_STATE,
  DEFAULT_SIGNED_IN_IDE_POLICY_STATE,
  evaluateIdePublicSnapshot,
  fetchIdePolicySnapshot,
  ideFeatureMessage,
  mergeUserIdePolicy,
  policyStorageKeyForTarget,
} from "./policy";
import {
  createIdeServerPolicyCache,
  evaluateServerIdeFeature,
  resolveArenaIdeSnapshotUrl,
  verifySignedIdeSnapshotToken,
} from "../../server/policy.mjs";

const SECRET = "ide-policy-sync-test-secret-32-chars";

test("DEFAULT_IDE_POLICY_STATE enables public IDE features offline and gates auth-only workspaces", () => {
  assert.equal(DEFAULT_IDE_POLICY_STATE.source, "defaults");
  assert.equal(DEFAULT_IDE_POLICY_STATE.features["ide.public_run"].access, "full");
  assert.equal(DEFAULT_IDE_POLICY_STATE.features["ide.collab"].access, "full");
  assert.equal(DEFAULT_IDE_POLICY_STATE.features["ide.share_links"].access, "full");
  assert.equal(DEFAULT_IDE_POLICY_STATE.features["ide.contest_mode"].access, "full");
  // ide.workspaces defaults to requiresAuth: true so anonymous visitor sees hidden until signed in
  assert.equal(DEFAULT_IDE_POLICY_STATE.features["ide.workspaces"].access, "hidden");
});

test("baselineIdePolicyForAuth unlocks ide.workspaces when signed in while still honoring cached admin restrictions", () => {
  assert.equal(DEFAULT_SIGNED_IN_IDE_POLICY_STATE.source, "defaults");
  assert.equal(DEFAULT_SIGNED_IN_IDE_POLICY_STATE.features["ide.workspaces"].access, "full");
  assert.equal(DEFAULT_SIGNED_IN_IDE_POLICY_STATE.features["ide.workspaces"].visible, true);
  assert.equal(DEFAULT_SIGNED_IN_IDE_POLICY_STATE.features["ide.workspaces"].canWrite, true);

  // Without cached snapshot: signed-out stays hidden, signed-in stays open (no false CLOUD PAUSED banner)
  assert.equal(baselineIdePolicyForAuth(null, false).features["ide.workspaces"].access, "hidden");
  assert.equal(baselineIdePolicyForAuth(null, true).features["ide.workspaces"].access, "full");

  // Cached enabled snapshot: signed-in unlocks workspaces immediately
  const cachedOpen = {
    version: 3,
    etag: '"v3"',
    fetchedAt: 1000,
    snapshot: { roles: [], features: {} },
  };
  const signedInOpen = baselineIdePolicyForAuth(cachedOpen, true, 2000);
  assert.equal(signedInOpen.source, "cached");
  assert.equal(signedInOpen.version, 3);
  assert.equal(signedInOpen.features["ide.workspaces"].access, "full");
  assert.equal(signedInOpen.features["ide.workspaces"].canWrite, true);
  assert.equal(baselineIdePolicyForAuth(cachedOpen, false, 2000).features["ide.workspaces"].access, "hidden");

  // Cached admin read-only/disabled snapshot: still enforced immediately for signed-in users
  const cachedReadOnly = {
    version: 4,
    etag: '"v4"',
    fetchedAt: 1000,
    snapshot: {
      roles: [],
      features: {
        "ide.workspaces": {
          key: "ide.workspaces",
          mode: "read_only" as const,
          audience: { requiresAuth: true },
          startsAt: null,
          endsAt: null,
          message: "Maintenance window",
          navVisible: true,
        },
      },
    },
  };
  const signedInRo = baselineIdePolicyForAuth(cachedReadOnly, true, 2000);
  assert.equal(signedInRo.features["ide.workspaces"].access, "read_only");
  assert.equal(signedInRo.features["ide.workspaces"].canWrite, false);
  assert.equal(signedInRo.features["ide.workspaces"].message, "Maintenance window");
});

test("evaluateIdePublicSnapshot + mergeUserIdePolicy handles schedules, read-only, custom messages, and user overrides", () => {
  const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
  const base = evaluateIdePublicSnapshot(
    {
      roles: [],
      features: {
        "ide.public_run": {
          key: "ide.public_run",
          mode: "disabled",
          audience: {},
          startsAt: null,
          endsAt: null,
          message: "Runner maintenance until 14:00",
          navVisible: true,
        },
        "ide.collab": {
          key: "ide.collab",
          mode: "read_only",
          audience: {},
          startsAt: null,
          endsAt: null,
          message: "Rooms are view-only during exams",
          navVisible: true,
        },
        "ide.share_links": {
          key: "ide.share_links",
          mode: "enabled",
          audience: {},
          startsAt: "2026-12-24T13:00:00.000Z",
          endsAt: "2026-12-24T15:00:00.000Z",
          message: "Share links open at 13:00",
          navVisible: true,
        },
      },
    },
    { version: 7, source: "snapshot", nowMs },
  );

  assert.equal(base.features["ide.public_run"].access, "hidden");
  assert.equal(ideFeatureMessage(base.features["ide.public_run"], "fallback"), "Runner maintenance until 14:00");
  assert.equal(base.features["ide.collab"].readOnly, true);
  assert.equal(base.features["ide.collab"].canWrite, false);
  assert.equal(base.features["ide.share_links"].access, "hidden");

  // Server-evaluated per-user overlay (e.g. super admin / staff override) cleanly overrides public baseline
  const merged = mergeUserIdePolicy(base, {
    features: {
      "ide.public_run": { access: "full", mode: "disabled", message: null },
      "ide.workspaces": { access: "read_only", mode: "read_only", message: "Cloud writes paused" },
    },
    caps: ["ide.unlimited_runs", "ide.admin", "not.a.valid.cap"],
  });

  assert.equal(merged.source, "user");
  assert.equal(merged.features["ide.public_run"].access, "full");
  assert.equal(merged.features["ide.workspaces"].readOnly, true);
  assert.equal(merged.features["ide.workspaces"].canWrite, false);
  assert.equal(merged.features["ide.workspaces"].message, "Cloud writes paused");
  assert.deepEqual(merged.caps, ["ide.unlimited_runs", "ide.admin"]);

  // Anonymous overlay keeps source === "snapshot" so public refreshes still work
  const anonMerged = mergeUserIdePolicy(base, { features: { "ide.public_run": { access: "hidden" } } }, { authenticated: false });
  assert.equal(anonMerged.source, "snapshot");
});

test("fetchIdePolicySnapshot supports ETag 304, anti-rollback version, and offline graceful fallback", async () => {
  const etag = '"pxl-pol-abc123"';
  let seenIfNoneMatch: string | null = null;

  const updated = await fetchIdePolicySnapshot("https://arena.psutacm.com", {
    fetchImpl: async (_input, init) => {
      const headers = init?.headers as Record<string, string>;
      seenIfNoneMatch = headers["If-None-Match"] ?? null;
      return new Response(
        JSON.stringify({
          v: 1,
          aud: "ide",
          version: 4,
          etag,
          snapshot: {
            roles: [],
            features: {
              "ide.share_links": {
                key: "ide.share_links",
                mode: "disabled",
                audience: {},
                startsAt: null,
                endsAt: null,
                message: "Disabled for finals",
                navVisible: true,
              },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json", ETag: etag } },
      );
    },
  });
  assert.equal(updated.status, "updated");
  assert.equal(seenIfNoneMatch, null);
  if (updated.status === "updated") {
    assert.equal(updated.entry.version, 4);
    assert.equal(updated.entry.etag, etag);
    assert.equal(updated.entry.snapshot.features["ide.share_links"]?.mode, "disabled");
  }

  // ETag 304
  const notMod = await fetchIdePolicySnapshot("https://arena.psutacm.com", {
    etag,
    minVersion: 4,
    fetchImpl: async (_input, init) => {
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers["If-None-Match"], etag);
      return new Response(null, { status: 304, headers: { ETag: etag } });
    },
  });
  assert.equal(notMod.status, "not_modified");

  // Network error degrades silently to status: "error"
  const offline = await fetchIdePolicySnapshot("https://arena.psutacm.com", {
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  assert.equal(offline.status, "error");

  // Per-target localStorage keys never collide
  assert.notEqual(policyStorageKeyForTarget("default"), policyStorageKeyForTarget("dev"));
  assert.notEqual(policyStorageKeyForTarget("dev"), policyStorageKeyForTarget("judge"));
});

test("server/policy.mjs verifies signed IDE snapshots, enforces schedules & URL rules, and survives Arena downtime", async () => {
  assert.equal(
    resolveArenaIdeSnapshotUrl({ runUrl: "https://arena.psutacm.com/api/ide/public-run", nodeEnv: "production" }),
    "https://arena.psutacm.com/api/policy/snapshot?app=ide",
  );
  assert.equal(
    resolveArenaIdeSnapshotUrl({ explicitUrl: "http://169.254.169.254/api/policy/snapshot?app=ide", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveArenaIdeSnapshotUrl({ explicitUrl: "http://metadata.google.internal/api/policy/snapshot?app=ide", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveArenaIdeSnapshotUrl({ explicitUrl: "http://pxl-arena:3000/api/policy/snapshot", nodeEnv: "production" }),
    "http://pxl-arena:3000/api/policy/snapshot?app=ide",
  );

  // Schedule window applies to mode "enabled" with half-open [startsAt, endsAt)
  const schedSnap = {
    roles: [],
    features: {
      "ide.collab": {
        key: "ide.collab",
        mode: "enabled",
        startsAt: "2026-12-24T13:00:00.000Z",
        endsAt: "2026-12-24T15:00:00.000Z",
        message: "Open 13:00-15:00",
        navVisible: true,
      },
    },
  };
  assert.equal(evaluateServerIdeFeature(schedSnap, "ide.collab", Date.parse("2026-12-24T12:59:59.000Z")).visible, false);
  assert.equal(evaluateServerIdeFeature(schedSnap, "ide.collab", Date.parse("2026-12-24T13:00:00.000Z")).visible, true);
  assert.equal(evaluateServerIdeFeature(schedSnap, "ide.collab", Date.parse("2026-12-24T15:00:00.000Z")).visible, false);

  const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
  const signedV5 = mintPolicySnapshotToken(
    {
      aud: "ide",
      version: 5,
      issuedAt: nowMs,
      snapshot: {
        roles: [],
        features: {
          "ide.collab": {
            key: "ide.collab",
            mode: "read_only",
            audience: {},
            startsAt: null,
            endsAt: null,
            message: "Read-only rooms",
            navVisible: true,
          },
        },
      },
    },
    { secret: SECRET },
  )!;

  const verified = verifySignedIdeSnapshotToken(signedV5.token, { secret: SECRET, minVersion: 5 });
  assert.ok(verified);
  assert.equal(verified.version, 5);
  assert.equal(evaluateServerIdeFeature(verified.snapshot, "ide.collab", nowMs).readOnly, true);
  assert.equal(verifySignedIdeSnapshotToken(signedV5.token, { secret: SECRET, minVersion: 6 }), null);

  let arenaUp = false;
  const cache = createIdeServerPolicyCache({
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=ide",
    secret: () => SECRET,
    now: () => nowMs,
    fetchImpl: async () => {
      if (!arenaUp) throw new Error("offline");
      return new Response(
        JSON.stringify({ v: 1, aud: "ide", version: 5, etag: signedV5.etag, token: signedV5.token }),
        { status: 200, headers: { "Content-Type": "application/json", ETag: signedV5.etag } },
      );
    },
  });

  // Cold boot offline -> open default ("full"), zero crashes; wait for offline attempt to settle.
  assert.equal(cache.getFeature("ide.collab").access, "full");
  assert.equal(await cache.refresh(), false);

  // Arena comes online -> signed v5 takes effect
  arenaUp = true;
  assert.equal(await cache.refresh(), true);
  const collab = cache.getFeature("ide.collab");
  assert.equal(collab.readOnly, true);
  assert.equal(collab.canWrite, false);
  assert.equal(collab.message, "Read-only rooms");
});
