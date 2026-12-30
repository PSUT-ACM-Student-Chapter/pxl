"use server";

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db, trackItems, trackLectureDone, trackProblemChecks, trackProblems, tracks, trackStudents, trackTemplates } from "@/db";
import { isCatId } from "@/lib/cats";
import { logAdmin } from "@/lib/admin";
import { isTestUser, requireUser } from "@/lib/auth";
import { bustTag } from "@/lib/cache";
import { postLecture, postTrackAnnouncement, SITE } from "@/lib/discord";
import { notifyMany } from "@/lib/notify";
import { readNotifyOverrides } from "@/lib/notify-rules";
import { trackServer } from "@/lib/posthog-server";
import { recordTestReaction } from "@/lib/test-accounts";
import { semesterFor } from "@/lib/semesters";
import { refreshMember } from "@/lib/sync";
import { setArenaUndoToast } from "@/lib/undo-toast";
import {
  ammanDateTime,
  handleList,
  parseHints,
  parseLinks,
  parseProblemsBulk,
  parseTopics,
  PROBLEM_ROLES,
  RESOURCE_CATEGORIES,
  safeUrl,
  TRACK_KINDS,
  TRACK_STATUSES,
} from "@/lib/track-input";
import { canManage, getItem, getTrack, itemUrl, lookupCfProblems, membersByHandles, problemsForItems, saveSharedProblemRating, sortLectures, sortResources } from "@/lib/tracks";

// The trainer panel's and lecture page's actions. Every trainer action checks
// that the signed-in member may edit this track in this semester (its trainers
// and heads while it's current, admins always). All mutations are logged.

export type TrainingState = { error?: string; ok?: string; createdId?: string } | undefined;

const slugSchema = z.string().regex(/^[a-z0-9-]{1,40}$/);
const uuid = z.string().uuid();

/** The member, track and semester, if they may edit this track in that semester. */
async function trainerFor(form: FormData) {
  const user = await requireUser();
  const parsed = slugSchema.safeParse(form.get("track"));
  if (!parsed.success) return null;
  const [track, semester] = await Promise.all([getTrack(parsed.data), semesterFor(form.get("semester"))]);
  if (!track || !(await canManage(user, track.slug, semester))) return null;
  return { user, track, semester };
}

const refresh = (slug: string, itemId?: string) => {
  revalidatePath(`/training/${slug}`);
  revalidatePath(`/training/${slug}/manage`);
  revalidatePath("/training");
  if (itemId) revalidatePath(`/training/${slug}/lecture/${itemId}`);
};

const itemSchema = z.object({
  kind: z.enum(TRACK_KINDS),
  status: z.enum(TRACK_STATUSES),
  title: z.string().trim().min(3, "Give it a title (3+ characters).").max(140, "Keep the title under 140 characters."),
  body: z.string().trim().max(20_000, "Keep the notes under 20,000 characters."),
  prepNotes: z.string().trim().max(5000, "Keep prep notes under 5,000 characters."),
  topics: z.string().max(400),
  category: z.string().max(30),
  lectureId: z.string().max(60),
  position: z.string().max(10),
  links: z.string().max(6000),
  liveCodeUrl: z.string().trim().max(500),
  lectureCat: z.string().trim().max(24).optional().default(""),
  reviewUrl: z.string().trim().max(500),
  when: z.string().max(20),
  pinned: z.boolean(),
  evergreen: z.boolean(),
  announce: z.boolean(),
});

