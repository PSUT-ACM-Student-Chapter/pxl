// Pure domain rules for ICPC contests: username/passcode generation,
// lab/seat capacity allocation, Arena Forms & CSV team import, and balloon awards.

import { randomInt } from "node:crypto";
import type { IcpcJudgingMode } from "@pxl/ide-protocol/icpc";
import type { IcpcBalloonRules } from "@/db/schema";
import { extractStudentIdFromEmail } from "./form-schema";

export type { IcpcJudgingMode };

const PASSCODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // excludes 0/O/1/I/l

/** Generate a human-typable 8-char passcode formatted as XXXX-XXXX. */
export function generateHumanPasscode(rng: (max: number) => number = (max) => randomInt(max)): string {
  const chars: string[] = [];
  for (let i = 0; i < 8; i++) {
    chars.push(PASSCODE_ALPHABET[rng(PASSCODE_ALPHABET.length)]);
  }
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

/** Normalize typed desk passcode input (uppercases and accepts XXXX-XXXX, XXXX XXXX, or XXXXXXXX). */
export function normalizePasscodeInput(raw: string): string {
  const upper = raw.trim().toUpperCase();
  const m = upper.match(/^([A-Z0-9]{4})[\s-]?([A-Z0-9]{4})$/);
  return m ? `${m[1]}-${m[2]}` : upper;
}

/** Generate a short uppercase contest login code for /c/<shortCode> from a slug or title. */
export function generateContestShortCode(input: string): string {
  const stripped = input.toUpperCase().replace(/[^A-Z0-9]+/g, "");
  if (stripped.length < 3) return `ICPC${randomInt(100, 1000)}`;
  if (stripped.length <= 8) return stripped;
  const trailingDigits = stripped.match(/^([A-Z0-9]*[A-Z])(\d{1,4})$/);
  if (trailingDigits && trailingDigits[1].length >= 2) {
    const [, prefix, digits] = trailingDigits;
    return `${prefix.slice(0, 8 - digits.length)}${digits}`;
  }
  return stripped.slice(0, 8);
}

/** Pick an 8-char max uppercase short code that does not collide with any code in `taken`. */
export function resolveUniqueContestShortCode(
  input: string,
  taken: ReadonlySet<string>,
  rng: (max: number) => number = (max) => randomInt(max),
): string {
  const takenUpper = new Set<string>();
  for (const code of taken) takenUpper.add(code.toUpperCase());

  const base = generateContestShortCode(input);
  if (!takenUpper.has(base)) return base;

  for (let n = 2; n <= 99; n++) {
    const suffix = String(n);
    const candidate = `${base.slice(0, Math.max(1, 8 - suffix.length))}${suffix}`;
    if (!takenUpper.has(candidate)) return candidate;
  }

  const prefix = base.slice(0, 4);
  for (let attempt = 0; attempt < 32; attempt++) {
    let tail = "";
    for (let i = 0; i < 4; i++) {
      tail += PASSCODE_ALPHABET[rng(PASSCODE_ALPHABET.length)];
    }
    const candidate = `${prefix}${tail}`;
    if (!takenUpper.has(candidate)) return candidate;
  }

  return `${prefix}${String(Date.now()).slice(-4)}`;
}

type PgLikeError = {
  code?: string;
  constraint?: string;
  cause?: PgLikeError;
};

/** Translate Postgres / Drizzle errors on `icpc_contests` into safe, user-facing messages (never leaking raw SQL/params). */
export function formatIcpcContestDbError(err: unknown, fallback: string): string {
  const e = err as PgLikeError | null | undefined;
  const pg = e?.cause?.code ? e.cause : e;
  if (pg?.code === "23505") {
    if (pg.constraint === "icpc_contests_slug_unique") {
      return "A contest with that URL slug already exists. Choose a different title or custom slug.";
    }
    if (pg.constraint === "icpc_contests_short_code_unique") {
      return "That short lab code is already used by another contest. Choose a different short code.";
    }
    if (pg.constraint === "icpc_contests_domjudge_contest_id_uidx") {
      return "That DOMjudge contest ID is already linked to another Arena contest.";
    }
    return "A contest with that slug, short code, or DOMjudge ID already exists.";
  }
  return fallback;
}

/** Slugify a team name into a DOMjudge-safe username ([a-z0-9_-], max 32 chars) and deduplicate. */
export function slugifyTeamUsername(teamName: string, taken: Set<string>): string {
  const raw = teamName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 26);

  const base = raw.length >= 2 ? raw : "team";
  if (!taken.has(base)) {
    taken.add(base);
    return base;
  }

  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  const unique = `${base}-${n}`;
  taken.add(unique);
  return unique;
}

