import assert from "node:assert/strict";
import { test } from "node:test";
import { csvResponse, escapeCsvCell, sanitizeCsvFilename, serializeCsv } from "./csv.mjs";

test("escapeCsvCell neutralizes formula triggers including leading whitespace, BOM, tabs, CR, pipes, and embedded newlines", () => {
  const payloads = [
    "=SUM(A1:A10)",
    "+cmd|' /C calc'!A0",
    "-1+1",
    "@SUM(1+1)*cmd|' /C calc'!A0",
    "|/bin/sh",
    "\t=1+1",
    "\r=1+1",
    "   =HYPERLINK(\"https://evil.example\")",
    "\uFEFF=1+1",
    "\u00A0+2+2",
    "safe line\n=EVIL()",
    "safe line\r\n  @SUM(A1)",
    "safe line\r|calc",
  ];

  for (const p of payloads) {
    const escaped = escapeCsvCell(p);
    // Unwrap surrounding quotes if quoted
    const inner = escaped.startsWith('"') && escaped.endsWith('"') ? escaped.slice(1, -1).replaceAll('""', '"') : escaped;
    assert.equal(inner.startsWith("'"), true, `Expected formula guard prefix for: ${JSON.stringify(p)}, got ${escaped}`);
  }

  // Normal safe values stay clean
  assert.equal(escapeCsvCell("Alice"), "Alice");
  assert.equal(escapeCsvCell("مرحبا بالعالم"), "مرحبا بالعالم");
  assert.equal(escapeCsvCell(42), "42");
  assert.equal(escapeCsvCell(-7.5), "-7.5");
  assert.equal(escapeCsvCell(Number.NaN), "");
  assert.equal(escapeCsvCell(null), "");
  assert.equal(escapeCsvCell(undefined), "");
  assert.equal(escapeCsvCell(true), "true");
  assert.equal(escapeCsvCell('He said "hi", friend'), '"He said ""hi"", friend"');
});

test("serializeCsv prepends UTF-8 BOM by default, uses CRLF, and honors options", () => {
  const csv = serializeCsv([
    ["Name", "Note"],
    ["طارق", "=HYPERLINK(\"http://evil\")"],
  ]);
  assert.equal(csv.startsWith("\uFEFF"), true);
  assert.equal(csv.endsWith("\r\n"), true);
  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"")"'));

  const noBom = serializeCsv([["a", "b"]], { bom: false, lineEnding: "\n", trailingNewline: false });
  assert.equal(noBom, "a,b");
});

test("sanitizeCsvFilename and csvResponse strip header-injection chars and set secure download headers", async () => {
  const bad = sanitizeCsvFilename('../report\r\nSet-Cookie: a=b"evil');
  assert.equal(bad.ascii.includes("\r"), false);
  assert.equal(bad.ascii.includes("\n"), false);
  assert.equal(bad.ascii.includes('"'), false);
  assert.equal(bad.ascii.includes("/"), false);
  assert.equal(bad.ascii.endsWith(".csv"), true);

  const res = csvResponse("تقرير-2026", [
    ["Col", "Val"],
    ["ok", "=1+1"],
  ]);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-disposition") ?? "", /^attachment; filename="[^"]+"; filename\*=UTF-8''/);
  const body = await res.text();
  assert.ok(body.includes("'=1+1"));
});

test("csv handles bigint, invalid Date, dotfile filenames, RFC 5987 chars, and case-insensitive security header overrides", () => {
  assert.equal(escapeCsvCell(12345678901234567890n), "12345678901234567890");
  assert.equal(escapeCsvCell(new Date("not-a-date")), "");
  assert.equal(escapeCsvCell("line1\n\u0000=EVIL()"), `"'line1\n\u0000=EVIL()"`);

  assert.deepEqual(sanitizeCsvFilename("   .csv"), { ascii: "export.csv", utf8: "export.csv" });
  assert.deepEqual(sanitizeCsvFilename("   ..."), { ascii: "export.csv", utf8: "export.csv" });
  assert.deepEqual(sanitizeCsvFilename(". .secret"), { ascii: "secret.csv", utf8: "secret.csv" });
  assert.deepEqual(sanitizeCsvFilename(". .csv"), { ascii: "export.csv", utf8: "export.csv" });
  assert.equal(sanitizeCsvFilename("-. .a").ascii, "a.csv");

  // Bisected surrogate pair at 120-char slice boundary must never throw URIError
  const emojiRes = csvResponse("a".repeat(119) + "😀", [["ok"]]);
  assert.equal(emojiRes.status, 200);

  // Title-Case headers in opts.headers must NOT corrupt content-type or cache-control
  const res = csvResponse("a'b(c)*d", [["ok"]], {
    headers: { "Content-Type": "text/html", "Cache-Control": "public", "X-Custom": "1" },
  });
  assert.equal(res.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-custom"), "1");
  // RFC 5987 encodes ', (, ), *
  const cd = res.headers.get("content-disposition") ?? "";
  assert.equal(cd.includes("a%27b%28c%29"), true);
});

test("escapeTsvCell flattens CR/LF/tabs without false positives and tsvResponse sets RFC 5987 headers", async () => {
  const { escapeTsvCell, tsvResponse } = await import("./csv.mjs");
  assert.equal(escapeTsvCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(escapeTsvCell("foo\r=cmd()"), "foo =cmd()");
  assert.equal(escapeTsvCell("'foo\r=cmd()"), "'foo =cmd()");
  assert.equal(escapeTsvCell(",=1+1"), ",=1+1");
  assert.equal(escapeTsvCell("a\tb\nc"), "a b c");

  const res = tsvResponse("form's(1).tsv", "a\tb\n1\t2");
  assert.equal(res.headers.get("content-type"), "text/tab-separated-values; charset=utf-8");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const cd = res.headers.get("content-disposition") ?? "";
  assert.ok(cd.includes(".tsv"));
  assert.ok(cd.includes("form%27s%281%29.tsv"));
});


