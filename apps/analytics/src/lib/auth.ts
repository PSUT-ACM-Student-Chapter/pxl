import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import { and, eq, gt, lt } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { AnalyticsCapability } from "@pxl/policy";
import { db, isDatabaseConfigured, sessions } from "@/db";
import { resolveAnalyticsAccess, type ResolvedAnalyticsAccess } from "./policy";

export const SESSION_COOKIE = "pxl_analytics_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export type AnalyticsSessionUser = {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  handle: string | null;
  access: ResolvedAnalyticsAccess;
};

/** Issue a host-only HttpOnly Analytics session cookie after verified Arena SSO handoff. */
export async function startAnalyticsSession(user: {
  userId: string;
  email: string;
  name: string;
  handle: string | null;
  isSuper: boolean;
}): Promise<void> {
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  // Prune expired sessions opportunistically (low-cost indexed delete).
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date())).catch(() => {});

  await db.insert(sessions).values({
    tokenHash,
    userId: user.userId,
    email: user.email.trim().toLowerCase(),
    name: user.name.trim().slice(0, 80),
    handle: user.handle,
    isSuper: user.isSuper,
    expiresAt,
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

/** Clear the host-only Analytics session cookie and delete its DB record. */
export async function clearAnalyticsSession(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE)?.value;
  if (rawToken && isDatabaseConfigured()) {
    await db
      .delete(sessions)
      .where(eq(sessions.tokenHash, hashSessionToken(rawToken)))
      .catch(() => {});
  }
  cookieStore.delete(SESSION_COOKIE);
}

/** Read and validate the currently signed-in Analytics staff user (deduplicated per request via React cache). */
export const currentAnalyticsUser = cache(async (): Promise<AnalyticsSessionUser | null> => {
  if (!isDatabaseConfigured()) return null;
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE)?.value;
  if (!rawToken || rawToken.length < 20) return null;

  const [row] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashSessionToken(rawToken)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;

  const access = await resolveAnalyticsAccess(row.email, row.isSuper);
  if (!access.allowed) return null;

  return {
    sessionId: row.id,
    userId: row.userId,
    email: row.email,
    name: row.name,
    handle: row.handle,
    access,
  };
});

/** Enforce authentication and an optional `@pxl/policy` Analytics capability on server pages/actions. */
export async function requireAnalyticsUser(capability: AnalyticsCapability = "analytics.view"): Promise<AnalyticsSessionUser> {
  const user = await currentAnalyticsUser();
  if (!user) {
    redirect("/login");
  }
  if (!user.access.isSuper && !user.access.capabilities.has(capability)) {
    redirect("/?denied=1");
  }
  return user;
}
