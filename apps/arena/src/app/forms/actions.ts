"use server";

import { and, count, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db, formResponses, forms, formTemplates } from "@/db";
import { logAdmin } from "@/lib/admin";
import { currentUser } from "@/lib/auth";
import {
  detectFlowIssues,
  FORM_ACCESS,
  FORM_CATEGORIES,
  FORM_STATUSES,
  formSchemaValidator,
  isValidSlug,
  slugifyFormTitle,
  validateSubmission,
  type FormAccess,
  type FormCategory,
  type FormSchema,
  type FormStatus,
} from "@/lib/form-schema";
import { formAcceptingState, requireFormManager, uniqueFormSlug } from "@/lib/forms";
import { notifyMany, resolveAudienceIds } from "@/lib/notify";
import { ammanDateTime } from "@/lib/track-input";

const uuid = z.string().uuid();
const categoryValues = Object.keys(FORM_CATEGORIES) as [FormCategory, ...FormCategory[]];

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
  closesAt: z.string().trim().max(40).optional(),
  confirmationMessage: z.string().trim().max(2000).optional(),
  notifyMembers: z.boolean().optional(),
  forceEmail: z.boolean().optional(),
  schema: formSchemaValidator,
});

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
  closesAt?: string;
  confirmationMessage?: string;
  notifyMembers?: boolean;
  forceEmail?: boolean;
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
  const slug = await uniqueFormSlug(desiredSlug || data.title, data.id);

  const queueFormNotice = (formId: string, finalSlug: string) => {
    if (!data.notifyMembers || data.status !== "open") return;
    after(async () => {
      const ids = (await resolveAudienceIds("all")).filter((uid) => uid !== actor.id);
      if (!ids.length) return;
      await notifyMany(ids, {
        category: "events",
        title: `New Form: ${data.title}`,
        body: data.description || `A new ${FORM_CATEGORIES[data.category].label.toLowerCase()} form is now open on PXL Arena.`,
        url: `/forms/${finalSlug}`,
        actorId: actor.id,
        forceEmail: Boolean(data.forceEmail && (actor.isAdmin || actor.isCommittee)),
        dedupeKey: `form:open:${formId}:${Math.floor(Date.now() / 300_000)}`,
      });
    });
  };

  if (data.id) {
    const [existing] = await db.select({ id: forms.id, slug: forms.slug }).from(forms).where(eq(forms.id, data.id));
    if (!existing) return { ok: false, error: "That form no longer exists." };

    await db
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
        closesAt: closesAtDate,
        confirmationMessage: data.confirmationMessage || null,
        schema: data.schema,
        updatedBy: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(forms.id, existing.id));

    await logAdmin(actor, "form.update", slug, `${data.title} (${data.status})`);
    queueFormNotice(existing.id, slug);
    revalidatePath("/forms");
    revalidatePath(`/forms/${existing.slug}`);
    revalidatePath(`/forms/${slug}`);
    revalidatePath(`/forms/${slug}/edit`);
    revalidatePath(`/forms/${slug}/responses`);
    return { ok: true, id: existing.id, slug };
  }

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
      closesAt: closesAtDate,
      confirmationMessage: data.confirmationMessage || null,
      schema: data.schema,
      createdBy: actor.id,
      updatedBy: actor.id,
    })
    .returning({ id: forms.id, slug: forms.slug });

  await logAdmin(actor, "form.create", created.slug, `${data.title} (${data.status})`);
  queueFormNotice(created.id, created.slug);
  revalidatePath("/forms");
  return { ok: true, id: created.id, slug: created.slug };
}

export async function setFormStatusAction(formData: FormData) {
  const actor = await requireFormManager();
  const id = uuid.parse(formData.get("id"));
  const status = z.enum(FORM_STATUSES).parse(formData.get("status"));
  const [updated] = await db
    .update(forms)
    .set({ status, updatedBy: actor.id, updatedAt: new Date() })
    .where(eq(forms.id, id))
    .returning({ slug: forms.slug, title: forms.title });
  if (updated) {
    await logAdmin(actor, "form.status", updated.slug, `${updated.title} → ${status}`);
    revalidatePath("/forms");
    revalidatePath(`/forms/${updated.slug}`);
    revalidatePath(`/forms/${updated.slug}/responses`);
  }
}

