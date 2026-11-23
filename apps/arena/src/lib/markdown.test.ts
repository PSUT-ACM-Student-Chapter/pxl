import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInlines, parseMarkdown } from "./markdown";

test("parses headings, lists, code blocks, quotes and paragraphs", () => {
  const md = [
    "# Binary Search",
    "",
    "Check **monotonicity** with `mid = (l + r) / 2` and [CP-Algorithms](https://cp-algorithms.com).",
    "",
    "```cpp",
    "int l = 0, r = n;",
    "```",
    "",
    "- Find first true",
    "- Watch out for overflow",
    "",
    "> Tip: test on n = 1",
  ].join("\n");

  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 5);
  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[1].type, "paragraph");
  assert.equal(blocks[2].type, "code");
  if (blocks[2].type === "code") {
    assert.equal(blocks[2].lang, "cpp");
    assert.equal(blocks[2].code, "int l = 0, r = n;");
  }
  assert.equal(blocks[3].type, "list");
  assert.equal(blocks[4].type, "quote");
});

test("rejects javascript: links in markdown inlines", () => {
  const nodes = parseInlines("Click [bad](javascript:alert(1)) or [ok](https://psutacm.com)");
  assert.ok(!nodes.some((n) => n.type === "link" && n.url.startsWith("javascript:")));
  assert.ok(nodes.some((n) => n.type === "link" && n.url === "https://psutacm.com/"));
});
