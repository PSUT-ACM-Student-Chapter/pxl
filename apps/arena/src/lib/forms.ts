import "server-only";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { redirect } from "next/navigation";
import {
  db,
  formBlockTemplates,
  formEngagements,
  formNudges,
  formResponses,
  forms,
  formTeamMembers,
  formTeams,
  formTemplates,
  reminderRules,
  semesters,
  teams,
  tracks,
  trackStudents,
  users,
} from "@/db";
import { requireUser, type User } from "./auth";
import { findMembersByHandleAliases } from "./cf-handles";
import { createPartySizeCounter } from "./form-analytics";
import {
  buildCapacityTransitionNotice,
  evaluateFormAcceptingState,
  type AcceptingState,
  type CapacityTransition,
  type CapacityTransitionTrigger,
  type FormCapacityConfig,
  type FormCapacityCounts,
  type FullReason,
} from "./form-capacity";
import {
  deriveTeamFinderStatusFromMode,
  emailQuestionIds,
  extractStudentIdFromEmail,
  formatEventSchedule,
  isValidEmailAddress,
  isValidSlug,
  slugifyFormTitle,
  studentIdQuestionIds,
  TEAM_FINDER_NOTE_KEY,
  TEAM_FINDER_STATUS_KEY,
  type FormAnswers,
  type FormBlockTemplate,
  type FormCategory,
  type FormEventDetails,
  type FormSchema,
  type TeamSeeker,
  type TeamSeekerTeammate,
} from "./form-schema";
import { detectFormTeamFieldMap } from "./form-teams-projection";
import { formTrashCutoff } from "./form-trash";
import { getKv, setKv } from "./kv";
import { notifyMany } from "./notify";
import { policyForUser } from "./policy";

// Server-side queries and permissions for custom event / registration forms.
// Evaluated through the unified policy engine (`forms.manage` capability).

export type FormRow = typeof forms.$inferSelect;
export type FormResponseRow = typeof formResponses.$inferSelect;
export type FormTemplateRow = typeof formTemplates.$inferSelect;
export type FormNudgeRow = typeof formNudges.$inferSelect;
export type FormBlockTemplateRow = typeof formBlockTemplates.$inferSelect;
export type FormEngagementRow = typeof formEngagements.$inferSelect;

type FormActor = Pick<User, "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee">;

/** Anyone whose resolved policy grants `forms.manage` (roles or current semester head). */
export async function canManageForms(user: FormActor | null | undefined): Promise<boolean> {
  if (!user) return false;
  const policy = await policyForUser(user);
  return policy.can("forms.manage");
}

/** Require a signed-in form manager; anyone else is sent to /forms. */
export async function requireFormManager() {
  const user = await requireUser();
  if (!(await canManageForms(user))) redirect("/forms");
  return user;
}

export type { AcceptingState, FormCapacityCounts, FullReason };

export function formAcceptingState(
  form: FormCapacityConfig,
  counts: number | FormCapacityCounts,
  now = new Date(),
): AcceptingState {
  return evaluateFormAcceptingState(form, counts, now);
}

/**
 * Notify all active admins, committee members, and the form's creator when a form
 * automatically becomes full or reopens after a response is removed/shrunk.
 */
export async function notifyFormCapacityTransition(input: {
  transition: CapacityTransition;
  trigger: CapacityTransitionTrigger;
  form: {
    id: string;
    slug: string;
    title: string;
    createdBy: string | null;
    maxResponses: number | null;
    maxUsers: number | null;
  };
  afterCounts: FormCapacityCounts;
  fullBy?: FullReason;
  actorId?: string | null;
}) {
  const { transition, trigger, form, afterCounts, fullBy, actorId } = input;
  const recipientWhere = form.createdBy
    ? and(
        eq(users.banned, false),
        isNull(users.testExpiresAt),
        or(eq(users.isAdmin, true), eq(users.isCommittee, true), eq(users.id, form.createdBy)),
      )
    : and(
        eq(users.banned, false),
        isNull(users.testExpiresAt),
        or(eq(users.isAdmin, true), eq(users.isCommittee, true)),
      );
  const rows = await db.select({ id: users.id }).from(users).where(recipientWhere);
  const ids =
    trigger === "delete_manager" && actorId
      ? rows.map((r) => r.id).filter((id) => id !== actorId)
      : rows.map((r) => r.id);
  if (ids.length === 0) return;

  const { title, body } = buildCapacityTransitionNotice({
    transition,
    trigger,
    formTitle: form.title,
    maxResponses: form.maxResponses,
    maxUsers: form.maxUsers,
    afterCounts,
    fullBy,
  });

  await notifyMany(ids, {
    category: "admin_ops",
    title,
    body,
    url: `/forms/${form.slug}/responses`,
    actorId: actorId ?? null,
    // Bucketed 5-minute dedupe prevents boundary submit/delete flapping from flooding admins/committee.
    dedupeKey: `form:cap:${form.id}:${transition}:${Math.floor(Date.now() / 300_000)}`,
    skipRateLimit: true,
  });
}

type DbOrTx = Pick<typeof db, "select" | "update">;

/**
 * Recompute cached `partySize` for all existing responses on a form in batched updates.
 * Accepts an optional transaction executor so callers can run it atomically under
 * `pg_advisory_xact_lock(hashtext(formId))`.
 */
export async function syncFormResponsePartySizes(
  formId: string,
  schema: FormSchema,
  category: FormCategory,
  executor: DbOrTx = db,
) {
  const existing = await executor
    .select({ id: formResponses.id, answers: formResponses.answers, partySize: formResponses.partySize })
    .from(formResponses)
    .where(eq(formResponses.formId, formId));
  if (existing.length === 0) return;

  const countPartySize = createPartySizeCounter(schema, category);
  const idsBySize = new Map<number, string[]>();
  for (const row of existing) {
    const computed = countPartySize(row.answers);
    if (computed !== row.partySize) {
      const list = idsBySize.get(computed);
      if (list) list.push(row.id);
      else idsBySize.set(computed, [row.id]);
    }
  }

  for (const [partySize, ids] of idsBySize) {
    await executor.update(formResponses).set({ partySize }).where(inArray(formResponses.id, ids));
  }
}

const activeResponseCountExpr = sql<number>`count(*) filter (where ${formResponses.attendanceStatus} is distinct from 'declined')::int`;
const activeUserCountExpr = sql<number>`coalesce(sum(case
  when ${formResponses.attendanceStatus} = 'declined' then 0
  when ${formResponses.attendanceDeclineScope} = 'member' then greatest(1, ${formResponses.partySize} - 1)
  else ${formResponses.partySize}
end), 0)::int`;
const declinedResponseCountExpr = sql<number>`count(*) filter (where ${formResponses.attendanceStatus} = 'declined')::int`;
const rawResponseCountExpr = sql<number>`count(*)::int`;
const rawUserCountExpr = sql<number>`coalesce(sum(${formResponses.partySize}), 0)::int`;

