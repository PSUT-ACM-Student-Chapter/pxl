import assert from "node:assert/strict";
import test from "node:test";
import { semesterSlug } from "./semester-slug";

test("semester slugs", () => {
  assert.equal(semesterSlug("Spring 2027"), "spring-2027");
  assert.equal(semesterSlug("  Fall   2026 (2nd) "), "fall-2026-2nd");
  assert.equal(semesterSlug("!!!"), "");
});
