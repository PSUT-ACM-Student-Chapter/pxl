// PXL IDE: languages, starter code, limits, runner wire shapes, output comparison,
// and pure stopwatch helpers shared between PXL Arena (server) and PXL IDE (browser).
// Strictly zero dependencies — nothing here is server-only or DOM-only.

import type { IdeProblemSource } from "./problem";

export const LANGUAGES = {
  cpp: { label: "C++ 20 (g++)", file: "main.cpp" },
  java: { label: "Java 21", file: "Main.java" },
  python: { label: "Python 3", file: "main.py" },
} as const;
export const LANGUAGE_IDS = ["cpp", "java", "python"] as const;
export type Language = keyof typeof LANGUAGES;
export const isLanguage = (v: unknown): v is Language => typeof v === "string" && Object.hasOwn(LANGUAGES, v);

/** Guess the language from an uploaded filename's extension (or null for plain text / unknown). */
export function languageFromName(name: string): Language | null {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "cpp" || ext === "cc" || ext === "cxx" || ext === "hpp" || ext === "h" || ext === "c") return "cpp";
  if (ext === "java") return "java";
  if (ext === "py") return "python";
  return null;
}

/**
 * Inspect a file name for an extension (e.g. "bfs.py", "Main.java", "sol.cpp").
 * Recognized extensions return their language and base name; unrecognized ones
 * (like ".js" or ".rs") return { ok: false, ext } so callers can reject them.
 * Names with no extension, spaces after a dot ("1. Two Sum"), or numeric
 * suffixes ("Div.2", "v1.0") pass through as plain titles.
 */
export function parseFileName(
  raw: string,
  opts?: { requireFile?: boolean },
): { ok: true; base: string; language: Language | null } | { ok: false; ext: string } {
  const trimmed = raw.trim();
  const dot = trimmed.lastIndexOf(".");
  if (opts?.requireFile && dot === 0 && trimmed.length > 1) {
    return { ok: false, ext: trimmed.slice(1).toLowerCase() };
  }
  if (dot > 0 && dot < trimmed.length - 1 && !/\s/.test(trimmed[dot - 1])) {
    const ext = trimmed.slice(dot + 1);
    if (/^[a-z][a-z0-9]{0,5}$/i.test(ext)) {
      const language = languageFromName(trimmed);
      if (!language) return { ok: false, ext: ext.toLowerCase() };
      return { ok: true, base: trimmed.slice(0, dot).trim() || "main", language };
    }
  }
  return { ok: true, base: trimmed, language: null };
}

export const TEMPLATES: Record<Language, string> = {
  cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int t = 1;
    // cin >> t;
    while (t--) {

    }
    return 0;
}
`,
  java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        PrintWriter out = new PrintWriter(new BufferedWriter(new OutputStreamWriter(System.out)));

        out.flush();
    }
}
`,
  python: `import sys
input = sys.stdin.readline

def main():
    pass

main()
`,
};

export const LIMITS = {
  /** Seconds a program may run per input. */
  runSeconds: 5,
  compileSeconds: 20,
  /** Characters of output kept per run (the rest is cut). */
  outputChars: 64_000,
  codeChars: 100_000,
  inputChars: 1_000_000,
  tests: 20,
  runsPerHour: 60,
  runsPerDay: 300,
  /** The public IDE's runs an hour per network: only stops scripts, since a whole lab shares one address. */
  publicRunsPerHour: 400,
};

export type Verdict = "ok" | "runtime-error" | "time-limit" | "compile-error" | "wrong-answer" | "accepted";

export type PublicRunInput = {
  input: string;
  expected?: string;
};

export type PublicRunRequest = {
  language: Language;
  code: string;
  inputs: PublicRunInput[];
  /** Optional problem identifier from Arena launch context (e.g. "1950-C"); additive across rolling deploys. */
  problemKey?: string;
  /** Optional Arena origin surface (e.g. "hiit", "gitgud", "training"); additive across rolling deploys. */
  problemSource?: IdeProblemSource;
};

export type RunOutput = {
  stdout: string;
  stderr: string;
  exitCode: number;
  ms: number;
  verdict: Verdict;
  truncated: boolean;
};

export type RunResult =
  | { ok: true; compile: string; runs: (RunOutput & { expected?: string })[] }
  | { ok: false; error: string; compile?: string; retryAfterSec?: number };

