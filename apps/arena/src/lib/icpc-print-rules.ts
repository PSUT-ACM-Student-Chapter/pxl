// Pure validation, page estimation, and rate-limiting rules for PC²-style ICPC Code Printing.

export const MAX_PRINT_CODE_BYTES = 64 * 1024; // 64 KB
export const MAX_PRINT_LINES = 1200;
export const PRINT_COOLDOWN_SEC = 60;
export const MAX_PRINTS_PER_TEAM_PER_CONTEST = 15;

export type PrintLanguage = "cpp" | "java" | "python" | "text";

const ALLOWED_LANGS = new Set<PrintLanguage>(["cpp", "java", "python", "text"]);
const DEFAULT_EXT: Record<PrintLanguage, string> = {
  cpp: "cpp",
  java: "java",
  python: "py",
  text: "txt",
};

export function normalizePrintLanguage(raw: string | null | undefined): PrintLanguage {
  const v = (raw ?? "").trim().toLowerCase();
  if (ALLOWED_LANGS.has(v as PrintLanguage)) return v as PrintLanguage;
  if (v === "py" || v === "python3") return "python";
  if (v === "c++" || v === "cc" || v === "cxx") return "cpp";
  return "text";
}

export function sanitizePrintFilename(raw: string | null | undefined, lang: PrintLanguage): string {
  const base = (raw ?? "")
    .replace(/[\r\n\0/\\]+/g, "_")
    .replace(/[^a-zA-Z0-9._ -]/g, "")
    .trim()
    .slice(0, 80);
  if (!base || !/[a-zA-Z0-9]/.test(base)) {
    return `solution.${DEFAULT_EXT[lang]}`;
  }
  return base;
}

export type ValidatedPrintRequest =
  | {
      ok: true;
      code: string;
      filename: string;
      language: PrintLanguage;
      lineCount: number;
      pages: number;
    }
  | { ok: false; error: string };

export function estimatePrintPages(lineCount: number, linesPerPage = 60): number {
  if (lineCount <= 0) return 1;
  return Math.max(1, Math.ceil(lineCount / Math.max(1, linesPerPage)));
}

export function validatePrintRequest(input: {
  code?: unknown;
  filename?: unknown;
  language?: unknown;
}): ValidatedPrintRequest {
  if (typeof input.code !== "string") {
    return { ok: false, error: "Source code is required." };
  }
  const normalized = input.code.replace(/\0/g, "").replace(/\r\n?/g, "\n");
  if (!normalized.trim()) {
    return { ok: false, error: "Cannot print an empty file." };
  }
  const byteLength = new TextEncoder().encode(normalized).byteLength;
  if (byteLength > MAX_PRINT_CODE_BYTES) {
    return {
      ok: false,
      error: `File exceeds the ${Math.round(MAX_PRINT_CODE_BYTES / 1024)} KB print limit.`,
    };
  }
  const lines = normalized.split("\n");
  // Don't count a single trailing newline as an extra line
  const lineCount = lines.length > 1 && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
  if (lineCount > MAX_PRINT_LINES) {
    return {
      ok: false,
      error: `File exceeds the ${MAX_PRINT_LINES}-line print limit (${lineCount} lines).`,
    };
  }
  const language = normalizePrintLanguage(typeof input.language === "string" ? input.language : null);
  const filename = sanitizePrintFilename(typeof input.filename === "string" ? input.filename : null, language);
  return {
    ok: true,
    code: normalized,
    filename,
    language,
    lineCount,
    pages: estimatePrintPages(lineCount),
  };
}

export type PrintRateLimitResult =
  | { ok: true }
  | { ok: false; error: string; retryAfterSec?: number };

export function checkPrintRateLimit(
  lastJobCreatedAtMs: number | null,
  totalTeamJobs: number,
  nowMs: number,
): PrintRateLimitResult {
  if (totalTeamJobs >= MAX_PRINTS_PER_TEAM_PER_CONTEST) {
    return {
      ok: false,
      error: `Print limit reached (${MAX_PRINTS_PER_TEAM_PER_CONTEST} print requests per team).`,
    };
  }
  if (lastJobCreatedAtMs !== null) {
    const elapsedSec = (nowMs - lastJobCreatedAtMs) / 1000;
    if (elapsedSec < PRINT_COOLDOWN_SEC) {
      const retryAfterSec = Math.max(1, Math.ceil(PRINT_COOLDOWN_SEC - elapsedSec));
      return {
        ok: false,
        error: `Please wait ${retryAfterSec}s before sending another print request.`,
        retryAfterSec,
      };
    }
  }
  return { ok: true };
}
