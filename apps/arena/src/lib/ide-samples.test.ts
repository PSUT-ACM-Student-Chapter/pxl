import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { bookmarklet, isCodeforces, parseSamples, problemKeyFromUrl, readSamplesMessage } from "./ide-samples";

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

test("knows Codeforces problem links, and only Codeforces", () => {
  assert.equal(problemKeyFromUrl("https://codeforces.com/problemset/problem/1472/D"), "1472-D");
  assert.equal(problemKeyFromUrl("https://codeforces.com/contest/1754/problem/a#pxl-import"), "1754-A");
  assert.equal(problemKeyFromUrl("https://mirror.codeforces.com/contest/1873/problem/B1"), "1873-B1");
  assert.equal(problemKeyFromUrl("https://codeforces.com/gym/104114/problem/C"), "104114-C");
  assert.equal(problemKeyFromUrl("https://codeforces.com/blog/entry/1"), null);
  assert.equal(problemKeyFromUrl("https://codeforces.com.evil.example/problemset/problem/1/A"), null);
  assert.equal(problemKeyFromUrl("http://codeforces.com/problemset/problem/1/A"), null);
  assert.equal(problemKeyFromUrl("not a url"), null);
  assert.equal(isCodeforces("https://m2.codeforces.com"), true);
  assert.equal(isCodeforces("https://evilcodeforces.com"), false);
  assert.equal(isCodeforces("https://codeforces.com.evil.example"), false);
});

test("reads the bookmark's message and nothing else", () => {
  const ok = readSamplesMessage({
    pxl: "samples",
    url: "https://codeforces.com/problemset/problem/1472/D",
    tests: [{ input: "2\r\n1 2  \n", expected: "Alice" }, { input: 5, expected: "x" }, { input: "", expected: "" }],
  });
  assert.deepEqual(ok, { problemKey: "1472-D", tests: [{ input: "2\n1 2\n", expected: "Alice\n" }] });
  assert.equal(readSamplesMessage({ type: "something-else" }), null);
  assert.equal(readSamplesMessage("hi"), null);
  assert.equal(readSamplesMessage(null), null);
  assert.equal(readSamplesMessage({ pxl: "samples", url: "x", tests: "no" }), null);
  const many = readSamplesMessage({ pxl: "samples", url: "x", tests: Array.from({ length: 99 }, () => ({ input: "1", expected: "1" })) });
  assert.equal(many?.problemKey, null);
  assert.ok(many!.tests.length <= 20);
});

// Runs the bookmark against a fake Codeforces page.
function click(hash: string, opener: boolean) {
  const pres = (texts: string[]) => texts.map((innerText) => ({ innerText }));
  const sent: unknown[] = [];
  const page = {
    document: { querySelectorAll: (sel: string) => (sel.includes(".input") ? pres(["3\n1 2 3", "1\n7"]) : pres(["Bob", "Alice"])) },
    location: { href: `https://codeforces.com/contest/1472/problem/D${hash}`, hash },
    window: { opener: opener ? { postMessage: (m: unknown, to: string) => sent.push([m, to]) } : null, close: () => sent.push("closed") },
    alert: () => sent.push("alert"),
  };
  runInNewContext(decodeURIComponent(bookmarklet("https://arena.psutacm.com").slice("javascript:".length)), page);
  return { sent, location: page.location.href };
}

test("the bookmark sends the samples back to the IDE tab that opened the problem", () => {
  const { sent } = click("#pxl-import", true);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [
    [
      { pxl: "samples", url: "https://codeforces.com/contest/1472/problem/D#pxl-import", tests: [{ input: "3\n1 2 3", expected: "Bob" }, { input: "1\n7", expected: "Alice" }] },
      "https://arena.psutacm.com",
    ],
    "closed",
  ]);
});

test("clicked anywhere else, the bookmark opens the problem in PXL IDE with the samples", () => {
  const { sent, location } = click("", true); // opened from somewhere else: don't message (or close) that tab
  assert.deepEqual(sent, []);
  assert.match(location, /^https:\/\/arena\.psutacm\.com\/ide\/open\?from=https%3A%2F%2Fcodeforces\.com%2Fcontest%2F1472%2Fproblem%2FD#pxl-samples=/);
  const msg = readSamplesMessage(JSON.parse(decodeURIComponent(location.split("#pxl-samples=")[1])));
  assert.equal(msg?.problemKey, "1472-D");
  assert.equal(msg?.tests.length, 2);
});
