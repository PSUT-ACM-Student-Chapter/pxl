import { LIMITS } from "./ide";

// Pull a Codeforces problem's sample tests out of what a member pasted after
// copying the problem page (Ctrl/⌘+A, Ctrl/⌘+C). Codeforces blocks automated
// fetches, so the member's own browser does the fetching and this does the
// reading. Copied HTML keeps the page's `sample-test` markup, so that's used
// first; plain text (some browsers, or a partial copy) is the fallback.

export type Sample = { input: string; expected: string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** One line per row, no trailing spaces, ending in a newline. */
function tidy(s: string) {
  const lines = s.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t ]+$/, ""));
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.length ? lines.join("\n") + "\n" : "";
}

/** The text of a <pre>: newer problems put each line in its own <div>, older ones use <br> or newlines. */
function preText(html: string) {
  return tidy(decode(html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/div>/gi, "\n").replace(/<[^>]*>/g, "")));
}

function fromHtml(html: string): Sample[] {
  // Blocks whose class is exactly `input` or `output` (not `input-output-copier`), each followed by its <pre>.
  const re = /class\s*=\s*"(?:[^"]*\s)?(input|output)(?:\s[^"]*)?"[\s\S]*?<pre[^>]*>([\s\S]*?)<\/pre>/gi;
  const out: Sample[] = [];
  let pending: string | null = null;
  for (const m of html.matchAll(re)) {
    const text = preText(m[2]);
    if (m[1].toLowerCase() === "input") pending = text;
    else if (pending !== null) {
      out.push({ input: pending, expected: text });
      pending = null;
    }
  }
  return out;
}

function fromText(text: string): Sample[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // Start after the "Example(s)" heading, so the statement's own Input/Output sections are skipped.
  const start = lines.findIndex((l) => /^\s*examples?\s*$/i.test(l));
  if (start < 0) return [];
  const out: Sample[] = [];
  let mode: "input" | "output" | null = null;
  let buf: string[] = [];
  let input = "";
  const flush = () => {
    if (mode === "input") input = tidy(buf.join("\n"));
    else if (mode === "output") out.push({ input, expected: tidy(buf.join("\n")) });
    buf = [];
  };
  for (const raw of lines.slice(start + 1)) {
    const l = raw.trim();
    if (/^input$/i.test(l) || /^output$/i.test(l)) {
      flush();
      mode = l.toLowerCase() as "input" | "output";
      continue;
    }
    if (/^copy$/i.test(l) && !buf.length) continue; // the "Copy" button's label
    // The samples end at the Note, the page footer, or a blank line after an output.
    if (/^note$/i.test(l) || /^codeforces \(c\)/i.test(l) || (mode === "output" && !l && buf.length)) {
      flush();
      mode = null;
      break;
    }
    if (mode) buf.push(raw);
  }
  flush();
  return out;
}

/** The samples found in pasted HTML and/or text (at most LIMITS.tests). */
export function parseSamples({ html, text }: { html?: string; text?: string }): Sample[] {
  const found = (html ? fromHtml(html) : []).filter((s) => s.input || s.expected);
  const samples = found.length ? found : text ? fromText(text) : [];
  return samples
    .filter((s) => s.input.length <= LIMITS.inputChars && s.expected.length <= LIMITS.inputChars)
    .slice(0, LIMITS.tests);
}
