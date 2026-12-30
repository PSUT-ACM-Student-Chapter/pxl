"use server";

import { createHash, randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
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
  icpcContests,
  icpcTeams,
  kv,
  reminderRules,
  teams,
  users,
} from "@/db";
import { logAdmin } from "@/lib/admin";
import { currentUser, isTestUser, requireUser } from "@/lib/auth";
import { findMembersByHandleAliases } from "@/lib/cf-handles";
import { trackServer } from "@/lib/posthog-server";
import {
  buildEntryAddedNotification,
  extractEntryEmails,
  extractEntryStudentIds,
  MAX_BULK_IMPORT_ROWS,
} from "@/lib/form-bulk-import";
import { syncFormArenaTeams, type FormArenaTeamsSyncResult } from "@/lib/form-auto-teams-server";
import { syncFormSubmissionToLinkedIcpcContests } from "@/lib/icpc-form-sync";
import { bumpIcpcCacheGen } from "@/lib/icpc-runtime-cache";
import { invalidateUserUpcomingBannerCache } from "@/lib/icpc-upcoming";
import { createArenaTeamFromFormLock } from "@/lib/teams";
import { setArenaUndoToast } from "@/lib/undo-toast";
import {
  buildFormedTeamBody,
  buildFormedTeamTitle,
  buildNudgeBody,
  buildNudgeTitle,
  estimateAnswerPartySize,
  extractCandidateStudentId,
  formHasTeamStructure,
  inferBatchYear,
  nextDefaultTeamName,
  resolveCandidateTeamStatus,
  type FormNudgeRecommendedSnapshot,
  type FormTeamMemberSnapshot,
  type NudgeMode,
  type NudgeSource,
} from "@/lib/form-nudge-engine";
import {
  allQuestions,
  collectRegisteredIdentifiers,
  deriveTeamFinderStatusFromMode,
  describeDeadline,
  detectFlowIssues,
  emailQuestionIds,
  extractRespondentEmail,
  extractStudentIdFromEmail,
  FORM_ACCESS,
  FORM_CATEGORIES,
  FORM_STATUSES,
  formatEventSchedule,
  formSchemaValidator,
  isUserRegisteredInForm,
  isValidEmailAddress,
  isValidSlug,
  questionSchema,
  resolveTeamPolicy,
  sanitizeAdminEditedAnswers,
  slugifyFormTitle,
  studentIdQuestionIds,
  TEAM_FINDER_NOTE_KEY,
  TEAM_FINDER_STATUS_KEY,
  validateSubmission,
  type FormAccess,
  type FormAnswers,
  type FormBlockTemplate,
  type FormBlockTemplateQuestion,
  type FormCategory,
  type FormSchema,
  type FormStatus,
} from "@/lib/form-schema";
import { dateTimeFmt } from "@/components/format";
import { emailConfigured, sendAttendanceEmailBatch, sendEmail, sendEmailBatch, type AttendanceEmailInput } from "@/lib/email";
import { computeResponsePartySize } from "@/lib/form-analytics";
import {
  attendanceActionUrl,
  buildAttendanceUserMaps,
  buildCanonicalAttendanceEntries,
  canStudentIdModeSubmit,
  collectAttendanceLookupKeys,
  effectiveAttendancePartySize,
  findCanonicalEntryForStudentId,
  formatStudentIdRegistrationLabel,
  isAttendanceDecision,
  isAttendanceDeclineScope,
  isSameAttendanceActor,
  makeAttendanceToken,
  precomputeAttendanceSchema,
  resolveResponseAttendanceTargets,
  verifyAttendanceToken,
  type AttendanceDecision,
  type AttendanceDeclineScope,
  type AttendanceStatus,
} from "@/lib/form-attendance";
import { serverNow } from "@/lib/clock";
import {
  checkSubmissionCapacity,
  detectCapacityTransition,
  evaluateFormAcceptingState,
} from "@/lib/form-capacity";
import { detectFormTeamFieldMap } from "@/lib/form-teams-projection";
import {
  findLockedTeamForResponse,
  getCurrentSemesterTracksByUser,
  isFormAttendanceShareEnabled,
  listFormResponses,
  listFormResponsesForAttendance,
  listFormTeams,
  notifyFormCapacityTransition,
  queryFormCapacityCounts,
  requireFormManager,
  resolveLockedTeamSiblingResponseIds,
  resolveUsersForFormAttendance,
  setFormAttendanceShareEnabled,
  syncFormResponsePartySizes,
  uniqueFormSlug,
} from "@/lib/forms";
import { getTrustedClientIp } from "@/lib/icpc-judge-invite-core";
import { normalizeStudentId } from "@/lib/icpc-rules";
import { createWorkspaceRateLimiter } from "@/lib/ide-workspace";
import { tryLock, unlock } from "@/lib/kv";
import { getNotifyConfig, notifyMany, recordEmailStatus, resolveAudienceIds } from "@/lib/notify";
import { guardFeatureWrite } from "@/lib/policy";
import { upsertReminderRule } from "@/lib/reminders";
import { recordTestReaction } from "@/lib/test-accounts";
import { ammanDateTime } from "@/lib/track-input";

const checkAttendanceLookupRateLimit = createWorkspaceRateLimiter(4_000);
const attendanceMissBlockedUntil = new Map<string, number>();

function recordAttendanceMissCooldown(key: string, untilMs: number, nowMs: number) {
  attendanceMissBlockedUntil.set(key, untilMs);
  if (attendanceMissBlockedUntil.size > 4_000) {
    for (const [k, exp] of attendanceMissBlockedUntil) {
      if (exp <= nowMs) attendanceMissBlockedUntil.delete(k);
      if (attendanceMissBlockedUntil.size <= 4_000) break;
    }
    if (attendanceMissBlockedUntil.size > 4_000) {
      const oldest = attendanceMissBlockedUntil.keys().next().value;
      if (oldest !== undefined) attendanceMissBlockedUntil.delete(oldest);
    }
  }
}

const uuid = z.string().uuid();
const categoryValues = Object.keys(FORM_CATEGORIES) as [FormCategory, ...FormCategory[]];

const deadlineNudgeSchema = z.object({
  enabled: z.boolean(),
  hoursBefore: z.number().int().min(1).max(168),
  cooldownHours: z.number().int().min(6).max(168).optional(),
  customNote: z.string().trim().max(300).optional(),
});

const savePayloadSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1, "Give the form a title.").max(140, "Title must be 140 characters or fewer."),
  slug: z.string().trim().max(60).optional(),
  description: z.string().trim().max(4000).optional(),
  category: z.enum(categoryValues),
  status: z.enum(FORM_STATUSES),
  access: z.enum(FORM_ACCESS),
  listed: z.boolean(),
  allowMultiple: z.boolean(),
  maxResponses: z.number().int().min(1).max(100000).nullable(),
  maxUsers: z.number().int().min(1).max(100000).nullable().optional(),
  allowUserCapOverflow: z.boolean().optional(),
  closesAt: z.string().trim().max(40).optional(),
  autoCreateTeamsOnClose: z.boolean().optional(),
  confirmationMessage: z.string().trim().max(2000).optional(),
  notifyMembers: z.boolean().optional(),
  forceEmail: z.boolean().optional(),
  deadlineNudge: deadlineNudgeSchema.optional(),
  schema: formSchemaValidator,
});

export type DeadlineNudgeConfig = {
  enabled: boolean;
  hoursBefore: number;
  cooldownHours?: number;
  customNote?: string;
};

export type SaveFormInput = {
  id?: string;
  title: string;
  slug?: string;
  description?: string;
  category: FormCategory;
  status: FormStatus;
  access: FormAccess;
  listed: boolean;
  allowMultiple: boolean;
  maxResponses: number | null;
  maxUsers?: number | null;
  allowUserCapOverflow?: boolean;
  closesAt?: string;
  autoCreateTeamsOnClose?: boolean;
  confirmationMessage?: string;
  notifyMembers?: boolean;
  forceEmail?: boolean;
  deadlineNudge?: DeadlineNudgeConfig;
  schema: FormSchema;
};

export type SaveFormResult = { ok: true; id: string; slug: string } | { ok: false; error: string };

export async function saveFormAction(input: SaveFormInput): Promise<SaveFormResult> {
  const actor = await requireFormManager();
  const parsed = savePayloadSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check your form fields and try again." };
  }
  const data = parsed.data;
  const flowIssues = detectFlowIssues(data.schema.sections);
  if (flowIssues.length > 0) {
    return { ok: false, error: flowIssues[0] };
  }

  let closesAtDate: Date | null = null;
  if (data.closesAt) {
    closesAtDate = ammanDateTime(data.closesAt);
    if (!closesAtDate) {
      return { ok: false, error: "Invalid closing date/time." };
    }
  }

  const desiredSlug = data.slug ? slugifyFormTitle(data.slug) : slugifyFormTitle(data.title);
  if (data.slug && !isValidSlug(desiredSlug)) {
    return { ok: false, error: "Link slug may only contain lowercase letters, numbers, and hyphens." };
  }

  const syncDeadlineNudge = async (formId: string) => {
    if (!data.deadlineNudge) return;
    const shouldEnable = Boolean(data.deadlineNudge.enabled && closesAtDate && data.status === "open");
    await upsertReminderRule({
      kind: "form_deadline_nudge",
      scopeId: formId,
      createdBy: actor.id,
      enabled: shouldEnable,
      threshold: data.deadlineNudge.hoursBefore,
      cooldownHours: data.deadlineNudge.cooldownHours ?? 12,
      customNote: data.deadlineNudge.customNote ?? null,
    });
  };

  const queueFormNotice = (formId: string, finalSlug: string) => {
    if (!data.notifyMembers || data.status !== "open") return;
    after(async () => {
      const ids = (await resolveAudienceIds("all")).filter((uid) => uid !== actor.id);
      if (!ids.length) return;
      const schedule = formatEventSchedule(data.schema.eventDetails);
      const deadline = describeDeadline(closesAtDate);
      const metaParts: string[] = [];
      if (schedule?.when) metaParts.push(`When: ${schedule.when}`);
      if (schedule?.location) metaParts.push(`Where: ${schedule.location}`);
      if (deadline && deadline.urgency !== "closed") metaParts.push(`Deadline: ${deadline.label}`);
      const baseBody =
        data.description || `A new ${FORM_CATEGORIES[data.category].label.toLowerCase()} form is now open on PXL Arena.`;
      const body = metaParts.length > 0 ? `${metaParts.join(" · ")}\n${baseBody}` : baseBody;

      await notifyMany(ids, {
        category: "events",
        title: `New Form: ${data.title}`,
        body,
        url: `/forms/${finalSlug}`,
        actorId: actor.id,
        forceEmail: Boolean(data.forceEmail && (actor.isAdmin || actor.isCommittee)),
        dedupeKey: `form:open:${formId}:${Math.floor(Date.now() / 300_000)}`,
      });
    });
  };

  if (data.id) {
    const [existing] = await db
      .select({ id: forms.id, slug: forms.slug })
      .from(forms)
      .where(and(eq(forms.id, data.id), isNull(forms.deletedAt)));
    if (!existing) return { ok: false, error: "That form no longer exists or is in Trash." };

    // Keep the existing share link stable when editing title/questions; only change slug if explicitly edited.
    const slug = data.slug ? await uniqueFormSlug(desiredSlug, data.id) : existing.slug;
    const autoCreate = Boolean(data.autoCreateTeamsOnClose);

    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${existing.id}))`);
      await tx
        .update(forms)
        .set({
          slug,
          title: data.title,
          description: data.description || null,
          category: data.category,
          status: data.status,
          access: data.access,
          listed: data.listed,
          allowMultiple: data.allowMultiple,
          maxResponses: data.maxResponses,
          maxUsers: data.maxUsers ?? null,
          allowUserCapOverflow: Boolean(data.allowUserCapOverflow),
          closesAt: closesAtDate,
          autoCreateTeamsOnClose: autoCreate,
          ...(data.status === "open" ? { teamsSyncedAt: null } : {}),
          confirmationMessage: data.confirmationMessage || null,
          schema: data.schema,
          updatedBy: actor.id,
          updatedAt: new Date(),
        })
        .where(eq(forms.id, existing.id));

      await syncFormResponsePartySizes(existing.id, data.schema, data.category, tx);
    });
    if (data.status === "closed" && autoCreate) {
      const syncRes = await syncFormArenaTeams(existing.id, { actorId: actor.id }).catch((e) => {
        console.error("[forms] auto-create Arena teams failed on save", e);
        return null;
      });
      if (syncRes?.ok && syncRes.created > 0) {
        revalidatePath("/teams");
        revalidatePath("/teams/manage");
      }
    }
    await syncDeadlineNudge(existing.id);
    await logAdmin(actor, "form.update", slug, `${data.title} (${data.status})`);
    queueFormNotice(existing.id, slug);
    bumpIcpcCacheGen();
    revalidatePath("/", "layout");
    revalidatePath("/forms");
    revalidatePath(`/forms/${existing.slug}`);
    revalidatePath(`/forms/${slug}`);
    revalidatePath(`/forms/${slug}/edit`);
    revalidatePath(`/forms/${slug}/responses`);
    return { ok: true, id: existing.id, slug };
  }

  const slug = await uniqueFormSlug(desiredSlug || data.title);

  const [created] = await db
    .insert(forms)
    .values({
      slug,
      title: data.title,
      description: data.description || null,
      category: data.category,
      status: data.status,
      access: data.access,
      listed: data.listed,
      allowMultiple: data.allowMultiple,
      maxResponses: data.maxResponses,
      maxUsers: data.maxUsers ?? null,
      allowUserCapOverflow: Boolean(data.allowUserCapOverflow),
      closesAt: closesAtDate,
      autoCreateTeamsOnClose: Boolean(data.autoCreateTeamsOnClose),
      confirmationMessage: data.confirmationMessage || null,
      schema: data.schema,
      createdBy: actor.id,
      updatedBy: actor.id,
    })
    .returning({ id: forms.id, slug: forms.slug });

  await syncDeadlineNudge(created.id);
  await logAdmin(actor, "form.create", created.slug, `${data.title} (${data.status})`);
  queueFormNotice(created.id, created.slug);
  revalidatePath("/forms");
  return { ok: true, id: created.id, slug: created.slug };
}

export async function setFormStatusAction(formData: FormData) {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return;
  const id = uuid.parse(formData.get("id"));
  const status = z.enum(FORM_STATUSES).parse(formData.get("status"));
  const [updated] = await db
    .update(forms)
    .set({
      status,
      ...(status === "open" ? { teamsSyncedAt: null } : {}),
      updatedBy: actor.id,
      updatedAt: new Date(),
    })
    .where(and(eq(forms.id, id), isNull(forms.deletedAt)))
    .returning({
      slug: forms.slug,
      title: forms.title,
      autoCreateTeamsOnClose: forms.autoCreateTeamsOnClose,
    });
  if (updated) {
    if (status === "closed" && updated.autoCreateTeamsOnClose) {
      const syncRes = await syncFormArenaTeams(id, { actorId: actor.id }).catch((e) => {
        console.error("[forms] auto-create Arena teams failed on close", e);
        return null;
      });
      if (syncRes?.ok && syncRes.created > 0) {
        revalidatePath("/teams");
        revalidatePath("/teams/manage");
      }
    }
    await logAdmin(actor, "form.status", updated.slug, `${updated.title} → ${status}`);
    bumpIcpcCacheGen();
    revalidatePath("/", "layout");
    revalidatePath("/forms");
    revalidatePath(`/forms/${updated.slug}`);
    revalidatePath(`/forms/${updated.slug}/responses`);
  }
}

/** Manually trigger Arena Team creation/sync from a closed form's responses (idempotent). */
export async function syncFormArenaTeamsAction(formId: string): Promise<FormArenaTeamsSyncResult> {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return { ok: false, error: fg.error };
  const idParsed = uuid.safeParse(formId);
  if (!idParsed.success) return { ok: false, error: "Invalid form." };

  const res = await syncFormArenaTeams(idParsed.data, { actorId: actor.id });
  if (!res.ok) return res;

  await logAdmin(
    actor,
    "form.sync_teams",
    res.formSlug,
    `${res.formTitle}: created ${res.created} team(s) (${res.externalMembersCount} external), skipped ${res.skippedExisting} existing / ${res.skippedSolo} solo`,
  );
  revalidatePath("/teams");
  revalidatePath("/teams/manage");
  revalidatePath(`/forms/${res.formSlug}/responses`);
  return res;
}

export async function duplicateFormAction(formData: FormData) {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return;
  const id = uuid.parse(formData.get("id"));
  const [orig] = await db.select().from(forms).where(and(eq(forms.id, id), isNull(forms.deletedAt)));
  if (!orig) return;
  const copyTitle = `${orig.title} (Copy)`.slice(0, 140);
  const slug = await uniqueFormSlug(`${orig.slug}-copy`);
  await db.insert(forms).values({
    slug,
    title: copyTitle,
    description: orig.description,
    category: orig.category,
    status: "draft",
    access: orig.access,
    listed: orig.listed,
    allowMultiple: orig.allowMultiple,
    maxResponses: orig.maxResponses,
    maxUsers: orig.maxUsers,
    allowUserCapOverflow: orig.allowUserCapOverflow,
    closesAt: null,
    autoCreateTeamsOnClose: orig.autoCreateTeamsOnClose,
    confirmationMessage: orig.confirmationMessage,
    schema: orig.schema,
    createdBy: actor.id,
    updatedBy: actor.id,
  });
  await logAdmin(actor, "form.duplicate", slug, `from ${orig.slug}`);
  revalidatePath("/forms");
}

/** Soft-delete a form by moving it to Trash (restorable for 1 year). */
export async function deleteFormAction(formData: FormData) {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return;
  const id = uuid.parse(formData.get("id"));
  const now = new Date();
  const [trashed] = await db
    .update(forms)
    .set({ deletedAt: now, deletedBy: actor.id, updatedBy: actor.id, updatedAt: now })
    .where(and(eq(forms.id, id), isNull(forms.deletedAt)))
    .returning({ slug: forms.slug, title: forms.title });
  if (trashed) {
    await logAdmin(actor, "form.trash", trashed.slug, trashed.title);
    await setArenaUndoToast({
      message: `Moved form "${trashed.title}" to Trash.`,
      kind: "form",
      id,
    });
    bumpIcpcCacheGen();
    revalidatePath("/", "layout");
    revalidatePath("/forms");
    revalidatePath(`/forms/${trashed.slug}`);
    revalidatePath(`/forms/${trashed.slug}/edit`);
    revalidatePath(`/forms/${trashed.slug}/responses`);
  }
}

/** Restore a trashed form back to active forms with its original link and responses. */
export async function restoreFormAction(formData: FormData) {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return;
  const id = uuid.parse(formData.get("id"));
  const [restored] = await db
    .update(forms)
    .set({ deletedAt: null, deletedBy: null, updatedBy: actor.id, updatedAt: new Date() })
    .where(and(eq(forms.id, id), isNotNull(forms.deletedAt)))
    .returning({ slug: forms.slug, title: forms.title });
  if (restored) {
    await logAdmin(actor, "form.restore", restored.slug, restored.title);
    bumpIcpcCacheGen();
    revalidatePath("/", "layout");
    revalidatePath("/forms");
    revalidatePath(`/forms/${restored.slug}`);
    revalidatePath(`/forms/${restored.slug}/edit`);
    revalidatePath(`/forms/${restored.slug}/responses`);
  }
}

/** Permanently delete a single trashed form and all of its responses. */
export async function permanentlyDeleteFormAction(formData: FormData) {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return;
  const id = uuid.parse(formData.get("id"));
  const [removed] = await db
    .delete(forms)
    .where(and(eq(forms.id, id), isNotNull(forms.deletedAt)))
    .returning({ slug: forms.slug, title: forms.title });
  if (removed) {
    await db
      .delete(reminderRules)
      .where(and(eq(reminderRules.kind, "form_deadline_nudge"), eq(reminderRules.scopeId, id)));
    await logAdmin(actor, "form.delete_forever", removed.slug, removed.title);
    revalidatePath("/forms");
    revalidatePath(`/forms/${removed.slug}`);
  }
}

/** Permanently delete all forms currently in Trash. */
export async function emptyFormTrashAction() {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return;
  const removed = await db
    .delete(forms)
    .where(isNotNull(forms.deletedAt))
    .returning({ id: forms.id, slug: forms.slug });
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
    await logAdmin(
      actor,
      "form.trash_empty",
      `${removed.length} form${removed.length === 1 ? "" : "s"}`,
      removed.map((r) => r.slug).join(", ").slice(0, 200),
    );
    revalidatePath("/forms");
  }
}

export async function deleteResponseAction(formData: FormData) {
  const actor = await requireFormManager();
  const responseId = uuid.parse(formData.get("responseId"));
  const slug = String(formData.get("slug") ?? "");
  const removed = await db.transaction(async (tx) => {
    const [target] = await tx
      .select({ id: formResponses.id, formId: formResponses.formId })
      .from(formResponses)
      .where(eq(formResponses.id, responseId))
      .limit(1);
    if (!target) return null;

    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${target.formId}))`);

    const [formRow] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        status: forms.status,
        closesAt: forms.closesAt,
        maxResponses: forms.maxResponses,
        maxUsers: forms.maxUsers,
        allowUserCapOverflow: forms.allowUserCapOverflow,
        schema: forms.schema,
        createdBy: forms.createdBy,
        deletedAt: forms.deletedAt,
      })
      .from(forms)
      .where(eq(forms.id, target.formId))
      .limit(1);
    if (!formRow) return null;

    const reopenOnDecline = Boolean(formRow.schema?.reopenOnDecline);
    const beforeCounts = await queryFormCapacityCounts(tx, target.formId, reopenOnDecline);
    const beforeState = evaluateFormAcceptingState(formRow, beforeCounts);

    const linkedTeams = await tx
      .select({ id: icpcTeams.id, contestSlug: icpcContests.slug })
      .from(icpcTeams)
      .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
      .where(and(eq(icpcTeams.sourceResponseId, responseId), inArray(icpcContests.status, ["draft", "scheduled"])));
    if (linkedTeams.length > 0) {
      await tx.delete(icpcTeams).where(inArray(icpcTeams.id, linkedTeams.map((t) => t.id)));
    }
    const [row] = await tx
      .delete(formResponses)
      .where(eq(formResponses.id, responseId))
      .returning({ id: formResponses.id, respondentEmail: formResponses.respondentEmail, partySize: formResponses.partySize });
    if (!row) return null;

    const afterCounts = await queryFormCapacityCounts(tx, target.formId, reopenOnDecline);
    const afterState = evaluateFormAcceptingState(formRow, afterCounts);
    const transition = formRow.deletedAt ? null : detectCapacityTransition(beforeState, afterState);

    return {
      ...row,
      form: formRow,
      transition,
      afterCounts,
      affectedContests: [...new Set(linkedTeams.map((t) => t.contestSlug))],
    };
  });
  if (removed) {
    await logAdmin(actor, "form.response.delete", slug || removed.id, removed.respondentEmail ?? "anonymous");
    if (removed.transition) {
      const { transition, form: f, afterCounts } = removed;
      after(async () => {
        await notifyFormCapacityTransition({
          transition,
          trigger: "delete_manager",
          form: {
            id: f.id,
            slug: f.slug,
            title: f.title,
            createdBy: f.createdBy,
            maxResponses: f.maxResponses,
            maxUsers: f.maxUsers,
          },
          afterCounts,
          actorId: actor.id,
        });
      });
    }
    const effectiveSlug = slug || removed.form.slug;
    if (effectiveSlug) {
      revalidatePath(`/forms/${effectiveSlug}`);
      revalidatePath(`/forms/${effectiveSlug}/responses`);
    }
    revalidatePath("/", "layout");
    revalidatePath("/forms");
    for (const cSlug of removed.affectedContests) {
      revalidatePath(`/icpc/${cSlug}/admin`, "layout");
      revalidatePath(`/icpc/${cSlug}/print`);
    }
  }
}

