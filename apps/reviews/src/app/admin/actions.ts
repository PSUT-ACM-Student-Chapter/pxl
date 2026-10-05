"use server";

import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, trainers } from "@/db";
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

export async function createTrainer(formData: FormData) {
  await requireAdmin();
  const name = z.string().trim().min(2).max(80).parse(formData.get("name"));
  await db.insert(trainers).values({ name });
  revalidatePath("/admin");
}

export async function updateTrainer(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const active = formData.get("active") === "on";
  await db.update(trainers).set({ active }).where(eq(trainers.id, id));
  revalidatePath(`/admin/trainers/${id}`);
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
