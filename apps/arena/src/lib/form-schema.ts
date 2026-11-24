import { z } from "zod";

// Pure data model, validation, branching/flow engine, starter templates and
// response aggregation for custom event forms. Shared by the builder UI, the
// student form runner, server actions, CSV export and unit tests.

export const FORM_CATEGORIES = {
  contest: { label: "Contest", badge: "bg-signal text-white" },
  event: { label: "Event", badge: "bg-acm text-white" },
  membership: { label: "Membership", badge: "bg-grape text-white" },
  training: { label: "Training", badge: "bg-phosphor text-ink" },
  other: { label: "Other", badge: "bg-beige text-ink" },
} as const;

export type FormCategory = keyof typeof FORM_CATEGORIES;

export const FORM_STATUSES = ["draft", "open", "closed"] as const;
export type FormStatus = (typeof FORM_STATUSES)[number];

export const FORM_ACCESS = ["signed_in", "public"] as const;
export type FormAccess = (typeof FORM_ACCESS)[number];

export const QUESTION_TYPES = {
  short_text: { label: "Short answer", icon: "Aa", hasOptions: false, canBranch: false },
  long_text: { label: "Paragraph", icon: "¶", hasOptions: false, canBranch: false },
  number: { label: "Number", icon: "#", hasOptions: false, canBranch: false },
  single_choice: { label: "Single choice", icon: "◉", hasOptions: true, canBranch: true },
  multiple_choice: { label: "Multiple choice", icon: "☑", hasOptions: true, canBranch: false },
  dropdown: { label: "Dropdown", icon: "▾", hasOptions: true, canBranch: true },
  email: { label: "Email", icon: "@", hasOptions: false, canBranch: false },
  phone: { label: "Phone", icon: "☎", hasOptions: false, canBranch: false },
  date: { label: "Date", icon: "📅", hasOptions: false, canBranch: false },
  linear_scale: { label: "Linear scale", icon: "1–5", hasOptions: false, canBranch: false },
} as const;

export type QuestionType = keyof typeof QUESTION_TYPES;

export type BranchTarget = "continue" | "submit" | { goto: string };

export type FormOption = {
  id: string;
  label: string;
  /** Used when the parent single_choice/dropdown question has branchByOption = true. */
  next?: BranchTarget;
};

export type VisibilityOperator = "equals" | "not_equals" | "includes";

export type VisibilityRule = {
  questionId: string;
  operator: VisibilityOperator;
  value: string;
};

export type FormQuestion = {
  id: string;
  type: QuestionType;
  label: string;
  description?: string;
  required: boolean;
  placeholder?: string;
  options?: FormOption[];
  allowOther?: boolean;
  /** Single-choice / dropdown: jump to a section or submit based on the chosen option. */
  branchByOption?: boolean;
  /** Inline conditional display: only show this question when an earlier answer matches. */
  visibilityRule?: VisibilityRule;
  /** Number / linear_scale bounds. */
  min?: number;
  max?: number;
  integerOnly?: boolean;
  minLabel?: string;
  maxLabel?: string;
  /** Date question: also collect a time (HH:mm). */
  includeTime?: boolean;
};

export type FormSection = {
  id: string;
  title: string;
  description?: string;
  /** What happens after this section if no question option branches elsewhere. */
  afterAction: BranchTarget;
  questions: FormQuestion[];
};

export type FormSchema = {
  version: 1;
  sections: FormSection[];
};

export type FormAnswerValue = string | number | string[];
export type FormAnswers = Record<string, FormAnswerValue>;

// ---------------------------------------------------------------------------
// Zod validation for schemas saved by form managers
// ---------------------------------------------------------------------------

const branchTargetSchema: z.ZodType<BranchTarget> = z.union([
  z.literal("continue"),
  z.literal("submit"),
  z.object({ goto: z.string().trim().min(1).max(64) }),
]);

const optionSchema: z.ZodType<FormOption> = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1, "Option text cannot be empty.").max(200),
  next: branchTargetSchema.optional(),
});

const visibilityRuleSchema: z.ZodType<VisibilityRule> = z.object({
  questionId: z.string().trim().min(1).max(64),
  operator: z.enum(["equals", "not_equals", "includes"]),
  value: z.string().trim().min(1).max(200),
});

