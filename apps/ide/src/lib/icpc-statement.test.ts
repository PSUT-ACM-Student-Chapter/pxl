import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderStatementLatexToHtml } from "./icpc-statement";

describe("ide icpc-statement renderer", () => {
  it("escapes raw HTML and formats math/lists safely", () => {
    const html = renderStatementLatexToHtml(
      "Given $1 \\le n \\le 10^5$, print \\texttt{YES} or <img onerror=alert(1)>.\n\n\\begin{itemize}\\item First\\item Second\\end{itemize}",
    );
    assert.ok(!html.includes("<img"));
    assert.ok(html.includes("&lt;img"));
    assert.ok(html.includes("≤"));
    assert.ok(html.includes("<sup>5</sup>"));
    assert.ok(html.includes("YES"));
    assert.ok(html.includes("<li>First</li>"));
    assert.ok(html.includes("<li>Second</li>"));
  });
});
