// Pure CSV / spreadsheet (Google Sheets / Excel TSV) parser, header auto-mapper,
// template generator, and record builder for bulk importing form responses.
// No DB or server-only imports so it runs in both browser preview and server/tests.

import {
  allQuestions,
  emailQuestionIds,
  extractRespondentEmail,
  formatEventSchedule,
  isValidEmailAddress,
  sanitizeAdminEditedAnswers,
  studentIdQuestionIds,
  type FormAnswers,
  type FormQuestion,
  type FormSchema,
} from "./form-schema";
import { csvCell } from "./team-rules";

export type SheetDelimiter = "," | "\t" | ";";

export type ParsedSheet = {
  delimiter: SheetDelimiter;
  headers: string[];
  rows: string[][];
};

export type ColumnMappingTarget =
  | { kind: "ignore" }
  | { kind: "respondent_name" }
  | { kind: "respondent_email" }
  | { kind: "question"; questionId: string };

export type BuiltImportRecord = {
  rowNumber: number; // 1-indexed data row (excluding header)
  respondentName: string | null;
  respondentEmail: string | null;
  answers: FormAnswers;
};

export const MAX_BULK_IMPORT_ROWS = 500;

/** Detect the most likely delimiter from the first non-empty line (outside quotes). */
export function detectDelimiter(raw: string): SheetDelimiter {
  const firstLine = raw.replace(/^\uFEFF/, "").split(/\r?\n/).find((l) => l.trim().length > 0) ?? "";
  let tabs = 0;
  let commas = 0;
  let semis = 0;
  let inQuotes = false;

  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === "\t") tabs++;
      else if (ch === ",") commas++;
      else if (ch === ";") semis++;
    }
  }

  if (tabs >= commas && tabs >= semis && tabs > 0) return "\t";
  if (semis > commas && semis > 0) return ";";
  return ",";
}

/**
 * RFC-4180 compliant delimited text parser supporting quoted fields, escaped quotes (`""`),
 * embedded newlines, CRLF/LF, and UTF-8 BOM. Treats the first non-empty row as headers.
 */
export function parseDelimitedSheet(rawText: string, explicitDelimiter?: SheetDelimiter): ParsedSheet {
  const cleaned = rawText.replace(/^\uFEFF/, "");
  const delimiter = explicitDelimiter ?? detectDelimiter(cleaned);

  const grid: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.trim().length === 0) {
      cell = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleaned[i + 1] === "\n") i++;
      row.push(cell.trim());
      cell = "";
      if (row.some((c) => c.length > 0)) {
        grid.push(row);
      }
      row = [];
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    grid.push(row);
  }

  if (grid.length === 0) {
    return { delimiter, headers: [], rows: [] };
  }

  const colCount = Math.max(...grid.map((r) => r.length));
  const headers: string[] = [];
  for (let i = 0; i < colCount; i++) {
    headers.push(grid[0][i] || `Column ${i + 1}`);
  }
  const rows = grid.slice(1).map((r) => {
    const padded = r.slice(0, colCount);
    while (padded.length < colCount) padded.push("");
    return padded;
  });

  return { delimiter, headers, rows };
}

