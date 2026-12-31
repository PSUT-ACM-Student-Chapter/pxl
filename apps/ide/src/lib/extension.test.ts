import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { isCanonicalCfProblemKey, parseIdeProblemHashParams, parseIdeProblemSamples } from "@pxl/ide-protocol/problem";

// Runs the real extension script, so a change on either side of the link breaks this test.
const page = vm.createContext({ URL, document: { querySelectorAll: () => [] } });
vm.runInContext(readFileSync(path.resolve("../extension/content.js"), "utf8"), page);
const ideLink = page.ideLink as (url: string, title: string, tests: string[][]) => string | null;

test("the IDE reads every sample the extension sends", () => {
  const tests = [["3\n1 + 2 & 50%\n", "#yes\n"], ["é\n", ""]];
  const hash = new URL(ideLink("https://codeforces.com/contest/1950/problem/C?locale=en", "C. Clock & Conversion", tests)!).hash;
  assert.deepEqual(parseIdeProblemHashParams(hash), {
    source: "codeforces",
    key: "1950C",
    label: "Clock & Conversion",
    url: "https://codeforces.com/contest/1950/problem/C",
  });
  assert.deepEqual(parseIdeProblemSamples(hash), tests.map(([input, expected]) => ({ input, expected })));
});

test("extension links cover problemset, gym, group and complete-problemset pages", () => {
  const key = (url: string, title: string) => {
    const link = ideLink(url, title, [["1\n", "1\n"]]);
    const ctx = link && parseIdeProblemHashParams(new URL(link).hash);
    return ctx && [ctx.key, ctx.url, Boolean(ctx.isPrivate)];
  };
  assert.deepEqual(key("https://codeforces.com/problemset/problem/1950/C", "C. X"), ["1950C", "https://codeforces.com/problemset/problem/1950/C", false]);
  assert.deepEqual(key("https://codeforces.com/gym/104114/problem/K", "K. X"), ["104114K", "https://codeforces.com/gym/104114/problem/K", true]);
  assert.deepEqual(key("https://codeforces.com/group/abc/contest/5/problem/A", "A. X"), ["5A", "https://codeforces.com/group/abc/contest/5/problem/A", true]);
  assert.deepEqual(key("https://codeforces.com/contest/1950/problems", "F1. X"), ["1950F1", "https://codeforces.com/contest/1950/problem/F1", false]);
  assert.equal(key("https://codeforces.com/contest/1950/problems", "No index"), null);
});

test("the Arena buttons use the Arena's own problem keys", () => {
  const arenaKey = page.arenaKey as (pathname: string, key: string) => string | null;
  assert.equal(arenaKey("/contest/1950/problem/C", "1950C"), "1950-C");
  assert.equal(arenaKey("/problemset/problem/1950/F1", "1950F1"), "1950-F1");
  assert.ok(isCanonicalCfProblemKey(arenaKey("/problemset/problem/1950/F1", "1950F1")));
  assert.equal(arenaKey("/gym/104114/problem/K", "104114K"), null);
  assert.equal(arenaKey("/group/abc/contest/5/problem/A", "5A"), null);
});

test("bad sample payloads are ignored", () => {
  const parse = (value: string) => parseIdeProblemSamples(`#p-tests=${encodeURIComponent(value)}`);
  assert.deepEqual(parse("{oops"), []);
  assert.deepEqual(parse('{"a":1}'), []);
  assert.deepEqual(parse('[["1"],[1,2],null,["in","out"]]'), [{ input: "in", expected: "out" }]);
  assert.equal(parse(JSON.stringify(Array(50).fill(["1", "1"]))).length, 20);
});
