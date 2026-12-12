import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { verifyProjectorKey } from "./icpc-projector";

describe("verifyProjectorKey", () => {
  it("accepts exact matching secret keys", () => {
    assert.equal(verifyProjectorKey("abc123_secret-key", "abc123_secret-key"), true);
  });

  it("rejects mismatched, empty, null, or different-length keys", () => {
    assert.equal(verifyProjectorKey("abc123", "abc124"), false);
    assert.equal(verifyProjectorKey("abc123", "abc1234"), false);
    assert.equal(verifyProjectorKey("abc123", ""), false);
    assert.equal(verifyProjectorKey("", ""), false);
    assert.equal(verifyProjectorKey(null, "abc123"), false);
    assert.equal(verifyProjectorKey("abc123", undefined), false);
  });
});
