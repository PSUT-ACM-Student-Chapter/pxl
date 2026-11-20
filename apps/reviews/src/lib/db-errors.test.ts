import assert from "node:assert/strict";
import test from "node:test";
import { isUniqueViolation } from "./db-errors";

test("isUniqueViolation: only the named index's unique violation, read from Drizzle's cause", () => {
  const wrapped = (cause: object) => Object.assign(new Error("Failed query: insert into …"), { cause });
  assert.equal(isUniqueViolation(wrapped({ code: "23505", constraint_name: "reviews_submission_idx" }), "reviews_submission_idx"), true);
  assert.equal(isUniqueViolation(wrapped({ code: "23505", constraint_name: "lectures_code_idx" }), "reviews_submission_idx"), false, "another index");
  assert.equal(isUniqueViolation(wrapped({ code: "57P01" }), "reviews_submission_idx"), false, "a dropped connection");
  assert.equal(isUniqueViolation(new Error("reviews_submission_idx"), "reviews_submission_idx"), false, "the name in the message isn't enough");
  assert.equal(isUniqueViolation(null, "x"), false);
});