/** Add or edit a lecture, resource or announcement (with `id`: edit). */
export async function saveItem(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const ctx = await trainerFor(form);
  if (!ctx) return { error: "You can't edit this track." };
  const rawStatus = String(form.get("status") ?? "published");
  const parsed = itemSchema.safeParse({
    kind: form.get("kind"),
    status: (TRACK_STATUSES as readonly string[]).includes(rawStatus) ? rawStatus : "published",
    title: form.get("title") ?? "",
    body: form.get("body") ?? "",
    prepNotes: form.get("prepNotes") ?? "",
    topics: form.get("topics") ?? "",
    category: form.get("category") ?? "",
    lectureId: form.get("lectureId") ?? "",
    position: form.get("position") ?? "",
    links: form.get("links") ?? "",
    liveCodeUrl: form.get("liveCodeUrl") ?? "",
    lectureCat: form.get("lectureCat") ?? "",
    reviewUrl: form.get("reviewUrl") ?? "",
    when: form.get("when") ?? "",
    pinned: form.get("pinned") === "on",
    evergreen: form.get("evergreen") === "on",
    announce: form.get("announce") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  const links = parseLinks(d.links);
  if ("error" in links) return { error: links.error };
  const happensAt = d.kind === "lecture" && d.when ? ammanDateTime(d.when) : null;
  if (d.kind === "lecture" && d.when && !happensAt) return { error: "Pick the lecture's date and time." };
  if (d.kind === "lecture" && d.status === "scheduled") {
    if (!happensAt || happensAt.getTime() <= Date.now()) {
      return { error: "Scheduled lectures must have a future date & time." };
    }
  }

  const liveCodeUrl = d.liveCodeUrl ? safeUrl(d.liveCodeUrl) : null;
  if (d.liveCodeUrl && !liveCodeUrl) return { error: "Live code link must be a valid http(s) URL." };
  const reviewUrl = d.reviewUrl ? safeUrl(d.reviewUrl) : null;
  if (d.reviewUrl && !reviewUrl) return { error: "Review link must be a valid http(s) URL." };
  const lectureCat = d.kind === "lecture" && isCatId(d.lectureCat) ? d.lectureCat : null;

  const posNum = d.position.trim() ? Number(d.position.trim()) : null;
  const position = posNum !== null && Number.isInteger(posNum) && posNum >= 1 && posNum <= 999 ? posNum : null;
  const category =
    d.kind === "resource" && (RESOURCE_CATEGORIES as readonly string[]).includes(d.category)
      ? (d.category as (typeof RESOURCE_CATEGORIES)[number])
      : null;

  const lectureIdParsed = d.kind === "resource" && d.lectureId.trim() ? uuid.safeParse(d.lectureId.trim()) : null;
  const lectureId = lectureIdParsed?.success ? lectureIdParsed.data : null;

  const values = {
    kind: d.kind,
    status: d.kind === "lecture" ? d.status : d.status === "draft" ? ("draft" as const) : ("published" as const),
    position: d.kind === "lecture" ? position : null,
    title: d.title,
    body: d.body || null,
    prepNotes: d.prepNotes || null,
    topics: parseTopics(d.topics),
    category,
    evergreen: d.kind === "resource" ? d.evergreen : false,
    lectureId,
    liveCodeUrl: d.kind === "lecture" ? liveCodeUrl : null,
    lectureCat,
    reviewUrl: d.kind === "lecture" ? reviewUrl : null,
    links: links.links,
    happensAt,
    pinned: d.pinned,
  };

  const notifyStudents = form.get("notifyStudents") === "on";
  const notifyOverrides = readNotifyOverrides(form);
  const willNotify = notifyStudents && ctx.semester.isCurrent && values.status !== "draft";
  const queueNotifyEnrolled = (itemId: string, isEdit: boolean) => {
    if (!willNotify) return "";
    after(async () => {
      const students = await db
        .select({ userId: trackStudents.userId })
        .from(trackStudents)
        .where(and(eq(trackStudents.semesterId, ctx.semester.id), eq(trackStudents.trackSlug, ctx.track.slug)));
      const ids = students.map((s) => s.userId).filter((id) => id !== ctx.user.id);
      if (!ids.length) return;
      const kindLabel = values.kind === "lecture" ? "Lecture" : values.kind === "resource" ? "Resource" : "Announcement";
      const itemHref =
        values.kind === "lecture"
          ? `/training/${ctx.track.slug}/lecture/${itemId}`
          : values.kind === "resource"
            ? `/training/${ctx.track.slug}?tab=resources#item-${itemId}`
            : `/training/${ctx.track.slug}#item-${itemId}`;
      await notifyMany(ids, {
        category: "training",
        trackSlug: ctx.track.slug,
        title: notifyOverrides.title ?? `${ctx.track.name} · ${isEdit ? "Updated " : ""}${kindLabel}: ${values.title}`,
        body: notifyOverrides.body ?? (values.body || `Open ${ctx.track.name} on PXL Arena to view this ${values.kind}.`),
        discordText: notifyOverrides.discordText,
        emailTemplate: notifyOverrides.emailTemplate,
        emailBannerLabel: notifyOverrides.emailBannerLabel,
        emailCtaLabel: notifyOverrides.emailCtaLabel,
        url: itemHref,
        actorId: ctx.user.id,
        dedupeKey: `training:item:${itemId}:${isEdit ? Math.floor(Date.now() / 300_000) : "new"}`,
      });
    });
    return " Notifying enrolled students.";
  };

  const testMode = isTestUser(ctx.user);
  const testGroupId = testMode ? (ctx.user.testGroupId ?? ctx.user.id) : null;

  const rawId = form.get("id");
  if (rawId) {
    const id = uuid.safeParse(rawId);
    const item = id.success ? await getItem(id.data) : null;
    if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return { error: "That item doesn't exist anymore." };
    if (testMode && item.testGroupId !== testGroupId) {
      await recordTestReaction(ctx.user, "training", "training.edit", `Simulated editing real ${item.kind} "${values.title}" in ${ctx.track.name}`, {
        itemId: item.id,
        track: ctx.track.slug,
      });
      return { ok: "[TEST MODE] Simulated edit (real lecture untouched)." };
    }
    const nextValues = {
      ...values,
      reviewUrl: form.has("reviewUrl") ? values.reviewUrl : item.reviewUrl,
      position: form.has("position") ? values.position : item.position,
    };
    await db.update(trackItems).set({ ...nextValues, updatedAt: new Date() }).where(eq(trackItems.id, item.id));
    if (!testMode) await logAdmin(ctx.user, "training.edit", ctx.track.slug, values.title);
    refresh(ctx.track.slug, lectureId ?? item.id);
    if (item.lectureId && item.lectureId !== lectureId) refresh(ctx.track.slug, item.lectureId);
    const note = testMode ? "" : queueNotifyEnrolled(item.id, true);
    return { ok: `Saved.${note}` };
  }

  const [created] = await db
    .insert(trackItems)
    .values({ ...values, semesterId: ctx.semester.id, trackSlug: ctx.track.slug, authorId: ctx.user.id, testGroupId })
    .returning({ id: trackItems.id });
  if (!testMode) await logAdmin(ctx.user, `training.add.${values.kind}`, ctx.track.slug, values.title);

  let note = "";
  if (values.kind === "lecture" && values.status !== "draft" && d.announce && ctx.semester.isCurrent && ctx.track.discordChannelId) {
    if (testMode) {
      await recordTestReaction(ctx.user, "discord", "discord.postLecture", `Simulated Discord lecture post for "${values.title}" in ${ctx.track.name}`, {
        channelId: ctx.track.discordChannelId,
        track: ctx.track.slug,
        title: values.title,
      });
      note = " [TEST MODE] Discord post simulated.";
    } else {
      const posted = await postLecture(ctx.track.discordChannelId, {
        track: ctx.track.name,
        title: values.title,
        when: happensAt,
        body: values.body,
        links: values.links,
        url: itemUrl(ctx.track.slug, created.id),
      });
      if (posted) {
        await db.update(trackItems).set({ announcedAt: new Date() }).where(eq(trackItems.id, created.id));
        note = " Posted to Discord.";
      } else {
        note = " Couldn't post to Discord (ask an admin to check the track's channel).";
      }
    }
  } else if (values.kind === "announcement" && d.announce && ctx.semester.isCurrent && ctx.track.discordChannelId) {
    if (testMode) {
      await recordTestReaction(ctx.user, "discord", "discord.postTrackAnnouncement", `Simulated Discord announcement "${values.title}" in ${ctx.track.name}`, {
        channelId: ctx.track.discordChannelId,
        track: ctx.track.slug,
        title: values.title,
      });
      note = " [TEST MODE] Discord post simulated.";
    } else {
      const posted = await postTrackAnnouncement(ctx.track.discordChannelId, {
        track: ctx.track.name,
        title: values.title,
        body: values.body,
        links: values.links,
        url: `${SITE}/training/${ctx.track.slug}`,
      });
      if (posted) {
        await db.update(trackItems).set({ announcedAt: new Date() }).where(eq(trackItems.id, created.id));
        note = " Posted to Discord.";
      } else {
        note = " Couldn't post to Discord (ask an admin to check the track's channel).";
      }
    }
  }
  if (!testMode) note += queueNotifyEnrolled(created.id, false);
  refresh(ctx.track.slug, lectureId ?? created.id);
  return { ok: `${testMode ? "[TEST MODE] Added to sandbox." : values.status === "draft" ? "Saved as draft." : "Added."}${note}`, createdId: created.id };
}

/** Save or clear a lecture's student review link (lives exclusively in the Reviews tab). */
export async function saveReviewUrl(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const ctx = await trainerFor(form);
  if (!ctx) return { error: "You can't edit this track." };
  const id = uuid.safeParse(form.get("itemId"));
  const item = id.success ? await getItem(id.data) : null;
  if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return { error: "Lecture not found." };

  const raw = String(form.get("reviewUrl") ?? "").trim();
  const url = raw ? safeUrl(raw) : null;
  if (raw && !url) return { error: "Review link must be a valid http(s) URL." };

  await db.update(trackItems).set({ reviewUrl: url, updatedAt: new Date() }).where(eq(trackItems.id, item.id));
  await logAdmin(ctx.user, "training.review_url", ctx.track.slug, `${item.title}${url ? "" : " (cleared)"}`);
  refresh(ctx.track.slug, item.id);
  return { ok: url ? "Student review link saved." : "Review link cleared." };
}

/** Attach or detach an existing track resource to/from a lecture. */
export async function assignResourceToLecture(form: FormData) {
  const ctx = await trainerFor(form);
  const resourceId = uuid.safeParse(form.get("resourceId"));
  if (!ctx || !resourceId.success) return;
  const rawLecture = String(form.get("lectureId") ?? "").trim();
  const lectureId = rawLecture ? uuid.safeParse(rawLecture) : null;
  if (rawLecture && !lectureId?.success) return;

  const resource = await getItem(resourceId.data);
  if (!resource || resource.trackSlug !== ctx.track.slug || resource.kind !== "resource") return;

  const nextLectureId = lectureId?.success ? lectureId.data : null;
  await db.update(trackItems).set({ lectureId: nextLectureId, updatedAt: new Date() }).where(eq(trackItems.id, resource.id));
  await logAdmin(ctx.user, "training.resource.assign", ctx.track.slug, `${resource.title} → ${nextLectureId ?? "none"}`);
  refresh(ctx.track.slug, nextLectureId ?? resource.lectureId ?? undefined);
}

/** Quickly change a lecture's status (draft / scheduled / live / published), optionally posting to Discord. */
export async function setLectureStatus(form: FormData) {
  const ctx = await trainerFor(form);
  const id = uuid.safeParse(form.get("id"));
  const status = z.enum(TRACK_STATUSES).safeParse(form.get("status"));
  if (!ctx || !id.success || !status.success) return;
  const item = await getItem(id.data);
  if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return;

  const announce = form.get("announce") === "1";
  await db.update(trackItems).set({ status: status.data, updatedAt: new Date() }).where(eq(trackItems.id, item.id));
  await logAdmin(ctx.user, "training.status", ctx.track.slug, `${item.title} → ${status.data}`);

  if (announce && status.data !== "draft" && ctx.semester.isCurrent) {
    if (!item.announcedAt && ctx.track.discordChannelId) {
      const posted = await postLecture(ctx.track.discordChannelId, {
        track: ctx.track.name,
        title: item.title,
        when: item.happensAt,
        body: item.body,
        links: item.links,
        url: itemUrl(ctx.track.slug, item.id),
      });
      if (posted) await db.update(trackItems).set({ announcedAt: new Date() }).where(eq(trackItems.id, item.id));
    }
    after(async () => {
      const students = await db
        .select({ userId: trackStudents.userId })
        .from(trackStudents)
        .where(and(eq(trackStudents.semesterId, ctx.semester.id), eq(trackStudents.trackSlug, ctx.track.slug)));
      const ids = students.map((s) => s.userId).filter((uid) => uid !== ctx.user.id);
      if (!ids.length) return;
      await notifyMany(ids, {
        category: "training",
        trackSlug: ctx.track.slug,
        title: `${ctx.track.name} · Lecture published: ${item.title}`,
        body: item.body || `Open ${ctx.track.name} on PXL Arena to view this lecture.`,
        url: `/training/${ctx.track.slug}/lecture/${item.id}`,
        actorId: ctx.user.id,
        dedupeKey: `training:publish:${item.id}`,
      });
    });
  }
  refresh(ctx.track.slug, item.id);
}

export async function deleteItem(form: FormData) {
  const ctx = await trainerFor(form);
  const id = uuid.safeParse(form.get("id"));
  if (!ctx || !id.success) return;
  const item = await getItem(id.data);
  if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return;
  if (isTestUser(ctx.user)) {
    const groupId = ctx.user.testGroupId ?? ctx.user.id;
    if (item.testGroupId !== groupId) {
      await recordTestReaction(ctx.user, "training", "training.delete", `Simulated deleting real ${item.kind} "${item.title}" in ${ctx.track.name}`, {
        itemId: item.id,
        track: ctx.track.slug,
      });
      return;
    }
  }
  await db.update(trackItems).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(trackItems.id, item.id));
  if (!isTestUser(ctx.user)) await logAdmin(ctx.user, "training.trash", ctx.track.slug, item.title);
  await setArenaUndoToast({
    message: `Moved "${item.title}" to Trash (kept for 30 days).`,
    kind: "track_item",
    id: item.id,
  });
  refresh(ctx.track.slug, item.id);
}

/** Add one or more problems (CF, Gym, Private Group, or external links) to a lecture. */
export async function addProblems(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const ctx = await trainerFor(form);
  if (!ctx) return { error: "You can't edit this track." };
  const itemId = uuid.safeParse(form.get("itemId"));
  if (!itemId.success) return { error: "Pick a lecture first." };
  const item = await getItem(itemId.data);
  if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return { error: "Lecture not found." };

  const rawRole = String(form.get("role") ?? "homework");
  const defaultRole = (PROBLEM_ROLES as readonly string[]).includes(rawRole) ? (rawRole as (typeof PROBLEM_ROLES)[number]) : "homework";
  const parsed = parseProblemsBulk(String(form.get("links") ?? ""), defaultRole);
  if ("error" in parsed) return { error: parsed.error };

  const keys = parsed.problems.map((p) => p.problemKey).filter((k): k is string => Boolean(k));
  const [cfMap, [maxPos]] = await Promise.all([
    lookupCfProblems(keys),
    db
      .select({ n: sql<number>`coalesce(max(${trackProblems.position}), 0)::int` })
      .from(trackProblems)
      .where(eq(trackProblems.itemId, item.id)),
  ]);

  let pos = maxPos?.n ?? 0;
  const rows = parsed.problems.map((p) => {
    const cfInfo = p.problemKey ? cfMap.get(p.problemKey) : undefined;
    pos++;
    return {
      itemId: item.id,
      position: pos,
      role: p.role,
      url: p.url,
      problemKey: p.problemKey,
      contestId: p.contestId,
      groupCode: p.groupCode,
      title: p.customTitle || cfInfo?.name || p.fallbackTitle,
      rating: cfInfo?.rating ?? null,
      note: p.note,
      hints: [] as string[],
    };
  });

  await db.insert(trackProblems).values(rows);
  await logAdmin(ctx.user, "training.problems.add", ctx.track.slug, `${item.title} (+${rows.length})`);
  const notifyStudents = form.get("notifyStudents") === "on";
  const notifyOverrides = readNotifyOverrides(form);
  if (notifyStudents && ctx.semester.isCurrent && item.status !== "draft") {
    after(async () => {
      const students = await db
        .select({ userId: trackStudents.userId })
        .from(trackStudents)
        .where(and(eq(trackStudents.semesterId, ctx.semester.id), eq(trackStudents.trackSlug, ctx.track.slug)));
      const ids = students.map((s) => s.userId).filter((uid) => uid !== ctx.user.id);
      if (!ids.length) return;
      await notifyMany(ids, {
        category: "training",
        trackSlug: ctx.track.slug,
        title: notifyOverrides.title ?? `${ctx.track.name} · New problems in ${item.title}`,
        body:
          notifyOverrides.body ??
          `${rows.length} new problem${rows.length === 1 ? "" : "s"} added to ${item.title}. Open the lecture to start solving.`,
        discordText: notifyOverrides.discordText,
        emailTemplate: notifyOverrides.emailTemplate,
        emailBannerLabel: notifyOverrides.emailBannerLabel,
        emailCtaLabel: notifyOverrides.emailCtaLabel,
        url: `/training/${ctx.track.slug}/lecture/${item.id}`,
        actorId: ctx.user.id,
        dedupeKey: `training:problems:${item.id}:${Math.floor(Date.now() / 300_000)}`,
      });
    });
  }
  refresh(ctx.track.slug, item.id);
  return { ok: `Added ${rows.length} problem${rows.length === 1 ? "" : "s"}${notifyStudents && ctx.semester.isCurrent && item.status !== "draft" ? " and notifying enrolled students." : "."}` };
}

/** Edit a lecture problem's title, role, rating, note and progressive hints. */
export async function updateProblem(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const ctx = await trainerFor(form);
  if (!ctx) return { error: "You can't edit this track." };
  const problemId = uuid.safeParse(form.get("problemId"));
  const itemId = uuid.safeParse(form.get("itemId"));
  if (!problemId.success || !itemId.success) return { error: "Invalid problem." };
  const item = await getItem(itemId.data);
  if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return { error: "Lecture not found." };

  const title = String(form.get("title") ?? "").trim().slice(0, 140);
  if (title.length < 1) return { error: "Problem needs a title." };
  const rawRole = String(form.get("role") ?? "homework");
  const role = (PROBLEM_ROLES as readonly string[]).includes(rawRole) ? (rawRole as (typeof PROBLEM_ROLES)[number]) : "homework";
  const rawRating = String(form.get("rating") ?? "").trim();
  const ratingNum = rawRating ? Number(rawRating) : null;
  const rating = ratingNum !== null && Number.isInteger(ratingNum) && ratingNum >= 500 && ratingNum <= 4000 ? ratingNum : null;
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  const hints = parseHints(String(form.get("hints") ?? ""));

  const [existingProb] = await db
    .select({ problemKey: trackProblems.problemKey, contestId: trackProblems.contestId, groupCode: trackProblems.groupCode })
    .from(trackProblems)
    .where(and(eq(trackProblems.id, problemId.data), eq(trackProblems.itemId, item.id)));

  await db
    .update(trackProblems)
    .set({ title, role, rating, note, hints })
    .where(and(eq(trackProblems.id, problemId.data), eq(trackProblems.itemId, item.id)));

  // Share coach-estimated rating across the platform for Gym and Private Group problems.
  if (rating && existingProb?.problemKey && (existingProb.groupCode || (existingProb.contestId && existingProb.contestId >= 100000))) {
    await saveSharedProblemRating(existingProb.problemKey, rating, ctx.user.id);
  }
  await logAdmin(ctx.user, "training.problems.edit", ctx.track.slug, title);
  refresh(ctx.track.slug, item.id);
  return { ok: "Problem updated." };
}

export async function deleteProblem(form: FormData) {
  const ctx = await trainerFor(form);
  const problemId = uuid.safeParse(form.get("problemId"));
  const itemId = uuid.safeParse(form.get("itemId"));
  if (!ctx || !problemId.success || !itemId.success) return;
  const item = await getItem(itemId.data);
  if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return;
  await db.delete(trackProblems).where(and(eq(trackProblems.id, problemId.data), eq(trackProblems.itemId, item.id)));
  await logAdmin(ctx.user, "training.problems.delete", ctx.track.slug, problemId.data);
  refresh(ctx.track.slug, item.id);
}

/** Drag-and-drop reorder problems inside a lecture (positions 1..N). */
export async function reorderLectureProblems(
  trackSlug: string,
  semesterSlug: string,
  itemId: string,
  orderedIds: string[],
): Promise<{ ok: boolean; error?: string }> {
  const form = new FormData();
  form.set("track", trackSlug);
  form.set("semester", semesterSlug);
  const ctx = await trainerFor(form);
  if (!ctx) return { ok: false, error: "You can't edit this track." };
  if (!uuid.safeParse(itemId).success) return { ok: false, error: "Invalid lecture." };
  const item = await getItem(itemId);
  if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return { ok: false, error: "Lecture not found." };

  const validIds = orderedIds.filter((id) => uuid.safeParse(id).success).slice(0, 100);
  if (!validIds.length) return { ok: false, error: "Nothing to reorder." };
  for (let i = 0; i < validIds.length; i++) {
    await db
      .update(trackProblems)
      .set({ position: i + 1 })
      .where(and(eq(trackProblems.id, validIds[i]), eq(trackProblems.itemId, item.id)));
  }
  refresh(ctx.track.slug, item.id);
  return { ok: true };
}

/** Clone all lectures (and their problems + hints) from a past semester into this one as drafts. */
export async function cloneFromSemester(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const ctx = await trainerFor(form);
  if (!ctx) return { error: "You can't edit this track." };
  const fromId = uuid.safeParse(form.get("fromSemesterId"));
  if (!fromId.success || fromId.data === ctx.semester.id) return { error: "Pick a past semester." };

  const sourceLectures = await db
    .select()
    .from(trackItems)
    .where(and(eq(trackItems.trackSlug, ctx.track.slug), eq(trackItems.semesterId, fromId.data), eq(trackItems.kind, "lecture"), isNull(trackItems.deletedAt)))
    .orderBy(asc(trackItems.position), asc(sql`coalesce(${trackItems.happensAt}, ${trackItems.createdAt})`));
  if (!sourceLectures.length) return { error: "No lectures found in that semester." };

  const sourceProblems = await problemsForItems(sourceLectures.map((l) => l.id));
  const probsByItem = new Map<string, typeof sourceProblems>();
  for (const p of sourceProblems) {
    const arr = probsByItem.get(p.itemId) ?? [];
    arr.push(p);
    probsByItem.set(p.itemId, arr);
  }

  let copied = 0;
  for (let i = 0; i < sourceLectures.length; i++) {
    const src = sourceLectures[i];
    const [created] = await db
      .insert(trackItems)
      .values({
        semesterId: ctx.semester.id,
        trackSlug: ctx.track.slug,
        kind: "lecture",
        status: "draft",
        position: src.position ?? i + 1,
        title: src.title,
        body: src.body,
        topics: src.topics,
        prepNotes: src.prepNotes,
        liveCodeUrl: src.liveCodeUrl,
        lectureCat: src.lectureCat,
        links: src.links,
        happensAt: null,
        announcedAt: null,
        pinned: false,
        authorId: ctx.user.id,
      })
      .returning({ id: trackItems.id });
    const probs = probsByItem.get(src.id) ?? [];
    if (probs.length) {
      await db.insert(trackProblems).values(
        probs.map((p) => ({
          itemId: created.id,
          position: p.position,
          role: p.role,
          url: p.url,
          problemKey: p.problemKey,
          contestId: p.contestId,
          groupCode: p.groupCode,
          title: p.title,
          rating: p.rating,
          note: p.note,
          hints: p.hints,
        })),
      );
    }
    copied++;
  }

  await logAdmin(ctx.user, "training.clone", ctx.track.slug, `Cloned ${copied} lectures as drafts`);
  refresh(ctx.track.slug);
  return { ok: `Imported ${copied} lecture${copied === 1 ? "" : "s"} as drafts (with problem sets & hints).` };
}

/** Student action: toggle a manual solved checkmark on a lecture problem (for external or unsynced group problems). */
export async function toggleProblemCheck(form: FormData) {
  const user = await requireUser();
  const track = slugSchema.safeParse(form.get("track"));
  const itemId = uuid.safeParse(form.get("itemId"));
  const problemId = uuid.safeParse(form.get("problemId"));
  if (!track.success || !itemId.success || !problemId.success) return;

  const [existing] = await db
    .select({ id: trackProblemChecks.trackProblemId })
    .from(trackProblemChecks)
    .where(and(eq(trackProblemChecks.userId, user.id), eq(trackProblemChecks.trackProblemId, problemId.data)));

  if (existing) {
    await db
      .delete(trackProblemChecks)
      .where(and(eq(trackProblemChecks.userId, user.id), eq(trackProblemChecks.trackProblemId, problemId.data)));
  } else {
    const inserted = await db
      .insert(trackProblemChecks)
      .values({ userId: user.id, trackProblemId: problemId.data })
      .onConflictDoNothing()
      .returning({ id: trackProblemChecks.trackProblemId });
    if (inserted.length > 0) {
      trackServer(user.id, "training_problem_checked", { track: track.data }, { isTestAccount: Boolean(user.testExpiresAt) });
    }
  }
  refresh(track.data, itemId.data);
}

/** Student action: refresh their Codeforces submissions so newly solved lecture problems update right away. */
export async function syncLectureSolves(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const user = await requireUser();
  const track = slugSchema.safeParse(form.get("track"));
  const itemId = uuid.safeParse(form.get("itemId"));
  if (!track.success || !itemId.success) return { error: "Invalid request." };
  if (!user.cfHandle) return { error: "Link your Codeforces handle in Settings first." };

  const ran = await refreshMember(user.id, 15_000);
  refresh(track.data, itemId.data);
  return ran ? { ok: "Synced latest Codeforces solves." } : { ok: "Already checked moments ago." };
}

/** Add students by Codeforces handle (members with a verified handle only). */
export async function addStudents(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const ctx = await trainerFor(form);
  if (!ctx) return { error: "You can't edit this track." };
  const handles = handleList(String(form.get("handles") ?? "")).slice(0, 100);
  if (!handles.length) return { error: "Enter at least one Codeforces handle." };
  if (isTestUser(ctx.user)) {
    await recordTestReaction(ctx.user, "training", "training.students.add", `Simulated adding students (${handles.join(", ")}) to ${ctx.track.name}`, {
      track: ctx.track.slug,
      handles,
    });
    return { ok: `[TEST MODE] Simulated adding ${handles.length} student(s).` };
  }
  const { found, missing } = await membersByHandles(handles);
  if (found.length) {
    const inserted = await db
      .insert(trackStudents)
      .values(found.map((f) => ({ semesterId: ctx.semester.id, trackSlug: ctx.track.slug, userId: f.id, addedBy: ctx.user.id })))
      .onConflictDoNothing()
      .returning({ userId: trackStudents.userId });
    await logAdmin(ctx.user, "training.students.add", ctx.track.slug, found.map((f) => f.handle).join(", "));
    if (form.get("notifyStudents") === "on" && inserted.length && ctx.semester.isCurrent) {
      const ids = inserted.map((r) => r.userId).filter((uid) => uid !== ctx.user.id);
      if (ids.length) {
        after(async () => {
          await notifyMany(ids, {
            category: "training",
            trackSlug: ctx.track.slug,
            title: `You were enrolled in ${ctx.track.name}`,
            body: `You're now in ${ctx.track.name} for ${ctx.semester.name}. Open the track to view lectures and problem sets.`,
            url: `/training/${ctx.track.slug}`,
            actorId: ctx.user.id,
            dedupeKey: `training:enrolled:${ctx.semester.id}:${ctx.track.slug}`,
          });
        });
      }
    }
  }
  refresh(ctx.track.slug);
  const added = found.length ? `Added ${found.length} student${found.length === 1 ? "" : "s"}.` : "Nobody added.";
  return missing.length
    ? { error: `${added} Not on the Arena with a verified handle: ${missing.join(", ")}. They need to sign in and link their handle first.` }
    : { ok: added };
}

export async function removeStudent(form: FormData) {
  const ctx = await trainerFor(form);
  const id = uuid.safeParse(form.get("user"));
  if (!ctx || !id.success) return;
  if (isTestUser(ctx.user)) {
    await recordTestReaction(ctx.user, "training", "training.students.remove", `Simulated removing student ${id.data} from ${ctx.track.name}`, {
      track: ctx.track.slug,
      userId: id.data,
    });
    return;
  }
  await db
    .delete(trackStudents)
    .where(and(eq(trackStudents.semesterId, ctx.semester.id), eq(trackStudents.trackSlug, ctx.track.slug), eq(trackStudents.userId, id.data)));
  await logAdmin(ctx.user, "training.students.remove", ctx.track.slug, id.data);
  refresh(ctx.track.slug);
}

/** Switch a track between manual order (position) and date order. */
export async function setTrackSortMode(form: FormData) {
  const ctx = await trainerFor(form);
  const mode = form.get("mode");
  if (!ctx || (mode !== "manual" && mode !== "date")) return;
  await db.update(tracks).set({ sortMode: mode }).where(eq(tracks.slug, ctx.track.slug));
  bustTag("tracks");
  await logAdmin(ctx.user, "training.sort_mode", ctx.track.slug, mode);
  refresh(ctx.track.slug);
}

/** Move a lecture or resource up or down in manual order (normalizes positions 1..N and switches track to manual mode). */
export async function moveItem(form: FormData) {
  const ctx = await trainerFor(form);
  const id = uuid.safeParse(form.get("id"));
  const dir = form.get("dir");
  if (!ctx || !id.success || (dir !== "up" && dir !== "down")) return;

  const target = await getItem(id.data);
  if (!target || target.trackSlug !== ctx.track.slug || target.semesterId !== ctx.semester.id) return;

  const siblings = await db
    .select()
    .from(trackItems)
    .where(and(eq(trackItems.trackSlug, ctx.track.slug), eq(trackItems.semesterId, ctx.semester.id), eq(trackItems.kind, target.kind), isNull(trackItems.deletedAt)));

  const ordered = target.kind === "resource" ? sortResources(siblings, "manual") : sortLectures(siblings, "manual");
  const idx = ordered.findIndex((x) => x.id === target.id);
  if (idx < 0) return;
  const swapIdx = dir === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= ordered.length) return;

  const reordered = [...ordered];
  [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];

  for (let i = 0; i < reordered.length; i++) {
    await db.update(trackItems).set({ position: i + 1 }).where(eq(trackItems.id, reordered[i].id));
  }
  if (ctx.track.sortMode !== "manual") {
    await db.update(tracks).set({ sortMode: "manual" }).where(eq(tracks.slug, ctx.track.slug));
    bustTag("tracks");
  }
  refresh(ctx.track.slug);
}

