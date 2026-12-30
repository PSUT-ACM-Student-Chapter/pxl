import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_POSTHOG_HOST,
  getPostHogApiConfig,
  posthogHosts,
  readBoundedResponseText,
  readPostHogConfig,
  resolvePostHogProxyTarget,
  sanitizePostHogPath,
  sanitizePostHogUrl,
  stripUrlHash,
  type PostHogApiConfig,
} from "./config";
import { eventsForApp, PXL_EVENT_CATALOG } from "./events";
import {
  buildPostHogExperimentPayload,
  listPostHogExperimentsWithConfig,
  syncExperimentToPostHogWithConfig,
  type SyncableExperimentDefinition,
} from "./experiments-sync";
import { runHogQLQuery } from "./hogql";
import { proxyToPostHog } from "./proxy";

const TEST_API_CFG: Extract<PostHogApiConfig, { configured: true }> = {
  configured: true,
  apiKey: "phx_1234567890abcdef",
  projectId: "42199",
  uiHost: "https://eu.posthog.com",
};

test("posthogHosts normalizes both cloud ingest and cloud UI hosts and strips embedded credentials", () => {
  assert.deepEqual(posthogHosts("https://eu.posthog.com"), {
    apiHost: "https://eu.i.posthog.com",
    assetsHost: "https://eu-assets.i.posthog.com",
    uiHost: "https://eu.posthog.com",
  });
  assert.deepEqual(posthogHosts("https://us.i.posthog.com"), {
    apiHost: DEFAULT_POSTHOG_HOST,
    assetsHost: "https://us-assets.i.posthog.com",
    uiHost: "https://us.posthog.com",
  });
  assert.equal(posthogHosts("https://user:pass@eu.posthog.com").apiHost, DEFAULT_POSTHOG_HOST);
});

test("readPostHogConfig falls through empty POSTHOG_HOST to NEXT_PUBLIC_POSTHOG_HOST", () => {
  const cfg = readPostHogConfig({
    POSTHOG_KEY: "  ",
    NEXT_PUBLIC_POSTHOG_KEY: "phc_pub",
    POSTHOG_HOST: "",
    NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
  });
  assert.equal(cfg?.apiKey, "phc_pub");
  assert.equal(cfg?.hosts.uiHost, "https://eu.posthog.com");
});

test("getPostHogApiConfig validates credentials and suppresses unsafe uiHost in production", () => {
  const bad = getPostHogApiConfig({
    NODE_ENV: "production",
    POSTHOG_PERSONAL_API_KEY: "phx_1234567890abcdef",
    POSTHOG_PROJECT_ID: "42199",
    POSTHOG_HOST: "http://eu.posthog.com",
  });
  assert.equal(bad.configured, false);
  if (!bad.configured) {
    assert.deepEqual(bad.missing, ["POSTHOG_HOST (https)"]);
    assert.equal(bad.uiHost, null);
  }
});

test("URL/path sanitizers strip query params and hashes and block encoded traversal", () => {
  assert.equal(sanitizePostHogPath("/ide?share=1#code"), "/ide");
  assert.equal(sanitizePostHogUrl("https://ide.psutacm.com/?x=1#secret"), "https://ide.psutacm.com/");
  assert.equal(stripUrlHash("https://ide.psutacm.com/#base64code"), "https://ide.psutacm.com/");
  const eu = posthogHosts("https://eu.i.posthog.com");
  assert.equal(resolvePostHogProxyTarget("/ingest/e/", "?v=1", eu), "https://eu.i.posthog.com/e/?v=1");
  assert.equal(resolvePostHogProxyTarget("/ingest/api/projects/", "", posthogHosts()), null);
  assert.equal(resolvePostHogProxyTarget("/ingest/e/%2e%2e/api/projects/", "", eu), null);
  assert.equal(resolvePostHogProxyTarget("/ingest/static/%2f../secret", "", eu), null);
  assert.equal(resolvePostHogProxyTarget("/ingest/e/%5csecret", "", eu), null);
});

