// Pure helpers for extracting Arena Team drafts from closed form responses and
// locked Connect teams (`form_teams`), plus member resolution into Arena vs.
// external (non-Arena) roster slots. No DB or server-only imports so unit tests
// run directly with `npm test`.

import type { FormTeamMemberSnapshot } from "./form-nudge-engine";
import {
  extractStudentIdFromEmail,
  type FormAnswers,
  type FormSchema,
} from "./form-schema";
import { detectFormTeamFieldMap } from "./form-teams-projection";
import {
  TEAM_DEFAULT_SIZE,
  TEAM_MAX_CONTEST_LABEL,
  TEAM_MAX_NAME,
  TEAM_MAX_SIZE,
  TEAM_MIN_SIZE,
} from "./team-rules";

export type FormResponseForTeamSync = {
  id: string;
  userId: string | null;
  accountName: string | null;
  accountEmail: string | null;
  accountHandle?: string | null;
  accountStudentId?: string | null;
  answers: FormAnswers;
};

export type FormedTeamForSync = {
  id: string;
  name: string;
  note?: string | null;
  arenaTeamId: string | null;
  membersSnapshot: FormTeamMemberSnapshot[];
};

export type ExtractedTeamMember = {
  userId: string | null;
  name: string;
  email: string | null;
  studentId: string | null;
  cfHandle: string | null;
};

export type ArenaTeamSyncDraft = {
  sourceKind: "form_team" | "response";
  sourceFormTeamId: string | null;
  sourceResponseId: string | null;
  name: string;
  contestLabel: string | null;
  bio: string | null;
  maxSize: number;
  members: ExtractedTeamMember[];
};

export type ExtractArenaTeamDraftsResult = {
  drafts: ArenaTeamSyncDraft[];
  skippedExisting: number;
  skippedSolo: number;
};

export type ArenaUserLookupRecord = {
  id: string;
  email: string;
  studentId: string | null;
  cfHandle: string | null;
  cfHandleAliases?: readonly string[];
};

export type ResolvedTeamRoster = {
  arenaUserIds: string[];
  externalMembers: Array<{
    name: string;
    email: string | null;
    studentId: string | null;
    cfHandle: string | null;
    role: "captain" | "member";
  }>;
};

function answerToString(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}

function normalizeEmail(raw: string | null | undefined): string | null {
  const clean = raw?.trim().toLowerCase() ?? "";
  if (!clean || !clean.includes("@")) return null;
  return clean.slice(0, 160);
}

function normalizeStudentId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 6 && digits.length <= 12 ? digits : null;
}

function normalizeCfHandle(raw: string | null | undefined): string | null {
  const clean = raw?.trim().replace(/^@+/, "") ?? "";
  if (!clean || /\s/.test(clean)) return null;
  return clean.slice(0, 48);
}

const PLACEHOLDER_NAME_RE = /^(n\/?a|none|null|nil|no|solo|tbd|-+|\.+|—+|_+)$/i;

function cleanMemberName(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed || PLACEHOLDER_NAME_RE.test(trimmed)) return "";
  // Never expose a raw email address or numeric student ID as a public display name.
  if (trimmed.includes("@") || /^\d{6,12}$/.test(trimmed)) return "";
  return trimmed.slice(0, 80);
}

function fallbackTeamName(firstMemberName: string, index: number): string {
  const safe = cleanMemberName(firstMemberName);
  const firstWord = safe.split(/\s+/)[0] ?? "";
  if (firstWord.length >= 2 && firstWord.toLowerCase() !== "teammate" && firstWord.toLowerCase() !== "external") {
    return `${firstWord}'s Team`.slice(0, TEAM_MAX_NAME);
  }
  return `Team ${index}`;
}

function dedupeMembers(raw: ExtractedTeamMember[]): ExtractedTeamMember[] {
  const out: ExtractedTeamMember[] = [];
  for (const m of raw) {
    const email = normalizeEmail(m.email);
    const sid = normalizeStudentId(m.studentId) ?? extractStudentIdFromEmail(email);
    const handle = normalizeCfHandle(m.cfHandle);
    const handleLower = handle?.toLowerCase() ?? null;
    const name = cleanMemberName(m.name) || handle || "Teammate";

    const existing = out.find(
      (e) =>
        (m.userId && e.userId === m.userId) ||
        (email && e.email === email) ||
        (sid && e.studentId === sid) ||
        (handleLower && e.cfHandle?.toLowerCase() === handleLower),
    );
    if (existing) {
      if (!existing.userId && m.userId) existing.userId = m.userId;
      if (!existing.email && email) existing.email = email;
      if (!existing.studentId && sid) existing.studentId = sid;
      if (!existing.cfHandle && handle) existing.cfHandle = handle;
      if (existing.name === "Teammate" && name !== "Teammate") {
        existing.name = name;
      }
      continue;
    }

    out.push({
      userId: m.userId,
      name: name.slice(0, 80),
      email,
      studentId: sid,
      cfHandle: handle,
    });
  }
  return out;
}

