import { escapeCsvCell, escapeTsvCell, type CsvCell } from "@pxl/server/csv";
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

export const PREFILL_SOURCES = {
  none: { label: "None" },
  full_name: { label: "Full Name (from Google)" },
  student_id: { label: "Student ID (from PSUT email)" },
  email: { label: "University Email" },
  cf_handle: { label: "Codeforces Handle" },
} as const;

export type PrefillSource = keyof typeof PREFILL_SOURCES;

export const EVENT_MODES = {
  in_person: { label: "In-person" },
  online: { label: "Online" },
  hybrid: { label: "Hybrid" },
} as const;

export type EventMode = keyof typeof EVENT_MODES;

export type FormEventDetails = {
  enabled: boolean;
  /** True when the event is announced before a date is locked. */
  tbd?: boolean;
  /** Amman datetime-local string ("YYYY-MM-DDTHH:mm") or date ("YYYY-MM-DD"). */
  startsAt?: string;
  /** Optional end Amman datetime-local string ("YYYY-MM-DDTHH:mm") or date ("YYYY-MM-DD"). */
  endsAt?: string;
  /** Whether to show time alongside date (defaults to true). */
  showTime?: boolean;
  /** Event format: in-person, online, or hybrid. */
  mode?: EventMode;
  /** Optional location / room / online venue. */
  location?: string;
  /** Optional meeting, Discord, or contest link. */
  url?: string;
};

export type TeamFinderPairingMode = "similar" | "balanced";
export type AllowedTeamSize = 1 | 2 | 3;

export type FormTeamFinderConfig = {
  enabled: boolean;
  /** Legacy max team size (1–3); superseded by `allowedSizes` when present. */
  teamSize?: number;
  /** Which team sizes are allowed to compete (e.g. [2, 3] means pairs or trios are okay, solo is not). */
  allowedSizes?: AllowedTeamSize[];
  /** Let solo students register to find a team (even if competing solo isn't allowed). Defaults to true when max size >= 2. */
  allowSoloSearch?: boolean;
  /** Let pairs of 2 search for a 3rd teammate (only relevant when 3 is allowed). Defaults to true. */
  allowPairSearch?: boolean;
  /** Whether to show automatic suggested team pairings on the Team Finder board (default true). */
  autoSuggest?: boolean;
  /** How solos are grouped: "similar" (close CF ratings) or "balanced" (snake-draft high+low mix). */
  pairingMode?: TeamFinderPairingMode;
  /** @deprecated Alias for allowPairSearch kept for backwards compatibility. */
  allowPairs?: boolean;
};

export type ResolvedTeamPolicy = {
  allowedSizes: AllowedTeamSize[];
  maxTeamSize: AllowedTeamSize;
  soloAllowedToCompete: boolean;
  pairAllowedToCompete: boolean;
  trioAllowedToCompete: boolean;
  allowSoloSearch: boolean;
  allowPairSearch: boolean;
  summary: string;
};

/** Normalize a FormTeamFinderConfig into clear, unambiguous team-size and search rules. */
export function resolveTeamPolicy(cfg?: FormTeamFinderConfig | null): ResolvedTeamPolicy {
  const legacyMax = (cfg?.teamSize === 1 || cfg?.teamSize === 2 || cfg?.teamSize === 3 ? cfg.teamSize : 3) as AllowedTeamSize;
  const rawSizes =
    cfg?.allowedSizes && cfg.allowedSizes.length > 0
      ? ([...new Set(cfg.allowedSizes)].filter((n): n is AllowedTeamSize => n === 1 || n === 2 || n === 3).sort() as AllowedTeamSize[])
      : legacyMax === 1
        ? ([1] as AllowedTeamSize[])
        : legacyMax === 2
          ? ([1, 2] as AllowedTeamSize[])
          : ([1, 2, 3] as AllowedTeamSize[]);

  const allowedSizes: AllowedTeamSize[] = rawSizes.length > 0 ? rawSizes : [1, 2, 3];
  const maxTeamSize = allowedSizes[allowedSizes.length - 1] ?? 3;
  const soloAllowedToCompete = allowedSizes.includes(1);
  const pairAllowedToCompete = allowedSizes.includes(2);
  const trioAllowedToCompete = allowedSizes.includes(3);

  const allowSoloSearch = maxTeamSize >= 2 && cfg?.allowSoloSearch !== false;
  const allowPairSearch = trioAllowedToCompete && (cfg?.allowPairSearch ?? cfg?.allowPairs) !== false;

  const sizeNames: Record<AllowedTeamSize, string> = { 1: "Solo (1)", 2: "Pairs (2)", 3: "Trios (3)" };
  const allowedText =
    allowedSizes.length === 1
      ? `${sizeNames[allowedSizes[0]]} only`
      : allowedSizes.length === 2
        ? `${sizeNames[allowedSizes[0]]} or ${sizeNames[allowedSizes[1]]}`
        : "Solo (1), Pairs (2), or Trios (3)";
  const disallowed = ([1, 2, 3] as AllowedTeamSize[]).filter((s) => !allowedSizes.includes(s));
  const summary =
    disallowed.length === 1 && disallowed[0] === 1
      ? `${allowedText} allowed · Solo not allowed`
      : `${allowedText} allowed`;

  return {
    allowedSizes,
    maxTeamSize,
    soloAllowedToCompete,
    pairAllowedToCompete,
    trioAllowedToCompete,
    allowSoloSearch,
    allowPairSearch,
    summary,
  };
}

