import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  signVersionedSessionCookie,
  SSO_PAUSE_COOKIE,
  verifyVersionedSessionCookie,
} from "@pxl/auth/server";
import { allowlist, db, users } from "@/db";
import { batchFromStudentEmail, STUDENT_DOMAIN } from "./batch";
import { hmac } from "./crypto";
import { extractStudentIdFromEmail } from "./form-schema";
import { isAllowedDuringIcpcContest } from "./icpc-rules";
import { shouldUseSecureCookies } from "./lan-profile";

export { STUDENT_DOMAIN };

// ---------------------------------------------------------------------------
// Sessions: `${userId}.${sessionVersion}.${expires}.${sig}`, checked against the
// database on every request (banning or "log out everywhere" takes effect at once).
//
// The cookie is host-only (no Domain attribute) so it is never sent to any other
// subdomain — in particular never to PXL Reviews, which must stay anonymous.
// ---------------------------------------------------------------------------

const COOKIE = "arena_session";
const RETURN_COOKIE = "arena_return_session";
const MAX_AGE = 60 * 60 * 24 * 30;

function sign(id: string, version: number, expires: number) {
  return signVersionedSessionCookie({ prefix: "session", id, version, expires }, hmac);
}

function verifyToken(value: string | undefined) {
  return verifyVersionedSessionCookie(value, { prefix: "session", signFn: hmac });
}

/** True when the account is an ephemeral test account. */
export function isTestUser(user: { testExpiresAt?: Date | null } | null | undefined): boolean {
  return Boolean(user?.testExpiresAt);
}

/** The signed-in user, or null (bad/expired cookie, banned, expired test account, or logged out everywhere). */
export const currentUser = cache(async function currentUser() {
  const token = verifyToken((await cookies()).get(COOKIE)?.value);
  if (!token) return null;
  const [user] = await db.select().from(users).where(eq(users.id, token.id));
  if (!user || user.banned || user.sessionVersion !== token.version) return null;
  if (user.testExpiresAt && user.testExpiresAt <= new Date()) return null;
  return user;
});

export type User = NonNullable<Awaited<ReturnType<typeof currentUser>>>;

// Call at the top of every protected page AND every server action:
// actions are reachable by direct POST, so a page check alone is not enough.
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const reqHeaders = await headers();
  const reqPathname = reqHeaders.get("x-pathname");
  if (reqPathname && !isAllowedDuringIcpcContest(reqPathname)) {
    const { getActiveLockedIcpcContest, logIcpcLockoutAttempt } = await import("./icpc");
    const locked = await getActiveLockedIcpcContest(user);
    if (locked) {
      await logIcpcLockoutAttempt(locked, {
        kind: "arena_route",
        path: reqPathname,
        userId: user.id,
        email: user.email,
        name: user.name,
        ip: reqHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() || null,
      });
      redirect(`/icpc/${encodeURIComponent(locked.slug)}`);
    }
  }
  return user;
}

/** A signed-in member whose Codeforces handle is verified. */
export async function requireMember() {
  const user = await requireUser();
  if (!user.cfHandle) redirect("/me");
  return user as User & { cfHandle: string };
}

/** A signed-in admin; anyone else is sent home. Call in admin pages AND admin actions. */
export async function requireAdmin() {
  const user = await requireUser();
  if (!user.isAdmin) redirect("/");
  return user;
}

/**
 * The /admin sections a developer (not an admin) may open: system tools,
 * test accounts and help reports. Everything else (members, allowlist,
 * training, club, Discord, the members CSV) stays admins only.
 */
export const DEVELOPER_SECTIONS = ["overview", "feedback", "system"] as const;

/** A signed-in admin or developer; anyone else is sent home. Call in the panel AND in actions developers may use. */
export async function requireDeveloper() {
  const user = await requireUser();
  if (!user.isAdmin && !user.isDeveloper) redirect("/");
  return user;
}

const cookieOpts = (maxAge: number) => ({
  httpOnly: true,
  secure: shouldUseSecureCookies(),
  sameSite: "lax" as const,
  maxAge,
  path: "/",
});

/** Set the 30-day session cookie. */
export async function startSession(user: { id: string; sessionVersion: number }) {
  const expires = Date.now() + MAX_AGE * 1000;
  const jar = await cookies();
  jar.set(COOKIE, sign(user.id, user.sessionVersion, expires), cookieOpts(MAX_AGE));
  jar.delete({ name: SSO_PAUSE_COOKIE, path: "/" });
}

/**
 * Switch into an ephemeral test account while stashing the caller's real
 * session in a signed return cookie so they can jump back in one click.
 */
