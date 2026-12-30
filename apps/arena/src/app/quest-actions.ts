"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { evaluateBadges } from "@/lib/badges";
import { checkDaily } from "@/lib/daily";
import { discordTick } from "@/lib/discord";
import { GIT_GUD_TAGS, MAX_POSITIONS, parsePositions, positionsTag, ratingRange } from "@/lib/gitgud";
import { checkFeature } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { computeRatingDelta, daysSinceSignupBucket } from "@/lib/analytics-context";
import { abandonQuest, activeQuest, checkQuest, harderVersion, rerollQuest, rollHarderVersion, rollQuest, switchVersion } from "@/lib/quests";
import { serverNow } from "@/lib/clock";
import { ownedItems, shopCatalog, wallet } from "@/lib/shop";
import { buildPostSolveShopNudge, GP_BONUS_RATES, type PostSolveShopNudge } from "@/lib/shop-catalog";

/** `next`: after a solve, the harder version on offer (e.g. "C2"). */
export type ActionResult =
  | { ok: true; message?: string; next?: string; shopNudge?: PostSolveShopNudge | null; celebrationId?: string | null }
  | { ok: false; error: string };

async function buildSolveRewardExtras(me: { id: string; equipped: Record<string, string>; shopPrefs?: { pinnedItemId?: string | null } | null }) {
  const celebrationId = typeof me.equipped?.celebration === "string" ? me.equipped.celebration : null;
  try {
    const shopGate = await checkFeature("shop");
    if (!shopGate.visible) return { shopVisible: false, shopNudge: null, celebrationId };
    const [money, owned, nowMs] = await Promise.all([wallet(me.id), ownedItems(me.id), serverNow()]);
    const catalog = shopCatalog(new Date(nowMs));
    const shopNudge = buildPostSolveShopNudge({
      balance: money.balance,
      ownedIds: owned,
      pinnedItemId: me.shopPrefs?.pinnedItemId ?? null,
      catalog,
    });
    return { shopVisible: true, shopNudge, celebrationId };
  } catch {
    return { shopVisible: false, shopNudge: null, celebrationId };
  }
}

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
  if (res.ok) {
    const rolled = await activeQuest(me.id).catch(() => null);
    const delta = computeRatingDelta(rolled?.problemRating, me.cfRating);
    const signupBucket = daysSinceSignupBucket(me.createdAt);
    trackServer(
      me.id,
      "gitgud_rolled",
      {
        mode: "picked",
        has_tag: false,
        source: "web",
        ...(delta != null ? { rating_delta: delta } : {}),
        ...(signupBucket ? { days_since_signup_bucket: signupBucket } : {}),
      },
      { isTestAccount: Boolean(me.testExpiresAt) },
    );
  }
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
  if (res.ok) {
    const targetRating = to && to > from ? Math.round((from + to) / 2) : from;
    const delta = computeRatingDelta(targetRating, me.cfRating);
    const signupBucket = daysSinceSignupBucket(me.createdAt);
    trackServer(
      me.id,
      "gitgud_rolled",
      {
        mode: to && to > from ? "range" : "rating",
        has_tag: Boolean(parsed.data.tag),
        source: "web",
        ...(delta != null ? { rating_delta: delta } : {}),
        ...(signupBucket ? { days_since_signup_bucket: signupBucket } : {}),
      },
      { isTestAccount: Boolean(me.testExpiresAt) },
    );
  }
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
  if (res.ok) {
    const signupBucket = daysSinceSignupBucket(me.createdAt);
    trackServer(
      me.id,
      "gitgud_rolled",
      {
        mode: "letter",
        has_tag: false,
        source: "web",
        ...(signupBucket ? { days_since_signup_bucket: signupBucket } : {}),
      },
      { isTestAccount: Boolean(me.testExpiresAt) },
    );
  }
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