test("proxyToPostHog strips cookies, caps POST size, handles stream aborts, blocks redirects, and cancels unused bodies", async () => {
  const env = { POSTHOG_KEY: "phc_123", POSTHOG_HOST: "https://eu.i.posthog.com" };

  // Unconfigured -> 404
  const unconf = await proxyToPostHog(new Request("https://site.test/ingest/e/"), { env: {} });
  assert.equal(unconf.status, 404);

  // Disallowed path -> 400
  const badPath = await proxyToPostHog(new Request("https://site.test/ingest/api/projects/"), { env });
  assert.equal(badPath.status, 400);

  // Oversized POST -> 413
  const big = await proxyToPostHog(
    new Request("https://site.test/ingest/e/", { method: "POST", body: "a".repeat(200) }),
    { env, maxBodyBytes: 64 },
  );
  assert.equal(big.status, 413);

  // Client aborted POST body -> 400 (never unhandled 500)
  const abortedReq = new Request("https://site.test/ingest/e/", {
    method: "POST",
    duplex: "half",
    body: new ReadableStream({
      pull() {
        throw new Error("client disconnected");
      },
    }),
  } as RequestInit);
  const aborted = await proxyToPostHog(abortedReq, { env });
  assert.equal(aborted.status, 400);

  // Cookie stripping & 204 passthrough
  let seenCookie: string | null = "unset";
  const ok = await proxyToPostHog(
    new Request("https://site.test/ingest/e/?v=1", {
      method: "POST",
      headers: { cookie: "session=secret", "content-type": "application/json" },
      body: JSON.stringify({ event: "site_cta_clicked" }),
    }),
    {
      env,
      fetchImpl: async (input, init) => {
        assert.equal(String(input), "https://eu.i.posthog.com/e/?v=1");
        seenCookie = new Headers(init?.headers).get("cookie");
        return new Response(null, { status: 204 });
      },
    },
  );
  assert.equal(ok.status, 204);
  assert.equal(seenCookie, null);

  // Upstream redirect blocked -> 502 and upstream body stream is canceled
  let redirectBodyCanceled = false;
  const redir = await proxyToPostHog(new Request("https://site.test/ingest/e/"), {
    env,
    fetchImpl: async () =>
      new Response(
        new ReadableStream({
          cancel() {
            redirectBodyCanceled = true;
          },
        }),
        { status: 302, headers: { location: "https://evil.example" } },
      ),
  });
  assert.equal(redir.status, 502);
  assert.equal(redirectBodyCanceled, true);

  // Slowloris stalled POST body -> 408 timeout
  const slowReq = new Request("https://site.test/ingest/e/", {
    method: "POST",
    duplex: "half",
    body: new ReadableStream({
      pull() {
        return new Promise(() => {});
      },
    }),
  } as RequestInit);
  const slowRes = await proxyToPostHog(slowReq, { env, bodyReadTimeoutMs: 25 });
  assert.equal(slowRes.status, 408);
});

test("sanitizePostHogEventProperties scrubs top-level, $initial_referrer, $set, and $set_once URLs", async () => {
  const { sanitizePostHogEventProperties } = await import("./config");
  const props: Record<string, unknown> = {
    $current_url: "https://ide.psutacm.com/?room=1#secretCode",
    $initial_referrer: "https://arena.psutacm.com/forms?token=abc#frag",
    $set: {
      $current_url: "https://psutacm.com/?utm=1#top",
      $initial_referrer: "https://google.com/?q=secret#x",
    },
    $set_once: {
      $initial_current_url: "https://psutacm.com/join?ref=1#hash",
    },
  };
  sanitizePostHogEventProperties(props, "strip_query_and_hash");
  assert.equal(props.$current_url, "https://ide.psutacm.com/");
  assert.equal(props.$initial_referrer, "https://arena.psutacm.com/forms");
  assert.equal((props.$set as Record<string, unknown>).$current_url, "https://psutacm.com/");
  assert.equal((props.$set as Record<string, unknown>).$initial_referrer, "https://google.com/");
  assert.equal((props.$set_once as Record<string, unknown>).$initial_current_url, "https://psutacm.com/join");
});

test("PXL_EVENT_CATALOG has unique verbatim events and never defines student review tracking", () => {
  const names = PXL_EVENT_CATALOG.map((e) => e.event);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes("nav_group_toggled"));
  assert.ok(names.includes("nav_state_snapshot"));
  assert.ok(names.includes("duel_challenge_resolved"));
  assert.ok(names.includes("discord_command_used"));
  assert.ok(eventsForApp("ide").some((e) => e.event === "ide_run"));
  assert.ok(eventsForApp("discord").some((e) => e.event === "discord_command_used"));
  assert.equal(eventsForApp("reviews").length, 0);
});

