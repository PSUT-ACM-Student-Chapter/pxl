import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { md } from "./discord-md";

describe("md (Discord markdown escaping)", () => {
  it("escapes inline markdown characters", () => {
    assert.equal(md("a_b*c~d`e|f[j](k)\\"), "a\\_b\\*c\\~d\\`e\\|f\\[j\\](k)\\\\");
  });

  it("leaves hyphens, parentheses, and mid-line # or > unescaped", () => {
    assert.equal(md("Banh-mi"), "Banh-mi");
    assert.equal(md("Multi-Colored Segments"), "Multi-Colored Segments");
    assert.equal(md("Codeforces Round 1136 (Div. 1)"), "Codeforces Round 1136 (Div. 1)");
    assert.equal(md("Codeforces Round 1136 (Div. 2)"), "Codeforces Round 1136 (Div. 2)");
    assert.equal(md("Codeforces Round #900 (Div. 3)"), "Codeforces Round #900 (Div. 3)");
    assert.equal(md("A > B"), "A > B");
    assert.equal(md("user-handle"), "user-handle");
    assert.equal(md("-1"), "-1");
  });

  it("escapes block-level prefixes at the start of a line", () => {
    assert.equal(
      md("# Title\n## Sub\n### Third\n#### Not heading\n- item\n-# subtext\n> quote\n>>> block\n>> not quote"),
      "\\# Title\n\\## Sub\n\\### Third\n#### Not heading\n\\- item\n\\-# subtext\n\\> quote\n\\>>> block\n>> not quote",
    );
  });

  it("handles indented line-start block prefixes", () => {
    assert.equal(md("  - nested\n  > quoted"), "  \\- nested\n  \\> quoted");
  });
});
