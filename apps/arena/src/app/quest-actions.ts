"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { evaluateBadges } from "@/lib/badges";
import { checkDaily } from "@/lib/daily";
import { discordTick } from "@/lib/discord";
import { GIT_GUD_TAGS, MAX_POSITIONS, parsePositions, positionsTag, ratingRange } from "@/lib/gitgud";
import { abandonQuest, checkQuest, rerollQuest, rollQuest } from "@/lib/quests";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

async function member() {
  const user = await currentUser();
  return user?.cfHandle ? (user as typeof user & { cfHandle: string }) : null;
}

const rating = z.coerce.number().int().min(800).max(3500).multipleOf(100);

/** "Make it my gitgud" from Gimme / Upsolve / Retry / the TLE sheet. */
export async function questThis(form: FormData): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Link your Codeforces handle first." };
  const key = z.string().regex(/^\d+-[A-Z]\d?$/).safeParse(form.get("problem"));
  if (!key.success) return { ok: false, error: "Unknown problem." };
  // Picked from a rating range (the TLE sheet): keep the range, so the rating stays hidden.
  const from = rating.safeParse(form.get("from"));
  const to = rating.safeParse(form.get("to"));
  const res = from.success && to.success ? await rollQuest(me, from.data, null, { fixedKey: key.data, ratingTo: to.data }) : await rollQuest(me, 800, null, { fixedKey: key.data });
  revalidatePath("/gitgud");
  return res.ok ? { ok: true, message: "It's your gitgud now. The clock is running!" } : res;
}

const rollInput = z.object({
  rating,
  // The top of a range ("1400 to 1700"); missing = just `rating`.
  ratingTo: rating.optional(),
  tag: z.union([z.literal(""), z.enum(GIT_GUD_TAGS)]),
});

export async function roll(form: FormData): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Link your Codeforces handle first." };
  const parsed = rollInput.safeParse({ rating: form.get("rating"), ratingTo: form.get("ratingTo") || undefined, tag: form.get("tag") ?? "" });
  if (!parsed.success) return { ok: false, error: "Pick ratings between 800 and 3500." };
  const { from, to } = ratingRange(parsed.data.rating, parsed.data.ratingTo);
  const res = await rollQuest(me, from, parsed.data.tag || null, { ratingTo: to });
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

/**
 * BY LETTER: a gitgud at one of the picked division + letter pairs (e.g. a
 * Div. 2 C or a Div. 3 E), chosen at random, instead of a rating.
 */
export async function rollByLetter(form: FormData): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Link your Codeforces handle first." };
  const raw = form.getAll("pick").map(String).slice(0, MAX_POSITIONS);
  const picks = parsePositions(`@${raw.join(",")}`);
  if (!raw.length || !picks) return { ok: false, error: "Add at least one division and letter." };
  const res = await rollQuest(me, 800, positionsTag(picks));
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