/**
 * Pure extraction of Arena Team drafts from a form's locked Connect teams and
 * multi-member responses (2+ distinct members). Solo/unpaired responses are skipped.
 */
export function extractArenaTeamDraftsFromForm(opts: {
  schema: FormSchema;
  formTitle: string;
  responses: readonly FormResponseForTeamSync[];
  formedTeams: readonly FormedTeamForSync[];
  alreadySyncedResponseIds?: ReadonlySet<string>;
}): ExtractArenaTeamDraftsResult {
  const { schema, formTitle, responses, formedTeams } = opts;
  const alreadySynced = opts.alreadySyncedResponseIds ?? new Set<string>();
  const contestLabel = formTitle.trim().slice(0, TEAM_MAX_CONTEST_LABEL) || null;
  const configuredSize = schema.teamFinder?.teamSize ?? TEAM_DEFAULT_SIZE;
  const fieldMap = detectFormTeamFieldMap(schema);
  const slot0 = fieldMap.memberSlots[0];

  const claimedResponseIds = new Set<string>();
  const drafts: ArenaTeamSyncDraft[] = [];
  let skippedExisting = 0;
  let skippedSolo = 0;

  // 1. Claim responses belonging to any committee-locked Connect team (`form_teams`).
  //    If a locked team does not yet have a linked Arena Team, emit a draft for it.
  for (const team of formedTeams) {
    const userIds = new Set(team.membersSnapshot.map((m) => m.userId).filter((id): id is string => Boolean(id)));
    const emails = new Set(
      team.membersSnapshot.map((m) => normalizeEmail(m.email)).filter((e): e is string => Boolean(e)),
    );
    const sids = new Set(
      team.membersSnapshot
        .map((m) => normalizeStudentId(m.studentId) ?? extractStudentIdFromEmail(m.email))
        .filter((s): s is string => Boolean(s)),
    );

    for (const r of responses) {
      if (claimedResponseIds.has(r.id)) continue;
      const slot0Email = slot0?.emailId ? normalizeEmail(answerToString(r.answers[slot0.emailId])) : null;
      const slot0Sid =
        (slot0?.studentIdId ? normalizeStudentId(answerToString(r.answers[slot0.studentIdId])) : null) ??
        extractStudentIdFromEmail(slot0Email);
      const rEmail = normalizeEmail(r.accountEmail) ?? slot0Email;
      const rSid = normalizeStudentId(r.accountStudentId) ?? extractStudentIdFromEmail(rEmail) ?? slot0Sid;
      if (
        (r.userId && userIds.has(r.userId)) ||
        (rEmail && emails.has(rEmail)) ||
        (slot0Email && emails.has(slot0Email)) ||
        (rSid && sids.has(rSid)) ||
        (slot0Sid && sids.has(slot0Sid))
      ) {
        claimedResponseIds.add(r.id);
      }
    }

    if (team.arenaTeamId) {
      skippedExisting++;
      continue;
    }

    const members = dedupeMembers(
      team.membersSnapshot.map((m) => ({
        userId: m.userId ?? null,
        name: m.name,
        email: m.email ?? null,
        studentId: m.studentId ?? null,
        cfHandle: m.handle ?? null,
      })),
    ).slice(0, TEAM_MAX_SIZE);

    if (members.length === 0) continue;

    drafts.push({
      sourceKind: "form_team",
      sourceFormTeamId: team.id,
      sourceResponseId: null,
      name: team.name.trim().slice(0, TEAM_MAX_NAME) || fallbackTeamName(members[0].name, drafts.length + 1),
      contestLabel,
      bio: team.note?.trim().slice(0, 300) || null,
      maxSize: Math.max(TEAM_MIN_SIZE, Math.min(TEAM_MAX_SIZE, Math.max(members.length, configuredSize))),
      members,
    });
  }

  // 2. Extract multi-member teams from remaining (unclaimed) form responses.
  for (const r of responses) {
    if (claimedResponseIds.has(r.id)) continue;
    if (alreadySynced.has(r.id)) {
      skippedExisting++;
      continue;
    }

    const extracted: ExtractedTeamMember[] = [];
    let slot0Populated = false;

    for (let i = 0; i < fieldMap.memberSlots.length; i++) {
      const slot = fieldMap.memberSlots[i];
      const rawName = slot.nameId ? answerToString(r.answers[slot.nameId]) : "";
      const name = cleanMemberName(rawName);
      const email = slot.emailId ? normalizeEmail(answerToString(r.answers[slot.emailId])) : null;
      const studentId =
        (slot.studentIdId ? normalizeStudentId(answerToString(r.answers[slot.studentIdId])) : null) ??
        extractStudentIdFromEmail(email);
      const cfHandle = slot.handleId ? normalizeCfHandle(answerToString(r.answers[slot.handleId])) : null;

      if (name || email || studentId || cfHandle) {
        if (i === 0) slot0Populated = true;
        extracted.push({
          userId: null,
          name: name || cfHandle || `Teammate ${i + 1}`,
          email,
          studentId,
          cfHandle,
        });
      }
    }

    const respEmail = normalizeEmail(r.accountEmail);
    const respSid = normalizeStudentId(r.accountStudentId) ?? extractStudentIdFromEmail(respEmail);
    const respHandle = normalizeCfHandle(r.accountHandle);
    const respUserId = r.userId ?? null;

    if (respUserId || respEmail) {
      const matched = extracted.find(
        (m) =>
          (respEmail && m.email === respEmail) ||
          (respSid && m.studentId === respSid) ||
          (respHandle && m.cfHandle?.toLowerCase() === respHandle.toLowerCase()),
      );
      if (matched) {
        if (!matched.userId && respUserId) matched.userId = respUserId;
        if (!matched.email && respEmail) matched.email = respEmail;
        if (!matched.studentId && respSid) matched.studentId = respSid;
        if (!matched.cfHandle && respHandle) matched.cfHandle = respHandle;
      } else if (!slot0Populated) {
        extracted.unshift({
          userId: respUserId,
          name: cleanMemberName(r.accountName) || respHandle || "Captain",
          email: respEmail,
          studentId: respSid,
          cfHandle: respHandle,
        });
      } else {
        const first = extracted[0];
        if (!first.userId && !first.email && !first.studentId) {
          if (respUserId) first.userId = respUserId;
          if (respEmail) first.email = respEmail;
          if (respSid) first.studentId = respSid;
          if (!first.cfHandle && respHandle) first.cfHandle = respHandle;
        }
      }
    }

    const members = dedupeMembers(extracted).slice(0, TEAM_MAX_SIZE);
    if (members.length < 2) {
      skippedSolo++;
      continue;
    }

    const rawTeamName = fieldMap.teamNameFieldId ? answerToString(r.answers[fieldMap.teamNameFieldId]) : "";
    const teamName = (rawTeamName || fallbackTeamName(members[0].name, drafts.length + 1)).slice(0, TEAM_MAX_NAME);

    drafts.push({
      sourceKind: "response",
      sourceFormTeamId: null,
      sourceResponseId: r.id,
      name: teamName,
      contestLabel,
      bio: null,
      maxSize: Math.max(TEAM_MIN_SIZE, Math.min(TEAM_MAX_SIZE, Math.max(members.length, configuredSize))),
      members,
    });
  }

  return { drafts, skippedExisting, skippedSolo };
}

