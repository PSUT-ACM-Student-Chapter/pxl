"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { evaluateBadges } from "@/lib/badges";
import { checkDaily } from "@/lib/daily";
import { discordTick } from "@/lib/discord";
import { DIVISIONS, GIT_GUD_TAGS, LETTERS, positionTag } from "@/lib/gitgud";
import { abandonQuest, checkQuest, rerollQuest, rollQuest } from "@/lib/quests";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

async function member() {
  const user = await currentUser();
  return user?.cfHandle ? (user as typeof user & { cfHandle: string }) : null;
}

/** "Make it my gitgud" from Gimme / Upsolve / Retry. */
export async function questThis(form: FormData): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Link your Codeforces handle first." };
  const key = z.string().regex(/^\d+-[A-Z]\d?$/).safeParse(form.get("problem"));
  if (!key.success) return { ok: false, error: "Unknown problem." };
  const res = await rollQuest(me, 800, null, key.data);
  revalidatePath("/gitgud");
  return res.ok ? { ok: true, message: "It's your gitgud now. The clock is running!" } : res;
}

const rollInput = z.object({
  rating: z.coerce.number().int().min(800).max(3500).multipleOf(100),
  tag: z.union([z.literal(""), z.enum(GIT_GUD_TAGS)]),
});

export async function roll(form: FormData): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Link your Codeforces handle first." };
  const parsed = rollInput.safeParse({ rating: form.get("rating"), tag: form.get("tag") ?? "" });
  if (!parsed.success) return { ok: false, error: "Pick a rating between 800 and 3500." };
  const res = await rollQuest(me, parsed.data.rating, parsed.data.tag || null);
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

const letterInput = z.object({
  div: z.enum(DIVISIONS.map((d) => d.id) as [string, ...string[]]),
  letter: z.enum(LETTERS),
});

/** BY LETTER: a gitgud at a division and letter (e.g. a Div. 2 D) instead of a rating. */
export async function rollByLetter(form: FormData): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Link your Codeforces handle first." };
  const parsed = letterInput.safeParse({ div: form.get("div"), letter: form.get("letter") });
  if (!parsed.success) return { ok: false, error: "Pick a division and a letter." };
  const res = await rollQuest(me, 800, positionTag(parsed.data.div as (typeof DIVISIONS)[number]["id"], parsed.data.letter));
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

export async function reroll(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await rerollQuest(me.id);
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

export async function abandon(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await abandonQuest(me.id);
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

export async function solvedIt(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await checkQuest(me);
  revalidatePath("/gitgud");
  if (!res.ok) return { ok: false, error: res.error };
  await evaluateBadges([me.id]).catch(() => {});
  return { ok: true, message: `+${res.gp} GP!` };
}

export async function solvedDaily(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await checkDaily(me);
  revalidatePath("/gitgud");
  revalidatePath("/daily");
  if (!res.ok) return res;
  await evaluateBadges([me.id]).catch(() => {});
  // A first blood shows up in Discord right away instead of at the next sync.
  after(() => discordTick().catch(() => {}));
  return { ok: true, message: `Recorded: ${res.tiers.join(", ")}.` };
}