test("buildPostHogExperimentPayload attaches declarative posthogMetrics for any future experiment", () => {
  const customExp: SyncableExperimentDefinition = {
    key: "ide_inline_hints",
    label: "IDE Inline Hints",
    description: "Test inline compiler diagnostics.",
    defaultVariant: "off",
    variants: [
      { key: "off", label: "Off" },
      { key: "inline", label: "Inline" },
    ],
    posthogMetrics: {
      primary: [{ name: "IDE Runs", event: "ide_run", math: "dau" }],
      secondary: [{ name: "IDE Shares", event: "ide_share" }],
    },
  };

  const payload = buildPostHogExperimentPayload(
    customExp,
    { status: "running", rolloutPercent: 50, weights: { off: 50, inline: 50 } },
    { nowIso: "2026-12-28T10:00:00.000Z" },
  );
  assert.equal(payload.parameters.feature_flag_variants[0].key, "control");
  assert.deepEqual(payload.metrics, [
    {
      kind: "ExperimentMetric",
      metric_type: "mean",
      name: "IDE Runs",
      source: { kind: "EventsNode", event: "ide_run", math: "dau" },
    },
  ]);
  assert.deepEqual(payload.metrics_secondary, [
    {
      kind: "ExperimentMetric",
      metric_type: "mean",
      name: "IDE Shares",
      source: { kind: "EventsNode", event: "ide_share", math: "total" },
    },
  ]);

  // Without posthogMetrics, falls back cleanly to $pageview.
  const noMetricsPayload = buildPostHogExperimentPayload(
    { ...customExp, posthogMetrics: undefined },
    { status: "draft", rolloutPercent: 100, weights: { off: 50, inline: 50 } },
  );
  assert.equal((noMetricsPayload.metrics?.[0]?.source as { event?: string })?.event, "$pageview");
  assert.equal(noMetricsPayload.metrics_secondary, undefined);
});

test("syncExperimentToPostHogWithConfig and listPostHogExperimentsWithConfig handle create, relative pagination, path confinement, redirect blocking, and invalid IDs", async () => {
  const def: SyncableExperimentDefinition = {
    key: "site_hero_cta",
    label: "Site Hero CTA",
    description: "Test hero CTA copy.",
    defaultVariant: "control",
    variants: [
      { key: "control", label: "Control" },
      { key: "alt", label: "Alt" },
    ],
  };

  let seenRedirectMode: RequestRedirect | undefined;
  const created = await syncExperimentToPostHogWithConfig(
    TEST_API_CFG,
    def,
    { status: "running", rolloutPercent: 100, weights: { control: 50, alt: 50 } },
    {
      existingExperiments: [],
      fetchImpl: async (_input, init) => {
        seenRedirectMode = init?.redirect;
        return new Response(JSON.stringify({ id: 91 }), { status: 201 });
      },
    },
  );
  assert.equal(seenRedirectMode, "error");
  assert.deepEqual(created, {
    ok: true,
    action: "created",
    experimentId: 91,
    url: "https://eu.posthog.com/project/42199/experiments/91",
  });

  // Invalid non-integer existing ID is rejected before PATCH path interpolation.
  const badExisting = await syncExperimentToPostHogWithConfig(
    TEST_API_CFG,
    def,
    { status: "running", rolloutPercent: 100, weights: { control: 50, alt: 50 } },
    {
      existingExperiments: [{ id: -1, feature_flag_key: "site_hero_cta" }],
      fetchImpl: async () => {
        throw new Error("Should not call fetch for invalid existing.id");
      },
    },
  );
  assert.equal(badExisting.ok, false);

  // Relative `/api/projects/42199/experiments/...` next link works cleanly.
  const urls: string[] = [];
  const relPaged = await listPostHogExperimentsWithConfig(TEST_API_CFG, {
    fetchImpl: async (input) => {
      urls.push(String(input));
      if (urls.length === 1) {
        return new Response(
          JSON.stringify({ results: [{ id: 1, feature_flag_key: "a" }], next: "/api/projects/42199/experiments/?offset=100" }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ results: [{ id: 2, feature_flag_key: "b" }], next: null }), { status: 200 });
    },
  });
  assert.equal(relPaged.ok, true);
  assert.equal(urls[1], "https://eu.posthog.com/api/projects/42199/experiments/?offset=100");

  // Same-origin next link pointing outside /api/projects/{id}/experiments/ is rejected.
  const wrongEndpoint = await listPostHogExperimentsWithConfig(TEST_API_CFG, {
    fetchImpl: async () =>
      new Response(JSON.stringify({ results: [], next: "/api/projects/99999/persons/" }), { status: 200 }),
  });
  assert.equal(wrongEndpoint.ok, false);

  const ssrf = await listPostHogExperimentsWithConfig(TEST_API_CFG, {
    fetchImpl: async () =>
      new Response(JSON.stringify({ results: [], next: "https://evil.example/leak" }), { status: 200 }),
  });
  assert.equal(ssrf.ok, false);
});

