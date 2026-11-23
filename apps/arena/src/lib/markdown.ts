// Pure, zero-dependency Markdown parser for lecture notes and hints.
// Produces safe AST blocks/inlines (no raw HTML; links checked via safeUrl).

import { safeUrl } from "./track-input";

export type InlineNode =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; text: string }
  | { type: "em"; text: string }
  | { type: "link"; label: string; url: string };

export type MdBlock =
  | { type: "heading"; level: 1 | 2 | 3; inlines: InlineNode[] }
  | { type: "paragraph"; inlines: InlineNode[] }
  | { type: "code"; lang: string; code: string }
  | { type: "list"; ordered: boolean; items: InlineNode[][] }
  | { type: "quote"; lines: InlineNode[][] }
  | { type: "hr" };

const INLINE_RE = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*/g;

/** Parse inline formatting: `code`, [label](url), **bold**, *italic*. */
export function parseInlines(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) nodes.push({ type: "text", text: text.slice(last, idx) });
    if (m[1] !== undefined) {
      nodes.push({ type: "code", text: m[1] });
    } else if (m[2] !== undefined && m[3] !== undefined) {
      const url = safeUrl(m[3]);
      if (url) nodes.push({ type: "link", label: m[2], url });
      else nodes.push({ type: "text", text: m[0] });
    } else if (m[4] !== undefined) {
      nodes.push({ type: "strong", text: m[4] });
    } else if (m[5] !== undefined) {
      nodes.push({ type: "em", text: m[5] });
    }
    last = idx + m[0].length;
  }
  if (last < text.length) nodes.push({ type: "text", text: text.slice(last) });
  return nodes;
}

/** Parse a subset of Markdown into structured blocks. */
export function parseMarkdown(source: string): MdBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = /^```([a-zA-Z0-9_+-]*)\s*$/.exec(line.trim());
    if (fence) {
      const lang = fence[1].toLowerCase();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing ```
      blocks.push({ type: "code", lang, code: buf.join("\n") });
      continue;
    }

    // Horizontal rule
    if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Heading (# .. ###)
    const heading = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3, inlines: parseInlines(heading[2].trim()) });
      i++;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line.trim())) {
      const qLines: InlineNode[][] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        qLines.push(parseInlines(lines[i].trim().replace(/^>\s?/, "")));
        i++;
      }
      blocks.push({ type: "quote", lines: qLines });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(line.trim())) {
      const items: InlineNode[][] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(parseInlines(lines[i].trim().replace(/^[-*+]\s+/, "")));
        i++;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(line.trim())) {
      const items: InlineNode[][] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(parseInlines(lines[i].trim().replace(/^\d+[.)]\s+/, "")));
        i++;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^>\s?/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim()) &&
      !/^(\s*[-*_]\s*){3,}$/.test(lines[i])
    ) {
      pLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: "paragraph", inlines: parseInlines(pLines.join("\n")) });
  }

  return blocks;
}
