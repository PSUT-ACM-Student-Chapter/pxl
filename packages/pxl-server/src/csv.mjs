// Formula-injection-safe RFC 4180 CSV serializer & HTTP download response helper.
// Neutralizes `=`, `+`, `-`, `@`, `|`, `\t`, `\r` at cell start, after leading whitespace/control
// chars/BOM, or at the start of any embedded line so Excel, LibreOffice, and Google Sheets
// never interpret untrusted user text as spreadsheet formulas.

const FORMULA_TRIGGER_CHARS = new Set(["=", "+", "-", "@", "|"]);

function isIgnorableFormulaPrefixChar(ch) {
  const code = ch.charCodeAt(0);
  if (code <= 0x20 || code === 0x00a0 || code === 0xfeff) return true;
  return /\s/.test(ch);
}

/**
 * Return true if `text` could be interpreted as a spreadsheet formula or DDE command
 * by Excel, Google Sheets, or LibreOffice Calc.
 * Uses strictly linear-time O(n) scanning (zero regex backtracking / zero ReDoS).
 */
function needsFormulaNeutralization(text) {
  if (!text) return false;
  const first = text[0];
  if (first === "\t" || first === "\r" || FORMULA_TRIGGER_CHARS.has(first)) {
    return true;
  }

  let idx = 0;
  while (idx < text.length && isIgnorableFormulaPrefixChar(text[idx])) {
    idx++;
  }
  if (idx < text.length && FORMULA_TRIGGER_CHARS.has(text[idx])) {
    return true;
  }

  // Check embedded lines (after \n or \r) in case a spreadsheet splits multiline cells.
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") {
      let j = i + 1;
      if (ch === "\r" && text[j] === "\n") j++;
      while (j < text.length) {
        const c = text[j];
        if (c === "\n" || c === "\r") break;
        if (isIgnorableFormulaPrefixChar(c)) {
          j++;
          continue;
        }
        if (FORMULA_TRIGGER_CHARS.has(c)) return true;
        break;
      }
    }
  }
  return false;
}

/**
 * Format a single CSV cell per RFC 4180 with formula-injection neutralization.
 * Finite numbers stay unquoted numeric values unless `alwaysQuote` is set.
 * @param {unknown} value
 * @param {{ alwaysQuote?: boolean }} [opts]
 * @returns {string}
 */
