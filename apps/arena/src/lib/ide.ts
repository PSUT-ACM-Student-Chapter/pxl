// PXL IDE: languages, starter code and result shapes. Shared by the editor
// (browser) and the runner (server), so nothing here is server-only.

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

export type Verdict = "ok" | "runtime-error" | "time-limit" | "compile-error" | "wrong-answer" | "accepted";

export type RunOutput = { stdout: string; stderr: string; exitCode: number; ms: number; verdict: Verdict; truncated: boolean };
export type RunResult =
  | { ok: true; compile: string; runs: (RunOutput & { expected?: string })[] }
  | { ok: false; error: string; compile?: string };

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
