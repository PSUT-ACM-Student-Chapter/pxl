import {
  deriveTeamFinderStatusFromMode,
  extractStudentIdFromEmail,
  resolveTeamPolicy,
  TEAM_FINDER_STATUS_KEY,
  type FormAnswers,
  type FormQuestion,
  type FormSchema,
} from "./form-schema";
import type { FormTeamMemberSnapshot } from "./form-nudge-engine";
import type { FormImportMapping, ImportedTeamDraft, ImportedTeamMemberDraft } from "./icpc-rules";

// Pure projection helpers that represent committee-formed & locked teams (`form_teams`)
// as canonical team responses across Summary, Table, Individual, CSV Export, and ICPC Sync,
// without destructively mutating or deleting students' original `form_responses` rows.

export type FormedTeamInput = {
  id: string;
  name: string;
  note?: string | null;
  membersSnapshot: FormTeamMemberSnapshot[];
  createdAt: Date;
};

export type LockedTeamBadgeMeta = {
  id: string;
  name: string;
  memberCount: number;
  mergedResponseCount: number;
};

export type MergeableFormResponse = {
  id: string;
  userId: string | null;
  accountName: string | null;
  accountEmail: string | null;
  answers: FormAnswers;
};

export type TeamMemberFieldSlot = {
  slot: number;
  nameId?: string;
  studentIdId?: string;
  emailId?: string;
  handleId?: string;
};

export type FormTeamFieldMap = {
  teamNameFieldId: string | null;
  modeField: FormQuestion | null;
  memberSlots: TeamMemberFieldSlot[];
};

const TEAM_NAME_RE = /\bteam\s*name\b/i;
const MODE_LABEL_RE = /\b(team\s*size|register.*as|participation\s*mode|solo.*team|how\s*many.*(member|people|teammate))\b/i;
const MEMBER_NUM_RE = /\b(?:team\s*)?(?:member|teammate|partner|player)\s*#?\s*([1-9])\b/i;
const ID_SLOT_RE = /^q_m([1-9])_/i;
const NAME_FIELD_RE = /\b(full\s*name|student\s*name|name)\b/i;
const SID_FIELD_RE = /\b(student\s*id|university\s*id|uni\s*id|\bsid\b)\b/i;
const EMAIL_FIELD_RE = /\b(e-?mail)\b/i;
const HANDLE_FIELD_RE = /\b(codeforces|cf\s*handle|handle)\b/i;

function isTextLikeQuestion(q: FormQuestion): boolean {
  return q.type === "short_text" || q.type === "email" || q.type === "number";
}

function detectSlotNumber(q: FormQuestion, blockTitle: string | undefined): number {
  const idMatch = q.id.match(ID_SLOT_RE);
  if (idMatch) return Number(idMatch[1]);
  const labelMatch = q.label.match(MEMBER_NUM_RE);
  if (labelMatch) return Number(labelMatch[1]);
  if (blockTitle) {
    const blockMatch = blockTitle.match(MEMBER_NUM_RE);
    if (blockMatch) return Number(blockMatch[1]);
  }
  return 1;
}