/** Save a drag-and-drop reordered list of lectures or resources (positions 1..N) and switch track to manual mode. */
export async function reorderItems(
  trackSlug: string,
  semesterSlug: string,
  kind: "lecture" | "resource",
  orderedIds: string[],
): Promise<{ ok: boolean; error?: string }> {
  const form = new FormData();
  form.set("track", trackSlug);
  form.set("semester", semesterSlug);
  const ctx = await trainerFor(form);
  if (!ctx) return { ok: false, error: "You can't edit this track." };

  const validIds = orderedIds.filter((id) => uuid.safeParse(id).success).slice(0, 200);
  if (!validIds.length) return { ok: false, error: "Nothing to reorder." };

  for (let i = 0; i < validIds.length; i++) {
    await db
      .update(trackItems)
      .set({ position: i + 1 })
      .where(
        and(
          eq(trackItems.id, validIds[i]),
          eq(trackItems.trackSlug, ctx.track.slug),
          eq(trackItems.semesterId, ctx.semester.id),
          eq(trackItems.kind, kind),
        ),
      );
  }
  if (ctx.track.sortMode !== "manual") {
    await db.update(tracks).set({ sortMode: "manual" }).where(eq(tracks.slug, ctx.track.slug));
    bustTag("tracks");
  }
  refresh(ctx.track.slug);
  return { ok: true };
}

