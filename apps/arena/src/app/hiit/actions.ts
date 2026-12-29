"use server";

import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db, hiitChecks, hiitDays, hiitEditions } from "@/db";
import { logAdmin } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { trackServer } from "@/lib/posthog-server";
import { bustTag } from "@/lib/cache";
import { canManageHiit } from "@/lib/hiit";
import { HIIT_STATUSES, hiitDayDate, isIsoDate } from "@/lib/hiit-rules";
import { notifyMany, resolveAudienceIds } from "@/lib/notify";
import { readNotifyOverrides } from "@/lib/notify-rules";
import { refreshMember } from "@/lib/sync";
import { parseHints, parseProblemsBulk, semesterSlug } from "@/lib/track-input";
import { lookupCfProblems, saveSharedProblemRating } from "@/lib/tracks";
import { setArenaUndoToast } from "@/lib/undo-toast";

export type HiitState = { error?: string; ok?: string } | undefined;

const uuid = z.string().uuid();

const refreshHiit = () => {
  bustTag("hiit");
  revalidatePath("/hiit");
  revalidatePath("/hiit/manage");
  revalidatePath("/");
};

async function requireManager() {
  const user = await requireUser();
  if (!(await canManageHiit(user))) return null;
  return user;
}

/** Create a new HIIT edition (draft by default). */
export async function createEdition(_prev: HiitState, form: FormData): Promise<HiitState> {
  const user = await requireManager();
  if (!user) return { error: "Only trainers, heads of training, and admins can manage HIIT." };

  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  if (name.length < 3) return { error: "Give the edition a name (e.g. HIIT · Fall 2026)." };
  const rawSlug = String(form.get("slug") ?? "").trim();
  const slug = semesterSlug(rawSlug || name);
  if (!slug) return { error: "Could not derive a URL slug from that name." };

  const startsOn = String(form.get("startsOn") ?? "").trim();
  const endsOn = String(form.get("endsOn") ?? "").trim();
  if (!isIsoDate(startsOn) || !isIsoDate(endsOn)) return { error: "Pick valid start and end dates." };
  if (endsOn < startsOn) return { error: "End date must be on or after the start date." };

  const subtitle = String(form.get("subtitle") ?? "").trim().slice(0, 120) || "A question a day keeps the moon away";
  const description = String(form.get("description") ?? "").trim().slice(0, 1500) || null;
  const rawStatus = String(form.get("status") ?? "draft");
  const status = (HIIT_STATUSES as readonly string[]).includes(rawStatus) ? (rawStatus as (typeof HIIT_STATUSES)[number]) : "draft";

  try {
    await db.insert(hiitEditions).values({
      slug,
      name,
      subtitle,
      description,
      startsOn,
      endsOn,
      status,
      createdBy: user.id,
    });
  } catch {
    return { error: `An edition with slug "${slug}" already exists.` };
  }

  await logAdmin(user, "hiit.edition.create", slug, name);
  const overrides = readNotifyOverrides(form);
  if (status === "active" && form.get("notifyMembers") === "on") {
    after(async () => {
      const ids = (await resolveAudienceIds("all")).filter((uid) => uid !== user.id);
      if (!ids.length) return;
      await notifyMany(ids, {
        category: "events",
        title: overrides.title ?? `New HIIT Campaign: ${name}`,
        body: overrides.body ?? (description || `${subtitle} (${startsOn} → ${endsOn}). Join on PXL Arena!`),
        discordText: overrides.discordText,
        emailTemplate: overrides.emailTemplate,
        emailBannerLabel: overrides.emailBannerLabel,
        emailCtaLabel: overrides.emailCtaLabel,
        url: "/hiit",
        actorId: user.id,
        dedupeKey: `hiit:edition:${slug}`,
      });
    });
  }
  refreshHiit();
  return { ok: `Created "${name}".` };
}

/** Change an edition's status (draft / active / finished). */
export async function setEditionStatus(form: FormData) {
  const user = await requireManager();
  const id = uuid.safeParse(form.get("editionId"));
  const status = z.enum(HIIT_STATUSES).safeParse(form.get("status"));
  if (!user || !id.success || !status.success) return;

  await db.update(hiitEditions).set({ status: status.data }).where(eq(hiitEditions.id, id.data));
  await logAdmin(user, "hiit.edition.status", id.data, status.data);
  refreshHiit();
}

