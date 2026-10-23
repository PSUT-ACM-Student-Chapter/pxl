import "server-only";
import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { codeFiles, codeRuns, db, problems, users } from "@/db";
import { type Language, LIMITS, TEMPLATES } from "./ide";

// PXL IDE files: each belongs to one member. A file can be shared as a
// read-only link (/ide/s/<token>), which anyone signed in can copy.

export type CodeFile = typeof codeFiles.$inferSelect;
export type Test = { input: string; expected: string };

export async function listFiles(userId: string) {
  return db
    .select({ id: codeFiles.id, title: codeFiles.title, language: codeFiles.language, problemKey: codeFiles.problemKey, updatedAt: codeFiles.updatedAt, shared: codeFiles.shareToken })
    .from(codeFiles)
    .where(eq(codeFiles.userId, userId))
    .orderBy(desc(codeFiles.updatedAt))
    .limit(200);
}

export async function getFile(id: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [f] = await db.select().from(codeFiles).where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId)));
  return f ?? null;
}

export async function createFile(userId: string, input: { title: string; language: Language; problemKey?: string | null; code?: string; stdin?: string; tests?: Test[] }) {
  const [f] = await db
    .insert(codeFiles)
    .values({
      userId,
      title: input.title.slice(0, 80) || "Untitled",
      language: input.language,
      code: input.code ?? TEMPLATES[input.language],
      stdin: input.stdin ?? "",
      tests: input.tests ?? [],
      problemKey: input.problemKey ?? null,
    })
    .returning({ id: codeFiles.id });
  return f.id;
}

/** The member's file for a Codeforces problem (made on first open, titled after the problem). */
export async function fileForProblem(userId: string, problemKey: string, language: Language) {
  const [existing] = await db
    .select({ id: codeFiles.id })
    .from(codeFiles)
    .where(and(eq(codeFiles.userId, userId), eq(codeFiles.problemKey, problemKey)))
    .orderBy(desc(codeFiles.updatedAt))
    .limit(1);
  if (existing) return existing.id;
  const [p] = await db.select({ name: problems.name }).from(problems).where(eq(problems.key, problemKey));
  return createFile(userId, { title: `${problemKey.replace("-", "")}${p ? ` · ${p.name}` : ""}`, language, problemKey });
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
    .where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId)));
}

export async function deleteFile(id: string, userId: string) {
  await db.delete(codeFiles).where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId)));
}

/** Turn the read-only share link on (returns its token) or off. */
export async function setSharing(id: string, userId: string, on: boolean) {
  const token = on ? randomBytes(12).toString("base64url") : null;
  const [f] = await db
    .update(codeFiles)
    .set({ shareToken: token })
    .where(and(eq(codeFiles.id, id), eq(codeFiles.userId, userId)))
    .returning({ token: codeFiles.shareToken });
  return f?.token ?? null;
}

export async function sharedFile(token: string) {
  if (!/^[A-Za-z0-9_-]{16}$/.test(token)) return null;
  const [f] = await db
    .select({ file: codeFiles, owner: users.cfHandle })
    .from(codeFiles)
    .innerJoin(users, eq(users.id, codeFiles.userId))
    .where(eq(codeFiles.shareToken, token));
  return f ?? null;
}

/** Runs in the last day and 30 days, by language, and how many files exist (admin stats). */
export async function ideUsage() {
  const day = new Date(Date.now() - 86400_000);
  const month = new Date(Date.now() - 30 * 86400_000);
  const [[today], [last30], langs, [files]] = await Promise.all([
    db.select({ n: count(), users: sql<number>`count(distinct ${codeRuns.userId})::int` }).from(codeRuns).where(gte(codeRuns.at, day)),
    db.select({ n: count(), users: sql<number>`count(distinct ${codeRuns.userId})::int`, ms: sql<number>`coalesce(sum(${codeRuns.ms}), 0)::int` }).from(codeRuns).where(gte(codeRuns.at, month)),
    db.select({ language: codeRuns.language, n: count() }).from(codeRuns).where(gte(codeRuns.at, month)).groupBy(codeRuns.language),
    db.select({ n: count() }).from(codeFiles),
  ]);
  return { today, last30, langs, files: files.n };
}