/** Output split into lines the way judges compare them: no \r, no trailing spaces, no blank lines at the end. */
export function judgeLines(s: string) {
  const lines = s.replace(/\r\n/g, "\n").split("\n").map((l) => l.trimEnd());
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export type CompareOptions = {
  /** Ignore uppercase/lowercase differences (e.g. "YES" vs "yes"). */
  ignoreCase?: boolean;
  /** Compare token-by-token, ignoring spaces, tabs, and line breaks. */
  ignoreWhitespace?: boolean;
  /** Treat numeric tokens within this absolute/relative tolerance as equal (e.g. 1e-6). */
  floatTolerance?: number;
};

const FLOAT_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function tokensEqual(a: string, b: string, opts?: CompareOptions): boolean {
  if (opts?.ignoreCase ? a.toLowerCase() === b.toLowerCase() : a === b) return true;
  const tol = opts?.floatTolerance;
  if (tol && tol > 0 && FLOAT_RE.test(a) && FLOAT_RE.test(b)) {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      return Math.abs(na - nb) <= tol * Math.max(1, Math.abs(na), Math.abs(nb));
    }
  }
  return false;
}

function linesEqual(a: string, b: string, opts?: CompareOptions): boolean {
  const tol = opts?.floatTolerance;
  if (!tol || tol <= 0) {
    return opts?.ignoreCase ? a.toLowerCase() === b.toLowerCase() : a === b;
  }
  const segA = a.match(/\S+|\s+/g) ?? [];
  const segB = b.match(/\S+|\s+/g) ?? [];
  if (segA.length !== segB.length) return false;
  for (let i = 0; i < segA.length; i++) {
    const sa = segA[i];
    const sb = segB[i];
    if (/^\s/.test(sa) || /^\s/.test(sb)) {
      if (sa !== sb) return false;
    } else if (!tokensEqual(sa, sb, opts)) {
      return false;
    }
  }
  return true;
}

function firstDiffCol(a: string, b: string, opts?: CompareOptions): number {
  const tol = opts?.floatTolerance;
  if (tol && tol > 0 && !opts?.ignoreWhitespace) {
    const segA = a.match(/\S+|\s+/g) ?? [];
    const segB = b.match(/\S+|\s+/g) ?? [];
    let offset = 0;
    const len = Math.min(segA.length, segB.length);
    for (let i = 0; i < len; i++) {
      const sa = segA[i];
      const sb = segB[i];
      const same = /^\s/.test(sa) || /^\s/.test(sb) ? sa === sb : tokensEqual(sa, sb, opts);
      if (!same) return offset + 1;
      offset += sb.length;
    }
    return offset + 1;
  }
  const ca = opts?.ignoreCase ? a.toLowerCase() : a;
  const cb = opts?.ignoreCase ? b.toLowerCase() : b;
  let col = 0;
  while (col < ca.length && col < cb.length && ca[col] === cb[col]) col++;
  return col + 1;
}

export type LineDiff = {
  /** Whether the diff was computed line-by-line or token-by-token (ignoreWhitespace). */
  mode?: "line" | "token";
  /** 1-based number of the first line (or token) that differs. */
  line: number;
  /** 1-based column where that line/token first differs (null when one side has no such line/token). */
  col: number | null;
  expected: string | null;
  got: string | null;
  /** Every differing line (or token) number (1-based), for highlighting. */
  bad: number[];
  expectedLines: string[];
  gotLines: string[];
};

/** Where the output first goes wrong (null if it matches, judged like sameOutput). */
export function firstDiff(expected: string, got: string, opts?: CompareOptions): LineDiff | null {
  if (opts?.ignoreWhitespace) {
    const e = expected.trim() ? expected.trim().split(/\s+/) : [];
    const g = got.trim() ? got.trim().split(/\s+/) : [];
    const bad: number[] = [];
    for (let i = 0; i < Math.max(e.length, g.length); i++) {
      if (e[i] === undefined || g[i] === undefined || !tokensEqual(e[i], g[i], opts)) bad.push(i + 1);
    }
    if (!bad.length) return null;
    const i = bad[0] - 1;
    const a = e[i] ?? null;
    const b = g[i] ?? null;
    const col = a !== null && b !== null ? firstDiffCol(a, b, opts) : null;
    return { mode: "token", line: bad[0], col, expected: a, got: b, bad, expectedLines: e, gotLines: g };
  }

  const e = judgeLines(expected);
  const g = judgeLines(got);
  const bad: number[] = [];
  for (let i = 0; i < Math.max(e.length, g.length); i++) {
    if (e[i] === undefined || g[i] === undefined || !linesEqual(e[i], g[i], opts)) bad.push(i + 1);
  }
  if (!bad.length) return null;
  const i = bad[0] - 1;
  const a = e[i] ?? null;
  const b = g[i] ?? null;
  const col = a !== null && b !== null ? firstDiffCol(a, b, opts) : null;
  return { mode: "line", line: bad[0], col, expected: a, got: b, bad, expectedLines: e, gotLines: g };
}