export async function deleteEdition(form: FormData) {
  const user = await requireManager();
  const id = uuid.safeParse(form.get("editionId"));
  if (!user || !id.success) return;
  const [trashed] = await db
    .update(hiitEditions)
    .set({ deletedAt: new Date() })
    .where(and(eq(hiitEditions.id, id.data), isNull(hiitEditions.deletedAt)))
    .returning({ name: hiitEditions.name });
  if (trashed) {
    await logAdmin(user, "hiit.edition.trash", id.data, trashed.name);
    await setArenaUndoToast({
      message: `Moved HIIT edition "${trashed.name}" to Trash (kept for 30 days).`,
      kind: "hiit_edition",
      id: id.data,
    });
  }
  refreshHiit();
}

/** Bulk-add daily questions (CF, Gym, Private Group, or external links) to an edition. */
export async function addHiitDays(_prev: HiitState, form: FormData): Promise<HiitState> {
  const user = await requireManager();
  if (!user) return { error: "Only trainers, heads of training, and admins can manage HIIT." };

  const editionId = uuid.safeParse(form.get("editionId"));
  if (!editionId.success) return { error: "Pick an edition first." };
  const [edition] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, editionId.data), isNull(hiitEditions.deletedAt)));
  if (!edition) return { error: "Edition not found." };

  const parsed = parseProblemsBulk(String(form.get("links") ?? ""), "homework");
  if ("error" in parsed) return { error: parsed.error };

  const keys = parsed.problems.map((p) => p.problemKey).filter((k): k is string => Boolean(k));
  const [cfMap, [maxDay]] = await Promise.all([
    lookupCfProblems(keys),
    db
      .select({ n: sql<number>`coalesce(max(${hiitDays.dayNumber}), 0)::int` })
      .from(hiitDays)
      .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt))),
  ]);

  let dayNum = maxDay?.n ?? 0;
  const rows = parsed.problems.map((p) => {
    dayNum++;
    const cfInfo = p.problemKey ? cfMap.get(p.problemKey) : undefined;
    return {
      editionId: edition.id,
      dayNumber: dayNum,
      day: hiitDayDate(edition.startsOn, dayNum),
      title: p.customTitle || cfInfo?.name || p.fallbackTitle,
      topic: null as string | null,
      url: p.url,
      problemKey: p.problemKey,
      contestId: p.contestId,
      groupCode: p.groupCode,
      rating: cfInfo?.rating ?? null,
      note: null as string | null,
      hints: [] as string[],
      editorial: null as string | null,
    };
  });

  await db.insert(hiitDays).values(rows);
  await logAdmin(user, "hiit.days.add", edition.slug, `+${rows.length} days`);
  refreshHiit();
  return { ok: `Scheduled ${rows.length} day${rows.length === 1 ? "" : "s"} (Day ${dayNum - rows.length + 1}–${dayNum}).` };
}

/** Edit a single HIIT day's date, title, topic, rating, note, progressive hints, and Markdown editorial. */
export async function updateHiitDay(_prev: HiitState, form: FormData): Promise<HiitState> {
  const user = await requireManager();
  if (!user) return { error: "Not authorized." };
  const dayId = uuid.safeParse(form.get("dayId"));
  if (!dayId.success) return { error: "Invalid day." };

  const day = String(form.get("day") ?? "").trim();
  if (!isIsoDate(day)) return { error: "Enter a valid YYYY-MM-DD release date." };
  const title = String(form.get("title") ?? "").trim().slice(0, 140);
  if (!title) return { error: "Give the question a title." };
  const topic = String(form.get("topic") ?? "").trim().slice(0, 40) || null;
  const rawRating = String(form.get("rating") ?? "").trim();
  const ratingNum = rawRating ? Number(rawRating) : null;
  const rating = ratingNum !== null && Number.isInteger(ratingNum) && ratingNum >= 500 && ratingNum <= 4000 ? ratingNum : null;
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  const hints = parseHints(String(form.get("hints") ?? ""));
  const editorial = String(form.get("editorial") ?? "").trim().slice(0, 10_000) || null;

  const [existingDay] = await db
    .select({ problemKey: hiitDays.problemKey, contestId: hiitDays.contestId, groupCode: hiitDays.groupCode })
    .from(hiitDays)
    .where(and(eq(hiitDays.id, dayId.data), isNull(hiitDays.deletedAt)));
  if (!existingDay) return { error: "Day not found." };

  await db
    .update(hiitDays)
    .set({ day, title, topic, rating, note, hints, editorial })
    .where(and(eq(hiitDays.id, dayId.data), isNull(hiitDays.deletedAt)));

  if (rating && existingDay.problemKey && (existingDay.groupCode || (existingDay.contestId && existingDay.contestId >= 100000))) {
    await saveSharedProblemRating(existingDay.problemKey, rating, user.id);
  }
  await logAdmin(user, "hiit.day.edit", dayId.data, title);
  refreshHiit();
  return { ok: "Day saved." };
}

