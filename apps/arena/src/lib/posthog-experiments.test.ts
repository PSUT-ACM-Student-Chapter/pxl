import assert from "node:assert/strict";
import test from "node:test";
import { defaultExperimentConfig, getExperimentDefinition } from "@pxl/experiments";
import {
  buildPostHogExperimentPayload,
  buildPostHogVariants,
  findMatchingPostHogExperiment,
  getPostHogExperimentSyncConfig,
  listPostHogExperimentsWithConfig,
  postHogExperimentUrl,
  readBoundedResponseText,
  syncExperimentToPostHogWithConfig,
  type PostHogExperimentSyncConfig,
} from "./posthog-experiments-payload";

const RETIRED_NAV_DEF = getExperimentDefinition("arena_nav_layout")!;
const NAV_DEF = { ...RETIRED_NAV_DEF, retired: undefined };
const MRU_DEF = { ...getExperimentDefinition("arena_nav_top_mru")!, retired: undefined };

const TEST_SYNC_CFG: Extract<PostHogExperimentSyncConfig, { configured: true }> = {
  configured: true,
  apiKey: "phx_1234567890abcdef",
  projectId: "42199",
  uiHost: "https://eu.posthog.com",
};

test("getPostHogExperimentSyncConfig validates api key, numeric project ID, empty env fallback, and HTTPS host", () => {
  const missing = getPostHogExperimentSyncConfig({ NODE_ENV: "production" });
  assert.equal(missing.configured, false);
  if (!missing.configured) {
    assert.deepEqual(missing.missing, ["POSTHOG_PERSONAL_API_KEY", "POSTHOG_PROJECT_ID", "POSTHOG_HOST"]);
    assert.equal(missing.uiHost, null);
  }

  const badProject = getPostHogExperimentSyncConfig({
    NODE_ENV: "production",
    POSTHOG_PERSONAL_API_KEY: "phx_1234567890abcdef",
    POSTHOG_PROJECT_ID: "abc",
    POSTHOG_HOST: "https://eu.i.posthog.com",
  });
  assert.equal(badProject.configured, false);
  if (!badProject.configured) {
    assert.deepEqual(badProject.missing, ["POSTHOG_PROJECT_ID"]);
    assert.equal(badProject.uiHost, "https://eu.posthog.com");
  }

  // Empty POSTHOG_HOST="" in Docker/Coolify must fall through to NEXT_PUBLIC_POSTHOG_HOST instead of US default.
  const emptyHostFallback = getPostHogExperimentSyncConfig({
    NODE_ENV: "production",
    POSTHOG_PERSONAL_API_KEY: "phx_1234567890abcdef",
    POSTHOG_PROJECT_ID: "42199",
    POSTHOG_HOST: "   ",
    NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
    NEXT_PUBLIC_POSTHOG_KEY: "phc_testkey",
  });
  assert.equal(emptyHostFallback.configured, true);
  if (emptyHostFallback.configured) {
    assert.equal(emptyHostFallback.uiHost, "https://eu.posthog.com");
    assert.equal(
      postHogExperimentUrl(emptyHostFallback.uiHost, emptyHostFallback.projectId, 77),
      "https://eu.posthog.com/project/42199/experiments/77",
    );
  }

  // Malformed or non-HTTPS hosts in production fail validation AND never expose an unsafe uiHost link.
  for (const [badHost, expectedMissing] of [
    ["eu.posthog.com", "POSTHOG_HOST"],
    ["https://user:pass@eu.posthog.com", "POSTHOG_HOST"],
    ["http://eu.posthog.com", "POSTHOG_HOST (https)"],
  ] as const) {
    const res = getPostHogExperimentSyncConfig({
      NODE_ENV: "production",
      POSTHOG_PERSONAL_API_KEY: "phx_1234567890abcdef",
      POSTHOG_PROJECT_ID: "42199",
      POSTHOG_HOST: badHost,
    });
    assert.equal(res.configured, false, `Expected ${badHost} to be rejected`);
    if (!res.configured) {
      assert.deepEqual(res.missing, [expectedMissing]);
      assert.equal(res.uiHost, null);
    }
  }
});

