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

  it("renders LaTeX size commands like \\small{...}, brace-scoped {\\small ...}, and nested formatting", () => {
    const html = renderStatementLatexToHtml(
      "\\small{Shareefeh with one of the Abu Shehab's ex-wife necklace .}\n\n{\\large Big Title} and \\small{\\textit{caption text}}",
    );
    assert.ok(!html.includes("\\small"));
    assert.ok(!html.includes("\\large"));
    assert.ok(html.includes("Shareefeh with one of the Abu Shehab's ex-wife necklace ."));
    assert.ok(html.includes("text-[0.88em]"));
    assert.ok(html.includes("Big Title"));
    assert.ok(html.includes("<em>caption text</em>"));
  });

  it("handles nested brace formatting and multiline quote/figure blocks without invalid <p> wrapping", () => {
    const html = renderStatementLatexToHtml(
      "{\\bf {\\small BoldSmall}}\n\n\\begin{quote}Line 1\n\nLine 2\\end{quote}\n\n\\begin{figure}[h]\\centering\n\n\\caption{Fig 1}\\end{figure}",
    );
    assert.ok(html.includes("<strong><span class=\"text-[0.88em] opacity-85\">BoldSmall</span></strong>"));
    assert.ok(!html.includes("<p><blockquote"));
    assert.ok(html.includes("<blockquote"));
    assert.ok(html.includes("Line 1<br />Line 2"));
    assert.ok(html.includes("Fig 1"));
  });
});
