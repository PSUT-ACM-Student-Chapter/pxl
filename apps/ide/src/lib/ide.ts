// Languages, starter code, limits and result shapes, the same as PXL Arena's
// IDE (src/lib/ide.ts there), whose runner this site uses. Keep the two in step.

export const LANGUAGES = {
  cpp: { label: "C++ 20 (g++)", file: "main.cpp" },
  java: { label: "Java 21", file: "Main.java" },
  python: { label: "Python 3", file: "main.py" },
} as const;
export type Language = keyof typeof LANGUAGES;
export const isLanguage = (v: unknown): v is Language => typeof v === "string" && v in LANGUAGES;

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
};

/**
 * The public online IDE (ide.psutacm.com, no login): per-visitor limits and a
 * site-wide daily cap, counted apart from members' runs so the Arena's own
 * IDE keeps working whatever happens there.
 */
export const PUBLIC_LIMITS = {
  runsPerHour: 30,
  runsPerDay: 150,
  /** All public visitors together, per day (Amman time). */
  sitePerDay: 2000,
  tests: 5,
};

export type Verdict = "ok" | "runtime-error" | "time-limit" | "compile-error" | "wrong-answer" | "accepted";

export type RunOutput = { stdout: string; stderr: string; exitCode: number; ms: number; verdict: Verdict; truncated: boolean };
export type RunResult =
  | { ok: true; compile: string; runs: (RunOutput & { expected?: string })[] }
  | { ok: false; error: string; compile?: string };

/** Output split into lines the way judges compare them: no \r, no trailing spaces, no blank lines at the end. */
export function judgeLines(s: string) {
  const lines = s.replace(/\r\n/g, "\n").split("\n").map((l) => l.trimEnd());
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export type LineDiff = {
  /** 1-based number of the first line that differs. */
  line: number;
  /** 1-based column where that line first differs (null when one side has no such line). */
  col: number | null;
  expected: string | null;
  got: string | null;
  /** Every differing line number (1-based), for highlighting. */
  bad: number[];
  expectedLines: string[];
  gotLines: string[];
};

/** Where the output first goes wrong (null if it matches, judged like sameOutput). */
export function firstDiff(expected: string, got: string): LineDiff | null {
  const e = judgeLines(expected);
  const g = judgeLines(got);
  const bad: number[] = [];
  for (let i = 0; i < Math.max(e.length, g.length); i++) if (e[i] !== g[i]) bad.push(i + 1);
  if (!bad.length) return null;
  const i = bad[0] - 1;
  const a = e[i] ?? null;
  const b = g[i] ?? null;
  let col: number | null = null;
  if (a !== null && b !== null) {
    col = 0;
    while (col < a.length && col < b.length && a[col] === b[col]) col++;
    col++;
  }
  return { line: bad[0], col, expected: a, got: b, bad, expectedLines: e, gotLines: g };
}

/** Compare outputs the way judges usually do: ignore trailing spaces and blank lines at the end. */
export function sameOutput(a: string, b: string) {
  const norm = (s: string) =>
    s
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((l) => l.trimEnd())
      .join("\n")
      .trimEnd();
  return norm(a) === norm(b);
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
 * problemset and contest links (any codeforces.com mirror), with or without
 * https://, and a bare "1754A" too.
 */
export function problemFromLink(link: string) {
  const s = link.trim();
  const url =
    /codeforces\.com\/(?:problemset\/problem|contest)\/(\d{1,6})\/(?:problem\/)?([A-Za-z]\d?)\b/i.exec(s) ?? /^(\d{1,6})\s*-?\s*([A-Za-z]\d?)$/.exec(s);
  return url ? `${url[1]}-${url[2].toUpperCase()}` : null;
}
