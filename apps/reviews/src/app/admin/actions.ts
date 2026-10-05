"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, lectures, trainers } from "@/db";
import { checkPassword, endSession, requireAdmin, startSession } from "@/lib/auth";
import { LEVELS } from "@/lib/criteria";
import { lectureCode } from "@/lib/crypto";
import { syncToDrive } from "@/lib/drive";

export type LoginState = { error?: string };

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const ok = await checkPassword(String(formData.get("password") ?? ""));
  if (!ok) return { error: "Wrong password." };
  await startSession();
  redirect("/admin");
}

export async function logout() {
  await endSession();
  redirect("/admin/login");
}

export async function createTrainer(formData: FormData) {
  await requireAdmin();
  const name = z.string().trim().min(2).max(80).parse(formData.get("name"));
  const driveFolderId = String(formData.get("driveFolderId") ?? "").trim() || null;
  await db.insert(trainers).values({ name, driveFolderId });
  revalidatePath("/admin");
}

export async function updateTrainer(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const driveFolderId = String(formData.get("driveFolderId") ?? "").trim() || null;
  const active = formData.get("active") === "on";
  await db.update(trainers).set({ driveFolderId, active }).where(eq(trainers.id, id));
  revalidatePath(`/admin/trainers/${id}`);
}

const LectureInput = z.object({
  trainerId: z.uuid(),
  title: z.string().trim().min(2).max(120),
  level: z.enum(LEVELS),
  heldOn: z.iso.date(),
});

export async function createLecture(formData: FormData) {
  await requireAdmin();
  const input = LectureInput.parse(Object.fromEntries(formData));
  // Retry on the (very unlikely) code collision.
  let id: string | undefined;
  for (let attempt = 0; !id; attempt++) {
    try {
      const [row] = await db
        .insert(lectures)
        .values({ ...input, heldOn: new Date(`${input.heldOn}T12:00:00Z`), code: lectureCode() })
        .returning({ id: lectures.id });
      id = row.id;
    } catch (e) {
      if (attempt >= 4 || !String(e).includes("lectures_code_idx")) throw e;
    }
  }
  redirect(`/admin/lectures/${id}`);
}

export async function setLectureOpen(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const isOpen = formData.get("isOpen") === "true";
  await db.update(lectures).set({ isOpen }).where(eq(lectures.id, id));
  revalidatePath(`/admin/lectures/${id}`);
}

export async function deleteLecture(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const [row] = await db.delete(lectures).where(eq(lectures.id, id)).returning({ trainerId: lectures.trainerId });
  redirect(row ? `/admin/trainers/${row.trainerId}` : "/admin");
}

export type SyncState = { message?: string; error?: string };

export async function runDriveSync(): Promise<SyncState> {
  await requireAdmin();
  try {
    const r = await syncToDrive();
    revalidatePath("/admin", "layout");
    return {
      message: `Synced ${r.synced} lecture(s) for ${r.trainers} trainer(s). ${r.skipped} skipped (too few reviews to stay anonymous).`,
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Sync failed" };
  }
}