const questionTypeValues = Object.keys(QUESTION_TYPES) as [QuestionType, ...QuestionType[]];

const questionSchema: z.ZodType<FormQuestion> = z
  .object({
    id: z.string().trim().min(1).max(64),
    type: z.enum(questionTypeValues),
    label: z.string().trim().min(1, "Every question needs a title.").max(300),
    description: z.string().trim().max(1000).optional(),
    required: z.boolean(),
    placeholder: z.string().trim().max(160).optional(),
    options: z.array(optionSchema).max(50).optional(),
    allowOther: z.boolean().optional(),
    branchByOption: z.boolean().optional(),
    visibilityRule: visibilityRuleSchema.optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    integerOnly: z.boolean().optional(),
    minLabel: z.string().trim().max(80).optional(),
    maxLabel: z.string().trim().max(80).optional(),
    includeTime: z.boolean().optional(),
  })
  .superRefine((q, ctx) => {
    if (QUESTION_TYPES[q.type].hasOptions) {
      if (!q.options || q.options.length === 0) {
        ctx.addIssue({ code: "custom", message: `"${q.label}" needs at least one option.` });
      } else {
        const seen = new Set<string>();
        for (const o of q.options) {
          const key = o.label.toLowerCase();
          if (seen.has(key)) {
            ctx.addIssue({ code: "custom", message: `"${q.label}" has duplicate option "${o.label}".` });
            break;
          }
          seen.add(key);
        }
      }
    }
    if (q.type === "linear_scale") {
      const lo = q.min ?? 1;
      const hi = q.max ?? 5;
      if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi > 10 || hi <= lo) {
        ctx.addIssue({ code: "custom", message: `"${q.label}" scale must be whole numbers between 0 and 10.` });
      }
    }
    if (q.type === "number" && q.min != null && q.max != null && q.min > q.max) {
      ctx.addIssue({ code: "custom", message: `"${q.label}" minimum cannot be greater than maximum.` });
    }
  });

const sectionSchema: z.ZodType<FormSection> = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().max(200),
  description: z.string().trim().max(2000).optional(),
  afterAction: branchTargetSchema,
  questions: z.array(questionSchema).max(100),
});

export const formSchemaValidator: z.ZodType<FormSchema> = z
  .object({
    version: z.literal(1),
    sections: z.array(sectionSchema).min(1, "A form needs at least one section.").max(25),
  })
  .superRefine((s, ctx) => {
    const sectionIds = new Set<string>();
    const questionIds = new Set<string>();
    let totalQuestions = 0;
    for (const sec of s.sections) {
      if (sectionIds.has(sec.id)) {
        ctx.addIssue({ code: "custom", message: "Duplicate section id." });
      }
      sectionIds.add(sec.id);
      for (const q of sec.questions) {
        totalQuestions++;
        if (questionIds.has(q.id)) {
          ctx.addIssue({ code: "custom", message: "Duplicate question id." });
        }
        questionIds.add(q.id);
      }
    }
    if (totalQuestions === 0) {
      ctx.addIssue({ code: "custom", message: "Add at least one question before saving." });
    }
    if (totalQuestions > 100) {
      ctx.addIssue({ code: "custom", message: "A form can have at most 100 questions." });
    }
  });

/** Turn a form title into a clean URL slug (`cook-the-code-2026`). */
export function slugifyFormTitle(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug);
}

/** Generate a short stable id for sections, questions and options. */
export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const time = Date.now().toString(36).slice(-4);
  return `${prefix}_${time}${rand}`;
}

export function allQuestions(schema: FormSchema): FormQuestion[] {
  return schema.sections.flatMap((s) => s.questions);
}

// ---------------------------------------------------------------------------
// Conditional visibility & section branching engine
// ---------------------------------------------------------------------------