export type AdminEditFormResponseInput = {
  responseId: string;
  answers: Record<string, unknown>;
  respondentName?: string | null;
  respondentEmail?: string | null;
};

export type AdminEditFormResponseResult = { ok: true } | { ok: false; error: string };

/** Allow form managers/admins to edit a submitted form entry's answers (and public respondent info). */
export async function adminEditFormResponseAction(
  input: AdminEditFormResponseInput,
): Promise<AdminEditFormResponseResult> {
  const actor = await requireFormManager();
  const idParsed = uuid.safeParse(input.responseId);
  if (!idParsed.success) return { ok: false, error: "Invalid response ID." };

  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  const result = await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: formResponses.id,
        formId: formResponses.formId,
        userId: formResponses.userId,
        respondentName: formResponses.respondentName,
        respondentEmail: formResponses.respondentEmail,
        answers: formResponses.answers,
      })
      .from(formResponses)
      .where(eq(formResponses.id, idParsed.data))
      .limit(1);
    if (!target) return { ok: false as const, error: "Response not found." };

    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${target.formId}))`);

    const [formRow] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        category: forms.category,
        schema: forms.schema,
      })
      .from(forms)
      .where(and(eq(forms.id, target.formId), isNull(forms.deletedAt)))
      .limit(1);
    if (!formRow) return { ok: false as const, error: "Form not found or is in Trash." };

    const sanitizedAnswers = sanitizeAdminEditedAnswers(formRow.schema, input.answers ?? {}, target.answers);
    const partySize = computeResponsePartySize(formRow.schema, sanitizedAnswers, formRow.category);

    const patch: Partial<typeof formResponses.$inferInsert> = {
      answers: sanitizedAnswers,
      partySize,
    };

    // Only allow editing respondentName/respondentEmail directly on public (unlinked) responses.
    if (!target.userId) {
      if (input.respondentName !== undefined) {
        patch.respondentName = input.respondentName?.trim().slice(0, 120) || null;
      }
      if (input.respondentEmail !== undefined) {
        const cleanEmail = input.respondentEmail?.trim().toLowerCase().slice(0, 160) || null;
        if (cleanEmail && !isValidEmailAddress(cleanEmail)) {
          return { ok: false as const, error: "Enter a valid respondent email address." };
        }
        patch.respondentEmail = cleanEmail;
      }
    }

    await tx.update(formResponses).set(patch).where(eq(formResponses.id, target.id));

    return {
      ok: true as const,
      slug: formRow.slug,
      who: target.respondentEmail ?? target.respondentName ?? target.userId?.slice(0, 8) ?? "entry",
    };
  });

  if (!result.ok) return result;

  await logAdmin(actor, "form.response.edit", result.slug, `edited response ${idParsed.data.slice(0, 8)} (${result.who})`);
  revalidatePath(`/forms/${result.slug}`);
  revalidatePath(`/forms/${result.slug}/responses`);
  revalidatePath("/forms");
  return { ok: true };
}

export type EntryNotificationDelivery = {
  reached: number;
  inApp: number;
  discord: number;
  email: number;
};

/**
 * Notify people whose email, student ID, or linked Arena account appears in manually-added
 * or bulk-imported form entries.
 * Matched Arena members receive In-App (+ Web Push) + Discord DM (if linked) + Forced Email
 * via `notifyMany`; non-Arena emails receive the same PXL Arena branded email directly via Resend.
 */
async function notifyAddedFormEntryRecipients(params: {
  form: {
    id: string;
    slug: string;
    title: string;
    schema: FormSchema;
    confirmationMessage: string | null;
  };
  emails: string[];
  studentIds?: string[];
  userIds?: string[];
  actorId: string;
}): Promise<EntryNotificationDelivery> {
  try {
    const uniqueEmails = [...new Set(params.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const extraSids = (params.studentIds ?? []).map((s) => s.trim()).filter(Boolean);
    const directUserIds = [...new Set((params.userIds ?? []).filter(Boolean))];

    const candidateSids = [
      ...new Set([
        ...extraSids,
        ...uniqueEmails.map((e) => extractStudentIdFromEmail(e)).filter((s): s is string => Boolean(s)),
      ]),
    ];

    if (uniqueEmails.length === 0 && candidateSids.length === 0 && directUserIds.length === 0) {
      return { reached: 0, inApp: 0, discord: 0, email: 0 };
    }

    const matchConds = [];
    if (uniqueEmails.length > 0) matchConds.push(inArray(users.email, uniqueEmails));
    if (candidateSids.length > 0) matchConds.push(inArray(users.studentId, candidateSids));
    if (directUserIds.length > 0) matchConds.push(inArray(users.id, directUserIds));

    const matchedUsers = await db
      .select({
        id: users.id,
        email: users.email,
        studentId: users.studentId,
        banned: users.banned,
      })
      .from(users)
      .where(or(...matchConds)!);

    const userById = new Map<string, (typeof matchedUsers)[number]>();
    const userByEmail = new Map<string, (typeof matchedUsers)[number]>();
    const userBySid = new Map<string, (typeof matchedUsers)[number]>();
    for (const u of matchedUsers) {
      userById.set(u.id, u);
      const lowerEmail = u.email.toLowerCase();
      const prevEmail = userByEmail.get(lowerEmail);
      if (!prevEmail || (prevEmail.banned && !u.banned)) userByEmail.set(lowerEmail, u);
      const sid = u.studentId ?? extractStudentIdFromEmail(u.email);
      if (sid) {
        const prevSid = userBySid.get(sid);
        if (!prevSid || (prevSid.banned && !u.banned)) userBySid.set(sid, u);
      }
    }

    const arenaUserIds = new Set<string>();
    for (const uid of directUserIds) {
      const matched = userById.get(uid);
      if (matched && !matched.banned) arenaUserIds.add(matched.id);
    }
    for (const sid of extraSids) {
      const matched = userBySid.get(sid);
      if (matched && !matched.banned) arenaUserIds.add(matched.id);
    }

    const externalEmails: string[] = [];
    for (const email of uniqueEmails) {
      const sid = extractStudentIdFromEmail(email);
      const matched = userByEmail.get(email) ?? (sid ? userBySid.get(sid) : undefined);
      if (matched) {
        if (!matched.banned) arenaUserIds.add(matched.id);
      } else {
        externalEmails.push(email);
      }
    }

    if (arenaUserIds.size === 0 && externalEmails.length === 0) {
      return { reached: 0, inApp: 0, discord: 0, email: 0 };
    }

    const { title, body } = buildEntryAddedNotification(params.form);
    const url = `/forms/${params.form.slug}`;
    const dedupeBucket = Math.floor(Date.now() / 300_000); // 5-minute idempotency window

    const [arenaDelivery, notifyCfg] = await Promise.all([
      arenaUserIds.size > 0
        ? notifyMany([...arenaUserIds], {
            category: "events",
            title,
            body,
            url,
            actorId: params.actorId,
            forceEmail: true,
            skipRateLimit: true,
            dedupeKey: `form:entry-added:${params.form.id}:${dedupeBucket}`,
          })
        : Promise.resolve(null),
      externalEmails.length > 0 ? getNotifyConfig() : Promise.resolve(null),
    ]);

    let externalEmailsSent = 0;

    const canSendExternalEmail =
      externalEmails.length > 0 &&
      emailConfigured() &&
      (notifyCfg?.channels.email ?? true) &&
      (notifyCfg?.categories.events ?? true);

    if (canSendExternalEmail) {
      const nowIso = new Date().toISOString();
      const keyedEmails = externalEmails.map((email) => {
        const emailHash = createHash("sha256").update(email).digest("hex").slice(0, 24);
        return {
          email,
          key: `form-entry-added-ext:${params.form.id}:${emailHash}:${dedupeBucket}`,
        };
      });
      const claimedRows = await db
        .insert(kv)
        .values(keyedEmails.map(({ key }) => ({ key, value: nowIso })))
        .onConflictDoNothing()
        .returning({ key: kv.key });
      const claimedKeys = new Set(claimedRows.map((r) => r.key));
      const claimedKeyList = [...claimedKeys];

      const extInputs = keyedEmails
        .filter(({ key }) => claimedKeys.has(key))
        .map(({ email }) => ({
          to: email,
          category: "events" as const,
          title,
          body,
          url,
          discordInviteUrl: notifyCfg?.discordInviteUrl ?? null,
          socialLinks: notifyCfg?.socialLinks ?? null,
          footerNote: notifyCfg?.emailFooterNote ?? null,
          replyTo: notifyCfg?.replyToEmail ?? null,
          forced: true,
        }));

      if (extInputs.length === 1) {
        const r = await sendEmail(extInputs[0]);
        await recordEmailStatus(r.ok ? null : (r.error ?? "External form entry email failed"));
        if (r.ok) {
          externalEmailsSent += 1;
        } else if (claimedKeyList.length > 0) {
          await db.delete(kv).where(inArray(kv.key, claimedKeyList)).catch(() => {});
        }
      } else if (extInputs.length > 1) {
        const batch = await sendEmailBatch(extInputs);
        await recordEmailStatus(batch.failed > 0 ? (batch.error ?? "External form entry email batch failed") : null);
        externalEmailsSent += batch.sent;
        if (batch.sent === 0 && batch.failed > 0 && claimedKeyList.length > 0) {
          await db.delete(kv).where(inArray(kv.key, claimedKeyList)).catch(() => {});
        }
      }
    }

    return {
      reached: (arenaDelivery?.reached ?? 0) + externalEmailsSent,
      inApp: arenaDelivery?.inApp ?? 0,
      discord: arenaDelivery?.discord ?? 0,
      email: (arenaDelivery?.email ?? 0) + externalEmailsSent,
    };
  } catch (e) {
    console.error("[forms] entry-added notify failed", (e as Error).message);
    return { reached: 0, inApp: 0, discord: 0, email: 0 };
  }
}

export type AdminAddFormResponseInput = {
  formId: string;
  answers: Record<string, unknown>;
  respondentName?: string | null;
  respondentEmail?: string | null;
  /** Notify people in the entry via email, plus in-app & Discord if linked to an Arena account (defaults to true). */
  notify?: boolean;
};

export type AdminAddFormResponseResult =
  | { ok: true; responseId: string; linkedUser: boolean; notified: EntryNotificationDelivery }
  | { ok: false; error: string };

/** Allow form managers/admins to manually add a single response entry (works on open or closed forms). */
export async function adminAddFormResponseAction(
  input: AdminAddFormResponseInput,
): Promise<AdminAddFormResponseResult> {
  const actor = await requireFormManager();
  const idParsed = uuid.safeParse(input?.formId);
  if (!idParsed.success) return { ok: false, error: "Invalid form ID." };

  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  const rawEmail =
    typeof input.respondentEmail === "string"
      ? input.respondentEmail.trim().toLowerCase().slice(0, 160) || null
      : null;
  if (rawEmail && !isValidEmailAddress(rawEmail)) {
    return { ok: false, error: "Enter a valid respondent email address." };
  }
  const cleanName = typeof input.respondentName === "string" ? input.respondentName.trim().slice(0, 120) || null : null;

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${idParsed.data}))`);

    const [formRow] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        status: forms.status,
        closesAt: forms.closesAt,
        maxResponses: forms.maxResponses,
        maxUsers: forms.maxUsers,
        allowUserCapOverflow: forms.allowUserCapOverflow,
        category: forms.category,
        confirmationMessage: forms.confirmationMessage,
        schema: forms.schema,
        createdBy: forms.createdBy,
      })
      .from(forms)
      .where(and(eq(forms.id, idParsed.data), isNull(forms.deletedAt)))
      .limit(1);
    if (!formRow) return { ok: false as const, error: "Form not found or is in Trash." };

    const rawAnswers = input.answers && typeof input.answers === "object" ? input.answers : {};
    const sanitizedAnswers = sanitizeAdminEditedAnswers(formRow.schema, rawAnswers);
    const resolvedEmail = rawEmail ?? extractRespondentEmail(formRow.schema, sanitizedAnswers) ?? null;

    if (Object.keys(sanitizedAnswers).length === 0 && !cleanName && !resolvedEmail) {
      return { ok: false as const, error: "Enter at least one answer or respondent detail before saving." };
    }

    const beforeCounts = await queryFormCapacityCounts(tx, formRow.id, Boolean(formRow.schema?.reopenOnDecline));
    const beforeState = evaluateFormAcceptingState(formRow, beforeCounts);

    // Auto-link to an existing non-banned Arena account if email or PSUT student ID matches.
    let linkedUser: { id: string; name: string; email: string } | null = null;
    if (resolvedEmail) {
      const sid = extractStudentIdFromEmail(resolvedEmail);
      const matchConds = [eq(users.email, resolvedEmail)];
      if (sid) matchConds.push(eq(users.studentId, sid));
      const [u] = await tx
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(and(eq(users.banned, false), or(...matchConds)!))
        .limit(1);
      if (u) linkedUser = u;
    }

    const partySize = computeResponsePartySize(formRow.schema, sanitizedAnswers, formRow.category);

    const [inserted] = await tx
      .insert(formResponses)
      .values({
        formId: formRow.id,
        userId: linkedUser?.id ?? null,
        respondentName: cleanName ?? linkedUser?.name ?? null,
        respondentEmail: resolvedEmail ?? linkedUser?.email ?? null,
        answers: sanitizedAnswers,
        partySize,
      })
      .returning({ id: formResponses.id });

    const afterCounts = {
      responseCount: beforeCounts.responseCount + 1,
      userCount: beforeCounts.userCount + partySize,
    };
    const afterState = evaluateFormAcceptingState(formRow, afterCounts);
    const transition = detectCapacityTransition(beforeState, afterState);

    const entryEmails = extractEntryEmails(formRow.schema, sanitizedAnswers, [resolvedEmail, linkedUser?.email]);
    const entryStudentIds = extractEntryStudentIds(formRow.schema, sanitizedAnswers);

    return {
      ok: true as const,
      form: formRow,
      transition,
      afterCounts,
      responseId: inserted.id,
      linkedUser: Boolean(linkedUser),
      linkedUserId: linkedUser?.id ?? null,
      entryEmails,
      entryStudentIds,
      who: resolvedEmail ?? cleanName ?? "manual entry",
    };
  });

  if (!result.ok) return result;

  if (result.transition) {
    const f = result.form;
    const transition = result.transition;
    const afterCounts = result.afterCounts;
    after(async () => {
      await notifyFormCapacityTransition({
        transition,
        trigger: "submission",
        form: {
          id: f.id,
          slug: f.slug,
          title: f.title,
          createdBy: f.createdBy,
          maxResponses: f.maxResponses,
          maxUsers: f.maxUsers,
        },
        afterCounts,
        actorId: actor.id,
      });
    });
  }

  let notified: EntryNotificationDelivery = { reached: 0, inApp: 0, discord: 0, email: 0 };
  if (
    input.notify !== false &&
    (result.entryEmails.length > 0 || result.entryStudentIds.length > 0 || result.linkedUserId)
  ) {
    notified = await notifyAddedFormEntryRecipients({
      form: result.form,
      emails: result.entryEmails,
      studentIds: result.entryStudentIds,
      userIds: result.linkedUserId ? [result.linkedUserId] : [],
      actorId: actor.id,
    });
  }

  await logAdmin(actor, "form.response.add", result.form.slug, `added entry (${result.who})`);
  revalidatePath("/", "layout");
  revalidatePath(`/forms/${result.form.slug}`);
  revalidatePath(`/forms/${result.form.slug}/responses`);
  revalidatePath("/forms");
  return { ok: true, responseId: result.responseId, linkedUser: result.linkedUser, notified };
}

