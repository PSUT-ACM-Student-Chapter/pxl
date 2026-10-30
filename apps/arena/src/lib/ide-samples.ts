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

// ---------------------------------------------------------------------------
// One-click import, the way cph and Competitive Companion do it: the member's
// own browser reads the problem page and hands the samples over. Here the
// reader is the PXL ⇩ bookmark (no extension to install) and the receiver is
// the IDE tab, which opened the problem and gets a postMessage back. If the
// bookmark is clicked on a page the IDE didn't open, it brings the samples to
// /ide/open in the page's URL fragment (never sent to a server).
// ---------------------------------------------------------------------------

/** The message the bookmark sends; `#pxl-samples=` carries the same JSON. */
export type SamplesMessage = { pxl: "samples"; url: string; tests: { input: string; expected: string }[] };
export const SAMPLES_HASH = "#pxl-samples=";
/** Added to the problem link the IDE opens, so the bookmark knows to answer the IDE tab. */
export const IMPORT_MARK = "#pxl-import";

/** Codeforces and its mirrors (m1., mirror. …): the only pages samples are taken from. */
export const isCodeforces = (origin: string) => /^https:\/\/([a-z0-9-]+\.)?codeforces\.com$/i.test(origin);

/** "1754-A" from a Codeforces problem link (problemset, contest or gym), or null. */
export function problemKeyFromUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!isCodeforces(u.origin)) return null;
  const m = u.pathname.match(/^\/(?:problemset\/problem\/(\d+)\/([A-Z]\d?)|(?:contest|gym)\/(\d+)\/problem\/([A-Z]\d?))\/?$/i);
  return m ? `${m[1] ?? m[3]}-${(m[2] ?? m[4]).toUpperCase()}` : null;
}

/** What the bookmark sent, checked and tidied like pasted samples; null if it isn't a samples message. */
export function readSamplesMessage(data: unknown): { problemKey: string | null; tests: Sample[] } | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Partial<SamplesMessage>;
  if (d.pxl !== "samples" || typeof d.url !== "string" || !Array.isArray(d.tests)) return null;
  const tests = d.tests
    .filter((t): t is Sample => !!t && typeof t.input === "string" && typeof t.expected === "string")
    .map((t) => ({ input: tidy(t.input), expected: tidy(t.expected) }))
    .filter((t) => (t.input || t.expected) && t.input.length <= LIMITS.inputChars && t.expected.length <= LIMITS.inputChars)
    .slice(0, LIMITS.tests);
  return { problemKey: problemKeyFromUrl(d.url), tests };
}

/**
 * The PXL ⇩ bookmark for this Arena. On a Codeforces problem it reads each
 * sample's <pre> (innerText keeps the line breaks in old and new markup) and
 * sends them to the IDE tab that opened it, or opens the problem in PXL IDE.
 */
export function bookmarklet(arena: string) {
  const js = `(()=>{const A=${JSON.stringify(arena)};const q=c=>[...document.querySelectorAll('.sample-test .'+c+' pre')].map(p=>p.innerText);const i=q('input'),o=q('output');if(!i.length){alert('PXL: no sample tests here. Open a Codeforces problem first.');return}const m={pxl:'samples',url:location.href,tests:i.map((x,k)=>({input:x,expected:o[k]||''}))};if(location.hash==='${IMPORT_MARK}'&&window.opener){window.opener.postMessage(m,A);window.close();return}location.href=A+'/ide/open?from='+encodeURIComponent(location.href.split('#')[0])+'${SAMPLES_HASH}'+encodeURIComponent(JSON.stringify(m))})()`;
  return `javascript:${encodeURIComponent(js)}`;
}