/** Compare outputs the way judges usually do (or with relaxed CompareOptions). */
export function sameOutput(a: string, b: string, opts?: CompareOptions) {
  return firstDiff(a, b, opts) === null;
}

/**
 * The name for downloading a file. C++ and Python are named after the file's
 * title; Java must be named after its public class, or it won't compile.
 */
export function downloadName(title: string, language: Language, code: string) {
  if (language === "java") return `${/\bpublic\s+(?:final\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(code)?.[1] ?? "Main"}.java`;
  const base = title
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, " ")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 60);
  return `${base || "main"}.${language === "cpp" ? "cpp" : "py"}`;
}

/**
 * The problem key (`1754-A`) in a Codeforces problem link, or null. Accepts
 * problemset, contest and gym links (any codeforces.com mirror), with or without
 * https://, bare IDs ("1754A", "1754-A", "1754/A", "1754 A"), and the
 * `"Name | <link or ID>"` format used across the platform.
 */
export function problemFromLink(link: string) {
  const trimmed = link.trim();
  const bar = trimmed.lastIndexOf("|");
  const s = bar >= 0 ? trimmed.slice(bar + 1).trim() : trimmed;
  const url =
    /^(?:https?:\/\/)?(?:[\w-]+\.)?codeforces\.com\/(?:problemset\/problem|contest|gym)\/(\d{1,6})(?:\/problem)?\/([A-Za-z]\d?)(?:[/?#].*)?$/i.exec(s) ??
    /^(\d{1,6})\s*[-/ ]?\s*([A-Za-z]\d?)$/.exec(s);
  return url ? `${url[1]}-${url[2].toUpperCase()}` : null;
}

// The IDE's ⏱ timer: today's time on a file, kept in browser storage (or synced via cloud workspace).
export type TimerState = { ms: number; since: number | null };

/** The timer's localStorage key for a file on an Amman day: "ide-timer:<file>:2026-11-20". */
export const timerKey = (fileId: string, now: number) =>
  `ide-timer:${fileId}:${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman" }).format(now)}`;

/** The time on the timer at `now`: the stopped total plus the running stretch. */
export const timerTotal = (t: TimerState, now: number) => t.ms + (t.since === null ? 0 : now - t.since);

/** Start a stopped timer at `now`, or stop a running one. */
export const toggleTimer = (t: TimerState, now: number): TimerState =>
  t.since === null ? { ms: t.ms, since: now } : { ms: timerTotal(t, now), since: null };

/** A stored timer, or a stopped empty one when it's missing or broken (localStorage can hold anything). */
export function readTimer(raw: string | null): TimerState {
  try {
    const t = JSON.parse(raw ?? "null");
    if (Number.isFinite(t?.ms) && t.ms >= 0 && (t.since === null || Number.isFinite(t.since))) return { ms: t.ms, since: t.since };
  } catch {
    // Broken JSON: start over.
  }
  return { ms: 0, since: null };
}

/**
 * The timer to show for a file at `now` (`read` gets a stored value): today's,
 * or yesterday's while it still runs, since a stretch past midnight counts on
 * the day it started (and a reload after midnight must still find it).
 */
export function currentTimer(fileId: string, now: number, read: (key: string) => string | null) {
  const key = timerKey(fileId, now);
  const t = readTimer(read(key));
  if (t.ms || t.since !== null) return { key, t };
  const before = timerKey(fileId, now - 86_400_000);
  const y = readTimer(read(before));
  return y.since !== null ? { key: before, t: y } : { key, t };
}