/** Generate a sequential prefixed username (e.g. team01, psut-01) and deduplicate. */
export function generateSequentialUsername(prefix: string, startIndex: number, taken: Set<string>, pad = 2): string {
  const cleanPrefix = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "")
    .slice(0, 20) || "team";

  let i = Math.max(1, startIndex);
  while (true) {
    const candidate = `${cleanPrefix}${String(i).padStart(pad, "0")}`;
    if (!taken.has(candidate)) {
      taken.add(candidate);
      return candidate;
    }
    i++;
  }
}

export type LabCapacity = {
  lab: string;
  pcs: number;
  seats?: number;
};

/**
 * Parse lab capacity lines such as:
 *   Lab 301: 20
 *   Lab 302: 25 / 75
 */
export function parseLabCapacities(text: string): LabCapacity[] {
  const labs: LabCapacity[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([^:]+):\s*(\d+)(?:\s*\/\s*(\d+))?$/);
    if (!match) continue;
    const lab = match[1].trim();
    const pcs = Number.parseInt(match[2], 10);
    const seats = match[3] ? Number.parseInt(match[3], 10) : undefined;
    if (lab && Number.isFinite(pcs) && pcs > 0) {
      labs.push({ lab, pcs, seats });
    }
  }
  return labs;
}

/** Deterministically assign (lab, seat) slots across configured labs, skipping already-occupied seats. */
export function assignLabSeats(
  count: number,
  labs: readonly LabCapacity[],
  seatPrefix = "PC-",
  occupied: ReadonlySet<string> = new Set(),
): Array<{ lab: string; seat: string } | null> {
  const result: Array<{ lab: string; seat: string } | null> = [];
  let labIdx = 0;
  let seatNum = 1;

  for (let i = 0; i < count; i++) {
    let assigned: { lab: string; seat: string } | null = null;
    while (labIdx < labs.length) {
      const lab = labs[labIdx];
      if (seatNum > lab.pcs) {
        labIdx++;
        seatNum = 1;
        continue;
      }
      const pad = lab.pcs >= 100 ? 3 : 2;
      const seat = `${seatPrefix}${String(seatNum).padStart(pad, "0")}`;
      seatNum++;
      if (occupied.has(`${lab.lab}::${seat}`)) continue;
      assigned = { lab: lab.lab, seat };
      break;
    }
    result.push(assigned);
  }
  return result;
}

export type ImportedTeamMemberDraft = {
  displayName: string;
  email: string | null;
  studentId?: string | null;
  userId?: string | null;
};

export type ImportedTeamDraft = {
  sourceResponseId?: string;
  name: string;
  affiliation: string | null;
  category: "official" | "unofficial" | "guest";
  lab?: string | null;
  seat?: string | null;
  members: ImportedTeamMemberDraft[];
};

export type FormImportMapping = {
  teamNameFieldId: string;
  affiliationFieldId?: string;
  categoryFieldId?: string;
  memberNameFieldIds?: string[];
  memberEmailFieldIds?: string[];
  memberStudentIdFieldIds?: string[];
};

export type FormImportFieldHint = {
  id: string;
  label: string;
  type?: string;
  prefill?: string;
};

export type SuggestedFormImportMapping = {
  teamNameFieldId: string;
  affiliationFieldId: string;
  categoryFieldId: string;
  memberNameFieldIds: [string, string, string];
  memberStudentIdFieldIds: [string, string, string];
  memberEmailFieldIds: [string, string, string];
};

function answerToString(val: unknown): string {
  if (typeof val === "string") return val.trim();
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (Array.isArray(val)) return val.map(answerToString).filter(Boolean).join(", ");
  return "";
}

/** Normalize a typed student ID answer to 7–10 digits, or null when invalid/empty. */
export function normalizeStudentId(raw: unknown): string | null {
  const digits = answerToString(raw).replace(/\s+/g, "");
  return /^\d{7,10}$/.test(digits) ? digits : null;
}

