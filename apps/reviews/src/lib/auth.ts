import "server-only";
import { count, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { admins, db, trainers } from "@/db";
import { hmac, safeEqual } from "./crypto";

// ---------------------------------------------------------------------------
// Admin sessions: `${adminId}.${sessionVersion}.${expires}.${sig}`, checked
// against the database on every request (revoking an admin logs them out).
// ---------------------------------------------------------------------------

const COOKIE = "acm_admin";
const MAX_AGE = 60 * 60 * 12;

function signAdmin(id: string, version: number, expires: number) {
  return `${id}.${version}.${expires}.${hmac(`admin:${id}:${version}:${expires}`)}`;
}

/** The logged-in admin, or null. */
export async function currentAdmin() {
  const value = (await cookies()).get(COOKIE)?.value;
  if (!value) return null;
  const [id, v, exp] = value.split(".");
  const version = Number(v);
  const expires = Number(exp);
  if (!id || !Number.isInteger(version) || !Number.isFinite(expires) || expires < Date.now()) return null;
  if (!safeEqual(value, signAdmin(id, version, expires))) return null;
  const [admin] = await db.select().from(admins).where(eq(admins.id, id));
  if (!admin || !admin.active || !admin.passwordHash || admin.sessionVersion !== version) return null;
  return admin;
}

export async function isAdmin() {
  return Boolean(await currentAdmin());
}

// Call at the top of every admin page AND every admin server action:
// actions are reachable by direct POST, so the layout check alone is not enough.
export async function requireAdmin() {
  const admin = await currentAdmin();
  if (!admin) redirect("/admin/login");
  return admin;
}

/** The shared ADMIN_PASSWORD only works while no admin account exists. */
export async function checkBootstrapPassword(password: string) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  return safeEqual(hmac(password), hmac(expected));
}

export async function adminCount() {
  const [{ n }] = await db.select({ n: count() }).from(admins).where(eq(admins.active, true));
  return n;
}

export async function startAdminSession(admin: { id: string; sessionVersion: number }) {
  const expires = Date.now() + MAX_AGE * 1000;
  (await cookies()).set(COOKIE, signAdmin(admin.id, admin.sessionVersion, expires), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: MAX_AGE,
    path: "/",
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

// ---------------------------------------------------------------------------
// Trainer sessions: `${trainerId}.${sessionVersion}.${expires}.${sig}`. The
// version is checked against the database on every request, so revoking
// access (or deactivating the trainer) logs them out immediately.
// ---------------------------------------------------------------------------

const TRAINER_COOKIE = "acm_trainer";
const TRAINER_MAX_AGE = 60 * 60 * 24 * 7;

function signTrainer(id: string, version: number, expires: number) {
  return `${id}.${version}.${expires}.${hmac(`trainer:${id}:${version}:${expires}`)}`;
}

export async function startTrainerSession(trainer: { id: string; sessionVersion: number }) {
  const expires = Date.now() + TRAINER_MAX_AGE * 1000;
  (await cookies()).set(TRAINER_COOKIE, signTrainer(trainer.id, trainer.sessionVersion, expires), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: TRAINER_MAX_AGE,
    path: "/",
  });
}

export async function endTrainerSession() {
  (await cookies()).delete(TRAINER_COOKIE);
}

/** The logged-in trainer, or null. */
export async function currentTrainer() {
  const value = (await cookies()).get(TRAINER_COOKIE)?.value;
  if (!value) return null;
  const [id, v, exp] = value.split(".");
  const version = Number(v);
  const expires = Number(exp);
  if (!id || !Number.isInteger(version) || !Number.isFinite(expires) || expires < Date.now()) return null;
  if (!safeEqual(value, signTrainer(id, version, expires))) return null;
  const [trainer] = await db.select().from(trainers).where(eq(trainers.id, id));
  if (!trainer || !trainer.active || !trainer.passwordHash || trainer.sessionVersion !== version) return null;
  return trainer;
}

export async function requireTrainer() {
  const trainer = await currentTrainer();
  if (!trainer) redirect("/trainer/login");
  return trainer;
}