function selectCapacityCounts(
  reopenOnDecline: boolean | null | undefined,
  active: FormCapacityCounts,
  raw: FormCapacityCounts,
): FormCapacityCounts {
  return reopenOnDecline ? active : raw;
}

/**
 * Count locked teams assembled from solo responses (`party_size = 1`) where a teammate marked
 * themselves out (`attendance_decline_scope = 'member'`). Per-row `greatest(1, party_size - 1)`
 * cannot drop solo rows below 1, so we subtract 1 per affected locked team at the form level.
 * Uses `count(distinct user_id) >= 2 and bool_and(party_size = 1)` so `allowMultiple` duplicates
 * or mixed-size teams (already decremented per-row) are never double-subtracted.
 */
function lockedTeamMemberOutCountSql(formIdExpr: ReturnType<typeof sql> | typeof forms.id | string) {
  return sql<number>`coalesce((
    select count(*)::int from (
      select ${formTeamMembers.teamId}
      from ${formTeamMembers}
      inner join ${formResponses} fr
        on fr.form_id = ${formTeamMembers.formId}
       and fr.user_id = ${formTeamMembers.userId}
      where ${formTeamMembers.formId} = ${formIdExpr}
        and fr.attendance_status is distinct from 'declined'
        and fr.attendance_decline_scope = 'member'
      group by ${formTeamMembers.teamId}
      having count(distinct ${formTeamMembers.userId}) >= 2
         and bool_and(fr.party_size = 1)
    ) locked_member_out
  ), 0)`;
}

/** Query the response & participant counts that govern capacity for a form, respecting `reopenOnDecline`. */
export async function queryFormCapacityCounts(
  executor: Pick<typeof db, "select">,
  formId: string,
  reopenOnDecline: boolean,
): Promise<FormCapacityCounts> {
  const [agg] = await executor
    .select({
      responseCount: reopenOnDecline ? activeResponseCountExpr : rawResponseCountExpr,
      userCount: reopenOnDecline
        ? sql<number>`greatest(0, ${activeUserCountExpr} - ${lockedTeamMemberOutCountSql(formId)})::int`
        : rawUserCountExpr,
    })
    .from(formResponses)
    .where(eq(formResponses.formId, formId));
  return { responseCount: agg?.responseCount ?? 0, userCount: agg?.userCount ?? 0 };
}

function formResponseStatsSubquery() {
  return db
    .select({
      formId: formResponses.formId,
      responseCount: activeResponseCountExpr.as("response_count"),
      userCount: sql<number>`greatest(0, ${activeUserCountExpr} - ${lockedTeamMemberOutCountSql(sql`${formResponses.formId}`)})::int`.as("user_count"),
      totalResponseCount: rawResponseCountExpr.as("total_response_count"),
      totalUserCount: rawUserCountExpr.as("total_user_count"),
      declinedCount: declinedResponseCountExpr.as("declined_count"),
    })
    .from(formResponses)
    .groupBy(formResponses.formId)
    .as("form_response_stats");
}

/** Public directory of open, listed forms for students & visitors. */
export async function listPublicForms(userId?: string | null) {
  const stats = formResponseStatsSubquery();
  const rows = await db
    .select({
      id: forms.id,
      slug: forms.slug,
      title: forms.title,
      description: forms.description,
      category: forms.category,
      status: forms.status,
      access: forms.access,
      listed: forms.listed,
      allowMultiple: forms.allowMultiple,
      maxResponses: forms.maxResponses,
      maxUsers: forms.maxUsers,
      allowUserCapOverflow: forms.allowUserCapOverflow,
      closesAt: forms.closesAt,
      schema: forms.schema,
      createdAt: forms.createdAt,
      updatedAt: forms.updatedAt,
      responseCount: sql<number>`coalesce(${stats.responseCount}, 0)::int`,
      userCount: sql<number>`coalesce(${stats.userCount}, 0)::int`,
      totalResponseCount: sql<number>`coalesce(${stats.totalResponseCount}, 0)::int`,
      totalUserCount: sql<number>`coalesce(${stats.totalUserCount}, 0)::int`,
      declinedCount: sql<number>`coalesce(${stats.declinedCount}, 0)::int`,
    })
    .from(forms)
    .leftJoin(stats, eq(stats.formId, forms.id))
    .where(and(eq(forms.status, "open"), eq(forms.listed, true), isNull(forms.deletedAt)))
    .orderBy(desc(forms.updatedAt));

  let submittedIds = new Set<string>();
  if (userId && rows.length > 0) {
    const mine = await db
      .select({ formId: formResponses.formId })
      .from(formResponses)
      .where(and(eq(formResponses.userId, userId), inArray(formResponses.formId, rows.map((r) => r.id))));
    submittedIds = new Set(mine.map((m) => m.formId));
  }

  return rows.map((r) => ({
    ...r,
    capacityCounts: selectCapacityCounts(
      r.schema?.reopenOnDecline,
      { responseCount: r.responseCount, userCount: r.userCount },
      { responseCount: r.totalResponseCount, userCount: r.totalUserCount },
    ),
    submittedByMe: submittedIds.has(r.id),
  }));
}

/** Full list of all active forms (drafts, open, closed, unlisted) for form managers. */
export async function listManagedForms() {
  const stats = formResponseStatsSubquery();
  const rows = await db
    .select({
      id: forms.id,
      slug: forms.slug,
      title: forms.title,
      description: forms.description,
      category: forms.category,
      status: forms.status,
      access: forms.access,
      listed: forms.listed,
      allowMultiple: forms.allowMultiple,
      maxResponses: forms.maxResponses,
      maxUsers: forms.maxUsers,
      allowUserCapOverflow: forms.allowUserCapOverflow,
      autoCreateTeamsOnClose: forms.autoCreateTeamsOnClose,
      closesAt: forms.closesAt,
      createdAt: forms.createdAt,
      updatedAt: forms.updatedAt,
      creatorName: users.name,
      creatorHandle: users.cfHandle,
      reopenOnDecline: sql<boolean>`coalesce((${forms.schema}->>'reopenOnDecline')::boolean, false)`,
      responseCount: sql<number>`coalesce(${stats.responseCount}, 0)::int`,
      userCount: sql<number>`coalesce(${stats.userCount}, 0)::int`,
      totalResponseCount: sql<number>`coalesce(${stats.totalResponseCount}, 0)::int`,
      totalUserCount: sql<number>`coalesce(${stats.totalUserCount}, 0)::int`,
      declinedCount: sql<number>`coalesce(${stats.declinedCount}, 0)::int`,
    })
    .from(forms)
    .leftJoin(users, eq(users.id, forms.createdBy))
    .leftJoin(stats, eq(stats.formId, forms.id))
    .where(isNull(forms.deletedAt))
    .orderBy(desc(forms.updatedAt));

  return rows.map((r) => ({
    ...r,
    capacityCounts: selectCapacityCounts(
      r.reopenOnDecline,
      { responseCount: r.responseCount, userCount: r.userCount },
      { responseCount: r.totalResponseCount, userCount: r.totalUserCount },
    ),
  }));
}

