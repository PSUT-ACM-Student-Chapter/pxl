import { notFound } from "next/navigation";
import { baseUrl } from "@/lib/base-url";
import { getFormBySlug, listFormBlockTemplates, requireFormManager } from "@/lib/forms";
import { getReminderRulesForScope } from "@/lib/reminders";
import { toAmmanInput } from "@/lib/track-input";
import { FormBuilder } from "../../_components/FormBuilder";

export const metadata = {
  title: "Edit Form · PXL Arena",
};

export default async function EditFormPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireFormManager();
  const { slug } = await params;
  const [found, savedBlockTemplates, appOrigin] = await Promise.all([
    getFormBySlug(slug),
    listFormBlockTemplates(),
    baseUrl(),
  ]);
  if (!found) notFound();

  const { form, responseCount } = found;
  const rules = await getReminderRulesForScope(form.id);
  const nudgeRule = rules.get("form_deadline_nudge");

  return (
    <FormBuilder
      appOrigin={appOrigin}
      responseCount={responseCount}
      savedBlockTemplates={savedBlockTemplates}
      initial={{
        id: form.id,
        slug: form.slug,
        title: form.title,
        description: form.description ?? "",
        category: form.category,
        status: form.status,
        access: form.access,
        listed: form.listed,
        allowMultiple: form.allowMultiple,
        maxResponses: form.maxResponses,
        maxUsers: form.maxUsers,
        allowUserCapOverflow: form.allowUserCapOverflow,
        closesAt: form.closesAt ? toAmmanInput(form.closesAt) : "",
        autoCreateTeamsOnClose: form.autoCreateTeamsOnClose,
        confirmationMessage: form.confirmationMessage ?? "",
        deadlineNudge: nudgeRule
          ? {
              enabled: nudgeRule.enabled,
              hoursBefore: nudgeRule.threshold,
              cooldownHours: nudgeRule.cooldownHours,
              customNote: nudgeRule.customNote ?? "",
            }
          : undefined,
        schema: form.schema,
      }}
    />
  );
}