/**
 * Filter out attendance-declined responses and any committee-formed teams whose members'
 * latest response on this form is `declined`. Expects `responses` ordered oldest-first
 * (`asc(submittedAt)`) so newer rows win on `allowMultiple` forms.
 */
export function filterActiveForArenaTeamSync<
  R extends {
    userId: string | null;
    userEmail?: string | null;
    respondentEmail?: string | null;
    attendanceStatus: string | null;
  },
  T extends {
    membersSnapshot: ReadonlyArray<{ userId?: string | null; email?: string | null }>;
  },
>(responses: readonly R[], formedTeams: readonly T[]): { activeResponses: R[]; activeFormedTeams: T[] } {
  const latestStatusByUserId = new Map<string, string | null>();
  const latestStatusByEmail = new Map<string, string | null>();
  const activeResponses = responses.filter((r) => {
    if (r.userId) latestStatusByUserId.set(r.userId, r.attendanceStatus);
    const email = (r.userEmail ?? r.respondentEmail)?.trim().toLowerCase();
    if (email) latestStatusByEmail.set(email, r.attendanceStatus);
    return r.attendanceStatus !== "declined";
  });

  const activeFormedTeams = formedTeams.filter((t) => {
    const hasDeclinedMember = t.membersSnapshot.some((m) => {
      if (m.userId && latestStatusByUserId.has(m.userId)) {
        return latestStatusByUserId.get(m.userId) === "declined";
      }
      const email = m.email?.trim().toLowerCase();
      return Boolean(email && latestStatusByEmail.get(email) === "declined");
    });
    return !hasDeclinedMember;
  });

  return { activeResponses, activeFormedTeams };
}

