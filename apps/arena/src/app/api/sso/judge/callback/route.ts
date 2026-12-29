import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { eq, inArray, sql } from "drizzle-orm";
import { ssoNoStoreHeaders } from "@pxl/auth/server";
import { db, kv, roles, userRoles, users } from "@/db";
import { isTestUser, startSession } from "@/lib/auth";
import { batchFromStudentEmail, STUDENT_DOMAIN } from "@/lib/batch";
import { safeEqual } from "@/lib/crypto";
import { extractStudentIdFromEmail } from "@/lib/form-schema";
import {
  isJudgePortalProfile,
  isJudgePortalRequest,
  isSafeJudgeReturnPath,
  resolveRequestHost,
} from "@/lib/lan-profile";
import { resolveTrustedJudgeOrigin, verifyJudgeSsoToken } from "@/lib/sso";
import { JUDGE_SSO_STATE_COOKIE } from "../start/route";

export const dynamic = "force-dynamic";

const NO_STORE = ssoNoStoreHeaders();

/**
 * GET /api/sso/judge/callback?token=<hmac-token>&next=<safe-relative-path>
 * Runs ONLY on Judge Portal requests (`judge.psutacm.com` / `ARENA_PROFILE=judge-portal`).
 * Verifies the 60-second Arena SSO token + Login-CSRF state cookie, consumes its one-time
 * nonce atomically in Postgres `kv`, syncs user + roles on isolated Judge DBs (never mutating
 * shared Arena DB permissions in Mode 1), sets a host-only session cookie, and redirects to `next`.
 */
export async function GET(request: Request) {
  const hostHeader = resolveRequestHost(request.headers);
  if (!isJudgePortalRequest(hostHeader)) {
    return new NextResponse("Not Found", { status: 404, headers: NO_STORE });
  }

  const judgeOrigin = resolveTrustedJudgeOrigin(request.headers);
  if (!judgeOrigin) {
    return new NextResponse("Misconfigured Judge Portal origin", { status: 500, headers: NO_STORE });
  }

  const redirectTo = (path: string) => NextResponse.redirect(new URL(path, judgeOrigin), { headers: NO_STORE });

  const url = new URL(request.url);
  const nextPath = isSafeJudgeReturnPath(url.searchParams.get("next"));
  const token = url.searchParams.get("token");
  const silent = url.searchParams.get("prompt") === "none";
  const failTo = (code: string) => {
    const dest = new URL("/login", judgeOrigin);
    dest.searchParams.set("e", silent ? "sso_none" : code);
    if (nextPath !== "/judge") dest.searchParams.set("next", nextPath);
    return NextResponse.redirect(dest, { headers: NO_STORE });
  };

  const jar = await cookies();
  const expectedState = jar.get(JUDGE_SSO_STATE_COOKIE)?.value;
  jar.delete({ name: JUDGE_SSO_STATE_COOKIE, path: "/api/sso/judge/callback" });

  const payload = verifyJudgeSsoToken(token);
  if (!payload) {
    return failTo("sso_invalid");
  }
  if (!expectedState || !safeEqual(expectedState, payload.state)) {
    return failTo("sso_csrf");
  }

  // Atomic one-time nonce claim via kv primary-key conflict check (`kv.value` is text).
  const nonceKey = `sso:judge:nonce:${payload.nonce}`;
  const inserted = await db
    .insert(kv)
    .values({ key: nonceKey, value: JSON.stringify({ exp: payload.exp }), updatedAt: new Date() })
    .onConflictDoNothing()
    .returning({ key: kv.key });
  if (inserted.length === 0) {
    return failTo("sso_replayed");
  }

  // Sampled (~5%) B-tree range pruning of expired SSO nonces (avoids per-login table churn).
  if (Math.random() < 0.05) {
    const nowCutoff = new Date(Date.now() - 10 * 60_000).toISOString();
    void db
      .delete(kv)
      .where(
        sql`${kv.key} >= 'sso:judge:nonce:' and ${kv.key} < 'sso:judge:nonce;' and ${kv.updatedAt} < ${nowCutoff}::timestamptz`,
      )
      .catch(() => {});
  }

  const isolatedDb = isJudgePortalProfile();
  const email = payload.email;
  const [existing] = await db.select().from(users).where(eq(users.email, email));
  if (existing?.banned) {
    return failTo("sso_banned");
  }
  if (existing && isTestUser(existing)) {
    return failTo("sso_test_account");
  }

  let resolvedUser = existing;
  if (existing) {
    // Only mutate isAdmin on an isolated Judge DB (Mode 2); in Mode 1 shared DB, Arena is already authoritative.
    if (isolatedDb) {
      const patch: Partial<typeof users.$inferInsert> = {};
      if (existing.isAdmin !== payload.isSuper) patch.isAdmin = payload.isSuper;
      if (payload.name && payload.name !== existing.name) patch.name = payload.name;
      if (payload.handle && !existing.cfHandle) patch.cfHandle = payload.handle;
      if (Object.keys(patch).length > 0) {
        await db.update(users).set(patch).where(eq(users.id, existing.id));
        resolvedUser = { ...existing, ...patch };
      }
    }
  } else {
    const isStudent = email.endsWith(`@${STUDENT_DOMAIN}`);
    const [created] = await db
      .insert(users)
      .values({
        email,
        name: payload.name,
        kind: isStudent ? "student" : "trainer",
        batch: batchFromStudentEmail(email),
        studentId: extractStudentIdFromEmail(email),
        cfHandle: payload.handle,
        isAdmin: isolatedDb ? payload.isSuper : false,
      })
      .returning();
    resolvedUser = created;
  }

  if (!resolvedUser) {
    return failTo("sso_invalid");
  }

  // In Mode 2 (isolated Judge DB), sync Arena RBAC roles so non-super judges & managers keep their capabilities.
  if (isolatedDb) {
    const validRoleSlugs =
      payload.roles.length > 0
        ? (
            await db
              .select({ slug: roles.slug })
              .from(roles)
              .where(inArray(roles.slug, payload.roles))
          ).map((r) => r.slug)
        : [];
    await db.transaction(async (tx) => {
      await tx.delete(userRoles).where(eq(userRoles.userId, resolvedUser.id));
      if (validRoleSlugs.length > 0) {
        await tx
          .insert(userRoles)
          .values(validRoleSlugs.map((roleSlug) => ({ userId: resolvedUser.id, roleSlug })))
          .onConflictDoNothing();
      }
    });
  }

  await startSession({ id: resolvedUser.id, sessionVersion: resolvedUser.sessionVersion });
  return redirectTo(nextPath);
}