test("buildPostHogVariants always places control first and maps non-control baseline keys to control", () => {
  const mruCfg = {
    ...defaultExperimentConfig(MRU_DEF),
    status: "running" as const,
    weights: { off: 40, mru_3: 60 },
  };
  const mruVariants = buildPostHogVariants(MRU_DEF, mruCfg);
  assert.deepEqual(
    mruVariants.map((v) => ({ key: v.key, pct: v.rollout_percentage })),
    [
      { key: "control", pct: 40 },
      { key: "mru_3", pct: 60 },
    ],
  );

  const navCfg = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "concluded" as const,
    winnerVariant: "sidebar",
  };
  const navVariants = buildPostHogVariants(NAV_DEF, navCfg);
  assert.equal(navVariants[0].key, "control");
  assert.equal(navVariants.find((v) => v.key === "sidebar")?.rollout_percentage, 100);
  assert.equal(
    navVariants.reduce((sum, v) => sum + v.rollout_percentage, 0),
    100,
  );

  // Concluded with null or unknown winnerVariant safely falls back to defaultVariant ("control").
  for (const badWinner of [null, "nonexistent_variant"]) {
    const fallbackVariants = buildPostHogVariants(MRU_DEF, {
      ...defaultExperimentConfig(MRU_DEF),
      status: "concluded",
      winnerVariant: badWinner,
    });
    assert.deepEqual(
      fallbackVariants.map((v) => ({ key: v.key, pct: v.rollout_percentage })),
      [
        { key: "control", pct: 100 },
        { key: "mru_3", pct: 0 },
      ],
    );
  }
});

test("buildPostHogExperimentPayload maps draft/running/paused/concluded lifecycle safely", () => {
  const now = "2026-12-27T20:00:00.000Z";
  const runningCfg = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "running" as const,
    rolloutPercent: 50,
    weights: { control: 20, rail: 20, sidebar: 20, drawer: 20, hybrid: 20 },
  };

  const created = buildPostHogExperimentPayload(NAV_DEF, runningCfg, { nowIso: now });
  assert.equal(created.feature_flag_key, "arena_nav_layout");
  assert.equal(created.start_date, now);
  assert.equal(created.end_date, null);
  assert.equal(created.parameters.rollout_percentage, 50);
  assert.equal(created.allow_unknown_events, true);
  assert.ok(Array.isArray(created.metrics) && created.metrics.length === 1);
  assert.equal(created.update_feature_flag_params, undefined);

  // Creating a brand-new already-concluded experiment ensures end_date > start_date.
  const createdConcluded = buildPostHogExperimentPayload(
    NAV_DEF,
    { ...runningCfg, status: "concluded", winnerVariant: "rail" },
    { nowIso: now },
  );
  assert.equal(createdConcluded.start_date, now);
  assert.equal(createdConcluded.end_date, "2026-12-27T20:00:01.000Z");
  assert.equal(createdConcluded.parameters.rollout_percentage, 100);

  // Pausing or resetting a concluded experiment preserves existing end_date (never re-opens it in PostHog).
  const existingConcluded = {
    id: 9,
    feature_flag_key: "arena_nav_layout",
    start_date: "2026-12-20T00:00:00.000Z",
    end_date: "2026-12-25T00:00:00.000Z",
    parameters: { minimum_detectable_effect: 15, custom_field: "keep" },
  };
  for (const status of ["paused", "draft"] as const) {
    const patched = buildPostHogExperimentPayload(
      NAV_DEF,
      { ...runningCfg, status, rolloutPercent: 50 },
      { existing: existingConcluded, nowIso: now },
    );
    assert.equal(patched.feature_flag_key, undefined);
    assert.equal(patched.start_date, "2026-12-20T00:00:00.000Z");
    assert.equal(patched.end_date, "2026-12-25T00:00:00.000Z");
    assert.equal(patched.parameters.rollout_percentage, 0);
    assert.equal(patched.parameters.minimum_detectable_effect, 15);
    assert.equal(patched.parameters.custom_field, "keep");
    assert.equal(patched.update_feature_flag_params, true);
    assert.equal(patched.metrics, undefined);
  }
});

