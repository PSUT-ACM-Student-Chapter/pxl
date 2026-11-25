"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { isLanguage, LIMITS, problemFromLink } from "@/lib/ide";
import { createFile, deleteFile, fileForProblem, getFile, saveFile, saveSamples, setSharing, sharedFile } from "@/lib/ide-files";
import { splitLabelled } from "@/lib/track-input";

const fileData = z.object({
  title: z.string().max(80),
  language: z.enum(["cpp", "java", "python"]),
  code: z.string().max(LIMITS.codeChars),
  stdin: z.string().max(LIMITS.inputChars),
  tests: z.array(z.object({ input: z.string().max(LIMITS.inputChars), expected: z.string().max(LIMITS.inputChars) })).max(LIMITS.tests),
});

/**
 * A new file. With a Codeforces problem link it works like "Open in PXL IDE":
 * the file is tied to the problem (link, shared sample tests), and opening the
 * same problem again goes back to that file.
 */
export async function newFile(form: FormData) {
  const me = await requireMember();
  const raw = String(form.get("language"));
  const language = isLanguage(raw) ? raw : "cpp";
  const title = String(form.get("title") ?? "").trim().slice(0, 80);
  const link = String(form.get("link") ?? "").trim();
  if (link) {
    const problem = problemFromLink(link);
    if (!problem) redirect("/ide?link=bad");
    const linkTitle = splitLabelled(link).label.slice(0, 80);
    redirect(`/ide/${await fileForProblem(me.id, problem, language, title || linkTitle)}`);
  }
  const id = await createFile(me.id, { title: title || "Untitled", language });
  redirect(`/ide/${id}`);
}

/** Autosave from the editor. */
export async function saveFileAction(id: string, data: z.infer<typeof fileData>) {
  const me = await requireMember();
  const parsed = fileData.safeParse(data);
  if (!parsed.success) return { ok: false as const, error: "Too big to save." };
  await saveFile(z.string().uuid().parse(id), me.id, parsed.data);
  return { ok: true as const };
}

export async function deleteFileAction(form: FormData) {
  const me = await requireMember();
  await deleteFile(z.string().uuid().parse(form.get("id")), me.id);
  redirect("/ide");
}

/** After importing a problem's samples into a file: share them for that problem. */
export async function shareSamplesAction(id: string, tests: z.infer<typeof fileData>["tests"]) {
  const me = await requireMember();
  const file = await getFile(z.string().uuid().parse(id), me.id);
  const parsed = fileData.shape.tests.safeParse(tests);
  if (!file?.problemKey || !parsed.success) return false;
  return saveSamples(file.problemKey, me.id, parsed.data);
}

export async function shareAction(id: string, on: boolean) {
  const me = await requireMember();
  return setSharing(z.string().uuid().parse(id), me.id, on);
}

/** Copy someone's shared file into your own files. */
export async function copySharedAction(form: FormData) {
  const me = await requireMember();
  const shared = await sharedFile(String(form.get("token") ?? ""));
  if (!shared) redirect("/ide");
  const f = shared.file;
  const id = await createFile(me.id, { title: `${f.title} (copy)`, language: f.language, problemKey: f.problemKey, code: f.code, stdin: f.stdin, tests: f.tests });
  redirect(`/ide/${id}`);
}