export const TEAM_FINDER_STATUS_KEY = "_tf_status";
export const TEAM_FINDER_NOTE_KEY = "_tf_note";
export type TeamFinderStatus = "full" | "solo" | "need_1";

/** Infer the canonical Team Finder status from a standard registration-mode answer so contradictory states can't occur. */
export function deriveTeamFinderStatusFromMode(modeValue: unknown): TeamFinderStatus | null {
  if (typeof modeValue !== "string") return null;
  const lower = modeValue.trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes("solo")) return "solo";
  if (lower.includes("looking for a 3rd") || lower.includes("team of 2") || lower.includes("need 1") || lower.includes("pair")) {
    return "need_1";
  }
  if (lower.includes("full team")) return "full";
  return null;
}

export type FormBlock = {
  id: string;
  title: string;
  description?: string;
  /** Optional condition: show this entire block only when an earlier answer matches. */
  visibilityRule?: VisibilityRule;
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
  /** Optional automatic prefill for signed-in PSUT students (still editable). */
  prefill?: PrefillSource;
  /** Optional block grouping id within the parent section. */
  blockId?: string;
  /** Text validation rules (short_text / long_text / email / phone). */
  minLength?: number;
  maxLength?: number;
  digitsOnly?: boolean;
  /** Reject duplicate answers (case-insensitive) compared to other responses on this form. */
  uniqueAcrossResponses?: boolean;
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
  /** Optional reusable/duplicatable field blocks within this section. */
  blocks?: FormBlock[];
  questions: FormQuestion[];
};

export type FormSchema = {
  version: 1;
  /** Optional dynamic event schedule/location header toggled in the builder. */
  eventDetails?: FormEventDetails;
  /** Allow signed-in students to edit their submitted response while the form is open. */
  allowEdit?: boolean;
  /** Show a site-wide banner at the top of Arena while this form is open (defaults to true). */
  showBanner?: boolean;
  /** Optional short 1-line highlight text shown in the top site-wide banner. */
  bannerNote?: string;
  /** Optional contest Team Finder ("searching for team" board & suggestions). */
  teamFinder?: FormTeamFinderConfig;
  /** Free capacity spots (and reopen a full form) when a team or member declines attendance. */
  reopenOnDecline?: boolean;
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
const prefillValues = Object.keys(PREFILL_SOURCES) as [PrefillSource, ...PrefillSource[]];
const eventModeValues = Object.keys(EVENT_MODES) as [EventMode, ...EventMode[]];

const eventDetailsSchema: z.ZodType<FormEventDetails> = z.object({
  enabled: z.boolean(),
  tbd: z.boolean().optional(),
  startsAt: z.string().trim().max(40).optional(),
  endsAt: z.string().trim().max(40).optional(),
  showTime: z.boolean().optional(),
  mode: z.enum(eventModeValues).optional(),
  location: z.string().trim().max(200).optional(),
  url: z.string().trim().max(300).optional(),
});

const teamFinderSchema: z.ZodType<FormTeamFinderConfig> = z.object({
  enabled: z.boolean(),
  teamSize: z.number().int().min(1).max(3).optional(),
  allowedSizes: z.array(z.union([z.literal(1), z.literal(2), z.literal(3)])).min(1).max(3).optional(),
  allowSoloSearch: z.boolean().optional(),
  allowPairSearch: z.boolean().optional(),
  autoSuggest: z.boolean().optional(),
  pairingMode: z.enum(["similar", "balanced"]).optional(),
  allowPairs: z.boolean().optional(),
});

const blockSchema: z.ZodType<FormBlock> = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().max(160),
  description: z.string().trim().max(600).optional(),
  visibilityRule: visibilityRuleSchema.optional(),
});

export const questionSchema: z.ZodType<FormQuestion> = z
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
    prefill: z.enum(prefillValues).optional(),
    blockId: z.string().trim().min(1).max(64).optional(),
    minLength: z.number().int().min(1).max(5000).optional(),
    maxLength: z.number().int().min(1).max(5000).optional(),
    digitsOnly: z.boolean().optional(),
    uniqueAcrossResponses: z.boolean().optional(),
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
    if (q.minLength != null && q.maxLength != null && q.minLength > q.maxLength) {
      ctx.addIssue({ code: "custom", message: `"${q.label}" min length cannot exceed max length.` });
    }
  });

const sectionSchema: z.ZodType<FormSection> = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().max(200),
  description: z.string().trim().max(2000).optional(),
  afterAction: branchTargetSchema,
  blocks: z.array(blockSchema).max(40).optional(),
  questions: z.array(questionSchema).max(100),
});

