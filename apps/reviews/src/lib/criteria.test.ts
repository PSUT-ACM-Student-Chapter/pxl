import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMENT_MIN, commentIssue } from "./criteria";

test("written answers are required and need a short sentence", () => {
  assert.equal(commentIssue(""), "empty");
  assert.equal(commentIssue("   \n "), "empty");
  assert.equal(commentIssue(null), "empty");
  assert.equal(commentIssue("ok"), "short");
  assert.equal(commentIssue("x".repeat(COMMENT_MIN - 1)), "short");
  assert.equal(commentIssue("  Great examples, clear slides  "), null);
});
