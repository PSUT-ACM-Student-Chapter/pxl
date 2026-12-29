"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireMember, requireUser } from "@/lib/auth";
import { accept, createChallenge, createHostBlindDuel, DURATIONS, resign, respond } from "@/lib/duels";
import { guardFeatureWrite } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";

export type ChallengeState = { error?: string } | undefined;

const baseDuelSchema = z.object({
  targetRating: z.coerce.number().int().min(800).max(3500).multipleOf(100).optional(),
  durationMin: z.coerce.number().refine((n) => (DURATIONS as readonly number[]).includes(n)),
  rated: z.boolean(),
  ideContestMode: z.boolean().default(false),
  ideStrictMode: z.boolean().default(false),
  problemInput: z.string().trim().max(240).optional(),
});

const requireProblemOrRating = <T extends z.ZodTypeAny>(schema: T) =>
  schema.refine(
    (d: unknown) => {
      const v = d as { problemInput?: string; targetRating?: number };
      return Boolean(v.problemInput) || v.targetRating != null;
    },
    { message: "Pick a target rating or choose a Codeforces problem." },
  );

const challengeSchema = requireProblemOrRating(
  baseDuelSchema.extend({
    opponentHandle: z.string().trim().min(1, "Pick an opponent.").max(30),
  }),
);

const hostBlindSchema = requireProblemOrRating(
  baseDuelSchema.extend({
    player1Handle: z.string().trim().min(1, "Pick Player 1.").max(30),
    player2Handle: z.string().trim().min(1, "Pick Player 2.").max(30),
  }),
);

export async function challenge(_prev: ChallengeState, form: FormData): Promise<ChallengeState> {
  const setupMode = form.get("setupMode") === "host" ? "host" : "direct";
  const me = setupMode === "host" ? await requireUser() : await requireMember();
  const write = await guardFeatureWrite("duels");
  if (!write.ok) return { error: write.error };
  const ideContestMode = form.get("ideContestMode") === "on";
  const rawProblem = String(form.get("problem") ?? "").trim();
  const rawRating = String(form.get("rating") ?? "").trim();

  if (setupMode === "host") {
    const parsed = hostBlindSchema.safeParse({
      player1Handle: form.get("player1"),
      player2Handle: form.get("player2"),
      targetRating: rawRating ? rawRating : undefined,
      durationMin: form.get("duration"),
      rated: form.get("rated") === "on",
      ideContestMode,
      ideStrictMode: ideContestMode && form.get("ideStrictMode") === "on",
      problemInput: rawProblem || undefined,
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
    const res = await createHostBlindDuel(me.id, parsed.data);
    if (!res.ok) return { error: res.error };
    revalidatePath("/duels");
    redirect(`/duels/${res.id}${res.note ? "?unrated=1" : ""}`);
  }

  const parsed = challengeSchema.safeParse({
    opponentHandle: form.get("opponent"),
    targetRating: rawRating ? rawRating : undefined,
    durationMin: form.get("duration"),
    rated: !rawProblem && form.get("rated") === "on",
    ideContestMode,
    ideStrictMode: ideContestMode && form.get("ideStrictMode") === "on",
    problemInput: rawProblem || undefined,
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
  const write = await guardFeatureWrite("duels");
  if (!write.ok) redirect(`/duels/${id}?e=${encodeURIComponent(write.error)}`);
  const res = await accept(id, me.id);
  if (!res.ok) redirect(`/duels/${id}?e=${encodeURIComponent(res.error)}`);
  trackServer(me.id, "duel_challenge_resolved", { status: res.started ? "accepted" : "ready", source: "web" }, { isTestAccount: Boolean(me.testExpiresAt) });
  redirect(`/duels/${id}`);
}

export async function declineDuel(form: FormData) {
  const me = await requireMember();
  const id = idSchema.parse(form.get("id"));
  const changed = await respond(id, me.id, "decline");
  if (changed) {
    trackServer(me.id, "duel_challenge_resolved", { status: "declined", source: "web" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  revalidatePath("/duels");
  revalidatePath(`/duels/${id}`);
}

export async function cancelDuel(form: FormData) {
  const me = await requireUser();
  const id = idSchema.parse(form.get("id"));
  const changed = await respond(id, me.id, "cancel");
  if (changed) {
    trackServer(me.id, "duel_challenge_resolved", { status: "canceled", source: "web" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  revalidatePath("/duels");
  revalidatePath(`/duels/${id}`);
}

export async function resignDuel(form: FormData) {
  const me = await requireMember();
  const id = idSchema.parse(form.get("id"));
  const outcome = await resign(id, me.id);
  if (outcome === "cancelled") {
    trackServer(me.id, "duel_challenge_resolved", { status: "canceled", source: "web" }, { isTestAccount: Boolean(me.testExpiresAt) });
  } else if (outcome === "resigned") {
    trackServer(me.id, "duel_resigned", { source: "web" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  revalidatePath(`/duels/${id}`);
}
