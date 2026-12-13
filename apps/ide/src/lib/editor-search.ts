// Pure search & replace engine shared by the in-editor Find & Replace bar
// and the workspace-wide Search tab in FileExplorer.

import type { Language } from "./ide";

export type SearchOptions = {
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
  /** Match across flexible whitespace (e.g. "for (int i = 0)" matches "for(int i=0)" and multi-line). */
  ignoreWhitespace: boolean;
};

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
  ignoreWhitespace: false,
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Turn a literal query into a regex pattern that ignores formatting whitespace:
 * - adjacent word tokens require at least one whitespace (`\s+`) so "int x" never matches "intx"
 * - around punctuation/operators, whitespace is optional (`\s*`) so "for (int i = 0)" matches "for(int i=0)"
 */
function buildIgnoreWhitespacePattern(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) return "";
  const parts = trimmed.match(/\w+|[^\w\s]/g);
  if (!parts || parts.length === 0) return "";
  let pattern = escapeRegExp(parts[0]);
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i - 1];
    const cur = parts[i];
    const sep = /\w$/.test(prev) && /^\w/.test(cur) ? "\\s+" : "\\s*";
    pattern += sep + escapeRegExp(cur);
  }
  return pattern;
}

/**
 * Build a global RegExp for the given query and options.
 * Returns `{ regex: null, error: null }` for an empty query, or `{ regex: null, error }` for invalid regex syntax.
 */
export function buildSearchRegex(
  query: string,
  opts: SearchOptions,
): { regex: RegExp | null; pattern: string; error: string | null } {
  if (!query) return { regex: null, pattern: "", error: null };

  let pattern: string;
  if (opts.regexp) {
    pattern = query;
  } else if (opts.ignoreWhitespace) {
    pattern = buildIgnoreWhitespacePattern(query);
    if (!pattern) return { regex: null, pattern: "", error: null };
  } else {
    pattern = escapeRegExp(query);
  }

  if (opts.wholeWord) {
    const trimmed = opts.ignoreWhitespace ? query.trim() : query;
    const prefix = opts.regexp || /^\w/.test(trimmed) ? "\\b" : "";
    const suffix = opts.regexp || /\w$/.test(trimmed) ? "\\b" : "";
    if (prefix || suffix) {
      pattern = `${prefix}(?:${pattern})${suffix}`;
    }
  }

  const flags = opts.caseSensitive ? "gm" : "gim";
  try {
    return { regex: new RegExp(pattern, flags), pattern, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid regular expression";
    return { regex: null, pattern: "", error: message };
  }
}

export type TextMatch = {
  from: number;
  to: number;
};

export type ReplaceChange = {
  from: number;
  to: number;
  insert: string;
};

/** Find all non-overlapping matches in `text` (capped to avoid freezing on pathological regexes). */
export function findAllMatches(text: string, regex: RegExp, maxMatches = 10_000): TextMatch[] {
  const re = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  const out: TextMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const from = m.index;
    const to = from + m[0].length;
    out.push({ from, to });
    if (out.length >= maxMatches) break;
    if (m[0].length === 0) {
      re.lastIndex = from + 1;
      if (re.lastIndex > text.length) break;
    }
  }
  return out;
}

/**
 * Compute bounded, single-pass replacement ranges for `query` in `text`.
 * In literal mode (non-regexp), `$` in `replacement` is treated literally.
 */
export function computeReplaceChanges(
  text: string,
  query: string,
  replacement: string,
  opts: SearchOptions,
  maxReplacements = 20_000,
): { changes: ReplaceChange[]; error: string | null } {
  const { regex, error } = buildSearchRegex(query, opts);
  if (error || !regex) return { changes: [], error };

  const re = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  const changes: ReplaceChange[] = [];
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    const from = m.index;
    const to = from + m[0].length;
    let insert = replacement;
    if (opts.regexp) {
      const match = m[0];
      const groups = m.slice(1);
      insert = replacement.replace(/\$(?:\$|&|(\d+))/g, (tok, digits: string | undefined) => {
        if (tok === "$$") return "$";
        if (tok === "$&") return match;
        if (digits) {
          // Match CodeMirror/JS semantics: try longest valid group index prefix.
          for (let len = digits.length; len > 0; len--) {
            const idx = Number(digits.slice(0, len)) - 1;
            if (idx >= 0 && idx < groups.length) {
              return (groups[idx] ?? "") + digits.slice(len);
            }
          }
        }
        return tok;
      });
    }
    changes.push({ from, to, insert });
    if (changes.length >= maxReplacements) break;
    if (m[0].length === 0) {
      re.lastIndex = from + 1;
      if (re.lastIndex > text.length) break;
    }
  }

  return { changes, error: null };
}