/** Detect Team Name, Mode/Size, and per-member (slot 1..N) question IDs from a form schema. */
export function detectFormTeamFieldMap(schema: FormSchema): FormTeamFieldMap {
  let teamNameFieldId: string | null = null;
  let modeField: FormQuestion | null = null;
  const slots = new Map<number, TeamMemberFieldSlot>();

  const ensureSlot = (slot: number) => {
    let s = slots.get(slot);
    if (!s) {
      s = { slot };
      slots.set(slot, s);
    }
    return s;
  };

  for (const sec of schema.sections) {
    const blockTitles = new Map<string, string>();
    for (const b of sec.blocks ?? []) blockTitles.set(b.id, b.title);

    for (const q of sec.questions) {
      const blockTitle = q.blockId ? blockTitles.get(q.blockId) : undefined;
      const lowerLabel = q.label.trim();

      if (!teamNameFieldId && (q.id === "q_team_name" || (isTextLikeQuestion(q) && TEAM_NAME_RE.test(lowerLabel)))) {
        teamNameFieldId = q.id;
        continue;
      }

      if (
        !modeField &&
        (q.id === "q_mode" ||
          q.id === "q_team_size" ||
          (MODE_LABEL_RE.test(lowerLabel) && (q.type === "single_choice" || q.type === "dropdown" || q.type === "number")))
      ) {
        modeField = q;
        continue;
      }

      const slotNum = detectSlotNumber(q, blockTitle);
      const isTextLike = isTextLikeQuestion(q);
      const isExplicitTeamSlot =
        slotNum > 1 || q.prefill != null || q.id === "q_name" || q.id === "q_sid" || q.id === "q_email" || q.id === "q_cf";

      if (q.prefill === "student_id" || q.id === "q_sid" || (isTextLike && SID_FIELD_RE.test(lowerLabel))) {
        const slot = ensureSlot(slotNum);
        if (!slot.studentIdId) slot.studentIdId = q.id;
      } else if (q.prefill === "email" || q.type === "email" || (isTextLike && EMAIL_FIELD_RE.test(lowerLabel))) {
        const slot = ensureSlot(slotNum);
        if (!slot.emailId) slot.emailId = q.id;
      } else if (q.prefill === "cf_handle" || (isTextLike && HANDLE_FIELD_RE.test(lowerLabel))) {
        const slot = ensureSlot(slotNum);
        if (!slot.handleId) slot.handleId = q.id;
      } else if (
        (q.prefill === "full_name" || q.id === "q_name" || (isTextLike && NAME_FIELD_RE.test(lowerLabel))) &&
        !TEAM_NAME_RE.test(lowerLabel) &&
        (isExplicitTeamSlot || q.type === "short_text")
      ) {
        const slot = ensureSlot(slotNum);
        if (!slot.nameId) slot.nameId = q.id;
      }
    }
  }

  return {
    teamNameFieldId,
    modeField,
    memberSlots: [...slots.values()].sort((a, b) => a.slot - b.slot),
  };
}

function pickModeOptionForSize(q: FormQuestion, memberCount: number): string | number | null {
  if (q.type === "number") return memberCount;
  const opts = q.options ?? [];
  if (opts.length === 0) return null;

  const digitRe = new RegExp(`\\b${memberCount}\\b`);
  const byDigit = opts.find((o) => digitRe.test(o.label));
  if (byDigit) return byDigit.label;

  if (memberCount >= 3) {
    const full = opts.find((o) => /\b(full\s*team|trio|team)\b/i.test(o.label) && !/\b(solo|pair|2|1)\b/i.test(o.label));
    if (full) return full.label;
  } else if (memberCount === 2) {
    const pair = opts.find((o) => /\b(pair|duo|two)\b/i.test(o.label));
    if (pair) return pair.label;
  } else if (memberCount === 1) {
    const solo = opts.find((o) => /\b(solo|individual|alone)\b/i.test(o.label));
    if (solo) return solo.label;
  }

  return null;
}

function setOrDelete(answers: FormAnswers, fieldId: string | undefined, value: string | null | undefined) {
  if (!fieldId) return;
  const clean = value?.trim();
  if (clean) answers[fieldId] = clean;
  else delete answers[fieldId];
}

/**
 * Synthesize canonical `FormAnswers` for a committee-locked team so it renders and
 * analyzes identically to a normal team submission while preserving non-team answers
 * from the lead member's response.
 */
