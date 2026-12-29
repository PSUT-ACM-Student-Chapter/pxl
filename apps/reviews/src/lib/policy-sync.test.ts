import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluatePolicy, REVIEWS_FEATURES, type PolicySnapshot, type ReviewsCapability, type ReviewsFeatureKey } from "@pxl/policy";
import { derivePolicyPullAuthToken, mintPolicySnapshotToken } from "@pxl/policy/tokens";
import {
  PolicySyncController,
  resolveArenaPolicySnapshotUrl,
  type PersistedPolicyRow,
} from "./policy-sync-core";

const SECRET = "reviews-policy-sync-test-secret-32-chars";

function makeSnapshot(version: number, opts?: { submissionsDisabled?: boolean; includeMod?: boolean }): PolicySnapshot {
  return {
    roles: [
      {
        slug: "admin",
        name: "Admin",
        description: "Super",
        color: "bg-console text-paper",
        isSystem: true,
        isSuper: true,
        capabilities: ["*"],
        priority: 100,
      },
      {
        slug: "reviews-mod",
        name: "Reviews Mod",
        description: "Comments",
        color: "bg-signal text-white",
        isSystem: false,
        isSuper: false,
        capabilities: ["moderation.manage"],
        priority: 60,
      },
    ],
    features: opts?.submissionsDisabled
      ? {
          "reviews.submissions": {
            key: "reviews.submissions",
            mode: "disabled",
            audience: {},
            startsAt: null,
            endsAt: null,
            message: "Paused between semesters",
            navVisible: true,
          },
        }
      : {},
    principals: opts?.includeMod
      ? [
          {
            email: "mod@psut.edu.jo",
            name: "Mona",
            roles: ["reviews-mod"],
            isSuper: false,
          },
        ]
      : [],
  };
}

test("PolicySyncController: push, L2 durable restart survival, anti-rollback, ETag 304, and offline zero-error resilience", async () => {
  let nowMs = Date.parse("2026-12-24T12:00:00.000Z");
  let persisted: PersistedPolicyRow | null = null;
  let updatedCalls = 0;

  const store = {
    async read() {
      return persisted;
    },
    async write(row: PersistedPolicyRow) {
      if (!persisted || row.version >= persisted.version) persisted = row;
    },
  };

  // Start with Arena unreachable — cold boot falls back cleanly to L3 (null).
  let arenaReachable = false;
  let latestSigned = mintPolicySnapshotToken(
    { aud: "reviews", version: 10, issuedAt: nowMs, snapshot: makeSnapshot(10, { submissionsDisabled: true, includeMod: true }) },
    { secret: SECRET },
  )!;
  let fetchCount = 0;

  const fakeFetch = async (_url: string, init?: RequestInit) => {
    fetchCount++;
    if (!arenaReachable) throw new Error("ECONNREFUSED");
    const headers = init?.headers as Record<string, string> | undefined;
    if (headers?.["If-None-Match"] === latestSigned.etag) {
      return new Response(null, { status: 304, headers: { ETag: latestSigned.etag } });
    }
    return new Response(JSON.stringify({ token: latestSigned.token, etag: latestSigned.etag }), {
      status: 200,
      headers: { "Content-Type": "application/json", ETag: latestSigned.etag },
    });
  };

  const ctrl = new PolicySyncController({
    aud: "reviews",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=reviews",
    store,
    fetchImpl: fakeFetch,
    now: () => nowMs,
    onUpdated: () => {
      updatedCalls++;
    },
    freshTtlMs: 60_000,
  });

  // Cold boot offline -> returns null (L3 local fallback) and enters backoff.
  assert.equal(await ctrl.getSnapshot(), null);
  assert.equal(fetchCount, 1);
  // Within backoff window -> does not hammer Arena.
  assert.equal(await ctrl.getSnapshot(), null);
  assert.equal(fetchCount, 1);

  // Push v10 directly from Arena -> succeeds immediately, updates L1 + L2.
  const push10 = await ctrl.applyPushedToken(latestSigned.token);
  assert.equal(push10.ok, true);
  assert.equal(updatedCalls, 1);
  assert.ok(persisted);
  assert.equal((persisted as PersistedPolicyRow).version, 10);

  // Anti-rollback: pushing older v9 is rejected with 409.
  const staleV9 = mintPolicySnapshotToken(
    { aud: "reviews", version: 9, issuedAt: nowMs, snapshot: makeSnapshot(9) },
    { secret: SECRET },
  )!;
  const push9 = await ctrl.applyPushedToken(staleV9.token);
  assert.equal(push9.ok, false);
  if (!push9.ok) assert.equal(push9.status, 409);

  // Simulate full container restart while Arena is STILL offline:
  // Fresh controller instance hydrates verified v10 from L2 Postgres with ZERO errors!
  const restarted = new PolicySyncController({
    aud: "reviews",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=reviews",
    store,
    fetchImpl: fakeFetch,
    now: () => nowMs,
  });
  const snapAfterRestart = await restarted.getSnapshot();
  assert.ok(snapAfterRestart);
  const pub = evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(snapAfterRestart, REVIEWS_FEATURES, { signedIn: false, roles: [] });
  assert.equal(pub.feature("reviews.submissions").access, "hidden");
  assert.equal(pub.feature("reviews.submissions").message, "Paused between semesters");

  // Arena comes back online: ETag 304 when unchanged, then pulls v11 revoking mod!
  arenaReachable = true;
  const refresh304 = await restarted.forceRefresh();
  assert.equal(refresh304.ok, true);
  assert.equal(refresh304.version, 10);

  nowMs += 70_000;
  latestSigned = mintPolicySnapshotToken(
    { aud: "reviews", version: 11, issuedAt: nowMs, snapshot: makeSnapshot(11, { submissionsDisabled: false, includeMod: false }) },
    { secret: SECRET },
  )!;
  const refresh11 = await restarted.forceRefresh();
  assert.equal(refresh11.ok, true);
  assert.equal(refresh11.version, 11);

  const snapV11 = await restarted.getSnapshot();
  assert.ok(snapV11);
  // Mod was revoked in v11 -> principals no longer contains mod@psut.edu.jo (fail-closed)
  assert.equal(snapV11.principals?.length, 0);
  const pubV11 = evaluatePolicy<ReviewsCapability, ReviewsFeatureKey>(snapV11, REVIEWS_FEATURES, { signedIn: false, roles: [] });
  assert.equal(pubV11.feature("reviews.submissions").access, "full");
});