/**
 * Resolve extracted team members against known Arena users (by userId, email,
 * PSUT student ID, or Codeforces handle). Unmatched teammates become external
 * roster entries so non-Arena teammates are still preserved on the team.
 */
export function resolveRosterMembers(
  members: readonly ExtractedTeamMember[],
  knownUsers: readonly ArenaUserLookupRecord[],
): ResolvedTeamRoster {
  const byId = new Map<string, ArenaUserLookupRecord>();
  const byEmail = new Map<string, ArenaUserLookupRecord>();
  const bySid = new Map<string, ArenaUserLookupRecord>();
  const byHandle = new Map<string, ArenaUserLookupRecord>();

  for (const u of knownUsers) {
    byId.set(u.id, u);
    const e = normalizeEmail(u.email);
    if (e) byEmail.set(e, u);
    const s = normalizeStudentId(u.studentId) ?? extractStudentIdFromEmail(e);
    if (s) bySid.set(s, u);
    const h = normalizeCfHandle(u.cfHandle)?.toLowerCase();
    if (h) byHandle.set(h, u);
  }
  for (const u of knownUsers) {
    if (!u.cfHandleAliases?.length) continue;
    for (const alias of u.cfHandleAliases) {
      const a = normalizeCfHandle(alias)?.toLowerCase();
      if (a && !byHandle.has(a)) byHandle.set(a, u);
    }
  }

  const arenaUserIds: string[] = [];
  const seenArenaIds = new Set<string>();
  const rawExternal: Array<{
    name: string;
    email: string | null;
    studentId: string | null;
    cfHandle: string | null;
    wasFirstSlot: boolean;
  }> = [];

  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    const matched =
      (m.userId ? byId.get(m.userId) : undefined) ??
      (m.email ? byEmail.get(m.email.toLowerCase()) : undefined) ??
      (m.studentId ? bySid.get(m.studentId) : undefined) ??
      (m.cfHandle ? byHandle.get(m.cfHandle.toLowerCase()) : undefined);

    if (matched) {
      if (!seenArenaIds.has(matched.id)) {
        seenArenaIds.add(matched.id);
        arenaUserIds.push(matched.id);
      }
    } else {
      const handle = normalizeCfHandle(m.cfHandle);
      rawExternal.push({
        name: cleanMemberName(m.name) || handle || "External Member",
        email: normalizeEmail(m.email),
        studentId: normalizeStudentId(m.studentId) ?? extractStudentIdFromEmail(m.email),
        cfHandle: handle,
        wasFirstSlot: i === 0,
      });
    }
  }

  // Only designate an external member as captain if there are 0 Arena members on the team.
  const externalMembers = rawExternal.map((ext, idx) => ({
    name: ext.name,
    email: ext.email,
    studentId: ext.studentId,
    cfHandle: ext.cfHandle,
    role: (arenaUserIds.length === 0 && (ext.wasFirstSlot || idx === 0) ? "captain" : "member") as
      | "captain"
      | "member",
  }));

  return { arenaUserIds, externalMembers };
}

/** True when a form schema can produce team rosters (has Team Name, >= 2 member slots, or Team Finder enabled). */
export function isTeamStructuredForm(schema: FormSchema): boolean {
  if (schema.teamFinder?.enabled) return true;
  const map = detectFormTeamFieldMap(schema);
  return Boolean(map.teamNameFieldId) || map.memberSlots.length >= 2;
}
