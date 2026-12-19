import { hmac, safeEqual } from "./crypto";
import { extractEntryEmails, extractEntryStudentIds } from "./form-bulk-import";
import {
  emailQuestionIds,
  extractStudentIdFromEmail,
  studentIdQuestionIds,
  type FormAnswers,
  type FormSchema,
} from "./form-schema";
import {
  detectFormTeamFieldMap,
  mergeFormedTeamsIntoResponses,
  type FormedTeamInput,
} from "./form-teams-projection";
import { normalizeStudentId } from "./icpc-rules";
import { sanitizeReplyToEmail } from "./notify-rules";

// Pure logic for form attendance confirmation:
// - Signed, tamper-proof HMAC tokens so students/teammates can confirm or change
//   their attendance from email buttons without logging in.
// - Batched email + student-ID recipient resolution (reusing form-bulk-import & form-schema).
// - Canonical locked-team collapsing shared between UI and email sender.
// - Team-aware stats, status badges & filtering (one person from a team is enough to confirm).

export type AttendanceStatus = "pending" | "confirmed" | "declined";
export type AttendanceDecision = "confirmed" | "declined";
export type AttendanceDeclineScope = "team" | "member";

export function isAttendanceDecision(v: unknown): v is AttendanceDecision {
  return v === "confirmed" || v === "declined";
}

export function isAttendanceStatus(v: unknown): v is AttendanceStatus {
  return v === "pending" || v === "confirmed" || v === "declined";
}

export function isAttendanceDeclineScope(v: unknown): v is AttendanceDeclineScope {
  return v === "team" || v === "member";
}

/** Shared status badge label & Tailwind classes for AttendancePanel and ResponsesView Table. */
export function attendanceStatusBadge(
  status: AttendanceStatus | null | undefined,
  sentCount = 0,
): { label: string; cls: string } {
  if (status === "confirmed") return { label: "✓ CONFIRMED", cls: "bg-phosphor text-console" };
  if (status === "declined") return { label: "✕ DECLINED", cls: "bg-signal text-white" };
  if (status === "pending") return { label: "⏳ PENDING", cls: "bg-amber text-console" };
  if (sentCount > 0) return { label: "— RESET", cls: "bg-beige text-console/80" };
  return { label: "— NOT SENT", cls: "bg-beige text-console/80" };
}

/** Attendance links stay valid for 60 days so students can revisit and change their answer before/during an event. */
export const ATTENDANCE_TOKEN_TTL_MS = 60 * 24 * 60 * 60 * 1000;

/** Student-ID lookup tokens stay valid for 30 minutes and never carry email/name PII. */
export const STUDENT_ID_ATTENDANCE_TOKEN_TTL_MS = 30 * 60 * 1000;

export type AttendanceTokenMode = "full" | "student_id";

export type AttendanceTokenPayload = {
  formId: string;
  responseId: string;
  email: string;
  name: string | null;
  mode?: AttendanceTokenMode;
  studentId?: string | null;
};

type EncodedAttendanceToken = {
  f: string;
  r: string;
  e: string;
  n?: string;
  m?: "s";
  s?: string;
  x: number;
};