test("runHogQLQuery executes parameterized queries, guards NaN caps, blocks redirects, and sanitizes errors", async () => {
  const empty = await runHogQLQuery(TEST_API_CFG, "   ");
  assert.equal(empty.ok, false);

  let sentBody: Record<string, unknown> | null = null;
  let seenRedirect: RequestRedirect | undefined;
  const ok = await runHogQLQuery(
    TEST_API_CFG,
    "SELECT event, count() FROM events WHERE properties.app = {app} GROUP BY event",
    {
      values: { app: "arena" },
      maxRows: 2,
      fetchImpl: async (input, init) => {
        assert.equal(String(input), "https://eu.posthog.com/api/projects/42199/query/");
        assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${TEST_API_CFG.apiKey}`);
        seenRedirect = init?.redirect;
        sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            columns: ["event", "cnt"],
            results: [
              ["nav_clicked", 42],
              ["$pageview", 120],
              ["ide_run", 15],
            ],
          }),
          { status: 200 },
        );
      },
    },
  );
  assert.equal(seenRedirect, "error");
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.columns, ["event", "cnt"]);
    assert.equal(ok.rows.length, 2);
    assert.equal(ok.truncated, true);
  }
  assert.deepEqual((sentBody?.query as { values?: unknown })?.values, { app: "arena" });

  // NaN maxRows / maxBytes fall back cleanly to safe defaults instead of disabling caps.
  const nanRows = await runHogQLQuery(TEST_API_CFG, "SELECT 1", {
    maxRows: Number.NaN,
    fetchImpl: async () => new Response(JSON.stringify({ columns: ["x"], results: [[1]] }), { status: 200 }),
  });
  assert.equal(nanRows.ok, true);

  // Error sanitization & never leaking API key
  for (const [res, match] of [
    [new Response("Denied", { status: 403 }), /query:read/i],
    [new Response(JSON.stringify({ detail: "Syntax error near FROM" }), { status: 400 }), /Syntax error near FROM/],
    [new Response("<html>502</html>", { status: 502 }), /^HTTP 502$/],
    [new Response("not-json", { status: 200 }), /non-JSON/i],
  ] as const) {
    const fail = await runHogQLQuery(TEST_API_CFG, "SELECT 1", { fetchImpl: async () => res });
    assert.equal(fail.ok, false);
    if (!fail.ok) {
      assert.match(fail.error, match);
      assert.ok(!fail.error.includes(TEST_API_CFG.apiKey));
    }
  }

  // Response size cap (and NaN fallback safety)
  const tooBig = await runHogQLQuery(TEST_API_CFG, "SELECT 1", {
    maxResponseBytes: 32,
    fetchImpl: async () => new Response(JSON.stringify({ columns: ["a"], results: [[1, 2, 3, 4, 5, 6, 7, 8]] })),
  });
  assert.equal(tooBig.ok, false);
  if (!tooBig.ok) {
    assert.match(tooBig.error, /size limit/i);
  }

  const nanCapRes = await readBoundedResponseText(new Response("hello"), Number.NaN);
  assert.deepEqual(nanCapRes, { ok: true, text: "hello" });

  // Timeout check via readBoundedResponseText
  const timeoutRes = await readBoundedResponseText(
    new Response(
      new ReadableStream({
        pull() {
          const e = new Error("timeout");
          e.name = "TimeoutError";
          throw e;
        },
      }),
    ),
  );
  assert.deepEqual(timeoutRes, { ok: false, reason: "timeout" });
});

test("createPostHogServerClient enforces dev-mode gating, isTestAccount suppression, and $ip: null invariant", async () => {
  const { createPostHogServerClient } = await import("./server");
  const captured: Array<{ distinctId: string; event: string; properties?: Record<string, unknown> }> = [];
  const mockFactory = () => ({
    getAllFlags: async () => ({ arena_nav_layout: "rail" }),
    capture: (msg: { distinctId: string; event: string; properties?: Record<string, unknown> }) => {
      captured.push(msg);
    },
  });

  const devClient = createPostHogServerClient({
    app: "arena",
    createClient: mockFactory,
    isDevEnvironment: () => true,
  });
  assert.equal(devClient.isPostHogLocalEvalConfigured(), false);
  assert.deepEqual(await devClient.evaluatePostHogFlagsLocally("u1", {}, ["arena_nav_layout"]), {});
  devClient.trackServer("u1", "gitgud_rolled", { $ip: "1.2.3.4" });
  assert.equal(captured.length, 0);

  const prevKey = process.env.POSTHOG_KEY;
  process.env.POSTHOG_KEY = "phc_unit_test_key";
  try {
    const prodClient = createPostHogServerClient({
      app: "ide",
      createClient: mockFactory,
      isDevEnvironment: () => false,
    });
    prodClient.trackServer("u1", "ide_run", { $ip: "1.2.3.4" }, { isTestAccount: true });
    assert.equal(captured.length, 0, "Test accounts must never emit events");

    prodClient.trackServer("u1", "ide_run", { language: "cpp", $ip: "1.2.3.4" });
    assert.equal(captured.length, 1);
    assert.equal(captured[0].properties?.$ip, null, "$ip: null must override caller properties");
    assert.equal(captured[0].properties?.app, "ide");
  } finally {
    if (prevKey === undefined) delete process.env.POSTHOG_KEY;
    else process.env.POSTHOG_KEY = prevKey;
  }
});

test("UI context helpers normalize viewport buckets and theme preferences cleanly", async () => {
  const {
    normalizeThemePreference,
    resolveThemeMode,
    sanitizePostHogEventProperties,
    viewportBucketForWidth,
  } = await import("./config");

  assert.equal(viewportBucketForWidth(375), "mobile");
  assert.equal(viewportBucketForWidth(639), "mobile");
  assert.equal(viewportBucketForWidth(640), "tablet");
  assert.equal(viewportBucketForWidth(1023), "tablet");
  assert.equal(viewportBucketForWidth(1024), "desktop");
  assert.equal(viewportBucketForWidth(1440), "desktop");
  assert.equal(viewportBucketForWidth(Number.NaN), "mobile");

  assert.equal(normalizeThemePreference("dark"), "dark");
  assert.equal(normalizeThemePreference("light"), "light");
  assert.equal(normalizeThemePreference("system"), "auto");
  assert.equal(normalizeThemePreference(null), "auto");
  assert.equal(normalizeThemePreference("unknown"), "auto");

  assert.equal(resolveThemeMode("dark", false), "dark");
  assert.equal(resolveThemeMode("light", true), "light");
  assert.equal(resolveThemeMode("auto", true), "dark");
  assert.equal(resolveThemeMode("auto", false), "light");

  const props: Record<string, unknown> = {
    $pathname: "/forms/join?token=abc#section2",
    $current_url: "https://arena.psutacm.com/forms/join?token=abc#section2",
  };
  sanitizePostHogEventProperties(props, "strip_query_and_hash");
  assert.equal(props.$pathname, "/forms/join");
  assert.equal(props.$current_url, "https://arena.psutacm.com/forms/join");

  const hashOnly: Record<string, unknown> = {
    $pathname: "/r/secretRoom123#code",
    pathname: "/r/secretRoom123",
    $initial_pathname: "/r/secretRoom123",
    $session_entry_pathname: "/r/secretRoom123#top",
    $current_url: "https://ide.psutacm.com/r/secretRoom123#code",
    $referrer: "/r/secretRoom123#prev",
    $set: {
      $initial_current_url: "https://ide.psutacm.com/r/secretRoom123#code",
      $initial_pathname: "/r/secretRoom123",
    },
  };
  sanitizePostHogEventProperties(hashOnly, "strip_hash", (p) =>
    p.replace(/^\/r\/[^/]+/, "/r/[room]"),
  );
  assert.equal(hashOnly.$pathname, "/r/[room]");
  assert.equal(hashOnly.pathname, "/r/[room]");
  assert.equal(hashOnly.$initial_pathname, "/r/[room]");
  assert.equal(hashOnly.$session_entry_pathname, "/r/[room]");
  assert.equal(hashOnly.$current_url, "https://ide.psutacm.com/r/[room]");
  assert.equal(hashOnly.$referrer, "/r/[room]");
  assert.equal(
    (hashOnly.$set as Record<string, unknown>).$initial_current_url,
    "https://ide.psutacm.com/r/[room]",
  );
  assert.equal(
    (hashOnly.$set as Record<string, unknown>).$initial_pathname,
    "/r/[room]",
  );
});

test("every emitted Arena/IDE/Site analytics event and dashboard query event is registered in PXL_EVENT_CATALOG (zero drift)", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");

  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const appRoots = ["apps/arena/src", "apps/ide/src", "apps/site/src"].map((rel) =>
    path.join(repoRoot, rel),
  );
  const catalogSet = new Set<string>(PXL_EVENT_CATALOG.map((e) => e.event));
  const missing: string[] = [];

  const patterns = [
    /\b(?:captureArenaEvent|captureIdeEvent|capturePxlEvent)\(\s*["']([a-z][a-z0-9_]*)["']/g,
    /\btrackServer\(\s*[^,]+,\s*["']([a-z][a-z0-9_]*)["']/g,
    /<PostHogTrackMount\b[^>]*\bevent=["']([a-z][a-z0-9_]*)["']/g,
  ];

  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx)$/.test(ent.name) && !/\.test\.tsx?$/.test(ent.name)) {
        const src = fs.readFileSync(full, "utf8");
        for (const re of patterns) {
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(src)) !== null) {
            const eventName = m[1];
            if (!catalogSet.has(eventName)) {
              missing.push(`${eventName} (${path.relative(repoRoot, full)})`);
            }
          }
        }
      }
    }
  };

  for (const root of appRoots) walk(root);

  const dashboardsPath = path.join(repoRoot, "infra/posthog/setup-dashboards.mjs");
  if (fs.existsSync(dashboardsPath)) {
    const dashSrc = fs.readFileSync(dashboardsPath, "utf8");
    const dashRe = /\bevent:\s*["']([a-z][a-z0-9_]*)["']/g;
    let m: RegExpExecArray | null;
    while ((m = dashRe.exec(dashSrc)) !== null) {
      if (!catalogSet.has(m[1])) {
        missing.push(`${m[1]} (infra/posthog/setup-dashboards.mjs)`);
      }
    }
  }

  assert.deepEqual(
    missing.sort(),
    [],
    `Unregistered analytics events found — add them to packages/pxl-analytics/src/events.ts:\n${missing.join("\n")}`,
  );

  // Verify duel_challenge_resolved uses its actual emitted property names.
  const duelDef = PXL_EVENT_CATALOG.find((e) => e.event === "duel_challenge_resolved");
  assert.ok(duelDef?.commonProperties?.includes("status"));
  assert.ok(!duelDef?.commonProperties?.includes("resolution"));
});

test("createPostHogServerClient trackServer forwards valid backdated timestamps and skips invalid ones", async () => {
  const { createPostHogServerClient } = await import("./server");
  const prevKey = process.env.POSTHOG_KEY;
  const prevAllow = process.env.POSTHOG_ALLOW_DEV;
  process.env.POSTHOG_KEY = "phc_test_timestamp_key";
  process.env.POSTHOG_ALLOW_DEV = "1";

  const captured: Array<{ distinctId: string; event: string; timestamp?: Date; properties?: Record<string, unknown> }> = [];
  const server = createPostHogServerClient({
    app: "site",
    isDevEnvironment: () => false,
    createClient: () => ({
      getAllFlags: async () => ({}),
      capture: (msg) => {
        captured.push(msg);
      },
    }),
  });

  try {
    const solvedAt = new Date("2026-12-20T14:30:00.000Z");
    server.trackServer("user-1", "cf_problem_solved", { source: "gitgud" }, { timestamp: solvedAt });
    server.trackServer("user-1", "cf_problem_solved", { source: "organic" }, { timestamp: new Date("invalid") });
    server.trackServer("user-1", "cf_problem_solved", { source: "daily" }, { isTestAccount: true, timestamp: solvedAt });

    assert.equal(captured.length, 2);
    assert.equal(captured[0].timestamp?.toISOString(), "2026-12-20T14:30:00.000Z");
    assert.equal("timestamp" in captured[1], false);
  } finally {
    if (prevKey === undefined) delete process.env.POSTHOG_KEY;
    else process.env.POSTHOG_KEY = prevKey;
    if (prevAllow === undefined) delete process.env.POSTHOG_ALLOW_DEV;
    else process.env.POSTHOG_ALLOW_DEV = prevAllow;
  }
});

test("createPostHogServerClient isDisabled hard kill-switch suppresses capture and local eval even with POSTHOG_ALLOW_DEV=1", async () => {
  const { createPostHogServerClient } = await import("./server");
  const prevKey = process.env.POSTHOG_KEY;
  const prevPersonal = process.env.POSTHOG_PERSONAL_API_KEY;
  const prevAllow = process.env.POSTHOG_ALLOW_DEV;
  process.env.POSTHOG_KEY = "phc_test_disabled_key";
  process.env.POSTHOG_PERSONAL_API_KEY = "phx_test_personal_api_key_123456";
  process.env.POSTHOG_ALLOW_DEV = "1";

  let createCalls = 0;
  const captured: unknown[] = [];
  const server = createPostHogServerClient({
    app: "discord",
    isDevEnvironment: () => false,
    isDisabled: () => true,
    createClient: () => {
      createCalls++;
      return {
        getAllFlags: async () => ({}),
        capture: (msg) => {
          captured.push(msg);
        },
      };
    },
  });

  try {
    assert.equal(server.isServerAnalyticsEnabled(), false);
    assert.equal(server.isPostHogLocalEvalConfigured(), false);
    server.trackServer("user-1", "icpc_submission_judged", { verdict: "AC" });
    assert.equal(createCalls, 0);
    assert.equal(captured.length, 0);
  } finally {
    if (prevKey === undefined) delete process.env.POSTHOG_KEY;
    else process.env.POSTHOG_KEY = prevKey;
    if (prevPersonal === undefined) delete process.env.POSTHOG_PERSONAL_API_KEY;
    else process.env.POSTHOG_PERSONAL_API_KEY = prevPersonal;
    if (prevAllow === undefined) delete process.env.POSTHOG_ALLOW_DEV;
    else process.env.POSTHOG_ALLOW_DEV = prevAllow;
  }
});

test("apps/reviews strictly contains zero PostHog or @pxl/analytics references (student anonymity invariant)", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");

  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const reviewsDir = path.join(repoRoot, "apps/reviews");
  const violations: string[] = [];

  const checkFile = (full: string) => {
    const src = fs.readFileSync(full, "utf8");
    if (/posthog|@pxl\/analytics|pxl-analytics/i.test(src)) {
      violations.push(path.relative(repoRoot, full));
    }
  };

  const pkgPath = path.join(reviewsDir, "package.json");
  if (fs.existsSync(pkgPath)) checkFile(pkgPath);

  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(ent.name)) checkFile(full);
    }
  };
  walk(path.join(reviewsDir, "src"));

  assert.deepEqual(
    violations,
    [],
    `apps/reviews must NEVER import or reference PostHog/@pxl/analytics: ${violations.join(", ")}`,
  );
});

test("HIIT_ANALYTICS_EVENTS and buildHiitIdeFunnelHogQL align with PXL_EVENT_CATALOG", async () => {
  const { HIIT_ANALYTICS_EVENTS } = await import("./events");
  const { buildHiitIdeFunnelHogQL } = await import("./hogql");
  const catalogNames = new Set(PXL_EVENT_CATALOG.map((e) => e.event));
  for (const name of HIIT_ANALYTICS_EVENTS) {
    assert.equal(catalogNames.has(name), true, `Missing ${name} from PXL_EVENT_CATALOG`);
  }
  const sql = buildHiitIdeFunnelHogQL(["timestamp >= now() - INTERVAL 30 DAY"]);
  assert.equal(sql.includes("windowFunnel(86400)"), true);
  assert.equal(sql.includes("properties.problem_source"), true);
  assert.equal(sql.includes("'hiit'"), true);
  assert.equal(sql.includes("cf_problem_solved"), true);
});
