"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, trackItems, trackStudents } from "@/db";
import { logAdmin } from "@/lib/admin";
import { isTestUser, requireUser } from "@/lib/auth";
import { postLecture } from "@/lib/discord";
import { recordTestReaction } from "@/lib/test-accounts";
import { ammanDateTime, handleList, parseLinks, TRACK_KINDS } from "@/lib/track-input";
import { semesterFor } from "@/lib/semesters";
import { canManage, getItem, getTrack, itemUrl, membersByHandles } from "@/lib/tracks";

// The trainer panel's actions. Every one checks that the signed-in member may
// edit this track in this semester (its trainers and heads while it's current,
// admins always): the page hiding the buttons is not enough, since server
// actions are public endpoints. All are logged.

export type TrainingState = { error?: string; ok?: string } | undefined;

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

const refresh = (slug: string) => {
  revalidatePath(`/training/${slug}`);
  revalidatePath(`/training/${slug}/manage`);
  revalidatePath("/training");
};

const itemSchema = z.object({
  kind: z.enum(TRACK_KINDS),
  title: z.string().trim().min(3, "Give it a title (3+ characters).").max(120, "Keep the title under 120 characters."),
  body: z.string().trim().max(2000, "Keep the notes under 2000 characters."),
  links: z.string().max(4000),
  when: z.string().max(20),
  pinned: z.boolean(),
});

/** Add or edit a lecture, resource or announcement (with `id`: edit). New lectures are posted to the track's Discord channel. */
export async function saveItem(_prev: TrainingState, form: FormData): Promise<TrainingState> {
  const ctx = await trainerFor(form);
  if (!ctx) return { error: "You can't edit this track." };
  const parsed = itemSchema.safeParse({
    kind: form.get("kind"),
    title: form.get("title") ?? "",
    body: form.get("body") ?? "",
    links: form.get("links") ?? "",
    when: form.get("when") ?? "",
    pinned: form.get("pinned") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const links = parseLinks(parsed.data.links);
  if ("error" in links) return { error: links.error };
  const happensAt = parsed.data.kind === "lecture" && parsed.data.when ? ammanDateTime(parsed.data.when) : null;
  if (parsed.data.kind === "lecture" && parsed.data.when && !happensAt) return { error: "Pick the lecture's date and time." };
  const values = {
    kind: parsed.data.kind,
    title: parsed.data.title,
    body: parsed.data.body || null,
    links: links.links,
    happensAt,
    pinned: parsed.data.pinned,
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
    await db.update(trackItems).set({ ...values, updatedAt: new Date() }).where(eq(trackItems.id, item.id));
    if (!testMode) await logAdmin(ctx.user, "training.edit", ctx.track.slug, values.title);
    refresh(ctx.track.slug);
    return { ok: "Saved." };
  }

  const [created] = await db
    .insert(trackItems)
    .values({ ...values, semesterId: ctx.semester.id, trackSlug: ctx.track.slug, authorId: ctx.user.id, testGroupId })
    .returning({ id: trackItems.id });
  if (!testMode) await logAdmin(ctx.user, `training.add.${values.kind}`, ctx.track.slug, values.title);
  refresh(ctx.track.slug);
  let note = "";
  if (values.kind === "lecture" && ctx.semester.isCurrent && ctx.track.discordChannelId) {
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
      note = posted ? " Posted to Discord." : " Couldn't post to Discord (ask an admin to check the track's channel).";
    }
  }
  return { ok: `${testMode ? "[TEST MODE] Added to sandbox." : "Added."}${note}` };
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
  await db.delete(trackItems).where(eq(trackItems.id, item.id));
  if (!isTestUser(ctx.user)) await logAdmin(ctx.user, "training.delete", ctx.track.slug, item.title);
  refresh(ctx.track.slug);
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
    await db
      .insert(trackStudents)
      .values(found.map((f) => ({ semesterId: ctx.semester.id, trackSlug: ctx.track.slug, userId: f.id, addedBy: ctx.user.id })))
      .onConflictDoNothing();
    await logAdmin(ctx.user, "training.students.add", ctx.track.slug, found.map((f) => f.handle).join(", "));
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
