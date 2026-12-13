import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SEARCH_OPTIONS,
  buildSearchRegex,
  findAllMatches,
  replaceAllInText,
  searchWorkspaceFiles,
} from "./editor-search";
import { firstDiff, sameOutput } from "./ide";

test("sameOutput & firstDiff: strict default preserves trailing space and blank line rules", () => {
  assert.equal(sameOutput("YES\n1 2\n", "YES  \n1 2\n\n"), true);
  assert.equal(sameOutput("YES", "yes"), false);
  assert.equal(sameOutput("1 2", "1  2"), false);
  const d = firstDiff("10 20 30", "10 21 30");
  assert.equal(d?.mode, "line");
  assert.equal(d?.line, 1);
  assert.equal(d?.col, 5);
});

test("sameOutput & firstDiff: ignoreCase matches case-insensitively", () => {
  assert.equal(sameOutput("YES\nNo", "yes\nNO", { ignoreCase: true }), true);
  const d = firstDiff("YES\nNo", "yes\nMaybe", { ignoreCase: true });
  assert.equal(d?.line, 2);
  assert.equal(d?.col, 1);
});

test("sameOutput & firstDiff: ignoreWhitespace compares token by token", () => {
  assert.equal(sameOutput("1 2\n3   4\n", "  1\n2\t3\n\n4  ", { ignoreWhitespace: true }), true);
  assert.equal(sameOutput("YES  NO", "yes\nno", { ignoreWhitespace: true, ignoreCase: true }), true);

  const d = firstDiff("1 2 3 4", "1\n2\n9\n4", { ignoreWhitespace: true });
  assert.equal(d?.mode, "token");
  assert.equal(d?.line, 3);
  assert.equal(d?.expected, "3");
  assert.equal(d?.got, "9");
  assert.deepEqual(d?.bad, [3]);

  const missing = firstDiff("1 2 3", "1 2", { ignoreWhitespace: true });
  assert.equal(missing?.mode, "token");
  assert.equal(missing?.line, 3);
  assert.equal(missing?.col, null);
  assert.equal(missing?.got, null);
});

test("sameOutput & firstDiff: floatTolerance supports absolute and relative error", () => {
  // Absolute error within 1e-6
  assert.equal(sameOutput("0.5000000", "0.5000004", { floatTolerance: 1e-6 }), true);
  assert.equal(sameOutput("0.5000000", "0.50001", { floatTolerance: 1e-6 }), false);
  // Relative error for large values
  assert.equal(sameOutput("1000000.0", "1000000.5", { floatTolerance: 1e-6 }), true);
  // Scientific notation & negative numbers
  assert.equal(sameOutput("-1.23e-4", "-0.0001230001", { floatTolerance: 1e-6 }), true);
  // Non-numeric tokens still fail
  assert.equal(sameOutput("NaN", "0", { floatTolerance: 1e-6 }), false);
  assert.equal(sameOutput("abc 1.0000001", "abc 1.0000000", { floatTolerance: 1e-6 }), true);
  // Line mode still respects spaces unless ignoreWhitespace is also set
  assert.equal(sameOutput("1.0 2.0", "1.0  2.0", { floatTolerance: 1e-6 }), false);
  assert.equal(sameOutput("1.0 2.0", "1.0\n2.0000001", { floatTolerance: 1e-6, ignoreWhitespace: true }), true);
});