/** Soft-deleted forms currently in Trash (restorable until auto-purged after 1 year). */
export async function listTrashedForms() {
  const deleter = alias(users, "form_deleter");
  return db
    .select({
      id: forms.id,
      slug: forms.slug,
      title: forms.title,
      category: forms.category,
      status: forms.status,
      access: forms.access,
      maxResponses: forms.maxResponses,
      deletedAt: forms.deletedAt,
      creatorName: users.name,
      creatorHandle: users.cfHandle,
      deleterName: deleter.name,
      deleterHandle: deleter.cfHandle,
      responseCount: sql<number>`(select count(*)::int from ${formResponses} where ${formResponses.formId} = ${forms.id})`,
    })
    .from(forms)
    .leftJoin(users, eq(users.id, forms.createdBy))
    .leftJoin(deleter, eq(deleter.id, forms.deletedBy))
    .where(isNotNull(forms.deletedAt))
    .orderBy(desc(forms.deletedAt));
}

/** Permanently delete trashed forms past the 1-year retention window. */
export async function purgeExpiredTrashedForms(now = new Date()): Promise<number> {
  const cutoff = formTrashCutoff(now);
  const removed = await db
    .delete(forms)
    .where(and(isNotNull(forms.deletedAt), lte(forms.deletedAt, cutoff)))
    .returning({ id: forms.id });
  if (removed.length > 0) {
    await db
      .delete(reminderRules)
      .where(
        and(
          eq(reminderRules.kind, "form_deadline_nudge"),
          inArray(
            reminderRules.scopeId,
            removed.map((r) => r.id),
          ),
        ),
      );
  }
  return removed.length;
}

export async function getFormBySlug(slug: string) {
  const [form] = await db
    .select()
    .from(forms)
    .where(and(eq(forms.slug, slug), isNull(forms.deletedAt)));
  if (!form) return null;
  const [agg] = await db
    .select({
      responseCount: activeResponseCountExpr,
      userCount: sql<number>`greatest(0, ${activeUserCountExpr} - ${lockedTeamMemberOutCountSql(form.id)})::int`,
      totalResponseCount: rawResponseCountExpr,
      totalUserCount: rawUserCountExpr,
      declinedCount: declinedResponseCountExpr,
    })
    .from(formResponses)
    .where(eq(formResponses.formId, form.id));
  const responseCount = agg?.responseCount ?? 0;
  const userCount = agg?.userCount ?? 0;
  const totalResponseCount = agg?.totalResponseCount ?? 0;
  const totalUserCount = agg?.totalUserCount ?? 0;
  const declinedCount = agg?.declinedCount ?? 0;
  const capacityCounts: FormCapacityCounts = form.schema?.reopenOnDecline
    ? { responseCount, userCount }
    : { responseCount: totalResponseCount, userCount: totalUserCount };
  return { form, responseCount, userCount, totalResponseCount, totalUserCount, declinedCount, capacityCounts };
}

export async function getUserLatestResponse(formId: string, userId: string) {
  const [row] = await db
    .select()
    .from(formResponses)
    .where(and(eq(formResponses.formId, formId), eq(formResponses.userId, userId)))
    .orderBy(desc(formResponses.submittedAt))
    .limit(1);
  return row ?? null;
}

export async function listUserFormResponses(formId: string, userId: string) {
  return db
    .select()
    .from(formResponses)
    .where(and(eq(formResponses.formId, formId), eq(formResponses.userId, userId)))
    .orderBy(desc(formResponses.submittedAt));
}

export async function listFormResponses(formId: string) {
  return db
    .select({
      id: formResponses.id,
      userId: formResponses.userId,
      respondentName: formResponses.respondentName,
      respondentEmail: formResponses.respondentEmail,
      answers: formResponses.answers,
      partySize: formResponses.partySize,
      submittedAt: formResponses.submittedAt,
      attendanceStatus: formResponses.attendanceStatus,
      attendanceDeclineScope: formResponses.attendanceDeclineScope,
      attendanceSentAt: formResponses.attendanceSentAt,
      attendanceSentCount: formResponses.attendanceSentCount,
      attendanceUpdatedAt: formResponses.attendanceUpdatedAt,
      attendanceActorEmail: formResponses.attendanceActorEmail,
      attendanceActorName: formResponses.attendanceActorName,
      attendanceNote: formResponses.attendanceNote,
      userHandle: users.cfHandle,
      userName: users.name,
      userEmail: users.email,
      userRating: users.cfRating,
      userMaxRating: users.cfMaxRating,
      userRank: users.cfRank,
      userCreatedAt: users.createdAt,
      userBatch: users.batch,
      userDiscordId: users.discordId,
      userLastSolvedAt: users.lastSolvedAt,
      userDiscordLinked: sql<boolean>`${users.discordId} is not null`,
      userKind: users.kind,
      userTestExpiresAt: users.testExpiresAt,
    })
    .from(formResponses)
    .leftJoin(users, eq(users.id, formResponses.userId))
    .where(eq(formResponses.formId, formId))
    .orderBy(desc(formResponses.submittedAt));
}

/** Pick a unique URL slug, appending -2, -3... if already taken. */
export async function uniqueFormSlug(raw: string, excludeFormId?: string): Promise<string> {
  const base = slugifyFormTitle(raw) || "form";
  let candidate = isValidSlug(base) ? base : "form";
  for (let i = 1; i <= 50; i++) {
    const [taken] = await db
      .select({ id: forms.id })
      .from(forms)
      .where(excludeFormId ? and(eq(forms.slug, candidate), ne(forms.id, excludeFormId)) : eq(forms.slug, candidate));
    if (!taken) return candidate;
    const suffix = `-${i + 1}`;
    candidate = `${base.slice(0, 60 - suffix.length)}${suffix}`;
  }
  return `${base.slice(0, 50)}-${Date.now().toString(36)}`;
}

/** Saved reusable templates created by the committee / admins / heads of training. */
export async function listFormTemplates() {
  return db
    .select({
      id: formTemplates.id,
      name: formTemplates.name,
      blurb: formTemplates.blurb,
      category: formTemplates.category,
      access: formTemplates.access,
      title: formTemplates.title,
      description: formTemplates.description,
      confirmationMessage: formTemplates.confirmationMessage,
      schema: formTemplates.schema,
      updatedAt: formTemplates.updatedAt,
      creatorHandle: users.cfHandle,
      creatorName: users.name,
    })
    .from(formTemplates)
    .leftJoin(users, eq(users.id, formTemplates.createdBy))
    .orderBy(desc(formTemplates.updatedAt));
}

export async function getFormTemplateById(id: string) {
  const [row] = await db.select().from(formTemplates).where(eq(formTemplates.id, id));
  return row ?? null;
}

