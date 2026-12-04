import "server-only";
import { and, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, formResponses, forms, formTemplates, users } from "@/db";
import { requireUser, type User } from "./auth";
import { isValidSlug, slugifyFormTitle } from "./form-schema";
import { isCurrentHead } from "./semesters";

// Server-side queries and permissions for custom event / registration forms.
// Admins, current-semester heads of training, and committee members can create,
// edit and review forms.

export type FormRow = typeof forms.$inferSelect;
export type FormResponseRow = typeof formResponses.$inferSelect;
export type FormTemplateRow = typeof formTemplates.$inferSelect;

type FormActor = Pick<User, "id" | "isAdmin" | "isCommittee">;

/** Admins, committee members, and this semester's head(s) of training may manage forms. */
export async function canManageForms(user: FormActor | null | undefined): Promise<boolean> {
  if (!user) return false;
  if (user.isAdmin || user.isCommittee) return true;
  return isCurrentHead(user.id);
}

/** Require a signed-in form manager; anyone else is sent to /forms. */
export async function requireFormManager() {
  const user = await requireUser();
  if (!(await canManageForms(user))) redirect("/forms");
  return user;
}

export type AcceptingState =
  | { open: true }
  | { open: false; reason: "draft" | "closed" | "expired" | "full" };

export function formAcceptingState(
  form: Pick<FormRow, "status" | "closesAt" | "maxResponses">,
  responseCount: number,
  now = new Date(),
): AcceptingState {
  if (form.status === "draft") return { open: false, reason: "draft" };
  if (form.status === "closed") return { open: false, reason: "closed" };
  if (form.closesAt && form.closesAt <= now) return { open: false, reason: "expired" };
  if (form.maxResponses != null && responseCount >= form.maxResponses) return { open: false, reason: "full" };
  return { open: true };
}

/** Public directory of open, listed forms for students & visitors. */
export async function listPublicForms(userId?: string | null) {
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
      closesAt: forms.closesAt,
      createdAt: forms.createdAt,
      updatedAt: forms.updatedAt,
      responseCount: sql<number>`(select count(*)::int from ${formResponses} where ${formResponses.formId} = ${forms.id})`,
    })
    .from(forms)
    .where(and(eq(forms.status, "open"), eq(forms.listed, true)))
    .orderBy(desc(forms.updatedAt));

  let submittedIds = new Set<string>();
  if (userId && rows.length > 0) {
    const mine = await db
      .select({ formId: formResponses.formId })
      .from(formResponses)
      .where(and(eq(formResponses.userId, userId), inArray(formResponses.formId, rows.map((r) => r.id))));
    submittedIds = new Set(mine.map((m) => m.formId));
  }

  return rows.map((r) => ({ ...r, submittedByMe: submittedIds.has(r.id) }));
}

/** Full list of all forms (drafts, open, closed, unlisted) for form managers. */
export async function listManagedForms() {
  return db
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
      closesAt: forms.closesAt,
      createdAt: forms.createdAt,
      updatedAt: forms.updatedAt,
      creatorName: users.name,
      creatorHandle: users.cfHandle,
      responseCount: sql<number>`(select count(*)::int from ${formResponses} where ${formResponses.formId} = ${forms.id})`,
    })
    .from(forms)
    .leftJoin(users, eq(users.id, forms.createdBy))
    .orderBy(desc(forms.updatedAt));
}

export async function getFormBySlug(slug: string) {
  const [form] = await db.select().from(forms).where(eq(forms.slug, slug));
  if (!form) return null;
  const [{ n }] = await db
    .select({ n: count() })
    .from(formResponses)
    .where(eq(formResponses.formId, form.id));
  return { form, responseCount: n };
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

export async function listFormResponses(formId: string) {
  return db
    .select({
      id: formResponses.id,
      userId: formResponses.userId,
      respondentName: formResponses.respondentName,
      respondentEmail: formResponses.respondentEmail,
      answers: formResponses.answers,
      submittedAt: formResponses.submittedAt,
      userHandle: users.cfHandle,
      userName: users.name,
      userEmail: users.email,
      userRating: users.cfRating,
      userCreatedAt: users.createdAt,
      userBatch: users.batch,
      userLastSolvedAt: users.lastSolvedAt,
      userDiscordLinked: sql<boolean>`${users.discordId} is not null`,
      userKind: users.kind,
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

