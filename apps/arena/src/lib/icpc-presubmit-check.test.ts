import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkIcpcSubmissionSanity } from "./icpc-presubmit-check";

describe("checkIcpcSubmissionSanity", () => {
  it("blocks empty or whitespace-only submissions", () => {
    const issues = checkIcpcSubmissionSanity({ language: "cpp", code: "   \n\t " });
    assert.equal(issues.length, 1);
    assert.equal(issues[0].code, "empty");
    assert.equal(issues[0].severity, "block");
  });

  it("passes valid C++, Python, and Java solutions with zero warnings", () => {
    assert.deepEqual(
      checkIcpcSubmissionSanity({
        language: "cpp",
        code: "#include <iostream>\nint main(){ std::cout << 1; }",
      }),
      [],
    );
    assert.deepEqual(
      checkIcpcSubmissionSanity({
        language: "python",
        code: "import sys\ndef solve():\n    print(sys.stdin.read())\nsolve()",
      }),
      [],
    );
    assert.deepEqual(
      checkIcpcSubmissionSanity({
        language: "java",
        code: "public class Main { public static void main(String[] args) {} }",
      }),
      [],
    );
  });

  it("warns on language mismatches, Java package lines, and identical re-submissions", () => {
    const cppAsPy = checkIcpcSubmissionSanity({
      language: "python",
      code: "#include <bits/stdc++.h>\nint main() {}",
    });
    assert.ok(cppAsPy.some((i) => i.code === "lang_mismatch" && i.severity === "warn"));

    const pyAsCpp = checkIcpcSubmissionSanity({
      language: "cpp",
      code: "import sys\ndef solve():\n    pass\n",
    });
    assert.ok(pyAsCpp.some((i) => i.code === "lang_mismatch"));

    const javaPkg = checkIcpcSubmissionSanity({
      language: "java",
      code: "package contest;\npublic class Main { public static void main(String[] args) {} }",
    });
    assert.ok(javaPkg.some((i) => i.code === "java_package"));

    const dup = checkIcpcSubmissionSanity({
      language: "cpp",
      code: "#include <iostream>\nint main(){}",
      lastSubmittedCode: "#include <iostream>\nint main(){}",
      lastSubmittedLang: "cpp",
    });
    assert.ok(dup.some((i) => i.code === "duplicate" && i.severity === "warn"));
  });

  it("ignores commented-out foreign syntax, recognizes signed main, and avoids duplicate Java warnings", () => {
    assert.deepEqual(
      checkIcpcSubmissionSanity({
        language: "cpp",
        code: "// def solve():\n// import sys\nusing namespace std;\nsigned main() { return 0; }\n",
      }),
      [],
    );
    assert.deepEqual(
      checkIcpcSubmissionSanity({
        language: "java",
        code: "// package old;\n/* #include <iostream> */\npublic class Main { public static void main(String[] args) {} }\n",
      }),
      [],
    );
    assert.deepEqual(
      checkIcpcSubmissionSanity({
        language: "python",
        code: "# int main() { return 0; }\nprint(42)\n",
      }),
      [],
    );
    const pyAsJava = checkIcpcSubmissionSanity({
      language: "java",
      code: "import sys\ndef solve():\n    pass\n",
    });
    assert.deepEqual(
      pyAsJava.map((i) => i.code),
      ["lang_mismatch"],
    );
  });
});