/**
 * Replace all matches of `query` in `text` with `replacement`.
 * In literal mode (non-regexp), `$` in `replacement` is treated literally.
 */
export function replaceAllInText(
  text: string,
  query: string,
  replacement: string,
  opts: SearchOptions,
  maxReplacements = 20_000,
): { next: string; count: number; error: string | null } {
  const { changes, error } = computeReplaceChanges(text, query, replacement, opts, maxReplacements);
  if (error || changes.length === 0) return { next: text, count: 0, error };

  const parts: string[] = [];
  let lastIndex = 0;
  for (const c of changes) {
    parts.push(text.slice(lastIndex, c.from), c.insert);
    lastIndex = c.to;
  }
  parts.push(text.slice(lastIndex));
  return { next: parts.join(""), count: changes.length, error: null };
}

export type WorkspaceFileMatch = {
  /** 1-based line number of the match start. */
  line: number;
  /** 1-based column of the match start on `line`. */
  col: number;
  /** Full text of `line`. */
  lineText: string;
  /** 0-based start offset of the match within `lineText`. */
  highlightStart: number;
  /** 0-based end offset of the match within `lineText` (clamped to end of line for multi-line matches). */
  highlightEnd: number;
  /** True when the match spans multiple lines. */
  multiLine: boolean;
};

export type WorkspaceFileResult = {
  fileId: string;
  fileName: string;
  folder?: string;
  language: Language;
  matches: WorkspaceFileMatch[];
  totalInFile: number;
};

export type SearchableFile = {
  id: string;
  name: string;
  folder?: string;
  language: Language;
  code: string;
};

/** Search across all workspace files, returning grouped per-file match snippets. */
export function searchWorkspaceFiles(
  files: SearchableFile[],
  query: string,
  opts: SearchOptions,
  maxMatchesPerFile = 100,
): { results: WorkspaceFileResult[]; totalMatches: number; error: string | null } {
  const { regex, error } = buildSearchRegex(query, opts);
  if (error || !regex) return { results: [], totalMatches: 0, error };

  const results: WorkspaceFileResult[] = [];
  let totalMatches = 0;

  for (const f of files) {
    const raw = findAllMatches(f.code, regex, 2_000);
    if (raw.length === 0) continue;

    // Build line-start index table for fast offset -> (line, col) lookup.
    const lineStarts: number[] = [0];
    for (let i = 0; i < f.code.length; i++) {
      if (f.code.charCodeAt(i) === 10) lineStarts.push(i + 1);
    }

    const lineAtOffset = (offset: number): number => {
      let lo = 0;
      let hi = lineStarts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (lineStarts[mid] <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };

    const matches: WorkspaceFileMatch[] = [];
    const limit = Math.min(raw.length, maxMatchesPerFile);
    for (let i = 0; i < limit; i++) {
      const { from, to } = raw[i];
      const lineIdx = lineAtOffset(from);
      const lineStart = lineStarts[lineIdx];
      const lineEnd = lineIdx + 1 < lineStarts.length ? lineStarts[lineIdx + 1] - 1 : f.code.length;
      const lineText = f.code.slice(lineStart, lineEnd).replace(/\r$/, "");
      const highlightStart = from - lineStart;
      const multiLine = to > lineEnd;
      const highlightEnd = Math.min(lineText.length, multiLine ? lineText.length : to - lineStart);
      matches.push({
        line: lineIdx + 1,
        col: highlightStart + 1,
        lineText,
        highlightStart,
        highlightEnd,
        multiLine,
      });
    }

    totalMatches += raw.length;
    results.push({
      fileId: f.id,
      fileName: f.name || "untitled",
      folder: f.folder,
      language: f.language,
      matches,
      totalInFile: raw.length,
    });
  }

  return { results, totalMatches, error: null };
}
