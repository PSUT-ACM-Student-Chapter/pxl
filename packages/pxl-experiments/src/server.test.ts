import assert from "node:assert/strict";
import test from "node:test";
import { EXPERIMENT_CATALOG, getExperimentDefinition, type ExperimentDefinition } from "./catalog";
import { defaultExperimentConfig } from "./engine";
import {
  experimentsSnapshotEtag,
  isValidVisitorId,
  parseOverrideMap,
  serializeOverrideMap,
  signExperimentsSnapshot,
  verifyExperimentsSnapshot,
  type ExperimentsSnapshotPayload,
} from "./server";

const SECRET = "test-secret-with-plenty-of-entropy-123456";
const ACTIVE_TEST_CATALOG: readonly ExperimentDefinition[] = EXPERIMENT_CATALOG.map((d) => ({
  ...d,
  retired: undefined,
}));

test("parseOverrideMap and serializeOverrideMap validate strictly against catalog and drop retired experiments", () => {
  const parsed = parseOverrideMap(
    "arena_nav_layout:rail,arena_nav_top_mru:mru_3,unknown_exp:foo,arena_nav_layout_bad:x,__proto__:rail",
    ACTIVE_TEST_CATALOG,
  );
  assert.deepEqual(parsed, {
    arena_nav_layout: "rail",
    arena_nav_top_mru: "mru_3",
  });

  // Invalid variant is rejected.
  const badVariant = parseOverrideMap("arena_nav_layout:not_a_variant", ACTIVE_TEST_CATALOG);
  assert.deepEqual(badVariant, {});

  const serialized = serializeOverrideMap(parsed, ACTIVE_TEST_CATALOG);
  assert.equal(serialized, "arena_nav_layout:rail,arena_nav_top_mru:mru_3");

  // Retired catalog entries are silently dropped from override cookies.
  assert.deepEqual(parseOverrideMap("arena_nav_layout:rail", EXPERIMENT_CATALOG), {});
  assert.equal(serializeOverrideMap({ arena_nav_layout: "rail" }, EXPERIMENT_CATALOG), "");
});

test("isValidVisitorId accepts UUIDs and rejects malformed or oversized inputs", () => {
  assert.equal(isValidVisitorId("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isValidVisitorId("short"), false);
  assert.equal(isValidVisitorId("bad;cookie=inject"), false);
  assert.equal(isValidVisitorId(null), false);
});

test("signExperimentsSnapshot / verifyExperimentsSnapshot enforces integrity and audience isolation", () => {
  const navDef = ACTIVE_TEST_CATALOG.find((d) => d.key === "arena_nav_layout")!;
  const payload: ExperimentsSnapshotPayload = {
    v: 1,
    aud: "arena",
    version: 3,
    issuedAt: 1_700_000_000_000,
    experiments: {
      arena_nav_layout: { ...defaultExperimentConfig(navDef), status: "running" },
    },
  };

  const token = signExperimentsSnapshot(payload, SECRET);
  assert.ok(token);

  const verified = verifyExperimentsSnapshot(token, "arena", SECRET, ACTIVE_TEST_CATALOG);
  assert.ok(verified);
  assert.equal(verified.version, 3);
  assert.equal(verified.experiments.arena_nav_layout.status, "running");

  // Retired definitions force archived status even if an older signed token carried running.
  const verifiedRetired = verifyExperimentsSnapshot(token, "arena", SECRET, EXPERIMENT_CATALOG);
  assert.ok(verifiedRetired);
  assert.equal(verifiedRetired.experiments.arena_nav_layout.status, "archived");
  assert.equal(getExperimentDefinition("arena_nav_layout")?.retired?.winner, "control");

  // Wrong audience must fail.
  assert.equal(verifyExperimentsSnapshot(token, "ide", SECRET, ACTIVE_TEST_CATALOG), null);

  // Wrong secret must fail.
  assert.equal(
    verifyExperimentsSnapshot(token, "arena", "another-secret-with-plenty-of-entropy", ACTIVE_TEST_CATALOG),
    null,
  );

  // Tampered payload must fail.
  const [body, sig] = token.split(".");
  assert.equal(verifyExperimentsSnapshot(`${body}x.${sig}`, "arena", SECRET, ACTIVE_TEST_CATALOG), null);

  // ETag changes when config changes.
  const etag1 = experimentsSnapshotEtag(payload);
  const etag2 = experimentsSnapshotEtag({
    ...payload,
    version: 4,
  });
  assert.notEqual(etag1, etag2);

  // Freshness window accepts fresh token and rejects expired token.
  assert.ok(
    verifyExperimentsSnapshot(token, "arena", SECRET, ACTIVE_TEST_CATALOG, {
      maxAgeMs: 60_000,
      nowMs: 1_700_000_030_000,
    }),
  );
  assert.equal(
    verifyExperimentsSnapshot(token, "arena", SECRET, ACTIVE_TEST_CATALOG, {
      maxAgeMs: 60_000,
      nowMs: 1_700_000_120_000,
    }),
    null,
  );

  // Negative/zero issuedAt must be rejected.
  const badIssued = signExperimentsSnapshot({ ...payload, issuedAt: 0 }, SECRET);
  assert.equal(verifyExperimentsSnapshot(badIssued, "arena", SECRET, ACTIVE_TEST_CATALOG), null);
});