export type AdminBulkImportInput = {
  formId: string;
  entries: Array<{
    respondentName?: string | null;
    respondentEmail?: string | null;
    answers: Record<string, unknown>;
  }>;
  skipDuplicateEmails?: boolean;
  /** Notify people in imported rows via email, plus in-app & Discord if linked to an Arena account (defaults to true). */
  notify?: boolean;
};

export type AdminBulkImportResult =
  | {
      ok: true;
      imported: number;
      linkedUsers: number;
      skippedDuplicates: number;
      skippedEmpty: number;
      notificationsQueued: number;
    }
  | { ok: false; error: string };

/** Bulk import form responses from CSV / spreadsheet paste (up to 500 rows per batch). */
export async function adminBulkImportFormResponsesAction(
  input: AdminBulkImportInput,
): Promise<AdminBulkImportResult> {
  const actor = await requireFormManager();
  const idParsed = uuid.safeParse(input?.formId);
  if (!idParsed.success) return { ok: false, error: "Invalid form ID." };

  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  const incoming = Array.isArray(input.entries) ? input.entries : [];
  if (incoming.length === 0) return { ok: false, error: "No rows to import." };
  if (incoming.length > MAX_BULK_IMPORT_ROWS) {
    return { ok: false, error: `Import up to ${MAX_BULK_IMPORT_ROWS} rows at a time.` };
  }

  const skipDupes = Boolean(input.skipDuplicateEmails);

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${idParsed.data}))`);

    const [formRow] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        status: forms.status,
        closesAt: forms.closesAt,
        maxResponses: forms.maxResponses,
        maxUsers: forms.maxUsers,
        allowUserCapOverflow: forms.allowUserCapOverflow,
        category: forms.category,
        confirmationMessage: forms.confirmationMessage,
        schema: forms.schema,
        createdBy: forms.createdBy,
      })
      .from(forms)
      .where(and(eq(forms.id, idParsed.data), isNull(forms.deletedAt)))
      .limit(1);
    if (!formRow) return { ok: false as const, error: "Form not found or is in Trash." };

    const beforeCounts = await queryFormCapacityCounts(tx, formRow.id, Boolean(formRow.schema?.reopenOnDecline));
    const beforeState = evaluateFormAcceptingState(formRow, beforeCounts);

    const prepared: Array<{
      respondentName: string | null;
      respondentEmail: string | null;
      studentId: string | null;
      answers: FormAnswers;
      partySize: number;
    }> = [];
    let skippedEmpty = 0;

    for (const item of incoming) {
      if (!item || typeof item !== "object") {
        skippedEmpty++;
        continue;
      }
      const rawAnswers = item.answers && typeof item.answers === "object" ? item.answers : {};
      const answers = sanitizeAdminEditedAnswers(formRow.schema, rawAnswers);
      const explicitEmail =
        typeof item.respondentEmail === "string"
          ? item.respondentEmail.trim().toLowerCase().slice(0, 160) || null
          : null;
      const validExplicitEmail = explicitEmail && isValidEmailAddress(explicitEmail) ? explicitEmail : null;
      const resolvedEmail = validExplicitEmail ?? extractRespondentEmail(formRow.schema, answers) ?? null;
      const cleanName =
        typeof item.respondentName === "string" ? item.respondentName.trim().slice(0, 120) || null : null;

      if (Object.keys(answers).length === 0 && !cleanName && !resolvedEmail) {
        skippedEmpty++;
        continue;
      }

      prepared.push({
        respondentName: cleanName,
        respondentEmail: resolvedEmail,
        studentId: extractStudentIdFromEmail(resolvedEmail),
        answers,
        partySize: computeResponsePartySize(formRow.schema, answers, formRow.category),
      });
    }

    if (prepared.length === 0) {
      return { ok: false as const, error: "None of the selected rows contained valid data to import." };
    }

    // Batch-lookup Arena users matching any candidate email or PSUT student ID in one query.
    const candidateEmails = new Set<string>();
    const candidateSids = new Set<string>();
    for (const p of prepared) {
      if (p.respondentEmail) candidateEmails.add(p.respondentEmail);
      if (p.studentId) candidateSids.add(p.studentId);
    }

    const userByEmail = new Map<string, { id: string; name: string; email: string }>();
    const userBySid = new Map<string, { id: string; name: string; email: string }>();
    const matchConds = [];
    if (candidateEmails.size > 0) matchConds.push(inArray(users.email, [...candidateEmails]));
    if (candidateSids.size > 0) matchConds.push(inArray(users.studentId, [...candidateSids]));

    if (matchConds.length > 0) {
      const matchedUsers = await tx
        .select({ id: users.id, name: users.name, email: users.email, studentId: users.studentId })
        .from(users)
        .where(and(eq(users.banned, false), or(...matchConds)!));
      for (const u of matchedUsers) {
        userByEmail.set(u.email.toLowerCase(), u);
        const sid = u.studentId ?? extractStudentIdFromEmail(u.email);
        if (sid) userBySid.set(sid, u);
      }
    }

    const existingEmails = new Set<string>();
    const existingUserIds = new Set<string>();
    if (skipDupes) {
      const existingRows = await tx
        .select({
          userId: formResponses.userId,
          respondentEmail: formResponses.respondentEmail,
          userEmail: users.email,
        })
        .from(formResponses)
        .leftJoin(users, eq(users.id, formResponses.userId))
        .where(eq(formResponses.formId, formRow.id));
      for (const r of existingRows) {
        if (r.userId) existingUserIds.add(r.userId);
        if (r.respondentEmail) existingEmails.add(r.respondentEmail.toLowerCase());
        if (r.userEmail) existingEmails.add(r.userEmail.toLowerCase());
      }
    }

    let skippedDuplicates = 0;
    let linkedUsers = 0;
    let addedPartySize = 0;
    const toInsert: Array<typeof formResponses.$inferInsert> = [];
    const importedEmails = new Set<string>();
    const importedStudentIds = new Set<string>();
    const importedUserIds = new Set<string>();
    const emailQIds = emailQuestionIds(formRow.schema);
    const sidQIds = studentIdQuestionIds(formRow.schema);

    for (const p of prepared) {
      const matchedUser =
        (p.respondentEmail ? userByEmail.get(p.respondentEmail) : undefined) ??
        (p.studentId ? userBySid.get(p.studentId) : undefined) ??
        null;

      const finalEmail = p.respondentEmail ?? matchedUser?.email.toLowerCase() ?? null;
      if (skipDupes) {
        const isDupe =
          (matchedUser && existingUserIds.has(matchedUser.id)) ||
          (finalEmail && existingEmails.has(finalEmail));
        if (isDupe) {
          skippedDuplicates++;
          continue;
        }
        if (matchedUser) existingUserIds.add(matchedUser.id);
        if (finalEmail) existingEmails.add(finalEmail);
      }

      if (matchedUser) {
        linkedUsers++;
        importedUserIds.add(matchedUser.id);
      }
      addedPartySize += p.partySize;
      for (const e of extractEntryEmails(formRow.schema, p.answers, [finalEmail, matchedUser?.email], emailQIds)) {
        importedEmails.add(e);
      }
      for (const sid of extractEntryStudentIds(formRow.schema, p.answers, sidQIds)) {
        importedStudentIds.add(sid);
      }
      toInsert.push({
        formId: formRow.id,
        userId: matchedUser?.id ?? null,
        respondentName: p.respondentName ?? matchedUser?.name ?? null,
        respondentEmail: finalEmail,
        answers: p.answers,
        partySize: p.partySize,
      });
    }

    if (toInsert.length > 0) {
      await tx.insert(formResponses).values(toInsert);
    }

    const afterCounts = {
      responseCount: beforeCounts.responseCount + toInsert.length,
      userCount: beforeCounts.userCount + addedPartySize,
    };
    const afterState = evaluateFormAcceptingState(formRow, afterCounts);
    const transition = toInsert.length > 0 ? detectCapacityTransition(beforeState, afterState) : null;

    return {
      ok: true as const,
      form: formRow,
      transition,
      afterCounts,
      imported: toInsert.length,
      linkedUsers,
      skippedDuplicates,
      skippedEmpty,
      entryEmails: [...importedEmails],
      entryStudentIds: [...importedStudentIds],
      linkedUserIds: [...importedUserIds],
    };
  });

  if (!result.ok) return result;

  if (result.transition) {
    const f = result.form;
    const transition = result.transition;
    const afterCounts = result.afterCounts;
    after(async () => {
      await notifyFormCapacityTransition({
        transition,
        trigger: "submission",
        form: {
          id: f.id,
          slug: f.slug,
          title: f.title,
          createdBy: f.createdBy,
          maxResponses: f.maxResponses,
          maxUsers: f.maxUsers,
        },
        afterCounts,
        actorId: actor.id,
      });
    });
  }

  const hasTargets =
    result.entryEmails.length > 0 || result.entryStudentIds.length > 0 || result.linkedUserIds.length > 0;
  const shouldNotify = input.notify !== false && hasTargets;
  if (shouldNotify) {
    const f = result.form;
    const emails = result.entryEmails;
    const studentIds = result.entryStudentIds;
    const userIds = result.linkedUserIds;
    after(async () => {
      await notifyAddedFormEntryRecipients({
        form: f,
        emails,
        studentIds,
        userIds,
        actorId: actor.id,
      });
    });
  }

  // Approximate unique recipients queued: count distinct emails plus any extra student IDs not already represented by an email.
  const emailSids = new Set(
    result.entryEmails.map((e) => extractStudentIdFromEmail(e)).filter((s): s is string => Boolean(s)),
  );
  const extraSidCount = result.entryStudentIds.filter((s) => !emailSids.has(s)).length;
  const notificationsQueued = shouldNotify
    ? Math.max(result.entryEmails.length + extraSidCount, result.linkedUserIds.length)
    : 0;

  await logAdmin(
    actor,
    "form.response.bulk_import",
    result.form.slug,
    `imported ${result.imported} entr${result.imported === 1 ? "y" : "ies"} (${result.linkedUsers} linked, ${result.skippedDuplicates} dupes skipped)`,
  );
  revalidatePath("/", "layout");
  revalidatePath(`/forms/${result.form.slug}`);
  revalidatePath(`/forms/${result.form.slug}/responses`);
  revalidatePath("/forms");
  return {
    ok: true,
    imported: result.imported,
    linkedUsers: result.linkedUsers,
    skippedDuplicates: result.skippedDuplicates,
    skippedEmpty: result.skippedEmpty,
    notificationsQueued,
  };
}

export type AdminBulkDeleteResult = { ok: true; deleted: number } | { ok: false; error: string };

/** Bulk delete selected form responses for a form (scoped strictly to formId; skips locked team members). */
export async function adminBulkDeleteResponsesAction(input: {
  formId: string;
  responseIds: string[];
}): Promise<AdminBulkDeleteResult> {
  const actor = await requireFormManager();
  const formIdParsed = uuid.safeParse(input?.formId);
  if (!formIdParsed.success) return { ok: false, error: "Invalid form ID." };

  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  const uniqueIds = Array.from(
    new Set((input.responseIds ?? []).filter((id) => uuid.safeParse(id).success)),
  );
  if (uniqueIds.length === 0) return { ok: false, error: "Select at least one entry to delete." };
  if (uniqueIds.length > MAX_BULK_IMPORT_ROWS) {
    return { ok: false, error: `Select up to ${MAX_BULK_IMPORT_ROWS} entries at a time.` };
  }

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${formIdParsed.data}))`);

    const [formRow] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        status: forms.status,
        closesAt: forms.closesAt,
        maxResponses: forms.maxResponses,
        maxUsers: forms.maxUsers,
        allowUserCapOverflow: forms.allowUserCapOverflow,
        schema: forms.schema,
        createdBy: forms.createdBy,
      })
      .from(forms)
      .where(and(eq(forms.id, formIdParsed.data), isNull(forms.deletedAt)))
      .limit(1);
    if (!formRow) return { ok: false as const, error: "Form not found or is in Trash." };

    const reopenOnDecline = Boolean(formRow.schema?.reopenOnDecline);
    const [beforeCounts, lockedMembers, targetRows] = await Promise.all([
      queryFormCapacityCounts(tx, formRow.id, reopenOnDecline),
      tx
        .select({ userId: formTeamMembers.userId })
        .from(formTeamMembers)
        .where(eq(formTeamMembers.formId, formRow.id)),
      tx
        .select({ id: formResponses.id, userId: formResponses.userId })
        .from(formResponses)
        .where(and(eq(formResponses.formId, formRow.id), inArray(formResponses.id, uniqueIds))),
    ]);

    const lockedUserIds = new Set(lockedMembers.map((m) => m.userId));
    const scopedIds = targetRows
      .filter((r) => !(r.userId && lockedUserIds.has(r.userId)))
      .map((r) => r.id);

    if (scopedIds.length === 0) {
      if (targetRows.length > 0) {
        return { ok: false as const, error: "Selected entries belong to locked teams and must be managed in Connect & Teams." };
      }
      return {
        ok: true as const,
        form: formRow,
        deleted: 0,
        transition: null,
        afterCounts: beforeCounts,
        affectedContests: [] as string[],
      };
    }

    const beforeState = evaluateFormAcceptingState(formRow, beforeCounts);

    const linkedTeams = await tx
      .select({ id: icpcTeams.id, contestSlug: icpcContests.slug })
      .from(icpcTeams)
      .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
      .where(and(inArray(icpcTeams.sourceResponseId, scopedIds), inArray(icpcContests.status, ["draft", "scheduled"])));
    if (linkedTeams.length > 0) {
      await tx.delete(icpcTeams).where(inArray(icpcTeams.id, linkedTeams.map((t) => t.id)));
    }

    const deletedRows = await tx
      .delete(formResponses)
      .where(and(eq(formResponses.formId, formRow.id), inArray(formResponses.id, scopedIds)))
      .returning({ id: formResponses.id, partySize: formResponses.partySize });

    const afterCounts = await queryFormCapacityCounts(tx, formRow.id, reopenOnDecline);
    const afterState = evaluateFormAcceptingState(formRow, afterCounts);
    const transition = detectCapacityTransition(beforeState, afterState);

    return {
      ok: true as const,
      form: formRow,
      deleted: deletedRows.length,
      transition,
      afterCounts,
      affectedContests: [...new Set(linkedTeams.map((t) => t.contestSlug))],
    };
  });

  if (!result.ok) return result;

  if (result.transition) {
    const f = result.form;
    const transition = result.transition;
    const afterCounts = result.afterCounts;
    after(async () => {
      await notifyFormCapacityTransition({
        transition,
        trigger: "delete_manager",
        form: {
          id: f.id,
          slug: f.slug,
          title: f.title,
          createdBy: f.createdBy,
          maxResponses: f.maxResponses,
          maxUsers: f.maxUsers,
        },
        afterCounts,
        actorId: actor.id,
      });
    });
  }

  if (result.deleted > 0) {
    await logAdmin(actor, "form.response.bulk_delete", result.form.slug, `deleted ${result.deleted} response(s)`);
    revalidatePath("/", "layout");
    revalidatePath(`/forms/${result.form.slug}`);
    revalidatePath(`/forms/${result.form.slug}/responses`);
    revalidatePath("/forms");
    for (const cSlug of result.affectedContests) {
      revalidatePath(`/icpc/${cSlug}/admin`, "layout");
      revalidatePath(`/icpc/${cSlug}/print`);
    }
  }

  return { ok: true, deleted: result.deleted };
}

export type AdminBulkEditResult = { ok: true; updated: number } | { ok: false; error: string };

