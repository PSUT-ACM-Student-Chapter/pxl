import "server-only";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { coaches, codeFiles, codeRuns, db, problemSamples, problems, publicRuns, trackTrainers, users } from "@/db";
import { type Language, LIMITS, TEMPLATES } from "./ide";

// PXL IDE files: each belongs to one member. A file can be shared as a
// read-only link (/ide/s/<token>), which anyone signed in can copy, or
// published as a club template by coaches/trainers/admins. Deleting moves a
// file to trash (deletedAt) for 30 days so it can be restored before expiry.

export type CodeFile = typeof codeFiles.$inferSelect;
export type Test = { input: string; expected: string };
export const TRASH_TTL_DAYS = 30;
export const TEMPLATE_KINDS = ["template", "trick", "cheatsheet", "starter"] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export const isTemplateKind = (v: unknown): v is TemplateKind => typeof v === "string" && (TEMPLATE_KINDS as readonly string[]).includes(v);

export async function listFiles(userId: string) {
  return db
    .select({
      id: codeFiles.id,
      title: codeFiles.title,
      language: codeFiles.language,
      problemKey: codeFiles.problemKey,
      updatedAt: codeFiles.updatedAt,
      shared: codeFiles.shareToken,
      templateKind: codeFiles.templateKind,
    })
    .from(codeFiles)
    .where(and(eq(codeFiles.userId, userId), isNull(codeFiles.deletedAt)))
    .orderBy(desc(codeFiles.updatedAt))
    .limit(200);
}

export async function listTrash(userId: string) {
  const cutoff = new Date(Date.now() - TRASH_TTL_DAYS * 86_400_000);
  return db
    .select({
      id: codeFiles.id,
      title: codeFiles.title,
      language: codeFiles.language,
      deletedAt: codeFiles.deletedAt,
    })
    .from(codeFiles)
    .where(and(eq(codeFiles.userId, userId), isNotNull(codeFiles.deletedAt), gte(codeFiles.deletedAt, cutoff)))
    .orderBy(desc(codeFiles.deletedAt))
    .limit(50);
}

export async function getFile(id: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [f] = await db.select().from(codeFiles).where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId), isNull(codeFiles.deletedAt)));
  return f ?? null;
}

export async function getUserTemplates(userId: string): Promise<Partial<Record<Language, string>>> {
  const [u] = await db.select({ ideTemplates: users.ideTemplates }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.ideTemplates ?? {};
}

export async function saveUserTemplate(userId: string, language: Language, code: string | null) {
  const trimmed = code?.trim() ? code.slice(0, LIMITS.codeChars) : null;
  const nextExpr =
    trimmed === null
      ? sql`${users.ideTemplates} - ${language}`
      : sql`${users.ideTemplates} || ${JSON.stringify({ [language]: trimmed })}::jsonb`;
  const [u] = await db
    .update(users)
    .set({ ideTemplates: nextExpr })
    .where(eq(users.id, userId))
    .returning({ ideTemplates: users.ideTemplates });
  return u?.ideTemplates ?? {};
}

export async function createFile(userId: string, input: { title: string; language: Language; problemKey?: string | null; code?: string; stdin?: string; tests?: Test[] }) {
  let code = input.code;
  if (code === undefined) {
    const custom = await getUserTemplates(userId);
    code = custom[input.language] ?? TEMPLATES[input.language];
  }
  const [f] = await db
    .insert(codeFiles)
    .values({
      userId,
      title: input.title.slice(0, 80) || "Untitled",
      language: input.language,
      code: code.slice(0, LIMITS.codeChars),
      stdin: (input.stdin ?? "").slice(0, LIMITS.inputChars),
      tests: input.tests ?? [],
      problemKey: input.problemKey ?? null,
    })
    .returning({ id: codeFiles.id });
  return f.id;
}

/** The member's file for a Codeforces problem (made on first open, titled after the problem unless a title is given). */
export async function fileForProblem(userId: string, problemKey: string, language: Language, title?: string) {
  const [existing] = await db
    .select({ id: codeFiles.id })
    .from(codeFiles)
    .where(and(eq(codeFiles.userId, userId), eq(codeFiles.problemKey, problemKey), isNull(codeFiles.deletedAt)))
    .orderBy(desc(codeFiles.updatedAt))
    .limit(1);
  if (existing) return existing.id;
  const [[p], tests] = await Promise.all([db.select({ name: problems.name }).from(problems).where(eq(problems.key, problemKey)), samplesFor(problemKey)]);
  return createFile(userId, { title: title || `${problemKey.replace("-", "")}${p ? ` · ${p.name}` : ""}`, language, problemKey, tests: tests ?? [] });
}

export async function saveFile(id: string, userId: string, data: { title: string; language: Language; code: string; stdin: string; tests: Test[] }) {
  const tests = data.tests.slice(0, LIMITS.tests).map((t) => ({ input: t.input.slice(0, LIMITS.inputChars), expected: t.expected.slice(0, LIMITS.inputChars) }));
  await db
    .update(codeFiles)
    .set({
      title: data.title.slice(0, 80) || "Untitled",
      language: data.language,
      code: data.code.slice(0, LIMITS.codeChars),
      stdin: data.stdin.slice(0, LIMITS.inputChars),
      tests,
      updatedAt: new Date(),
    })
    .where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId), isNull(codeFiles.deletedAt)));
}