/** Student action: toggle whether they have finished an open (live/published) lecture. */
export async function toggleLectureDone(form: FormData) {
  const user = await requireUser();
  const track = slugSchema.safeParse(form.get("track"));
  const itemId = uuid.safeParse(form.get("itemId"));
  if (!track.success || !itemId.success) return;

  const item = await getItem(itemId.data);
  if (!item || item.kind !== "lecture" || item.trackSlug !== track.data) return;
  if (item.status === "draft" || item.status === "scheduled") return;
  if (item.status !== "live" && item.happensAt && item.happensAt.getTime() > Date.now()) return;

  const [existing] = await db
    .select({ id: trackLectureDone.itemId })
    .from(trackLectureDone)
    .where(and(eq(trackLectureDone.userId, user.id), eq(trackLectureDone.itemId, itemId.data)));

  if (existing) {
    await db.delete(trackLectureDone).where(and(eq(trackLectureDone.userId, user.id), eq(trackLectureDone.itemId, itemId.data)));
  } else {
    const inserted = await db
      .insert(trackLectureDone)
      .values({ userId: user.id, itemId: itemId.data })
      .onConflictDoNothing()
      .returning({ id: trackLectureDone.itemId });
    if (inserted.length > 0) {
      trackServer(user.id, "training_lecture_completed", { track: track.data }, { isTestAccount: Boolean(user.testExpiresAt) });
    }
  }
  refresh(track.data, itemId.data);
}