/** Bulk update or clear a single question's answer across multiple selected form entries (batched UPDATE). */
export async function adminBulkEditResponsesAction(input: {
  formId: string;
  responseIds: string[];
  questionId: string;
  mode: "set" | "clear";
  value?: unknown;
}): Promise<AdminBulkEditResult> {
  const actor = await requireFormManager();
  const formIdParsed = uuid.safeParse(input?.formId);
  if (!formIdParsed.success) return { ok: false, error: "Invalid form ID." };

  if (input.mode !== "set" && input.mode !== "clear") {
    return { ok: false, error: "Invalid edit mode." };
  }

  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  const uniqueIds = Array.from(
    new Set((input.responseIds ?? []).filter((id) => uuid.safeParse(id).success)),
  );
  if (uniqueIds.length === 0) return { ok: false, error: "Select at least one entry to edit." };
  if (uniqueIds.length > MAX_BULK_IMPORT_ROWS) {
    return { ok: false, error: `Select up to ${MAX_BULK_IMPORT_ROWS} entries at a time.` };
  }

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${formIdParsed.data}))`);

    const [formRow] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        category: forms.category,
        schema: forms.schema,
      })
      .from(forms)
      .where(and(eq(forms.id, formIdParsed.data), isNull(forms.deletedAt)))
      .limit(1);
    if (!formRow) return { ok: false as const, error: "Form not found or is in Trash." };

    const targetQuestion = allQuestions(formRow.schema).find((q) => q.id === input.questionId);
    if (!targetQuestion) return { ok: false as const, error: "Selected question does not exist on this form." };

    // Validate coerced value upfront so an invalid "set" value never silently clears existing answers.
    if (input.mode === "set") {
      const probed = sanitizeAdminEditedAnswers(formRow.schema, { [targetQuestion.id]: input.value });
      if (probed[targetQuestion.id] === undefined) {
        return { ok: false as const, error: `Enter a valid value for "${targetQuestion.label}".` };
      }
    }

    const [lockedMembers, rows] = await Promise.all([
      tx
        .select({ userId: formTeamMembers.userId })
        .from(formTeamMembers)
        .where(eq(formTeamMembers.formId, formRow.id)),
      tx
        .select({ id: formResponses.id, userId: formResponses.userId, answers: formResponses.answers })
        .from(formResponses)
        .where(and(eq(formResponses.formId, formRow.id), inArray(formResponses.id, uniqueIds))),
    ]);

    const lockedUserIds = new Set(lockedMembers.map((m) => m.userId));
    const editableRows = rows.filter((r) => !(r.userId && lockedUserIds.has(r.userId)));

    if (editableRows.length === 0) {
      if (rows.length > 0) {
        return { ok: false as const, error: "Selected entries belong to locked teams and must be managed in Connect & Teams." };
      }
      return { ok: true as const, slug: formRow.slug, updated: 0, questionLabel: targetQuestion.label };
    }

    const valueTuples = editableRows.map((row) => {
      const nextRaw: Record<string, unknown> = { ...row.answers };
      if (input.mode === "clear") {
        delete nextRaw[targetQuestion.id];
      } else {
        nextRaw[targetQuestion.id] = input.value;
      }
      const sanitized = sanitizeAdminEditedAnswers(formRow.schema, nextRaw, row.answers);
      const partySize = computeResponsePartySize(formRow.schema, sanitized, formRow.category);
      return sql`(${row.id}::uuid, ${JSON.stringify(sanitized)}::jsonb, ${partySize}::int)`;
    });

    await tx.execute(sql`
      update form_responses as fr
      set answers = v.answers, party_size = v.party_size
      from (values ${sql.join(valueTuples, sql`, `)}) as v(id, answers, party_size)
      where fr.id = v.id and fr.form_id = ${formRow.id}::uuid
    `);

    return {
      ok: true as const,
      slug: formRow.slug,
      updated: editableRows.length,
      questionLabel: targetQuestion.label,
    };
  });

  if (!result.ok) return result;

  if (result.updated > 0) {
    await logAdmin(
      actor,
      "form.response.bulk_edit",
      result.slug,
      `${input.mode === "clear" ? "cleared" : "updated"} "${result.questionLabel}" on ${result.updated} response(s)`,
    );
    revalidatePath(`/forms/${result.slug}`);
    revalidatePath(`/forms/${result.slug}/responses`);
    revalidatePath("/forms");
  }

  return { ok: true, updated: result.updated };
}

/** Allow any signed-in user to delete their own submission on an active form. */
export async function deleteOwnResponseAction(formData: FormData) {
  const user = await requireUser();
  const responseId = uuid.parse(formData.get("responseId"));

  const removed = await db.transaction(async (tx) => {
    const [target] = await tx
      .select({ id: formResponses.id, formId: formResponses.formId })
      .from(formResponses)
      .where(and(eq(formResponses.id, responseId), eq(formResponses.userId, user.id)))
      .limit(1);

    if (!target) return null;

    // Serialize with formTeamFromConnectAction / submitFormResponseAction on this form.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${target.formId}))`);

    const [formRow] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        status: forms.status,
        closesAt: forms.closesAt,
        maxResponses: forms.maxResponses,
        maxUsers: forms.maxUsers,
        allowUserCapOverflow: forms.allowUserCapOverflow,
        schema: forms.schema,
        createdBy: forms.createdBy,
      })
      .from(forms)
      .where(and(eq(forms.id, target.formId), isNull(forms.deletedAt)))
      .limit(1);
    if (!formRow) return null;

    const [assignedLock] = await tx
      .select({ id: formTeamMembers.id })
      .from(formTeamMembers)
      .where(and(eq(formTeamMembers.formId, target.formId), eq(formTeamMembers.userId, user.id)))
      .limit(1);
    if (assignedLock) return null;

    const reopenOnDecline = Boolean(formRow.schema?.reopenOnDecline);
    const beforeCounts = await queryFormCapacityCounts(tx, target.formId, reopenOnDecline);
    const beforeState = evaluateFormAcceptingState(formRow, beforeCounts);

    const linkedTeams = await tx
      .select({ id: icpcTeams.id, contestSlug: icpcContests.slug })
      .from(icpcTeams)
      .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
      .where(and(eq(icpcTeams.sourceResponseId, target.id), inArray(icpcContests.status, ["draft", "scheduled"])));
    if (linkedTeams.length > 0) {
      await tx.delete(icpcTeams).where(inArray(icpcTeams.id, linkedTeams.map((t) => t.id)));
    }

    const [deletedRow] = await tx
      .delete(formResponses)
      .where(and(eq(formResponses.id, target.id), eq(formResponses.userId, user.id)))
      .returning({ id: formResponses.id, partySize: formResponses.partySize });
    if (!deletedRow) return null;

    const afterCounts = await queryFormCapacityCounts(tx, target.formId, reopenOnDecline);
    const afterState = evaluateFormAcceptingState(formRow, afterCounts);
    const transition = detectCapacityTransition(beforeState, afterState);

    const [{ remaining }] = await tx
      .select({ remaining: count() })
      .from(formResponses)
      .where(and(eq(formResponses.formId, target.formId), eq(formResponses.userId, user.id)));

    if (remaining === 0) {
      const now = new Date();
      const totalQ = allQuestions(formRow.schema).length;
      await tx
        .insert(formEngagements)
        .values({
          formId: target.formId,
          userId: user.id,
          stage: "deleted",
          answeredCount: 0,
          totalQuestions: totalQ,
          draftAnswers: null,
          openedAt: now,
          lastActiveAt: now,
        })
        .onConflictDoUpdate({
          target: [formEngagements.formId, formEngagements.userId],
          set: {
            stage: "deleted",
            answeredCount: 0,
            totalQuestions: totalQ,
            draftAnswers: null,
            lastActiveAt: now,
          },
        });
    }

    return {
      form: formRow,
      transition,
      afterCounts,
      affectedContests: [...new Set(linkedTeams.map((t) => t.contestSlug))],
    };
  });

  if (removed) {
    if (removed.transition) {
      const { transition, form: f, afterCounts } = removed;
      after(async () => {
        await notifyFormCapacityTransition({
          transition,
          trigger: "delete_own",
          form: {
            id: f.id,
            slug: f.slug,
            title: f.title,
            createdBy: f.createdBy,
            maxResponses: f.maxResponses,
            maxUsers: f.maxUsers,
          },
          afterCounts,
          actorId: user.id,
        });
      });
    }
    revalidatePath("/", "layout");
    revalidatePath("/forms");
    revalidatePath(`/forms/${removed.form.slug}`);
    revalidatePath(`/forms/${removed.form.slug}/responses`);
    for (const cSlug of removed.affectedContests) {
      revalidatePath(`/icpc/${cSlug}/admin`, "layout");
      revalidatePath(`/icpc/${cSlug}/print`);
    }
  }
}

// ---------------------------------------------------------------------------
// Reusable Club Form Templates
// ---------------------------------------------------------------------------

const saveTemplateSchema = z.object({
  name: z.string().trim().min(1, "Give the template a name.").max(100),
  blurb: z.string().trim().max(240).optional(),
  category: z.enum(categoryValues),
  access: z.enum(FORM_ACCESS),
  title: z.string().trim().min(1, "Give the form a title before saving as a template.").max(140),
  description: z.string().trim().max(4000).optional(),
  confirmationMessage: z.string().trim().max(2000).optional(),
  schema: formSchemaValidator,
});

export type SaveTemplateInput = {
  name: string;
  blurb?: string;
  category: FormCategory;
  access: FormAccess;
  title: string;
  description?: string;
  confirmationMessage?: string;
  schema: FormSchema;
};

export async function saveFormTemplateAction(
  input: SaveTemplateInput,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const actor = await requireFormManager();
  const parsed = saveTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check your template fields." };
  }
  const d = parsed.data;
  const issues = detectFlowIssues(d.schema.sections);
  if (issues.length > 0) return { ok: false, error: issues[0] };

  const [created] = await db
    .insert(formTemplates)
    .values({
      name: d.name,
      blurb: d.blurb || null,
      category: d.category,
      access: d.access,
      title: d.title,
      description: d.description || null,
      confirmationMessage: d.confirmationMessage || null,
      schema: d.schema,
      createdBy: actor.id,
    })
    .returning({ id: formTemplates.id });

  await logAdmin(actor, "form.template.create", created.id, d.name);
  revalidatePath("/forms");
  revalidatePath("/forms/new");
  return { ok: true, id: created.id };
}

export async function saveExistingFormAsTemplateAction(formData: FormData) {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return;
  const id = uuid.parse(formData.get("id"));
  const [form] = await db.select().from(forms).where(and(eq(forms.id, id), isNull(forms.deletedAt)));
  if (!form) return;
  const name = `${form.title} Template`.slice(0, 100);
  const [created] = await db
    .insert(formTemplates)
    .values({
      name,
      blurb: form.description ? form.description.split("\n")[0].slice(0, 160) : null,
      category: form.category,
      access: form.access,
      title: form.title,
      description: form.description,
      confirmationMessage: form.confirmationMessage,
      schema: form.schema,
      createdBy: actor.id,
    })
    .returning({ id: formTemplates.id });
  await logAdmin(actor, "form.template.create", created.id, `from ${form.slug}`);
  revalidatePath("/forms");
  revalidatePath("/forms/new");
}

export async function deleteFormTemplateAction(formData: FormData) {
  const actor = await requireFormManager();
  const fg = await guardFeatureWrite("forms");
  if (!fg.ok) return;
  const id = uuid.parse(formData.get("id"));
  const [removed] = await db
    .delete(formTemplates)
    .where(eq(formTemplates.id, id))
    .returning({ id: formTemplates.id, name: formTemplates.name });
  if (removed) {
    await logAdmin(actor, "form.template.delete", removed.id, removed.name);
    revalidatePath("/forms");
    revalidatePath("/forms/new");
  }
}

const saveBlockTemplateSchema = z.object({
  name: z.string().trim().min(1, "Give the block template a name.").max(100),
  blurb: z.string().trim().max(240).optional(),
  title: z.string().trim().max(160),
  description: z.string().trim().max(600).optional(),
  questions: z.array(questionSchema).min(1, "A block needs at least one field to save as a template.").max(30),
});

export type SaveBlockTemplateResult =
  | { ok: true; template: FormBlockTemplate }
  | { ok: false; error: string };

export async function saveFormBlockTemplateAction(input: {
  name: string;
  blurb?: string;
  title: string;
  description?: string;
  questions: FormBlockTemplateQuestion[];
}): Promise<SaveBlockTemplateResult> {
  const actor = await requireFormManager();
  const withDummyIds = input.questions.map((q, idx) => ({ ...q, id: `bt_${idx}` }));
  const parsed = saveBlockTemplateSchema.safeParse({ ...input, questions: withDummyIds });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check block fields and try again." };
  }
  const d = parsed.data;
  const cleanQuestions: FormBlockTemplateQuestion[] = d.questions.map((q) => {
    const { id: _id, blockId: _blockId, visibilityRule: _vis, ...rest } = q;
    void _id;
    void _blockId;
    void _vis;
    return rest;
  });

  const [created] = await db
    .insert(formBlockTemplates)
    .values({
      name: d.name,
      blurb: d.blurb || `${cleanQuestions.length} field${cleanQuestions.length === 1 ? "" : "s"}`,
      title: d.title || d.name,
      description: d.description || null,
      questions: cleanQuestions,
      createdBy: actor.id,
    })
    .returning();

  await logAdmin(actor, "form.block_template.create", created.id, created.name);
  revalidatePath("/forms/new");
  return {
    ok: true,
    template: {
      id: created.id,
      name: created.name,
      blurb: created.blurb ?? `${cleanQuestions.length} field${cleanQuestions.length === 1 ? "" : "s"}`,
      title: created.title,
      description: created.description ?? undefined,
      questions: created.questions,
      isCustom: true,
    },
  };
}

export async function deleteFormBlockTemplateAction(id: string): Promise<{ ok: boolean }> {
  const actor = await requireFormManager();
  const parsed = uuid.safeParse(id);
  if (!parsed.success) return { ok: false };
  const [removed] = await db
    .delete(formBlockTemplates)
    .where(eq(formBlockTemplates.id, parsed.data))
    .returning({ id: formBlockTemplates.id, name: formBlockTemplates.name });
  if (removed) {
    await logAdmin(actor, "form.block_template.delete", removed.id, removed.name);
    revalidatePath("/forms/new");
  }
  return { ok: Boolean(removed) };
}

// ---------------------------------------------------------------------------
// Student / Public form submission
// ---------------------------------------------------------------------------

export type SubmitFormResult =
  | { ok: true; confirmationMessage: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string>; firstErrorSectionId?: string | null };

export async function submitFormResponseAction(
  slug: string,
  rawAnswers: Record<string, unknown>,
  editingResponseId?: string | null,
  guestEmail?: string | null,
): Promise<SubmitFormResult> {
  const [form] = await db.select().from(forms).where(and(eq(forms.slug, slug), isNull(forms.deletedAt)));
  if (!form) return { ok: false, error: "This form could not be found." };

  const user = await currentUser();
  if (form.access === "signed_in" && !user) {
    return { ok: false, error: "Please sign in with your PSUT Google account to submit this form." };
  }

  const trimmedGuestEmail = typeof guestEmail === "string" ? guestEmail.trim() : "";
  if (!user) {
    const hasEmailQuestion = allQuestions(form.schema).some((q) => q.type === "email");
    if (!hasEmailQuestion && !trimmedGuestEmail) {
      return { ok: false, error: "Please enter your email address." };
    }
    if (trimmedGuestEmail && !isValidEmailAddress(trimmedGuestEmail)) {
      return { ok: false, error: "Enter a valid email address." };
    }
  }

  const isEdit = Boolean(editingResponseId);
  if (editingResponseId && !uuid.safeParse(editingResponseId).success) {
    return { ok: false, error: "Invalid response ID." };
  }
  if (isEdit && (!user || form.schema.allowEdit === false)) {
    return { ok: false, error: "Editing responses is not enabled for this form." };
  }

  const effectiveRawAnswers: Record<string, unknown> = { ...rawAnswers };
  if (form.schema.teamFinder?.enabled) {
    const policy = resolveTeamPolicy(form.schema.teamFinder);
    const derivedTf = deriveTeamFinderStatusFromMode(effectiveRawAnswers.q_mode);
    if (derivedTf === "solo" && !policy.soloAllowedToCompete && !policy.allowSoloSearch) {
      return {
        ok: false,
        error: "Solo registration is not allowed for this contest.",
        fieldErrors: { q_mode: "Solo registration is not allowed for this contest." },
      };
    }
    if (derivedTf === "need_1" && !policy.pairAllowedToCompete && !policy.allowPairSearch) {
      return {
        ok: false,
        error: "2-member registration is not allowed for this contest.",
        fieldErrors: { q_mode: "2-member registration is not allowed for this contest." },
      };
    }
    if (derivedTf === "full" && !policy.trioAllowedToCompete) {
      return {
        ok: false,
        error: "3-member team registration is not allowed for this contest.",
        fieldErrors: { q_mode: "3-member team registration is not allowed for this contest." },
      };
    }
    if (derivedTf === "full") {
      effectiveRawAnswers[TEAM_FINDER_STATUS_KEY] = "full";
      delete effectiveRawAnswers[TEAM_FINDER_NOTE_KEY];
    } else if (derivedTf === "solo") {
      if (!policy.soloAllowedToCompete) {
        effectiveRawAnswers[TEAM_FINDER_STATUS_KEY] = "solo";
      } else if (!policy.allowSoloSearch) {
        effectiveRawAnswers[TEAM_FINDER_STATUS_KEY] = "full";
        delete effectiveRawAnswers[TEAM_FINDER_NOTE_KEY];
      }
    } else if (derivedTf === "need_1") {
      if (!policy.pairAllowedToCompete) {
        effectiveRawAnswers[TEAM_FINDER_STATUS_KEY] = "need_1";
      } else if (!policy.allowPairSearch) {
        effectiveRawAnswers[TEAM_FINDER_STATUS_KEY] = "full";
        delete effectiveRawAnswers[TEAM_FINDER_NOTE_KEY];
      }
    }
  }

  const validated = validateSubmission(form.schema, effectiveRawAnswers);
  if (!validated.ok) {
    return {
      ok: false,
      error: "Please fix the highlighted fields before submitting.",
      fieldErrors: validated.errors,
      firstErrorSectionId: validated.firstErrorSectionId,
    };
  }

  const allFormQuestions = allQuestions(form.schema);
  const uniqueQuestions = allFormQuestions.filter(
    (q) => q.uniqueAcrossResponses && validated.answers[q.id] !== undefined,
  );
  // All digit-based unique fields on THIS form (e.g. Your Student ID, Member 2 Student ID, Member 3 Student ID)
  // share one per-form uniqueness pool so a teammate cannot register the same student twice.
  const sharedDigitUniqueIds = allFormQuestions
    .filter((q) => q.uniqueAcrossResponses && q.digitsOnly)
    .map((q) => q.id);

  // Check for duplicate Student IDs within the same submission (e.g. entering yourself as Member 2).
  if (sharedDigitUniqueIds.length > 1) {
    const seenInSubmission = new Map<string, string>();
    const selfDups: Record<string, string> = {};
    for (const q of uniqueQuestions) {
      if (!q.digitsOnly) continue;
      const val = String(validated.answers[q.id]).trim().toLowerCase();
      if (!val) continue;
      if (seenInSubmission.has(val)) {
        selfDups[q.id] = "This value is already entered in another field above.";
      } else {
        seenInSubmission.set(val, q.id);
      }
    }
    if (Object.keys(selfDups).length > 0) {
      return {
        ok: false,
        error: "Duplicate student IDs found within your submission.",
        fieldErrors: selfDups,
      };
    }
  }

  const incomingPartySize = computeResponsePartySize(form.schema, validated.answers, form.category);

  const txResult = await db.transaction(async (tx) => {
    // Serialize concurrent submissions to this form so maxResponses, maxUsers, allowMultiple, and unique fields are race-free.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${form.id}))`);

    let isLockedFirstSubmit = false;
    let lockedTeammateUserIds = new Set<string>();
    if (user) {
      const [assignedLock] = await tx
        .select({ id: formTeamMembers.id, teamId: formTeamMembers.teamId })
        .from(formTeamMembers)
        .where(and(eq(formTeamMembers.formId, form.id), eq(formTeamMembers.userId, user.id)))
        .limit(1);
      if (assignedLock) {
        const mates = await tx
          .select({ userId: formTeamMembers.userId })
          .from(formTeamMembers)
          .where(eq(formTeamMembers.teamId, assignedLock.teamId));
        lockedTeammateUserIds = new Set(mates.map((m) => m.userId));

        if (!isEdit) {
          const [existingResp] = await tx
            .select({ id: formResponses.id })
            .from(formResponses)
            .where(and(eq(formResponses.formId, form.id), eq(formResponses.userId, user.id)))
            .limit(1);
          if (existingResp) {
            return {
              ok: false as const,
              error: "You have been assigned to an official team by the committee. You can edit your existing response, or contact an organizer for team changes.",
            };
          }
          isLockedFirstSubmit = true;
        }
      }
    }

    let ownedForEdit: {
      id: string;
      partySize: number;
      attendanceStatus: AttendanceStatus | null;
      attendanceDeclineScope: AttendanceDeclineScope | null;
    } | null = null;
    if (isEdit && editingResponseId && user) {
      const [owned] = await tx
        .select({
          id: formResponses.id,
          partySize: formResponses.partySize,
          attendanceStatus: formResponses.attendanceStatus,
          attendanceDeclineScope: formResponses.attendanceDeclineScope,
        })
        .from(formResponses)
        .where(
          and(
            eq(formResponses.id, editingResponseId),
            eq(formResponses.formId, form.id),
            eq(formResponses.userId, user.id),
          ),
        )
        .limit(1);
      if (!owned) {
        return { ok: false as const, error: "Could not find your previous response to edit." };
      }
      ownedForEdit = owned;
    }

    const [freshForm] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        status: forms.status,
        closesAt: forms.closesAt,
        maxResponses: forms.maxResponses,
        maxUsers: forms.maxUsers,
        allowUserCapOverflow: forms.allowUserCapOverflow,
        schema: forms.schema,
        createdBy: forms.createdBy,
      })
      .from(forms)
      .where(and(eq(forms.id, form.id), isNull(forms.deletedAt)))
      .limit(1);
    if (!freshForm) {
      return { ok: false as const, error: "This form is no longer available." };
    }

    const reopenOnDecline = Boolean(freshForm.schema?.reopenOnDecline);
    const beforeCounts = await queryFormCapacityCounts(tx, form.id, reopenOnDecline);
    const beforeState = evaluateFormAcceptingState(freshForm, beforeCounts);

    const effectiveIncomingPartySize =
      reopenOnDecline && ownedForEdit
        ? effectiveAttendancePartySize(incomingPartySize, ownedForEdit.attendanceStatus, ownedForEdit.attendanceDeclineScope)
        : incomingPartySize;
    const effectiveOldPartySize =
      reopenOnDecline && ownedForEdit
        ? effectiveAttendancePartySize(ownedForEdit.partySize, ownedForEdit.attendanceStatus, ownedForEdit.attendanceDeclineScope)
        : (ownedForEdit?.partySize ?? 0);

    const capCheck = checkSubmissionCapacity(freshForm, beforeCounts, {
      incomingPartySize: effectiveIncomingPartySize,
      isEdit: Boolean(ownedForEdit),
      oldPartySize: effectiveOldPartySize,
      isLockedFirstSubmit,
    });
    if (!capCheck.ok) {
      return { ok: false as const, error: capCheck.error };
    }

    if (uniqueQuestions.length > 0) {
      // Strictly scoped to THIS form (eq(formResponses.formId, form.id)) — never searches other events/forms.
      const others = await tx
        .select({
          id: formResponses.id,
          userId: formResponses.userId,
          respondentName: formResponses.respondentName,
          answers: formResponses.answers,
        })
        .from(formResponses)
        .where(eq(formResponses.formId, form.id));
      const dupErrors: Record<string, string> = {};
      for (const q of uniqueQuestions) {
        const mine = String(validated.answers[q.id]).trim().toLowerCase();
        if (!mine) continue;
        const fieldsToCheck = q.digitsOnly && sharedDigitUniqueIds.length > 1 ? sharedDigitUniqueIds : [q.id];
        const clash = others.find(
          (row) =>
            row.id !== editingResponseId &&
            !(row.userId && lockedTeammateUserIds.has(row.userId)) &&
            fieldsToCheck.some((fid) => String(row.answers[fid] ?? "").trim().toLowerCase() === mine),
        );
        if (clash) {
          const byName =
            clash.respondentName || (typeof clash.answers.q_name === "string" ? clash.answers.q_name : null);
          dupErrors[q.id] =
            q.digitsOnly && byName
              ? `This ${q.label.toLowerCase()} is already registered in this form (by ${byName}).`
              : `This ${q.label.toLowerCase()} has already been submitted for this form.`;
        }
      }
      if (Object.keys(dupErrors).length > 0) {
        return {
          ok: false as const,
          error: "One or more fields are already registered in this form.",
          fieldErrors: dupErrors,
        };
      }
    }

    if (ownedForEdit) {
      await tx
        .update(formResponses)
        .set({ answers: validated.answers, partySize: incomingPartySize, submittedAt: new Date() })
        .where(eq(formResponses.id, ownedForEdit.id));
    } else {
      if (user && !form.allowMultiple) {
        const [existing] = await tx
          .select({ id: formResponses.id })
          .from(formResponses)
          .where(and(eq(formResponses.formId, form.id), eq(formResponses.userId, user.id)))
          .limit(1);
        if (existing) {
          return { ok: false as const, error: "You have already submitted this form." };
        }
      }

      const respondentEmail = user?.email ?? extractRespondentEmail(form.schema, validated.answers, trimmedGuestEmail || null);
      await tx.insert(formResponses).values({
        formId: form.id,
        userId: user?.id ?? null,
        respondentName: user?.name ?? null,
        respondentEmail,
        answers: validated.answers,
        partySize: incomingPartySize,
      });
    }

    const afterCounts = await queryFormCapacityCounts(tx, form.id, reopenOnDecline);
    const afterState = evaluateFormAcceptingState(freshForm, afterCounts);
    const transition = detectCapacityTransition(beforeState, afterState);

    if (user) {
      const now = new Date();
      const totalQ = allQuestions(freshForm.schema).length;
      const nextStage = isEdit ? "edited" : "submitted";
      await tx
        .insert(formEngagements)
        .values({
          formId: form.id,
          userId: user.id,
          stage: nextStage,
          answeredCount: Object.keys(validated.answers).length,
          totalQuestions: totalQ,
          draftAnswers: null,
          openedAt: now,
          lastActiveAt: now,
        })
        .onConflictDoUpdate({
          target: [formEngagements.formId, formEngagements.userId],
          set: {
            stage: nextStage,
            answeredCount: Object.keys(validated.answers).length,
            totalQuestions: totalQ,
            draftAnswers: null,
            lastActiveAt: now,
          },
        });
    }
    return {
      ok: true as const,
      transition,
      afterCounts,
      fullBy: !afterState.open && afterState.reason === "full" ? afterState.fullBy : undefined,
      freshForm,
    };
  });

  if (!txResult.ok) return txResult;

  if (txResult.transition) {
    const { transition, afterCounts, fullBy, freshForm } = txResult;
    after(async () => {
      await notifyFormCapacityTransition({
        transition,
        trigger: isEdit ? "edit" : "submission",
        form: {
          id: freshForm.id,
          slug: freshForm.slug,
          title: freshForm.title,
          createdBy: freshForm.createdBy,
          maxResponses: freshForm.maxResponses,
          maxUsers: freshForm.maxUsers,
        },
        afterCounts,
        fullBy,
        actorId: user?.id ?? null,
      });
    });
  }

  if (!isEdit && user) {
    trackServer(
      user.id,
      "form_submitted",
      {
        form_slug: form.slug,
        category: form.category,
        signed_in: true,
        has_team_finder: Boolean(form.schema.teamFinder?.enabled),
      },
      { isTestAccount: Boolean(user.testExpiresAt) },
    );
  }

  if (user) {
    invalidateUserUpcomingBannerCache(user.id);
  }
  if (txResult.transition) {
    bumpIcpcCacheGen();
  }

  after(async () => {
    await syncFormSubmissionToLinkedIcpcContests(form.id);
  });

  revalidatePath("/", "layout");
  revalidatePath("/forms");
  revalidatePath(`/forms/${form.slug}`);
  revalidatePath(`/forms/${form.slug}/responses`);
  revalidatePath("/icpc");

  return {
    ok: true,
    confirmationMessage: isEdit
      ? "Your response has been updated!"
      : form.confirmationMessage?.trim() || "Thanks! Your response has been recorded.",
  };
}