test("findMatchingPostHogExperiment skips deleted/archived entries and matches exact flag key", () => {
  const found = findMatchingPostHogExperiment(
    [
      { id: 1, feature_flag_key: "arena_nav_layout", deleted: true },
      { id: 2, feature_flag_key: "arena_nav_layout", archived: true },
      { id: 3, feature_flag_key: "arena_nav_layout_v2" },
      { id: 4, feature_flag_key: "arena_nav_layout", archived: false, deleted: false },
    ],
    "arena_nav_layout",
  );
  assert.equal(found?.id, 4);
});

test("readBoundedResponseText enforces size cap and distinguishes timeout vs network stream errors", async () => {
  const okRes = new Response('{"id":1}', { headers: { "content-length": "8" } });
  assert.deepEqual(await readBoundedResponseText(okRes, 64), { ok: true, text: '{"id":1}' });

  const headerTooBig = new Response("hello", { headers: { "content-length": "1024" } });
  assert.deepEqual(await readBoundedResponseText(headerTooBig, 64), { ok: false, reason: "too_large" });

  const streamTooBig = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(40));
        controller.enqueue(new Uint8Array(40));
        controller.close();
      },
    }),
  );
  assert.deepEqual(await readBoundedResponseText(streamTooBig, 64), { ok: false, reason: "too_large" });

  const timeoutStream = new Response(
    new ReadableStream({
      pull() {
        const err = new Error("Aborted due to timeout");
        err.name = "TimeoutError";
        throw err;
      },
    }),
  );
  assert.deepEqual(await readBoundedResponseText(timeoutStream, 64), { ok: false, reason: "timeout" });

  const netStream = new Response(
    new ReadableStream({
      pull() {
        throw new Error("socket hang up");
      },
    }),
  );
  assert.deepEqual(await readBoundedResponseText(netStream, 64), { ok: false, reason: "network" });
});

test("listPostHogExperimentsWithConfig paginates same-origin links and rejects cross-origin SSRF", async () => {
  const calls: string[] = [];
  const paginatedFetch: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (calls.length === 1) {
      return new Response(
        JSON.stringify({
          results: [{ id: 1, feature_flag_key: "other_exp" }],
          next: "https://eu.posthog.com/api/projects/42199/experiments/?limit=100&offset=100",
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        results: [{ id: 2, feature_flag_key: "arena_nav_layout" }],
        next: null,
      }),
      { status: 200 },
    );
  };

  const listed = await listPostHogExperimentsWithConfig(TEST_SYNC_CFG, { fetchImpl: paginatedFetch });
  assert.equal(listed.ok, true);
  if (listed.ok) {
    assert.equal(listed.experiments.length, 2);
    assert.equal(listed.experiments[1].id, 2);
  }
  assert.equal(calls.length, 2);
  assert.ok(!calls[0].includes("search="), "List lookup must not rely on fragile ?search=");

  // Cross-origin next link must be rejected rather than sending Bearer API key to another host.
  const ssrfFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        results: [],
        next: "https://evil.example/steal-key",
      }),
      { status: 200 },
    );
  const ssrfRes = await listPostHogExperimentsWithConfig(TEST_SYNC_CFG, { fetchImpl: ssrfFetch });
  assert.equal(ssrfRes.ok, false);
  if (!ssrfRes.ok) {
    assert.match(ssrfRes.error, /cross-origin/i);
  }
});