/** Map of userId -> current-semester training track names (ordered by track position). */
export async function getCurrentSemesterTracksByUser(
  userIds?: string[],
  executor: Pick<typeof db, "select"> = db,
): Promise<Map<string, string[]>> {
  const [sem] = await executor.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true)).limit(1);
  if (!sem) return new Map();
  if (userIds && userIds.length === 0) return new Map();

  const whereCond =
    userIds && userIds.length > 0
      ? and(eq(trackStudents.semesterId, sem.id), inArray(trackStudents.userId, userIds))
      : eq(trackStudents.semesterId, sem.id);

  const rows = await executor
    .select({
      userId: trackStudents.userId,
      trackName: tracks.name,
    })
    .from(trackStudents)
    .innerJoin(tracks, eq(tracks.slug, trackStudents.trackSlug))
    .where(whereCond)
    .orderBy(asc(tracks.position), asc(tracks.name));

  const map = new Map<string, string[]>();
  for (const r of rows) {
    const arr = map.get(r.userId);
    if (arr) {
      if (!arr.includes(r.trackName)) arr.push(r.trackName);
    } else {
      map.set(r.userId, [r.trackName]);
    }
  }
  return map;
}

/**
 * Load Arena member directory, current-semester track enrollments, and past
 * recommendation nudges for a form's Connect & Nudge workspace.
 */
export async function listFormNudgeContext(formId: string) {
  const [tracksByUser, directory, nudgeRows] = await Promise.all([
    getCurrentSemesterTracksByUser(),
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
        cfMaxRating: users.cfMaxRating,
        cfRank: users.cfRank,
        batch: users.batch,
        discordId: users.discordId,
        lastSolvedAt: users.lastSolvedAt,
      })
      .from(users)
      .where(and(eq(users.banned, false), isNull(users.testExpiresAt)))
      .orderBy(sql`${users.cfRating} desc nulls last`, asc(users.name))
      .limit(600),
    db
      .select({
        id: formNudges.id,
        recipientUserId: formNudges.recipientUserId,
        source: formNudges.source,
        mode: formNudges.mode,
        groupId: formNudges.groupId,
        recommendedUserIds: formNudges.recommendedUserIds,
        recommendedSnapshot: formNudges.recommendedSnapshot,
        message: formNudges.message,
        shareEmail: formNudges.shareEmail,
        channels: formNudges.channels,
        sentBy: formNudges.sentBy,
        createdAt: formNudges.createdAt,
        recipientName: users.name,
        recipientHandle: users.cfHandle,
      })
      .from(formNudges)
      .innerJoin(users, eq(users.id, formNudges.recipientUserId))
      .where(eq(formNudges.formId, formId))
      .orderBy(desc(formNudges.createdAt))
      .limit(200),
  ]);

  const senderIds = [...new Set(nudgeRows.map((n) => n.sentBy).filter((id): id is string => Boolean(id)))];
  const senderMap = new Map<string, { name: string; handle: string | null }>();
  if (senderIds.length > 0) {
    const senders = await db
      .select({ id: users.id, name: users.name, handle: users.cfHandle })
      .from(users)
      .where(inArray(users.id, senderIds));
    for (const s of senders) senderMap.set(s.id, { name: s.name, handle: s.handle });
  }

  return {
    tracksByUser,
    directory,
    nudges: nudgeRows.map((n) => {
      const sender = n.sentBy ? senderMap.get(n.sentBy) : null;
      return {
        ...n,
        senderName: sender?.name ?? null,
        senderHandle: sender?.handle ?? null,
      };
    }),
  };
}

/** Recommendation nudges received by a specific student for this form (shown on their receipt). */
export async function listUserFormNudges(formId: string, userId: string) {
  return db
    .select({
      id: formNudges.id,
      source: formNudges.source,
      mode: formNudges.mode,
      recommendedSnapshot: formNudges.recommendedSnapshot,
      message: formNudges.message,
      shareEmail: formNudges.shareEmail,
      createdAt: formNudges.createdAt,
    })
    .from(formNudges)
    .where(and(eq(formNudges.formId, formId), eq(formNudges.recipientUserId, userId)))
    .orderBy(desc(formNudges.createdAt))
    .limit(20);
}

/** Saved reusable multi-field block templates created by form managers. */
export async function listFormBlockTemplates(): Promise<FormBlockTemplate[]> {
  const rows = await db
    .select({
      id: formBlockTemplates.id,
      name: formBlockTemplates.name,
      blurb: formBlockTemplates.blurb,
      title: formBlockTemplates.title,
      description: formBlockTemplates.description,
      questions: formBlockTemplates.questions,
    })
    .from(formBlockTemplates)
    .orderBy(desc(formBlockTemplates.updatedAt));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    blurb: r.blurb ?? `${r.questions.length} field${r.questions.length === 1 ? "" : "s"}`,
    title: r.title,
    description: r.description ?? undefined,
    questions: r.questions,
    isCustom: true,
  }));
}

/**
 * Record that a signed-in student opened an open form (without downgrading
 * "started" or "submitted") and return any saved partial draft answers.
 */
export async function recordFormOpen(
  formId: string,
  userId: string,
  totalQuestions: number,
): Promise<{ draftAnswers: FormAnswers | null; stage: "opened" | "started" | "submitted" | "edited" | "deleted" }> {
  const now = new Date();
  const [row] = await db
    .insert(formEngagements)
    .values({
      formId,
      userId,
      stage: "opened",
      totalQuestions,
      openedAt: now,
      lastActiveAt: now,
    })
    .onConflictDoUpdate({
      target: [formEngagements.formId, formEngagements.userId],
      set: {
        totalQuestions,
        lastActiveAt: now,
      },
    })
    .returning({
      draftAnswers: formEngagements.draftAnswers,
      stage: formEngagements.stage,
    });
  return {
    draftAnswers: row?.draftAnswers ?? null,
    stage: row?.stage ?? "opened",
  };
}

/** List all student engagement records for a form, newest activity first. */
export async function listFormEngagements(formId: string) {
  return db
    .select({
      id: formEngagements.id,
      userId: formEngagements.userId,
      stage: formEngagements.stage,
      answeredCount: formEngagements.answeredCount,
      totalQuestions: formEngagements.totalQuestions,
      lastSectionTitle: formEngagements.lastSectionTitle,
      openedAt: formEngagements.openedAt,
      lastActiveAt: formEngagements.lastActiveAt,
      userHandle: users.cfHandle,
      userName: users.name,
      userEmail: users.email,
      userRating: users.cfRating,
    })
    .from(formEngagements)
    .innerJoin(users, eq(users.id, formEngagements.userId))
    .where(eq(formEngagements.formId, formId))
    .orderBy(desc(formEngagements.lastActiveAt));
}