/** Soft-delete a file into trash so the member can restore it if needed; prunes expired trash on the write path. */
export async function trashFile(id: string, userId: string) {
  const cutoff = new Date(Date.now() - TRASH_TTL_DAYS * 86_400_000);
  await Promise.all([
    db
      .update(codeFiles)
      .set({ deletedAt: new Date() })
      .where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId), isNull(codeFiles.deletedAt))),
    db.delete(codeFiles).where(and(eq(codeFiles.userId, userId), isNotNull(codeFiles.deletedAt), lt(codeFiles.deletedAt, cutoff))),
  ]);
}

export async function restoreFile(id: string, userId: string) {
  await db
    .update(codeFiles)
    .set({ deletedAt: null, updatedAt: new Date() })
    .where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId), isNotNull(codeFiles.deletedAt)));
}

/** Permanently remove a file that is already in trash. */
export async function purgeFile(id: string, userId: string) {
  await db.delete(codeFiles).where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId), isNotNull(codeFiles.deletedAt)));
}

export async function emptyTrash(userId: string) {
  await db.delete(codeFiles).where(and(eq(codeFiles.userId, userId), isNotNull(codeFiles.deletedAt)));
}

/** Turn the read-only share link on (returns its token; idempotent if already shared) or off. */
export async function setSharing(id: string, userId: string, on: boolean) {
  const freshToken = on ? randomBytes(12).toString("base64url") : null;
  const [f] = await db
    .update(codeFiles)
    .set(on ? { shareToken: sql`coalesce(${codeFiles.shareToken}, ${freshToken})` } : { shareToken: null, templateKind: null })
    .where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId), isNull(codeFiles.deletedAt)))
    .returning({ token: codeFiles.shareToken });
  return f?.token ?? null;
}

/** Admins, trainers and approved coaches can publish an IDE file to the club templates library. */
export async function canPublishTemplate(user: { id: string; isAdmin: boolean }) {
  if (user.isAdmin) return true;
  const [[trainer], [coach]] = await Promise.all([
    db.select({ id: trackTrainers.userId }).from(trackTrainers).where(eq(trackTrainers.userId, user.id)).limit(1),
    db.select({ id: coaches.userId }).from(coaches).where(and(eq(coaches.userId, user.id), isNotNull(coaches.approvedAt), isNull(coaches.leftAt))).limit(1),
  ]);
  return Boolean(trainer || coach);
}

/** Publish (or unpublish) an IDE file as a club template; publishing ensures it has a share token too. */
export async function setTemplateKind(id: string, userId: string, kind: TemplateKind | null) {
  const existing = await getFile(id, userId);
  if (!existing) return null;
  const shareToken = kind ? existing.shareToken ?? randomBytes(12).toString("base64url") : existing.shareToken;
  const [f] = await db
    .update(codeFiles)
    .set({ templateKind: kind, shareToken })
    .where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId), isNull(codeFiles.deletedAt)))
    .returning({ templateKind: codeFiles.templateKind, shareToken: codeFiles.shareToken });
  return f ?? null;
}

