type Cell = string | number | null | undefined;

// A comment like `=HYPERLINK("http://evil", "click")` would run as a formula
// when the file is opened in Excel or Google Sheets. Prefixing with ' makes
// it plain text.
function cell(v: Cell) {
  if (typeof v === "number") return String(v);
  const s = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Builds a CSV that opens cleanly in Excel (BOM for Arabic text, CRLF line endings). */
export function toCsv(rows: Cell[][]) {
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** A download response with a safe filename. */
export function csvResponse(body: string, name: string) {
  const ascii = name.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-");
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
    },
  });
}
