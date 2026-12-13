import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyPostOnboardingPath,
  DEFAULT_POSTHOG_HOST,
  isAnalyticsEnabled,
  posthogHosts,
  ratingTier,
  readPostHogConfig,
  resolvePostHogProxyTarget,
  sanitizePostHogPath,
  sanitizePostHogUrl,
} from "./posthog";

describe("posthogHosts", () => {
  it("defaults to US Cloud when unset or blank", () => {
    for (const input of [undefined, null, "", "   "]) {
      assert.deepEqual(posthogHosts(input), {
        apiHost: DEFAULT_POSTHOG_HOST,
        assetsHost: "https://us-assets.i.posthog.com",
        uiHost: "https://us.posthog.com",
      });
    }
  });

  it("maps EU Cloud to eu-assets and eu UI host", () => {
    assert.deepEqual(posthogHosts("https://eu.i.posthog.com/"), {
      apiHost: "https://eu.i.posthog.com",
      assetsHost: "https://eu-assets.i.posthog.com",
      uiHost: "https://eu.posthog.com",
    });
  });

  it("keeps self-hosted origins intact", () => {
    assert.deepEqual(posthogHosts("https://ph.psutacm.com/some/path"), {
      apiHost: "https://ph.psutacm.com",
      assetsHost: "https://ph.psutacm.com",
      uiHost: "https://ph.psutacm.com",
    });
  });

  it("falls back to default on malformed URLs", () => {
    assert.equal(posthogHosts("not-a-url").apiHost, DEFAULT_POSTHOG_HOST);
    assert.equal(posthogHosts("javascript:alert(1)").apiHost, DEFAULT_POSTHOG_HOST);
  });
});

describe("isAnalyticsEnabled & readPostHogConfig", () => {
  it("returns false/null when key is missing or blank", () => {
    assert.equal(isAnalyticsEnabled(undefined), false);
    assert.equal(isAnalyticsEnabled("   "), false);
    assert.equal(readPostHogConfig({}), null);
    assert.equal(readPostHogConfig({ POSTHOG_KEY: "  " }), null);
  });

  it("reads runtime POSTHOG_KEY and falls back to NEXT_PUBLIC_POSTHOG_KEY", () => {
    const cfg = readPostHogConfig({ POSTHOG_KEY: "phc_live", POSTHOG_HOST: "https://eu.i.posthog.com" });
    assert.equal(cfg?.apiKey, "phc_live");
    assert.equal(cfg?.hosts.uiHost, "https://eu.posthog.com");

    const fallback = readPostHogConfig({ NEXT_PUBLIC_POSTHOG_KEY: "phc_pub" });
    assert.equal(fallback?.apiKey, "phc_pub");
    assert.equal(fallback?.hosts.apiHost, DEFAULT_POSTHOG_HOST);
  });
});

describe("resolvePostHogProxyTarget", () => {
  const hosts = posthogHosts("https://us.i.posthog.com");

  it("routes static/array paths to assetsHost and SDK ingestion paths to apiHost", () => {
    assert.equal(
      resolvePostHogProxyTarget("/ingest/static/recorder.js", "", hosts),
      "https://us-assets.i.posthog.com/static/recorder.js",
    );
    assert.equal(
      resolvePostHogProxyTarget("/ingest/array/phc_123/config.js", "", hosts),
      "https://us-assets.i.posthog.com/array/phc_123/config.js",
    );
    assert.equal(
      resolvePostHogProxyTarget("/ingest/e/", "?ip=0&ver=1.0", hosts),
      "https://us.i.posthog.com/e/?ip=0&ver=1.0",
    );
    assert.equal(
      resolvePostHogProxyTarget("/ingest/flags/", "?v=2", hosts),
      "https://us.i.posthog.com/flags/?v=2",
    );
  });

  it("blocks path traversal, host overrides, and non-SDK paths", () => {
    assert.equal(resolvePostHogProxyTarget("/other/e/", "", hosts), null);
    assert.equal(resolvePostHogProxyTarget("/ingest/../secret", "", hosts), null);
    assert.equal(resolvePostHogProxyTarget("/ingest//evil.com/x", "", hosts), null);
    assert.equal(resolvePostHogProxyTarget("/ingest/@evil.com", "", hosts), null);
    assert.equal(resolvePostHogProxyTarget("/ingest/api/projects/", "", hosts), null);
  });
});

describe("ratingTier", () => {
  it("buckets null/zero and Codeforces rating bands", () => {
    assert.equal(ratingTier(null), "unrated");
    assert.equal(ratingTier(0), "unrated");
    assert.equal(ratingTier(950), "newbie");
    assert.equal(ratingTier(1200), "pupil");
    assert.equal(ratingTier(1450), "specialist");
    assert.equal(ratingTier(1750), "expert");
    assert.equal(ratingTier(1900), "cm+");
  });
});

describe("sanitizePostHogPath & sanitizePostHogUrl", () => {
  it("strips query params and hashes from paths and URLs", () => {
    assert.equal(sanitizePostHogPath("/forms/icpc?edit=1#top"), "/forms/icpc");
    assert.equal(
      sanitizePostHogUrl("https://arena.psutacm.com/link/discord?t=secret_token#top"),
      "https://arena.psutacm.com/link/discord",
    );
    assert.equal(sanitizePostHogUrl(null), null);
  });
});

describe("classifyPostOnboardingPath", () => {
  it("ignores onboarding/utility routes and maps Arena feature routes", () => {
    assert.equal(classifyPostOnboardingPath("/"), null);
    assert.equal(classifyPostOnboardingPath("/me"), null);
    assert.equal(classifyPostOnboardingPath("/login"), null);
    assert.equal(classifyPostOnboardingPath("/gitgud"), "gitgud_viewed");
    assert.equal(classifyPostOnboardingPath("/duels/123?rematch=1"), "duels_viewed");
    assert.equal(classifyPostOnboardingPath("/u/tourist"), "profile_viewed");
  });
});
