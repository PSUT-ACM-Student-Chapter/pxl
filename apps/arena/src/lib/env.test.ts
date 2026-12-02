import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDevSite } from "./env";

describe("isDevSite", () => {
  it("returns false for production and localhost", () => {
    assert.equal(isDevSite({ NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://arena.psutacm.com" }), false);
    assert.equal(isDevSite({ NODE_ENV: "development" }), false);
    assert.equal(isDevSite({ NODE_ENV: "development", NEXT_PUBLIC_APP_URL: "http://localhost:3000" }), false);
    assert.equal(isDevSite({}), false);
  });

  it("returns true when NEXT_PUBLIC_APP_URL host starts with dev-", () => {
    assert.equal(isDevSite({ NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://dev-arena.psutacm.com" }), true);
  });

  it("respects explicit APP_ENV override", () => {
    assert.equal(isDevSite({ APP_ENV: "dev" }), true);
    assert.equal(isDevSite({ APP_ENV: "preview" }), true);
    assert.equal(isDevSite({ APP_ENV: "production", NEXT_PUBLIC_APP_URL: "https://dev-arena.psutacm.com" }), false);
  });

  it("ignores malformed NEXT_PUBLIC_APP_URL", () => {
    assert.equal(isDevSite({ NEXT_PUBLIC_APP_URL: "not-a-url" }), false);
  });
});
