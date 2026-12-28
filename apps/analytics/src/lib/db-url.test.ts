import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isAnalyticsDatabaseConfigured, resolveAnalyticsDatabaseUrl } from "./db-url";

describe("analytics db-url", () => {
  it("uses DATABASE_URL outside preview", () => {
    assert.equal(
      resolveAnalyticsDatabaseUrl({ DATABASE_URL: "  postgres://local/analytics  " }),
      "postgres://local/analytics",
    );
    assert.equal(isAnalyticsDatabaseConfigured({ DATABASE_URL: "postgres://local/analytics" }), true);
    assert.equal(isAnalyticsDatabaseConfigured({}), false);
  });

  it("throws when DATABASE_URL is missing outside preview", () => {
    assert.throws(() => resolveAnalyticsDatabaseUrl({}), /DATABASE_URL is not set/);
  });

  it("requires PREVIEW_DATABASE_URL in preview and never falls back to DATABASE_URL", () => {
    assert.throws(
      () =>
        resolveAnalyticsDatabaseUrl({
          APP_ENV: "preview",
          DATABASE_URL: "postgres://prod/analytics",
        }),
      /PREVIEW_DATABASE_URL is not set/,
    );
    assert.equal(
      isAnalyticsDatabaseConfigured({
        APP_ENV: "preview",
        DATABASE_URL: "postgres://prod/analytics",
      }),
      false,
    );
    assert.equal(
      resolveAnalyticsDatabaseUrl({
        APP_ENV: "preview",
        DATABASE_URL: "postgres://prod/analytics",
        PREVIEW_DATABASE_URL: " postgres://preview/analytics ",
      }),
      "postgres://preview/analytics",
    );
    assert.equal(
      isAnalyticsDatabaseConfigured({
        APP_ENV: "preview",
        PREVIEW_DATABASE_URL: "postgres://preview/analytics",
      }),
      true,
    );
  });

  it("normalizes APP_ENV whitespace/casing and rejects whitespace-only URLs", () => {
    assert.throws(
      () =>
        resolveAnalyticsDatabaseUrl({
          APP_ENV: " PREVIEW ",
          DATABASE_URL: "postgres://prod/analytics",
          PREVIEW_DATABASE_URL: "   ",
        }),
      /PREVIEW_DATABASE_URL is not set/,
    );
    assert.equal(
      isAnalyticsDatabaseConfigured({
        APP_ENV: " Preview ",
        DATABASE_URL: "postgres://prod/analytics",
        PREVIEW_DATABASE_URL: "  ",
      }),
      false,
    );
    assert.equal(isAnalyticsDatabaseConfigured({ DATABASE_URL: "   " }), false);
  });
});