/** Official committee-formed teams for a form, newest first. */
export async function listFormTeams(formId: string) {
  const rows = await db
    .select({
      id: formTeams.id,
      formId: formTeams.formId,
      name: formTeams.name,
      note: formTeams.note,
      source: formTeams.source,
      membersSnapshot: formTeams.membersSnapshot,
      shareEmail: formTeams.shareEmail,
      arenaTeamId: formTeams.arenaTeamId,
      arenaTeamSlug: teams.slug,
      createdBy: formTeams.createdBy,
      createdAt: formTeams.createdAt,
      creatorName: users.name,
      creatorHandle: users.cfHandle,
    })
    .from(formTeams)
    .leftJoin(users, eq(users.id, formTeams.createdBy))
    .leftJoin(teams, eq(teams.id, formTeams.arenaTeamId))
    .where(eq(formTeams.formId, formId))
    .orderBy(desc(formTeams.createdAt));

  return rows;
}

/** Return the official committee-formed team assigned to a specific user on this form, if any. */
export async function getUserAssignedFormTeam(formId: string, userId: string) {
  const [row] = await db
    .select({
      id: formTeams.id,
      name: formTeams.name,
      note: formTeams.note,
      source: formTeams.source,
      membersSnapshot: formTeams.membersSnapshot,
      shareEmail: formTeams.shareEmail,
      arenaTeamSlug: teams.slug,
      createdAt: formTeams.createdAt,
    })
    .from(formTeamMembers)
    .innerJoin(formTeams, eq(formTeams.id, formTeamMembers.teamId))
    .leftJoin(teams, eq(teams.id, formTeams.arenaTeamId))
    .where(and(eq(formTeamMembers.formId, formId), eq(formTeamMembers.userId, userId)))
    .limit(1);

  if (!row) return null;
  return row;
}

/** List respondents who are looking for a team ("solo" or "need_1") on a Team Finder form. */
export async function listTeamSeekers(
  formId: string,
  options?: { includeTeammateContacts?: boolean; schema?: FormSchema },
): Promise<TeamSeeker[]> {
  const includeTeammateContacts = Boolean(options?.includeTeammateContacts);
  const [rows, assignedMembers, formRow] = await Promise.all([
    db
      .select({
        id: formResponses.id,
        userId: formResponses.userId,
        respondentName: formResponses.respondentName,
        respondentEmail: formResponses.respondentEmail,
        answers: formResponses.answers,
        userName: users.name,
        userEmail: users.email,
        userHandle: users.cfHandle,
        userRating: users.cfRating,
        userDiscordId: users.discordId,
      })
      .from(formResponses)
      .leftJoin(users, eq(users.id, formResponses.userId))
      .where(and(eq(formResponses.formId, formId), sql`${formResponses.attendanceStatus} is distinct from 'declined'`))
      .orderBy(desc(formResponses.submittedAt)),
    db
      .select({ userId: formTeamMembers.userId })
      .from(formTeamMembers)
      .where(eq(formTeamMembers.formId, formId)),
    options?.schema
      ? Promise.resolve(null)
      : db
          .select({ schema: forms.schema })
          .from(forms)
          .where(eq(forms.id, formId))
          .limit(1)
          .then((r) => r[0] ?? null),
  ]);
  const assignedUserIds = new Set(assignedMembers.map((m) => m.userId));
  const resolvedSchema = options?.schema ?? formRow?.schema ?? null;
  const m2Slot = resolvedSchema ? detectFormTeamFieldMap(resolvedSchema).memberSlots.find((s) => s.slot === 2) : undefined;
  const m2NameKey = m2Slot?.nameId ?? "q_m2_name";
  const m2SidKey = m2Slot?.studentIdId ?? "q_m2_sid";
  const m2EmailKey = m2Slot?.emailId ?? "q_m2_email";
  const m2HandleKey = m2Slot?.handleId ?? "q_m2_cf";
  const readStr = (ans: FormAnswers, primaryKey: string, fallbackKey: string): string | null => {
    const raw = ans[primaryKey] ?? ans[fallbackKey];
    return typeof raw === "string" && raw.trim() ? raw.trim() : null;
  };

  // Collect Member 2 student IDs / emails / handles for pairs so we can enrich their profiles in one filtered query.
  const rawEntries: {
    r: (typeof rows)[number];
    status: "solo" | "need_1";
    m2Name: string | null;
    m2Sid: string | null;
    m2Email: string | null;
    m2Handle: string | null;
  }[] = [];

  for (const r of rows) {
    if (r.userId && assignedUserIds.has(r.userId)) continue;
    const rawStatus = r.answers[TEAM_FINDER_STATUS_KEY];
    let status: "solo" | "need_1" | null =
      rawStatus === "solo" || rawStatus === "need_1" ? rawStatus : null;

    if (!status && rawStatus !== "full") {
      const derived = deriveTeamFinderStatusFromMode(r.answers.q_mode);
      if (derived === "solo" || derived === "need_1") status = derived;
    }
    if (!status) continue;

    const m2Name = readStr(r.answers, m2NameKey, "q_m2_name");
    const m2Sid = readStr(r.answers, m2SidKey, "q_m2_sid");
    const rawEmail = readStr(r.answers, m2EmailKey, "q_m2_email");
    const m2Email = rawEmail && isValidEmailAddress(rawEmail) ? rawEmail.toLowerCase() : null;
    const rawHandle = readStr(r.answers, m2HandleKey, "q_m2_cf");
    const m2Handle = rawHandle ? rawHandle.replace(/^@+/, "").trim() || null : null;
    rawEntries.push({ r, status, m2Name, m2Sid, m2Email, m2Handle });
  }

  // Resolve teammates from users table using a targeted SQL filter (never a full table scan).
  type MatchedTeammateUser = {
    id: string;
    name: string;
    email: string;
    cfHandle: string | null;
    cfRating: number | null;
    discordId: string | null;
  };
  const userBySid = new Map<string, MatchedTeammateUser>();
  const userByEmail = new Map<string, MatchedTeammateUser>();
  const userByHandle = new Map<string, MatchedTeammateUser>();

  const wantedSids = [
    ...new Set(
      rawEntries
        .filter((e) => e.status === "need_1" && e.m2Sid && /^\d{7,10}$/.test(e.m2Sid))
        .map((e) => e.m2Sid!),
    ),
  ];
  const wantedEmails = [
    ...new Set(
      rawEntries
        .filter((e) => e.status === "need_1" && e.m2Email)
        .map((e) => e.m2Email!.toLowerCase()),
    ),
  ];
  const wantedHandles = [
    ...new Set(
      rawEntries
        .filter((e) => e.status === "need_1" && e.m2Handle)
        .map((e) => e.m2Handle!.toLowerCase()),
    ),
  ];

  const userPredicates = [
    ...(wantedHandles.length > 0 ? [inArray(users.cfHandleLower, wantedHandles)] : []),
    ...(wantedEmails.length > 0 ? [inArray(sql`lower(${users.email})`, wantedEmails)] : []),
    ...(wantedSids.length > 0 ? [inArray(users.studentId, wantedSids)] : []),
  ];

  if (userPredicates.length > 0) {
    const wantedSidSet = new Set(wantedSids);
    const wantedEmailSet = new Set(wantedEmails);
    const wantedHandleSet = new Set(wantedHandles);
    const matchedUsers = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        studentId: users.studentId,
        cfHandle: users.cfHandle,
        cfHandleLower: users.cfHandleLower,
        cfRating: users.cfRating,
        discordId: users.discordId,
      })
      .from(users)
      .where(and(eq(users.banned, false), or(...userPredicates)));

    for (const u of matchedUsers) {
      const lowerEmail = u.email.trim().toLowerCase();
      if (wantedEmailSet.has(lowerEmail)) userByEmail.set(lowerEmail, u);
      const sid = u.studentId ?? extractStudentIdFromEmail(u.email);
      if (sid && wantedSidSet.has(sid)) userBySid.set(sid, u);
      if (u.cfHandleLower && wantedHandleSet.has(u.cfHandleLower)) userByHandle.set(u.cfHandleLower, u);
    }

    const missedHandles = wantedHandles.filter((h) => !userByHandle.has(h));
    if (missedHandles.length > 0) {
      const aliased = await findMembersByHandleAliases(missedHandles);
      for (const [aliasLower, u] of aliased) {
        if (u.banned) continue;
        // Don't let students resolve a hidden member's old handle to their new handle via Team Finder.
        if (u.hidden && !includeTeammateContacts) continue;
        userByHandle.set(aliasLower, {
          id: u.id,
          name: u.name,
          email: u.email,
          cfHandle: u.cfHandle,
          cfRating: u.cfRating,
          discordId: u.discordId,
        });
      }
    }
  }

  const seekers: TeamSeeker[] = [];
  for (const { r, status, m2Name, m2Sid, m2Email, m2Handle } of rawEntries) {
    const note = typeof r.answers[TEAM_FINDER_NOTE_KEY] === "string" ? r.answers[TEAM_FINDER_NOTE_KEY] : null;
    const teamName = typeof r.answers.q_tname === "string" && r.answers.q_tname.trim() ? r.answers.q_tname.trim() : null;
    const name =
      r.userName ||
      r.respondentName ||
      (typeof r.answers.q_name === "string" ? r.answers.q_name : null) ||
      "PSUT Student";

    let teammate: TeamSeekerTeammate | null = null;
    if (status === "need_1" && (m2Name || m2Sid || m2Email || m2Handle)) {
      const matched =
        (m2Email ? userByEmail.get(m2Email.toLowerCase()) : undefined) ??
        (m2Sid ? userBySid.get(m2Sid) : undefined) ??
        (m2Handle ? userByHandle.get(m2Handle.toLowerCase()) : undefined);
      if (matched && assignedUserIds.has(matched.id)) continue;
      teammate = {
        name: matched?.name ?? m2Name ?? "Teammate",
        studentId: includeTeammateContacts ? (m2Sid ?? extractStudentIdFromEmail(matched?.email ?? m2Email)) : null,
        handle: matched?.cfHandle ?? m2Handle,
        rating: matched?.cfRating ?? null,
        // Only expose a non-submitting teammate's private email/Discord to managers; students contact the submitter.
        email: includeTeammateContacts ? (matched?.email ?? m2Email) : null,
        discordId: includeTeammateContacts ? (matched?.discordId ?? null) : null,
      };
    }

    seekers.push({
      responseId: r.id,
      userId: r.userId,
      name,
      handle: r.userHandle ?? null,
      rating: r.userRating ?? null,
      email: r.userEmail ?? r.respondentEmail ?? null,
      discordId: r.userDiscordId ?? null,
      status,
      teamName,
      note,
      teammate,
    });
  }
  return seekers;
}

