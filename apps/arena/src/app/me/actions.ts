"use server";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { db, handleChecks, solves, trackStudents, users } from "@/db";
import { requireUser } from "@/lib/auth";
import { BATCH_MIN_YEAR } from "@/lib/batch";
import { bustTag } from "@/lib/cache";
import * as cf from "@/lib/cf";
import { encrypt } from "@/lib/crypto";
import { invalidateIdeTokenUserCache } from "@/lib/ide-contest";
import { evaluateBadges } from "@/lib/badges";
import { getUserNotifyContext, recordNotificationEvent, sanitizeNotifySource, updateUserNotifyPrefs } from "@/lib/notify";
import { type NotifyCategory, visibleCategoriesForRoles } from "@/lib/notify-rules";
import { checkFeature } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { semesterFor } from "@/lib/semesters";
import { importMember } from "@/lib/sync";
import { getTrack } from "@/lib/tracks";
import { confirmHandleCheck, startHandleCheck } from "@/lib/verify";
import { HandlePollThrottle } from "@/lib/verify-poll-throttle";
import { onMemberWrappedProfileChanged, syncNewMemberIntoWrapped } from "@/lib/wrapped";

export type FormState = { error?: string; ok?: string } | undefined;

export type PollHandleResult = {
  status: "verified" | "pending" | "judging" | "expired" | "no_check" | "cf_down" | "taken" | "throttled";
  message: string;
};

const ONBOARDING_DISMISS_COOKIE = "pxl_onboarding_dismissed";
const pollThrottle = new HandlePollThrottle({ userGapMs: 10_000, globalGapMs: 5_000, maxTrackedUsers: 500 });

