"use server";

// Lecture management shared by the admin panel and the trainer portal.
// Every action re-checks access: Server Actions are reachable by direct POST.

import { count, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { z } from "zod";
import { db, lectures, reviews } from "@/db";
import { parsePortal, portalBase, requireLectureScope, requireTrainerScope, type Portal } from "@/lib/access";
import { baseUrl } from "@/lib/base-url";
import { DEFAULT_REVIEW_WINDOW_HOURS, LEVELS, REVIEW_WINDOWS_HOURS } from "@/lib/criteria";
import { lectureCode } from "@/lib/crypto";
import { currentLiveCode } from "@/lib/live-code";

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600 * 1000);

const DAY = 864e5;

const LectureInput = z.object({
  trainerId: z.uuid(),
  title: z
    .string()
    .transform((t) => t.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(2, "Give the lecture a title (2+ characters).").max(120, "Keep the title under 120 characters.")),
  level: z.enum(LEVELS, "Pick a level."),
  heldOn: z.iso
    .date("Pick a valid date.")
    // Catches typos like 2062 or 1926 in the date picker.
    .refine((d) => Math.abs(new Date(`${d}T12:00:00Z`).getTime() - Date.now()) < 366 * DAY, "The date must be within a year of today."),
  windowHours: z.coerce.number().int().refine((h) => (REVIEW_WINDOWS_HOURS as readonly number[]).includes(h), "Pick a review window."),
});

export type LectureFormState = { error?: string };

export async function createLecture(_prev: LectureFormState, formData: FormData): Promise<LectureFormState> {
  const portal = parsePortal(formData.get("portal"));
  const parsed = LectureInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { windowHours, ...input } = parsed.data;
  await requireTrainerScope(portal, input.trainerId);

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
          closesAt: hoursFromNow(windowHours),
        })
        .returning({ id: lectures.id });
      id = row.id;
    } catch (e) {
      if (attempt >= 4 || !String(e).includes("lectures_code_idx")) throw e;
    }
  }
  redirect(`${portalBase(portal)}/lectures/${id}`);
}

export async function setLectureOpen(formData: FormData) {
  const portal = parsePortal(formData.get("portal"));
  const lecture = await requireLectureScope(portal, String(formData.get("id")));
  const isOpen = formData.get("isOpen") === "true";
  // Reopening starts a fresh review window.
  const hours = z.coerce.number().int().min(1).max(72).catch(DEFAULT_REVIEW_WINDOW_HOURS).parse(formData.get("windowHours"));
  await db
    .update(lectures)
    .set(isOpen ? { isOpen, closesAt: hoursFromNow(hours) } : { isOpen })
    .where(eq(lectures.id, lecture.id));
  revalidatePath(`${portalBase(portal)}/lectures/${lecture.id}`);
}

export async function setAttendance(formData: FormData) {
  const portal = parsePortal(formData.get("portal"));
  const lecture = await requireLectureScope(portal, String(formData.get("id")));
  const raw = String(formData.get("attendance") ?? "").trim();
  const attendance = raw === "" ? null : z.coerce.number().int().min(0).max(2000).parse(raw);
  await db.update(lectures).set({ attendance }).where(eq(lectures.id, lecture.id));
  revalidatePath(`${portalBase(portal)}/lectures/${lecture.id}`);
}

export type LiveCode = { code: string; secondsLeft: number; url: string; qr: string };

export async function getLiveCode(portal: Portal, lectureId: string): Promise<LiveCode> {
  const lecture = await requireLectureScope(parsePortal(portal), lectureId);
  const { code, secondsLeft } = currentLiveCode(lecture.id);
  const url = `${await baseUrl()}/j/${code}`;
  const qr = await QRCode.toString(url, { type: "svg", margin: 1, color: { dark: "#13162b", light: "#f5f0e3" } });
  return { code, secondsLeft, url, qr };
}

export async function deleteLecture(formData: FormData) {
  const portal = parsePortal(formData.get("portal"));
  const lecture = await requireLectureScope(portal, String(formData.get("id")));
  if (portal === "trainer") {
    // Trainers can only remove lectures nobody has reviewed — otherwise a bad
    // lecture's feedback could be wiped. Admins can delete anything.
    const [{ n }] = await db.select({ n: count() }).from(reviews).where(eq(reviews.lectureId, lecture.id));
    if (n > 0) throw new Error("Lectures with reviews can only be deleted by an admin.");
  }
  await db.delete(lectures).where(eq(lectures.id, lecture.id));
  redirect(portal === "admin" ? `/admin/trainers/${lecture.trainerId}` : "/trainer");
}
