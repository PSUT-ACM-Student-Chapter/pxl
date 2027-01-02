import assert from "node:assert/strict";
import test from "node:test";
import { problemKey, problemUrl, profileUrl } from "./cf-urls";

test("problemKey formats contestId and index", () => {
  assert.equal(problemKey({ contestId: 1950, index: "A" }), "1950-A");
  assert.equal(problemKey({ index: "B" }), "0-B");
});

test("problemUrl routes standard contests to problemset and >=100000 to gym", () => {
  assert.equal(problemUrl("1950-A"), "https://codeforces.com/problemset/problem/1950/A");
  assert.equal(problemUrl("102951-C"), "https://codeforces.com/gym/102951/problem/C");
  assert.equal(problemUrl("1950-A?x=1#y"), "https://codeforces.com/problemset/problem/1950/A%3Fx%3D1%23y");
});

test("profileUrl encodes handle", () => {
  assert.equal(profileUrl("tourist"), "https://codeforces.com/profile/tourist");
  assert.equal(profileUrl("a b"), "https://codeforces.com/profile/a%20b");
});