// ---------------------------------------------------------------------------
// Form Recommendation Nudges (Connect People)
// ---------------------------------------------------------------------------

const sendNudgeSchema = z.object({
  formId: uuid,
  mode: z.enum(["mutual", "one_way"]),
  source: z.enum(["auto", "manual", "mixed"]),
  recipientUserIds: z.array(uuid).min(1, "Pick at least one person to nudge.").max(6, "Connect up to 6 people at once."),
  recommendedUserIds: z.array(uuid).max(6, "Recommend up to 6 people at once.").default([]),
  customNote: z.string().trim().max(1000, "Keep the note under 1,000 characters.").optional(),
  shareEmail: z.boolean().default(true),
  forceEmail: z.boolean().optional(),
  reasonsByUserId: z.record(z.string(), z.array(z.string().trim().max(60)).max(4)).optional(),
});

export type SendFormNudgeInput = {
  formId: string;
  mode: NudgeMode;
  source: NudgeSource;
  recipientUserIds: string[];
  recommendedUserIds?: string[];
  customNote?: string;
  shareEmail?: boolean;
  forceEmail?: boolean;
  reasonsByUserId?: Record<string, string[]>;
};

export type SendFormNudgeResult =
  | {
      ok: true;
      sentCount: number;
      delivered: { inApp: number; discord: number; email: number; throttled: number };
    }
  | { ok: false; error: string };

export async function sendFormNudgeAction(input: SendFormNudgeInput): Promise<SendFormNudgeResult> {
  const actor = await requireFormManager();
  const [formsGate, nudgesGate] = await Promise.all([
    guardFeatureWrite("forms"),
    guardFeatureWrite("form_nudges"),
  ]);
  if (!formsGate.ok) return { ok: false, error: formsGate.error };
  if (!nudgesGate.ok) return { ok: false, error: nudgesGate.error };

  const parsed = sendNudgeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check your selection and try again." };
  }
  const data = parsed.data;

  const [form] = await db
    .select({ id: forms.id, slug: forms.slug, title: forms.title, schema: forms.schema })
    .from(forms)
    .where(and(eq(forms.id, data.formId), isNull(forms.deletedAt)));
  if (!form) return { ok: false, error: "This form no longer exists." };

  const hasTeamForm = formHasTeamStructure(form.schema);
  const maxConnections = hasTeamForm ? resolveTeamPolicy(form.schema.teamFinder).maxTeamSize : 6;

  const recipientIds = [...new Set(data.recipientUserIds)];
  const recommendedIds = [...new Set(data.recommendedUserIds)];
  const isDirectNote = data.mode === "one_way" && recommendedIds.length === 0;

  if (!isDirectNote && hasTeamForm && maxConnections < 2) {
    return { ok: false, error: "This form is configured for solo-only participation (max team size is 1)." };
  }

  if (data.mode === "mutual" && recipientIds.length < 2) {
    return { ok: false, error: "Select at least 2 people to connect mutually." };
  }
  if (data.mode === "mutual" && recipientIds.length > maxConnections) {
    return {
      ok: false,
      error: `This form allows at most ${maxConnections} members per team connection.`,
    };
  }
  if (data.mode === "one_way" && recipientIds.length !== 1) {
    return { ok: false, error: "Select exactly 1 recipient for a one-way recommendation." };
  }
  if (data.mode === "one_way" && recommendedIds.length < 1 && !data.customNote?.trim()) {
    return { ok: false, error: "Select at least 1 person to recommend, or write a personal note." };
  }
  if (data.mode === "one_way" && recommendedIds.length > Math.max(1, maxConnections - 1)) {
    return {
      ok: false,
      error: `You can recommend up to ${Math.max(1, maxConnections - 1)} teammate${maxConnections - 1 === 1 ? "" : "s"} at once for this form's team size (${maxConnections}).`,
    };
  }

  const allInvolvedIds = [...new Set([...recipientIds, ...recommendedIds])];
  const [userRows, tracksByUser, recentFormResponses, notifyCfg] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
        batch: users.batch,
        banned: users.banned,
      })
      .from(users)
      .where(inArray(users.id, allInvolvedIds)),
    isDirectNote ? Promise.resolve(new Map<string, string[]>()) : getCurrentSemesterTracksByUser(allInvolvedIds),
    isDirectNote
      ? Promise.resolve([])
      : db
          .select({ userId: formResponses.userId, answers: formResponses.answers })
          .from(formResponses)
          .where(and(eq(formResponses.formId, form.id), inArray(formResponses.userId, allInvolvedIds)))
          .orderBy(desc(formResponses.submittedAt)),
    getNotifyConfig(),
  ]);

  const answersByUser = new Map<string, FormAnswers>();
  for (const r of recentFormResponses) {
    if (r.userId && !answersByUser.has(r.userId)) {
      answersByUser.set(r.userId, r.answers);
    }
  }

  const userMap = new Map(userRows.filter((u) => !u.banned).map((u) => [u.id, u]));
  const validRecipients = recipientIds.map((id) => userMap.get(id)).filter((u): u is NonNullable<typeof u> => Boolean(u));

  if (data.mode === "mutual" && validRecipients.length < 2) {
    return { ok: false, error: "At least 2 active Arena members are required for a mutual connection." };
  }
  if (validRecipients.length === 0) {
    return { ok: false, error: "No valid recipients found." };
  }

  // Never match/nudge members who are already locked into an official formed team on this form
  // (direct notes without recommendations are still allowed).
  if (!isDirectNote) {
    const lockedMembers = await db
      .select({ userId: formTeamMembers.userId, teamName: formTeams.name })
      .from(formTeamMembers)
      .innerJoin(formTeams, eq(formTeams.id, formTeamMembers.teamId))
      .where(and(eq(formTeamMembers.formId, form.id), inArray(formTeamMembers.userId, allInvolvedIds)));
    if (lockedMembers.length > 0) {
      const first = lockedMembers[0];
      const who = userMap.get(first.userId)?.name ?? "A selected member";
      return {
        ok: false,
        error: `${who} is already locked into official team "${first.teamName}".`,
      };
    }
  }

  // Enforce full-team exclusion and combined partySize headcount cap on team forms
  // (skipped for direct notes since no team matching is taking place).
  if (!isDirectNote && hasTeamForm) {
    const partySizeByUser = new Map<string, number>();
    for (const uid of allInvolvedIds) {
      const ans = answersByUser.get(uid);
      if (!ans) {
        partySizeByUser.set(uid, 1);
        continue;
      }
      const status = resolveCandidateTeamStatus({
        schema: form.schema,
        answers: ans,
        partySize: estimateAnswerPartySize(ans, form.schema),
        hasTeamStructure: true,
      });
      if (!status.lookingForTeammates || status.teamStatus === "full") {
        const who = userMap.get(uid)?.name ?? "A selected member";
        return {
          ok: false,
          error: `${who} is already on a full or non-seeking team and cannot be matched.`,
        };
      }
      partySizeByUser.set(uid, status.partySize);
    }

    if (data.mode === "mutual") {
      const totalHeadcount = validRecipients.reduce((sum, u) => sum + (partySizeByUser.get(u.id) ?? 1), 0);
      if (totalHeadcount > maxConnections) {
        return {
          ok: false,
          error: `Selected parties total ${totalHeadcount} people, which exceeds this form's max team size (${maxConnections}).`,
        };
      }
    } else {
      const recSize = partySizeByUser.get(validRecipients[0].id) ?? 1;
      for (const peerId of recommendedIds) {
        const peerSize = partySizeByUser.get(peerId) ?? 1;
        if (recSize + peerSize > maxConnections) {
          const peerName = userMap.get(peerId)?.name ?? "Selected peer";
          return {
            ok: false,
            error: `Connecting ${validRecipients[0].name} (${recSize}) with ${peerName} (${peerSize}) exceeds max team size (${maxConnections}).`,
          };
        }
      }
    }
  }

  const toSnapshot = (u: (typeof userRows)[number]): FormNudgeRecommendedSnapshot => {
    const ans = answersByUser.get(u.id);
    const sid = extractCandidateStudentId(u.email, ans);
    const resolvedBatch = inferBatchYear(u.batch, u.email, ans).batch;
    return {
      userId: u.id,
      name: u.name,
      ...(sid ? { studentId: sid } : {}),
      handle: u.cfHandle,
      rating: u.cfRating,
      batch: resolvedBatch,
      tracks: tracksByUser.get(u.id) ?? [],
      ...(data.shareEmail ? { email: u.email } : {}),
      ...(data.reasonsByUserId?.[u.id]?.length ? { reasons: data.reasonsByUserId[u.id] } : {}),
    };
  };

  const effectiveSource: NudgeSource = isDirectNote ? "manual" : data.source;
  const groupId = data.mode === "mutual" ? randomUUID() : null;
  const allowForceEmail = Boolean(data.forceEmail) && (actor.isAdmin || actor.isCommittee);
  const title = buildNudgeTitle(form.title, data.mode, isDirectNote);
  const dedupeBucket = Math.floor(Date.now() / 300_000); // 5-minute idempotency window
  const directNoteHash = isDirectNote
    ? createHash("sha256").update(data.customNote?.trim() ?? "").digest("hex").slice(0, 12)
    : null;

  const deliveries = await Promise.all(
    validRecipients.map(async (recipient) => {
      const peerUsers =
        data.mode === "mutual"
          ? validRecipients.filter((u) => u.id !== recipient.id)
          : recommendedIds
              .filter((id) => id !== recipient.id)
              .map((id) => userMap.get(id))
              .filter((u): u is NonNullable<typeof u> => Boolean(u));

      if (peerUsers.length === 0 && !isDirectNote) return null;

      const snapshots = peerUsers.map(toSnapshot);
      const body = buildNudgeBody({
        formTitle: form.title,
        mode: data.mode,
        recommended: snapshots,
        recipientName: recipient.name,
        customNote: data.customNote,
        shareEmail: data.shareEmail,
        discordInviteUrl: notifyCfg.discordInviteUrl ?? null,
      });

      const peerKey =
        peerUsers.length > 0 ? peerUsers.map((u) => u.id).sort().join(",") : `direct-note:${directNoteHash}`;
      const delivery = await notifyMany([recipient.id], {
        category: "events",
        title,
        body,
        url: `/forms/${form.slug}`,
        actorId: actor.id,
        forceEmail: allowForceEmail,
        dedupeKey: `form-nudge:${form.id}:${recipient.id}:${peerKey}:${dedupeBucket}`,
      });

      return { recipient, peerUsers, snapshots, body, delivery };
    }),
  );

  let sentCount = 0;
  let totalInApp = 0;
  let totalDiscord = 0;
  let totalEmail = 0;
  let totalThrottled = 0;
  const nudgeRows: (typeof formNudges.$inferInsert)[] = [];

  for (const item of deliveries) {
    if (!item) continue;
    const { recipient, peerUsers, snapshots, body, delivery } = item;
    totalThrottled += delivery.throttled ?? 0;
    if (delivery.reached === 0) continue;

    const deliveredChannels: string[] = [];
    if (delivery.inApp > 0) deliveredChannels.push("in_app");
    if (delivery.discord > 0) deliveredChannels.push("discord");
    if (delivery.email > 0) deliveredChannels.push("email");

    nudgeRows.push({
      formId: form.id,
      recipientUserId: recipient.id,
      source: effectiveSource,
      mode: data.mode,
      groupId,
      recommendedUserIds: peerUsers.map((u) => u.id),
      recommendedSnapshot: snapshots,
      message: data.customNote?.trim() || body,
      shareEmail: data.shareEmail,
      channels: deliveredChannels,
      sentBy: actor.id,
    });

    sentCount++;
    totalInApp += delivery.inApp;
    totalDiscord += delivery.discord;
    totalEmail += delivery.email;
  }

  if (nudgeRows.length > 0) {
    await db.insert(formNudges).values(nudgeRows);
  }

  if (sentCount === 0) {
    return {
      ok: false,
      error:
        totalThrottled > 0
          ? "This connection was already nudged recently (rate-limited). Try again in a few minutes."
          : "Could not deliver notifications to the selected recipient(s).",
    };
  }

  await logAdmin(
    actor,
    "form.nudge",
    form.slug,
    `${isDirectNote ? "direct_note" : data.mode} (${effectiveSource}) nudge to ${sentCount} member(s)`,
  );

  revalidatePath(`/forms/${form.slug}/responses`);
  revalidatePath(`/forms/${form.slug}`);

  return {
    ok: true,
    sentCount,
    delivered: {
      inApp: totalInApp,
      discord: totalDiscord,
      email: totalEmail,
      throttled: totalThrottled,
    },
  };
}

// ---------------------------------------------------------------------------
// Official Committee-Formed Teams (Form & Lock Team from Connect)
// ---------------------------------------------------------------------------

const formTeamSchema = z.object({
  formId: uuid,
  source: z.enum(["auto", "manual", "mixed"]),
  memberUserIds: z.array(uuid).min(2, "Pick at least 2 people to form a team.").max(6, "A team can have at most 6 members."),
  teamName: z.string().trim().max(80, "Keep the team name under 80 characters.").optional(),
  customNote: z.string().trim().max(1000, "Keep the note under 1,000 characters.").optional(),
  shareEmail: z.boolean().default(true),
});

export type FormTeamFromConnectInput = {
  formId: string;
  source: NudgeSource;
  memberUserIds: string[];
  teamName?: string;
  customNote?: string;
  shareEmail?: boolean;
};

export type FormTeamFromConnectResult =
  | {
      ok: true;
      teamId: string;
      teamName: string;
      memberCount: number;
      notifiedCount: number;
      delivered: { inApp: number; discord: number; email: number };
    }
  | { ok: false; error: string };

/**
 * Officially form and lock a team from Form Connect.
 * Persists the team in `form_teams` + `form_team_members` (locking members' responses
 * and removing them from Team Finder / Connect suggestions), and automatically notifies
 * every Arena member (including resolved Member 2 pair partners) via In-App + Forced Email + Discord DM.
 */
