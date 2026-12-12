"use server";

// Lecture management shared by the admin panel and the trainer portal.
// Every action re-checks access: Server Actions are reachable by direct POST.

import { and, count, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { db, lectures, reviews } from "@/db";
import { parsePortal, portalBase, requireLectureScope, requireTrainerScope, type Portal } from "@/lib/access";
import { audit } from "@/lib/audit";
import { baseUrl } from "@/lib/base-url";
import { bustTag } from "@/lib/cache";
import { LEVELS, REVIEW_WINDOW_MINUTES } from "@/lib/criteria";
import { lectureCode } from "@/lib/crypto";
import { isUniqueViolation } from "@/lib/db-errors";
import { liveCodeBatch, type LiveCodeSlot } from "@/lib/live-code";
import { setUndoToast } from "@/lib/undo-toast";

/** When a lecture created (or reopened) now stops accepting reviews. */
const reviewDeadline = () => new Date(Date.now() + REVIEW_WINDOW_MINUTES * 60 * 1000);

const DAY = 24 * 60 * 60 * 1000;

const LectureInput = z.object({
  trainerId: z.uuid(),
  title: z
    .string()
    .transform((t) => t.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(2, "Give the lecture a title (2+ characters).").max(120, "Keep the title under 120 characters.")),
  level: z.enum(LEVELS, "Pick a level."),
  // A YYYY-MM-DD from the date picker; stored at noon UTC so it is the same day in every time zone.
  heldOn: z.iso
    .date("Pick a valid date.")
    // Catches typos like 2062 or 1926 in the date picker.
    .refine((d) => Math.abs(new Date(`${d}T12:00:00Z`).getTime() - Date.now()) < 366 * DAY, "The date must be within a year of today."),
  // Required: it is also the review cap, so the live code isn't shown without it.
  attendance: z.coerce
    .number("Enter how many students are in the room.")
    .int("Enter a whole number of students.")
    .min(1, "Enter how many students are in the room.")
    .max(2000, "That's more than 2000 students — check the number."),
});

export type LectureFormState = { error?: string };

export async function createLecture(_prev: LectureFormState, formData: FormData): Promise<LectureFormState> {
  const portal = parsePortal(formData.get("portal"));
  const parsed = LectureInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const input = parsed.data;
  const actor = await requireTrainerScope(portal, input.trainerId);

  // Retry on the (very unlikely) code collision.
  let id: string | undefined;
  for (let attempt = 0; !id; attempt++) {
    try {
      const [row] = await db
        .insert(lectures)
        .values({
          ...input,
          heldOn: new Date(`${input.heldOn}T12:00:00Z`),
          code: lectureCode(),
          closesAt: reviewDeadline(),
        })
        .returning({ id: lectures.id });
      id = row.id;
    } catch (e) {
      if (attempt >= 4 || !isUniqueViolation(e, "lectures_code_idx")) throw e;
    }
  }
  await audit(actor, "lecture.create", { type: "lecture", id, label: input.title, trainerId: input.trainerId }, {
    attendance: input.attendance,
    level: input.level,
  });
  redirect(`${portalBase(portal)}/lectures/${id}`);
}

export async function setLectureOpen(formData: FormData) {
  const portal = parsePortal(formData.get("portal"));
  const lecture = await requireLectureScope(portal, String(formData.get("id")));
  const isOpen = formData.get("isOpen") === "true";
  // Reopening starts a fresh 30-minute window.
  await db
    .update(lectures)
    .set(isOpen ? { isOpen, closesAt: reviewDeadline() } : { isOpen })
    .where(eq(lectures.id, lecture.id));
  await audit(lecture.actor, isOpen ? "lecture.reopen" : "lecture.close", {
    type: "lecture",
    id: lecture.id,
    label: lecture.title,
    trainerId: lecture.trainerId,
  });
  revalidatePath(`${portalBase(portal)}/lectures/${lecture.id}`);
}

export type AttendanceState = { error?: string };

export async function setAttendance(_prev: AttendanceState, formData: FormData): Promise<AttendanceState> {
  const portal = parsePortal(formData.get("portal"));
  const lecture = await requireLectureScope(portal, String(formData.get("id")));
  const parsed = z.coerce.number().int().min(1).max(2000).safeParse(String(formData.get("attendance") ?? "").trim() || "x");
  if (!parsed.success) return { error: "Enter how many students are in the room (1–2000)." };
  const attendance = parsed.data;
  // The count is also the review cap, so it can't be set below the reviews
  // already received (that would only be useful for blocking honest reviews).
  const [{ n }] = await db
    .select({ n: count() })
    .from(reviews)
    .where(and(eq(reviews.lectureId, lecture.id), isNull(reviews.deletedAt)));
  if (attendance < n) return { error: `This lecture already has ${n} reviews, so attendance can't be lower than ${n}.` };
  await db.update(lectures).set({ attendance }).where(eq(lectures.id, lecture.id));
  if (attendance !== lecture.attendance) {
    await audit(lecture.actor, "lecture.attendance", { type: "lecture", id: lecture.id, label: lecture.title, trainerId: lecture.trainerId }, {
      from: lecture.attendance,
      to: attendance,
    });
  }
  revalidatePath(`${portalBase(portal)}/lectures/${lecture.id}`);
  bustTag("archive");
  return {};
}

export type LiveCodeBatch = { origin: string; serverNow: number; codes: LiveCodeSlot[] };

/** Refetched by LiveCode only when its 15-minute batch of rotating codes runs out. */
export async function getLiveCodeBatch(portal: Portal, lectureId: string): Promise<LiveCodeBatch> {
  const lecture = await requireLectureScope(parsePortal(portal), lectureId);
  if (lecture.attendance == null) throw new Error("Enter the attendance before showing the code.");
  return { origin: await baseUrl(), ...liveCodeBatch(lecture.id) };
}

export async function deleteLecture(formData: FormData) {
  const portal = parsePortal(formData.get("portal"));
  const lecture = await requireLectureScope(portal, String(formData.get("id")));
  const [{ n: reviewCount }] = await db
    .select({ n: count() })
    .from(reviews)
    .where(and(eq(reviews.lectureId, lecture.id), isNull(reviews.deletedAt)));
  // Trainers can only remove lectures nobody has reviewed — otherwise a bad
  // lecture's feedback could be wiped. Admins can delete anything.
  if (portal === "trainer" && reviewCount > 0) throw new Error("Lectures with reviews can only be deleted by an admin.");
  await db.update(lectures).set({ deletedAt: new Date(), isOpen: false }).where(eq(lectures.id, lecture.id));
  await audit(lecture.actor, "lecture.trash", { type: "lecture", id: lecture.id, label: lecture.title, trainerId: lecture.trainerId }, {
    reviewsIncluded: reviewCount,
  });
  await setUndoToast({
    message: `Moved lecture "${lecture.title}" to Trash (kept for 30 days).`,
    kind: "lecture",
    id: lecture.id,
  });
  bustTag("archive");
  redirect(portal === "admin" ? `/admin/trainers/${lecture.trainerId}` : "/trainer");
}

/**
 * A trainer flags an offensive comment on their own lecture: it disappears
 * from their view immediately and goes to the admin moderation inbox.
 */
export async function reportComment(formData: FormData) {
  const id = z.uuid().parse(formData.get("id"));
  const [review] = await db.select({ lectureId: reviews.lectureId }).from(reviews).where(eq(reviews.id, id));
  if (!review) notFound();
  const lecture = await requireLectureScope("trainer", review.lectureId);
  await db
    .update(reviews)
    .set({ commentStatus: "held", commentFlag: "report" })
    .where(and(eq(reviews.id, id), eq(reviews.commentStatus, "visible")));
  await audit(lecture.actor, "comment.report", { type: "lecture", id: lecture.id, label: lecture.title, trainerId: lecture.trainerId });
  revalidatePath(`/trainer/lectures/${lecture.id}`);
}
