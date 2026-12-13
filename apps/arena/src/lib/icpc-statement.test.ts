import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseLatexStatement,
  parsePolygonPropertiesJson,
  renderStatementLatexToHtml,
  sanitizeStatementHtml,
} from "./icpc-statement";

describe("icpc-statement", () => {
  it("parses Polygon problem-properties.json into structured sections", () => {
    const raw = JSON.stringify({
      name: "Sum of Two",
      legend: "Given $a$ and $b$, compute $a + b$.",
      input: "Two integers $a, b$ ($1 \\le a, b \\le 10^9$).",
      output: "Print $a + b$.",
      notes: "Use 64-bit integers.",
    });
    const parsed = parsePolygonPropertiesJson(raw);
    assert.ok(parsed);
    assert.equal(parsed.format, "polygon-json");
    assert.equal(parsed.title, "Sum of Two");
    assert.match(parsed.legend ?? "", /compute/);
    assert.match(parsed.input ?? "", /10\^9/);
    assert.equal(parsed.notes, "Use 64-bit integers.");
  });

  it("parses Kattis/Polygon LaTeX statement sections", () => {
    const tex = `
\\problemname{Graph Walk}
Find the shortest path in a graph of $n$ vertices.
\\section*{Input}
First line has $n$ ($1 \\le n \\le 10^5$).
\\section*{Output}
Print the minimum cost.
\\section*{Notes}
Edges are undirected.
`;
    const parsed = parseLatexStatement(tex);
    assert.ok(parsed);
    assert.equal(parsed.format, "latex");
    assert.equal(parsed.title, "Graph Walk");
    assert.match(parsed.legend ?? "", /shortest path/);
    assert.match(parsed.input ?? "", /First line/);
    assert.match(parsed.output ?? "", /minimum cost/);
    assert.match(parsed.notes ?? "", /undirected/);
  });

  it("escapes HTML and renders LaTeX formatting & math safely", () => {
    const html = renderStatementLatexToHtml(
      `Compute $x^2 + y_1 \\le 10^{9}$ with \\textbf{bold} and <script>alert(1)</script>`,
    );
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(html.includes("<strong>bold</strong>"));
    assert.ok(html.includes("≤"));
    assert.ok(html.includes("<sup>2</sup>"));
    assert.ok(html.includes("<sub>1</sub>"));
    assert.ok(html.includes("<sup>9</sup>"));
  });

  it("sanitizes HTML statements by removing scripts, svgs, nested tags, and event handlers", () => {
    const dirty = `<body><div onclick="evil()"><script>bad()</script><svg/onload=alert(1)><scr<script></script>ipt>alert(2)</script><a href=javascript:alert(3)>click</a><p>Hello</p><img src="fig.png" onerror="x()"></div></body>`;
    const clean = sanitizeStatementHtml(dirty, { "fig.png": "data:image/png;base64,AA==" });
    assert.ok(!clean.includes("<script"));
    assert.ok(!clean.includes("<svg"));
    assert.ok(!clean.includes("onload"));
    assert.ok(!clean.includes("onclick"));
    assert.ok(!clean.includes("onerror"));
    assert.ok(!clean.includes("javascript:"));
    assert.ok(clean.includes("<p>Hello</p>"));
    assert.ok(clean.includes("data:image/png;base64,AA=="));
  });

  it("blocks malicious image URIs and preserves verbatim & ampersands in LaTeX", () => {
    const html = renderStatementLatexToHtml(
      `A \\& B and \\begin{verbatim}a -- b \\\\ c~d\\end{verbatim} and \\includegraphics{x.png}`,
      { "x.png": `" onerror="alert(1)` },
    );
    assert.ok(!html.includes("onerror"));
    assert.ok(!html.includes("&amp;amp;"));
    assert.ok(html.includes("A &amp; B"));
    assert.ok(html.includes("a -- b \\\\ c~d"));
  });

  it("strips standard, --!>, nested, and unclosed HTML comments completely", () => {
    const clean = sanitizeStatementHtml(
      `<p>Safe</p><!--<!-- nested -->--><!-- bang comment --!><script>alert(1)</script><p>End</p><!-- unclosed trailing`,
    );
    assert.ok(!clean.includes("<!--"));
    assert.ok(!clean.includes("-->"));
    assert.ok(!clean.includes("--!>"));
    assert.ok(!clean.includes("nested"));
    assert.ok(!clean.includes("bang comment"));
    assert.ok(!clean.includes("alert(1)"));
    assert.ok(!clean.includes("unclosed"));
    assert.ok(clean.includes("<p>Safe</p>"));
    assert.ok(clean.includes("<p>End</p>"));
  });

  it("resolves extensionless LaTeX includegraphics and query-stripped HTML img references", () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    const images = { "fig1.png": png };
    const latexHtml = renderStatementLatexToHtml("See \\includegraphics[width=0.5\\textwidth]{./fig1}", images);
    assert.ok(latexHtml.includes(`src="${png}"`), "expected extensionless \\includegraphics{./fig1} to match fig1.png");
    const htmlOut = sanitizeStatementHtml(`<img src="./fig1.png?v=2" alt="diagram" />`, images);
    assert.ok(htmlOut.includes(`src="${png}"`), "expected query-stripped HTML img src to match fig1.png");
  });
});