/** True if a question should be shown given the current answers. */
export function isQuestionVisible(question: FormQuestion, answers: FormAnswers): boolean {
  const rule = question.visibilityRule;
  if (!rule || !rule.questionId || !rule.value) return true;
  const raw = answers[rule.questionId];
  const target = rule.value.trim().toLowerCase();

  if (Array.isArray(raw)) {
    const normalized = raw.map((v) => String(v).trim().toLowerCase());
    if (rule.operator === "includes" || rule.operator === "equals") {
      return normalized.includes(target);
    }
    if (rule.operator === "not_equals") {
      return normalized.length > 0 && !normalized.includes(target);
    }
    return false;
  }

  const val = raw == null ? "" : String(raw).trim().toLowerCase();
  if (rule.operator === "equals") return val === target;
  if (rule.operator === "not_equals") return val !== "" && val !== target;
  if (rule.operator === "includes") return val.includes(target);
  return true;
}

/**
 * Resolve the next section index from `sectionIndex` given `answers`, or `null`
 * to submit the form. Mirrors Google Forms:
 * 1. If a visible branching single_choice/dropdown question in this section has
 *    a selected option with a `next` target, that target wins (if multiple
 *    branching questions exist, the last answered one in the section wins).
 * 2. Otherwise fall back to `section.afterAction`.
 * 3. `"continue"` moves to `sectionIndex + 1`, or submits on the last section.
 */
export function resolveNextSectionIndex(
  sections: FormSection[],
  sectionIndex: number,
  answers: FormAnswers,
): number | null {
  const section = sections[sectionIndex];
  if (!section) return null;

  let chosenTarget: BranchTarget | undefined;
  for (const q of section.questions) {
    if (!QUESTION_TYPES[q.type].canBranch || !q.branchByOption || !q.options?.length) continue;
    if (!isQuestionVisible(q, answers)) continue;
    const raw = answers[q.id];
    if (typeof raw !== "string" || !raw.trim()) continue;
    const matched = q.options.find((o) => o.label === raw);
    if (matched?.next) {
      chosenTarget = matched.next;
    }
  }

  const target: BranchTarget = chosenTarget ?? section.afterAction ?? "continue";
  if (target === "submit") return null;
  if (target === "continue") {
    return sectionIndex + 1 < sections.length ? sectionIndex + 1 : null;
  }
  const idx = sections.findIndex((s) => s.id === target.goto);
  if (idx === -1) {
    return sectionIndex + 1 < sections.length ? sectionIndex + 1 : null;
  }
  return idx;
}

/**
 * Trace the ordered list of section indices a respondent visits from section 0
 * until submission, stopping safely if a cycle is encountered.
 */
export function computeVisitedSectionIndices(sections: FormSection[], answers: FormAnswers): number[] {
  if (sections.length === 0) return [];
  const visited: number[] = [];
  const seen = new Set<number>();
  let current: number | null = 0;

  while (current !== null && !seen.has(current) && visited.length < sections.length) {
    visited.push(current);
    seen.add(current);
    current = resolveNextSectionIndex(sections, current, answers);
  }
  return visited;
}

/**
 * Static checks shown in the form builder to warn creators about broken
 * section references, self-loops or unreachable sections.
 */
