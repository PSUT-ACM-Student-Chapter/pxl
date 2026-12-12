import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_UPSOLVING_POLICY,
  isUpsolvingActive,
  parseUpsolvingPolicy,
  sanitizeCodeforcesUrl,
  validateUpsolvingPolicy,
} from "./icpc-upsolving";

describe("icpc-upsolving", () => {
  it("validates only HTTPS codeforces.com and polygon.codeforces.com URLs", () => {
    assert.deepEqual(sanitizeCodeforcesUrl(""), { ok: true, url: null });
    assert.deepEqual(sanitizeCodeforcesUrl("https://codeforces.com/gym/104500"), {
      ok: true,
      url: "https://codeforces.com/gym/104500",
    });
    assert.deepEqual(sanitizeCodeforcesUrl("https://polygon.codeforces.com/c/12345"), {
      ok: true,
      url: "https://polygon.codeforces.com/c/12345",
    });
    assert.equal(sanitizeCodeforcesUrl("http://codeforces.com/gym/104500").ok, false);
    assert.equal(sanitizeCodeforcesUrl("javascript:alert(1)").ok, false);
    assert.equal(sanitizeCodeforcesUrl("https://evil.example.com/codeforces.com").ok, false);
    assert.equal(sanitizeCodeforcesUrl("https://user:pass@codeforces.com/gym/104500").ok, false);
    assert.equal(sanitizeCodeforcesUrl("https://codeforces.com:8443/gym/104500").ok, false);
  });

  it("activates upsolving only when contest is ended or archived and enabled is true", () => {
    const on = { enabled: true, codeforcesUrl: null, note: null };
    assert.equal(isUpsolvingActive("draft", on), false);
    assert.equal(isUpsolvingActive("scheduled", on), false);
    assert.equal(isUpsolvingActive("running", on), false);
    assert.equal(isUpsolvingActive("ended", on), true);
    assert.equal(isUpsolvingActive("archived", on), true);
    assert.equal(isUpsolvingActive("ended", DEFAULT_UPSOLVING_POLICY), false);
  });

  it("parses and validates stored KV JSON safely with fallback to defaults", () => {
    const valid = validateUpsolvingPolicy({
      enabled: true,
      codeforcesUrl: "https://codeforces.com/contest/1900",
      note: "  Editorial in Discord  ",
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.policy.enabled, true);
      assert.equal(valid.policy.codeforcesUrl, "https://codeforces.com/contest/1900");
      assert.equal(valid.policy.note, "Editorial in Discord");
    }

    assert.deepEqual(parseUpsolvingPolicy("not-json"), DEFAULT_UPSOLVING_POLICY);
    assert.deepEqual(
      parseUpsolvingPolicy(JSON.stringify({ enabled: true, codeforcesUrl: "javascript:alert(1)" })),
      DEFAULT_UPSOLVING_POLICY,
    );
  });
});
