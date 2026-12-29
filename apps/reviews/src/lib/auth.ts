import "server-only";
import { cache } from "react";
import { and, count, eq, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  signVersionedSessionCookie,
  SSO_PAUSE_COOKIE,
  SSO_PAUSE_MAX_AGE_SEC,
  verifyVersionedSessionCookie,
} from "@pxl/auth/server";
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
const ADMIN_RETURN_COOKIE = "acm_admin_return";

function sign(role: Role, id: string, version: number, expires: number) {
  return signVersionedSessionCookie({ prefix: role, id, version, expires }, hmac);
}

function verify(role: Role, value: string | undefined) {
  return verifyVersionedSessionCookie(value, { prefix: role, signFn: hmac });
}

/** True when the trainer or admin account is an ephemeral test account. */
export function isTestAccount(account: { testExpiresAt?: Date | null } | null | undefined): boolean {
  return Boolean(account?.testExpiresAt);
}

/** The id and session version in a valid, unexpired session cookie, or null. */
async function readSession(role: Role) {
  return verify(role, (await cookies()).get(SESSION[role].cookie)?.value);
}

async function startSession(role: Role, who: { id: string; sessionVersion: number }, maxAgeOverride?: number) {
  const { cookie, maxAge: defaultMaxAge } = SESSION[role];
  const maxAge = maxAgeOverride ? Math.max(60, Math.min(defaultMaxAge, maxAgeOverride)) : defaultMaxAge;
  const expires = Date.now() + maxAge * 1000;
  const jar = await cookies();
  jar.set(cookie, sign(role, who.id, who.sessionVersion, expires), cookieOptions(maxAge));
  jar.delete({ name: SSO_PAUSE_COOKIE, path: "/" });
}

/** A session only counts while the account is active, has a password, isn't expired, and wasn't logged out everywhere. */
function stillValid<T extends { active: boolean; passwordHash: string | null; sessionVersion: number; testExpiresAt?: Date | null }>(
  account: T | undefined,
  version: number,
): account is T {
  if (!account || !account.active || !account.passwordHash || account.sessionVersion !== version) return false;
  if (account.testExpiresAt && account.testExpiresAt <= new Date()) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Admins (committee)
// ---------------------------------------------------------------------------

/** The logged-in admin, or null. */
export const currentAdmin = cache(async function currentAdmin() {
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

/** Number of active real admin accounts (0 means the first-time setup form is shown). */
export async function adminCount() {
  const [{ n }] = await db.select({ n: count() }).from(admins).where(and(eq(admins.active, true), isNull(admins.testExpiresAt)));
  return n;
}

export async function startAdminSession(admin: { id: string; sessionVersion: number }) {
  await startSession("admin", admin);
}

export async function startTestAdminSession(admin: { id: string; sessionVersion: number; testExpiresAt: Date | null }) {
  const jar = await cookies();
  const current = jar.get(SESSION.admin.cookie)?.value;
  if (current && !jar.get(ADMIN_RETURN_COOKIE)?.value && verify("admin", current)) {
    jar.set(ADMIN_RETURN_COOKIE, current, cookieOptions(SESSION.admin.maxAge));
  }
  const ttlSec = admin.testExpiresAt ? Math.ceil((admin.testExpiresAt.getTime() - Date.now()) / 1000) : 3600;
  await startSession("admin", admin, ttlSec);
}

export async function hasReturnAdminSession() {
  return Boolean(verify("admin", (await cookies()).get(ADMIN_RETURN_COOKIE)?.value));
}

export async function restoreReturnAdminSession() {
  const jar = await cookies();
  const saved = jar.get(ADMIN_RETURN_COOKIE)?.value;
  jar.delete(ADMIN_RETURN_COOKIE);
  const parsed = verify("admin", saved);
  if (!parsed || !saved) {
    jar.delete(SESSION.admin.cookie);
    return false;
  }
  const remainingSec = Math.max(60, Math.ceil((parsed.expires - Date.now()) / 1000));
  jar.set(SESSION.admin.cookie, saved, cookieOptions(remainingSec));
  return true;
}

export async function endAdminSession() {
  const jar = await cookies();
  jar.delete(SESSION.admin.cookie);
  jar.delete(ADMIN_RETURN_COOKIE);
  // Pause silent auto-SSO so explicit logout doesn't bounce staff straight back in.
  jar.set(SSO_PAUSE_COOKIE, "1", cookieOptions(SSO_PAUSE_MAX_AGE_SEC));
}

// ---------------------------------------------------------------------------
// Trainers
// ---------------------------------------------------------------------------

/** The logged-in trainer, or null. */
export const currentTrainer = cache(async function currentTrainer() {
  const session = await readSession("trainer");
  if (!session) return null;
  const [trainer] = await db.select().from(trainers).where(eq(trainers.id, session.id));
  return stillValid(trainer, session.version) && !trainer.deletedAt ? trainer : null;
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

export async function startTestTrainerSession(trainer: { id: string; sessionVersion: number; testExpiresAt: Date | null }) {
  const ttlSec = trainer.testExpiresAt ? Math.ceil((trainer.testExpiresAt.getTime() - Date.now()) / 1000) : 3600;
  await startSession("trainer", trainer, ttlSec);
}

export async function endTrainerSession() {
  const jar = await cookies();
  jar.delete(SESSION.trainer.cookie);
  // Pause silent auto-SSO so explicit logout doesn't bounce trainers straight back in.
  jar.set(SSO_PAUSE_COOKIE, "1", cookieOptions(SSO_PAUSE_MAX_AGE_SEC));
}