export async function reroll(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const current = await activeQuest(me.id).catch(() => null);
  const res = await rerollQuest(me.id);
  if (res.ok) {
    const delta = computeRatingDelta(current?.problemRating, current?.ratingAtRoll ?? me.cfRating);
    trackServer(
      me.id,
      "gitgud_rerolled",
      {
        source: "web",
        ...(delta != null ? { rating_delta: delta } : {}),
      },
      { isTestAccount: Boolean(me.testExpiresAt) },
    );
  }
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

export async function abandon(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const current = await activeQuest(me.id).catch(() => null);
  const res = await abandonQuest(me.id);
  if (res.ok) {
    const delta = computeRatingDelta(current?.problemRating, current?.ratingAtRoll ?? me.cfRating);
    const timeToCompleteMin = current ? Math.max(0, Math.round((Date.now() - current.rolledAt.getTime()) / 60_000)) : undefined;
    trackServer(
      me.id,
      "gitgud_completed",
      {
        outcome: "abandoned",
        source: "web",
        ...(delta != null ? { rating_delta: delta } : {}),
        ...(timeToCompleteMin != null ? { time_to_complete_min: timeToCompleteMin } : {}),
      },
      { isTestAccount: Boolean(me.testExpiresAt) },
    );
  }
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

export async function solvedIt(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const current = await activeQuest(me.id).catch(() => null);
  const res = await checkQuest(me);
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath("/gitgud");
  revalidatePath("/");
  const delta = computeRatingDelta(current?.problemRating, current?.ratingAtRoll ?? me.cfRating);
  const timeToCompleteMin = current ? Math.max(0, Math.round((Date.now() - current.rolledAt.getTime()) / 60_000)) : undefined;
  trackServer(
    me.id,
    "gitgud_completed",
    {
      outcome: "solved",
      gp_earned: res.gp,
      source: "web",
      ...(delta != null ? { rating_delta: delta } : {}),
      ...(timeToCompleteMin != null ? { time_to_complete_min: timeToCompleteMin } : {}),
    },
    { isTestAccount: Boolean(me.testExpiresAt) },
  );
  await evaluateBadges([me.id]).catch(() => {});
  // A solved BY LETTER split problem (C1) offers its next harder version (C2).
  const [harder, extras] = await Promise.all([harderVersion(me.id), buildSolveRewardExtras(me)]);
  return {
    ok: true,
    message: `+${res.gp} GP!`,
    next: harder?.next?.index,
    shopNudge: extras.shopNudge,
    celebrationId: extras.celebrationId,
  };
}

/** BY LETTER: switch the active gitgud to another version of its problem (C1 ⇄ C2). */
export async function switchTo(form: FormData): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const key = z.string().regex(/^\d+-[A-Z]\d$/).safeParse(form.get("problem"));
  if (!key.success) return { ok: false, error: "Unknown problem." };
  const res = await switchVersion(me.id, key.data);
  if (res.ok) {
    trackServer(me.id, "gitgud_version_switched", { source: "web" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

/** After a solve: the next harder version as a new gitgud. */
export async function harder(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await rollHarderVersion(me);
  if (res.ok) {
    trackServer(me.id, "gitgud_rolled", { mode: "harder_version", has_tag: false, source: "web" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  revalidatePath("/gitgud");
  return res.ok ? { ok: true } : res;
}

export async function solvedDaily(): Promise<ActionResult> {
  const me = await member();
  if (!me) return { ok: false, error: "Sign in first." };
  const res = await checkDaily(me);
  if (!res.ok) return res;
  revalidatePath("/gitgud");
  revalidatePath("/daily");
  revalidatePath("/");
  trackServer(
    me.id,
    "daily_checked",
    { tiers_count: res.tiers.length },
    { isTestAccount: Boolean(me.testExpiresAt) },
  );
  await evaluateBadges([me.id]).catch(() => {});
  // A first blood shows up in Discord right away instead of at the next sync.
  after(() => discordTick().catch(() => {}));
  const bonusGp = res.tiers.length * GP_BONUS_RATES.daily;
  const extras = await buildSolveRewardExtras(me);
  return {
    ok: true,
    message: extras.shopVisible
      ? `Recorded: ${res.tiers.join(", ")} (+${bonusGp} Shop GP!).`
      : `Recorded: ${res.tiers.join(", ")}.`,
    shopNudge: extras.shopNudge,
    celebrationId: extras.celebrationId,
  };
}
