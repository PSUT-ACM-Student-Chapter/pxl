import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { db, lectures } from "@/db";
import { asActor, type Actor } from "./audit";
import { currentAdmin, requireTrainer } from "./auth";

// Which UI an action came from. It only decides WHO must be logged in:
// "admin" needs the committee session; "trainer" needs the owning trainer.
export type Portal = "admin" | "trainer";

export const portalBase = (portal: Portal) => (portal === "admin" ? "/admin" : "/trainer");

export function parsePortal(value: unknown): Portal {
  return value === "admin" ? "admin" : "trainer";
}

/** Allows an admin, or the trainer whose id this is. Returns who is acting. */
export async function requireTrainerScope(portal: Portal, trainerId: string): Promise<Actor> {
  if (portal === "admin") {
    const admin = await currentAdmin();
    if (!admin) redirect("/admin/login");
    return asActor("admin", admin);
  }
  const me = await requireTrainer();
  // Same response as a missing record, so ids can't be probed.
  if (me.id !== trainerId) notFound();
  return asActor("trainer", me);
}

/** Loads a lecture the caller is allowed to manage. */
export async function requireLectureScope(portal: Portal, lectureId: string) {
  if (!z.uuid().safeParse(lectureId).success) notFound();
  const [lecture] = await db.select().from(lectures).where(and(eq(lectures.id, lectureId), isNull(lectures.deletedAt)));
  if (!lecture) notFound();
  const actor = await requireTrainerScope(portal, lecture.trainerId);
  return Object.assign(lecture, { actor });
}