export function synthesizeFormedTeamAnswers(
  schema: FormSchema,
  team: Pick<FormedTeamInput, "name" | "membersSnapshot">,
  leadAnswers?: FormAnswers | null,
  precomputedFieldMap?: FormTeamFieldMap,
): FormAnswers {
  const answers: FormAnswers = leadAnswers ? { ...leadAnswers } : {};
  const fieldMap = precomputedFieldMap ?? detectFormTeamFieldMap(schema);
  const memberCount = team.membersSnapshot.length;

  if (fieldMap.teamNameFieldId) {
    answers[fieldMap.teamNameFieldId] = team.name;
  }

  if (fieldMap.modeField) {
    const modeVal = pickModeOptionForSize(fieldMap.modeField, memberCount);
    if (modeVal !== null) {
      answers[fieldMap.modeField.id] = modeVal;
    }
  }

  for (let i = 0; i < fieldMap.memberSlots.length; i++) {
    const slot = fieldMap.memberSlots[i];
    const member = team.membersSnapshot[i];
    setOrDelete(answers, slot.nameId, member?.name);
    setOrDelete(answers, slot.studentIdId, member?.studentId);
    setOrDelete(answers, slot.emailId, member?.email);
    setOrDelete(answers, slot.handleId, member?.handle);
  }

  if (schema.teamFinder?.enabled) {
    const maxTeamSize = resolveTeamPolicy(schema.teamFinder).maxTeamSize;
    answers[TEAM_FINDER_STATUS_KEY] = memberCount >= maxTeamSize ? "full" : "need_1";
  }

  return answers;
}

type TeamMemberMatchers = {
  userIds: Set<string>;
  emails: Set<string>;
  studentIds: Set<string>;
};

function buildTeamMemberMatchers(membersSnapshot: readonly FormTeamMemberSnapshot[]): TeamMemberMatchers {
  return {
    userIds: new Set(membersSnapshot.map((m) => m.userId).filter((id): id is string => Boolean(id))),
    emails: new Set(membersSnapshot.map((m) => m.email?.trim().toLowerCase()).filter((e): e is string => Boolean(e))),
    studentIds: new Set(
      membersSnapshot
        .map((m) => m.studentId?.trim() || extractStudentIdFromEmail(m.email))
        .filter((s): s is string => Boolean(s)),
    ),
  };
}

function responseMatchesTeam(userId: string | null, email: string | null, matchers: TeamMemberMatchers): boolean {
  if (userId && matchers.userIds.has(userId)) return true;
  const cleanEmail = email?.trim().toLowerCase();
  if (cleanEmail && matchers.emails.has(cleanEmail)) return true;
  const sid = extractStudentIdFromEmail(cleanEmail);
  if (sid && matchers.studentIds.has(sid)) return true;
  return false;
}

/**
 * Merge committee-locked `form_teams` into a list of form responses:
 * - On team-structured forms, individual responses belonging to locked team members are
 *   consolidated into 1 canonical team row (and non-respondent locked teams still appear).
 * - On non-team forms (no team name or multi-member slots), individual responses are preserved.
 * - Non-locked responses pass through untouched.
 */
export function mergeFormedTeamsIntoResponses<T extends MergeableFormResponse>(
  schema: FormSchema,
  responses: readonly T[],
  formedTeams: readonly FormedTeamInput[],
  buildSyntheticRow: (
    team: FormedTeamInput,
    answers: FormAnswers,
    leadResponse: T | null,
    meta: LockedTeamBadgeMeta,
  ) => T,
): T[] {
  if (formedTeams.length === 0) return [...responses];

  const fieldMap = detectFormTeamFieldMap(schema);
  const supportsTeamRows =
    Boolean(schema.teamFinder?.enabled) || Boolean(fieldMap.teamNameFieldId) || fieldMap.memberSlots.length > 1;
  if (!supportsTeamRows) return [...responses];

  const claimedResponseIds = new Set<string>();
  const teamRows: T[] = [];

  for (const team of formedTeams) {
    const matchers = buildTeamMemberMatchers(team.membersSnapshot);
    const matched: T[] = [];
    for (const r of responses) {
      if (claimedResponseIds.has(r.id)) continue;
      if (responseMatchesTeam(r.userId, r.accountEmail, matchers)) {
        matched.push(r);
        claimedResponseIds.add(r.id);
      }
    }

    // Prefer the response of the first snapshot member (team lead) if present, else first matched.
    const firstMemberId = team.membersSnapshot[0]?.userId;
    const leadResponse =
      (firstMemberId ? matched.find((r) => r.userId === firstMemberId) : undefined) ?? matched[0] ?? null;

    const synthesizedAnswers = synthesizeFormedTeamAnswers(schema, team, leadResponse?.answers, fieldMap);
    const meta: LockedTeamBadgeMeta = {
      id: team.id,
      name: team.name,
      memberCount: team.membersSnapshot.length,
      mergedResponseCount: matched.length,
    };

    teamRows.push(buildSyntheticRow(team, synthesizedAnswers, leadResponse, meta));
  }

  const remaining = responses.filter((r) => !claimedResponseIds.has(r.id));
  return [...teamRows, ...remaining];
}