export async function duplicateFormAction(formData: FormData) {
  const actor = await requireFormManager();
  const id = uuid.parse(formData.get("id"));
  const [orig] = await db.select().from(forms).where(eq(forms.id, id));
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
    closesAt: null,
    confirmationMessage: orig.confirmationMessage,
    schema: orig.schema,
    createdBy: actor.id,
    updatedBy: actor.id,
  });
  await logAdmin(actor, "form.duplicate", slug, `from ${orig.slug}`);
  revalidatePath("/forms");
}

export async function deleteFormAction(formData: FormData) {
  const actor = await requireFormManager();
  const id = uuid.parse(formData.get("id"));
  const [removed] = await db.delete(forms).where(eq(forms.id, id)).returning({ slug: forms.slug, title: forms.title });
  if (removed) {
    await logAdmin(actor, "form.delete", removed.slug, removed.title);
    revalidatePath("/forms");
    revalidatePath(`/forms/${removed.slug}`);
  }
}

export async function deleteResponseAction(formData: FormData) {
  const actor = await requireFormManager();
  const responseId = uuid.parse(formData.get("responseId"));
  const slug = String(formData.get("slug") ?? "");
  const [removed] = await db
    .delete(formResponses)
    .where(eq(formResponses.id, responseId))
    .returning({ id: formResponses.id, respondentEmail: formResponses.respondentEmail });
  if (removed) {
    await logAdmin(actor, "form.response.delete", slug || removed.id, removed.respondentEmail ?? "anonymous");
    if (slug) revalidatePath(`/forms/${slug}/responses`);
    revalidatePath("/forms");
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
  const id = uuid.parse(formData.get("id"));
  const [form] = await db.select().from(forms).where(eq(forms.id, id));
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

// ---------------------------------------------------------------------------
// Student / Public form submission
// ---------------------------------------------------------------------------

export type SubmitFormResult =
  | { ok: true; confirmationMessage: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string>; firstErrorSectionId?: string | null };

export async function submitFormResponseAction(
  slug: string,
  rawAnswers: Record<string, unknown>,
): Promise<SubmitFormResult> {
  const [form] = await db.select().from(forms).where(eq(forms.slug, slug));
  if (!form) return { ok: false, error: "This form could not be found." };

  const user = await currentUser();
  if (form.access === "signed_in" && !user) {
    return { ok: false, error: "Please sign in with your PSUT Google account to submit this form." };
  }

  const validated = validateSubmission(form.schema, rawAnswers);
  if (!validated.ok) {
    return {
      ok: false,
      error: "Please fix the highlighted fields before submitting.",
      fieldErrors: validated.errors,
      firstErrorSectionId: validated.firstErrorSectionId,
    };
  }

  const txResult = await db.transaction(async (tx) => {
    const [{ n }] = await tx
      .select({ n: count() })
      .from(formResponses)
      .where(eq(formResponses.formId, form.id));

    const accepting = formAcceptingState(form, n);
    if (!accepting.open) {
      const msg =
        accepting.reason === "full"
          ? "This form has reached its maximum number of responses."
          : accepting.reason === "expired"
            ? "The deadline for this form has passed."
            : "This form is no longer accepting responses.";
      return { ok: false as const, error: msg };
    }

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

    await tx.insert(formResponses).values({
      formId: form.id,
      userId: user?.id ?? null,
      respondentName: user?.name ?? null,
      respondentEmail: user?.email ?? null,
      answers: validated.answers,
    });
    return { ok: true as const };
  });

  if (!txResult.ok) return txResult;

  revalidatePath("/forms");
  revalidatePath(`/forms/${form.slug}`);
  revalidatePath(`/forms/${form.slug}/responses`);

  return {
    ok: true,
    confirmationMessage: form.confirmationMessage?.trim() || "Thanks! Your response has been recorded.",
  };
}
