import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDevSite } from "./env";

describe("isDevSite", () => {
  it("returns false for production", () => {
    assert.equal(isDevSite({ NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://arena.psutacm.com" }), false);
    assert.equal(isDevSite({}), false);
  });

  it("returns false for localhost development", () => {
    assert.equal(isDevSite({ NODE_ENV: "development" }), false);
    assert.equal(isDevSite({ NODE_ENV: "development", NEXT_PUBLIC_APP_URL: "http://localhost:3000" }), false);
  });

  it("returns true for dev.arena.psutacm.com", () => {
    assert.equal(isDevSite({ NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://dev.arena.psutacm.com" }), true);
    assert.equal(isDevSite({ NEXT_PUBLIC_APP_URL: "https://staging.arena.psutacm.com" }), true);
  });

  it("respects explicit APP_ENV and VERCEL_ENV", () => {
    assert.equal(isDevSite({ APP_ENV: "dev" }), true);
    assert.equal(isDevSite({ APP_ENV: "preview" }), true);
    assert.equal(isDevSite({ APP_ENV: "staging" }), true);
    assert.equal(isDevSite({ VERCEL_ENV: "preview" }), true);
    assert.equal(
      isDevSite({ APP_ENV: "production", NEXT_PUBLIC_APP_URL: "https://dev.arena.psutacm.com", VERCEL_ENV: "preview" }),
      false,
    );
  });

  it("ignores malformed NEXT_PUBLIC_APP_URL", () => {
    assert.equal(isDevSite({ NEXT_PUBLIC_APP_URL: "not-a-url" }), false);
  });
});
