"use server";

import { and, eq, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, problems, solves } from "@/db";
import { currentUser } from "@/lib/auth";
import { GIT_GUD_TAGS } from "@/lib/gitgud";

export type GitGudResult =
  | { ok: true; problem: { key: string; name: string; rating: number; tags: string[] } }
  | { ok: false; error: string };

const input = z.object({
  rating: z.coerce.number().int().min(800).max(3500).multipleOf(100),
  tag: z.union([z.literal(""), z.enum(GIT_GUD_TAGS)]),
});

/** A random problem at the chosen rating that the member has never solved. */
export async function gitGud(form: FormData): Promise<GitGudResult> {
  const user = await currentUser();
  if (!user?.cfHandle) return { ok: false, error: "Link your Codeforces handle first." };
  const parsed = input.safeParse({ rating: form.get("rating"), tag: form.get("tag") ?? "" });
  if (!parsed.success) return { ok: false, error: "Pick a rating between 800 and 3500." };
  const { rating, tag } = parsed.data;
  const skip = String(form.get("skip") ?? "");

  const solved = db.select({ k: solves.problemKey }).from(solves).where(eq(solves.userId, user.id));
  const [problem] = await db
    .select({ key: problems.key, name: problems.name, rating: problems.rating, tags: problems.tags })
    .from(problems)
    .where(
      and(
        eq(problems.rating, rating),
        notInArray(problems.key, solved),
        skip ? sql`${problems.key} <> ${skip}` : undefined,
        tag ? sql`${tag} = any(${problems.tags})` : undefined,
        // Interactive / joke problems make poor practice picks.
        sql`not ('*special' = any(${problems.tags})) and not ('interactive' = any(${problems.tags}))`,
      ),
    )
    .orderBy(sql`random()`)
    .limit(1);

  if (!problem) {
    return { ok: false, error: tag ? `You've solved every ${rating} "${tag}" problem. Try another rating or topic!` : `You've solved every ${rating} problem. Legend.` };
  }
  return { ok: true, problem: { ...problem, rating: problem.rating ?? rating } };
}
