import "server-only";
import { cache } from "react";
import { count, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { admins, db, trainers } from "@/db";
import { cookieOptions } from "./cookie-options";
import { hmac, safeEqual } from "./crypto";

// ---------------------------------------------------------------------------
// Sessions are a signed cookie: `${id}.${sessionVersion}.${expires}.${sig}`.
// The version is checked against the database on every request, so bumping
// `session_version` (revoke, password change, removal) logs the person out
// everywhere immediately. Admins and trainers use separate cookies and
// separately-prefixed signatures, so one can never be used as the other.
// ---------------------------------------------------------------------------

type Role = "admin" | "trainer";

const SESSION = {
  admin: { cookie: "acm_admin", maxAge: 60 * 60 * 12 }, // 12 hours
  trainer: { cookie: "acm_trainer", maxAge: 60 * 60 * 24 * 7 }, // 7 days
} as const;

function sign(role: Role, id: string, version: number, expires: number) {
  return `${id}.${version}.${expires}.${hmac(`${role}:${id}:${version}:${expires}`)}`;
}

/** The id and session version in a valid, unexpired session cookie, or null. */
async function readSession(role: Role) {
  const value = (await cookies()).get(SESSION[role].cookie)?.value;
  if (!value) return null;
  const [id, v, exp] = value.split(".");
  const version = Number(v);
  const expires = Number(exp);
  if (!id || !Number.isInteger(version) || !Number.isFinite(expires) || expires < Date.now()) return null;
  if (!safeEqual(value, sign(role, id, version, expires))) return null;
  return { id, version };
}

async function startSession(role: Role, who: { id: string; sessionVersion: number }) {
  const { cookie, maxAge } = SESSION[role];
  const expires = Date.now() + maxAge * 1000;
  (await cookies()).set(cookie, sign(role, who.id, who.sessionVersion, expires), cookieOptions(maxAge));
}

/** A session only counts while the account is active, has a password, and wasn't logged out everywhere. */
function stillValid<T extends { active: boolean; passwordHash: string | null; sessionVersion: number }>(
  account: T | undefined,
  version: number,
): account is T {
  return Boolean(account && account.active && account.passwordHash && account.sessionVersion === version);
}

// ---------------------------------------------------------------------------
// Admins (committee)
// ---------------------------------------------------------------------------

/** The logged-in admin, or null. Deduplicated per request via React.cache(). */
export const currentAdmin = cache(async () => {
  const session = await readSession("admin");
  if (!session) return null;
  const [admin] = await db.select().from(admins).where(eq(admins.id, session.id));
  return stillValid(admin, session.version) ? admin : null;
});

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
  // Hash both sides so the comparison is constant-time even for different lengths.
  return safeEqual(hmac(password), hmac(expected));
}

/** Number of active admin accounts (0 means the first-time setup form is shown). */
export async function adminCount() {
  const [{ n }] = await db.select({ n: count() }).from(admins).where(eq(admins.active, true));
  return n;
}

export async function startAdminSession(admin: { id: string; sessionVersion: number }) {
  await startSession("admin", admin);
}

export async function endAdminSession() {
  (await cookies()).delete(SESSION.admin.cookie);
}

// ---------------------------------------------------------------------------
// Trainers
// ---------------------------------------------------------------------------

/** The logged-in trainer, or null. Deduplicated per request via React.cache(). */
export const currentTrainer = cache(async () => {
  const session = await readSession("trainer");
  if (!session) return null;
  const [trainer] = await db.select().from(trainers).where(eq(trainers.id, session.id));
  return stillValid(trainer, session.version) ? trainer : null;
});

/** Like requireAdmin, for trainer portal pages and actions. */
export async function requireTrainer() {
  const trainer = await currentTrainer();
  if (!trainer) redirect("/trainer/login");
  return trainer;
}

export async function startTrainerSession(trainer: { id: string; sessionVersion: number }) {
  await startSession("trainer", trainer);
}

export async function endTrainerSession() {
  (await cookies()).delete(SESSION.trainer.cookie);
}
