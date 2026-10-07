"use server";

import { and, eq, gt, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, trainers } from "@/db";
import { asActor, audit } from "@/lib/audit";
import { currentTrainer, endTrainerSession, startTrainerSession } from "@/lib/auth";
import { hmac } from "@/lib/crypto";
import { hashPassword, verifyPassword } from "@/lib/password";
import { hit, isLimited } from "@/lib/rate-limit";

export type FormState = { error?: string };

// Compared against when the email is unknown, so a failed login takes the same
// time whether or not the account exists.
const DUMMY_HASH = hashPassword("not-a-real-password");

export async function trainerLogin(_prev: FormState, formData: FormData): Promise<FormState> {
  if (await isLimited("login")) return { error: "Too many failed attempts. Try again in 15 minutes." };
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const [trainer] = await db.select().from(trainers).where(eq(trainers.email, email));
  // Always run the hash check so response time doesn't reveal which emails exist.
  const ok = await verifyPassword(password, trainer?.passwordHash ?? (await DUMMY_HASH));
  if (!trainer || !ok || !trainer.active) {
    await hit("login");
    return { error: "Wrong email or password." };
  }
  await startTrainerSession(trainer);
  await audit(asActor("trainer", trainer), "trainer.login");
  redirect("/trainer");
}

export async function trainerLogout() {
  const me = await currentTrainer();
  if (me) await audit(asActor("trainer", me), "trainer.logout");
  await endTrainerSession();
  redirect("/trainer/login");
}

const Password = z.string().min(8, "Use at least 8 characters.").max(200);

export async function acceptInvite(_prev: FormState, formData: FormData): Promise<FormState> {
  const token = String(formData.get("token") ?? "");
  const password = Password.safeParse(formData.get("password"));
  if (!password.success) return { error: password.error.issues[0].message };
  if (password.data !== formData.get("confirm")) return { error: "Passwords don't match." };

  // Consume the invite in the same statement that sets the password, so a
  // link can only ever be used once.
  const [trainer] = await db
    .update(trainers)
    .set({
      passwordHash: await hashPassword(password.data),
      inviteTokenHash: null,
      inviteExpiresAt: null,
      sessionVersion: sql`${trainers.sessionVersion} + 1`,
    })
    .where(and(eq(trainers.inviteTokenHash, hmac(`invite:${token}`)), gt(trainers.inviteExpiresAt, new Date()), eq(trainers.active, true)))
    .returning();
  if (!trainer) return { error: "This invite link is invalid or has expired. Ask an admin for a new one." };

  await startTrainerSession(trainer);
  await audit(asActor("trainer", trainer), "trainer.password_set");
  redirect("/trainer");
}
