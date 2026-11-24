import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { allowlist, db, users } from "@/db";
import { hmac, safeEqual } from "./crypto";

// ---------------------------------------------------------------------------
// Sessions: `${userId}.${sessionVersion}.${expires}.${sig}`, checked against the
// database on every request (banning or "log out everywhere" takes effect at once).
//
// The cookie is host-only (no Domain attribute) so it is never sent to any other
// subdomain — in particular never to PXL Reviews, which must stay anonymous.
// ---------------------------------------------------------------------------

const COOKIE = "arena_session";
const MAX_AGE = 60 * 60 * 24 * 30;

export const STUDENT_DOMAIN = "std.psut.edu.jo";

function sign(id: string, version: number, expires: number) {
  return `${id}.${version}.${expires}.${hmac(`session:${id}:${version}:${expires}`)}`;
}

/** The signed-in user, or null (bad/expired cookie, banned, or logged out everywhere). Deduplicated per request via React.cache(). */
export const currentUser = cache(async () => {
  const value = (await cookies()).get(COOKIE)?.value;
  if (!value) return null;
  const [id, v, exp] = value.split(".");
  const version = Number(v);
  const expires = Number(exp);
  if (!id || !Number.isInteger(version) || !Number.isFinite(expires) || expires < Date.now()) return null;
  if (!safeEqual(value, sign(id, version, expires))) return null;
  const [user] = await db.select().from(users).where(eq(users.id, id));
  if (!user || user.banned || user.sessionVersion !== version) return null;
  return user;
});

export type User = NonNullable<Awaited<ReturnType<typeof currentUser>>>;

// Call at the top of every protected page AND every server action:
// actions are reachable by direct POST, so a page check alone is not enough.
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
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
 * The /admin sections a developer (not an admin) may open: system tools and
 * help reports. Everything else (members, allowlist, training, club, Discord,
 * the members CSV) stays admins only.
 */
export const DEVELOPER_SECTIONS = ["overview", "data", "ide", "log", "feedback"] as const;

/** A signed-in admin or developer; anyone else is sent home. Call in the panel AND in actions developers may use. */
export async function requireDeveloper() {
  const user = await requireUser();
  if (!user.isAdmin && !user.isDeveloper) redirect("/");
  return user;
}

/** Set the 30-day session cookie. */
export async function startSession(user: { id: string; sessionVersion: number }) {
  const expires = Date.now() + MAX_AGE * 1000;
  (await cookies()).set(COOKIE, sign(user.id, user.sessionVersion, expires), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: MAX_AGE,
    path: "/",
  });
}

/** Delete the session cookie on this browser. */
export async function endSession() {
  (await cookies()).delete(COOKIE);
}

function adminEmails() {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Who may sign in: any @std.psut.edu.jo student, anyone on the admin allowlist
 * (alumni, trainers, guests… until its expiry date, if any), and the bootstrap
 * admins in ADMIN_EMAILS.
 * Returns the account to sign in as, or why not.
 */
export async function admit(emailRaw: string, name: string) {
  const email = emailRaw.trim().toLowerCase();
  const isBootstrapAdmin = adminEmails().includes(email);
  const isStudent = email.endsWith(`@${STUDENT_DOMAIN}`);
  const [entry] = isStudent ? [] : await db.select().from(allowlist).where(eq(allowlist.email, email));
  const expired = Boolean(entry?.expiresAt && entry.expiresAt <= new Date());
  const allowed = expired ? undefined : entry;

  if (!isStudent && !allowed && !isBootstrapAdmin) return { ok: false as const, reason: expired ? ("expired" as const) : ("domain" as const) };

  const [existing] = await db.select().from(users).where(eq(users.email, email));
  if (existing) {
    if (existing.banned) return { ok: false as const, reason: "banned" as const };
    if (isBootstrapAdmin && !existing.isAdmin) {
      await db.update(users).set({ isAdmin: true }).where(eq(users.id, existing.id));
    }
    return { ok: true as const, user: existing };
  }

  const [created] = await db
    .insert(users)
    .values({
      email,
      name: name.trim().slice(0, 80) || email.split("@")[0],
      kind: isStudent ? "student" : (allowed?.kind ?? "trainer"),
      isAdmin: isBootstrapAdmin,
    })
    .returning();
  return { ok: true as const, user: created };
}
