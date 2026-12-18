// Pure 0ms pre-submit sanity checker for PXL IDE ICPC submissions.
// Catches empty submissions, accidental language mismatches, Java DOMjudge pitfalls,
// and byte-for-byte duplicate re-submissions before touching the runner or judge.

import type { Language } from "./ide";

export type PreSubmitIssueKind =
  | "empty_code"
  | "language_mismatch"
  | "java_package"
  | "java_missing_class"
  | "duplicate_submission";

export type PreSubmitIssue = {
  kind: PreSubmitIssueKind;
  severity: "block" | "warn";
  title: string;
  detail: string;
};

export type PreSubmitCheckInput = {
  language: Language;
  code: string;
  lastSubmittedCode?: string | null;
  lastSubmittedCodeHash?: string | null;
  lastSubmittedLanguage?: Language | null;
};

export type PreSubmitCheckResult = {
  ok: boolean;
  blocked: boolean;
  isDuplicate: boolean;
  issues: PreSubmitIssue[];
};

/** Compact deterministic content fingerprint for duplicate detection without persisting plaintext code. */
export function computeCodeFingerprint(src: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < src.length; i++) {
    const ch = src.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i & 0xff) << 1);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${src.length}:${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

/** Remove C/C++/Java line and block comments while keeping line structure intact. */
function stripCStyleComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, "");
}

/** Remove Python `# ...` comments while preserving `#include` directives so C++-as-Python is still caught. */
function stripPythonComments(src: string): string {
  return src.replace(/#(?!\s*include\b)[^\n]*/g, "");
}

function looksLikeCpp(src: string): boolean {
  if (/^\s*#\s*include\s*[<"]/m.test(src)) return true;
  if (/^\s*using\s+namespace\s+std\s*;/m.test(src)) return true;
  if (/(?:^|[^\w])(?:int|signed)\s+main\s*\(/m.test(src)) return true;
  return false;
}

function looksLikeJava(src: string): boolean {
  const clean = stripCStyleComments(src);
  if (/^\s*import\s+java\.[a-zA-Z0-9_.*]+\s*;/m.test(clean)) return true;
  if (/\bpublic\s+static\s+void\s+main\s*\(\s*String\b/.test(clean)) return true;
  if (/^\s*public\s+(?:final\s+)?class\s+[A-Za-z_$][\w$]*/m.test(clean)) return true;
  return false;
}

function looksLikePython(src: string): boolean {
  if (/^\s*def\s+[A-Za-z_]\w*\s*\([^)]*\)\s*(?:->[^:\n]*)?:/m.test(src)) return true;
  if (/^\s*if\s+__name__\s*==\s*["']__main__["']\s*:/m.test(src)) return true;
  if (/^\s*from\s+[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\s+import\s+/m.test(src)) return true;
  if (/^\s*import\s+(?:sys|math|collections|itertools|bisect|heapq|functools)\b[^;\n]*$/m.test(src)) return true;
  // Python print(...) line without a trailing semicolon
  if (/^\s*print\s*\([^;\n]*\)\s*(?:#.*)?$/m.test(src)) return true;
  return false;
}

export function checkPreSubmitSanity(input: PreSubmitCheckInput): PreSubmitCheckResult {
  const { language, code, lastSubmittedCode, lastSubmittedCodeHash, lastSubmittedLanguage } = input;

  if (!code.trim()) {
    return {
      ok: false,
      blocked: true,
      isDuplicate: false,
      issues: [
        {
          kind: "empty_code",
          severity: "block",
          title: "Empty code",
          detail: "Editor is empty — write your solution before submitting.",
        },
      ],
    };
  }

  const issues: PreSubmitIssue[] = [];
  let hasLangMismatch = false;

  if (language === "python") {
    const cleanPy = stripPythonComments(code);
    if (looksLikeCpp(cleanPy)) {
      hasLangMismatch = true;
      issues.push({
        kind: "language_mismatch",
        severity: "warn",
        title: "Language mismatch (looks like C++)",
        detail: "Your file looks like C++ (#include / int main), but Python is selected.",
      });
    } else if (looksLikeJava(cleanPy)) {
      hasLangMismatch = true;
      issues.push({
        kind: "language_mismatch",
        severity: "warn",
        title: "Language mismatch (looks like Java)",
        detail: "Your file looks like Java (public class / main), but Python is selected.",
      });
    }
  } else if (language === "cpp") {
    const clean = stripCStyleComments(code);
    const hasCppMarkers = looksLikeCpp(clean);
    if (!hasCppMarkers && looksLikePython(clean)) {
      hasLangMismatch = true;
      issues.push({
        kind: "language_mismatch",
        severity: "warn",
        title: "Language mismatch (looks like Python)",
        detail: "Your file looks like Python (def / print / import), but C++ is selected.",
      });
    } else if (!hasCppMarkers && looksLikeJava(clean)) {
      hasLangMismatch = true;
      issues.push({
        kind: "language_mismatch",
        severity: "warn",
        title: "Language mismatch (looks like Java)",
        detail: "Your file looks like Java (public class / import java.*), but C++ is selected.",
      });
    }
  } else if (language === "java") {
    const clean = stripCStyleComments(code);
    const hasClassDecl = /\bclass\s+[A-Za-z_$][\w$]*/.test(clean);

    if (looksLikeCpp(clean)) {
      hasLangMismatch = true;
      issues.push({
        kind: "language_mismatch",
        severity: "warn",
        title: "Language mismatch (looks like C++)",
        detail: "Your file looks like C++ (#include / int main), but Java is selected.",
      });
    } else if (!hasClassDecl && looksLikePython(clean)) {
      hasLangMismatch = true;
      issues.push({
        kind: "language_mismatch",
        severity: "warn",
        title: "Language mismatch (looks like Python)",
        detail: "Your file looks like Python (def / print / import), but Java is selected.",
      });
    }

    if (/^\s*package\s+[A-Za-z_][\w.]*\s*;/m.test(clean)) {
      issues.push({
        kind: "java_package",
        severity: "warn",
        title: "Java package declaration detected",
        detail: "DOMjudge compiles Java in the default package — a 'package ...;' statement causes a Compile Error.",
      });
    }

    if (!hasLangMismatch && !hasClassDecl) {
      issues.push({
        kind: "java_missing_class",
        severity: "warn",
        title: "Missing Java class declaration",
        detail: "No 'class ...' declaration found. Java submissions normally require a top-level class (e.g. 'public class Main').",
      });
    }
  }

  const sameLanguage = !lastSubmittedLanguage || lastSubmittedLanguage === language;
  const isDuplicate =
    sameLanguage &&
    ((typeof lastSubmittedCode === "string" && lastSubmittedCode.length > 0 && code === lastSubmittedCode) ||
      (typeof lastSubmittedCodeHash === "string" &&
        lastSubmittedCodeHash.length > 0 &&
        computeCodeFingerprint(code) === lastSubmittedCodeHash));

  if (isDuplicate) {
    issues.push({
      kind: "duplicate_submission",
      severity: "warn",
      title: "Identical to last submission",
      detail: "This code is byte-for-byte identical to your last submission on this problem.",
    });
  }

  return {
    ok: issues.length === 0,
    blocked: false,
    isDuplicate,
    issues,
  };
}