function normalizeHeader(s: string): string {
  return s
    .toLowerCase()
    .replace(/[*():?[\]#]/g, " ")
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .trim();
}

const RESPONDENT_NAME_ALIASES = new Set([
  "respondent name",
  "account name",
  "submitter name",
  "submitted by",
]);

const RESPONDENT_EMAIL_ALIASES = new Set([
  "respondent email",
  "account email",
  "submitter email",
]);

/**
 * Automatically map spreadsheet headers to form questions or respondent metadata.
 * Exact question matches take precedence over generic aliases; each target is assigned once.
 */
export function autoMapSheetHeaders(headers: readonly string[], questions: readonly FormQuestion[]): ColumnMappingTarget[] {
  const usedQuestions = new Set<string>();
  let usedRespName = false;
  let usedRespEmail = false;

  const qByExact = new Map<string, FormQuestion>();
  const qByNorm = new Map<string, FormQuestion>();
  for (const q of questions) {
    qByExact.set(q.id.toLowerCase(), q);
    qByExact.set(q.label.trim().toLowerCase(), q);
    const norm = normalizeHeader(q.label);
    if (norm && !qByNorm.has(norm)) qByNorm.set(norm, q);
  }

  const result: ColumnMappingTarget[] = headers.map(() => ({ kind: "ignore" }));

  // Pass 1: exact ID/label match first, then explicit respondent metadata headers.
  for (let i = 0; i < headers.length; i++) {
    const rawLower = headers[i].trim().toLowerCase();
    const norm = normalizeHeader(headers[i]);
    if (!rawLower) continue;

    const exact = qByExact.get(rawLower) ?? qByNorm.get(norm);
    if (exact && !usedQuestions.has(exact.id)) {
      result[i] = { kind: "question", questionId: exact.id };
      usedQuestions.add(exact.id);
      continue;
    }

    if (!usedRespName && RESPONDENT_NAME_ALIASES.has(norm)) {
      result[i] = { kind: "respondent_name" };
      usedRespName = true;
      continue;
    }
    if (!usedRespEmail && (RESPONDENT_EMAIL_ALIASES.has(norm) || norm === "email address")) {
      result[i] = { kind: "respondent_email" };
      usedRespEmail = true;
      continue;
    }
  }

  // Pass 2: unambiguous substring match for remaining unmapped columns.
  for (let i = 0; i < headers.length; i++) {
    if (result[i].kind !== "ignore") continue;
    const norm = normalizeHeader(headers[i]);
    if (norm.length < 3) continue;

    const candidates = questions.filter((q) => {
      if (usedQuestions.has(q.id)) return false;
      const qNorm = normalizeHeader(q.label);
      return qNorm.length >= 3 && (qNorm.includes(norm) || norm.includes(qNorm));
    });
    if (candidates.length === 1) {
      result[i] = { kind: "question", questionId: candidates[0].id };
      usedQuestions.add(candidates[0].id);
    }
  }

  return result;
}

/** Encode a ColumnMappingTarget as a compact select value string. */
export function mappingTargetKey(target: ColumnMappingTarget): string {
  if (target.kind === "question") return `q:${target.questionId}`;
  return target.kind;
}

/** Decode a select value string back into a ColumnMappingTarget. */
export function parseMappingTargetKey(key: string): ColumnMappingTarget {
  if (key === "respondent_name") return { kind: "respondent_name" };
  if (key === "respondent_email") return { kind: "respondent_email" };
  if (key.startsWith("q:") && key.length > 2) return { kind: "question", questionId: key.slice(2) };
  return { kind: "ignore" };
}

function parseMultipleChoiceCell(raw: string, q: FormQuestion): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const optionLabels = (q.options ?? []).map((o) => o.label);
  if (optionLabels.includes(trimmed)) return [trimmed];

  // Extract any known option labels that contain delimiters (sorted longest-first) before splitting.
  const matched: string[] = [];
  let remainder = trimmed;
  const complexOptions = optionLabels
    .filter((label) => /[;,|]/.test(label))
    .sort((a, b) => b.length - a.length);

  for (const label of complexOptions) {
    if (remainder.includes(label)) {
      matched.push(label);
      remainder = remainder.split(label).join(",");
    }
  }

  const splitRest = remainder
    .split(/[;,|]/)
    .map((s) => s.trim())
    .filter(Boolean);

  return Array.from(new Set([...splitRest, ...matched]));
}

/**
 * Convert parsed spreadsheet rows + column mapping into sanitized form response records.
 * Skips rows where every mapped cell is blank.
 */
export function buildImportRecordsFromSheet(
  rows: readonly string[][],
  mapping: readonly ColumnMappingTarget[],
  schema: FormSchema,
): { records: BuiltImportRecord[]; skippedBlank: number } {
  const questionById = new Map<string, FormQuestion>();
  for (const q of allQuestions(schema)) questionById.set(q.id, q);

  const records: BuiltImportRecord[] = [];
  let skippedBlank = 0;

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    let respondentName: string | null = null;
    let respondentEmail: string | null = null;
    const rawAnswers: Record<string, unknown> = {};
    let hasAnyValue = false;

    for (let cIdx = 0; cIdx < mapping.length; cIdx++) {
      const target = mapping[cIdx];
      if (!target || target.kind === "ignore") continue;
      const cellVal = (row[cIdx] ?? "").trim();
      if (!cellVal) continue;

      hasAnyValue = true;
      if (target.kind === "respondent_name") {
        respondentName = cellVal.slice(0, 120);
      } else if (target.kind === "respondent_email") {
        const candidate = cellVal.toLowerCase().slice(0, 160);
        if (isValidEmailAddress(candidate)) respondentEmail = candidate;
      } else if (target.kind === "question") {
        const q = questionById.get(target.questionId);
        if (!q) continue;
        if (q.type === "multiple_choice") {
          rawAnswers[q.id] = parseMultipleChoiceCell(cellVal, q);
        } else {
          rawAnswers[q.id] = cellVal;
        }
      }
    }

    if (!hasAnyValue) {
      skippedBlank++;
      continue;
    }

    const answers = sanitizeAdminEditedAnswers(schema, rawAnswers);
    const derivedEmail = respondentEmail || extractRespondentEmail(schema, answers) || null;

    if (Object.keys(answers).length === 0 && !respondentName && !derivedEmail) {
      skippedBlank++;
      continue;
    }

    records.push({
      rowNumber: rIdx + 1,
      respondentName,
      respondentEmail: derivedEmail,
      answers,
    });
  }

  return { records, skippedBlank };
}

