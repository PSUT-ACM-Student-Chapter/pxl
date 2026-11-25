import { notFound } from "next/navigation";
import { getFormBySlug, requireFormManager } from "@/lib/forms";
import { toAmmanInput } from "@/lib/track-input";
import { FormBuilder } from "../../_components/FormBuilder";

export const metadata = {
  title: "Edit Form · PXL Arena",
};

export default async function EditFormPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireFormManager();
  const { slug } = await params;
  const found = await getFormBySlug(slug);
  if (!found) notFound();

  const { form, responseCount } = found;

  return (
    <FormBuilder
      responseCount={responseCount}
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
        closesAt: form.closesAt ? toAmmanInput(form.closesAt) : "",
        confirmationMessage: form.confirmationMessage ?? "",
        schema: form.schema,
      }}
    />
  );
}