export async function formTeamFromConnectAction(input: FormTeamFromConnectInput): Promise<FormTeamFromConnectResult> {
  const actor = await requireFormManager();
  const [formsGate, nudgesGate] = await Promise.all([
    guardFeatureWrite("forms"),
    guardFeatureWrite("form_nudges"),
  ]);
  if (!formsGate.ok) return { ok: false, error: formsGate.error };
  if (!nudgesGate.ok) return { ok: false, error: nudgesGate.error };

  const parsed = formTeamSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check your team selection and try again." };
  }
  const data = parsed.data;

  const selectedIds = [...new Set(data.memberUserIds)];
  if (selectedIds.length < 2) {
    return { ok: false, error: "Select at least 2 distinct people to form a team." };
  }

  type ArenaMemberRow = {
    id: string;
    name: string;
    email: string;
    cfHandle: string | null;
    cfRating: number | null;
    batch: number | null;
    discordId: string | null;
  };

  const txResult = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${data.formId}))`);

    const [form] = await tx
      .select({ id: forms.id, slug: forms.slug, title: forms.title, schema: forms.schema })
      .from(forms)
      .where(and(eq(forms.id, data.formId), isNull(forms.deletedAt)));
    if (!form) return { ok: false as const, error: "This form no longer exists." };

    const hasTeamForm = formHasTeamStructure(form.schema);
    const maxConnections = hasTeamForm ? resolveTeamPolicy(form.schema.teamFinder).maxTeamSize : 6;
    if (hasTeamForm && maxConnections < 2) {
      return { ok: false as const, error: "This form is configured for solo-only participation (max team size is 1)." };
    }
    if (selectedIds.length > maxConnections) {
      return {
        ok: false as const,
        error: `This form allows at most ${maxConnections} members per team.`,
      };
    }

    const [selectedUsers, recentFormResponses, existingTeamRows] = await Promise.all([
      tx
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          cfHandle: users.cfHandle,
          cfRating: users.cfRating,
          batch: users.batch,
          discordId: users.discordId,
        })
        .from(users)
        .where(and(inArray(users.id, selectedIds), eq(users.banned, false))),
      tx
        .select({ userId: formResponses.userId, answers: formResponses.answers })
        .from(formResponses)
        .where(and(eq(formResponses.formId, form.id), inArray(formResponses.userId, selectedIds)))
        .orderBy(desc(formResponses.submittedAt)),
      tx.select({ name: formTeams.name }).from(formTeams).where(eq(formTeams.formId, form.id)),
    ]);

    const userMap = new Map(selectedUsers.map((u) => [u.id, u]));
    const orderedSelected = selectedIds
      .map((id) => userMap.get(id))
      .filter((u): u is ArenaMemberRow => Boolean(u));
    if (orderedSelected.length < 2) {
      return { ok: false as const, error: "At least 2 active Arena members are required to form a team." };
    }

    const answersByUser = new Map<string, FormAnswers>();
    for (const r of recentFormResponses) {
      if (r.userId && !answersByUser.has(r.userId)) {
        answersByUser.set(r.userId, r.answers);
      }
    }

    // Validate full-team exclusion and collect any Member 2 pair partners from `need_1` submissions.
    const m2Slot = detectFormTeamFieldMap(form.schema).memberSlots.find((s) => s.slot === 2);
    const m2NameKey = m2Slot?.nameId ?? "q_m2_name";
    const m2SidKey = m2Slot?.studentIdId ?? "q_m2_sid";
    const m2EmailKey = m2Slot?.emailId ?? "q_m2_email";
    const m2HandleKey = m2Slot?.handleId ?? "q_m2_cf";

    const readStr = (ans: FormAnswers, primaryKey: string, fallbackKey: string): string | null => {
      const raw = ans[primaryKey] ?? ans[fallbackKey];
      return typeof raw === "string" && raw.trim() ? raw.trim() : null;
    };

    const pairPartnersRaw: {
      submitterId: string;
      m2Name: string | null;
      m2Sid: string | null;
      m2Email: string | null;
      m2Handle: string | null;
    }[] = [];

    for (const u of orderedSelected) {
      const ans = answersByUser.get(u.id);
      if (!ans) continue;
      if (hasTeamForm) {
        const status = resolveCandidateTeamStatus({
          schema: form.schema,
          answers: ans,
          partySize: estimateAnswerPartySize(ans, form.schema),
          hasTeamStructure: true,
        });
        if (!status.lookingForTeammates || status.teamStatus === "full") {
          return {
            ok: false as const,
            error: `${u.name} is already on a full or non-seeking team and cannot be reassigned.`,
          };
        }
        if (status.teamStatus === "need_1" || status.partySize === 2) {
          const m2Name = readStr(ans, m2NameKey, "q_m2_name");
          const m2Sid = readStr(ans, m2SidKey, "q_m2_sid");
          const rawEmail = readStr(ans, m2EmailKey, "q_m2_email");
          const m2Email = rawEmail && isValidEmailAddress(rawEmail) ? rawEmail.toLowerCase() : null;
          const rawHandle = readStr(ans, m2HandleKey, "q_m2_cf");
          const m2Handle = rawHandle ? rawHandle.replace(/^@+/, "").trim() || null : null;
          if (m2Name || m2Sid || m2Email || m2Handle) {
            pairPartnersRaw.push({ submitterId: u.id, m2Name, m2Sid, m2Email, m2Handle });
          }
        }
      }
    }

    // Resolve any Member 2 pair partners against Arena accounts so they are locked & notified too.
    type MatchedPartnerRow = ArenaMemberRow & { banned: boolean };
    const partnerBySid = new Map<string, MatchedPartnerRow>();
    const partnerByEmail = new Map<string, MatchedPartnerRow>();
    const partnerByHandle = new Map<string, MatchedPartnerRow>();
    if (pairPartnersRaw.length > 0) {
      const wantedSids = [
        ...new Set(pairPartnersRaw.filter((p) => p.m2Sid && /^\d{7,10}$/.test(p.m2Sid)).map((p) => p.m2Sid!)),
      ];
      const wantedEmails = [
        ...new Set(pairPartnersRaw.filter((p) => p.m2Email).map((p) => p.m2Email!.toLowerCase())),
      ];
      const wantedHandles = [
        ...new Set(pairPartnersRaw.filter((p) => p.m2Handle).map((p) => p.m2Handle!.toLowerCase())),
      ];
      const predicates = [
        ...(wantedHandles.length > 0 ? [inArray(users.cfHandleLower, wantedHandles)] : []),
        ...(wantedEmails.length > 0 ? [inArray(sql`lower(${users.email})`, wantedEmails)] : []),
        ...(wantedSids.length > 0 ? [inArray(users.studentId, wantedSids)] : []),
      ];
      if (predicates.length > 0) {
        const wantedSidSet = new Set(wantedSids);
        const wantedEmailSet = new Set(wantedEmails);
        const wantedHandleSet = new Set(wantedHandles);
        const matched = await tx
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            studentId: users.studentId,
            cfHandle: users.cfHandle,
            cfHandleLower: users.cfHandleLower,
            cfRating: users.cfRating,
            batch: users.batch,
            discordId: users.discordId,
            banned: users.banned,
          })
          .from(users)
          .where(or(...predicates));
        for (const m of matched) {
          const lowerEmail = m.email.trim().toLowerCase();
          if (wantedEmailSet.has(lowerEmail)) partnerByEmail.set(lowerEmail, m);
          const sid = m.studentId ?? extractStudentIdFromEmail(m.email);
          if (sid && wantedSidSet.has(sid)) partnerBySid.set(sid, m);
          if (m.cfHandleLower && wantedHandleSet.has(m.cfHandleLower)) partnerByHandle.set(m.cfHandleLower, m);
        }
        const missedHandles = wantedHandles.filter((h) => !partnerByHandle.has(h));
        if (missedHandles.length > 0) {
          const aliased = await findMembersByHandleAliases(missedHandles, { db: tx });
          for (const [aliasLower, u] of aliased) {
            partnerByHandle.set(aliasLower, {
              id: u.id,
              name: u.name,
              email: u.email,
              cfHandle: u.cfHandle,
              cfRating: u.cfRating,
              batch: u.batch,
              discordId: u.discordId,
              banned: u.banned,
            });
          }
        }
      }
    }

    // Build unified list of Arena members + any non-Arena Member 2 snapshots (deduplicated).
    const arenaMembers: ArenaMemberRow[] = [...orderedSelected];
    const arenaMemberIds = new Set(arenaMembers.map((u) => u.id));
    const seenExtEmails = new Set(arenaMembers.map((u) => u.email.trim().toLowerCase()));
    const seenExtSids = new Set(
      arenaMembers.map((u) => extractStudentIdFromEmail(u.email)).filter((s): s is string => Boolean(s)),
    );
    const seenExtHandles = new Set(
      arenaMembers.map((u) => u.cfHandle?.trim().toLowerCase()).filter((h): h is string => Boolean(h)),
    );
    const externalSnapshots: FormTeamMemberSnapshot[] = [];
    const externalEmailTargets: { name: string; email: string; snapshotIdx: number }[] = [];

    const newPartnerIds: string[] = [];
    for (const p of pairPartnersRaw) {
      const matched =
        (p.m2Email ? partnerByEmail.get(p.m2Email.toLowerCase()) : undefined) ??
        (p.m2Sid ? partnerBySid.get(p.m2Sid) : undefined) ??
        (p.m2Handle ? partnerByHandle.get(p.m2Handle.toLowerCase()) : undefined);
      if (matched) {
        if (matched.banned) {
          return {
            ok: false as const,
            error: `${matched.name} is currently banned and cannot be assigned to a team.`,
          };
        }
        if (!arenaMemberIds.has(matched.id)) {
          arenaMemberIds.add(matched.id);
          arenaMembers.push(matched);
          newPartnerIds.push(matched.id);
          seenExtEmails.add(matched.email.trim().toLowerCase());
          const mSid = extractStudentIdFromEmail(matched.email);
          if (mSid) seenExtSids.add(mSid);
          if (matched.cfHandle) seenExtHandles.add(matched.cfHandle.trim().toLowerCase());
        }
      } else {
        const cleanEmail = p.m2Email?.trim().toLowerCase() || null;
        const cleanSid = p.m2Sid?.trim() || null;
        const cleanHandle = p.m2Handle?.trim().toLowerCase() || null;
        if (
          (cleanEmail && seenExtEmails.has(cleanEmail)) ||
          (cleanSid && seenExtSids.has(cleanSid)) ||
          (cleanHandle && seenExtHandles.has(cleanHandle))
        ) {
          continue;
        }
        if (cleanEmail) seenExtEmails.add(cleanEmail);
        if (cleanSid) seenExtSids.add(cleanSid);
        if (cleanHandle) seenExtHandles.add(cleanHandle);

        const inferred = inferBatchYear(null, cleanEmail, cleanSid ? { q_sid: cleanSid } : undefined);
        const extName = p.m2Name ?? "Teammate";
        const snapshotIdx = externalSnapshots.length;
        externalSnapshots.push({
          userId: null,
          name: extName,
          ...(cleanSid ? { studentId: cleanSid } : {}),
          handle: p.m2Handle,
          rating: null,
          batch: inferred.batch,
          tracks: [],
          ...(data.shareEmail && cleanEmail ? { email: cleanEmail } : {}),
        });
        if (cleanEmail) {
          externalEmailTargets.push({ name: extName, email: cleanEmail, snapshotIdx });
        }
      }
    }

    // Fetch & validate form responses for newly discovered Member 2 partners so full/non-seeking teams aren't bypassed.
    if (newPartnerIds.length > 0) {
      const partnerResponses = await tx
        .select({ userId: formResponses.userId, answers: formResponses.answers })
        .from(formResponses)
        .where(and(eq(formResponses.formId, form.id), inArray(formResponses.userId, newPartnerIds)))
        .orderBy(desc(formResponses.submittedAt));
      for (const r of partnerResponses) {
        if (r.userId && !answersByUser.has(r.userId)) {
          answersByUser.set(r.userId, r.answers);
        }
      }
      if (hasTeamForm) {
        for (const pid of newPartnerIds) {
          const ans = answersByUser.get(pid);
          if (!ans) continue;
          const status = resolveCandidateTeamStatus({
            schema: form.schema,
            answers: ans,
            partySize: estimateAnswerPartySize(ans, form.schema),
            hasTeamStructure: true,
          });
          if (!status.lookingForTeammates || status.teamStatus === "full") {
            const who = arenaMembers.find((u) => u.id === pid)?.name ?? "A pair teammate";
            return {
              ok: false as const,
              error: `${who} is already on a full or non-seeking team and cannot be reassigned.`,
            };
          }
        }
      }
    }

    const totalHeadcount = arenaMembers.length + externalSnapshots.length;
    if (hasTeamForm && totalHeadcount > maxConnections) {
      return {
        ok: false as const,
        error: `Selected parties total ${totalHeadcount} people, which exceeds this form's max team size (${maxConnections}).`,
      };
    }

    // Ensure none of the resolved Arena members are already locked into another official team on this form.
    const allArenaIds = arenaMembers.map((u) => u.id);
    const alreadyAssigned = await tx
      .select({ userId: formTeamMembers.userId, teamName: formTeams.name })
      .from(formTeamMembers)
      .innerJoin(formTeams, eq(formTeams.id, formTeamMembers.teamId))
      .where(and(eq(formTeamMembers.formId, form.id), inArray(formTeamMembers.userId, allArenaIds)));

    if (alreadyAssigned.length > 0) {
      const first = alreadyAssigned[0];
      const who = arenaMembers.find((u) => u.id === first.userId)?.name ?? "A selected member";
      return {
        ok: false as const,
        error: `${who} is already locked into team "${first.teamName}". Dissolve that team first if you want to reassign them.`,
      };
    }

    const tracksByUser = await getCurrentSemesterTracksByUser(allArenaIds, tx);
    const membersSnapshot: FormTeamMemberSnapshot[] = [
      ...arenaMembers.map((u) => {
        const ans = answersByUser.get(u.id);
        const sid = extractCandidateStudentId(u.email, ans);
        const resolvedBatch = inferBatchYear(u.batch, u.email, ans).batch;
        return {
          userId: u.id,
          name: u.name,
          ...(sid ? { studentId: sid } : {}),
          handle: u.cfHandle,
          rating: u.cfRating,
          batch: resolvedBatch,
          tracks: tracksByUser.get(u.id) ?? [],
          ...(data.shareEmail ? { email: u.email } : {}),
          ...(u.discordId ? { discordId: u.discordId } : {}),
        };
      }),
      ...externalSnapshots,
    ];

    const finalTeamName = data.teamName?.trim() || nextDefaultTeamName(existingTeamRows.map((r) => r.name));

    const teamsWriteGate = await guardFeatureWrite("teams");
    const arenaTeam = teamsWriteGate.ok
      ? await createArenaTeamFromFormLock(tx, {
          name: finalTeamName,
          contestLabel: form.title,
          bio: data.customNote?.trim() || null,
          memberUserIds: allArenaIds,
          externalMembers: externalSnapshots.map((ext) => ({
            name: ext.name,
            email: ext.email ?? null,
            studentId: ext.studentId ?? null,
            cfHandle: ext.handle ?? null,
          })),
          sourceFormId: form.id,
          createdBy: actor.id,
        })
      : null;

    const [createdTeam] = await tx
      .insert(formTeams)
      .values({
        formId: form.id,
        name: finalTeamName,
        note: data.customNote?.trim() || null,
        source: data.source,
        membersSnapshot,
        shareEmail: data.shareEmail,
        arenaTeamId: arenaTeam?.id ?? null,
        createdBy: actor.id,
      })
      .returning({ id: formTeams.id, name: formTeams.name });

    await tx.insert(formTeamMembers).values(
      allArenaIds.map((userId) => ({
        teamId: createdTeam.id,
        formId: form.id,
        userId,
      })),
    );

    return {
      ok: true as const,
      form,
      team: createdTeam,
      arenaTeam,
      arenaMembers,
      membersSnapshot,
      externalEmailTargets,
    };
  });

  if (!txResult.ok) return txResult;

  const { form, team, arenaMembers, membersSnapshot, externalEmailTargets } = txResult;
  for (const member of arenaMembers) {
    invalidateUserUpcomingBannerCache(member.id);
  }
  after(async () => {
    await syncFormSubmissionToLinkedIcpcContests(form.id).catch(() => {});
  });
  revalidatePath("/", "layout");
  revalidatePath("/icpc");
  const title = buildFormedTeamTitle(form.title, team.name);
  const memberKey = arenaMembers.map((u) => u.id).sort().join(",");
  const dedupeBucket = Math.floor(Date.now() / 300_000); // 5-minute idempotency window

  // Inform every resolved Arena member via In-App notification + Forced Email + Discord DM (if linked).
  const [deliveries, notifyCfg] = await Promise.all([
    Promise.all(
      arenaMembers.map(async (member) => {
        const teammates = membersSnapshot.filter((m) => m.userId !== member.id);
        const body = buildFormedTeamBody({
          formTitle: form.title,
          teamName: team.name,
          teammates,
          recipientName: member.name,
          customNote: data.customNote,
          shareEmail: data.shareEmail,
        });

        return notifyMany([member.id], {
          category: "events",
          title,
          body,
          url: `/forms/${form.slug}`,
          actorId: actor.id,
          forceEmail: true,
          dedupeKey: `form-team:${form.id}:${member.id}:${memberKey}:${dedupeBucket}`,
        });
      }),
    ),
    externalEmailTargets.length > 0 ? getNotifyConfig() : Promise.resolve(null),
  ]);

  let notifiedCount = 0;
  let totalInApp = 0;
  let totalDiscord = 0;
  let totalEmail = 0;
  for (const d of deliveries) {
    if (d.reached > 0) notifiedCount++;
    totalInApp += d.inApp;
    totalDiscord += d.discord;
    totalEmail += d.email;
  }

  // Also email any non-Arena pair partners whose email was captured on the form,
  // respecting global email/events switches and 5-minute idempotency dedupe.
  const canSendExternalEmail =
    externalEmailTargets.length > 0 &&
    emailConfigured() &&
    (notifyCfg?.channels.email ?? true) &&
    (notifyCfg?.categories.events ?? true);

  if (canSendExternalEmail) {
    const extInputs = [];
    for (const ext of externalEmailTargets) {
      const claimed = await tryLock(`form-team-ext:${form.id}:${ext.email}:${dedupeBucket}`, 300_000);
      if (!claimed) continue;
      const selfGlobalIdx = arenaMembers.length + ext.snapshotIdx;
      const teammates = membersSnapshot.filter((_, idx) => idx !== selfGlobalIdx);
      const body = buildFormedTeamBody({
        formTitle: form.title,
        teamName: team.name,
        teammates,
        recipientName: ext.name,
        customNote: data.customNote,
        shareEmail: data.shareEmail,
      });
      extInputs.push({
        to: ext.email,
        category: "events" as const,
        title,
        body,
        url: `/forms/${form.slug}`,
        discordInviteUrl: notifyCfg?.discordInviteUrl ?? null,
        socialLinks: notifyCfg?.socialLinks ?? null,
        footerNote: notifyCfg?.emailFooterNote ?? null,
        replyTo: notifyCfg?.replyToEmail ?? null,
        forced: true,
      });
    }

    if (extInputs.length === 1) {
      const r = await sendEmail(extInputs[0]);
      await recordEmailStatus(r.ok ? null : (r.error ?? "External team email failed"));
      if (r.ok) {
        notifiedCount++;
        totalEmail++;
      }
    } else if (extInputs.length > 1) {
      const batch = await sendEmailBatch(extInputs);
      await recordEmailStatus(batch.failed > 0 ? (batch.error ?? "External team email batch failed") : null);
      notifiedCount += batch.sent;
      totalEmail += batch.sent;
    }
  }

  await logAdmin(
    actor,
    "form.team.create",
    form.slug,
    `"${team.name}" (${membersSnapshot.length} members, ${data.source})`,
  );

  revalidatePath(`/forms/${form.slug}/responses`);
  revalidatePath(`/forms/${form.slug}`);
  revalidatePath("/forms");
  revalidatePath("/teams");
  if (txResult.arenaTeam) revalidatePath(`/teams/${txResult.arenaTeam.slug}`);

  return {
    ok: true,
    teamId: team.id,
    teamName: team.name,
    memberCount: membersSnapshot.length,
    notifiedCount,
    delivered: {
      inApp: totalInApp,
      discord: totalDiscord,
      email: totalEmail,
    },
  };
}

