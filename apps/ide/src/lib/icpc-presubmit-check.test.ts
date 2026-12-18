import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkPreSubmitSanity, computeCodeFingerprint } from "./icpc-presubmit-check";

describe("checkPreSubmitSanity", () => {
  it("hard-blocks empty or whitespace-only code", () => {
    const empty = checkPreSubmitSanity({ language: "cpp", code: "   \n\t  " });
    assert.equal(empty.ok, false);
    assert.equal(empty.blocked, true);
    assert.equal(empty.issues[0]?.kind, "empty_code");
    assert.equal(empty.issues[0]?.severity, "block");
  });

  it("passes valid C++, Java, and Python solutions cleanly", () => {
    const cpp = checkPreSubmitSanity({
      language: "cpp",
      code: '#include <bits/stdc++.h>\nusing namespace std;\nint main() { cout << "hi\\n"; }\n',
    });
    assert.equal(cpp.ok, true);
    assert.equal(cpp.blocked, false);
    assert.equal(cpp.issues.length, 0);

    const py = checkPreSubmitSanity({
      language: "python",
      code: "import sys\ndef solve():\n    print(sum(map(int, sys.stdin.read().split())))\nsolve()\n",
    });
    assert.equal(py.ok, true);
    assert.equal(py.issues.length, 0);

    const java = checkPreSubmitSanity({
      language: "java",
      code: "import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    System.out.println(42);\n  }\n}\n",
    });
    assert.equal(java.ok, true);
    assert.equal(java.issues.length, 0);
  });

  it("warns (without blocking) on C++ submitted as Python", () => {
    const res = checkPreSubmitSanity({
      language: "python",
      code: "#include <iostream>\nint main() { return 0; }\n",
    });
    assert.equal(res.ok, false);
    assert.equal(res.blocked, false);
    assert.equal(res.issues.some((i) => i.kind === "language_mismatch"), true);
  });

  it("warns on Python submitted as C++", () => {
    const res = checkPreSubmitSanity({
      language: "cpp",
      code: "def solve():\n    print(42)\nsolve()\n",
    });
    assert.equal(res.ok, false);
    assert.equal(res.blocked, false);
    assert.equal(res.issues.some((i) => i.kind === "language_mismatch"), true);
  });

  it("ignores foreign-language markers inside comments and avoids ReDoS on long annotations", () => {
    const cppComment = checkPreSubmitSanity({
      language: "cpp",
      code: "// def solve(): print(42)\n/* import sys */\nint foo() { return 1; }\n",
    });
    assert.equal(cppComment.ok, true);

    const pyComment = checkPreSubmitSanity({
      language: "python",
      code: "# int main() { return 0; }\n# public static void main(String[] args)\nprint(42)\n",
    });
    assert.equal(pyComment.ok, true);

    const startedAt = Date.now();
    const longAnnotation = `def f() -> ${" ".repeat(60_000)}\nint foo() { return 0; }\n`;
    const redosCheck = checkPreSubmitSanity({ language: "cpp", code: longAnnotation });
    assert.equal(redosCheck.ok, true);
    assert.ok(Date.now() - startedAt < 500, "pre-submit check must run in linear time");
  });

  it("warns on Java package statement and missing class declaration", () => {
    const withPkg = checkPreSubmitSanity({
      language: "java",
      code: "package com.example;\npublic class Main { public static void main(String[] a) {} }\n",
    });
    assert.equal(withPkg.blocked, false);
    assert.deepEqual(
      withPkg.issues.map((i) => i.kind),
      ["java_package"],
    );

    const noClass = checkPreSubmitSanity({
      language: "java",
      code: "public static void main(String[] args) { System.out.println(1); }\n",
    });
    assert.equal(noClass.blocked, false);
    assert.deepEqual(
      noClass.issues.map((i) => i.kind),
      ["java_missing_class"],
    );
  });

  it("warns on byte-for-byte duplicate submission via code or content hash", () => {
    const code = '#include <iostream>\nint main() { std::cout << 1; }\n';
    const dup = checkPreSubmitSanity({
      language: "cpp",
      code,
      lastSubmittedCode: code,
      lastSubmittedLanguage: "cpp",
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.blocked, false);
    assert.equal(dup.isDuplicate, true);
    assert.equal(dup.issues.some((i) => i.kind === "duplicate_submission"), true);

    const hashDup = checkPreSubmitSanity({
      language: "cpp",
      code,
      lastSubmittedCodeHash: computeCodeFingerprint(code),
      lastSubmittedLanguage: "cpp",
    });
    assert.equal(hashDup.isDuplicate, true);
    assert.equal(hashDup.issues.some((i) => i.kind === "duplicate_submission"), true);

    // Changing language (e.g. fixing a wrong-language submit) should not trigger duplicate warning
    const diffLang = checkPreSubmitSanity({
      language: "cpp",
      code,
      lastSubmittedCodeHash: computeCodeFingerprint(code),
      lastSubmittedLanguage: "python",
    });
    assert.equal(diffLang.isDuplicate, false);
    assert.equal(diffLang.ok, true);
  });
});
