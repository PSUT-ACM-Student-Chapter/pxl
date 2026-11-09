import type { Language, RunResult } from "./ide";

// Turn compiler and runtime messages into per-line problems, so the editor can
// underline them and the PROBLEMS list can jump to them. Understands g++,
// javac, Python tracebacks and Java stack traces; anything else stays in the
// raw Compiler / stderr boxes only.

export type Diagnostic = { line: number; col: number | null; severity: "error" | "warning"; message: string };

function gcc(log: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const m of log.matchAll(/^(?:.*\/)?main\.cpp:(\d+):(\d+): (fatal error|error|warning): (.*)$/gm)) {
    out.push({ line: Number(m[1]), col: Number(m[2]), severity: m[3] === "warning" ? "warning" : "error", message: m[4].trim() });
  }
  return out;
}

function javac(log: string): Diagnostic[] {
  const lines = log.split("\n");
  const out: Diagnostic[] = [];
  lines.forEach((l, i) => {
    const m = /^(?:.*\/)?\w+\.java:(\d+): (error|warning): (.*)$/.exec(l);
    if (!m) return;
    // javac prints the source line, then a caret under the column, then details like "symbol: variable x".
    const caret = lines[i + 2]?.indexOf("^") ?? -1;
    const details = [];
    for (let j = i + 3; j < lines.length && /^\s+(symbol|location|required|found|reason)\b/.test(lines[j]); j++) details.push(lines[j].trim());
    out.push({ line: Number(m[1]), col: caret >= 0 ? caret + 1 : null, severity: m[2] === "warning" ? "warning" : "error", message: [m[3].trim(), ...details].join(" · ") });
  });
  return out;
}

function python(stderr: string): Diagnostic[] {
  const frames = [...stderr.matchAll(/File "(?:.*\/)?main\.py", line (\d+)/g)];
  if (!frames.length) return [];
  const last = stderr.trim().split("\n").pop()!.trim();
  return [{ line: Number(frames[frames.length - 1][1]), col: null, severity: "error", message: last }];
}

function javaRuntime(stderr: string): Diagnostic[] {
  const at = /\(\w+\.java:(\d+)\)/.exec(stderr);
  const what = /^Exception in thread "[^"]*" (.*)$/m.exec(stderr) ?? /^(\S*(?:Exception|Error)\b.*)$/m.exec(stderr);
  return at ? [{ line: Number(at[1]), col: null, severity: "error", message: (what?.[1] ?? "Exception").trim() }] : [];
}

/** The problems in a run's compiler output, and in the first runtime error's stderr. */
export function parseDiagnostics(language: Language, result: RunResult): Diagnostic[] {
  if (!result.ok) return [];
  const crashed = result.runs.find((r) => r.verdict === "runtime-error")?.stderr ?? "";
  if (language === "cpp") return gcc(result.compile);
  if (language === "java") return [...javac(result.compile), ...javaRuntime(crashed)];
  return python(crashed);
}
