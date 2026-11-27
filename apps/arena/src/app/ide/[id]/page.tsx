import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { canPublishTemplate, getFile, getUserTemplates, withSamples } from "@/lib/ide-files";
import { currentTheme } from "@/lib/theme";
import { Workspace } from "../Workspace";

export const metadata: Metadata = { title: "PXL IDE · PXL Arena" };

export default async function IdeFile({ params }: PageProps<"/ide/[id]">) {
  const me = await requireMember();
  const { id } = await params;
  const found = await getFile(id, me.id);
  if (!found) notFound();
  const [file, theme, canPublish, userTemplates] = await Promise.all([withSamples(found), currentTheme(), canPublishTemplate(me), getUserTemplates(me.id)]);
  return (
    <Workspace
      file={{
        id: file.id,
        title: file.title,
        language: file.language,
        code: file.code,
        stdin: file.stdin,
        tests: file.tests,
        problemKey: file.problemKey,
        shareToken: file.shareToken,
        templateKind: file.templateKind,
      }}
      theme={theme}
      canPublish={canPublish}
      userTemplates={userTemplates}
    />
  );
}
