import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getFile, withSamples } from "@/lib/ide-files";
import { currentTheme } from "@/lib/theme";
import { Workspace } from "../Workspace";

export const metadata: Metadata = { title: "PXL IDE · PXL Arena" };

export default async function IdeFile({ params }: PageProps<"/ide/[id]">) {
  const me = await requireMember();
  const { id } = await params;
  const found = await getFile(id, me.id);
  if (!found) notFound();
  const [file, theme] = await Promise.all([withSamples(found), currentTheme()]);
  return (
    <Workspace
      file={{ id: file.id, title: file.title, language: file.language, code: file.code, stdin: file.stdin, tests: file.tests, problemKey: file.problemKey, shareToken: file.shareToken }}
      theme={theme}
    />
  );
}