function normalizeCategory(raw: string): "official" | "unofficial" | "guest" {
  const lower = raw.toLowerCase();
  if (lower.includes("guest") || lower.includes("external")) return "guest";
  if (lower.includes("unofficial") || lower.includes("practice")) return "unofficial";
  return "official";
}

/** Auto-detect likely Team Name and Member 1–3 Name / Student ID / Email fields from a form schema. */
export function suggestFormImportMapping(fields: ReadonlyArray<FormImportFieldHint>): SuggestedFormImportMapping {
  const result: SuggestedFormImportMapping = {
    teamNameFieldId: "",
    affiliationFieldId: "",
    categoryFieldId: "",
    memberNameFieldIds: ["", "", ""],
    memberStudentIdFieldIds: ["", "", ""],
    memberEmailFieldIds: ["", "", ""],
  };

  const assignSlot = (slots: [string, string, string], preferredIdx: number | null, fieldId: string) => {
    if (preferredIdx !== null && preferredIdx >= 0 && preferredIdx < 3) {
      if (!slots[preferredIdx]) slots[preferredIdx] = fieldId;
      return;
    }
    const open = slots.findIndex((s) => !s);
    if (open !== -1) slots[open] = fieldId;
  };

  const detectSlotIndex = (label: string, prefill?: string): number | null => {
    if (prefill === "full_name" || prefill === "student_id" || prefill === "email") return 0;
    const lower = label.toLowerCase();
    if (/\b(?:member|teammate|player|participant)\s*#?\s*3\b|\b3rd\b/.test(lower)) return 2;
    if (/\b(?:member|teammate|player|participant)\s*#?\s*2\b|\b2nd\b/.test(lower)) return 1;
    if (/\b(?:member|teammate|player|participant)\s*#?\s*1\b|\b1st\b|\byour\b/.test(lower)) return 0;
    return null;
  };

  for (const f of fields) {
    const lower = f.label.toLowerCase();
    if (!result.teamNameFieldId && /\bteam\s*name\b/.test(lower)) {
      result.teamNameFieldId = f.id;
      continue;
    }

    const slot = detectSlotIndex(f.label, f.prefill);
    if (f.prefill === "student_id" || /\b(?:student\s*id|university\s*id|uni\s*id|academic\s*id|sid)\b/.test(lower)) {
      assignSlot(result.memberStudentIdFieldIds, slot, f.id);
      continue;
    }
    if (f.type === "email" || f.prefill === "email" || /\bemail\b/.test(lower)) {
      assignSlot(result.memberEmailFieldIds, slot, f.id);
      continue;
    }
    if (!result.affiliationFieldId && /\b(?:affiliation|university|institution|school)\b/.test(lower)) {
      result.affiliationFieldId = f.id;
      continue;
    }
    if (!result.categoryFieldId && /\b(?:category|division|track|official)\b/.test(lower)) {
      result.categoryFieldId = f.id;
      continue;
    }
    if (f.prefill === "full_name" || /\b(?:full\s*name|student\s*name|your\s*name|name)\b/.test(lower)) {
      assignSlot(result.memberNameFieldIds, slot, f.id);
    }
  }

  return result;
}

/** Extract structured team drafts from Arena `form_responses` rows, skipping already-imported responses. */
export function extractTeamsFromFormResponses(
  responses: ReadonlyArray<{
    id: string;
    userId?: string | null;
    respondentName: string | null;
    respondentEmail: string | null;
    answers: Record<string, unknown>;
  }>,
  mapping: FormImportMapping,
  alreadyImportedIds: ReadonlySet<string> = new Set(),
): ImportedTeamDraft[] {
  const drafts: ImportedTeamDraft[] = [];

  for (const r of responses) {
    if (alreadyImportedIds.has(r.id)) continue;
    const teamName = answerToString(r.answers[mapping.teamNameFieldId]) || r.respondentName?.trim() || "";
    if (!teamName) continue;

    const affiliation = mapping.affiliationFieldId
      ? answerToString(r.answers[mapping.affiliationFieldId]) || null
      : null;
    const category = mapping.categoryFieldId
      ? normalizeCategory(answerToString(r.answers[mapping.categoryFieldId]))
      : "official";

    const nameFields = mapping.memberNameFieldIds ?? [];
    const emailFields = mapping.memberEmailFieldIds ?? [];
    const sidFields = mapping.memberStudentIdFieldIds ?? [];
    const memberCount = Math.max(nameFields.length, emailFields.length, sidFields.length);
    const members: ImportedTeamMemberDraft[] = [];
    let slot0Populated = false;

    for (let i = 0; i < memberCount; i++) {
      const displayName = nameFields[i] ? answerToString(r.answers[nameFields[i]]) : "";
      const email = emailFields[i] ? answerToString(r.answers[emailFields[i]]).toLowerCase() || null : null;
      const studentId =
        (sidFields[i] ? normalizeStudentId(r.answers[sidFields[i]]) : null) ??
        extractStudentIdFromEmail(email);
      if (displayName || email || studentId) {
        if (i === 0) slot0Populated = true;
        members.push({
          displayName: displayName || email || studentId || `Member ${i + 1}`,
          email,
          studentId,
          userId: null,
        });
      }
    }

    const respondentEmail = r.respondentEmail?.trim().toLowerCase() || null;
    const respondentSid = extractStudentIdFromEmail(respondentEmail);
    const respondentUserId = r.userId ?? null;

    if (respondentUserId || respondentEmail) {
      // 1. Prefer matching an already-extracted member by email or Student ID.
      const matchedMember = members.find(
        (m) =>
          (respondentEmail && m.email === respondentEmail) ||
          (respondentSid && m.studentId === respondentSid),
      );
      if (matchedMember) {
        if (!matchedMember.userId && respondentUserId) matchedMember.userId = respondentUserId;
        if (!matchedMember.email && respondentEmail) matchedMember.email = respondentEmail;
        if (!matchedMember.studentId && respondentSid) matchedMember.studentId = respondentSid;
      } else if (!slot0Populated) {
        // 2. Slot 1 was unmapped/blank (e.g. only Team Name or only Teammates 2 & 3 mapped):
        //    prepend the signed-in submitter as Member 1.
        members.unshift({
          displayName: r.respondentName?.trim() || r.respondentEmail?.trim() || teamName,
          email: respondentEmail,
          studentId: respondentSid,
          userId: respondentUserId,
        });
      } else {
        // 3. Slot 1 was populated without an email or Student ID (name-only): attach submitter's Arena account.
        //    Never overwrite Slot 1 if it already has an email or Student ID that did not match the submitter
        //    (e.g. a coach/organizer proxy submitting on behalf of another student).
        const first = members[0];
        if (!first.userId && !first.email && !first.studentId) {
          if (respondentUserId) first.userId = respondentUserId;
          if (respondentEmail) first.email = respondentEmail;
          if (respondentSid) first.studentId = respondentSid;
        }
      }
    } else if (members.length === 0 && r.respondentName?.trim()) {
      members.push({
        displayName: r.respondentName.trim(),
        email: null,
        studentId: null,
        userId: null,
      });
    }

    drafts.push({
      sourceResponseId: r.id,
      name: teamName,
      affiliation,
      category,
      members,
    });
  }

  return drafts;
}

/** Parse a single delimited line respecting double quotes. */
function parseDelimitedLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function detectDelimiter(sampleLine: string): string {
  if (sampleLine.includes("\t")) return "\t";
  if (sampleLine.includes(",")) return ",";
  if (sampleLine.includes(";")) return ";";
  return ",";
}

/**
 * Parse bulk CSV / TSV teams (also works with 1 team name per line):
 * Columns: Team Name, Affiliation, Category, Lab, Seat, Member 1, Email 1, Member 2, Email 2, Member 3, Email 3
 * Automatically skips a header row if column 0 looks like "team" / "name".
 */
export function parseTeamsCsv(csvText: string): ImportedTeamDraft[] {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const delimiter = detectDelimiter(lines[0]);
  const drafts: ImportedTeamDraft[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const cols = parseDelimitedLine(lines[idx], delimiter);
    if (idx === 0 && (lines.length > 1 || cols.length > 1) && /^team(\s*name)?$|^name$/i.test(cols[0] ?? "")) {
      continue;
    }
    const name = cols[0];
    if (!name) continue;

    const affiliation = cols[1] || null;
    const category = cols[2] ? normalizeCategory(cols[2]) : "official";
    const lab = cols[3] || null;
    const seat = cols[4] || null;

    const members: Array<{ displayName: string; email: string | null }> = [];
    for (let m = 5; m < cols.length; m += 2) {
      const mName = cols[m] || "";
      const mEmail = (cols[m + 1] || "").toLowerCase() || null;
      if (mName || mEmail) {
        members.push({ displayName: mName || mEmail || `Member ${members.length + 1}`, email: mEmail });
      }
    }

    drafts.push({ name, affiliation, category, lab, seat, members });
  }

  return drafts;
}

/** Compute balloon count and prize label from contest balloon rules. */
export function computeBalloonAward(
  rules: IcpcBalloonRules,
  flags: { isFirstSolve: boolean; isFirstEverSolve: boolean },
): { balloonCount: number; prizeLabel: string | null } {
  if (flags.isFirstEverSolve) {
    return {
      balloonCount: Math.max(1, rules.firstEverSolveCount || 3),
      prizeLabel: rules.firstEverBadge?.trim() || "First Blood",
    };
  }
  if (flags.isFirstSolve) {
    return {
      balloonCount: Math.max(1, rules.firstProblemSolveCount || 2),
      prizeLabel: rules.firstProblemBadge?.trim() || "First to Solve",
    };
  }
  return {
    balloonCount: Math.max(1, rules.regularCount || 1),
    prizeLabel: null,
  };
}

export type IcpcJudgeBackend = "domjudge" | "native" | "shadow";
export type IcpcVerdictSource = "auto" | "manual_locked";
export type IcpcManualVerdict = "AC" | "WA" | "TLE" | "MLE" | "RTE" | "CE";

export const MANUAL_VERDICTS: readonly IcpcManualVerdict[] = ["AC", "WA", "TLE", "MLE", "RTE", "CE"] as const;

export function isManualJudgingMode(mode: IcpcJudgingMode | null | undefined): boolean {
  return mode === "auto_manual" || mode === "manual";
}

const PENALTY_EXCLUDED_VERDICTS = new Set([
  "CE",
  "JUDGE_ERROR",
  "JE",
  "IE",
  "INTERNAL_ERROR",
  "SYSTEM_ERROR",
]);

/**
 * Standard ICPC penalty exclusion: Compilation Errors (CE) and judge infrastructure
 * errors (JUDGE_ERROR / JE / IE) never incur a +20 min wrong-attempt penalty.
 */
export function isPenaltyExcludedVerdict(verdict: string | null | undefined): boolean {
  if (!verdict) return false;
  return PENALTY_EXCLUDED_VERDICTS.has(verdict.trim().toUpperCase());
}

/** Format elapsed contest milliseconds as `H:MM:SS` (matching CLICS `contest_time`). */
export function formatContestClock(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Resolve the effective judging mode for a single problem:
 * explicit per-problem override wins; null/undefined inherits the contest default.
 */
export function resolveProblemJudgingMode(
  contestJudgingMode: IcpcJudgingMode,
  problemJudgingMode: IcpcJudgingMode | null | undefined,
): IcpcJudgingMode {
  return problemJudgingMode ?? contestJudgingMode;
}

export type ContestJudgingModeSummary = {
  autoCount: number;
  manualCount: number;
  pureManualCount: number;
  hasAuto: boolean;
  hasManual: boolean;
  isMixed: boolean;
  allAuto: boolean;
  allManual: boolean;
};

/** Summarize effective Auto vs Manual judging counts across all problems in a contest. */
export function summarizeContestJudgingModes(
  contestJudgingMode: IcpcJudgingMode,
  problems: ReadonlyArray<{ judgingMode?: IcpcJudgingMode | null }>,
): ContestJudgingModeSummary {
  if (problems.length === 0) {
    const isManual = isManualJudgingMode(contestJudgingMode);
    return {
      autoCount: 0,
      manualCount: 0,
      pureManualCount: 0,
      hasAuto: !isManual,
      hasManual: isManual,
      isMixed: false,
      allAuto: !isManual,
      allManual: isManual,
    };
  }
  let autoCount = 0;
  let manualCount = 0;
  let pureManualCount = 0;
  for (const p of problems) {
    const eff = resolveProblemJudgingMode(contestJudgingMode, p.judgingMode);
    if (eff === "manual") {
      manualCount++;
      pureManualCount++;
    } else if (eff === "auto_manual") {
      manualCount++;
    } else {
      autoCount++;
    }
  }
  return {
    autoCount,
    manualCount,
    pureManualCount,
    hasAuto: autoCount > 0,
    hasManual: manualCount > 0,
    isMixed: autoCount > 0 && manualCount > 0,
    allAuto: manualCount === 0,
    allManual: autoCount === 0,
  };
}

/** True when at least one problem in the contest (or the contest default if empty) uses manual review. */
export function hasAnyManualJudgingProblem(
  contestJudgingMode: IcpcJudgingMode,
  problems: ReadonlyArray<{ judgingMode?: IcpcJudgingMode | null }>,
): boolean {
  return summarizeContestJudgingModes(contestJudgingMode, problems).hasManual;
}

export function isAutoPendingVerdict(verdict: string | null | undefined): boolean {
  if (!verdict) return true;
  const v = verdict.toUpperCase();
  return v === "PENDING" || v === "QUEUED" || v === "RUNNING";
}

/**
 * Resolve the contestant-visible verdict for a submission.
 * - If `verdictSource === "manual_locked"` and `manualVerdict` is present, the human judge's
 *   decision is always preserved (even after switching a contest/problem live from Manual -> Auto).
 * - In `auto` mode: auto-judge verdict is shown immediately.
 * - In `auto_manual` mode: once autotests finish, contestants see `AWAITING_REVIEW`
 *   until a judge records a manual verdict (`AC`, `WA`, `TLE`, `MLE`, `RTE`, `CE`).
 * - In `manual` mode: no autotests are required; contestants see `AWAITING_REVIEW` until reviewed.
 */
export function resolveEffectiveVerdict(
  judgingMode: IcpcJudgingMode,
  autoVerdict: string | null | undefined,
  manualVerdict: IcpcManualVerdict | null | undefined,
  verdictSource?: IcpcVerdictSource | null,
): string {
  if (verdictSource === "manual_locked" && manualVerdict) {
    return manualVerdict;
  }
  const cleanAuto = (autoVerdict ?? "PENDING").toUpperCase();
  if (judgingMode === "auto") return cleanAuto;
  if (manualVerdict) return manualVerdict;
  if (judgingMode === "manual") return "AWAITING_REVIEW";
  if (isAutoPendingVerdict(cleanAuto)) return "PENDING";
  return "AWAITING_REVIEW";
}

export type ManualScoreboardSubmission = {
  id: string;
  teamDjId: string;
  problemDjId: string;
  timeIso: string;
};

export type ManualScoreboardProblem = {
  id: string;
  letter: string;
  domjudgeProblemId: string | null;
};

export type ManualScoreboardTeam = {
  id: string;
  name: string;
  affiliation: string | null;
  category?: "official" | "unofficial" | "guest";
  domjudgeTeamId: string | null;
  penaltyAdjustmentMin: number;
  isDisqualified: boolean;
};

export type ComputedScoreboardRow = {
  rank: number;
  teamId: string;
  teamName: string;
  affiliation: string | null;
  category: "official" | "unofficial" | "guest";
  isMe: boolean;
  isDisqualified: boolean;
  penaltyAdjustmentMin: number;
  solved: number;
  penalty: number;
  problems: Array<{
    letter: string;
    solved: boolean;
    attempts: number;
    pending: number;
    time: number | null;
    firstToSolve: boolean;
  }>;
};

/**
 * Unified pure ICPC scoreboard builder for BOTH `auto` and `auto_manual` contests.
 * - `verdicts`: map from DOMjudge submission ID -> effective verdict (`AC`, `WA`, `TLE`, `MLE`, `RTE`, `CE`, `PENDING`, etc.).
 * - Unresolved submissions (missing, `PENDING`, `QUEUED`, `RUNNING`, `AWAITING_REVIEW`) and
 *   submissions at/after `freezeCutoffMs` (when `publicOnly` is true) count as `pending`.
 * - Preserves earlier unresolved `pending` count even if a later submission is judged `AC`
 *   out of order, so judges and standings never silently hide pending penalty risk.
 * - Unofficial and guest teams never consume official ranks (they get `rank: 0`) and never
 *   steal First-to-Solve from official teams. Pass `scope: "official"` to exclude them.
 */
export function computeContestScoreboard(params: {
  submissions: readonly ManualScoreboardSubmission[];
  verdicts: ReadonlyMap<string, string>;
  problems: readonly ManualScoreboardProblem[];
  teams: readonly ManualScoreboardTeam[];
  contestStartsAtMs: number;
  contestEndsAtMs?: number | null;
  freezeCutoffMs: number | null;
  publicOnly: boolean;
  actorTeamId: string | null;
  penaltyPerWrongMin?: number;
  scope?: "official" | "all";
}): ComputedScoreboardRow[] {
  const penaltyPerWrong = params.penaltyPerWrongMin ?? 20;
  const scope = params.scope ?? "all";
  const probByDjId = new Map(
    params.problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]),
  );

  // Sort submissions chronologically so first-to-solve & wrong-before-AC counts are deterministic.
  const sortedSubs = [...params.submissions].sort(
    (a, b) => (Date.parse(a.timeIso) || 0) - (Date.parse(b.timeIso) || 0),
  );

  type Cell = {
    solved: boolean;
    attempts: number;
    pending: number;
    time: number | null;
    solvedAtMs: number | null;
    firstToSolve: boolean;
  };

  const cellsByTeam = new Map<string, Map<string, Cell>>();
  for (const t of params.teams) {
    const pMap = new Map<string, Cell>();
    for (const p of params.problems) {
      pMap.set(p.id, { solved: false, attempts: 0, pending: 0, time: null, solvedAtMs: null, firstToSolve: false });
    }
    cellsByTeam.set(t.id, pMap);
  }

  const teamByDjId = new Map(
    params.teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]),
  );

  const firstSolveByProblem = new Map<string, { teamId: string; ms: number }>();

  for (const sub of sortedSubs) {
    const team = teamByDjId.get(sub.teamDjId);
    const prob = probByDjId.get(sub.problemDjId);
    if (!team || !prob) continue;
    if (params.publicOnly && team.isDisqualified) continue;

    const cell = cellsByTeam.get(team.id)?.get(prob.id);
    if (!cell || cell.solved) continue;

    const subMs = Date.parse(sub.timeIso) || params.contestStartsAtMs;
    if (params.contestEndsAtMs != null && subMs >= params.contestEndsAtMs) continue;
    const isFrozenSub = params.publicOnly && params.freezeCutoffMs !== null && subMs >= params.freezeCutoffMs;
    const rawVerdict = params.verdicts.get(sub.id)?.trim().toUpperCase() ?? null;
    const isUnresolved = !rawVerdict || isAutoPendingVerdict(rawVerdict) || rawVerdict === "AWAITING_REVIEW";

    if (isFrozenSub || isUnresolved) {
      cell.pending++;
      continue;
    }

    if (rawVerdict === "AC") {
      const elapsedMin = Math.max(0, Math.floor((subMs - params.contestStartsAtMs) / 60_000));
      cell.solved = true;
      // Preserve any earlier unresolved submissions (out-of-order review) instead of silently masking them.
      cell.attempts++;
      cell.time = elapsedMin;
      cell.solvedAtMs = subMs;
      const isOfficialTeam = (team.category ?? "official") === "official";
      if (isOfficialTeam && !team.isDisqualified && !firstSolveByProblem.has(prob.id)) {
        firstSolveByProblem.set(prob.id, { teamId: team.id, ms: subMs });
      }
    } else if (!isPenaltyExcludedVerdict(rawVerdict)) {
      // Standard ICPC rule: CE and JUDGE_ERROR do not incur a penalty attempt.
      cell.attempts++;
    }
  }

  for (const [probId, winner] of firstSolveByProblem) {
    const cell = cellsByTeam.get(winner.teamId)?.get(probId);
    if (cell) cell.firstToSolve = true;
  }

  const rawRows: ComputedScoreboardRow[] = params.teams
    .filter((t) => !params.publicOnly || !t.isDisqualified)
    .filter((t) => scope === "all" || (t.category ?? "official") === "official")
    .map((t) => {
      const pMap = cellsByTeam.get(t.id)!;
      let solved = 0;
      let penalty = 0;
      const problemCells = params.problems.map((p) => {
        const c = pMap.get(p.id)!;
        if (c.solved) {
          solved++;
          const wrongBeforeAc = Math.max(0, c.attempts - 1);
          penalty += (c.time ?? 0) + wrongBeforeAc * penaltyPerWrong;
        }
        return {
          letter: p.letter,
          solved: c.solved,
          attempts: c.attempts,
          pending: c.pending,
          time: c.time,
          firstToSolve: c.firstToSolve,
        };
      });

      return {
        rank: 0,
        teamId: t.id,
        teamName: t.name,
        affiliation: t.affiliation,
        category: t.category ?? "official",
        isMe: Boolean(params.actorTeamId && t.id === params.actorTeamId),
        isDisqualified: t.isDisqualified,
        penaltyAdjustmentMin: t.penaltyAdjustmentMin,
        solved,
        penalty: Math.max(0, penalty + t.penaltyAdjustmentMin),
        problems: problemCells,
      };
    });

  rawRows.sort((a, b) => {
    if (a.isDisqualified !== b.isDisqualified) return a.isDisqualified ? 1 : -1;
    if (b.solved !== a.solved) return b.solved - a.solved;
    if (a.penalty !== b.penalty) return a.penalty - b.penalty;
    return a.teamName.localeCompare(b.teamName);
  });

  let officialSeen = 0;
  let lastRank = 0;
  let lastSolved = -1;
  let lastPenalty = -1;
  return rawRows.map((row) => {
    if (row.isDisqualified || row.category !== "official") return { ...row, rank: 0 };
    officialSeen++;
    if (row.solved !== lastSolved || row.penalty !== lastPenalty) {
      lastRank = officialSeen;
      lastSolved = row.solved;
      lastPenalty = row.penalty;
    }
    return { ...row, rank: lastRank };
  });
}