test("syncExperimentToPostHogWithConfig handles create with 400 metric fallback, PATCH update, and error sanitization", async () => {
  const cfg = { ...defaultExperimentConfig(NAV_DEF), status: "running" as const, rolloutPercent: 100 };

  // 1. Create with HTTP 400 on metrics -> retries once without metrics and succeeds.
  const createBodies: Array<Record<string, unknown>> = [];
  const createFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "GET") {
      return new Response(JSON.stringify({ results: [], next: null }), { status: 200 });
    }
    assert.equal(init?.method, "POST");
    assert.ok(url.endsWith("/api/projects/42199/experiments/"));
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    createBodies.push(body);
    if (createBodies.length === 1) {
      return new Response(JSON.stringify({ detail: "Invalid ExperimentMetric schema" }), { status: 400 });
    }
    return new Response(JSON.stringify({ id: 88 }), { status: 201 });
  };

  const created = await syncExperimentToPostHogWithConfig(TEST_SYNC_CFG, NAV_DEF, cfg, { fetchImpl: createFetch });
  assert.deepEqual(created, {
    ok: true,
    action: "created",
    experimentId: 88,
    url: "https://eu.posthog.com/project/42199/experiments/88",
  });
  assert.equal(createBodies.length, 2);
  assert.ok(Array.isArray(createBodies[0].metrics));
  assert.equal(createBodies[1].metrics, undefined);

  // 2. Existing experiment -> PATCHes existing ID without sending feature_flag_key.
  let patchedBody: Record<string, unknown> | null = null;
  const patchFetch: typeof fetch = async (input, init) => {
    assert.equal(init?.method, "PATCH");
    assert.ok(String(input).endsWith("/api/projects/42199/experiments/55/"));
    patchedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ id: 55 }), { status: 200 });
  };
  const updated = await syncExperimentToPostHogWithConfig(TEST_SYNC_CFG, NAV_DEF, cfg, {
    existingExperiments: [{ id: 55, feature_flag_key: "arena_nav_layout", start_date: "2026-12-20T00:00:00.000Z" }],
    fetchImpl: patchFetch,
  });
  assert.equal(updated.ok, true);
  if (updated.ok) {
    assert.equal(updated.action, "updated");
    assert.equal(updated.experimentId, 55);
  }
  assert.equal(patchedBody?.["feature_flag_key"], undefined);
  assert.equal(patchedBody?.["update_feature_flag_params"], true);

  // 3. 403 / 404 / HTML 500 / invalid ID / non-JSON errors stay sanitized and never leak API key.
  const cases: Array<{ res: Response; match: RegExp }> = [
    { res: new Response("Forbidden", { status: 403 }), match: /experiment:write/i },
    { res: new Response("Not Found", { status: 404 }), match: /POSTHOG_PROJECT_ID/i },
    { res: new Response("<html>500 Bad Gateway</html>", { status: 500 }), match: /^HTTP 500$/ },
    { res: new Response("not-json", { status: 200 }), match: /non-JSON/i },
    { res: new Response(JSON.stringify({ id: 0 }), { status: 201 }), match: /valid ID/i },
  ];
  for (const c of cases) {
    const res = await syncExperimentToPostHogWithConfig(TEST_SYNC_CFG, NAV_DEF, cfg, {
      existingExperiments: [],
      fetchImpl: async () => c.res,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, c.match);
      assert.ok(!res.error.includes(TEST_SYNC_CFG.apiKey), "Error must never echo API key");
    }
  }

  // 4. Archived or retired experiments are rejected before making any network request.
  let called = false;
  const failFetch: typeof fetch = async () => {
    called = true;
    throw new Error("Should not call PostHog API for archived/retired experiments");
  };
  const retiredSync = await syncExperimentToPostHogWithConfig(
    TEST_SYNC_CFG,
    RETIRED_NAV_DEF,
    defaultExperimentConfig(RETIRED_NAV_DEF),
    { fetchImpl: failFetch },
  );
  assert.equal(retiredSync.ok, false);
  const archivedSync = await syncExperimentToPostHogWithConfig(
    TEST_SYNC_CFG,
    NAV_DEF,
    { ...cfg, status: "archived" },
    { fetchImpl: failFetch },
  );
  assert.equal(archivedSync.ok, false);
  assert.equal(called, false);
});