export const formSchemaValidator: z.ZodType<FormSchema> = z
  .object({
    version: z.literal(1),
    eventDetails: eventDetailsSchema.optional(),
    allowEdit: z.boolean().optional(),
    showBanner: z.boolean().optional(),
    bannerNote: z.string().trim().max(160).optional(),
    teamFinder: teamFinderSchema.optional(),
    reopenOnDecline: z.boolean().optional(),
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
      const blockIds = new Set<string>();
      for (const b of sec.blocks ?? []) {
        if (blockIds.has(b.id)) {
          ctx.addIssue({ code: "custom", message: "Duplicate block id." });
        }
        blockIds.add(b.id);
      }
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

/** Generate a short stable id for sections, blocks, questions and options. */
export function makeId(prefix: string): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const time = Date.now().toString(36).slice(-4);
  return `${prefix}_${time}${rand}`;
}

export function allQuestions(schema: FormSchema): FormQuestion[] {
  return schema.sections.flatMap((s) => s.questions);
}

// ---------------------------------------------------------------------------
// Student prefill, dynamic event schedule, deadline formatting, and blocks
// ---------------------------------------------------------------------------

export type PrefillViewer = {
  name: string;
  email: string;
  handle: string | null;
};

/**
 * Extract the PSUT student ID digits from a student email local part,
 * e.g. `moh20241012@std.psut.edu.jo` -> `"20241012"`.
 */
export function extractStudentIdFromEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf("@");
  if (at <= 0) return null;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (domain !== "std.psut.edu.jo") return null;
  // Standard PSUT IDs are 8 digits starting with 20xx (e.g. 20241012).
  const psutMatch = local.match(/(?:^|\D)(20\d{6})(?:\D|$)/);
  if (psutMatch) return psutMatch[1];
  const fallback = local.match(/(?:^|\D)(\d{7,10})(?:\D|$)/);
  return fallback ? fallback[1] : null;
}

const STUDENT_ID_LABEL_RE = /\b(?:student\s*id|university\s*id|uni\s*id|academic\s*id|sid)\b/i;
const EMAIL_LABEL_RE = /\be-?mail\b/i;

/** Question IDs in `schema` that store a student ID (submitter or teammate). */
export function studentIdQuestionIds(schema: FormSchema): string[] {
  return allQuestions(schema)
    .filter(
      (q) =>
        (q.type === "short_text" || q.type === "number") &&
        ((q.digitsOnly && q.uniqueAcrossResponses) ||
          q.prefill === "student_id" ||
          STUDENT_ID_LABEL_RE.test(q.label)),
    )
    .map((q) => q.id);
}

/** Question IDs in `schema` that store an email address. */
export function emailQuestionIds(schema: FormSchema): string[] {
  return allQuestions(schema)
    .filter(
      (q) =>
        (q.type === "email" || q.type === "short_text") &&
        (q.type === "email" || q.prefill === "email" || EMAIL_LABEL_RE.test(q.label)),
    )
    .map((q) => q.id);
}

export type RegisteredIdentifiers = {
  userIds: Set<string>;
  studentIds: Set<string>;
  emails: Set<string>;
};

/**
 * Collect normalized user IDs, student IDs, and emails mentioned across all responses on a form
 * (including teammate slots), so students signed up by someone else are recognized as done.
 */
export function collectRegisteredIdentifiers(
  schema: FormSchema,
  responses: ReadonlyArray<{
    userId?: string | null;
    answers: FormAnswers;
    respondentEmail?: string | null;
    userEmail?: string | null;
  }>,
): RegisteredIdentifiers {
  const sidIds = studentIdQuestionIds(schema);
  const mailIds = emailQuestionIds(schema);
  const userIds = new Set<string>();
  const studentIds = new Set<string>();
  const emails = new Set<string>();

  const recordEmail = (raw: string | null | undefined) => {
    if (!raw) return;
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) return;
    emails.add(trimmed);
    const sid = extractStudentIdFromEmail(trimmed);
    if (sid) studentIds.add(sid);
  };

  for (const r of responses) {
    if (r.userId) userIds.add(r.userId);
    recordEmail(r.respondentEmail);
    recordEmail(r.userEmail);

    for (const qid of sidIds) {
      const val = r.answers[qid];
      if (typeof val !== "string" && typeof val !== "number") continue;
      const trimmed = String(val).trim().toLowerCase();
      if (!trimmed) continue;
      if (trimmed.includes("@")) {
        recordEmail(trimmed);
      } else {
        studentIds.add(trimmed);
        // Also normalize common non-strict formats like "moh20241012" or "2024-1012".
        const compact = trimmed.replace(/[\s-]+/g, "");
        if (/^\d{7,10}$/.test(compact)) {
          studentIds.add(compact);
        } else {
          const embedded = compact.match(/(?:^|\D)(20\d{6})(?:\D|$)/);
          if (embedded) studentIds.add(embedded[1]);
        }
      }
    }

    for (const qid of mailIds) {
      const val = r.answers[qid];
      if (typeof val !== "string") continue;
      if (val.includes("@")) recordEmail(val);
    }
  }

  return { userIds, studentIds, emails };
}

/**
 * True when `email` (or the PSUT student ID embedded in it) matches someone
 * already registered in `registered`.
 */
export function isEmailRegisteredInForm(
  email: string | null | undefined,
  registered: RegisteredIdentifiers,
): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  if (registered.emails.has(normalized)) return true;
  const sid = extractStudentIdFromEmail(normalized);
  return Boolean(sid && registered.studentIds.has(sid));
}

/**
 * True when a user submitted directly OR their email / PSUT student ID appears in another response.
 */
export function isUserRegisteredInForm(
  userId: string | null | undefined,
  email: string | null | undefined,
  registered: RegisteredIdentifiers,
): boolean {
  if (userId && registered.userIds.has(userId)) return true;
  return isEmailRegisteredInForm(email, registered);
}


