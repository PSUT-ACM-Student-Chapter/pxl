import { baseUrl } from "@/lib/base-url";
import { FORM_TEMPLATES, slugifyFormTitle, type FormTemplate } from "@/lib/form-schema";
import { listFormBlockTemplates, listFormTemplates, requireFormManager } from "@/lib/forms";
import { FormBuilder } from "../_components/FormBuilder";

export const metadata = {
  title: "New Form · PXL Arena",
};

export default async function NewFormPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  await requireFormManager();
  const sp = await searchParams;
  const [savedRows, savedBlockTemplates, appOrigin] = await Promise.all([
    listFormTemplates(),
    listFormBlockTemplates(),
    baseUrl(),
  ]);

  const savedTemplates: FormTemplate[] = savedRows.map((t) => ({
    id: t.id,
    name: t.name,
    blurb: t.blurb ?? "",
    category: t.category,
    access: t.access,
    title: t.title,
    description: t.description ?? "",
    confirmationMessage: t.confirmationMessage ?? "",
    schema: t.schema,
  }));

  const all = [...savedTemplates, ...FORM_TEMPLATES];
  const chosen = (sp.template && all.find((t) => t.id === sp.template)) || FORM_TEMPLATES[0];

  return (
    <div data-tour="forms-builder">
      <FormBuilder
        isNew
        appOrigin={appOrigin}
        savedTemplates={savedTemplates}
        savedBlockTemplates={savedBlockTemplates}
        initialTemplateId={chosen.id}
        initial={{
          slug: chosen.title ? slugifyFormTitle(chosen.title) : "",
          title: chosen.title,
          description: chosen.description,
          category: chosen.category,
          status: "draft",
          access: chosen.access,
          listed: true,
          allowMultiple: false,
          maxResponses: null,
          maxUsers: null,
          allowUserCapOverflow: false,
          closesAt: "",
          autoCreateTeamsOnClose: false,
          confirmationMessage: chosen.confirmationMessage,
          schema: chosen.schema,
        }}
      />
    </div>
  );
}
