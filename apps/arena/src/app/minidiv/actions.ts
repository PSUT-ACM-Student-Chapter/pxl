"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import { canManageIdeContest, createContestSession } from "@/lib/ide-contest";
import { cancelMinidiv, COUNTS, createMinidiv, DURATIONS, forceStartMinidiv, joinMinidiv, LETTERS_MODE, leaveMinidiv } from "@/lib/minidiv";
import { invalidateUnifiedContestsCache } from "@/lib/contests-unified";
import { normalizeDeliveryMode, normalizeProblemSource, normalizeVenue } from "@/lib/contests-unified-rules";
import { guardFeatureWrite } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";

export type MinidivState = { error?: string } | undefined;

const createSchema = z.object({
  title: z.string().trim().min(3, "Give it a name (3+ characters).").max(60),
  problemCount: z.coerce.number().refine((n) => (COUNTS as readonly number[]).includes(n)),
  durationMin: z.coerce.number().refine((n) => (DURATIONS as readonly number[]).includes(n)),
  ratingOffset: z.coerce.number().int().min(-300).max(500).multipleOf(100).default(100),
  tag: z.union([z.literal(""), z.enum(GIT_GUD_TAGS)]).default(""),
  mode: z.enum(["rating", "letters"]).default("rating"),
  letterDiv: z.enum(["any", "div1", "div2", "div3", "div4"]).default("any"),
  // The exact start picked in the form (ISO). From 1 minute ahead (there's FORCE START for "now") to 7 days.
  startsAt: z.iso
    .datetime({ offset: true, error: "Pick a start date and time." })
    .transform((v) => new Date(v))
    .refine((d) => d.getTime() >= Date.now() + 60_000, "Pick a start time in the future.")
    .refine((d) => d.getTime() <= Date.now() + 7 * 86400_000, "Pick a start within the next 7 days."),
});

export async function create(_prev: MinidivState, form: FormData): Promise<MinidivState> {
  const write = await guardFeatureWrite("minidiv");
  if (!write.ok) return { error: write.error };
  const me = await requireMember();
  const parsed = createSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const { tag, mode, letterDiv, ...rest } = parsed.data;
  const deliveryMode = normalizeDeliveryMode(form.get("deliveryMode"), "online");
  const venue = normalizeVenue(form.get("venue"), deliveryMode);
  const problemSource = normalizeProblemSource(form.get("problemSource"), "codeforces");
  const letters = letterDiv === "any" ? LETTERS_MODE : `${LETTERS_MODE}:${letterDiv}`;
  const res = await createMinidiv(me.id, {
    ...rest,
    tag: mode === "letters" ? letters : tag || null,
    deliveryMode,
    venue,
    problemSource,
  });
  if (!res.ok) return { error: res.error };
  if (form.get("enableIdeContestMode") === "1" && (await canManageIdeContest(me))) {
    await createContestSession({
      title: `Mini Div: ${rest.title}`,
      createdById: me.id,
      scope: "minidiv",
      targetMinidivId: res.id,
      strictMode: form.get("enableIdeStrictMode") === "1",
      startsAt: rest.startsAt,
      durationMinutes: rest.durationMin,
    }).catch((e) => console.error("[minidiv] contest mode creation failed", e));
  }
  invalidateUnifiedContestsCache();
  revalidatePath("/minidiv");
  revalidatePath("/contests");
  redirect(`/minidiv/${res.id}`);
}

const id = z.string().uuid();

export async function join(form: FormData) {
  const me = await requireMember();
  const mid = id.parse(form.get("id"));
  const res = await joinMinidiv(mid, me.id);
  if (!res.ok) redirect(`/minidiv/${mid}?e=${encodeURIComponent(res.error)}`);
  trackServer(me.id, "minidiv_joined", {}, { isTestAccount: Boolean(me.testExpiresAt) });
  invalidateUnifiedContestsCache();
  revalidatePath(`/minidiv/${mid}`);
  revalidatePath("/contests");
}

export async function leave(form: FormData) {
  const me = await requireMember();
  const mid = id.parse(form.get("id"));
  await leaveMinidiv(mid, me.id);
  invalidateUnifiedContestsCache();
  revalidatePath(`/minidiv/${mid}`);
  revalidatePath("/contests");
}

export async function cancel(form: FormData) {
  const me = await requireMember();
  const mid = id.parse(form.get("id"));
  await cancelMinidiv(mid, me.id);
  invalidateUnifiedContestsCache();
  revalidatePath(`/minidiv/${mid}`);
  revalidatePath("/contests");
}

/** The host or an admin starts the lobby now. */
export async function forceStart(form: FormData) {
  const me = await requireMember();
  const mid = id.parse(form.get("id"));
  const res = await forceStartMinidiv(mid, me);
  invalidateUnifiedContestsCache();
  revalidatePath(`/minidiv/${mid}`);
  revalidatePath("/minidiv");
  revalidatePath("/contests");
  if (!res.ok) redirect(`/minidiv/${mid}?e=${encodeURIComponent(res.error)}`);
}
