"use server";

import { and, count, eq, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, lectures, reviews, trainers } from "@/db";
import { checkPassword, endSession, requireAdmin, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { hmac, randomId } from "@/lib/crypto";
import { syncToDrive } from "@/lib/drive";
import { hit, isLimited } from "@/lib/rate-limit";

const INVITE_DAYS = 7;

export type LoginState = { error?: string };

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (await isLimited("login")) return { error: "Too many failed attempts. Try again in 15 minutes." };
  const ok = await checkPassword(String(formData.get("password") ?? ""));
  if (!ok) {
    await hit("login");
    return { error: "Wrong password." };
  }
  await startSession();
  redirect("/admin");
}

export async function logout() {
  await endSession();
  redirect("/admin/login");
}

export type FormState = { error?: string; ok?: string };

/** "  sami   almajali " → "sami almajali" */
const cleanName = (raw: FormDataEntryValue | null) => String(raw ?? "").trim().replace(/\s+/g, " ");

function checkName(name: string) {
  if (name.length < 2) return "Name must be at least 2 characters.";
  if (name.length > 80) return "Name must be 80 characters or fewer.";
  return null;
}

/** Case-insensitive: "Sami" and "sami " are the same trainer. */
async function nameTaken(name: string, exceptId?: string) {
  const [row] = await db
    .select({ id: trainers.id })
    .from(trainers)
    .where(and(sql`lower(${trainers.name}) = lower(${name})`, exceptId ? ne(trainers.id, exceptId) : undefined));
  return Boolean(row);
}

export async function createTrainer(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const name = cleanName(formData.get("name"));
  const invalid = checkName(name);
  if (invalid) return { error: invalid };
  if (await nameTaken(name)) return { error: `A trainer called "${name}" already exists.` };
  await db.insert(trainers).values({ name });
  revalidatePath("/admin");
  return { ok: `Added ${name}.` };
}

export async function updateTrainer(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const name = cleanName(formData.get("name"));
  const invalid = checkName(name);
  if (invalid) return { error: invalid };
  if (await nameTaken(name, id)) return { error: `Another trainer is already called "${name}".` };
  const active = formData.get("active") === "on";
  await db.update(trainers).set({ name, active }).where(eq(trainers.id, id));
  revalidatePath(`/admin/trainers/${id}`);
  return { ok: "Saved." };
}

/**
 * Only trainers with no lectures can be deleted (e.g. a duplicate created by
 * mistake). Trainers with history should be deactivated instead, so their
 * reviews are never lost by accident.
 */
export async function deleteTrainer(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const [{ n }] = await db.select({ n: count() }).from(lectures).where(eq(lectures.trainerId, id));
  if (n > 0) throw new Error("This trainer has lectures. Deactivate them instead of deleting.");
  await db.delete(trainers).where(eq(trainers.id, id));
  redirect("/admin");
}

/** Hide an abusive or identifying comment from the trainer and the Drive export. */
export async function setCommentHidden(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const hidden = formData.get("hidden") === "true";
  const [row] = await db.update(reviews).set({ commentHidden: hidden }).where(eq(reviews.id, id)).returning({ lectureId: reviews.lectureId });
  if (row) revalidatePath(`/admin/lectures/${row.lectureId}`);
}

export type InviteState = { link?: string; error?: string };

/** Sets the trainer's login email and returns a one-time link to choose a password. */
export async function createInvite(_prev: InviteState, formData: FormData): Promise<InviteState> {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const email = z.email().safeParse(String(formData.get("email") ?? "").trim().toLowerCase());
  if (!email.success) return { error: "Enter a valid email." };

  const token = randomId();
  try {
    await db
      .update(trainers)
      .set({ email: email.data, inviteTokenHash: hmac(`invite:${token}`), inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 864e5) })
      .where(eq(trainers.id, id));
  } catch {
    return { error: "That email is already used by another trainer." };
  }
  revalidatePath(`/admin/trainers/${id}`);
  return { link: `${await baseUrl()}/invite/${token}` };
}

/** Removes the trainer's password and logs them out everywhere. */
export async function revokeAccess(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  await db
    .update(trainers)
    .set({ passwordHash: null, inviteTokenHash: null, inviteExpiresAt: null, sessionVersion: sql`${trainers.sessionVersion} + 1` })
    .where(eq(trainers.id, id));
  revalidatePath(`/admin/trainers/${id}`);
}

export type SyncState = { message?: string; error?: string };

export async function runDriveSync(): Promise<SyncState> {
  await requireAdmin();
  try {
    const r = await syncToDrive();
    revalidatePath("/admin", "layout");
    return {
      message:
        `Synced ${r.synced} lecture(s) for ${r.trainers} trainer(s). ${r.skipped} skipped (too few reviews to stay anonymous).` +
        (r.shared ? ` Shared ${r.shared} folder(s) with trainers.` : ""),
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Sync failed" };
  }
}