/** Dissolve an official committee-formed team, unlocking its members' responses and returning them to Team Finder. */
export async function dissolveFormTeamAction(
  formId: string,
  teamId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await requireFormManager();
  const [formsGate, nudgesGate] = await Promise.all([
    guardFeatureWrite("forms"),
    guardFeatureWrite("form_nudges"),
  ]);
  if (!formsGate.ok) return { ok: false, error: formsGate.error };
  if (!nudgesGate.ok) return { ok: false, error: nudgesGate.error };

  const parsedForm = uuid.safeParse(formId);
  const parsedTeam = uuid.safeParse(teamId);
  if (!parsedForm.success || !parsedTeam.success) {
    return { ok: false, error: "Invalid team ID." };
  }

  const [form] = await db
    .select({ id: forms.id, slug: forms.slug })
    .from(forms)
    .where(and(eq(forms.id, parsedForm.data), isNull(forms.deletedAt)));
  if (!form) return { ok: false, error: "Form not found." };

  const teamsWriteGate = await guardFeatureWrite("teams");
  const dissolveResult = await db.transaction(async (tx) => {
    const [removed] = await tx
      .delete(formTeams)
      .where(and(eq(formTeams.id, parsedTeam.data), eq(formTeams.formId, form.id)))
      .returning({ id: formTeams.id, name: formTeams.name, arenaTeamId: formTeams.arenaTeamId });

    if (!removed) return null;

    // Archive the linked Arena team atomically (preserving history without hard-deleting).
    let archivedSlug: string | null = null;
    if (removed.arenaTeamId && teamsWriteGate.ok) {
      const [archived] = await tx
        .update(teams)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(teams.id, removed.arenaTeamId), isNull(teams.archivedAt)))
        .returning({ slug: teams.slug });
      archivedSlug = archived?.slug ?? null;
    }

    return { removed, archivedSlug };
  });

  if (!dissolveResult) return { ok: false, error: "That team no longer exists." };

  await logAdmin(actor, "form.team.dissolve", form.slug, `Dissolved "${dissolveResult.removed.name}"`);

  revalidatePath(`/forms/${form.slug}/responses`);
  revalidatePath(`/forms/${form.slug}`);
  revalidatePath("/forms");
  revalidatePath("/teams");
  if (dissolveResult.archivedSlug) {
    revalidatePath(`/teams/${dissolveResult.archivedSlug}`);
  }

  return { ok: true };
}

const draftAnswerValueSchema = z.union([
  z.string().max(5000),
  z.number().finite(),
  z.array(z.string().max(300)).max(50),
]);

const saveDraftSchema = z.object({
  answers: z.record(z.string().max(64), draftAnswerValueSchema),
  lastSectionTitle: z.string().trim().max(200).optional(),
});

/**
 * Persist partial form progress for a signed-in student so they can resume later
 * and form managers can see drop-off points. Never downgrades "submitted".
 */
export async function saveFormDraftAction(
  slug: string,
  input: { answers: FormAnswers; lastSectionTitle?: string },
): Promise<{ ok: boolean }> {
  const user = await currentUser();
  if (!user) return { ok: false };

  const parsed = saveDraftSchema.safeParse(input);
  if (!parsed.success) return { ok: false };

  const [form] = await db
    .select()
    .from(forms)
    .where(and(eq(forms.slug, slug), isNull(forms.deletedAt)));
  if (!form || form.status !== "open") return { ok: false };

  const validIds = new Set(allQuestions(form.schema).map((q) => q.id));
  if (form.schema.teamFinder?.enabled) {
    validIds.add(TEAM_FINDER_STATUS_KEY);
    validIds.add(TEAM_FINDER_NOTE_KEY);
  }
  const cleanAnswers: FormAnswers = {};
  for (const [k, v] of Object.entries(parsed.data.answers)) {
    if (!validIds.has(k)) continue;
    if (v === "" || (Array.isArray(v) && v.length === 0)) continue;
    cleanAnswers[k] = v;
  }

  const answeredCount = Object.keys(cleanAnswers).filter(
    (k) => k !== TEAM_FINDER_STATUS_KEY && k !== TEAM_FINDER_NOTE_KEY,
  ).length;
  const totalQuestions = allQuestions(form.schema).length;
  const nextStage = answeredCount > 0 ? "started" : "opened";
  const now = new Date();
  const lastSectionTitle = parsed.data.lastSectionTitle || null;

  await db
    .insert(formEngagements)
    .values({
      formId: form.id,
      userId: user.id,
      stage: nextStage,
      answeredCount,
      totalQuestions,
      lastSectionTitle,
      draftAnswers: answeredCount > 0 ? cleanAnswers : null,
      openedAt: now,
      lastActiveAt: now,
    })
    .onConflictDoUpdate({
      target: [formEngagements.formId, formEngagements.userId],
      set: {
        stage: sql`case when ${formEngagements.stage} in ('submitted', 'edited') then ${formEngagements.stage} when ${formEngagements.stage} = 'deleted' and ${answeredCount} = 0 then 'deleted' else ${nextStage} end`,
        answeredCount: sql`case when ${formEngagements.stage} in ('submitted', 'edited') then ${formEngagements.answeredCount} else ${answeredCount} end`,
        totalQuestions,
        lastSectionTitle: sql`case when ${formEngagements.stage} in ('submitted', 'edited') then ${formEngagements.lastSectionTitle} else ${lastSectionTitle} end`,
        draftAnswers: sql`case when ${formEngagements.stage} in ('submitted', 'edited') then null else ${answeredCount > 0 ? cleanAnswers : null} end`,
        lastActiveAt: now,
      },
    });

  return { ok: true };
}

const nudgeUnfinishedSchema = z.object({
  formId: z.string().uuid(),
  audience: z.enum(["all_unfinished", "started", "opened", "deleted"]),
  title: z.string().trim().min(1, "Enter a notification title.").max(140),
  body: z.string().trim().min(1, "Enter a message.").max(800),
  channels: z.array(z.enum(["in_app", "discord", "email"])).min(1, "Pick at least one delivery channel.").optional(),
});

export type NudgeUnfinishedResult =
  | { ok: true; reached: number; targeted: number }
  | { ok: false; error: string };

/** Manager 1-click nudge to students who opened, partially filled, or deleted a submission without re-submitting. */
export async function nudgeUnfinishedFormUsersAction(input: {
  formId: string;
  audience: "all_unfinished" | "started" | "opened" | "deleted";
  title: string;
  body: string;
  channels?: ("in_app" | "discord" | "email")[];
}): Promise<NudgeUnfinishedResult> {
  const actor = await requireFormManager();
  const parsed = nudgeUnfinishedSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check your nudge message." };
  }
  const { formId, audience, title, body, channels } = parsed.data;
  const [form] = await db
    .select()
    .from(forms)
    .where(and(eq(forms.id, formId), isNull(forms.deletedAt)));
  if (!form) return { ok: false, error: "Form not found." };

  const stages: ("opened" | "started" | "deleted")[] =
    audience === "started"
      ? ["started"]
      : audience === "opened"
        ? ["opened"]
        : audience === "deleted"
          ? ["deleted"]
          : ["started", "opened", "deleted"];

  const [engRows, respRows] = await Promise.all([
    db
      .select({ userId: formEngagements.userId, userEmail: users.email })
      .from(formEngagements)
      .innerJoin(users, eq(users.id, formEngagements.userId))
      .where(and(eq(formEngagements.formId, formId), inArray(formEngagements.stage, stages), eq(users.banned, false))),
    db
      .select({
        userId: formResponses.userId,
        answers: formResponses.answers,
        respondentEmail: formResponses.respondentEmail,
      })
      .from(formResponses)
      .where(eq(formResponses.formId, formId)),
  ]);

  const registeredByResponse = collectRegisteredIdentifiers(form.schema, respRows);
  const targetIds = engRows
    .filter((r) => !isUserRegisteredInForm(r.userId, r.userEmail, registeredByResponse))
    .map((r) => r.userId);

  if (targetIds.length === 0) {
    return { ok: false, error: "No unfinished students in that group right now." };
  }

  const chosenChannels: ("in_app" | "discord" | "email")[] =
    channels && channels.length > 0 ? channels : ["in_app", "discord"];
  const res = await notifyMany(targetIds, {
    category: "events",
    title,
    body,
    url: `/forms/${form.slug}`,
    actorId: actor.id,
    onlyChannels: chosenChannels,
    forceEmail: chosenChannels.includes("email") && (actor.isAdmin || actor.isCommittee),
    dedupeKey: `form:nudge:${form.id}:${audience}:${chosenChannels.join(",")}:${Math.floor(Date.now() / 300_000)}`,
  });

  await logAdmin(
    actor,
    "form.nudge",
    form.slug,
    `audience=${audience} channels=${chosenChannels.join(",")} targeted=${targetIds.length} reached=${res.reached}`,
  );
  return { ok: true, reached: res.reached, targeted: targetIds.length };
}

// ---------------------------------------------------------------------------
// Form Attendance Confirmation (email invites, public token confirm/decline, admin overrides)
// ---------------------------------------------------------------------------

export type SendFormAttendanceEmailsInput = {
  formId: string;
  scope: "not_sent" | "pending" | "all" | "selected";
  responseIds?: string[];
  customMessage?: string | null;
};

export type SendFormAttendanceEmailsResult =
  | {
      ok: true;
      emailsSent: number;
      emailsFailed: number;
      responsesReached: number;
      skippedNoEmail: number;
      inAppSent: number;
      discordSent: number;
      replyToUsed: string | null;
      warning?: string;
    }
  | { ok: false; error: string };

/**
 * Send attendance confirmation emails for a form.
 * Resolves all emails in each response AND figures out emails from Student IDs via a single batched users query.
 * Every teammate receives a personalized signed link; any one teammate confirming updates the whole team's response.
 */
export async function sendFormAttendanceEmailsAction(
  input: SendFormAttendanceEmailsInput,
): Promise<SendFormAttendanceEmailsResult> {
  const actor = await requireFormManager();
  const idParsed = uuid.safeParse(input?.formId);
  if (!idParsed.success) return { ok: false, error: "Invalid form ID." };

  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  const scope = input.scope;
  if (scope !== "not_sent" && scope !== "pending" && scope !== "all" && scope !== "selected") {
    return { ok: false, error: "Invalid recipient scope." };
  }

  if (isTestUser(actor)) {
    await recordTestReaction(
      actor,
      "email",
      "form.attendance.send",
      `[TEST MODE] Simulated sending attendance confirmation emails (scope=${scope})`,
      { formId: idParsed.data, scope, count: input.responseIds?.length ?? null },
    );
    return {
      ok: false,
      error: "[TEST MODE] Ephemeral test accounts cannot send real attendance emails to students.",
    };
  }

  if (!emailConfigured()) {
    return { ok: false, error: "Email delivery is not configured (RESEND_API_KEY is missing)." };
  }

  const [[formRow], notifyCfg] = await Promise.all([
    db
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        schema: forms.schema,
      })
      .from(forms)
      .where(and(eq(forms.id, idParsed.data), isNull(forms.deletedAt)))
      .limit(1),
    getNotifyConfig(),
  ]);
  if (!formRow) return { ok: false, error: "Form not found or is in Trash." };

  if (!notifyCfg.channels.email) {
    return { ok: false, error: "Email delivery is currently disabled in Admin → Notifications settings." };
  }

  const lockKey = `form-att-send:${formRow.id}`;
  const acquired = await tryLock(lockKey);
  if (!acquired) {
    return { ok: false, error: "Another attendance email send is already in progress for this form. Wait a few seconds and retry." };
  }

  try {
    const [responses, formedTeams] = await Promise.all([
      listFormResponses(formRow.id),
      listFormTeams(formRow.id),
    ]);

    const selectedSet =
      scope === "selected"
        ? new Set((input.responseIds ?? []).filter((id): id is string => typeof id === "string" && id.length > 0))
        : null;

    const { entries: canonicalRows } = buildCanonicalAttendanceEntries(formRow.schema, responses, formedTeams);

    const targeted = canonicalRows.filter(({ leadRow, siblingIds }) => {
      if (scope === "selected") {
        return selectedSet ? siblingIds.some((id) => selectedSet.has(id)) : false;
      }
      if (scope === "not_sent") return leadRow.attendanceStatus === null;
      if (scope === "pending") return leadRow.attendanceStatus === null || leadRow.attendanceStatus === "pending";
      return true;
    });

    if (targeted.length === 0) {
      return { ok: false, error: "No responses match the selected target group." };
    }

    const precomputed = precomputeAttendanceSchema(formRow.schema);
    const targetInputs = targeted.map((e) => e.input);

    const lookupKeys = collectAttendanceLookupKeys(formRow.schema, targetInputs, precomputed);
    const matchedUsers = await resolveUsersForFormAttendance(lookupKeys);
    const userMaps = buildAttendanceUserMaps(matchedUsers);

    const schedule = formatEventSchedule(formRow.schema.eventDetails);
    const customMessage = typeof input.customMessage === "string" ? input.customMessage.trim().slice(0, 1000) || null : null;
    const nowMs = Date.now();
    const siblingIdsByLeadId = new Map<string, string[]>();

    const emailItems: Array<AttendanceEmailInput & { responseId: string }> = [];
    const notifyCandidates: Array<{ responseId: string; userId: string; url: string }> = [];
    let skippedNoEmail = 0;

    for (let i = 0; i < targeted.length; i++) {
      const entry = targeted[i];
      const resolved = resolveResponseAttendanceTargets(formRow.schema, targetInputs[i], userMaps, precomputed);
      if (resolved.recipients.length === 0) {
        skippedNoEmail++;
        continue;
      }
      siblingIdsByLeadId.set(entry.leadRow.id, entry.siblingIds);

      for (const recipient of resolved.recipients) {
        const token = makeAttendanceToken(
          {
            formId: formRow.id,
            responseId: entry.leadRow.id,
            email: recipient.email,
            name: recipient.name,
          },
          nowMs,
        );
        emailItems.push({
          responseId: entry.leadRow.id,
          to: recipient.email,
          recipientName: recipient.name,
          formTitle: formRow.title,
          teamLabel: resolved.isTeam ? resolved.teamName ?? resolved.displayLabel : resolved.displayLabel,
          isTeam: resolved.isTeam,
          eventWhen: schedule?.when ?? null,
          eventLocation: schedule?.location ?? schedule?.modeLabel ?? null,
          customMessage,
          confirmUrl: attendanceActionUrl(formRow.slug, token, "confirmed"),
          declineUrl: attendanceActionUrl(formRow.slug, token, "declined"),
          replyTo: notifyCfg.replyToEmail ?? null,
          discordInviteUrl: notifyCfg.discordInviteUrl ?? null,
          socialLinks: notifyCfg.socialLinks ?? null,
          footerNote: notifyCfg.emailFooterNote ?? null,
        });
        if (recipient.userId) {
          notifyCandidates.push({
            responseId: entry.leadRow.id,
            userId: recipient.userId,
            url: attendanceActionUrl(formRow.slug, token),
          });
        }
      }
    }

    if (emailItems.length === 0) {
      return {
        ok: false,
        error: "None of the targeted responses have a valid email address or resolvable Student ID.",
      };
    }

    const batch = await sendAttendanceEmailBatch(emailItems);
    await recordEmailStatus(batch.failed > 0 ? (batch.error ?? "Attendance email delivery had failures.") : null);

    const idsToMarkSent = new Set<string>();
    for (const leadId of batch.deliveredResponseIds) {
      const siblings = siblingIdsByLeadId.get(leadId) ?? [leadId];
      for (const sid of siblings) idsToMarkSent.add(sid);
    }

    if (idsToMarkSent.size > 0) {
      const now = new Date();
      await db
        .update(formResponses)
        .set({
          attendanceStatus: sql`coalesce(${formResponses.attendanceStatus}, 'pending')`,
          attendanceSentAt: now,
          attendanceSentCount: sql`${formResponses.attendanceSentCount} + 1`,
        })
        .where(and(eq(formResponses.formId, formRow.id), inArray(formResponses.id, [...idsToMarkSent])));
    }

    // Also notify matched Arena accounts via In-App + Discord DM (excluding email so we never double-email).
    let inAppSent = 0;
    let discordSent = 0;
    const urlByUserId = new Map<string, string>();
    for (const cand of notifyCandidates) {
      if (!batch.deliveredResponseIds.has(cand.responseId)) continue;
      if (!urlByUserId.has(cand.userId)) {
        urlByUserId.set(cand.userId, cand.url);
      }
    }
    if (urlByUserId.size > 0) {
      const locationText = schedule?.location ?? schedule?.modeLabel ?? null;
      const bodyParts = [
        `Please confirm whether you'll be attending ${formRow.title}.`,
        ...(schedule?.when ? [`When: ${schedule.when}`] : []),
        ...(locationText ? [`Where: ${locationText}`] : []),
        ...(customMessage ? [customMessage] : []),
      ];
      const notifyRes = await notifyMany([...urlByUserId.keys()], {
        category: "events",
        title: `Confirm attendance: ${formRow.title}`,
        body: bodyParts.join("\n"),
        url: "/notifications",
        urlByUserId,
        actorId: actor.id,
        onlyChannels: ["in_app", "discord"],
        skipRateLimit: true,
      });
      inAppSent = notifyRes.inApp;
      discordSent = notifyRes.discord;
    }

    await logAdmin(
      actor,
      "form.attendance.send",
      formRow.slug,
      `scope=${scope} responses=${batch.deliveredResponseIds.size} emails=${batch.sent} failed=${batch.failed} skipped=${skippedNoEmail} inApp=${inAppSent} discord=${discordSent} replyTo=${notifyCfg.replyToEmail ?? "none"}`,
    );
    revalidatePath(`/forms/${formRow.slug}/responses`);

    if (batch.sent === 0) {
      return { ok: false, error: batch.error ?? "Failed to send attendance confirmation emails." };
    }

    return {
      ok: true,
      emailsSent: batch.sent,
      emailsFailed: batch.failed,
      responsesReached: batch.deliveredResponseIds.size,
      skippedNoEmail,
      inAppSent,
      discordSent,
      replyToUsed: notifyCfg.replyToEmail ?? null,
      ...(batch.failed > 0 ? { warning: batch.error ?? `${batch.failed} email(s) failed to deliver.` } : {}),
    };
  } finally {
    await unlock(lockKey).catch(() => {});
  }
}

export type SubmitAttendanceResult =
  | {
      ok: true;
      status: AttendanceStatus;
      declineScope: AttendanceDeclineScope | null;
      updatedLabel: string;
      actorEmail: string | null;
      actorName: string | null;
      note: string | null;
    }
  | { ok: false; error: string };

/**
 * Public token-authenticated action invoked from `/forms/[slug]/attendance`.
 * Never mutates on GET (safe against email link scanners); allows confirming, declining
 * (either individual member or whole team), or changing anytime.
 * In `student_id` mode (shareable link lookup without login), enforces Option 1 guardrails:
 * confirming and team "Only I can't attend" are allowed, while full cancellation requires
 * Arena sign-in or the personal email link.
 */