/** Create a signed URL-safe token encoding `(formId, responseId, email, optional name, expiry)`. */
export function makeAttendanceToken(
  input: {
    formId: string;
    responseId: string;
    email: string;
    name?: string | null;
    mode?: AttendanceTokenMode;
    studentId?: string | null;
  },
  nowMs = Date.now(),
): string {
  const isStudentIdMode = input.mode === "student_id";
  const cleanEmail = isStudentIdMode ? "" : input.email.trim().toLowerCase();
  const cleanName = isStudentIdMode ? undefined : input.name?.trim().slice(0, 80) || undefined;
  const cleanSid = isStudentIdMode ? input.studentId?.trim() || undefined : undefined;
  const ttlMs = isStudentIdMode ? STUDENT_ID_ATTENDANCE_TOKEN_TTL_MS : ATTENDANCE_TOKEN_TTL_MS;
  const payload: EncodedAttendanceToken = {
    f: input.formId,
    r: input.responseId,
    e: cleanEmail,
    ...(cleanName ? { n: cleanName } : {}),
    ...(isStudentIdMode ? { m: "s", ...(cleanSid ? { s: cleanSid } : {}) } : {}),
    x: Math.floor((nowMs + ttlMs) / 1000),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = hmac(`form-att:v1:${body}`);
  return `${body}.${sig}`;
}

/** Verify a signed attendance token and return its payload, or null if tampered, malformed, or expired. */
export function verifyAttendanceToken(token: string, nowMs = Date.now()): AttendanceTokenPayload | null {
  if (!token || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;
  try {
    const expected = hmac(`form-att:v1:${body}`);
    if (!safeEqual(sig, expected)) return null;
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<EncodedAttendanceToken>;
    if (
      typeof parsed.f !== "string" ||
      !parsed.f ||
      typeof parsed.r !== "string" ||
      !parsed.r ||
      typeof parsed.x !== "number" ||
      !Number.isFinite(parsed.x)
    ) {
      return null;
    }
    if (parsed.x * 1000 <= nowMs) return null;
    if (parsed.m === "s") {
      if (typeof parsed.s !== "string" || !parsed.s.trim()) return null;
      return {
        formId: parsed.f,
        responseId: parsed.r,
        email: "",
        name: null,
        mode: "student_id",
        studentId: parsed.s.trim(),
      };
    }
    if (parsed.m !== undefined) return null;
    if (typeof parsed.e !== "string" || !parsed.e) return null;
    return {
      formId: parsed.f,
      responseId: parsed.r,
      email: parsed.e.trim().toLowerCase(),
      name: typeof parsed.n === "string" && parsed.n.trim() ? parsed.n.trim() : null,
    };
  } catch {
    return null;
  }
}

/** Build the website confirmation page URL for an attendance link (optionally pre-selecting confirmed/declined). */
export function attendanceActionUrl(slug: string, token: string, choice?: AttendanceDecision): string {
  const base = `/forms/${encodeURIComponent(slug)}/attendance?token=${encodeURIComponent(token)}`;
  return choice ? `${base}&choice=${choice}` : base;
}

/** Build the public shareable self-service attendance URL for a form (no personal token). */
export function attendanceShareUrl(slug: string): string {
  return `/forms/${encodeURIComponent(slug)}/attendance`;
}

/**
 * Guardrail for unverified Student-ID lookup mode:
 * - Confirming attendance is always allowed.
 * - On team registrations, "Only I can't attend" (member scope) is allowed.
 * - Cancelling a whole team or solo registration requires Arena sign-in or the personal email link.
 */
export function canStudentIdModeSubmit(
  decision: AttendanceDecision,
  isTeam: boolean,
  declineScope: AttendanceDeclineScope | null,
): boolean {
  if (decision === "confirmed") return true;
  return isTeam && declineScope === "member";
}

export type AttendanceRecipientSource = "form" | "account" | "student_id" | "team";

export type ResolvedAttendanceRecipient = {
  email: string;
  name: string | null;
  studentId: string | null;
  source: AttendanceRecipientSource;
  /** Matched non-banned Arena user ID when this recipient has an Arena account. */
  userId?: string | null;
};

export type AttendanceResponseInput = {
  id: string;
  userId?: string | null;
  respondentName?: string | null;
  respondentEmail?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  /** True when the linked user account is an ephemeral test account (its synthetic email must not be emailed). */
  isTestAccount?: boolean;
  answers: FormAnswers;
  partySize?: number;
  teamName?: string | null;
  lockedTeamMembers?: ReadonlyArray<{
    userId?: string | null;
    name?: string | null;
    email?: string | null;
    studentId?: string | null;
  }>;
};

export type AttendanceLookupUser = {
  id: string;
  name: string;
  email: string;
  studentId: string | null;
  banned?: boolean;
};

export type AttendanceUserMaps = {
  byId: Map<string, AttendanceLookupUser>;
  byEmail: Map<string, AttendanceLookupUser>;
  byStudentId: Map<string, AttendanceLookupUser>;
};

export type PrecomputedAttendanceSchema = {
  emailQIds: string[];
  sidQIds: string[];
};

export function precomputeAttendanceSchema(schema: FormSchema): PrecomputedAttendanceSchema {
  return {
    emailQIds: emailQuestionIds(schema),
    sidQIds: studentIdQuestionIds(schema),
  };
}

/**
 * Collect all unique emails, student IDs, and user IDs across a batch of form responses
 * in one pass so callers can resolve Arena accounts in a single SQL query.
 */
export function collectAttendanceLookupKeys(
  schema: FormSchema,
  responses: ReadonlyArray<AttendanceResponseInput>,
  precomputed?: PrecomputedAttendanceSchema,
): { emails: string[]; studentIds: string[]; userIds: string[] } {
  const { emailQIds, sidQIds } = precomputed ?? precomputeAttendanceSchema(schema);
  const emails = new Set<string>();
  const studentIds = new Set<string>();
  const userIds = new Set<string>();

  for (const r of responses) {
    if (r.userId && !r.isTestAccount) userIds.add(r.userId);
    const extraEmails = r.isTestAccount ? [r.respondentEmail] : [r.userEmail, r.respondentEmail];
    for (const email of extractEntryEmails(schema, r.answers, extraEmails, emailQIds)) {
      const clean = sanitizeReplyToEmail(email);
      if (!clean) continue;
      emails.add(clean);
      const sid = extractStudentIdFromEmail(clean);
      if (sid) studentIds.add(sid);
    }
    for (const sid of extractEntryStudentIds(schema, r.answers, sidQIds)) {
      studentIds.add(sid);
    }
    for (const m of r.lockedTeamMembers ?? []) {
      if (m.userId) userIds.add(m.userId);
      const cleanEmail = sanitizeReplyToEmail(m.email);
      if (cleanEmail) {
        emails.add(cleanEmail);
        const sid = extractStudentIdFromEmail(cleanEmail);
        if (sid) studentIds.add(sid);
      }
      if (m.studentId?.trim()) studentIds.add(m.studentId.trim());
    }
  }

  return {
    emails: [...emails],
    studentIds: [...studentIds],
    userIds: [...userIds],
  };
}

/** Index queried Arena users by ID, lowercase email, and student ID (preferring non-banned accounts). */
export function buildAttendanceUserMaps(matchedUsers: ReadonlyArray<AttendanceLookupUser>): AttendanceUserMaps {
  const byId = new Map<string, AttendanceLookupUser>();
  const byEmail = new Map<string, AttendanceLookupUser>();
  const byStudentId = new Map<string, AttendanceLookupUser>();

  for (const u of matchedUsers) {
    byId.set(u.id, u);
    const lowerEmail = u.email.trim().toLowerCase();
    if (lowerEmail) {
      const prev = byEmail.get(lowerEmail);
      if (!prev || (prev.banned && !u.banned)) byEmail.set(lowerEmail, u);
    }
    const sid = u.studentId?.trim() || extractStudentIdFromEmail(u.email);
    if (sid) {
      const prev = byStudentId.get(sid);
      if (!prev || (prev.banned && !u.banned)) byStudentId.set(sid, u);
    }
  }

  return { byId, byEmail, byStudentId };
}

export type ResolvedResponseAttendanceTargets = {
  responseId: string;
  displayLabel: string;
  teamName: string | null;
  partySize: number;
  isTeam: boolean;
  recipients: ResolvedAttendanceRecipient[];
  unresolvedStudentIds: string[];
};

/**
 * Resolve all unique, valid recipient emails for a single form response — combining:
 * 1. Explicit emails entered in the form (including teammate email fields),
 * 2. Linked account / respondent email (skipping ephemeral test accounts & banned users),
 * 3. Committee-formed locked team member emails (when applicable), and
 * 4. Emails looked up from Student IDs in the form via the Arena users directory.
 */
export function resolveResponseAttendanceTargets(
  schema: FormSchema,
  response: AttendanceResponseInput,
  userMaps: AttendanceUserMaps,
  precomputed?: PrecomputedAttendanceSchema,
): ResolvedResponseAttendanceTargets {
  const { emailQIds, sidQIds } = precomputed ?? precomputeAttendanceSchema(schema);
  const byEmail = new Map<string, ResolvedAttendanceRecipient>();
  const coveredSids = new Set<string>();

  const addRecipient = (
    rawEmail: string | null | undefined,
    source: AttendanceRecipientSource,
    nameHint?: string | null,
    sidHint?: string | null,
    userIdHint?: string | null,
  ) => {
    const clean = sanitizeReplyToEmail(rawEmail);
    if (!clean) return;
    const matched = userMaps.byEmail.get(clean);
    const hintedUser = userIdHint ? userMaps.byId.get(userIdHint) : undefined;
    // Consistently skip banned users across direct email, linked account, and Student-ID resolution
    if (matched?.banned || hintedUser?.banned) return;
    const resolvedUserId = matched?.id ?? hintedUser?.id ?? null;
    const resolvedSid = sidHint?.trim() || matched?.studentId || extractStudentIdFromEmail(clean);
    if (resolvedSid) coveredSids.add(resolvedSid);

    const existing = byEmail.get(clean);
    if (existing) {
      if (!existing.name && (nameHint?.trim() || matched?.name)) {
        existing.name = nameHint?.trim() || matched?.name || null;
      }
      if (!existing.studentId && resolvedSid) existing.studentId = resolvedSid;
      if (!existing.userId && resolvedUserId) existing.userId = resolvedUserId;
      return;
    }
    byEmail.set(clean, {
      email: clean,
      name: nameHint?.trim() || matched?.name || null,
      studentId: resolvedSid ?? null,
      source,
      userId: resolvedUserId,
    });
  };

  // 1. Linked user account email (skip synthetic test accounts)
  if (!response.isTestAccount) {
    const directUser = response.userId ? userMaps.byId.get(response.userId) : undefined;
    if (!directUser?.banned) {
      addRecipient(
        response.userEmail ?? directUser?.email,
        "account",
        response.userName ?? directUser?.name ?? response.respondentName,
        directUser?.studentId,
        directUser?.id ?? response.userId ?? null,
      );
    }
  }

  // 2. Explicit respondent email
  addRecipient(response.respondentEmail, "form", response.respondentName);

  // 3. All email fields in form answers (covers submitter + teammate email slots)
  for (const email of extractEntryEmails(schema, response.answers, undefined, emailQIds)) {
    addRecipient(email, "form");
  }

  // 4. Committee-formed locked team members (if merged)
  const lockedSids: string[] = [];
  for (const m of response.lockedTeamMembers ?? []) {
    const mUser = m.userId ? userMaps.byId.get(m.userId) : undefined;
    if (!mUser?.banned) {
      addRecipient(
        m.email ?? mUser?.email,
        "team",
        m.name ?? mUser?.name,
        m.studentId ?? mUser?.studentId,
        mUser?.id ?? m.userId ?? null,
      );
    }
    if (m.studentId?.trim()) lockedSids.push(m.studentId.trim());
  }

  // 5. Figure out emails by Student ID (form student-ID fields + locked team student IDs)
  const allSids = [...new Set([...extractEntryStudentIds(schema, response.answers, sidQIds), ...lockedSids])];
  const unresolvedStudentIds: string[] = [];
  for (const sid of allSids) {
    const matched = userMaps.byStudentId.get(sid);
    if (matched) {
      if (!matched.banned && sanitizeReplyToEmail(matched.email)) {
        addRecipient(matched.email, "student_id", matched.name, sid, matched.id);
      }
    } else if (!coveredSids.has(sid)) {
      unresolvedStudentIds.push(sid);
    }
  }

  const recipients = [...byEmail.values()];
  const partySize = Math.max(1, response.partySize ?? 1);
  const teamName = response.teamName?.trim() || null;
  const isTeam = partySize > 1 || Boolean(teamName);
  const displayLabel =
    teamName ||
    response.userName?.trim() ||
    response.respondentName?.trim() ||
    recipients[0]?.name ||
    recipients[0]?.email ||
    "Registration";

  return {
    responseId: response.id,
    displayLabel,
    teamName,
    partySize,
    isTeam,
    recipients,
    unresolvedStudentIds,
  };
}

export type RawAttendanceResponseRow = {
  id: string;
  userId: string | null;
  respondentName: string | null;
  respondentEmail: string | null;
  userName: string | null;
  userEmail: string | null;
  userTestExpiresAt?: Date | null;
  answers: FormAnswers;
  partySize: number;
  attendanceStatus: AttendanceStatus | null;
  attendanceDeclineScope?: AttendanceDeclineScope | null;
  attendanceSentAt: Date | null;
  attendanceSentCount: number;
  attendanceUpdatedAt: Date | null;
  attendanceActorEmail: string | null;
  attendanceActorName: string | null;
  attendanceNote: string | null;
};

export type CanonicalAttendanceEntry<T extends RawAttendanceResponseRow = RawAttendanceResponseRow> = {
  leadRow: T;
  siblingIds: string[];
  lockedTeamName: string | null;
  input: AttendanceResponseInput;
};

/**
 * Build canonical attendance entries using the exact same `mergeFormedTeamsIntoResponses`
 * projection as `/forms/[slug]/responses`, guaranteeing that the UI preview and the
 * `sendFormAttendanceEmailsAction` sender always agree on lead response IDs, merged
 * team answers, sibling IDs, and attendance status.
 */
export function buildCanonicalAttendanceEntries<T extends RawAttendanceResponseRow>(
  schema: FormSchema,
  responses: ReadonlyArray<T>,
  formedTeams: ReadonlyArray<FormedTeamInput>,
): { entries: CanonicalAttendanceEntry<T>[]; untrackedLockedTeamsCount: number } {
  const rawById = new Map(responses.map((r) => [r.id, r]));
  const teamById = new Map(formedTeams.map((t) => [t.id, t]));
  const teamFieldMap = detectFormTeamFieldMap(schema);
  const teamNameQId = teamFieldMap.teamNameFieldId;

  // Track every member response ID belonging to each locked team so updates sync across siblings
  const memberIdsByTeamId = new Map<string, Set<string>>();
  for (const team of formedTeams) {
    const uidSet = new Set(team.membersSnapshot.map((m) => m.userId).filter((u): u is string => Boolean(u)));
    const emailSet = new Set(
      team.membersSnapshot.map((m) => m.email?.trim().toLowerCase()).filter((e): e is string => Boolean(e)),
    );
    const sidSet = new Set(team.membersSnapshot.map((m) => m.studentId?.trim()).filter((s): s is string => Boolean(s)));
    const ids = new Set<string>();
    for (const r of responses) {
      if (r.userId && uidSet.has(r.userId)) {
        ids.add(r.id);
        continue;
      }
      const em = (r.userEmail ?? r.respondentEmail)?.trim().toLowerCase();
      if (em && emailSet.has(em)) {
        ids.add(r.id);
        continue;
      }
      const sid = em ? extractStudentIdFromEmail(em) : null;
      if (sid && sidSet.has(sid)) ids.add(r.id);
    }
    memberIdsByTeamId.set(team.id, ids);
  }

  const mergeable = responses.map((r) => ({
    id: r.id,
    userId: r.userId,
    accountName: r.userName ?? r.respondentName,
    accountEmail: r.userEmail ?? r.respondentEmail,
    answers: r.answers,
    lockedTeam: undefined as { id: string; name: string } | undefined,
  }));

  const merged = mergeFormedTeamsIntoResponses(schema, mergeable, formedTeams, (team, answers, lead, meta) => ({
    id: lead?.id ?? `team:${team.id}`,
    userId: lead?.userId ?? team.membersSnapshot[0]?.userId ?? null,
    accountName: lead?.accountName ?? team.membersSnapshot[0]?.name ?? team.name,
    accountEmail: lead?.accountEmail ?? team.membersSnapshot[0]?.email ?? null,
    answers,
    lockedTeam: { id: meta.id, name: meta.name },
  }));

  const entries: CanonicalAttendanceEntry<T>[] = [];
  let untrackedLockedTeamsCount = 0;

  for (const m of merged) {
    if (m.id.startsWith("team:")) {
      untrackedLockedTeamsCount++;
      continue;
    }
    const raw = rawById.get(m.id);
    if (!raw) continue;

    const lockedTeamObj = m.lockedTeam ? teamById.get(m.lockedTeam.id) : undefined;
    const siblingSet = lockedTeamObj ? new Set(memberIdsByTeamId.get(lockedTeamObj.id) ?? [raw.id]) : new Set([raw.id]);
    siblingSet.add(raw.id);

    const rawTname = teamNameQId ? m.answers[teamNameQId] : undefined;
    const answerTeamName = typeof rawTname === "string" && rawTname.trim() ? rawTname.trim() : null;

    entries.push({
      leadRow: raw,
      siblingIds: [...siblingSet],
      lockedTeamName: lockedTeamObj?.name ?? null,
      input: {
        id: raw.id,
        userId: raw.userId,
        respondentName: raw.respondentName,
        respondentEmail: raw.respondentEmail,
        userName: raw.userName,
        userEmail: raw.userEmail,
        isTestAccount: Boolean(raw.userTestExpiresAt),
        answers: m.answers,
        partySize: lockedTeamObj ? Math.max(raw.partySize, lockedTeamObj.membersSnapshot.length) : raw.partySize,
        teamName: lockedTeamObj?.name ?? answerTeamName,
        lockedTeamMembers: lockedTeamObj?.membersSnapshot,
      },
    });
  }

  return { entries, untrackedLockedTeamsCount };
}

export type AttendanceStats = {
  total: number;
  confirmed: number;
  declined: number;
  pending: number;
  notSent: number;
  totalUsers: number;
  confirmedUsers: number;
  declinedUsers: number;
  pendingUsers: number;
  notSentUsers: number;
};

export function isResponseDeclined(row: { attendanceStatus?: AttendanceStatus | null }): boolean {
  return row.attendanceStatus === "declined";
}

/**
 * Effective attending headcount for a response:
 * - Whole-team / solo `declined` -> 0
 * - `attendanceDeclineScope === "member"` -> drops by 1 (clamped to >= 1)
 * - Otherwise -> full registered partySize (clamped to >= 1)
 */
export function effectiveAttendancePartySize(
  partySize: number | null | undefined,
  status?: AttendanceStatus | null,
  declineScope?: AttendanceDeclineScope | null,
): number {
  const base = Math.max(1, partySize ?? 1);
  if (status === "declined") return 0;
  if (declineScope === "member") return Math.max(1, base - 1);
  return base;
}

/** Compute response-level and participant-headcount attendance breakdown. */
export function computeAttendanceStats(
  items: ReadonlyArray<{
    attendanceStatus: AttendanceStatus | null;
    attendanceDeclineScope?: AttendanceDeclineScope | null;
    partySize?: number;
  }>,
): AttendanceStats {
  const stats: AttendanceStats = {
    total: 0,
    confirmed: 0,
    declined: 0,
    pending: 0,
    notSent: 0,
    totalUsers: 0,
    confirmedUsers: 0,
    declinedUsers: 0,
    pendingUsers: 0,
    notSentUsers: 0,
  };
  for (const item of items) {
    const baseSize = Math.max(1, item.partySize ?? 1);
    const activeSize = effectiveAttendancePartySize(baseSize, item.attendanceStatus, item.attendanceDeclineScope);
    const droppedMembers = item.attendanceStatus === "declined" ? baseSize : Math.max(0, baseSize - activeSize);
    stats.total += 1;
    stats.totalUsers += baseSize;
    if (item.attendanceStatus === "confirmed") {
      stats.confirmed += 1;
      stats.confirmedUsers += activeSize;
      stats.declinedUsers += droppedMembers;
    } else if (item.attendanceStatus === "declined") {
      stats.declined += 1;
      stats.declinedUsers += baseSize;
    } else if (item.attendanceStatus === "pending") {
      stats.pending += 1;
      stats.pendingUsers += activeSize;
      stats.declinedUsers += droppedMembers;
    } else {
      stats.notSent += 1;
      stats.notSentUsers += activeSize;
      stats.declinedUsers += droppedMembers;
    }
  }
  return stats;
}

function findCanonicalEntry<T extends RawAttendanceResponseRow>(
  schema: FormSchema,
  entries: ReadonlyArray<CanonicalAttendanceEntry<T>>,
  criteria: {
    studentId?: string | null;
    user?: { id: string; email: string; banned?: boolean } | null;
  },
  precomputed?: PrecomputedAttendanceSchema,
): CanonicalAttendanceEntry<T> | null {
  const sid = normalizeStudentId(criteria.studentId);
  const validUser = criteria.user && !criteria.user.banned ? criteria.user : null;
  const matchedEmail = validUser?.email.trim().toLowerCase() || null;
  if (!sid && !validUser && !matchedEmail) return null;

  const { emailQIds, sidQIds } = precomputed ?? precomputeAttendanceSchema(schema);
  let fallbackMatch: CanonicalAttendanceEntry<T> | null = null;

  for (const entry of entries) {
    const inp = entry.input;
    let matched = false;

    // 1. Linked Arena user match
    if (validUser && !inp.isTestAccount && inp.userId === validUser.id) {
      matched = true;
    }

    // 2. Locked team members match (userId, studentId, or email)
    if (!matched && inp.lockedTeamMembers) {
      for (const m of inp.lockedTeamMembers) {
        if (validUser && m.userId && m.userId === validUser.id) {
          matched = true;
          break;
        }
        if (sid && normalizeStudentId(m.studentId) === sid) {
          matched = true;
          break;
        }
        const mEmail = m.email?.trim().toLowerCase();
        if (
          mEmail &&
          ((sid && extractStudentIdFromEmail(mEmail) === sid) || (matchedEmail && mEmail === matchedEmail))
        ) {
          matched = true;
          break;
        }
      }
    }

    // 3. Explicit Student ID fields in form answers
    if (!matched && sid) {
      for (const ansSid of extractEntryStudentIds(schema, inp.answers, sidQIds)) {
        if (normalizeStudentId(ansSid) === sid) {
          matched = true;
          break;
        }
      }
    }

    // 4. Emails in form answers or respondent/account emails (embedded PSUT ID or matched user's email)
    if (!matched) {
      const extraEmails = inp.isTestAccount ? [inp.respondentEmail] : [inp.userEmail, inp.respondentEmail];
      for (const email of extractEntryEmails(schema, inp.answers, extraEmails, emailQIds)) {
        const lower = email.trim().toLowerCase();
        if ((sid && extractStudentIdFromEmail(lower) === sid) || (matchedEmail && lower === matchedEmail)) {
          matched = true;
          break;
        }
      }
    }

    if (matched) {
      if (entry.lockedTeamName) return entry;
      if (!fallbackMatch) fallbackMatch = entry;
    }
  }

  return fallbackMatch;
}

/**
 * Find the canonical attendance entry (team or solo) that a Student ID belongs to.
 * Matches form Student ID fields, `@std.psut.edu.jo` emails, locked team members, and an optional
 * matched Arena user account. Prefers locked-team entries when multiple responses exist.
 */
export function findCanonicalEntryForStudentId<T extends RawAttendanceResponseRow>(
  schema: FormSchema,
  entries: ReadonlyArray<CanonicalAttendanceEntry<T>>,
  rawStudentId: string,
  matchedUser?: AttendanceLookupUser | null,
  precomputed?: PrecomputedAttendanceSchema,
): CanonicalAttendanceEntry<T> | null {
  const sid = normalizeStudentId(rawStudentId);
  if (!sid) return null;
  return findCanonicalEntry(schema, entries, { studentId: sid, user: matchedUser }, precomputed);
}

/**
 * Find the canonical attendance entry (team or solo) for a logged-in Arena user.
 * Matches by userId, email (account/respondent/form/locked team), or Student ID in one pass,
 * always preferring committee-formed locked teams over earlier solo rows.
 */
export function findCanonicalEntryForUser<T extends RawAttendanceResponseRow>(
  schema: FormSchema,
  entries: ReadonlyArray<CanonicalAttendanceEntry<T>>,
  user: { id: string; email: string; studentId?: string | null },
  precomputed?: PrecomputedAttendanceSchema,
): CanonicalAttendanceEntry<T> | null {
  const lowerEmail = user.email.trim().toLowerCase();
  const sid = normalizeStudentId(user.studentId) ?? extractStudentIdFromEmail(lowerEmail);
  return findCanonicalEntry(
    schema,
    entries,
    { studentId: sid, user: { id: user.id, email: lowerEmail, banned: false } },
    precomputed,
  );
}

function extractActorStudentId(actor: {
  email?: string | null;
  name?: string | null;
  studentId?: string | null;
}): string | null {
  const direct = normalizeStudentId(actor.studentId);
  if (direct) return direct;
  const fromEmail = extractStudentIdFromEmail(actor.email);
  if (fromEmail) return fromEmail;
  const labelMatch = actor.name?.match(/^Student ID\s+(\d{7,10})$/i);
  return labelMatch ? labelMatch[1] : null;
}

/**
 * Determine whether two attendance actors represent the same student across full-token (email/login)
 * and `student_id` modes so a student can always clear their own "Only I can't attend" flag.
 */
export function isSameAttendanceActor(
  previous: { email: string | null; name: string | null },
  current: { email: string | null; name: string | null; studentId?: string | null },
): boolean {
  const prevEmail = previous.email?.trim().toLowerCase() || null;
  const currEmail = current.email?.trim().toLowerCase() || null;
  if (prevEmail && currEmail && prevEmail === currEmail) return true;

  const prevName = previous.name?.trim() || null;
  const currName = current.name?.trim() || null;
  if (prevName && currName && prevName === currName) return true;

  const prevSid = extractActorStudentId(previous);
  const currSid = extractActorStudentId(current);
  return Boolean(prevSid && currSid && prevSid === currSid);
}

/**
 * Privacy-safe display label for unauthenticated Student-ID lookups:
 * shows the team name when present, never another student's full name or email.
 */
export function formatStudentIdRegistrationLabel(teamName: string | null, isTeam: boolean): string {
  const cleanTeam = teamName?.trim();
  if (cleanTeam) return cleanTeam;
  return isTeam ? "Registered Team" : "Individual Registration";
}