export function escapeCsvCell(value, opts = {}) {
  const alwaysQuote = Boolean(opts?.alwaysQuote);
  if (value === null || value === undefined) {
    return alwaysQuote ? '""' : "";
  }
  if (typeof value === "number") {
    const numStr = Number.isFinite(value) ? String(value) : "";
    return alwaysQuote ? `"${numStr}"` : numStr;
  }
  if (typeof value === "bigint") {
    const bigStr = value.toString();
    return alwaysQuote ? `"${bigStr}"` : bigStr;
  }
  if (typeof value === "boolean") {
    const boolStr = value ? "true" : "false";
    return alwaysQuote ? `"${boolStr}"` : boolStr;
  }

  let raw;
  if (value instanceof Date) {
    raw = Number.isNaN(value.getTime()) ? "" : value.toISOString();
  } else {
    raw = String(value);
  }

  const safe = needsFormulaNeutralization(raw) ? `'${raw}` : raw;

  if (
    alwaysQuote ||
    safe.includes(",") ||
    safe.includes('"') ||
    safe.includes("\n") ||
    safe.includes("\r") ||
    safe !== safe.trim()
  ) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

/**
 * Serialize rows into an RFC 4180, formula-injection-safe CSV string.
 * Defaults to UTF-8 BOM (for Arabic Excel compatibility) and CRLF line endings.
 * @param {Iterable<Iterable<unknown>>} rows
 * @param {{ bom?: boolean; lineEnding?: "\r\n" | "\n"; alwaysQuote?: boolean; trailingNewline?: boolean }} [opts]
 * @returns {string}
 */
export function serializeCsv(rows, opts = {}) {
  const bom = opts?.bom ?? true;
  const lineEnding = opts?.lineEnding === "\n" ? "\n" : "\r\n";
  const trailingNewline = opts?.trailingNewline ?? true;
  const cellOpts = { alwaysQuote: Boolean(opts?.alwaysQuote) };

  const lines = [];
  for (const row of rows) {
    const cells = [];
    for (const val of row) {
      cells.push(escapeCsvCell(val, cellOpts));
    }
    lines.push(cells.join(","));
  }

  const body = lines.join(lineEnding) + (trailingNewline && lines.length > 0 ? lineEnding : "");
  return (bom ? "\uFEFF" : "") + body;
}

/** Trim leading and trailing occurrences of `ch` in O(n) without backtracking regexes. */
function trimChar(str, ch) {
  let start = 0;
  let end = str.length;
  while (start < end && str[start] === ch) start++;
  while (end > start && str[end - 1] === ch) end--;
  return str.slice(start, end);
}

/** RFC 5987 percent-encoding for `filename*=UTF-8''...` (also encodes `'`, `(`, `)`, `*` and guards lone surrogates). */
function encodeRfc5987ValueChars(str) {
  return encodeURIComponent(str.toWellFormed()).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * Sanitize a CSV download filename to prevent header injection, path traversal, dotfiles, or control chars.
 * @param {string} rawFilename
 * @returns {{ ascii: string; utf8: string }}
 */
export function sanitizeCsvFilename(rawFilename) {
  const cleaned = String(rawFilename ?? "")
    .replace(/[\u0000-\u001F\u007F"\\/:*?<>|]+/g, "-")
    .trim()
    .slice(0, 120)
    .toWellFormed();

  // Strip interleaved leading dots and whitespace so `. .secret` / `. .csv` never stay dotfiles.
  let start = 0;
  while (start < cleaned.length && (cleaned[start] === "." || /\s/.test(cleaned[start]))) {
    start++;
  }
  const noLeadingDots = cleaned.slice(start).trim();

  const utf8Base = !noLeadingDots || noLeadingDots.toLowerCase() === "csv" ? "export.csv" : noLeadingDots;
  const utf8 = utf8Base.toLowerCase().endsWith(".csv") ? utf8Base : `${utf8Base}.csv`;

  const asciiCollapsed = utf8.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-");
  let asciiStart = 0;
  while (asciiStart < asciiCollapsed.length && (asciiCollapsed[asciiStart] === "-" || asciiCollapsed[asciiStart] === ".")) {
    asciiStart++;
  }
  let ascii = trimChar(asciiCollapsed.slice(asciiStart), "-");

  if (!ascii || ascii.toLowerCase() === "csv" || ascii.toLowerCase() === ".csv") {
    ascii = "export.csv";
  } else if (!ascii.toLowerCase().endsWith(".csv")) {
    ascii = `${ascii}.csv`;
  }

  return { ascii, utf8 };
}

/**
 * Format a single TSV cell (Google Sheets pasteable): flattens tabs and CR/LF line breaks
 * to spaces and neutralizes spreadsheet formula triggers without adding RFC 4180 quotes.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeTsvCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "boolean") return value ? "true" : "false";
  const raw = value instanceof Date ? (Number.isNaN(value.getTime()) ? "" : value.toISOString()) : String(value);
  const singleLine = raw.replace(/\r\n|\r|\n|\t/g, " ");
  return needsFormulaNeutralization(singleLine) ? `'${singleLine}` : singleLine;
}

/**
 * Build an HTTP `Response` for a CSV file download with sanitized `Content-Disposition`,
 * UTF-8 charset, `Cache-Control: private, no-store`, and `X-Content-Type-Options: nosniff`.
 * Accepts either `rows` (serialized via `serializeCsv`) or a pre-serialized CSV string.
 * @param {string} filename
 * @param {string | Iterable<Iterable<unknown>>} rowsOrCsv
 * @param {{ bom?: boolean; lineEnding?: "\r\n" | "\n"; alwaysQuote?: boolean; trailingNewline?: boolean; status?: number; headers?: HeadersInit }} [opts]
 * @returns {Response}
 */
export function csvResponse(filename, rowsOrCsv, opts = {}) {
  const body = typeof rowsOrCsv === "string" ? rowsOrCsv : serializeCsv(rowsOrCsv, opts);
  const { ascii, utf8 } = sanitizeCsvFilename(filename);
  const headers = new Headers(opts?.headers);
  headers.set("content-type", "text/csv; charset=utf-8");
  headers.set("content-disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987ValueChars(utf8)}`);
  headers.set("cache-control", "private, no-store");
  headers.set("x-content-type-options", "nosniff");
  return new Response(body, {
    status: opts?.status ?? 200,
    headers,
  });
}

/**
 * Build an HTTP `Response` for a TSV file download with sanitized RFC 5987 `Content-Disposition`,
 * UTF-8 charset, `Cache-Control: private, no-store`, and `X-Content-Type-Options: nosniff`.
 * @param {string} filename
 * @param {string} body
 * @param {{ status?: number; headers?: HeadersInit }} [opts]
 * @returns {Response}
 */
export function tsvResponse(filename, body, opts = {}) {
  const base = String(filename ?? "").replace(/\.tsv$/i, "");
  const { ascii, utf8 } = sanitizeCsvFilename(base);
  const tsvAscii = ascii.replace(/\.csv$/i, ".tsv");
  const tsvUtf8 = utf8.replace(/\.csv$/i, ".tsv");
  const headers = new Headers(opts?.headers);
  headers.set("content-type", "text/tab-separated-values; charset=utf-8");
  headers.set("content-disposition", `attachment; filename="${tsvAscii}"; filename*=UTF-8''${encodeRfc5987ValueChars(tsvUtf8)}`);
  headers.set("cache-control", "private, no-store");
  headers.set("x-content-type-options", "nosniff");
  return new Response(body, {
    status: opts?.status ?? 200,
    headers,
  });
}
