import { hmac, safeEqual } from "./crypto";
import { extractEntryEmails, extractEntryStudentIds } from "./form-bulk-import";
import {
  emailQuestionIds,
  extractStudentIdFromEmail,
  studentIdQuestionIds,
  type FormAnswers,
  type FormSchema,
} from "./form-schema";
import { sanitizeReplyToEmail } from "./notify-rules";

// Pure logic for form attendance confirmation:
// - Signed, tamper-proof HMAC tokens so students/teammates can confirm or change
//   their attendance from email buttons without logging in.
// - Batched email + student-ID recipient resolution (reusing form-bulk-import & form-schema).
// - Team-aware stats & filtering (one person from a team is enough to confirm).

export type AttendanceStatus = "pending" | "confirmed" | "declined";
export type AttendanceDecision = "confirmed" | "declined";

export function isAttendanceDecision(v: unknown): v is AttendanceDecision {
  return v === "confirmed" || v === "declined";
}

export function isAttendanceStatus(v: unknown): v is AttendanceStatus {
  return v === "pending" || v === "confirmed" || v === "declined";
}

/** Attendance links stay valid for 60 days so students can revisit and change their answer before/during an event. */
export const ATTENDANCE_TOKEN_TTL_MS = 60 * 24 * 60 * 60 * 1000;

export type AttendanceTokenPayload = {
  formId: string;
  responseId: string;
  email: string;
  name: string | null;
};

type EncodedAttendanceToken = {
  f: string;
  r: string;
  e: string;
  n?: string;
  x: number;
};

/** Create a signed URL-safe token encoding `(formId, responseId, email, optional name, expiry)`. */
export function makeAttendanceToken(
  input: { formId: string; responseId: string; email: string; name?: string | null },
  nowMs = Date.now(),
): string {
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanName = input.name?.trim().slice(0, 80) || undefined;
  const payload: EncodedAttendanceToken = {
    f: input.formId,
    r: input.responseId,
    e: cleanEmail,
    ...(cleanName ? { n: cleanName } : {}),
    x: Math.floor((nowMs + ATTENDANCE_TOKEN_TTL_MS) / 1000),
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
      typeof parsed.e !== "string" ||
      !parsed.e ||
      typeof parsed.x !== "number" ||
      !Number.isFinite(parsed.x)
    ) {
      return null;
    }
    if (parsed.x * 1000 <= nowMs) return null;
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

/** Build the website confirmation page URL for an email button (`confirmed` or `declined`). */
export function attendanceActionUrl(slug: string, token: string, choice: AttendanceDecision): string {
  return `/forms/${encodeURIComponent(slug)}/attendance?token=${encodeURIComponent(token)}&choice=${choice}`;
}

export type AttendanceRecipientSource = "form" | "account" | "student_id" | "team";

export type ResolvedAttendanceRecipient = {
  email: string;
  name: string | null;
  studentId: string | null;
  source: AttendanceRecipientSource;
};

export type AttendanceResponseInput = {
  id: string;
  userId?: string | null;
  respondentName?: string | null;
  respondentEmail?: string | null;
  userName?: string | null;
  userEmail?: string | null;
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
    if (r.userId) userIds.add(r.userId);
    for (const email of extractEntryEmails(schema, r.answers, [r.userEmail, r.respondentEmail], emailQIds)) {
      emails.add(email);
      const sid = extractStudentIdFromEmail(email);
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
 * 2. Linked account / respondent email,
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
  ) => {
    const clean = sanitizeReplyToEmail(rawEmail);
    if (!clean) return;
    const matched = userMaps.byEmail.get(clean);
    const resolvedSid = sidHint?.trim() || matched?.studentId || extractStudentIdFromEmail(clean);
    if (resolvedSid) coveredSids.add(resolvedSid);

    const existing = byEmail.get(clean);
    if (existing) {
      if (!existing.name && (nameHint?.trim() || matched?.name)) {
        existing.name = nameHint?.trim() || matched?.name || null;
      }
      if (!existing.studentId && resolvedSid) existing.studentId = resolvedSid;
      return;
    }
    byEmail.set(clean, {
      email: clean,
      name: nameHint?.trim() || matched?.name || null,
      studentId: resolvedSid ?? null,
      source,
    });
  };

  // 1. Linked user account email
  const directUser = response.userId ? userMaps.byId.get(response.userId) : undefined;
  addRecipient(
    response.userEmail ?? directUser?.email,
    "account",
    response.userName ?? directUser?.name ?? response.respondentName,
    directUser?.studentId,
  );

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
    addRecipient(m.email ?? mUser?.email, "team", m.name ?? mUser?.name, m.studentId ?? mUser?.studentId);
    if (m.studentId?.trim()) lockedSids.push(m.studentId.trim());
  }

  // 5. Figure out emails by Student ID (form student-ID fields + locked team student IDs)
  const allSids = [...new Set([...extractEntryStudentIds(schema, response.answers, sidQIds), ...lockedSids])];
  const unresolvedStudentIds: string[] = [];
  for (const sid of allSids) {
    const matched = userMaps.byStudentId.get(sid);
    if (matched && !matched.banned && sanitizeReplyToEmail(matched.email)) {
      addRecipient(matched.email, "student_id", matched.name, sid);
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

/** Compute response-level and participant-headcount attendance breakdown. */
export function computeAttendanceStats(
  items: ReadonlyArray<{ attendanceStatus: AttendanceStatus | null; partySize?: number }>,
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
    const size = Math.max(1, item.partySize ?? 1);
    stats.total += 1;
    stats.totalUsers += size;
    if (item.attendanceStatus === "confirmed") {
      stats.confirmed += 1;
      stats.confirmedUsers += size;
    } else if (item.attendanceStatus === "declined") {
      stats.declined += 1;
      stats.declinedUsers += size;
    } else if (item.attendanceStatus === "pending") {
      stats.pending += 1;
      stats.pendingUsers += size;
    } else {
      stats.notSent += 1;
      stats.notSentUsers += size;
    }
  }
  return stats;
}