/**
 * Pure ICPC scoreboard builder for `auto_manual` contests where final verdicts live
 * in `icpc_submission_reviews`. Delegates to `computeContestScoreboard`.
 */
export function computeManualScoreboard(params: {
  submissions: readonly ManualScoreboardSubmission[];
  manualVerdicts: ReadonlyMap<string, IcpcManualVerdict>;
  problems: readonly ManualScoreboardProblem[];
  teams: readonly ManualScoreboardTeam[];
  contestStartsAtMs: number;
  contestEndsAtMs?: number | null;
  freezeCutoffMs: number | null;
  publicOnly: boolean;
  actorTeamId: string | null;
  penaltyPerWrongMin?: number;
}): ComputedScoreboardRow[] {
  return computeContestScoreboard({
    ...params,
    verdicts: params.manualVerdicts,
  });
}

export type IcpcContestStatus = "draft" | "scheduled" | "running" | "ended" | "archived";

/**
 * Resolve the effective ICPC contest status synced with the contest schedule:
 * - `draft` and `archived` are manual states and never auto-transition by time.
 * - `scheduled` auto-transitions to `running` at `startsAt`, and to `ended` at `endsAt`.
 * - `running` auto-transitions to `ended` at `endsAt`.
 * - `ended` stays `ended`.
 */
