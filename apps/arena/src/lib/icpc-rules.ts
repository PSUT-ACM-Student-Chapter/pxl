// Pure domain rules for ICPC contests: username/passcode generation,
// lab/seat capacity allocation, Arena Forms & CSV team import, and balloon awards.

import { randomInt } from "node:crypto";
import type { IcpcBalloonRules } from "@/db/schema";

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
  const base = input
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 8);
  return base.length >= 3 ? base : `ICPC${randomInt(100, 999)}`;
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

export type ImportedTeamDraft = {
  sourceResponseId?: string;
  name: string;
  affiliation: string | null;
  category: "official" | "unofficial" | "guest";
  lab?: string | null;
  seat?: string | null;
  members: Array<{ displayName: string; email: string | null }>;
};

export type FormImportMapping = {
  teamNameFieldId: string;
  affiliationFieldId?: string;
  categoryFieldId?: string;
  memberNameFieldIds?: string[];
  memberEmailFieldIds?: string[];
};

function answerToString(val: unknown): string {
  if (typeof val === "string") return val.trim();
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (Array.isArray(val)) return val.map(answerToString).filter(Boolean).join(", ");
  return "";
}

function normalizeCategory(raw: string): "official" | "unofficial" | "guest" {
  const lower = raw.toLowerCase();
  if (lower.includes("guest") || lower.includes("external")) return "guest";
  if (lower.includes("unofficial") || lower.includes("practice")) return "unofficial";
  return "official";
}

/** Extract structured team drafts from Arena `form_responses` rows, skipping already-imported responses. */
export function extractTeamsFromFormResponses(
  responses: ReadonlyArray<{
    id: string;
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
    const memberCount = Math.max(nameFields.length, emailFields.length);
    const members: Array<{ displayName: string; email: string | null }> = [];

    for (let i = 0; i < memberCount; i++) {
      const displayName = nameFields[i] ? answerToString(r.answers[nameFields[i]]) : "";
      const email = emailFields[i] ? answerToString(r.answers[emailFields[i]]).toLowerCase() || null : null;
      if (displayName || email) {
        members.push({ displayName: displayName || email || `Member ${i + 1}`, email });
      }
    }

    // Fallback to respondent identity if no member fields were mapped/filled.
    if (members.length === 0 && (r.respondentName || r.respondentEmail)) {
      members.push({
        displayName: r.respondentName?.trim() || r.respondentEmail?.trim() || teamName,
        email: r.respondentEmail?.trim().toLowerCase() || null,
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

