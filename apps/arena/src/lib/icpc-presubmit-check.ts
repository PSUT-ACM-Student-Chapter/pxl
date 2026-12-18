export type IcpcSubmitLang = "cpp" | "java" | "python";

export type PreSubmitIssue = {
  code:
    | "empty"
    | "duplicate"
    | "lang_mismatch"
    | "java_package"
    | "java_missing_class";
  severity: "block" | "warn";
  message: string;
};

export type PreSubmitCheckInput = {
  language: IcpcSubmitLang;
  code: string;
  lastSubmittedCode?: string | null;
  lastSubmittedLang?: IcpcSubmitLang | null;
};

function stripCStyleComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, "");
}

function stripPythonComments(src: string): string {
  return src.replace(/#(?!\s*include\b)[^\n]*/g, "");
}

/**
 * Pure 0ms client-side pre-submit sanity check.
 * Blocks only empty submissions; surfaces non-blocking warnings (with a 1-click "Submit anyway"
 * override in the UI) for obvious language mismatches, Java `package` directives, or duplicate code.
 */
export function checkIcpcSubmissionSanity(input: PreSubmitCheckInput): PreSubmitIssue[] {
  const { language, code, lastSubmittedCode, lastSubmittedLang } = input;
  const trimmed = code.trim();
  if (!trimmed) {
    return [{ code: "empty", severity: "block", message: "Your solution is empty — add code before submitting." }];
  }

  const issues: PreSubmitIssue[] = [];

  if (
    lastSubmittedCode !== undefined &&
    lastSubmittedCode !== null &&
    lastSubmittedCode === code &&
    (!lastSubmittedLang || lastSubmittedLang === language)
  ) {
    issues.push({
      code: "duplicate",
      severity: "warn",
      message: "This code is identical to your previous submission on this problem.",
    });
  }

  const scan = language === "python" ? stripPythonComments(code) : stripCStyleComments(code);
  const hasCppInclude = /^\s*#\s*include\s*[<"]/m.test(scan);
  const hasCppUsingStd = /^\s*using\s+namespace\s+std\s*;/m.test(scan);
  const hasCppMain = /(?:^|[^\w])(?:int|signed)\s+main\s*\(/m.test(scan);
  const hasCppMarkers = hasCppInclude || hasCppUsingStd || hasCppMain;
  const hasJavaPublicMain = /\bpublic\s+static\s+void\s+main\s*\(/.test(scan);
  const hasJavaPackage = /^\s*package\s+[A-Za-z_][A-Za-z0-9_.]*\s*;/m.test(scan);
  const hasJavaClass = /\bclass\s+[A-Za-z_][A-Za-z0-9_]*\b/.test(scan);
  const hasPythonDef = /^\s*def\s+[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)\s*(?:->[^:\n]*)?:/m.test(scan);
  const hasPythonImport = /^\s*(?:from\s+\S+\s+import\s+|import\s+(?:sys|math|collections|heapq|bisect|itertools))\b/m.test(scan);

  if (language === "python") {
    if (hasCppMarkers) {
      issues.push({
        code: "lang_mismatch",
        severity: "warn",
        message: "This looks like C++ code (`#include` / `int main`), but Python is selected.",
      });
    } else if (hasJavaPublicMain) {
      issues.push({
        code: "lang_mismatch",
        severity: "warn",
        message: "This looks like Java code (`public static void main`), but Python is selected.",
      });
    }
  } else if (language === "cpp") {
    if (!hasCppMarkers && (hasPythonDef || hasPythonImport)) {
      issues.push({
        code: "lang_mismatch",
        severity: "warn",
        message: "This looks like Python code, but C++ is selected.",
      });
    } else if (hasJavaPublicMain && !hasCppMarkers) {
      issues.push({
        code: "lang_mismatch",
        severity: "warn",
        message: "This looks like Java code (`public static void main`), but C++ is selected.",
      });
    }
  } else if (language === "java") {
    let hasLangMismatch = false;
    if (hasCppMarkers) {
      hasLangMismatch = true;
      issues.push({
        code: "lang_mismatch",
        severity: "warn",
        message: "This looks like C++ code (`#include` / `int main`), but Java is selected.",
      });
    } else if (!hasJavaClass && (hasPythonDef || hasPythonImport)) {
      hasLangMismatch = true;
      issues.push({
        code: "lang_mismatch",
        severity: "warn",
        message: "This looks like Python code, but Java is selected.",
      });
    }
    if (hasJavaPackage) {
      issues.push({
        code: "java_package",
        severity: "warn",
        message: "Remove the `package ...;` line — DOMjudge compiles Java files in the default package.",
      });
    }
    if (!hasJavaClass && !hasLangMismatch) {
      issues.push({
        code: "java_missing_class",
        severity: "warn",
        message: "No `class` declaration found — Java submissions need a class with `public static void main`.",
      });
    }
  }

  return issues;
}
