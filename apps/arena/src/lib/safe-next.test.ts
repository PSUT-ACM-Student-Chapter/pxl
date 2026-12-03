import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { googleAuthHref, loginHref, sanitizeNextPath } from "./safe-next";

describe("sanitizeNextPath", () => {
  it("accepts safe relative paths with query and hash", () => {
    assert.equal(sanitizeNextPath("/forms/spring-contest"), "/forms/spring-contest");
    assert.equal(sanitizeNextPath("/forms/spring-contest?ref=qr#top"), "/forms/spring-contest?ref=qr#top");
    assert.equal(sanitizeNextPath("/"), "/");
    assert.equal(sanitizeNextPath("/me"), "/me");
  });

  it("rejects empty, external, protocol-relative, and control-character inputs", () => {
    assert.equal(sanitizeNextPath(null), null);
    assert.equal(sanitizeNextPath(undefined), null);
    assert.equal(sanitizeNextPath(""), null);
    assert.equal(sanitizeNextPath("https://evil.com/forms/a"), null);
    assert.equal(sanitizeNextPath("http://evil.com"), null);
    assert.equal(sanitizeNextPath("//evil.com/forms/a"), null);
    assert.equal(sanitizeNextPath("/\\evil.com"), null);
    assert.equal(sanitizeNextPath("/forms/a\\b"), null);
    assert.equal(sanitizeNextPath("/forms/a\r\nSet-Cookie: x=1"), null);
    assert.equal(sanitizeNextPath("/forms/a\tfoo"), null);
    assert.equal(sanitizeNextPath("forms/a"), null);
  });

  it("rejects auth and login loop targets", () => {
    assert.equal(sanitizeNextPath("/login"), null);
    assert.equal(sanitizeNextPath("/login/"), null);
    assert.equal(sanitizeNextPath("/login?e=google"), null);
    assert.equal(sanitizeNextPath("/auth"), null);
    assert.equal(sanitizeNextPath("/auth/google"), null);
    assert.equal(sanitizeNextPath("/auth/logout"), null);
  });
});

describe("auth href builders", () => {
  it("builds loginHref with optional error and next", () => {
    assert.equal(loginHref(), "/login");
    assert.equal(loginHref("/forms/acm-night"), "/login?next=%2Fforms%2Facm-night");
    assert.equal(loginHref("/forms/acm-night", "domain"), "/login?e=domain&next=%2Fforms%2Facm-night");
    assert.equal(loginHref("//evil.com", "google"), "/login?e=google");
  });

  it("builds googleAuthHref with optional next", () => {
    assert.equal(googleAuthHref(), "/auth/google");
    assert.equal(googleAuthHref("/forms/acm-night"), "/auth/google?next=%2Fforms%2Facm-night");
    assert.equal(googleAuthHref("https://evil.com"), "/auth/google");
  });
});