/**
 * Check if a student's ID or email already appears in another response on THIS specific form
 * (strictly per-form SQL lookup — never searches across other forms).
 */
export async function findResponseMentioningStudentId(
  formId: string,
  schema: FormSchema,
  studentId: string | null,
  excludeUserId?: string | null,
  email?: string | null,
): Promise<{ submittedBy: string; teamName: string | null; responseId: string } | null> {
  const sidFieldIds = studentIdQuestionIds(schema);
  const mailFieldIds = emailQuestionIds(schema);
  const targetSid = studentId?.trim().toLowerCase() || null;
  const targetEmail = email?.trim().toLowerCase() || null;

  const sidEmailPattern = targetSid ? `%${targetSid}@std.psut.edu.jo` : null;
  const fieldMatches = [
    ...(targetSid
      ? sidFieldIds.map(
          (qid) => sql`lower(trim(coalesce(${formResponses.answers}->>${qid}, ''))) = ${targetSid}`,
        )
      : []),
    ...(targetEmail
      ? [
          sql`lower(trim(coalesce(${formResponses.respondentEmail}, ''))) = ${targetEmail}`,
          sql`lower(trim(coalesce(${users.email}, ''))) = ${targetEmail}`,
          ...sidFieldIds.map(
            (qid) => sql`lower(trim(coalesce(${formResponses.answers}->>${qid}, ''))) = ${targetEmail}`,
          ),
          ...mailFieldIds.map(
            (qid) => sql`lower(trim(coalesce(${formResponses.answers}->>${qid}, ''))) = ${targetEmail}`,
          ),
        ]
      : []),
    ...(sidEmailPattern
      ? mailFieldIds.map(
          (qid) => sql`lower(trim(coalesce(${formResponses.answers}->>${qid}, ''))) like ${sidEmailPattern}`,
        )
      : []),
  ];
  if (fieldMatches.length === 0) return null;

  const whereCond = excludeUserId
    ? and(
        eq(formResponses.formId, formId),
        or(isNull(formResponses.userId), ne(formResponses.userId, excludeUserId)),
        or(...fieldMatches),
      )
    : and(eq(formResponses.formId, formId), or(...fieldMatches));

  const [row] = await db
    .select({
      id: formResponses.id,
      respondentName: formResponses.respondentName,
      qName: sql<string | null>`${formResponses.answers}->>'q_name'`,
      qTname: sql<string | null>`${formResponses.answers}->>'q_tname'`,
      userName: users.name,
    })
    .from(formResponses)
    .leftJoin(users, eq(users.id, formResponses.userId))
    .where(whereCond)
    .limit(1);

  if (!row) return null;
  const submittedBy = row.userName || row.respondentName || row.qName?.trim() || "a teammate";
  const teamName = row.qTname?.trim() || null;
  return { submittedBy, teamName, responseId: row.id };
}

export type ActiveFormBanner = {
  id: string;
  slug: string;
  title: string;
  category: FormCategory;
  closesAt: string | null;
  eventSummary: string | null;
  blurb: string | null;
};

/**
 * Return the most urgent open, listed form with `showBanner !== false` that the viewer hasn't submitted yet
 * (neither directly nor listed as a teammate via their PSUT Student ID).
 */
