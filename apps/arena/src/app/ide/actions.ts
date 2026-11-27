"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, traineeNotes } from "@/db";
import { requireMember } from "@/lib/auth";
import { saveTraineeNote } from "@/lib/coach-notebook";
import { isLanguage, LIMITS, parseFileName, problemFromLink } from "@/lib/ide";
import {
  canPublishTemplate,
  createFile,
  emptyTrash,
  fileForProblem,
  getFile,
  isTemplateKind,
  purgeFile,
  restoreFile,
  saveFile,
  saveSamples,
  saveUserTemplate,
  setSharing,
  setTemplateKind,
  sharedFile,
  trashFile,
} from "@/lib/ide-files";
import { splitLabelled } from "@/lib/track-input";

const MAX_UPLOAD_BYTES = 512_000;

const fileData = z.object({
  title: z.string().max(80),
  language: z.enum(["cpp", "java", "python"]),
  code: z.string().max(LIMITS.codeChars),
  stdin: z.string().max(LIMITS.inputChars),
  tests: z.array(z.object({ input: z.string().max(LIMITS.inputChars), expected: z.string().max(LIMITS.inputChars) })).max(LIMITS.tests),
});

/**
 * A new file. Supports uploading a local file (.cpp/.java/.py) or tying
 * the file to a Codeforces problem link.
 */
export async function newFile(form: FormData) {
  const me = await requireMember();
  const raw = String(form.get("language"));
  const uploaded = form.get("upload");
  const hasUpload = uploaded instanceof File && uploaded.size > 0;
  let language = isLanguage(raw) ? raw : "cpp";
  let title = String(form.get("title") ?? "").trim().slice(0, 80);
  let code: string | undefined;

  if (hasUpload) {
    if (uploaded.size > MAX_UPLOAD_BYTES) redirect("/ide?upload=big");
    const parsed = parseFileName(uploaded.name, { requireFile: true });
    if (!parsed.ok) redirect(`/ide?ext=${encodeURIComponent(parsed.ext)}`);
    if (parsed.language) language = parsed.language;
    if (!title) title = parsed.base.slice(0, 80);
    code = (await uploaded.text()).slice(0, LIMITS.codeChars);
  } else if (title) {
    const parsed = parseFileName(title);
    if (!parsed.ok) redirect(`/ide?ext=${encodeURIComponent(parsed.ext)}`);
    if (parsed.language) language = parsed.language;
    title = parsed.base.slice(0, 80);
  }

  const link = String(form.get("link") ?? "").trim();
  if (link) {
    const problem = problemFromLink(link);
    if (!problem) redirect("/ide?link=bad");
    const linkTitle = splitLabelled(link).label.slice(0, 80);
    redirect(`/ide/${await fileForProblem(me.id, problem, language, title || linkTitle)}`);
  }
  const id = await createFile(me.id, { title: title || "Untitled", language, ...(code !== undefined ? { code } : {}) });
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

/** Move a file to trash (restorable from /ide). */
export async function deleteFileAction(form: FormData) {
  const me = await requireMember();
  await trashFile(z.string().uuid().parse(form.get("id")), me.id);
  redirect("/ide");
}

export async function restoreFileAction(form: FormData) {
  const me = await requireMember();
  await restoreFile(z.string().uuid().parse(form.get("id")), me.id);
  revalidatePath("/ide");
}

export async function purgeFileAction(form: FormData) {
  const me = await requireMember();
  await purgeFile(z.string().uuid().parse(form.get("id")), me.id);
  revalidatePath("/ide");
}

export async function emptyTrashAction() {
  const me = await requireMember();
  await emptyTrash(me.id);
  revalidatePath("/ide");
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

/** Publish or unpublish an IDE file in the club templates library (coaches, trainers and admins). */
export async function setTemplateKindAction(id: string, rawKind: string) {
  const me = await requireMember();
  if (!(await canPublishTemplate(me))) return null;
  const kind = rawKind && isTemplateKind(rawKind) ? rawKind : null;
  const res = await setTemplateKind(z.string().uuid().parse(id), me.id, kind);
  revalidatePath("/ide");
  return res;
}

/** Copy someone's shared file (or a club template) into your own files. */
export async function copySharedAction(form: FormData) {
  const me = await requireMember();
  const shared = await sharedFile(String(form.get("token") ?? ""));
  if (!shared) redirect("/ide");
  const f = shared.file;
  const id = await createFile(me.id, { title: `${f.title} (copy)`, language: f.language, problemKey: f.problemKey, code: f.code, stdin: f.stdin, tests: f.tests });
  redirect(`/ide/${id}`);
}

const cheatSheetSnippet = z.object({
  title: z.string().max(120),
  code: z.string().max(LIMITS.codeChars),
});

/** Append an IDE file's code into the member's Coach Mode cheat sheet (CHEAT_SHEET.TXT). */
export async function appendToCheatSheetAction(title: string, code: string) {
  const me = await requireMember();
  const parsed = cheatSheetSnippet.safeParse({ title, code });
  if (!parsed.success) return { ok: false as const, error: "Snippet is too large." };
  const snippet = parsed.data.code.trim();
  if (!snippet) return { ok: false as const, error: "Nothing to add." };
  const [existing] = await db
    .select({ body: traineeNotes.body })
    .from(traineeNotes)
    .where(and(eq(traineeNotes.userId, me.id), eq(traineeNotes.kind, "cheatsheet")))
    .limit(1);
  const header = `// --- ${parsed.data.title.trim().slice(0, 80) || "Snippet"} ---\n`;
  const combined = `${existing?.body ? `${existing.body.trimEnd()}\n\n` : ""}${header}${snippet}`;
  if (combined.length > 20_000) return { ok: false as const, error: "Cheat sheet is full (20,000 char limit)." };
  const res = await saveTraineeNote({ id: me.id, isAdmin: me.isAdmin }, { kind: "cheatsheet", problemKey: null, body: combined });
  if ("error" in res) return { ok: false as const, error: res.error };
  revalidatePath("/coach", "layout");
  return { ok: true as const };
}

/** Open a runnable Arena IDE file pre-filled with a cheat sheet so the member can compile and test it. */
export async function testCheatSheetAction(form: FormData) {
  const me = await requireMember();
  const raw = String(form.get("language") ?? "cpp");
  const language = isLanguage(raw) ? raw : "cpp";
  const body = String(form.get("body") ?? "").slice(0, LIMITS.codeChars);
  const title = String(form.get("title") ?? "Cheat sheet test").trim().slice(0, 80) || "Cheat sheet test";
  const id = await createFile(me.id, { title, language, code: body });
  redirect(`/ide/${id}`);
}

const templateInput = z.object({
  language: z.enum(["cpp", "java", "python"]),
  code: z.string().max(LIMITS.codeChars).nullable(),
});

/** Save (or clear) the member's default starter template for a language on their profile. */
export async function saveDefaultTemplateAction(language: string, code: string | null) {
  const me = await requireMember();
  const parsed = templateInput.safeParse({ language, code });
  if (!parsed.success) return { ok: false as const, error: "Invalid template." };
  await saveUserTemplate(me.id, parsed.data.language, parsed.data.code);
  revalidatePath("/ide");
  return { ok: true as const };
}

export async function clearDefaultTemplateAction(form: FormData) {
  const me = await requireMember();
  const language = String(form.get("language") ?? "");
  if (isLanguage(language)) await saveUserTemplate(me.id, language, null);
  revalidatePath("/ide");
}