export async function startTestSession(testUser: { id: string; sessionVersion: number; testExpiresAt: Date | null }) {
  const jar = await cookies();
  const current = jar.get(COOKIE)?.value;
  // Keep the original real session if we aren't already holding one.
  if (current && !jar.get(RETURN_COOKIE)?.value && verifyToken(current)) {
    jar.set(RETURN_COOKIE, current, cookieOpts(MAX_AGE));
  }
  const ttlSec = testUser.testExpiresAt
    ? Math.max(60, Math.min(MAX_AGE, Math.ceil((testUser.testExpiresAt.getTime() - Date.now()) / 1000)))
    : 3600;
  const expires = Date.now() + ttlSec * 1000;
  jar.set(COOKIE, sign(testUser.id, testUser.sessionVersion, expires), cookieOpts(ttlSec));
}

/** Whether the browser holds a valid return-to-real-account cookie. */
export async function hasReturnSession() {
  return Boolean(verifyToken((await cookies()).get(RETURN_COOKIE)?.value));
}

/** Resolve the verified real user stashed in the return cookie (null if none, expired, or revoked). */
export async function returnSessionUser() {
  const parsed = verifyToken((await cookies()).get(RETURN_COOKIE)?.value);
  if (!parsed) return null;
  const [user] = await db.select().from(users).where(eq(users.id, parsed.id)).limit(1);
  if (!user || user.banned || user.sessionVersion !== parsed.version || isTestUser(user)) return null;
  return user;
}

/** Restore the stashed real session cookie (returns false if none/expired). */
export async function restoreReturnSession() {
  const jar = await cookies();
  const saved = jar.get(RETURN_COOKIE)?.value;
  jar.delete(RETURN_COOKIE);
  const parsed = verifyToken(saved);
  if (!parsed || !saved) {
    jar.delete(COOKIE);
    return false;
  }
  const remainingSec = Math.max(60, Math.ceil((parsed.expires - Date.now()) / 1000));
  jar.set(COOKIE, saved, cookieOpts(remainingSec));
  return true;
}

/** Delete the session cookie (and any stashed return cookie) on this browser. */
export async function endSession() {
  const jar = await cookies();
  jar.delete(COOKIE);
  jar.delete(RETURN_COOKIE);
}

function adminEmails() {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Who may sign in: any @std.psut.edu.jo student (unless ALLOWLIST_ONLY=1, e.g.
 * on dev-arena), anyone on the admin allowlist (until its expiry date, if any),
 * existing admins, and the bootstrap admins in ADMIN_EMAILS.
 * Returns the account to sign in as, or why not.
 */
export async function admit(emailRaw: string, name: string) {
  const email = emailRaw.trim().toLowerCase();
  const isBootstrapAdmin = adminEmails().includes(email);
  const isStudent = email.endsWith(`@${STUDENT_DOMAIN}`);
  const { isAllowlistOnlyEnabled } = await import("./runtime-settings");
  const openStudent = isStudent && !(await isAllowlistOnlyEnabled());
  const [entry] = openStudent ? [] : await db.select().from(allowlist).where(eq(allowlist.email, email));
  const expired = Boolean(entry?.expiresAt && entry.expiresAt <= new Date());
  const allowed = expired ? undefined : entry;

  const [existing] = await db.select().from(users).where(eq(users.email, email));
  if (!openStudent && !allowed && !isBootstrapAdmin && !existing?.isAdmin) {
    return { ok: false as const, reason: expired ? ("expired" as const) : ("domain" as const) };
  }

  const extractedStudentId = extractStudentIdFromEmail(email);

  if (existing) {
    if (existing.banned) return { ok: false as const, reason: "banned" as const };
    const patch: Partial<typeof users.$inferInsert> = {};
    if (isBootstrapAdmin && !existing.isAdmin) patch.isAdmin = true;
    if (!existing.studentId && extractedStudentId) patch.studentId = extractedStudentId;
    if (Object.keys(patch).length > 0) {
      await db.update(users).set(patch).where(eq(users.id, existing.id));
    }
    const resolvedUser = Object.keys(patch).length > 0 ? { ...existing, ...patch } : existing;
    const { claimExternalTeamMemberships } = await import("./teams");
    await claimExternalTeamMemberships({
      id: resolvedUser.id,
      email: resolvedUser.email,
      studentId: resolvedUser.studentId,
    }).catch((e) => console.error("[auth] claimExternalTeamMemberships failed", e));
    return {
      ok: true as const,
      user: resolvedUser,
      isNew: false as const,
    };
  }

  const [created] = await db
    .insert(users)
    .values({
      email,
      name: name.trim().slice(0, 80) || email.split("@")[0],
      kind: isStudent ? "student" : (allowed?.kind ?? "trainer"),
      batch: batchFromStudentEmail(email),
      studentId: extractedStudentId,
      isAdmin: isBootstrapAdmin,
    })
    .returning();
  const { claimExternalTeamMemberships } = await import("./teams");
  await claimExternalTeamMemberships({
    id: created.id,
    email: created.email,
    studentId: created.studentId,
  }).catch((e) => console.error("[auth] claimExternalTeamMemberships failed", e));
  return { ok: true as const, user: created, isNew: true as const };
}