export function resolvePrefillValue(
  source: PrefillSource | undefined,
  viewer: PrefillViewer | null | undefined,
): string | null {
  if (!viewer || !source || source === "none") return null;
  if (source === "full_name") return viewer.name.trim() || null;
  if (source === "student_id") return extractStudentIdFromEmail(viewer.email);
  if (source === "email") return viewer.email.trim() || null;
  if (source === "cf_handle") return viewer.handle?.trim() || null;
  return null;
}

export function prefillAnswersForSchema(
  schema: FormSchema,
  viewer: PrefillViewer | null | undefined,
): { answers: FormAnswers; prefilledIds: Set<string> } {
  const answers: FormAnswers = {};
  const prefilledIds = new Set<string>();
  if (!viewer) return { answers, prefilledIds };
  for (const q of allQuestions(schema)) {
    const val = resolvePrefillValue(q.prefill, viewer);
    if (!val) continue;
    const candidate: FormAnswerValue | null =
      q.type === "number" ? (Number.isFinite(Number(val)) ? Number(val) : null) : val;
    if (candidate === null) continue;
    answers[q.id] = candidate;
    // Only lock the field if the auto-filled value passes the question's validation rules.
    if (validateQuestionAnswer(q, candidate).ok) {
      prefilledIds.add(q.id);
    }
  }
  return { answers, prefilledIds };
}