test("resolveArenaPolicySnapshotUrl validates protocols and blocks credentialed URLs", () => {
  assert.equal(
    resolveArenaPolicySnapshotUrl({ arenaBaseUrl: "https://arena.psutacm.com", nodeEnv: "production" }),
    "https://arena.psutacm.com/api/policy/snapshot?app=reviews",
  );
  assert.equal(
    resolveArenaPolicySnapshotUrl({ arenaBaseUrl: "http://arena.psutacm.com", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveArenaPolicySnapshotUrl({ arenaBaseUrl: "http://localhost:3100", nodeEnv: "development" }),
    "http://localhost:3100/api/policy/snapshot?app=reviews",
  );
  assert.equal(
    resolveArenaPolicySnapshotUrl({ explicitUrl: "http://user:pw@arena:3000/api/policy/snapshot?app=reviews", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveArenaPolicySnapshotUrl({ explicitUrl: "http://pxl-arena:3000/api/policy/snapshot?app=reviews", nodeEnv: "production" }),
    "http://pxl-arena:3000/api/policy/snapshot?app=reviews",
  );
  assert.equal(
    resolveArenaPolicySnapshotUrl({ explicitUrl: "http://pxl-arena:3000/wrong-path", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveArenaPolicySnapshotUrl({ explicitUrl: "http://169.254.169.254/api/policy/snapshot?app=reviews", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveArenaPolicySnapshotUrl({ explicitUrl: "http://pxl-arena:3000/api/policy/snapshot", nodeEnv: "production" }),
    "http://pxl-arena:3000/api/policy/snapshot?app=reviews",
  );
});

test("PolicySyncController: derived Bearer token, replay no-op, expired push 401, SWR stampede dedup, and transient L2 recovery", async () => {
  const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
  let writeCount = 0;
  let updateCount = 0;
  let failReadOnce = true;

  const v20 = mintPolicySnapshotToken(
    { aud: "reviews", version: 20, issuedAt: nowMs, snapshot: makeSnapshot(20, { includeMod: true }) },
    { secret: SECRET },
  )!;
  let persisted: PersistedPolicyRow | null = {
    version: 20,
    etag: v20.etag,
    token: v20.token,
    syncedAt: new Date(nowMs),
  };

  const authHeadersSeen: string[] = [];
  let fetchCalls = 0;
  const ctrl = new PolicySyncController({
    aud: "reviews",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=reviews",
    store: {
      async read() {
        if (failReadOnce) {
          failReadOnce = false;
          throw new Error("temporary DB pool timeout");
        }
        return persisted;
      },
      async write(row) {
        writeCount++;
        persisted = row;
      },
    },
    fetchImpl: async (_url, init) => {
      fetchCalls++;
      const headers = init?.headers as Record<string, string>;
      authHeadersSeen.push(headers.Authorization);
      assert.equal(init?.redirect, "error");
      return new Response(JSON.stringify({ token: v20.token, etag: v20.etag }), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: v20.etag },
      });
    },
    onUpdated: () => {
      updateCount++;
    },
    now: () => nowMs,
    freshTtlMs: 60_000,
    pushMaxAgeMs: 300_000,
  });

  // Transient L2 read error must NOT permanently disable L2 hydration; cold-boot concurrent calls dedup to 1 fetch.
  const [s1, s2] = await Promise.all([ctrl.getSnapshot(), ctrl.getSnapshot()]);
  assert.ok(s1 && s2);
  assert.equal(fetchCalls, 1);
  // Bearer header uses derived pull auth token, never raw signing secret
  assert.equal(authHeadersSeen[0], `Bearer ${derivePolicyPullAuthToken("reviews", SECRET)}`);
  assert.notEqual(authHeadersSeen[0], `Bearer ${SECRET}`);

  // Replay of identical v20 push is a zero-write, zero-bust no-op
  const writesBefore = writeCount;
  const updatesBefore = updateCount;
  const replay = await ctrl.applyPushedToken(v20.token);
  assert.equal(replay.ok, true);
  assert.equal(writeCount, writesBefore);
  assert.equal(updateCount, updatesBefore);

  // Same-version push with older issuedAt is rejected with 409 anti-rollback
  const olderSameVersion = mintPolicySnapshotToken(
    { aud: "reviews", version: 20, issuedAt: nowMs - 10_000, snapshot: makeSnapshot(20, { includeMod: false }) },
    { secret: SECRET },
  )!;
  const olderRes = await ctrl.applyPushedToken(olderSameVersion.token);
  assert.equal(olderRes.ok, false);
  if (!olderRes.ok) assert.equal(olderRes.status, 409);

  // Expired push (> 5m old) and wrong audience are rejected with 401
  const expired = mintPolicySnapshotToken(
    { aud: "reviews", version: 21, issuedAt: nowMs - 400_000, snapshot: makeSnapshot(21) },
    { secret: SECRET },
  )!;
  const expRes = await ctrl.applyPushedToken(expired.token);
  assert.equal(expRes.ok, false);
  if (!expRes.ok) assert.equal(expRes.status, 401);

  const wrongAud = mintPolicySnapshotToken(
    { aud: "ide", version: 22, issuedAt: nowMs, snapshot: makeSnapshot(22) },
    { secret: SECRET },
  )!;
  const audRes = await ctrl.applyPushedToken(wrongAud.token);
  assert.equal(audRes.ok, false);
  if (!audRes.ok) assert.equal(audRes.status, 401);
});

test("PolicySyncController: transient L2 write failure retries persistence on subsequent 304", async () => {
  const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
  const v30 = mintPolicySnapshotToken(
    { aud: "reviews", version: 30, issuedAt: nowMs, snapshot: makeSnapshot(30, { submissionsDisabled: true }) },
    { secret: SECRET },
  )!;
  let persisted: PersistedPolicyRow | null = null;
  let failWriteOnce = true;

  const ctrl = new PolicySyncController({
    aud: "reviews",
    secret: () => SECRET,
    snapshotUrl: () => "https://arena.psutacm.com/api/policy/snapshot?app=reviews",
    store: {
      async read() {
        return persisted;
      },
      async write(row) {
        if (failWriteOnce) {
          failWriteOnce = false;
          throw new Error("temporary DB write failure");
        }
        persisted = row;
      },
    },
    fetchImpl: async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      if (headers?.["If-None-Match"] === v30.etag) {
        return new Response(null, { status: 304, headers: { ETag: v30.etag } });
      }
      return new Response(JSON.stringify({ token: v30.token, etag: v30.etag }), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: v30.etag },
      });
    },
    now: () => nowMs,
  });

  // Push succeeds in L1 even though L2 write threw; persisted is still null.
  const pushed = await ctrl.applyPushedToken(v30.token);
  assert.equal(pushed.ok, true);
  assert.equal(persisted, null);

  // Subsequent 304 refresh retries flushing the dirty L1 token to L2!
  const refreshed = await ctrl.forceRefresh();
  assert.equal(refreshed.ok, true);
  assert.equal(refreshed.version, 30);
  assert.ok(persisted);
  assert.equal((persisted as PersistedPolicyRow).version, 30);
});