export async function deleteHiitDay(form: FormData) {
  const user = await requireManager();
  const dayId = uuid.safeParse(form.get("dayId"));
  if (!user || !dayId.success) return;
  const [trashed] = await db
    .update(hiitDays)
    .set({ deletedAt: new Date() })
    .where(and(eq(hiitDays.id, dayId.data), isNull(hiitDays.deletedAt)))
    .returning({ title: hiitDays.title, dayNumber: hiitDays.dayNumber });
  if (trashed) {
    await logAdmin(user, "hiit.day.trash", dayId.data, trashed.title);
    await setArenaUndoToast({
      message: `Moved Day ${trashed.dayNumber} ("${trashed.title}") to Trash (kept for 30 days).`,
      kind: "hiit_day",
      id: dayId.data,
    });
  }
  refreshHiit();
}

/** Drag-and-drop reorder HIIT days: renumbers Day 1..N and updates release dates from edition.startsOn. */
export async function reorderHiitDays(
  editionId: string,
  orderedDayIds: string[],
): Promise<{ ok: boolean; error?: string }> {
  const user = await requireManager();
  if (!user) return { ok: false, error: "Not authorized." };
  if (!uuid.safeParse(editionId).success) return { ok: false, error: "Invalid edition." };
  const [edition] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, editionId), isNull(hiitEditions.deletedAt)));
  if (!edition) return { ok: false, error: "Edition not found." };

  const validIds = orderedDayIds.filter((id) => uuid.safeParse(id).success).slice(0, 100);
  if (!validIds.length) return { ok: false, error: "Nothing to reorder." };

  await db.transaction(async (tx) => {
    // Two-pass update avoids partial unique constraint collisions on active (edition_id, day_number).
    for (let i = 0; i < validIds.length; i++) {
      await tx
        .update(hiitDays)
        .set({ dayNumber: 10_000 + i })
        .where(and(eq(hiitDays.id, validIds[i]), eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)));
    }
    for (let i = 0; i < validIds.length; i++) {
      const dayNumber = i + 1;
      await tx
        .update(hiitDays)
        .set({ dayNumber, day: hiitDayDate(edition.startsOn, dayNumber) })
        .where(and(eq(hiitDays.id, validIds[i]), eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)));
    }
  });

  refreshHiit();
  return { ok: true };
}

/** Member action: toggle a manual solved checkmark on a HIIT day (ONLY for external or private-group problems we cannot auto-verify via CF). */
export async function toggleHiitCheck(form: FormData) {
  const user = await requireUser();
  const dayId = uuid.safeParse(form.get("dayId"));
  if (!dayId.success) return;

  const [day] = await db
    .select({ problemKey: hiitDays.problemKey, groupCode: hiitDays.groupCode })
    .from(hiitDays)
    .where(and(eq(hiitDays.id, dayId.data), isNull(hiitDays.deletedAt)));
  if (!day || (day.problemKey && !day.groupCode)) return;

  const [existing] = await db
    .select({ id: hiitChecks.hiitDayId })
    .from(hiitChecks)
    .where(and(eq(hiitChecks.userId, user.id), eq(hiitChecks.hiitDayId, dayId.data)));

  if (existing) {
    await db.delete(hiitChecks).where(and(eq(hiitChecks.userId, user.id), eq(hiitChecks.hiitDayId, dayId.data)));
  } else {
    const inserted = await db
      .insert(hiitChecks)
      .values({ userId: user.id, hiitDayId: dayId.data })
      .onConflictDoNothing()
      .returning({ id: hiitChecks.hiitDayId });
    if (inserted.length > 0) {
      trackServer(user.id, "hiit_checked_in", { source: "manual" }, { isTestAccount: Boolean(user.testExpiresAt) });
    }
  }
  refreshHiit();
}

/** Member action: refresh their Codeforces solves immediately from /hiit. */
export async function syncHiitSolves(_prev: HiitState, _form: FormData): Promise<HiitState> {
  const user = await requireUser();
  if (!user.cfHandle) return { error: "Link your Codeforces handle in Settings first." };
  const ran = await refreshMember(user.id, 15_000);
  refreshHiit();
  return ran ? { ok: "Synced latest Codeforces solves." } : { ok: "Already checked moments ago." };
}