const optScore = (raw: FormDataEntryValue | null) => {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? Math.round(n * 100) / 100 : null;
};

/** Trainer action: save an anonymous review summary snapshot from PXL Reviews on a lecture. */
export async function saveReviewSummary(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const ctx = await trainerFor(form);
  if (!ctx) return { error: "You can't edit this track." };
  const itemId = uuid.safeParse(form.get("itemId"));
  if (!itemId.success) return { error: "Invalid lecture." };
  const item = await getItem(itemId.data);
  if (!item || item.trackSlug !== ctx.track.slug || item.semesterId !== ctx.semester.id) return { error: "Lecture not found." };

  const responses = Math.max(0, Math.min(5000, Math.floor(Number(form.get("responses") ?? 0) || 0)));
  const overall = optScore(form.get("overall"));
  const clarity = optScore(form.get("clarity"));
  const pace = optScore(form.get("pace"));
  const interactivity = optScore(form.get("interactivity"));
  const takeaways = String(form.get("takeaways") ?? "").trim().slice(0, 2000) || undefined;

  const summary =
    responses === 0 && overall === null && clarity === null && pace === null && interactivity === null && !takeaways
      ? null
      : { responses, overall, clarity, pace, interactivity, takeaways };

  await db.update(trackItems).set({ reviewSummary: summary, updatedAt: new Date() }).where(eq(trackItems.id, item.id));
  await logAdmin(ctx.user, "training.review_summary", ctx.track.slug, item.title);
  refresh(ctx.track.slug, item.id);
  return { ok: summary ? "Review summary saved." : "Review summary cleared." };
}

