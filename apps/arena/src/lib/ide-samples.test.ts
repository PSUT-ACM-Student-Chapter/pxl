import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSamples } from "./ide-samples";

// Shaped like what Chrome puts on the clipboard for a Codeforces problem page.
const NEW_STYLE = `<div class="problem-statement"><div class="input-specification"><div class="section-title">Input</div><p>The first line contains t.</p></div>
<div class="sample-tests"><div class="section-title">Examples</div>
<div class="sample-test"><div class="input" style="margin:0"><div class="title">Input<div title="Copy" class="input-output-copier">Copy</div></div>
<pre id="id00"><div class="test-example-line test-example-line-even test-example-line-0">2</div><div class="test-example-line test-example-line-odd test-example-line-1">1 2</div><div class="test-example-line test-example-line-odd test-example-line-1">3 &lt;4&gt;</div></pre></div>
<div class="output"><div class="title">Output<div title="Copy" class="input-output-copier">Copy</div></div><pre id="id01">3
7
</pre></div></div>
<div class="sample-test"><div class="input"><div class="title">Input</div><pre>5<br>a&amp;b</pre></div><div class="output"><div class="title">Output</div><pre>YES</pre></div></div>
</div><div class="note"><div class="section-title">Note</div><p>Explained.</p></div></div>`;

test("reads samples from copied HTML (line divs, <br>, entities)", () => {
  assert.deepEqual(parseSamples({ html: NEW_STYLE }), [
    { input: "2\n1 2\n3 <4>\n", expected: "3\n7\n" },
    { input: "5\na&b\n", expected: "YES\n" },
  ]);
});

const TEXT = `A. Sum
time limit per test1 second
Input
The first line contains t.
Output
Print the answers.
Examples
Input
Copy
2
1 2
Output
Copy
3
Input
Copy
1
Output
Copy
1
Note
In the first test...
Codeforces (c) Copyright 2010-2026 Mike Mirzayanov`;

test("falls back to copied text, skipping the statement's Input/Output sections", () => {
  assert.deepEqual(parseSamples({ text: TEXT }), [
    { input: "2\n1 2\n", expected: "3\n" },
    { input: "1\n", expected: "1\n" },
  ]);
});

test("stops at the footer when there's no Note", () => {
  const t = "Example\nInput\n4\nOutput\n16\n\nCodeforces (c) Copyright 2010-2026";
  assert.deepEqual(parseSamples({ text: t }), [{ input: "4\n", expected: "16\n" }]);
});

test("finds nothing in unrelated text", () => {
  assert.deepEqual(parseSamples({ text: "hello world", html: "<p>hi</p>" }), []);
});