async function clearOnboardingDismissCookie() {
  try {
    (await cookies()).set(ONBOARDING_DISMISS_COOKIE, "", {
      path: "/",
      maxAge: 0,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  } catch {
    // Non-fatal if cookies() is unavailable in a background context.
  }
}

function scheduleHandleImport(userId: string) {
  bustTag("boards");
  // Importing a long Codeforces history can take a few seconds: do it after responding.
  after(async () => {
    try {
      await importMember(userId);
      await evaluateBadges([userId]);
    } catch (e) {
      console.error("[me] import failed", e);
    }
    try {
      await syncNewMemberIntoWrapped(userId);
    } catch (e) {
      console.error("[me] wrapped sync failed", e);
    }
  });
}

export async function startCheck(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const res = await startHandleCheck(user.id, String(form.get("handle") ?? ""), {
    isTestAccount: Boolean(user.testExpiresAt),
    isRelink: Boolean(user.cfHandle),
  });
  revalidatePath("/me");
  revalidatePath("/");
  return res.ok ? undefined : { error: res.error };
}

export async function confirmCheck(): Promise<FormState> {
  const user = await requireUser();
  if (!pollThrottle.tryAcquireManual(user.id)) {
    return { error: "Already checking Codeforces for your handle — wait a second." };
  }
  try {
    const res = await confirmHandleCheck(user.id, {
      isTestAccount: Boolean(user.testExpiresAt),
      isRelink: Boolean(user.cfHandle),
    });
    if (!res.ok) return { error: res.error };
    if (res.claimed !== false) scheduleHandleImport(user.id);
    await clearOnboardingDismissCookie();
    revalidatePath("/", "layout");
    return { ok: "Handle verified! PXL is importing your Codeforces history — refresh in a few seconds." };
  } finally {
    pollThrottle.releaseManual(user.id);
  }
}

/** Gentle, globally budgeted polling action used by the Home inline onboarding card while waiting for a CF compile error. */
export async function pollHandleCheck(): Promise<PollHandleResult> {
  const user = await requireUser();
  if (user.cfHandle) {
    await clearOnboardingDismissCookie();
    return { status: "verified", message: `Verified as ${user.cfHandle}!` };
  }
  // Enforce in-memory per-user + global limits BEFORE querying Postgres or Codeforces.
  if (!pollThrottle.tryAcquirePoll(user.id)) {
    return { status: "throttled", message: "Waiting for the next check window…" };
  }
  let ranExternalCall = false;
  try {
    const [check] = await db
      .select({ expiresAt: handleChecks.expiresAt })
      .from(handleChecks)
      .where(eq(handleChecks.userId, user.id))
      .limit(1);
    if (!check) {
      return { status: "no_check", message: "No check in progress. Start again." };
    }
    ranExternalCall = true;
    const res = await confirmHandleCheck(user.id, {
      isTestAccount: Boolean(user.testExpiresAt),
      isRelink: false,
      silentPoll: true,
    });
    if (res.ok) {
      pollThrottle.clearUser(user.id);
      if (res.claimed !== false) scheduleHandleImport(user.id);
      await clearOnboardingDismissCookie();
      revalidatePath("/", "layout");
      return { status: "verified", message: "Handle verified! Importing your Codeforces history…" };
    }
    return { status: res.status ?? "pending", message: res.error };
  } finally {
    pollThrottle.releasePoll(user.id, ranExternalCall);
  }
}

export async function cancelCheck() {
  const user = await requireUser();
  await db.delete(handleChecks).where(eq(handleChecks.userId, user.id));
  pollThrottle.clearUser(user.id);
  revalidatePath("/me");
  revalidatePath("/");
}

const onboardingTrackSchema = z.string().trim().regex(/^[a-z0-9-]{1,40}$/);

/** Inline Step 2 action for the Home onboarding card: saves batch + optional self-selected training track without navigating away. */
export async function saveOnboardingProfile(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsedBatch = z.coerce.number().int().min(BATCH_MIN_YEAR).max(new Date().getFullYear()).safeParse(String(form.get("batch") ?? ""));
  if (!parsedBatch.success) return { error: "Pick your university batch (the year you joined PSUT)." };

  const trackTouched = form.get("trackTouched") === "1";
  const rawTrack = String(form.get("track") ?? "").trim();
  let trackSlug: string | null = null;
  let updateTrack = false;

  if (trackTouched || rawTrack) {
    const trainingGate = await checkFeature("training");
    if (!trainingGate.writable) {
      if (rawTrack) return { error: "Training enrollment is currently read-only or unavailable." };
    } else {
      updateTrack = true;
      if (rawTrack) {
        const parsedTrack = onboardingTrackSchema.safeParse(rawTrack);
        if (!parsedTrack.success) return { error: "Invalid training track selection." };
        const track = await getTrack(parsedTrack.data);
        if (!track) return { error: "That training track is no longer available." };
        trackSlug = track.slug;
      }
    }
  }

  const semester = updateTrack ? await semesterFor(null) : null;
  await db.transaction(async (tx) => {
    await tx.update(users).set({ batch: parsedBatch.data }).where(eq(users.id, user.id));
    if (semester) {
      // Only replace the student's own self-selected track row; never wipe trainer-assigned enrollments.
      await tx
        .delete(trackStudents)
        .where(
          and(
            eq(trackStudents.semesterId, semester.id),
            eq(trackStudents.userId, user.id),
            eq(trackStudents.addedBy, user.id),
          ),
        );
      if (trackSlug) {
        await tx
          .insert(trackStudents)
          .values({ semesterId: semester.id, trackSlug, userId: user.id, addedBy: user.id })
          .onConflictDoNothing();
      }
    }
  });

  if (user.batch !== parsedBatch.data) {
    trackServer(
      user.id,
      "batch_selected",
      { batch: parsedBatch.data, is_first_time: user.batch == null, source: "home_onboarding" },
      { isTestAccount: Boolean(user.testExpiresAt), $set: { batch: parsedBatch.data } },
    );
  }
  bustTag("boards");
  after(async () => {
    try {
      await onMemberWrappedProfileChanged(user.id);
    } catch (e) {
      console.error("[me] wrapped profile refresh failed", e);
    }
  });
  revalidatePath("/");
  revalidatePath("/me");
  if (updateTrack) revalidatePath("/training");
  return { ok: trackSlug ? "Saved your batch and training track!" : "Saved your batch!" };
}

export async function saveBatch(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = z.coerce.number().int().min(BATCH_MIN_YEAR).max(new Date().getFullYear()).safeParse(String(form.get("batch") ?? ""));
  if (!parsed.success) return { error: "Pick your batch (the year you joined PSUT)." };
  await db.update(users).set({ batch: parsed.data }).where(eq(users.id, user.id));
  if (user.batch !== parsed.data) {
    trackServer(
      user.id,
      "batch_selected",
      { batch: parsed.data, is_first_time: user.batch == null },
      { isTestAccount: Boolean(user.testExpiresAt), $set: { batch: parsed.data } },
    );
  }
  bustTag("boards");
  after(async () => {
    try {
      await onMemberWrappedProfileChanged(user.id);
    } catch (e) {
      console.error("[me] wrapped profile refresh failed", e);
    }
  });
  revalidatePath("/me");
  revalidatePath("/");
  if (user.cfHandle) revalidatePath(`/u/${user.cfHandle}`);
  if (user.cfHandle && !user.hidden) redirect(`/leaderboard?scope=batch:${parsed.data}&joined=1`);
  return { ok: "Batch saved." };
}

export async function savePrivacy(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const hidden = form.get("hidden") === "on";
  await db.update(users).set({ hidden }).where(eq(users.id, user.id));
  bustTag("boards");
  after(async () => {
    try {
      await onMemberWrappedProfileChanged(user.id);
    } catch (e) {
      console.error("[me] wrapped profile refresh failed", e);
    }
  });
  revalidatePath("/me");
  revalidatePath("/");
  if (user.cfHandle) revalidatePath(`/u/${user.cfHandle}`);
  return { ok: hidden ? "You are now hidden from public scoreboards and profiles." : "Your profile is visible on public scoreboards." };
}

export async function logoutEverywhere() {
  const user = await requireUser();
  await db.update(users).set({ sessionVersion: user.sessionVersion + 1 }).where(eq(users.id, user.id));
  invalidateIdeTokenUserCache(user.id);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Optional Codeforces API key (counts private group / mashup solves)
// ---------------------------------------------------------------------------

const keySchema = z.object({
  key: z.string().trim().regex(/^[A-Za-z0-9]{20,64}$/, "That doesn't look like a Codeforces API key."),
  secret: z.string().trim().regex(/^[A-Za-z0-9]{20,64}$/, "That doesn't look like a Codeforces API secret."),
});

export async function connectApiKey(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!user.cfHandle) return { error: "Link your handle first." };
  const parsed = keySchema.safeParse({ key: form.get("key"), secret: form.get("secret") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const auth = { key: parsed.data.key, secret: parsed.data.secret };
  try {
    await cf.userStatus(user.cfHandle, 1, 1, auth);
  } catch (e) {
    const msg = e instanceof cf.CfError ? e.message : "";
    return { error: /apiKey|apiSig|Incorrect/i.test(msg) ? "Codeforces rejected that key/secret pair. Copy both again." : "Codeforces didn't answer. Try again in a minute." };
  }
  await db.update(users).set({ cfApiKeyEnc: encrypt(JSON.stringify(auth)) }).where(eq(users.id, user.id));
  // Re-import everything with the key (can take a little while for big histories).
  after(async () => {
    try {
      await importMember(user.id);
      await evaluateBadges([user.id]);
    } catch (e) {
      console.error("[me] key re-import failed", e);
    }
  });
  revalidatePath("/me");
  return { ok: "Connected! PXL is re-importing your history with the key. Your profile updates within a minute." };
}

export async function disconnectApiKey() {
  const user = await requireUser();
  // Forget what only the key could see.
  await db.delete(solves).where(and(eq(solves.userId, user.id), eq(solves.private, true)));
  const [{ last }] = await db
    .select({ last: sql<string | null>`max(${solves.solvedAt})` })
    .from(solves)
    .where(eq(solves.userId, user.id));
  await db
    .update(users)
    .set({ cfApiKeyEnc: null, lastSolvedAt: last ? new Date(last) : null })
    .where(eq(users.id, user.id));
  revalidatePath("/me");
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Notification preferences (/me#notifications)
// ---------------------------------------------------------------------------

export async function saveNotificationPrefs(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const ctx = await getUserNotifyContext(user);
  const visible = visibleCategoriesForRoles(ctx.roles);

  const categories: Partial<Record<NotifyCategory, { inApp: boolean; discord: boolean; email: boolean }>> = {};
  for (const cat of visible) {
    categories[cat] = {
      inApp: form.get(`cat:${cat}:inApp`) === "on",
      discord: form.get(`cat:${cat}:discord`) === "on",
      email: form.get(`cat:${cat}:email`) === "on",
    };
  }

  const allowedSlugs = new Set(ctx.enrolledTracks.map((t) => t.slug));
  const mutedTracks = [
    ...new Set(
      form
        .getAll("mutedTrack")
        .map((v) => String(v))
        .filter((slug) => allowedSlugs.has(slug)),
    ),
  ];

  const source = sanitizeNotifySource(String(form.get("source") ?? ""), "me");
  await updateUserNotifyPrefs(user.id, {
    categories,
    mutedTracks,
    discordFallbackToEmail: form.get("discordFallbackToEmail") === "on",
  });
  await recordNotificationEvent(user.id, "prefs_updated", source);
  const disabledEmail = visible.filter((cat) => categories[cat]?.email === false);
  const disabledDiscord = visible.filter((cat) => categories[cat]?.discord === false);
  trackServer(
    user.id,
    "notification_prefs_updated",
    {
      source,
      disabled_email_categories: disabledEmail,
      disabled_discord_categories: disabledDiscord,
      muted_tracks_count: mutedTracks.length,
      discord_fallback_to_email: form.get("discordFallbackToEmail") === "on",
    },
    { isTestAccount: Boolean(user.testExpiresAt) },
  );
  revalidatePath("/me");
  return { ok: "Notification preferences saved." };
}