test("buildSearchRegex: literal, caseSensitive, wholeWord, and regexp validation", () => {
  const { regex: insensitive } = buildSearchRegex("foo", DEFAULT_SEARCH_OPTIONS);
  assert.equal(findAllMatches("Foo foo FOO", insensitive!).length, 3);

  const { regex: sensitive } = buildSearchRegex("foo", { ...DEFAULT_SEARCH_OPTIONS, caseSensitive: true });
  assert.equal(findAllMatches("Foo foo FOO", sensitive!).length, 1);

  const { regex: word } = buildSearchRegex("int", { ...DEFAULT_SEARCH_OPTIONS, wholeWord: true });
  assert.equal(findAllMatches("int x = sprint(int);", word!).length, 2);

  // wholeWord should not break queries starting/ending with punctuation
  const { regex: callWord } = buildSearchRegex("foo()", { ...DEFAULT_SEARCH_OPTIONS, wholeWord: true });
  assert.equal(findAllMatches("foo(); barfoo();", callWord!).length, 1);

  const { regex: parenWord } = buildSearchRegex("(x)", { ...DEFAULT_SEARCH_OPTIONS, wholeWord: true });
  assert.equal(findAllMatches("f(x) + (x)", parenWord!).length, 2);

  const invalid = buildSearchRegex("[unclosed", { ...DEFAULT_SEARCH_OPTIONS, regexp: true });
  assert.equal(invalid.regex, null);
  assert.ok(invalid.error);
});

test("buildSearchRegex: ignoreWhitespace matches flexible code formatting without merging words", () => {
  const opts = { ...DEFAULT_SEARCH_OPTIONS, ignoreWhitespace: true };

  const { regex: loop } = buildSearchRegex("for (int i = 0)", opts);
  assert.ok(loop);
  assert.equal(findAllMatches("for(int i=0)", loop).length, 1);
  assert.equal(findAllMatches("for (  int   i = 0 )", loop).length, 1);
  assert.equal(findAllMatches("for (\n  int i = 0\n)", loop).length, 1);

  const { regex: compact } = buildSearchRegex("for(int i=0)", opts);
  assert.equal(findAllMatches("for (int i = 0)", compact!).length, 1);

  // Adjacent words must stay separated by whitespace
  const { regex: decl } = buildSearchRegex("int main", opts);
  assert.equal(findAllMatches("int   main()\nint\nmain()\nintmain()", decl!).length, 2);
});

test("replaceAllInText: literal dollar safety, regex groups, and ignoreWhitespace", () => {
  const lit = replaceAllInText("a + a", "a", "$1$$", DEFAULT_SEARCH_OPTIONS);
  assert.equal(lit.next, "$1$$ + $1$$");
  assert.equal(lit.count, 2);

  const re = replaceAllInText("x1 y2", "([a-z])(\\d)", "$2-$1", { ...DEFAULT_SEARCH_OPTIONS, regexp: true });
  assert.equal(re.next, "1-x 2-y");
  assert.equal(re.count, 2);

  // $12 with only 2 capture groups resolves group 1 + literal "2"
  const rePrefix = replaceAllInText("ab", "(a)(b)", "$12", { ...DEFAULT_SEARCH_OPTIONS, regexp: true });
  assert.equal(rePrefix.next, "a2");

  const ws = replaceAllInText("for(int   i=0; i<n; i++)", "for (int i = 0", "for (long long i = 0", {
    ...DEFAULT_SEARCH_OPTIONS,
    ignoreWhitespace: true,
  });
  assert.equal(ws.next, "for (long long i = 0; i<n; i++)");
  assert.equal(ws.count, 1);
});

test("searchWorkspaceFiles: groups matches with accurate 1-based line and column", () => {
  const files = [
    { id: "1", name: "a.cpp", language: "cpp" as const, code: "int main() {\n  int ans = 0;\n  return ans;\n}" },
    { id: "2", name: "b.py", language: "python" as const, code: "print('hello')\n" },
    { id: "3", name: "c.cpp", folder: "dp", language: "cpp" as const, code: "long long ans = 42;\n" },
  ];
  const res = searchWorkspaceFiles(files, "ans", DEFAULT_SEARCH_OPTIONS);
  assert.equal(res.error, null);
  assert.equal(res.totalMatches, 3);
  assert.equal(res.results.length, 2);
  assert.equal(res.results[0].fileId, "1");
  assert.equal(res.results[0].matches[0].line, 2);
  assert.equal(res.results[0].matches[0].col, 7);
  assert.equal(res.results[0].matches[1].line, 3);
  assert.equal(res.results[0].matches[1].col, 10);
  assert.equal(res.results[1].folder, "dp");
});
