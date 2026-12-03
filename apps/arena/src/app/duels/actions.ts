"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { accept, createChallenge, DURATIONS, resign, respond } from "@/lib/duels";

export type ChallengeState = { error?: string } | undefined;

const challengeSchema = z.object({
  opponentHandle: z.string().trim().min(1, "Pick an opponent.").max(30),
  targetRating: z.coerce.number().int().min(800).max(3500).multipleOf(100),
  durationMin: z.coerce.number().refine((n) => (DURATIONS as readonly number[]).includes(n)),
  rated: z.boolean(),
  ideContestMode: z.boolean().default(false),
  ideStrictMode: z.boolean().default(false),
  problemKey: z.string().regex(/^\d+-[A-Z]\d?$/).optional(),
});

export async function challenge(_prev: ChallengeState, form: FormData): Promise<ChallengeState> {
  const me = await requireMember();
  const ideContestMode = form.get("ideContestMode") === "on";
  const parsed = challengeSchema.safeParse({
    opponentHandle: form.get("opponent"),
    targetRating: form.get("rating"),
    durationMin: form.get("duration"),
    rated: form.get("rated") === "on",
    ideContestMode,
    ideStrictMode: ideContestMode && form.get("ideStrictMode") === "on",
    problemKey: form.get("problem") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const res = await createChallenge(me.id, parsed.data);
  if (!res.ok) return { error: res.error };
  revalidatePath("/duels");
  redirect(`/duels/${res.id}${res.note ? "?unrated=1" : ""}`);
}

const idSchema = z.string().uuid();

export async function acceptDuel(form: FormData) {
  const me = await requireMember();
  const id = idSchema.parse(form.get("id"));
  const res = await accept(id, me.id);
  if (!res.ok) redirect(`/duels/${id}?e=${encodeURIComponent(res.error)}`);
  redirect(`/duels/${id}`);
}

export async function declineDuel(form: FormData) {
  const me = await requireMember();
  await respond(idSchema.parse(form.get("id")), me.id, "decline");
  revalidatePath("/duels");
}

export async function cancelDuel(form: FormData) {
  const me = await requireMember();
  await respond(idSchema.parse(form.get("id")), me.id, "cancel");
  revalidatePath("/duels");
}

export async function resignDuel(form: FormData) {
  const me = await requireMember();
  const id = idSchema.parse(form.get("id"));
  await resign(id, me.id);
  revalidatePath(`/duels/${id}`);
}
