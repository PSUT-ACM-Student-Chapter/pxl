"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { evaluateBadges } from "@/lib/badges";
import { checkDaily } from "@/lib/daily";
import { discordTick } from "@/lib/discord";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import { abandonQuest, checkQuest, rerollQuest, rollQuest } from "@/lib/quests";
import { TRAINING_MODES, type TrainingMode } from "@/lib/scoring";
import { endTraining, startTraining, trainingSkip, trainingSolved } from "@/lib/training";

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

// ---------------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------------

const trainingInput = z.object({
  mode: z.enum(Object.keys(TRAINING_MODES) as [TrainingMode, ...TrainingMode[]]),
  rating: z.coerce.number().int().min(800).max(3500).multipleOf(100),
});

export async function trainStart(form: FormData): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Link your Codeforces handle first." };
  const parsed = trainingInput.safeParse({ mode: form.get("mode"), rating: form.get("rating") });
  if (!parsed.success) return { ok: false, error: "Pick a mode and a starting rating." };
  const res = await startTraining(me.id, parsed.data.mode, parsed.data.rating);
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

export async function trainSolved(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await trainingSolved(me);
  revalidatePath("/gitgud");
  if (!res.ok) return res;
  await evaluateBadges([me.id]).catch(() => {});
  return { ok: true, message: res.message };
}

export async function trainSkip(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await trainingSkip(me.id);
  revalidatePath("/gitgud");
  if (res.ok) await evaluateBadges([me.id]).catch(() => {});
  return res.ok ? { ok: true, message: res.message } : res;
}

export async function trainEnd(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  await endTraining(me.id);
  revalidatePath("/gitgud");
  await evaluateBadges([me.id]).catch(() => {});
  return { ok: true, message: "Training ended." };
}