function normalizeIcpcCategory(raw: unknown): "official" | "unofficial" | "guest" {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s.includes("guest") || s.includes("external") || s.includes("visitor")) return "guest";
  if (s.includes("unofficial") || s.includes("practice") || s.includes("observer")) return "unofficial";
  return "official";
}

/**
 * Partition form responses for ICPC contest import so locked `form_teams` are imported
 * as single multi-member teams instead of separate solo/pair responses.
 */
export function buildIcpcDraftsWithFormedTeams(opts: {
  responses: ReadonlyArray<{
    id: string;
    userId: string | null;
    respondentName: string | null;
    respondentEmail: string | null;
    answers: Record<string, unknown>;
  }>;
  formedTeams: ReadonlyArray<FormedTeamInput>;
  mapping: FormImportMapping;
  alreadyImportedResponseIds: ReadonlySet<string>;
  existingTeamNames: ReadonlySet<string>;
}): {
  remainingResponses: Array<{
    id: string;
    userId: string | null;
    respondentName: string | null;
    respondentEmail: string | null;
    answers: Record<string, unknown>;
  }>;
  formedTeamDrafts: ImportedTeamDraft[];
  skippedLockedTeamNames: string[];
} {
  const claimedResponseIds = new Set<string>();
  const formedTeamDrafts: ImportedTeamDraft[] = [];
  const skippedLockedTeamNames: string[] = [];

  for (const team of opts.formedTeams) {
    const matchers = buildTeamMemberMatchers(team.membersSnapshot);
    const matched = opts.responses.filter((r) => {
      if (claimedResponseIds.has(r.id)) return false;
      if (responseMatchesTeam(r.userId, r.respondentEmail, matchers)) {
        claimedResponseIds.add(r.id);
        return true;
      }
      return false;
    });

    const alreadyImportedByResp = matched.some((r) => opts.alreadyImportedResponseIds.has(r.id));
    const normName = team.name.trim().toLowerCase();
    const alreadyExistsByName = opts.existingTeamNames.has(normName);

    if (alreadyExistsByName) {
      continue;
    }
    if (alreadyImportedByResp) {
      // A member was imported earlier (e.g. as a solo before being locked into this team).
      skippedLockedTeamNames.push(team.name.trim());
      continue;
    }

    const firstMemberId = team.membersSnapshot[0]?.userId;
    const lead =
      (firstMemberId ? matched.find((r) => r.userId === firstMemberId) : undefined) ?? matched[0] ?? null;

    const affiliationRaw = opts.mapping.affiliationFieldId && lead ? lead.answers[opts.mapping.affiliationFieldId] : null;
    const affiliation = typeof affiliationRaw === "string" && affiliationRaw.trim() ? affiliationRaw.trim() : null;
    const category =
      opts.mapping.categoryFieldId && lead
        ? normalizeIcpcCategory(lead.answers[opts.mapping.categoryFieldId])
        : "official";

    const members: ImportedTeamMemberDraft[] = team.membersSnapshot.map((m) => {
      const email = m.email?.trim().toLowerCase() || null;
      const studentId = m.studentId?.trim() || extractStudentIdFromEmail(email) || null;
      return {
        displayName: m.name.trim() || email || studentId || "Member",
        email,
        studentId,
        userId: m.userId ?? null,
      };
    });

    formedTeamDrafts.push({
      // Must be a valid `form_responses.id` (or null) due to the FK on `icpc_teams.source_response_id`.
      sourceResponseId: lead?.id ?? null,
      name: team.name.trim(),
      affiliation,
      category,
      members,
    });
  }

  const remainingResponses = opts.responses.filter((r) => !claimedResponseIds.has(r.id));
  return { remainingResponses, formedTeamDrafts, skippedLockedTeamNames };
}