const AMMAN_DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Amman",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const AMMAN_DATE_TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Amman",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const AMMAN_TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Amman",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function parseAmmanInputDate(raw: string | undefined): Date | null {
  if (!raw) return null;
  const s = raw.trim();
  const dt = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/);
  if (dt) {
    const d = new Date(`${dt[1]}T${dt[2]}:00+03:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const day = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (day) {
    const d = new Date(`${day[1]}T12:00:00+03:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function safeHttpUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  try {
    const parsed = new URL(s);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Format toggled Event Details into concise, readable schedule, mode, location, and link. */
export function formatEventSchedule(details: FormEventDetails | null | undefined): {
  when: string | null;
  location: string | null;
  modeLabel: string | null;
  url: string | null;
} | null {
  if (!details?.enabled) return null;
  const showTime = details.showTime !== false;
  const start = details.tbd ? null : parseAmmanInputDate(details.startsAt);
  const end = details.tbd ? null : parseAmmanInputDate(details.endsAt);
  const location = details.location?.trim() || null;
  const modeLabel = details.mode ? EVENT_MODES[details.mode].label : null;
  const url = safeHttpUrl(details.url);

  let when: string | null = details.tbd ? "Date & time TBD" : null;
  if (start) {
    const startDay = details.startsAt!.slice(0, 10);
    const endDay = details.endsAt?.slice(0, 10);
    const hasStartTime = showTime && details.startsAt!.includes("T");
    const hasEndTime = showTime && Boolean(details.endsAt?.includes("T"));

    if (end && end > start) {
      if (startDay === endDay && hasStartTime && hasEndTime) {
        when = `${AMMAN_DATE_TIME_FMT.format(start)} – ${AMMAN_TIME_FMT.format(end)} (Amman)`;
      } else if (hasStartTime && hasEndTime) {
        when = `${AMMAN_DATE_TIME_FMT.format(start)} – ${AMMAN_DATE_TIME_FMT.format(end)} (Amman)`;
      } else if (startDay === endDay) {
        when = AMMAN_DATE_FMT.format(start);
      } else {
        when = `${AMMAN_DATE_FMT.format(start)} – ${AMMAN_DATE_FMT.format(end)}`;
      }
    } else if (hasStartTime) {
      when = `${AMMAN_DATE_TIME_FMT.format(start)} (Amman)`;
    } else {
      when = AMMAN_DATE_FMT.format(start);
    }
  }

  if (!when && !location && !modeLabel && !url) return null;
  return { when, location, modeLabel, url };
}

export type DeadlineSummary = {
  label: string;
  countdown: string;
  urgency: "normal" | "soon" | "urgent" | "closed";
};

/** Describe a form closing deadline with Amman timestamp, human countdown, and urgency tier. */
export function describeDeadline(closesAt: Date | string | null | undefined, now = new Date()): DeadlineSummary | null {
  if (!closesAt) return null;
  const date = typeof closesAt === "string" ? parseAmmanInputDate(closesAt) ?? new Date(closesAt) : closesAt;
  if (Number.isNaN(date.getTime())) return null;

  const label = `${AMMAN_DATE_TIME_FMT.format(date)} (Amman)`;
  const diffMs = date.getTime() - now.getTime();
  if (diffMs <= 0) {
    return { label, countdown: "Closed", urgency: "closed" };
  }

  const totalMin = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;

  let countdown: string;
  if (days >= 2) {
    countdown = `Closes in ${days}d ${remHours}h`;
  } else if (hours >= 1) {
    countdown = mins > 0 && hours < 12 ? `Closes in ${hours}h ${mins}m` : `Closes in ${hours}h`;
  } else {
    countdown = `Closes in ${Math.max(1, totalMin)}m`;
  }

  const urgency: DeadlineSummary["urgency"] =
    hours < 6 ? "urgent" : hours < 24 ? "soon" : "normal";

  return { label, countdown, urgency };
}

export type SectionRenderItem =
  | { kind: "question"; question: FormQuestion; qIdx: number }
  | { kind: "block"; block: FormBlock; questions: { question: FormQuestion; qIdx: number }[] };

/**
 * Group consecutive questions that share a valid `blockId` into ordered block items
 * while preserving standalone questions and empty blocks in place.
 */
export function groupSectionItems(section: FormSection): SectionRenderItem[] {
  const blockMap = new Map<string, FormBlock>();
  for (const b of section.blocks ?? []) blockMap.set(b.id, b);

  const items: SectionRenderItem[] = [];
  const placedBlocks = new Set<string>();

  for (let qIdx = 0; qIdx < section.questions.length; qIdx++) {
    const q = section.questions[qIdx];
    const block = q.blockId ? blockMap.get(q.blockId) : undefined;
    if (!block) {
      items.push({ kind: "question", question: q, qIdx });
      continue;
    }
    const last = items[items.length - 1];
    if (last && last.kind === "block" && last.block.id === block.id) {
      last.questions.push({ question: q, qIdx });
    } else {
      placedBlocks.add(block.id);
      items.push({ kind: "block", block, questions: [{ question: q, qIdx }] });
    }
  }

  // Append any empty blocks so managers can still add fields into them in the builder.
  for (const b of section.blocks ?? []) {
    if (!placedBlocks.has(b.id)) {
      items.push({ kind: "block", block: b, questions: [] });
    }
  }

  return items;
}

/** Smartly increment trailing numbers when duplicating a block (e.g. "Team Member 2" -> "Team Member 3"). */
export function nextIncrementedTitle(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return "Block (Copy)";
  const match = trimmed.match(/^(.*?)(\d+)$/);
  if (match) {
    return `${match[1]}${Number(match[2]) + 1}`;
  }
  return `${trimmed} (Copy)`;
}

// ---------------------------------------------------------------------------
// Conditional visibility & section branching engine
// ---------------------------------------------------------------------------

function evaluateVisibilityRule(rule: VisibilityRule | undefined, answers: FormAnswers): boolean {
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

/** True if a block should be shown given the current answers. */
export function isBlockVisible(block: FormBlock, answers: FormAnswers): boolean {
  return evaluateVisibilityRule(block.visibilityRule, answers);
}

/** True if a question (and its parent block, if any) should be shown given the current answers. */
export function isQuestionVisible(
  question: FormQuestion,
  answers: FormAnswers,
  blocks?: FormBlock[],
): boolean {
  if (question.blockId && blocks?.length) {
    const parent = blocks.find((b) => b.id === question.blockId);
    if (parent && !isBlockVisible(parent, answers)) return false;
  }
  return evaluateVisibilityRule(question.visibilityRule, answers);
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
    if (!isQuestionVisible(q, answers, section.blocks)) continue;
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

export function isValidEmailAddress(raw: string): boolean {
  const s = raw.trim();
  return s.length > 0 && s.length <= 254 && EMAIL_RE.test(s);
}

/**
 * Resolve a guest respondent's email from an explicit guest email input or the
 * first answered `email`-type question in the form. Returns a normalized
 * lowercase email or null.
 */
export function extractRespondentEmail(
  schema: FormSchema,
  answers: FormAnswers,
  guestEmail?: string | null,
): string | null {
  if (typeof guestEmail === "string" && isValidEmailAddress(guestEmail)) {
    return guestEmail.trim().toLowerCase();
  }
  for (const q of allQuestions(schema)) {
    if (q.type !== "email") continue;
    const raw = answers[q.id];
    if (typeof raw === "string" && isValidEmailAddress(raw)) {
      return raw.trim().toLowerCase();
    }
  }
  return null;
}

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

  if (q.type === "short_text" || q.type === "long_text" || q.type === "email" || q.type === "phone") {
    if (q.digitsOnly && !/^\d+$/.test(str)) {
      return { ok: false, error: "Enter numbers only (digits 0–9)." };
    }
    if (q.minLength != null && q.maxLength != null && q.minLength === q.maxLength && str.length !== q.minLength) {
      return { ok: false, error: `Must be exactly ${q.minLength} characters.` };
    }
    if (q.minLength != null && str.length < q.minLength) {
      return { ok: false, error: `Must be at least ${q.minLength} characters.` };
    }
    if (q.maxLength != null && str.length > q.maxLength) {
      return { ok: false, error: `Keep it at most ${q.maxLength} characters.` };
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
    if (!isQuestionVisible(q, answers, section.blocks)) continue;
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
      if (!isQuestionVisible(q, draft, section.blocks)) continue;
      const res = validateQuestionAnswer(q, rawAnswers[q.id]);
      if (!res.ok) {
        errors[q.id] = res.error;
        if (!firstErrorSectionId) firstErrorSectionId = section.id;
      } else if (res.value !== undefined) {
        cleaned[q.id] = res.value;
      }
    }
  }

  if (schema.teamFinder?.enabled) {
    const rawTf = rawAnswers[TEAM_FINDER_STATUS_KEY];
    if (rawTf === "solo" || rawTf === "need_1" || rawTf === "full") {
      cleaned[TEAM_FINDER_STATUS_KEY] = rawTf;
    }
    const rawNote = rawAnswers[TEAM_FINDER_NOTE_KEY];
    if (typeof rawNote === "string" && rawNote.trim()) {
      cleaned[TEAM_FINDER_NOTE_KEY] = rawNote.trim().slice(0, 240);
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

/** Escape one CSV/TSV cell with formula-injection protection via `@pxl/server/csv`. */
export function escapeSpreadsheetCell(v: unknown, delimiter: "," | "\t" = ","): string {
  const normalized: CsvCell =
    v == null || typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "bigint" || v instanceof Date
      ? (v as CsvCell)
      : String(v);
  if (delimiter === "\t") {
    return escapeTsvCell(normalized);
  }
  return escapeCsvCell(normalized, { alwaysQuote: true });
}

export type ExportableResponseRow = {
  submittedAt: string | Date;
  accountHandle?: string | null;
  accountName?: string | null;
  accountEmail?: string | null;
  answers: FormAnswers;
  assignedTeam?: string | null;
  assignedTeammates?: string | null;
  attendanceStatus?: string | null;
  attendanceDeclineScope?: string | null;
  attendanceNote?: string | null;
};

/** Build a CSV or TSV (Google Sheets pasteable) table of all responses. */
export function buildResponsesExport(
  questions: FormQuestion[],
  rows: ExportableResponseRow[],
  delimiter: "," | "\t" = ",",
): string {
  const hasAssignedTeams = rows.some((r) => Boolean(r.assignedTeam));
  const hasAttendance = rows.some((r) => Boolean(r.attendanceStatus || r.attendanceDeclineScope));
  const header = [
    "Submitted At",
    "Handle",
    "Name",
    "Email",
    ...(hasAssignedTeams ? ["Assigned Team", "Assigned Teammates"] : []),
    ...(hasAttendance ? ["Attendance Status", "Attendance Note"] : []),
    ...questions.map((q) => q.label),
  ];
  const lines = [header.map((h) => escapeSpreadsheetCell(h, delimiter)).join(delimiter)];
  for (const r of rows) {
    const baseStatus = r.attendanceStatus ?? "not_sent";
    const formattedStatus =
      r.attendanceDeclineScope === "member" ? `${baseStatus} (1 member out)` : baseStatus;
    const cells = [
      r.submittedAt,
      r.accountHandle ?? "",
      r.accountName ?? "",
      r.accountEmail ?? "",
      ...(hasAssignedTeams ? [r.assignedTeam ?? "", r.assignedTeammates ?? ""] : []),
      ...(hasAttendance ? [formattedStatus, r.attendanceNote ?? ""] : []),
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
// Reusable field block templates (built-in + club-saved)
// ---------------------------------------------------------------------------

export type FormBlockTemplateQuestion = Omit<FormQuestion, "id" | "blockId">;

export type FormBlockTemplate = {
  id: string;
  name: string;
  blurb: string;
  title: string;
  description?: string;
  questions: FormBlockTemplateQuestion[];
  /** True for templates saved in the database by club managers. */
  isCustom?: boolean;
};

export const FORM_BLOCK_TEMPLATES: FormBlockTemplate[] = [
  {
    id: "blk_student_identity",
    name: "Student Identity",
    blurb: "Full Name & Student ID, auto-filled from PSUT Google account.",
    title: "Your Info",
    questions: [
      { type: "short_text", label: "Full Name", required: true, placeholder: "Your full name", prefill: "full_name" },
      { type: "short_text", label: "Student ID", required: true, placeholder: "e.g. 20241012", prefill: "student_id" },
    ],
  },
  {
    id: "blk_teammate",
    name: "Teammate Info",
    blurb: "Full Name, Student ID & Codeforces Handle — easy to duplicate per member.",
    title: "Team Member 2",
    questions: [
      { type: "short_text", label: "Full Name", required: true, placeholder: "Teammate's full name" },
      { type: "short_text", label: "Student ID", required: true, placeholder: "e.g. 20241012" },
      { type: "short_text", label: "Codeforces Handle", required: false, placeholder: "Optional" },
    ],
  },
  {
    id: "blk_contact",
    name: "Contact Details",
    blurb: "Phone number & university email (auto-filled).",
    title: "Contact Details",
    questions: [
      { type: "phone", label: "Phone Number", required: true, placeholder: "07X XXX XXXX" },
      { type: "email", label: "University Email", required: true, prefill: "email" },
    ],
  },
  {
    id: "blk_blank",
    name: "Blank Block",
    blurb: "Create your own multi-field block to duplicate or save as a template.",
    title: "Custom Block",
    questions: [
      { type: "short_text", label: "Field 1", required: false },
    ],
  },
];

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

// ---------------------------------------------------------------------------
// Contest Team Finder matching & suggestions
// ---------------------------------------------------------------------------

export type TeamSeekerTeammate = {
  name: string;
  studentId?: string | null;
  handle?: string | null;
  rating?: number | null;
  email?: string | null;
  discordId?: string | null;
};

export type TeamSeeker = {
  responseId: string;
  userId: string | null;
  name: string;
  handle: string | null;
  rating: number | null;
  email: string | null;
  discordId?: string | null;
  status: "solo" | "need_1";
  teamName?: string | null;
  note?: string | null;
  teammate?: TeamSeekerTeammate | null;
};

export type SuggestedTeam = {
  label: string;
  members: TeamSeeker[];
  avgRating: number | null;
};

/**
 * Suggest teams from students looking for teammates:
 * 1. Matches each 2-person pair (`need_1`) with the closest-rating `solo` player.
 * 2. Groups remaining `solo` players into teams of `teamSize`:
 *    - `similar`: adjacent ratings grouped together
 *    - `balanced`: snake-draft (pairs strongest + weakest for even team averages)
 */
export function suggestTeamsFromSeekers(
  seekers: TeamSeeker[],
  teamSize = 3,
  pairingMode: TeamFinderPairingMode = "similar",
): SuggestedTeam[] {
  if (teamSize <= 1) return [];
  const size = Math.max(2, Math.min(3, Math.round(teamSize)));
  const pairs = seekers.filter((s) => s.status === "need_1");
  const solos = [...seekers.filter((s) => s.status === "solo")].sort((a, b) => (b.rating ?? 800) - (a.rating ?? 800));
  const usedSoloIds = new Set<string>();
  const suggestions: SuggestedTeam[] = [];

  const avg = (list: TeamSeeker[]) => {
    const rated: number[] = [];
    for (const m of list) {
      if (m.rating != null) rated.push(m.rating);
      if (m.teammate?.rating != null) rated.push(m.teammate.rating);
    }
    if (!rated.length) return null;
    return Math.round(rated.reduce((s, r) => s + r, 0) / rated.length);
  };

  if (size >= 3) {
    for (const pair of pairs) {
      const target = avg([pair]) ?? 1000;
      let bestIdx = -1;
      let bestDiff = Infinity;
      for (let i = 0; i < solos.length; i++) {
        if (usedSoloIds.has(solos[i].responseId)) continue;
        const diff = Math.abs((solos[i].rating ?? 1000) - target);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        const picked = solos[bestIdx];
        usedSoloIds.add(picked.responseId);
        const members = [pair, picked];
        suggestions.push({
          label: pair.teamName ? `${pair.teamName} + 1` : `Pair + ${picked.name}`,
          members,
          avgRating: avg(members),
        });
      }
    }
  }

  const remainingSolos = solos.filter((s) => !usedSoloIds.has(s.responseId));
  let teamNum = 1;

  if (pairingMode === "balanced" && remainingSolos.length >= size * 2) {
    const numTeams = Math.floor(remainingSolos.length / size);
    const buckets: TeamSeeker[][] = Array.from({ length: numTeams }, () => []);
    for (let idx = 0; idx < numTeams * size; idx++) {
      const round = Math.floor(idx / numTeams);
      const pos = idx % numTeams;
      const bucketIdx = round % 2 === 0 ? pos : numTeams - 1 - pos;
      buckets[bucketIdx].push(remainingSolos[idx]);
    }
    for (const members of buckets) {
      suggestions.push({
        label: `Suggested Team ${teamNum++}`,
        members,
        avgRating: avg(members),
      });
    }
    const leftovers = remainingSolos.slice(numTeams * size);
    if (leftovers.length >= 2) {
      suggestions.push({
        label: `Suggested Team ${teamNum++}`,
        members: leftovers,
        avgRating: avg(leftovers),
      });
    }
  } else {
    for (let i = 0; i < remainingSolos.length; i += size) {
      const chunk = remainingSolos.slice(i, i + size);
      if (chunk.length < 2) break;
      suggestions.push({
        label: `Suggested Team ${teamNum++}`,
        members: chunk,
        avgRating: avg(chunk),
      });
    }
  }

  return suggestions;
}

export const FORM_TEMPLATES: FormTemplate[] = [
  {
    id: "blank",
    name: "Blank form",
    blurb: "Start from scratch with one section and auto-filled Full Name.",
    category: "event",
    access: "signed_in",
    title: "",
    description: "",
    confirmationMessage: "Thanks! Your response has been recorded.",
    schema: {
      version: 1,
      allowEdit: true,
      sections: [
        {
          id: "sec_1",
          title: "",
          description: "",
          afterAction: "continue",
          questions: [
            {
              id: "q_1",
              type: "short_text",
              label: "Full Name",
              required: true,
              placeholder: "Your full name",
              prefill: "full_name",
            },
          ],
        },
      ],
    },
  },
  {
    id: "contest",
    name: "Contest / Tournament Registration",
    blurb: "Block-based registration with Team Finder, dynamic event details, and smart Member 2/3 blocks.",
    category: "contest",
    access: "signed_in",
    title: "Programming Contest Registration",
    description: "Register Solo (we'll pair you up), as a Pair looking for a 3rd, or as a Full Team.",
    confirmationMessage: "You're registered! Watch Discord and Arena announcements for final room assignments.",
    schema: {
      version: 1,
      allowEdit: true,
      teamFinder: { enabled: true, teamSize: 3 },
      eventDetails: {
        enabled: true,
        showTime: true,
        mode: "in_person",
        location: "",
      },
      sections: [
        {
          id: "sec_main",
          title: "",
          description: "",
          afterAction: "submit",
          blocks: [
            { id: "blk_me", title: "Your Info" },
            {
              id: "blk_m2",
              title: "Team Member 2",
              visibilityRule: { questionId: "q_mode", operator: "not_equals", value: "Solo (Looking for a team)" },
            },
            {
              id: "blk_m3",
              title: "Team Member 3",
              description: "Only needed for a full 3-member team.",
              visibilityRule: { questionId: "q_mode", operator: "equals", value: "Full Team (3 members)" },
            },
          ],
          questions: [
            { id: "q_name", type: "short_text", label: "Full Name", required: true, prefill: "full_name", blockId: "blk_me" },
            {
              id: "q_sid",
              type: "short_text",
              label: "Your Student ID",
              required: true,
              placeholder: "e.g. 20241012",
              prefill: "student_id",
              digitsOnly: true,
              minLength: 8,
              maxLength: 8,
              uniqueAcrossResponses: true,
              blockId: "blk_me",
            },
            {
              id: "q_mode",
              type: "single_choice",
              label: "How would you like to register?",
              required: true,
              options: [
                { id: "opt_solo", label: "Solo (Looking for a team)" },
                { id: "opt_pair", label: "Team of 2 (Looking for a 3rd)" },
                { id: "opt_team", label: "Full Team (3 members)" },
              ],
            },
            {
              id: "q_tname",
              type: "short_text",
              label: "Team Name",
              required: true,
              uniqueAcrossResponses: true,
              visibilityRule: { questionId: "q_mode", operator: "not_equals", value: "Solo (Looking for a team)" },
            },
            { id: "q_m2_name", type: "short_text", label: "Full Name", required: true, blockId: "blk_m2" },
            {
              id: "q_m2_sid",
              type: "short_text",
              label: "Student ID",
              required: true,
              placeholder: "e.g. 20241012",
              digitsOnly: true,
              minLength: 8,
              maxLength: 8,
              uniqueAcrossResponses: true,
              blockId: "blk_m2",
            },
            { id: "q_m3_name", type: "short_text", label: "Full Name", required: true, blockId: "blk_m3" },
            {
              id: "q_m3_sid",
              type: "short_text",
              label: "Student ID",
              required: true,
              placeholder: "e.g. 20241012",
              digitsOnly: true,
              minLength: 8,
              maxLength: 8,
              uniqueAcrossResponses: true,
              blockId: "blk_m3",
            },
          ],
        },
      ],
    },
  },
  {
    id: "event",
    name: "Event & Activity RSVP",
    blurb: "Dynamic event date/time/location + conditional follow-up questions.",
    category: "event",
    access: "public",
    title: "ACM Chapter Event RSVP",
    description: "Confirm your attendance below! Non-ACM PSUT students are welcome too.",
    confirmationMessage: "See you there! Be on time and bring your friends.",
    schema: {
      version: 1,
      eventDetails: {
        enabled: true,
        showTime: true,
        location: "",
      },
      sections: [
        {
          id: "sec_rsvp",
          title: "",
          description: "",
          afterAction: "submit",
          blocks: [{ id: "blk_student", title: "Student Info" }],
          questions: [
            { id: "q_sname", type: "short_text", label: "Student Name", required: true, prefill: "full_name", blockId: "blk_student" },
            { id: "q_ssid", type: "short_text", label: "Student ID", required: true, prefill: "student_id", blockId: "blk_student" },
            { id: "q_phone", type: "phone", label: "Phone Number", required: true, placeholder: "07X XXX XXXX", blockId: "blk_student" },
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
    blurb: "Collect auto-filled student info, interests, experience level, and motivation.",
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
          blocks: [{ id: "blk_you", title: "Student Identity" }],
          questions: [
            { id: "q_mname", type: "short_text", label: "Full Name", required: true, prefill: "full_name", blockId: "blk_you" },
            { id: "q_msid", type: "short_text", label: "Student ID", required: true, prefill: "student_id", blockId: "blk_you" },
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

/**
 * Sanitize admin/manager edits to an existing form response against the form schema.
 * Preserves internal metadata keys (e.g. `_team_finder_status`) and coerces each
 * question's value to its expected type without enforcing student-side required gates
 * so admins can fix typos, add missing teammate details, or clear invalid entries.
 */
export function sanitizeAdminEditedAnswers(
  schema: FormSchema,
  incoming: Record<string, unknown>,
  existing?: FormAnswers | null,
): FormAnswers {
  const out: FormAnswers = {};

  // Preserve internal underscore-prefixed metadata keys (e.g. TEAM_FINDER_STATUS_KEY) unless overridden.
  if (existing) {
    for (const [k, v] of Object.entries(existing)) {
      if (k.startsWith("_") && v !== undefined) {
        out[k] = v;
      }
    }
  }
  for (const [k, v] of Object.entries(incoming)) {
    if (k.startsWith("_") && typeof v === "string" && v.trim()) {
      out[k] = v.trim().slice(0, 100);
    }
  }

  for (const sec of schema.sections) {
    for (const q of sec.questions) {
      const raw = incoming[q.id];
      if (raw === undefined || raw === null) continue;

      if (q.type === "multiple_choice") {
        const list = Array.isArray(raw) ? raw : typeof raw === "string" && raw.trim() ? [raw] : [];
        const cleaned = Array.from(
          new Set(
            list
              .map((item) => (typeof item === "string" ? item.trim().slice(0, 300) : ""))
              .filter(Boolean),
          ),
        );
        if (cleaned.length > 0) out[q.id] = cleaned;
      } else if (q.type === "number" || q.type === "linear_scale") {
        if (typeof raw === "number" && Number.isFinite(raw)) {
          out[q.id] = raw;
        } else if (typeof raw === "string" && raw.trim() !== "") {
          const n = Number(raw.trim());
          if (Number.isFinite(n)) out[q.id] = n;
        }
      } else {
        const s = typeof raw === "string" ? raw.trim() : typeof raw === "number" && Number.isFinite(raw) ? String(raw) : "";
        if (s) {
          out[q.id] = s.slice(0, q.type === "long_text" ? 4000 : 500);
        }
      }
    }
  }

  return out;
}