export async function activeFormBanner(
  viewer?: { id: string; email?: string | null; studentId?: string | null } | null,
): Promise<ActiveFormBanner | null> {
  const now = new Date();
  const openForms = await db
    .select({
      id: forms.id,
      slug: forms.slug,
      title: forms.title,
      description: forms.description,
      category: forms.category,
      closesAt: forms.closesAt,
      maxResponses: forms.maxResponses,
      maxUsers: forms.maxUsers,
      allowUserCapOverflow: forms.allowUserCapOverflow,
      showBanner: sql<boolean | null>`(${forms.schema}->>'showBanner')::boolean`,
      bannerNote: sql<string | null>`${forms.schema}->>'bannerNote'`,
      eventDetails: sql<FormEventDetails | null>`${forms.schema}->'eventDetails'`,
      teamFinder: sql<FormSchema["teamFinder"] | null>`${forms.schema}->'teamFinder'`,
      reopenOnDecline: sql<boolean>`coalesce((${forms.schema}->>'reopenOnDecline')::boolean, false)`,
      updatedAt: forms.updatedAt,
    })
    .from(forms)
    .where(
      and(
        eq(forms.status, "open"),
        eq(forms.listed, true),
        isNull(forms.deletedAt),
        or(isNull(forms.closesAt), gt(forms.closesAt, now)),
      ),
    )
    .orderBy(desc(forms.updatedAt));

  const eligible = openForms.filter((f) => f.showBanner !== false);
  if (eligible.length === 0) return null;

  const eligibleIds = eligible.map((f) => f.id);
  const viewerSid = (viewer?.studentId ?? (viewer?.email ? extractStudentIdFromEmail(viewer.email) : null))?.toLowerCase() ?? null;
  const userMatchCondition = viewer
    ? viewerSid
      ? or(
          eq(formResponses.userId, viewer.id),
          sql`lower(trim(coalesce(${formResponses.answers}->>'q_sid', ''))) = ${viewerSid}`,
          sql`lower(trim(coalesce(${formResponses.answers}->>'q_m2_sid', ''))) = ${viewerSid}`,
          sql`lower(trim(coalesce(${formResponses.answers}->>'q_m3_sid', ''))) = ${viewerSid}`,
        )
      : eq(formResponses.userId, viewer.id)
    : null;

  const needsActiveCounts = eligible.some((f) => f.reopenOnDecline);
  const [counts, userSubs, userTeamAssignments] = await Promise.all([
    db
      .select({
        formId: formResponses.formId,
        activeN: needsActiveCounts ? activeResponseCountExpr : sql<number>`0`,
        activeU: needsActiveCounts
          ? sql<number>`greatest(0, ${activeUserCountExpr} - ${lockedTeamMemberOutCountSql(sql`${formResponses.formId}`)})::int`
          : sql<number>`0`,
        rawN: rawResponseCountExpr,
        rawU: rawUserCountExpr,
      })
      .from(formResponses)
      .where(inArray(formResponses.formId, eligibleIds))
      .groupBy(formResponses.formId),
    userMatchCondition
      ? db
          .select({ formId: formResponses.formId })
          .from(formResponses)
          .where(and(inArray(formResponses.formId, eligibleIds), userMatchCondition))
      : Promise.resolve([]),
    viewer
      ? db
          .select({ formId: formTeamMembers.formId })
          .from(formTeamMembers)
          .where(and(inArray(formTeamMembers.formId, eligibleIds), eq(formTeamMembers.userId, viewer.id)))
      : Promise.resolve([]),
  ]);

  const countMap = new Map(
    counts.map((c) => [
      c.formId,
      {
        active: { responseCount: c.activeN, userCount: c.activeU },
        raw: { responseCount: c.rawN, userCount: c.rawU },
      },
    ]),
  );
  const submittedSet = new Set([
    ...userSubs.map((s) => s.formId),
    ...userTeamAssignments.map((a) => a.formId),
  ]);

  const candidates = eligible.filter((f) => {
    if (submittedSet.has(f.id)) return false;
    const entry = countMap.get(f.id);
    const agg = entry
      ? selectCapacityCounts(f.reopenOnDecline, entry.active, entry.raw)
      : { responseCount: 0, userCount: 0 };
    const state = evaluateFormAcceptingState(
      {
        status: "open",
        closesAt: f.closesAt,
        maxResponses: f.maxResponses,
        maxUsers: f.maxUsers,
        allowUserCapOverflow: f.allowUserCapOverflow,
        schema: { teamFinder: f.teamFinder ?? undefined },
      },
      agg,
      now,
    );
    return state.open;
  });
  if (candidates.length === 0) return null;

  // Prefer forms with the soonest upcoming deadline, then most recently updated.
  candidates.sort((a, b) => {
    if (a.closesAt && b.closesAt) return a.closesAt.getTime() - b.closesAt.getTime();
    if (a.closesAt) return -1;
    if (b.closesAt) return 1;
    return b.updatedAt.getTime() - a.updatedAt.getTime();
  });

  const best = candidates[0];
  const sched = formatEventSchedule(best.eventDetails ?? undefined);
  const schedParts = [sched?.when, sched?.location ?? sched?.modeLabel].filter(Boolean);
  const eventSummary = schedParts.length > 0 ? schedParts.join(" · ") : null;

  const customNote = best.bannerNote?.trim();
  const fallbackDesc = best.description
    ?.trim()
    .split(/\r?\n/)[0]
    ?.trim();
  const rawBlurb = customNote || fallbackDesc || null;
  const blurb = rawBlurb ? (rawBlurb.length > 105 ? `${rawBlurb.slice(0, 102).trimEnd()}…` : rawBlurb) : null;

  return {
    id: best.id,
    slug: best.slug,
    title: best.title,
    category: best.category,
    closesAt: best.closesAt ? best.closesAt.toISOString() : null,
    eventSummary,
    blurb,
  };
}

/**
 * Resolve Arena users in a single indexed batched query for attendance email lookup,
 * matching by `users.id`, `users.email`, and `users.studentId` (using B-tree indexes).
 * Only if some student IDs remain unmatched does it check legacy accounts with `student_id IS NULL`.
 */
