import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isInternalVimBurst, parseVimMode } from "./vim-mode";

describe("parseVimMode", () => {
  it("parses truthy storage values", () => {
    assert.equal(parseVimMode("1"), true);
    assert.equal(parseVimMode("true"), true);
  });

  it("returns false for falsy or missing values", () => {
    assert.equal(parseVimMode("0"), false);
    assert.equal(parseVimMode("false"), false);
    assert.equal(parseVimMode(""), false);
    assert.equal(parseVimMode(null), false);
    assert.equal(parseVimMode(undefined), false);
  });
});

describe("isInternalVimBurst", () => {
  const sampleSolution = [
    "#include <bits/stdc++.h>",
    "using namespace std;",
    "int main() {",
    "    ios::sync_with_stdio(false);",
    "    cin.tie(nullptr);",
    "    int n; cin >> n;",
    "    cout << n * 2 << '\\n';",
    "}",
  ].join("\n");

  it("suppresses linewise yank and put (5yy + p) via register match", () => {
    const yanked = "    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    int n; cin >> n;\n";
    const inserted = `\n${yanked.trimEnd()}`;
    assert.equal(
      isInternalVimBurst(inserted, { registerTexts: [yanked], prevDoc: "" }),
      true,
    );
  });

  it("suppresses count-prefixed register puts (3p) for both charwise and linewise registers", () => {
    const lineReg = "    cout << answer << '\\n';\n";
    const linePut3 = "\n    cout << answer << '\\n';\n    cout << answer << '\\n';\n    cout << answer << '\\n';";
    assert.equal(
      isInternalVimBurst(linePut3, { registerTexts: [lineReg], prevDoc: "" }),
      true,
    );

    const charReg = "vector<long long> dp(n + 1, 0); ";
    assert.equal(
      isInternalVimBurst(charReg.repeat(3), { registerTexts: [charReg], prevDoc: "" }),
      true,
    );
  });

  it("suppresses :t / :co line copy already present in prevDoc", () => {
    const copied = "\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    int n; cin >> n;";
    assert.equal(
      isInternalVimBurst(copied, { registerTexts: [], prevDoc: sampleSolution }),
      true,
    );
  });

  it("suppresses count-prefixed inserts (15iabcde<Esc>) and repeated new lines (20o...<Esc>)", () => {
    assert.equal(
      isInternalVimBurst("abcde".repeat(15), { registerTexts: [], prevDoc: "" }),
      true,
    );
    const lines = "\n" + Array.from({ length: 12 }, () => "    ans++;").join("\n");
    assert.equal(
      isInternalVimBurst(lines, { registerTexts: [], prevDoc: "" }),
      true,
    );
  });

  it("suppresses visual-block multi-line prefix inserts (I// <Esc>)", () => {
    const blockPrefix = "// ".repeat(30);
    assert.equal(
      isInternalVimBurst(blockPrefix, { registerTexts: [], prevDoc: "" }),
      true,
    );
  });

  it("does NOT suppress an unknown external C++ solution blob", () => {
    const externalBlob = [
      "long long solve(const vector<int>& a) {",
      "    long long best = 0, cur = 0;",
      "    for (int x : a) {",
      "        cur = max(0LL, cur + x);",
      "        best = max(best, cur);",
      "    }",
      "    return best;",
      "}",
    ].join("\n");
    assert.equal(
      isInternalVimBurst(externalBlob, {
        registerTexts: ["int old_yank = 42;\n"],
        prevDoc: sampleSolution,
      }),
      false,
    );
  });
});