/** Club templates, tricks, cheat sheets and starters published by coaches/trainers. */
export async function listTemplates() {
  return db
    .select({
      id: codeFiles.id,
      title: codeFiles.title,
      language: codeFiles.language,
      templateKind: codeFiles.templateKind,
      shareToken: codeFiles.shareToken,
      updatedAt: codeFiles.updatedAt,
      owner: users.cfHandle,
    })
    .from(codeFiles)
    .innerJoin(users, eq(users.id, codeFiles.userId))
    .where(and(isNotNull(codeFiles.templateKind), isNotNull(codeFiles.shareToken), isNull(codeFiles.deletedAt)))
    .orderBy(desc(codeFiles.updatedAt))
    .limit(100);
}

export async function sharedFile(token: string) {
  if (!/^[A-Za-z0-9_-]{16}$/.test(token)) return null;
  const [f] = await db
    .select({ file: codeFiles, owner: users.cfHandle })
    .from(codeFiles)
    .innerJoin(users, eq(users.id, codeFiles.userId))
    .where(and(eq(codeFiles.shareToken, token), isNull(codeFiles.deletedAt)));
  return f ?? null;
}

/** Batch-load shared files by their /ide/s/<token> tokens (for embedding in lectures and coach feedback). */
export async function sharedFilesByTokens(tokens: string[]) {
  const valid = tokens.filter((t) => /^[A-Za-z0-9_-]{16}$/.test(t)).slice(0, 12);
  if (!valid.length) return [];
  const rows = await db
    .select({ file: codeFiles, owner: users.cfHandle })
    .from(codeFiles)
    .innerJoin(users, eq(users.id, codeFiles.userId))
    .where(and(inArray(codeFiles.shareToken, valid), isNull(codeFiles.deletedAt)));
  const byToken = new Map(rows.map((r) => [r.file.shareToken!, r]));
  return valid.map((t) => byToken.get(t)).filter((r): r is NonNullable<typeof r> => Boolean(r));
}

/** The shared sample tests for a problem, if someone imported them. */
export async function samplesFor(problemKey: string) {
  const [row] = await db.select({ tests: problemSamples.tests }).from(problemSamples).where(eq(problemSamples.problemKey, problemKey));
  return row?.tests ?? null;
}

/** Share imported samples for a problem in the problemset (the latest import wins). */
export async function saveSamples(problemKey: string, userId: string, tests: Test[]) {
  const [known] = await db.select({ key: problems.key }).from(problems).where(eq(problems.key, problemKey));
  if (!known || !tests.length) return false;
  const row = { tests: tests.slice(0, LIMITS.tests), addedBy: userId, updatedAt: new Date() };
  await db
    .insert(problemSamples)
    .values({ problemKey, ...row })
    .onConflictDoUpdate({ target: problemSamples.problemKey, set: row });
  return true;
}

/** A problem file with no tests yet gets the shared samples (when there are some). */
export async function withSamples(file: CodeFile) {
  if (!file.problemKey || file.tests.length) return file;
  const tests = await samplesFor(file.problemKey);
  if (!tests?.length) return file;
  await db.update(codeFiles).set({ tests }).where(eq(codeFiles.id, file.id));
  return { ...file, tests };
}

/** Runs in the last day and 30 days, by language, and how many files exist (admin stats). */
export async function ideUsage() {
  const day = new Date(Date.now() - 86400_000);
  const month = new Date(Date.now() - 30 * 86400_000);
  const [[today], [last30], langs, [files], [publicToday], [public30]] = await Promise.all([
    db.select({ n: count(), users: sql<number>`count(distinct ${codeRuns.userId})::int` }).from(codeRuns).where(gte(codeRuns.at, day)),
    db.select({ n: count(), users: sql<number>`count(distinct ${codeRuns.userId})::int`, ms: sql<number>`coalesce(sum(${codeRuns.ms}), 0)::int` }).from(codeRuns).where(gte(codeRuns.at, month)),
    db.select({ language: codeRuns.language, n: count() }).from(codeRuns).where(gte(codeRuns.at, month)).groupBy(codeRuns.language),
    db.select({ n: count() }).from(codeFiles),
    // The public IDE (ide.psutacm.com): visitors are a daily hash, so "visitors" is per day.
    db.select({ n: count(), visitors: sql<number>`count(distinct ${publicRuns.visitor})::int` }).from(publicRuns).where(gte(publicRuns.at, day)),
    db.select({ n: count(), ms: sql<number>`coalesce(sum(${publicRuns.ms}), 0)::int` }).from(publicRuns).where(gte(publicRuns.at, month)),
  ]);
  return { today, last30, langs, files: files.n, publicToday, public30 };
}