export async function resolveUsersForFormAttendance(keys: {
  emails: string[];
  studentIds: string[];
  userIds: string[];
}) {
  const preds = [];
  if (keys.userIds.length > 0) preds.push(inArray(users.id, keys.userIds));
  if (keys.emails.length > 0) preds.push(inArray(users.email, keys.emails));
  if (keys.studentIds.length > 0) preds.push(inArray(users.studentId, keys.studentIds));
  if (preds.length === 0) return [];

  const matched = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      studentId: users.studentId,
      banned: users.banned,
    })
    .from(users)
    .where(and(isNull(users.testExpiresAt), or(...preds)));

  if (keys.studentIds.length > 0) {
    const foundSids = new Set<string>();
    for (const u of matched) {
      if (u.studentId) foundSids.add(u.studentId);
      const fromEmail = extractStudentIdFromEmail(u.email);
      if (fromEmail) foundSids.add(fromEmail);
    }
    const missingSids = keys.studentIds.filter((s) => !foundSids.has(s));
    if (missingSids.length > 0) {
      const missingSet = new Set(missingSids);
      const legacyEmailPred =
        missingSids.length <= 5
          ? or(...missingSids.map((s) => sql`${users.email} like ${`%${s}%@std.psut.edu.jo`}`))
          : sql`${users.email} like '%@std.psut.edu.jo'`;
      const legacyCandidates = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          studentId: users.studentId,
          banned: users.banned,
        })
        .from(users)
        .where(and(isNull(users.testExpiresAt), isNull(users.studentId), legacyEmailPred));

      const seenIds = new Set(matched.map((u) => u.id));
      for (const u of legacyCandidates) {
        if (seenIds.has(u.id)) continue;
        const sid = extractStudentIdFromEmail(u.email);
        if (sid && missingSet.has(sid)) {
          matched.push(u);
          seenIds.add(u.id);
        }
      }
    }
  }

  return matched;
}

/**
 * Lean projection of form responses for attendance lookup/confirmation (omits CF/Discord/analytics columns).
 */
export async function listFormResponsesForAttendance(formId: string) {
  return db
    .select({
      id: formResponses.id,
      userId: formResponses.userId,
      respondentName: formResponses.respondentName,
      respondentEmail: formResponses.respondentEmail,
      userName: users.name,
      userEmail: users.email,
      userTestExpiresAt: users.testExpiresAt,
      answers: formResponses.answers,
      partySize: formResponses.partySize,
      attendanceStatus: formResponses.attendanceStatus,
      attendanceDeclineScope: formResponses.attendanceDeclineScope,
      attendanceSentAt: formResponses.attendanceSentAt,
      attendanceSentCount: formResponses.attendanceSentCount,
      attendanceUpdatedAt: formResponses.attendanceUpdatedAt,
      attendanceActorEmail: formResponses.attendanceActorEmail,
      attendanceActorName: formResponses.attendanceActorName,
      attendanceNote: formResponses.attendanceNote,
    })
    .from(formResponses)
    .leftJoin(users, eq(users.id, formResponses.userId))
    .where(eq(formResponses.formId, formId))
    .orderBy(desc(formResponses.submittedAt));
}

/**
 * Find the official committee-formed locked team for a response (matching by `userId`,
 * `respondentEmail`, or `studentId` for guest / Student-ID-mode responses).
 */
export async function findLockedTeamForResponse(
  formId: string,
  userId: string | null,
  respondentEmail: string | null,
  studentId?: string | null,
) {
  if (userId) {
    const assigned = await getUserAssignedFormTeam(formId, userId);
    if (assigned) return assigned;
  }
  const cleanEmail = respondentEmail?.trim().toLowerCase() || null;
  const sid = studentId?.trim() || (cleanEmail ? extractStudentIdFromEmail(cleanEmail) : null);
  if (!cleanEmail && !sid) return null;

  const teamsList = await listFormTeams(formId);
  return (
    teamsList.find((t) =>
      t.membersSnapshot.some(
        (m) =>
          (cleanEmail && m.email?.trim().toLowerCase() === cleanEmail) ||
          (sid && (m.studentId?.trim() === sid || extractStudentIdFromEmail(m.email) === sid)),
      ),
    ) ?? null
  );
}

/**
 * Return all `form_responses.id` values that should be updated together when attendance
 * changes for `responseId` (always includes `responseId`, plus any sibling responses
 * belonging to members of the same committee-formed locked team).
 */
export async function resolveLockedTeamSiblingResponseIds(
  formId: string,
  responseId: string,
  userId: string | null,
  respondentEmail?: string | null,
  studentId?: string | null,
  preResolvedTeamId?: string | null,
): Promise<string[]> {
  const targetIds = new Set<string>([responseId]);

  let teamId: string | null = preResolvedTeamId ?? null;
  if (!teamId && preResolvedTeamId === undefined) {
    if (userId) {
      const [membership] = await db
        .select({ teamId: formTeamMembers.teamId })
        .from(formTeamMembers)
        .where(and(eq(formTeamMembers.formId, formId), eq(formTeamMembers.userId, userId)))
        .limit(1);
      teamId = membership?.teamId ?? null;
    }

    if (!teamId && (respondentEmail || studentId)) {
      const locked = await findLockedTeamForResponse(formId, null, respondentEmail ?? null, studentId);
      teamId = locked?.id ?? null;
    }
  }

  if (teamId) {
    const siblingResponses = await db
      .select({ id: formResponses.id })
      .from(formTeamMembers)
      .innerJoin(
        formResponses,
        and(eq(formResponses.formId, formId), eq(formResponses.userId, formTeamMembers.userId)),
      )
      .where(eq(formTeamMembers.teamId, teamId));
    for (const s of siblingResponses) targetIds.add(s.id);
  }

  return [...targetIds];
}

/** Fetch a single form response (with basic user info) for the public attendance confirmation page. */
export async function getFormResponseForAttendance(formId: string, responseId: string) {
  const [row] = await db
    .select({
      id: formResponses.id,
      formId: formResponses.formId,
      userId: formResponses.userId,
      respondentName: formResponses.respondentName,
      respondentEmail: formResponses.respondentEmail,
      answers: formResponses.answers,
      partySize: formResponses.partySize,
      submittedAt: formResponses.submittedAt,
      attendanceStatus: formResponses.attendanceStatus,
      attendanceDeclineScope: formResponses.attendanceDeclineScope,
      attendanceSentAt: formResponses.attendanceSentAt,
      attendanceUpdatedAt: formResponses.attendanceUpdatedAt,
      attendanceActorEmail: formResponses.attendanceActorEmail,
      attendanceActorName: formResponses.attendanceActorName,
      attendanceNote: formResponses.attendanceNote,
      userName: users.name,
      userEmail: users.email,
    })
    .from(formResponses)
    .leftJoin(users, eq(users.id, formResponses.userId))
    .where(and(eq(formResponses.formId, formId), eq(formResponses.id, responseId)))
    .limit(1);
  return row ?? null;
}

function formAttendanceShareKey(formId: string): string {
  return `form-att-share:${formId}`;
}

/** Whether the public shareable self-service attendance link (`/forms/[slug]/attendance`) is enabled for this form. */
export async function isFormAttendanceShareEnabled(formId: string): Promise<boolean> {
  return (await getKv(formAttendanceShareKey(formId))) === "1";
}

/** Enable or disable the public shareable self-service attendance link for a form. */
export async function setFormAttendanceShareEnabled(formId: string, enabled: boolean): Promise<void> {
  await setKv(formAttendanceShareKey(formId), enabled ? "1" : "0");
}