/** Member action: pick or switch your own training level for the current semester (powers personalized recommendations). */
export async function setMyTrack(form: FormData) {
  const user = await requireUser();
  const parsed = slugSchema.safeParse(form.get("track"));
  if (!parsed.success) return;
  const [track, semester] = await Promise.all([getTrack(parsed.data), semesterFor(null)]);
  if (!track) return;

  await db
    .delete(trackStudents)
    .where(and(eq(trackStudents.semesterId, semester.id), eq(trackStudents.userId, user.id)));
  await db
    .insert(trackStudents)
    .values({ semesterId: semester.id, trackSlug: track.slug, userId: user.id, addedBy: user.id })
    .onConflictDoNothing();

  revalidatePath("/");
  revalidatePath("/training");
  revalidatePath(`/training/${track.slug}`);
}

/** Trainer action: save a custom Markdown note template (personal or shared with all trainers). */
export async function saveTrackTemplate(input: {
  track: string;
  semester: string;
  name: string;
  kind: "lecture" | "resource";
  body: string;
  shared: boolean;
}): Promise<{ ok: true; template: { id: string; name: string; kind: "lecture" | "resource"; body: string; shared: boolean; authorLabel: string; canDelete: boolean } } | { ok: false; error: string }> {
  const f = new FormData();
  f.set("track", input.track);
  f.set("semester", input.semester);
  const ctx = await trainerFor(f);
  if (!ctx) return { ok: false, error: "You can't create templates on this track." };

  const name = input.name.trim().slice(0, 60);
  const body = input.body.trim().slice(0, 20_000);
  const kind = input.kind === "resource" ? "resource" : "lecture";
  if (name.length < 2) return { ok: false, error: "Give the template a name (at least 2 characters)." };
  if (body.length < 5) return { ok: false, error: "Write some notes first before saving as a template." };

  const [created] = await db
    .insert(trackTemplates)
    .values({ name, kind, body, shared: Boolean(input.shared), createdBy: ctx.user.id })
    .returning();

  await logAdmin(ctx.user, "training.template.add", ctx.track.slug, `${name} (${input.shared ? "shared" : "private"})`);
  refresh(ctx.track.slug);
  return {
    ok: true,
    template: {
      id: created.id,
      name: created.name,
      kind: created.kind,
      body: created.body,
      shared: created.shared,
      authorLabel: "you",
      canDelete: true,
    },
  };
}