export function detectFlowIssues(sections: FormSection[]): string[] {
  const issues: string[] = [];
  const ids = new Set(sections.map((s) => s.id));
  const sectionLabel = (idx: number) => sections[idx]?.title.trim() || `Section ${idx + 1}`;

  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (typeof s.afterAction === "object") {
      if (!ids.has(s.afterAction.goto)) {
        issues.push(`${sectionLabel(i)} jumps to a deleted section.`);
      } else if (s.afterAction.goto === s.id) {
        issues.push(`${sectionLabel(i)} loops back to itself.`);
      }
    }
    for (const q of s.questions) {
      if (!q.branchByOption || !q.options) continue;
      for (const opt of q.options) {
        if (typeof opt.next === "object") {
          if (!ids.has(opt.next.goto)) {
            issues.push(`Option "${opt.label}" in "${q.label}" points to a deleted section.`);
          } else if (opt.next.goto === s.id) {
            issues.push(`Option "${opt.label}" in "${q.label}" loops back to its own section.`);
          }
        }
      }
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Student submission validation (used both client-side per section & server-side)
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateQuestionAnswer(
  q: FormQuestion,
  raw: unknown,
): { ok: true; value?: FormAnswerValue } | { ok: false; error: string } {
  if (q.type === "multiple_choice") {
    const arr = Array.isArray(raw)
      ? raw.map((v) => String(v).trim()).filter(Boolean)
      : typeof raw === "string" && raw.trim()
        ? [raw.trim()]
        : [];
    const unique = [...new Set(arr)];
    if (unique.length === 0) {
      return q.required ? { ok: false, error: "Select at least one option." } : { ok: true };
    }
    const allowed = new Set((q.options ?? []).map((o) => o.label));
    for (const item of unique) {
      if (item.length > 300) return { ok: false, error: "Answer is too long." };
      if (!allowed.has(item) && !q.allowOther) {
        return { ok: false, error: `"${item}" is not a valid option.` };
      }
    }
    return { ok: true, value: unique };
  }

  if (q.type === "number" || q.type === "linear_scale") {
    if (raw === "" || raw === null || raw === undefined) {
      return q.required ? { ok: false, error: "This field is required." } : { ok: true };
    }
    const n = typeof raw === "number" ? raw : Number(String(raw).trim());
    if (!Number.isFinite(n)) return { ok: false, error: "Enter a valid number." };
    if ((q.type === "linear_scale" || q.integerOnly) && !Number.isInteger(n)) {
      return { ok: false, error: "Enter a whole number." };
    }
    const min = q.type === "linear_scale" ? (q.min ?? 1) : q.min;
    const max = q.type === "linear_scale" ? (q.max ?? 5) : q.max;
    if (min != null && n < min) return { ok: false, error: `Must be at least ${min}.` };
    if (max != null && n > max) return { ok: false, error: `Must be at most ${max}.` };
    return { ok: true, value: n };
  }

  const str = raw == null ? "" : String(raw).trim();
  if (!str) {
    return q.required ? { ok: false, error: "This field is required." } : { ok: true };
  }

  if (q.type === "short_text" && str.length > 500) {
    return { ok: false, error: "Keep it under 500 characters." };
  }
  if (q.type === "long_text" && str.length > 5000) {
    return { ok: false, error: "Keep it under 5,000 characters." };
  }
  if (q.type === "email") {
    if (str.length > 254 || !EMAIL_RE.test(str)) {
      return { ok: false, error: "Enter a valid email address." };
    }
  }
  if (q.type === "phone") {
    if (str.length > 40 || !/^[+\d()\s.-]{5,40}$/.test(str)) {
      return { ok: false, error: "Enter a valid phone number." };
    }
  }
  if (q.type === "date") {
    const ok = q.includeTime
      ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(str)
      : /^\d{4}-\d{2}-\d{2}$/.test(str);
    if (!ok) {
      return { ok: false, error: q.includeTime ? "Pick a valid date and time." : "Pick a valid date." };
    }
  }
  if (q.type === "single_choice" || q.type === "dropdown") {
    if (str.length > 300) return { ok: false, error: "Answer is too long." };
    const allowed = new Set((q.options ?? []).map((o) => o.label));
    if (!allowed.has(str) && !q.allowOther) {
      return { ok: false, error: "Pick one of the listed options." };
    }
  }

  return { ok: true, value: str };
}

/** Validate only the visible questions in a single section (for client "Next" step). */
export function validateSectionAnswers(
  section: FormSection,
  answers: FormAnswers,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const q of section.questions) {
    if (!isQuestionVisible(q, answers)) continue;
    const res = validateQuestionAnswer(q, answers[q.id]);
    if (!res.ok) errors[q.id] = res.error;
  }
  return errors;
}

/**
 * Full server-side submission validation: walks only the sections actually
 * reached by the respondent's answers, validates every visible question along
 * that path, and strips any answers from skipped sections or hidden questions.
 */
export function validateSubmission(
  schema: FormSchema,
  rawAnswers: Record<string, unknown>,
):
  | { ok: true; answers: FormAnswers; visitedSectionIds: string[] }
  | { ok: false; errors: Record<string, string>; firstErrorSectionId: string | null } {
  // First pass: coerce raw answers into a clean map so branching/visibility can evaluate.
  const draft: FormAnswers = {};
  for (const q of allQuestions(schema)) {
    const res = validateQuestionAnswer(q, rawAnswers[q.id]);
    if (res.ok && res.value !== undefined) {
      draft[q.id] = res.value;
    } else if (rawAnswers[q.id] !== undefined && rawAnswers[q.id] !== null && rawAnswers[q.id] !== "") {
      if (Array.isArray(rawAnswers[q.id])) {
        draft[q.id] = (rawAnswers[q.id] as unknown[]).map((v) => String(v).trim()).filter(Boolean);
      } else {
        draft[q.id] = String(rawAnswers[q.id]).trim();
      }
    }
  }

  const visitedIndices = computeVisitedSectionIndices(schema.sections, draft);
  const errors: Record<string, string> = {};
  const cleaned: FormAnswers = {};
  let firstErrorSectionId: string | null = null;

  for (const idx of visitedIndices) {
    const section = schema.sections[idx];
    for (const q of section.questions) {
      if (!isQuestionVisible(q, draft)) continue;
      const res = validateQuestionAnswer(q, rawAnswers[q.id]);
      if (!res.ok) {
        errors[q.id] = res.error;
        if (!firstErrorSectionId) firstErrorSectionId = section.id;
      } else if (res.value !== undefined) {
        cleaned[q.id] = res.value;
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors, firstErrorSectionId };
  }
  return {
    ok: true,
    answers: cleaned,
    visitedSectionIds: visitedIndices.map((i) => schema.sections[i].id),
  };
}

// ---------------------------------------------------------------------------
// Display & response summary helpers
// ---------------------------------------------------------------------------

export function formatAnswerValue(value: FormAnswerValue | undefined): string {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

export type ChoiceCount = { label: string; count: number; pct: number };
export type QuestionSummary =
  | { kind: "choices"; total: number; counts: ChoiceCount[] }
  | { kind: "scale"; total: number; average: number | null; min: number; max: number; counts: ChoiceCount[] }
  | { kind: "number"; total: number; min: number | null; max: number | null; average: number | null; median: number | null; values: number[] }
  | { kind: "text"; total: number; values: string[] };

export function summarizeQuestion(q: FormQuestion, responseAnswers: FormAnswers[]): QuestionSummary {
  if (q.type === "single_choice" || q.type === "multiple_choice" || q.type === "dropdown") {
    const map = new Map<string, number>();
    for (const opt of q.options ?? []) map.set(opt.label, 0);
    let total = 0;
    for (const ans of responseAnswers) {
      const v = ans[q.id];
      if (v === undefined || v === null || v === "") continue;
      if (Array.isArray(v)) {
        if (v.length === 0) continue;
        total++;
        for (const item of v) map.set(item, (map.get(item) ?? 0) + 1);
      } else {
        total++;
        const s = String(v);
        map.set(s, (map.get(s) ?? 0) + 1);
      }
    }
    const counts: ChoiceCount[] = [...map.entries()].map(([label, count]) => ({
      label,
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
    }));
    return { kind: "choices", total, counts };
  }

  if (q.type === "linear_scale") {
    const min = q.min ?? 1;
    const max = q.max ?? 5;
    const map = new Map<number, number>();
    for (let i = min; i <= max; i++) map.set(i, 0);
    let total = 0;
    let sum = 0;
    for (const ans of responseAnswers) {
      const v = ans[q.id];
      if (typeof v === "number" && Number.isFinite(v)) {
        total++;
        sum += v;
        map.set(v, (map.get(v) ?? 0) + 1);
      }
    }
    const counts: ChoiceCount[] = [...map.entries()].map(([n, count]) => ({
      label: String(n),
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
    }));
    return { kind: "scale", total, average: total > 0 ? Math.round((sum / total) * 10) / 10 : null, min, max, counts };
  }

  if (q.type === "number") {
    const nums: number[] = [];
    for (const ans of responseAnswers) {
      const v = ans[q.id];
      if (typeof v === "number" && Number.isFinite(v)) nums.push(v);
    }
    if (nums.length === 0) {
      return { kind: "number", total: 0, min: null, max: null, average: null, median: null, values: [] };
    }
    const sorted = [...nums].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 1 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
    return {
      kind: "number",
      total: nums.length,
      min: sorted[0],
      max: sorted[sorted.length - 1],
      average: Math.round((sum / nums.length) * 10) / 10,
      median,
      values: nums,
    };
  }

  const values: string[] = [];
  for (const ans of responseAnswers) {
    const s = formatAnswerValue(ans[q.id]);
    if (s) values.push(s);
  }
  return { kind: "text", total: values.length, values };
}

/** Escape one CSV/TSV cell with formula-injection protection. */
export function escapeSpreadsheetCell(v: unknown, delimiter: "," | "\t" = ","): string {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (delimiter === "\t") {
    // Google Sheets paste: strip raw tabs/newlines inside a cell so columns stay aligned.
    return s.replace(/\t/g, " ").replace(/\r?\n/g, " ");
  }
  return `"${s.replace(/"/g, '""')}"`;
}

export type ExportableResponseRow = {
  submittedAt: string | Date;
  accountHandle?: string | null;
  accountName?: string | null;
  accountEmail?: string | null;
  answers: FormAnswers;
};

/** Build a CSV or TSV (Google Sheets pasteable) table of all responses. */
export function buildResponsesExport(
  questions: FormQuestion[],
  rows: ExportableResponseRow[],
  delimiter: "," | "\t" = ",",
): string {
  const header = ["Submitted At", "Handle", "Name", "Email", ...questions.map((q) => q.label)];
  const lines = [header.map((h) => escapeSpreadsheetCell(h, delimiter)).join(delimiter)];
  for (const r of rows) {
    const cells = [
      r.submittedAt,
      r.accountHandle ?? "",
      r.accountName ?? "",
      r.accountEmail ?? "",
      ...questions.map((q) => formatAnswerValue(r.answers[q.id])),
    ];
    lines.push(cells.map((c) => escapeSpreadsheetCell(c, delimiter)).join(delimiter));
  }
  return `${lines.join("\r\n")}\r\n`;
}

/** Group YYYY-MM-DD day keys into an ordered timeline (up to the last 14 active days). */
export function summarizeDailyTimeline(dayKeys: string[]): { day: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const d of dayKeys) {
    if (!d) continue;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
    .map(([day, count]) => ({ day, count }));
}

// ---------------------------------------------------------------------------
// Starter templates (modeled on real PSUT ACM chapter forms)
// ---------------------------------------------------------------------------

export type FormTemplate = {
  id: string;
  name: string;
  blurb: string;
  category: FormCategory;
  access: FormAccess;
  title: string;
  description: string;
  confirmationMessage: string;
  schema: FormSchema;
};

export const FORM_TEMPLATES: FormTemplate[] = [
  {
    id: "blank",
    name: "Blank form",
    blurb: "Start from scratch with one section and one question.",
    category: "event",
    access: "signed_in",
    title: "",
    description: "",
    confirmationMessage: "Thanks! Your response has been recorded.",
    schema: {
      version: 1,
      sections: [
        {
          id: "sec_1",
          title: "",
          description: "",
          afterAction: "continue",
          questions: [
            { id: "q_1", type: "short_text", label: "Full Name", required: true, placeholder: "Your full name" },
          ],
        },
      ],
    },
  },
  {
    id: "contest",
    name: "Contest / Tournament Registration",
    blurb: "Solo vs Team branching — jumps to a Team Members section only for teams.",
    category: "contest",
    access: "signed_in",
    title: "Programming Contest Registration",
    description: "Date:\nTime:\nLocation:\nRequirement: Prior coding experience is recommended.",
    confirmationMessage: "You're registered! Watch Discord and Arena announcements for final room assignments.",
    schema: {
      version: 1,
      sections: [
        {
          id: "sec_main",
          title: "Participant Info",
          description: "",
          afterAction: "continue",
          questions: [
            { id: "q_name", type: "short_text", label: "Full Name", required: true },
            { id: "q_sid", type: "short_text", label: "Your Student ID", required: true, placeholder: "e.g. 20240123" },
            {
              id: "q_mode",
              type: "single_choice",
              label: "How would you like to register?",
              required: true,
              branchByOption: true,
              options: [
                { id: "opt_solo", label: "Solo (You will be paired up with a team)", next: "submit" },
                { id: "opt_team", label: "Team (2–3 members)", next: { goto: "sec_team" } },
              ],
            },
          ],
        },
        {
          id: "sec_team",
          title: "Team Members",
          description: "A team consists of 2–3 members.",
          afterAction: "submit",
          questions: [
            { id: "q_tname", type: "short_text", label: "Team Name", required: true },
            { id: "q_m2_name", type: "short_text", label: "Team Member 2 – Full Name", required: true },
            { id: "q_m2_sid", type: "short_text", label: "Team Member 2 – Student ID", required: true },
            { id: "q_m3_name", type: "short_text", label: "Team Member 3 – Full Name", required: false },
            { id: "q_m3_sid", type: "short_text", label: "Team Member 3 – Student ID", required: false },
          ],
        },
      ],
    },
  },
  {
    id: "event",
    name: "Event & Activity RSVP",
    blurb: "Attendance form with conditional follow-up questions (e.g. optional group lunch).",
    category: "event",
    access: "public",
    title: "ACM Chapter Event RSVP",
    description: "Confirm your attendance below! Non-ACM PSUT students are welcome too.",
    confirmationMessage: "See you there! Be on time and bring your friends.",
    schema: {
      version: 1,
      sections: [
        {
          id: "sec_rsvp",
          title: "",
          description: "",
          afterAction: "submit",
          questions: [
            { id: "q_sname", type: "short_text", label: "Student Name", required: true },
            { id: "q_ssid", type: "short_text", label: "Student ID", required: true },
            { id: "q_phone", type: "phone", label: "Phone Number", required: true, placeholder: "07X XXX XXXX" },
            {
              id: "q_lunch",
              type: "single_choice",
              label: "Do you want to join the optional group lunch after the event?",
              description: "A chance to hang out with friends and the PSUT ACM committee.",
              required: true,
              options: [
                { id: "opt_yes", label: "Yes!" },
                { id: "opt_no", label: "No" },
              ],
            },
            {
              id: "q_meal",
              type: "single_choice",
              label: "Please choose your meal",
              description: "Each student covers their own meal.",
              required: true,
              allowOther: true,
              visibilityRule: { questionId: "q_lunch", operator: "equals", value: "Yes!" },
              options: [
                { id: "opt_m1", label: "Classic Burger Meal" },
                { id: "opt_m2", label: "Chicken Meal" },
              ],
            },
            {
              id: "q_paid",
              type: "single_choice",
              label: "Did you send confirmation of your payment?",
              required: true,
              visibilityRule: { questionId: "q_lunch", operator: "equals", value: "Yes!" },
              options: [
                { id: "opt_p1", label: "Yes" },
                { id: "opt_p2", label: "Will pay at the event" },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: "membership",
    name: "Membership / Committee Application",
    blurb: "Collect student info, interests, experience level, and motivation.",
    category: "membership",
    access: "signed_in",
    title: "PSUT ACM Chapter Membership",
    description: "Join the PSUT ACM Student Chapter! Tell us about yourself and which areas interest you.",
    confirmationMessage: "Application received! We'll reach out via email and Discord soon.",
    schema: {
      version: 1,
      sections: [
        {
          id: "sec_apply",
          title: "About You",
          description: "",
          afterAction: "submit",
          questions: [
            { id: "q_mname", type: "short_text", label: "Full Name", required: true },
            { id: "q_msid", type: "short_text", label: "Student ID", required: true },
            {
              id: "q_year",
              type: "dropdown",
              label: "Academic Year",
              required: true,
              options: [
                { id: "opt_y1", label: "1st Year" },
                { id: "opt_y2", label: "2nd Year" },
                { id: "opt_y3", label: "3rd Year" },
                { id: "opt_y4", label: "4th Year+" },
              ],
            },
            {
              id: "q_interests",
              type: "multiple_choice",
              label: "Which committees or activities interest you?",
              required: true,
              allowOther: true,
              options: [
                { id: "opt_i1", label: "Competitive Programming & Training" },
                { id: "opt_i2", label: "Events & Organization" },
                { id: "opt_i3", label: "Media & Design" },
                { id: "opt_i4", label: "Technical / Website" },
              ],
            },
            {
              id: "q_exp",
              type: "linear_scale",
              label: "How comfortable are you with problem solving / C++?",
              required: true,
              min: 1,
              max: 5,
              minLabel: "Brand new",
              maxLabel: "Experienced",
            },
            {
              id: "q_why",
              type: "long_text",
              label: "Why do you want to join PSUT ACM?",
              required: false,
              placeholder: "Tell us a little about your goals...",
            },
          ],
        },
      ],
    },
  },
];