export async function submitAttendanceConfirmationAction(input: {
  token: string;
  decision: AttendanceDecision;
  declineScope?: AttendanceDeclineScope | null;
  note?: string | null;
}): Promise<SubmitAttendanceResult> {
  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  if (!isAttendanceDecision(input?.decision)) {
    return { ok: false, error: "Invalid attendance choice." };
  }
  const nowMs = await serverNow();
  const verified = verifyAttendanceToken(input.token, nowMs);
  if (!verified) {
    return { ok: false, error: "This attendance link is invalid or has expired." };
  }

  const isStudentIdMode = verified.mode === "student_id";
  if (isStudentIdMode) {
    const reqHeaders = await headers();
    const ip = getTrustedClientIp(reqHeaders);
    const submitIpLimit = checkAttendanceLookupRateLimit(`att-submit:ip:${ip}`, 30, 60_000, nowMs);
    if (!submitIpLimit.allowed) {
      return {
        ok: false,
        error: `Too many confirmation updates. Please wait ${submitIpLimit.retryAfterSeconds}s and try again.`,
      };
    }
    const submitRespLimit = checkAttendanceLookupRateLimit(
      `att-submit:resp:${verified.responseId}:${verified.studentId ?? ""}`,
      8,
      60_000,
      nowMs,
    );
    if (!submitRespLimit.allowed) {
      return {
        ok: false,
        error: `Too many updates for this registration. Please wait ${submitRespLimit.retryAfterSeconds}s and try again.`,
      };
    }
  }

  const [formRow] = await db
    .select({
      id: forms.id,
      slug: forms.slug,
      title: forms.title,
      status: forms.status,
      closesAt: forms.closesAt,
      maxResponses: forms.maxResponses,
      maxUsers: forms.maxUsers,
      allowUserCapOverflow: forms.allowUserCapOverflow,
      schema: forms.schema,
      createdBy: forms.createdBy,
    })
    .from(forms)
    .where(and(eq(forms.id, verified.formId), isNull(forms.deletedAt)))
    .limit(1);
  if (!formRow) {
    return { ok: false, error: "This form is no longer available." };
  }

  if (isStudentIdMode && !(await isFormAttendanceShareEnabled(formRow.id))) {
    return {
      ok: false,
      error: "Self-service attendance confirmation is currently closed for this form. Please use your personal email link.",
    };
  }

  const [existing] = await db
    .select({
      id: formResponses.id,
      userId: formResponses.userId,
      respondentEmail: formResponses.respondentEmail,
      partySize: formResponses.partySize,
      answers: formResponses.answers,
      attendanceStatus: formResponses.attendanceStatus,
      attendanceDeclineScope: formResponses.attendanceDeclineScope,
      attendanceActorEmail: formResponses.attendanceActorEmail,
      attendanceActorName: formResponses.attendanceActorName,
      attendanceNote: formResponses.attendanceNote,
    })
    .from(formResponses)
    .where(and(eq(formResponses.id, verified.responseId), eq(formResponses.formId, formRow.id)))
    .limit(1);
  if (!existing) {
    return { ok: false, error: "We couldn't find this registration. It may have been removed." };
  }

  const cleanNote = typeof input.note === "string" ? input.note.trim().slice(0, 300) || null : null;
  const now = new Date(nowMs);
  const lookupEmail = existing.respondentEmail ?? (verified.email || null);
  const lockedTeam = await findLockedTeamForResponse(formRow.id, existing.userId, lookupEmail, verified.studentId);
  const targetIds = lockedTeam
    ? await resolveLockedTeamSiblingResponseIds(
        formRow.id,
        existing.id,
        existing.userId,
        lookupEmail,
        verified.studentId,
        lockedTeam.id,
      )
    : [existing.id];

  const teamFieldMap = detectFormTeamFieldMap(formRow.schema);
  const rawTeamName = teamFieldMap.teamNameFieldId ? existing.answers[teamFieldMap.teamNameFieldId] : undefined;
  const hasTeamName = typeof rawTeamName === "string" && rawTeamName.trim().length > 0;
  const isTeam =
    existing.partySize > 1 ||
    targetIds.length > 1 ||
    hasTeamName ||
    Boolean(lockedTeam && (lockedTeam.membersSnapshot.length > 1 || lockedTeam.name.trim().length > 0));

  const requestedScope = isTeam && isAttendanceDeclineScope(input.declineScope) ? input.declineScope : null;

  if (isStudentIdMode && !canStudentIdModeSubmit(input.decision, isTeam, requestedScope)) {
    return {
      ok: false,
      error: isTeam
        ? "To cancel attendance for the whole team, please sign in to Arena or use your personal email link."
        : "To cancel your attendance, please sign in to Arena or use your personal email link.",
    };
  }

  const actorEmail = isStudentIdMode ? null : verified.email;
  const actorName = isStudentIdMode ? `Student ID ${verified.studentId}` : verified.name;

  const { nextStatus, nextDeclineScope, noteToSave } = await runAttendanceUpdateWithCapacity({
    formRow,
    now,
    runUpdate: async (tx) => {
      const [fresh] = await tx
        .select({
          attendanceStatus: formResponses.attendanceStatus,
          attendanceDeclineScope: formResponses.attendanceDeclineScope,
          attendanceActorEmail: formResponses.attendanceActorEmail,
          attendanceActorName: formResponses.attendanceActorName,
          attendanceNote: formResponses.attendanceNote,
        })
        .from(formResponses)
        .where(and(eq(formResponses.id, existing.id), eq(formResponses.formId, formRow.id)))
        .limit(1);
      const cur = fresh ?? existing;
      const savedNote = isStudentIdMode && cleanNote === null ? cur.attendanceNote : cleanNote;

      let computedStatus: AttendanceStatus;
      let computedDeclineScope: AttendanceDeclineScope | null;

      if (input.decision === "confirmed") {
        computedStatus = "confirmed";
        // Preserve an existing individual member's absence when a *different* teammate confirms the team.
        const sameActorAsPrevious = isSameAttendanceActor(
          { email: cur.attendanceActorEmail, name: cur.attendanceActorName },
          { email: actorEmail, name: actorName, studentId: verified.studentId },
        );
        const hasPreviousActor = Boolean(cur.attendanceActorEmail || cur.attendanceActorName);
        const anotherTeammateMarkedOut =
          isTeam && cur.attendanceDeclineScope === "member" && hasPreviousActor && !sameActorAsPrevious;
        computedDeclineScope = anotherTeammateMarkedOut ? "member" : null;
      } else if (requestedScope === "member") {
        // Only this student can't attend — keep the team confirmed (if already confirmed) or pending so teammates can still attend.
        computedStatus = cur.attendanceStatus === "confirmed" ? "confirmed" : "pending";
        computedDeclineScope = "member";
      } else {
        computedStatus = "declined";
        computedDeclineScope = isTeam ? (requestedScope ?? "team") : null;
      }

      await tx
        .update(formResponses)
        .set({
          attendanceStatus: computedStatus,
          attendanceDeclineScope: computedDeclineScope,
          attendanceUpdatedAt: now,
          attendanceActorEmail: actorEmail,
          attendanceActorName: actorName,
          attendanceNote: savedNote,
        })
        .where(and(eq(formResponses.formId, formRow.id), inArray(formResponses.id, targetIds)));

      return { nextStatus: computedStatus, nextDeclineScope: computedDeclineScope, noteToSave: savedNote };
    },
  });

  revalidatePath("/forms");
  revalidatePath(`/forms/${formRow.slug}`);
  revalidatePath(`/forms/${formRow.slug}/responses`);
  revalidatePath(`/forms/${formRow.slug}/attendance`);

  return {
    ok: true,
    status: nextStatus,
    declineScope: nextDeclineScope,
    updatedLabel: dateTimeFmt.format(now),
    actorEmail,
    actorName,
    note: isStudentIdMode ? cleanNote : noteToSave,
  };
}

export type LookupAttendanceByStudentIdResult =
  | {
      ok: true;
      token: string;
      studentId: string;
      registrationLabel: string;
      teamName: string | null;
      partySize: number;
      isTeam: boolean;
      status: AttendanceStatus | null;
      declineScope: AttendanceDeclineScope | null;
      updatedLabel: string | null;
    }
  | { ok: false; error: string };

/**
 * Rate-limited self-service Student ID lookup for the shareable `/forms/[slug]/attendance` page.
 * Returns a short-lived `student_id`-scoped token and minimal non-PII registration details
 * (team name/size and current status — never emails, full names, or other teammates' notes).
 */
export async function lookupAttendanceByStudentIdAction(input: {
  formSlug: string;
  studentId: string;
}): Promise<LookupAttendanceByStudentIdResult> {
  const slug = typeof input?.formSlug === "string" ? input.formSlug.trim() : "";
  if (!slug || !isValidSlug(slug)) {
    return { ok: false, error: "Invalid form link." };
  }

  const cleanSid = normalizeStudentId(input?.studentId);
  if (!cleanSid) {
    return { ok: false, error: "Enter a valid 7–10 digit Student ID (for example, 20241012)." };
  }

  const [reqHeaders, nowMs] = await Promise.all([headers(), serverNow()]);
  const ip = getTrustedClientIp(reqHeaders);
  const missKey = `att-lookup:miss:${ip}:${slug}`;

  // Reject immediately before any DB query if this IP already exhausted its miss budget for this form.
  const missBlockedUntil = attendanceMissBlockedUntil.get(missKey);
  if (missBlockedUntil !== undefined) {
    if (missBlockedUntil > nowMs) {
      const waitSec = Math.max(1, Math.ceil((missBlockedUntil - nowMs) / 1000));
      return {
        ok: false,
        error: `Too many unsuccessful Student ID lookups. Please wait ${waitSec}s and try again.`,
      };
    }
    attendanceMissBlockedUntil.delete(missKey);
  }

  // Campus-NAT friendly ceilings for valid lookups, paired with the tighter miss budget above/below.
  const globalLimit = checkAttendanceLookupRateLimit(`att-lookup:global:${ip}`, 120, 60_000, nowMs);
  if (!globalLimit.allowed) {
    return {
      ok: false,
      error: `Too many lookup attempts. Please wait ${globalLimit.retryAfterSeconds}s and try again.`,
    };
  }
  const perFormLimit = checkAttendanceLookupRateLimit(`att-lookup:${ip}:${slug}`, 60, 60_000, nowMs);
  if (!perFormLimit.allowed) {
    return {
      ok: false,
      error: `Too many lookup attempts for this form. Please wait ${perFormLimit.retryAfterSeconds}s and try again.`,
    };
  }

  const [formRow] = await db
    .select({ id: forms.id, slug: forms.slug, schema: forms.schema })
    .from(forms)
    .where(and(eq(forms.slug, slug), isNull(forms.deletedAt)))
    .limit(1);
  if (!formRow) {
    return { ok: false, error: "This form is no longer available." };
  }

  if (!(await isFormAttendanceShareEnabled(formRow.id))) {
    return {
      ok: false,
      error: "Self-service attendance confirmation is not enabled for this form. Please use your personal email link.",
    };
  }

  const [responses, formedTeams] = await Promise.all([
    listFormResponsesForAttendance(formRow.id),
    listFormTeams(formRow.id),
  ]);
  const { entries } = buildCanonicalAttendanceEntries(formRow.schema, responses, formedTeams);
  const precomputed = precomputeAttendanceSchema(formRow.schema);

  let matched = findCanonicalEntryForStudentId(formRow.schema, entries, cleanSid, undefined, precomputed);
  if (!matched) {
    const matchedUsers = await resolveUsersForFormAttendance({
      emails: [],
      studentIds: [cleanSid],
      userIds: [],
    });
    const userMaps = buildAttendanceUserMaps(matchedUsers);
    const matchedUser = userMaps.byStudentId.get(cleanSid);
    if (matchedUser && !matchedUser.banned) {
      matched = findCanonicalEntryForStudentId(formRow.schema, entries, cleanSid, matchedUser, precomputed);
    }
  }

  if (!matched) {
    const missLimit = checkAttendanceLookupRateLimit(missKey, 15, 60_000, nowMs);
    if (!missLimit.allowed) {
      recordAttendanceMissCooldown(missKey, nowMs + missLimit.retryAfterSeconds * 1000, nowMs);
      return {
        ok: false,
        error: `Too many unsuccessful Student ID lookups. Please wait ${missLimit.retryAfterSeconds}s and try again.`,
      };
    }
    return {
      ok: false,
      error: "We couldn't find a registration matching that Student ID. Double-check the number, or sign in with your Arena account.",
    };
  }

  const teamName = matched.input.teamName?.trim() || null;
  const partySize = Math.max(1, matched.input.partySize ?? 1);
  const isTeam = partySize > 1 || Boolean(teamName);
  const token = makeAttendanceToken(
    {
      formId: formRow.id,
      responseId: matched.leadRow.id,
      email: "",
      mode: "student_id",
      studentId: cleanSid,
    },
    nowMs,
  );

  return {
    ok: true,
    token,
    studentId: cleanSid,
    registrationLabel: formatStudentIdRegistrationLabel(teamName, isTeam),
    teamName,
    partySize,
    isTeam,
    status: matched.leadRow.attendanceStatus,
    declineScope: matched.leadRow.attendanceDeclineScope ?? null,
    updatedLabel: matched.leadRow.attendanceUpdatedAt ? dateTimeFmt.format(matched.leadRow.attendanceUpdatedAt) : null,
  };
}

/** Enable or disable the public shareable `/forms/[slug]/attendance` link for a form. */
export async function setFormAttendanceShareEnabledAction(input: {
  formId: string;
  enabled: boolean;
}): Promise<{ ok: true; enabled: boolean } | { ok: false; error: string }> {
  const actor = await requireFormManager();
  const idParsed = uuid.safeParse(input?.formId);
  if (!idParsed.success) {
    return { ok: false, error: "Invalid form ID." };
  }
  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  const enabled = Boolean(input?.enabled);

  if (isTestUser(actor)) {
    await recordTestReaction(
      actor,
      "admin",
      "form.attendance.share",
      `[TEST MODE] Simulated ${enabled ? "enabling" : "disabling"} shareable attendance link`,
      { formId: idParsed.data, enabled },
    );
    return {
      ok: false,
      error: "[TEST MODE] Ephemeral test accounts cannot change shareable attendance link settings.",
    };
  }

  const [formRow] = await db
    .select({ id: forms.id, slug: forms.slug })
    .from(forms)
    .where(and(eq(forms.id, idParsed.data), isNull(forms.deletedAt)))
    .limit(1);
  if (!formRow) return { ok: false, error: "Form not found or is in Trash." };

  await setFormAttendanceShareEnabled(formRow.id, enabled);
  await logAdmin(actor, "form.attendance.share", formRow.slug, enabled ? "enabled" : "disabled");
  revalidatePath(`/forms/${formRow.slug}/responses`);
  revalidatePath(`/forms/${formRow.slug}/attendance`);

  return { ok: true, enabled };
}

/** Allow form managers to manually set or reset a response's attendance status (e.g. walk-in or verbal confirmation). */
export async function adminSetResponseAttendanceAction(input: {
  formId: string;
  responseId: string;
  status: AttendanceStatus | null;
  note?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await requireFormManager();
  const formParsed = uuid.safeParse(input?.formId);
  const respParsed = uuid.safeParse(input?.responseId);
  if (!formParsed.success || !respParsed.success) {
    return { ok: false, error: "Invalid form or response ID." };
  }
  const gate = await guardFeatureWrite("forms");
  if (!gate.ok) return { ok: false, error: gate.error };

  const status = input.status;
  if (status !== null && status !== "pending" && status !== "confirmed" && status !== "declined") {
    return { ok: false, error: "Invalid attendance status." };
  }

  if (isTestUser(actor)) {
    await recordTestReaction(
      actor,
      "admin",
      "form.attendance.set",
      `[TEST MODE] Simulated setting attendance status to ${status ?? "reset"}`,
      { formId: formParsed.data, responseId: respParsed.data, status },
    );
    return {
      ok: false,
      error: "[TEST MODE] Ephemeral test accounts cannot overwrite real attendance records.",
    };
  }

  const [formRow] = await db
    .select({
      id: forms.id,
      slug: forms.slug,
      title: forms.title,
      status: forms.status,
      closesAt: forms.closesAt,
      maxResponses: forms.maxResponses,
      maxUsers: forms.maxUsers,
      allowUserCapOverflow: forms.allowUserCapOverflow,
      schema: forms.schema,
      createdBy: forms.createdBy,
    })
    .from(forms)
    .where(and(eq(forms.id, formParsed.data), isNull(forms.deletedAt)))
    .limit(1);
  if (!formRow) return { ok: false, error: "Form not found." };

  const [existing] = await db
    .select({
      id: formResponses.id,
      userId: formResponses.userId,
      respondentEmail: formResponses.respondentEmail,
    })
    .from(formResponses)
    .where(and(eq(formResponses.id, respParsed.data), eq(formResponses.formId, formRow.id)))
    .limit(1);
  if (!existing) return { ok: false, error: "Response not found." };

  const targetIds = await resolveLockedTeamSiblingResponseIds(
    formRow.id,
    existing.id,
    existing.userId,
    existing.respondentEmail,
  );
  const now = new Date();
  const cleanNote = typeof input.note === "string" ? input.note.trim().slice(0, 300) || null : undefined;

  const updateSet =
    status === null
      ? {
          attendanceStatus: null,
          attendanceDeclineScope: null,
          attendanceUpdatedAt: null,
          attendanceActorEmail: null,
          attendanceActorName: null,
          attendanceNote: null,
        }
      : {
          attendanceStatus: status,
          attendanceDeclineScope: null,
          attendanceUpdatedAt: now,
          attendanceActorEmail: actor.email,
          attendanceActorName: `${actor.name} (Organizer)`,
          ...(cleanNote !== undefined ? { attendanceNote: cleanNote } : {}),
        };

  await runAttendanceUpdateWithCapacity({
    formRow,
    now,
    actorId: actor.id,
    runUpdate: async (tx) => {
      await tx
        .update(formResponses)
        .set(updateSet)
        .where(and(eq(formResponses.formId, formRow.id), inArray(formResponses.id, targetIds)));
    },
  });

  await logAdmin(
    actor,
    "form.attendance.set",
    formRow.slug,
    `response=${respParsed.data} status=${status ?? "reset"}`,
  );
  revalidatePath("/forms");
  revalidatePath(`/forms/${formRow.slug}`);
  revalidatePath(`/forms/${formRow.slug}/responses`);
  return { ok: true };
}

async function runAttendanceUpdateWithCapacity<T>(input: {
  formRow: {
    id: string;
    slug: string;
    title: string;
    status: FormStatus;
    closesAt: Date | null;
    maxResponses: number | null;
    maxUsers: number | null;
    allowUserCapOverflow: boolean;
    schema: FormSchema;
    createdBy: string | null;
  };
  now: Date;
  actorId?: string | null;
  runUpdate: (executor: Pick<typeof db, "select" | "update">) => Promise<T>;
}): Promise<T> {
  const { formRow, now, actorId, runUpdate } = input;
  const trackCapacity = Boolean(
    formRow.schema?.reopenOnDecline && (formRow.maxResponses != null || formRow.maxUsers != null),
  );

  const { result, capacityTransition } = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${formRow.id}))`);
    const beforeCounts = trackCapacity ? await queryFormCapacityCounts(tx, formRow.id, true) : null;
    const beforeState = beforeCounts ? evaluateFormAcceptingState(formRow, beforeCounts, now) : null;
    const updateResult = await runUpdate(tx);
    if (!trackCapacity || !beforeState) {
      return { result: updateResult, capacityTransition: null };
    }
    const afterCounts = await queryFormCapacityCounts(tx, formRow.id, true);
    const afterState = evaluateFormAcceptingState(formRow, afterCounts, now);
    const transition = detectCapacityTransition(beforeState, afterState);
    if (!transition) {
      return { result: updateResult, capacityTransition: null };
    }
    return {
      result: updateResult,
      capacityTransition: {
        transition,
        afterCounts,
        fullBy: !afterState.open && afterState.reason === "full" ? afterState.fullBy : undefined,
      },
    };
  });

  if (capacityTransition) {
    const notice = capacityTransition;
    after(async () => {
      await notifyFormCapacityTransition({
        transition: notice.transition,
        trigger: notice.transition === "reopened" ? "attendance_decline" : "attendance_restore",
        form: formRow,
        afterCounts: notice.afterCounts,
        fullBy: notice.fullBy,
        actorId,
      });
    });
  }

  return result;
}