/** Trainer/Admin action: delete a saved note template (your own, or any template if admin). */
export async function deleteTrackTemplate(input: {
  track: string;
  semester: string;
  templateId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const f = new FormData();
  f.set("track", input.track);
  f.set("semester", input.semester);
  const ctx = await trainerFor(f);
  if (!ctx) return { ok: false, error: "Not authorized." };
  const id = uuid.safeParse(input.templateId);
  if (!id.success) return { ok: false, error: "Invalid template." };

  const [tpl] = await db.select().from(trackTemplates).where(and(eq(trackTemplates.id, id.data), isNull(trackTemplates.deletedAt)));
  if (!tpl) return { ok: false, error: "Template not found." };
  if (!ctx.user.isAdmin && tpl.createdBy !== ctx.user.id) {
    return { ok: false, error: "Only the creator or an admin can delete this template." };
  }

  await db.update(trackTemplates).set({ deletedAt: new Date(), updatedAt: new Date() }).where(and(eq(trackTemplates.id, tpl.id), isNull(trackTemplates.deletedAt)));
  await logAdmin(ctx.user, "training.template.trash", ctx.track.slug, tpl.name);
  await setArenaUndoToast({
    message: `Moved template "${tpl.name}" to Trash (kept for 30 days).`,
    kind: "track_template",
    id: tpl.id,
  });
  refresh(ctx.track.slug);
  return { ok: true };
}

/** Trainer/Admin action: edit a saved note template's name, body, or shared status. */
export async function updateTrackTemplate(input: {
  track: string;
  semester: string;
  templateId: string;
  name: string;
  body: string;
  shared: boolean;
}): Promise<{ ok: true; template: { id: string; name: string; kind: "lecture" | "resource"; body: string; shared: boolean; authorLabel: string; canDelete: boolean } } | { ok: false; error: string }> {
  const f = new FormData();
  f.set("track", input.track);
  f.set("semester", input.semester);
  const ctx = await trainerFor(f);
  if (!ctx) return { ok: false, error: "Not authorized." };
  const id = uuid.safeParse(input.templateId);
  if (!id.success) return { ok: false, error: "Invalid template." };

  const [tpl] = await db.select().from(trackTemplates).where(and(eq(trackTemplates.id, id.data), isNull(trackTemplates.deletedAt)));
  if (!tpl) return { ok: false, error: "Template not found." };
  if (!ctx.user.isAdmin && tpl.createdBy !== ctx.user.id) {
    return { ok: false, error: "Only the creator or an admin can edit this template." };
  }

  const name = input.name.trim().slice(0, 60);
  const body = input.body.trim().slice(0, 20_000);
  if (name.length < 2) return { ok: false, error: "Give the template a name (at least 2 characters)." };
  if (body.length < 5) return { ok: false, error: "Template body can't be empty." };

  const [updated] = await db
    .update(trackTemplates)
    .set({ name, body, shared: Boolean(input.shared), updatedAt: new Date() })
    .where(eq(trackTemplates.id, tpl.id))
    .returning();

  await logAdmin(ctx.user, "training.template.edit", ctx.track.slug, `${name} (${input.shared ? "shared" : "private"})`);
  refresh(ctx.track.slug);
  return {
    ok: true,
    template: {
      id: updated.id,
      name: updated.name,
      kind: updated.kind,
      body: updated.body,
      shared: updated.shared,
      authorLabel: updated.createdBy === ctx.user.id ? "you" : "trainer",
      canDelete: true,
    },
  };
}


