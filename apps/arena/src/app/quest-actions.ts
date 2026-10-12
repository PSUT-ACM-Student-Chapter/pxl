"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { evaluateBadges } from "@/lib/badges";
import { checkDaily } from "@/lib/daily";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import { abandonQuest, checkQuest, rerollQuest, rollQuest } from "@/lib/quests";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

async function member() {
  const user = await currentUser();
  return user?.cfHandle ? (user as typeof user & { cfHandle: string }) : null;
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
  revalidatePath("/");
  return res.ok ? { ok: true } : res;
}

export async function reroll(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await rerollQuest(me.id);
  revalidatePath("/");
  return res.ok ? { ok: true } : res;
}

export async function abandon(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  await abandonQuest(me.id);
  revalidatePath("/");
  return { ok: true };
}

export async function solvedIt(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await checkQuest(me);
  revalidatePath("/");
  if (!res.ok) return { ok: false, error: res.error };
  await evaluateBadges([me.id]).catch(() => {});
  return { ok: true, message: `+${res.gp} GP!` };
}

export async function solvedDaily(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await checkDaily(me);
  revalidatePath("/");
  revalidatePath("/daily");
  if (!res.ok) return res;
  await evaluateBadges([me.id]).catch(() => {});
  return { ok: true, message: `Recorded: ${res.tiers.join(", ")}.` };
}