// ---------------------------------------------------------------------------
// Phase 3: One-click Arena Team Prefill for FormRunner
// ---------------------------------------------------------------------------

export type ArenaTeamPrefillMember = {
  userId: string;
  name: string;
  email: string;
  studentId: string | null;
  cfHandle: string | null;
  role: "captain" | "member";
};

export type ArenaTeamPrefillOption = {
  id: string;
  slug: string;
  name: string;
  contestLabel: string | null;
  members: ArenaTeamPrefillMember[];
};

/** True when a form schema has a Team Name question or >= 2 member slots that can be prefilled from an Arena Team. */
export function hasTeamPrefillTargets(schema: FormSchema): boolean {
  const map = detectFormTeamFieldMap(schema);
  return Boolean(map.teamNameFieldId || map.memberSlots.length >= 2);
}

/**
 * Build a partial `FormAnswers` patch from an Arena Team roster.
 * Places `viewerId` in Member Slot 1 (if present) so the submitter's own details
 * stay in slot 1, and fills teammates into slots 2..N, along with Team Name and
 * Participation Mode / Team Size when detected.
 */
export function buildTeamPrefillAnswers(
  schema: FormSchema,
  team: ArenaTeamPrefillOption,
  viewerId?: string | null,
): FormAnswers {
  const fieldMap = detectFormTeamFieldMap(schema);
  const patch: FormAnswers = {};

  if (fieldMap.teamNameFieldId) {
    patch[fieldMap.teamNameFieldId] = team.name;
  }

  const orderedMembers = [...team.members].sort((a, b) => {
    if (viewerId) {
      if (a.userId === viewerId && b.userId !== viewerId) return -1;
      if (b.userId === viewerId && a.userId !== viewerId) return 1;
    }
    if (a.role === "captain" && b.role !== "captain") return -1;
    if (b.role === "captain" && a.role !== "captain") return 1;
    return a.name.localeCompare(b.name);
  });

  if (fieldMap.modeField && orderedMembers.length > 0) {
    const modeVal = pickModeOptionForSize(fieldMap.modeField, orderedMembers.length);
    if (modeVal !== null) {
      patch[fieldMap.modeField.id] = modeVal;
      if (schema.teamFinder?.enabled && typeof modeVal === "string") {
        const derived = deriveTeamFinderStatusFromMode(modeVal);
        if (derived) patch[TEAM_FINDER_STATUS_KEY] = derived;
      }
    }
  }

  // Fill slots up to the number of members in the team; clear leftover slots so switching teams doesn't leave stale teammates.
  for (let i = 0; i < fieldMap.memberSlots.length; i++) {
    const slot = fieldMap.memberSlots[i];
    const member = orderedMembers[i];
    if (member) {
      if (slot.nameId) patch[slot.nameId] = member.name;
      if (slot.emailId) patch[slot.emailId] = member.email;
      const sid = member.studentId ?? extractStudentIdFromEmail(member.email);
      if (slot.studentIdId) patch[slot.studentIdId] = sid ?? "";
      if (slot.handleId) patch[slot.handleId] = member.cfHandle ?? "";
    } else if (i > 0) {
      if (slot.nameId) patch[slot.nameId] = "";
      if (slot.emailId) patch[slot.emailId] = "";
      if (slot.studentIdId) patch[slot.studentIdId] = "";
      if (slot.handleId) patch[slot.handleId] = "";
    }
  }

  return patch;
}
