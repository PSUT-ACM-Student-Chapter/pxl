import "server-only";
import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { db, lectures } from "@/db";
import { isAdmin, requireTrainer } from "./auth";

// Which UI an action came from. It only decides WHO must be logged in:
// "admin" needs the committee session; "trainer" needs the owning trainer.
export type Portal = "admin" | "trainer";

export const portalBase = (portal: Portal) => (portal === "admin" ? "/admin" : "/trainer");

export function parsePortal(value: unknown): Portal {
  return value === "admin" ? "admin" : "trainer";
}

/** Allows the admin, or the trainer whose id this is. */
export async function requireTrainerScope(portal: Portal, trainerId: string) {
  if (portal === "admin") {
    if (!(await isAdmin())) redirect("/admin/login");
    return;
  }
  const me = await requireTrainer();
  // Same response as a missing record, so ids can't be probed.
  if (me.id !== trainerId) notFound();
}

/** Loads a lecture the caller is allowed to manage. */
export async function requireLectureScope(portal: Portal, lectureId: string) {
  if (!z.uuid().safeParse(lectureId).success) notFound();
  const [lecture] = await db.select().from(lectures).where(eq(lectures.id, lectureId));
  if (!lecture) notFound();
  await requireTrainerScope(portal, lecture.trainerId);
  return lecture;
}