/** Build a UTF-8 BOM CSV template with Respondent Name, Respondent Email, and every form question header. */
export function buildImportTemplateCsv(questions: readonly FormQuestion[]): string {
  const headers = ["Respondent Name", "Respondent Email", ...questions.map((q) => q.label)];
  return "\uFEFF" + headers.map(csvCell).join(",") + "\r\n";
}

const UNSAFE_EMAIL_CHARS_RE = /[,;"<>\\]/;

function isSafeOutboundEmail(email: string): boolean {
  if (!isValidEmailAddress(email) || UNSAFE_EMAIL_CHARS_RE.test(email)) return false;
  const at = email.indexOf("@");
  if (at <= 0 || email.indexOf("@", at + 1) !== -1) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return false;
  return true;
}

/**
 * Extract all unique, valid, normalized (trimmed lowercase) email addresses associated
 * with a form entry — checking explicit respondent/linked emails plus every email field
 * in the form schema (including teammate email slots).
 */
export function extractEntryEmails(
  schema: FormSchema,
  answers: FormAnswers,
  extraEmails?: ReadonlyArray<string | null | undefined>,
  precomputedEmailQIds?: readonly string[],
): string[] {
  const seen = new Set<string>();
  const record = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const clean = raw.trim().toLowerCase();
    if (clean && isSafeOutboundEmail(clean)) seen.add(clean);
  };

  if (extraEmails) {
    for (const email of extraEmails) record(email);
  }
  const qIds = precomputedEmailQIds ?? emailQuestionIds(schema);
  for (const qid of qIds) {
    record(answers[qid]);
  }

  return [...seen];
}

/**
 * Extract all unique normalized student IDs (e.g. `20230001`) from student-ID questions
 * in a form entry, so Arena accounts can also be matched and notified via In-App/Discord/Email
 * even when no explicit email was entered.
 */
export function extractEntryStudentIds(
  schema: FormSchema,
  answers: FormAnswers,
  precomputedSidQIds?: readonly string[],
): string[] {
  const seen = new Set<string>();
  const qIds = precomputedSidQIds ?? studentIdQuestionIds(schema);
  for (const qid of qIds) {
    const val = answers[qid];
    if (typeof val !== "string" && typeof val !== "number") continue;
    const compact = String(val).trim().replace(/[\s-]+/g, "");
    if (!compact) continue;
    if (/^\d{7,10}$/.test(compact)) {
      seen.add(compact);
    } else {
      const embedded = compact.match(/(?:^|\D)(20\d{6})(?:\D|$)/);
      if (embedded) seen.add(embedded[1]);
    }
  }
  return [...seen];
}

/** Build the notification/email title and body sent when an organizer adds someone to a form. */
export function buildEntryAddedNotification(form: {
  title: string;
  schema: FormSchema;
  confirmationMessage?: string | null;
}): { title: string; body: string } {
  const schedule = formatEventSchedule(form.schema.eventDetails);
  const metaParts: string[] = [];
  if (schedule?.when) metaParts.push(`When: ${schedule.when}`);
  if (schedule?.location) metaParts.push(`Where: ${schedule.location}`);

  const lines: string[] = [`An organizer has added you to "${form.title}" on PXL Arena.`];
  if (metaParts.length > 0) lines.push(metaParts.join(" · "));
  const customMsg = form.confirmationMessage?.trim();
  if (customMsg) lines.push(customMsg);
  lines.push("You can view the form details anytime on PXL Arena.");

  return {
    title: `You've been added to ${form.title}`,
    body: lines.join("\n\n"),
  };
}