export function resolveIcpcContestStatus(
  status: IcpcContestStatus,
  startsAt: Date | number,
  endsAt: Date | number,
  nowMs: number = Date.now(),
): IcpcContestStatus {
  const startMs = typeof startsAt === "number" ? startsAt : startsAt.getTime();
  const endMs = typeof endsAt === "number" ? endsAt : endsAt.getTime();

  if (status === "scheduled") {
    if (Number.isFinite(endMs) && nowMs >= endMs) return "ended";
    if (Number.isFinite(startMs) && nowMs >= startMs) return "running";
    return "scheduled";
  }
  if (status === "running") {
    if (Number.isFinite(endMs) && nowMs >= endMs) return "ended";
    return "running";
  }
  return status;
}

/**
 * True when problem statements, samples, and contest participation are unlocked for non-staff teams.
 * Requires the contest to be in an active/finished state AND `now >= startsAt` when running.
 */
export function areIcpcStatementsOpen(
  status: IcpcContestStatus,
  startsAt: Date | number,
  endsAt: Date | number,
  nowMs: number = Date.now(),
): boolean {
  const effective = resolveIcpcContestStatus(status, startsAt, endsAt, nowMs);
  if (effective === "ended" || effective === "archived") return true;
  if (effective === "running") {
    const startMs = typeof startsAt === "number" ? startsAt : startsAt.getTime();
    return Number.isFinite(startMs) ? nowMs >= startMs : true;
  }
  return false;
}

/** Routes a contestant in a running ICPC contest is still permitted to visit. */
export function isAllowedDuringIcpcContest(pathname: string): boolean {
  return (
    pathname === "/icpc" ||
    pathname.startsWith("/icpc/") ||
    pathname.startsWith("/c/") ||
    pathname === "/login" ||
    pathname.startsWith("/auth/")
  );
}
