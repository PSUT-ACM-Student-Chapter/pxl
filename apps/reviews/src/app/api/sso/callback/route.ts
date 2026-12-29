import { and, eq, isNull, lt } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { adminRoles, admins, db, ssoNonces, trainers } from "@/db";
import { asActor, audit } from "@/lib/audit";
import { isTestAccount, startAdminSession, startTrainerSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { findSyncedReviewsPrincipal, invalidatePolicyCache, isCentralPolicyActive } from "@/lib/policy";
import {
  resolveReviewsOrigin,
  REVIEWS_SSO_STATE_COOKIE,
  safeCompare,
  SSO_PASSWORD_SENTINEL,
  ssoNoStoreHeaders,
  verifySsoToken,
  type SsoPortal,
} from "@/lib/sso";

export const dynamic = "force-dynamic";

// GET /api/sso/callback?token=<signed-arena-token>&portal=admin|trainer&prompt=none?
// Completes CSRF-bound, replay-protected Arena SSO for Reviews admins & trainers,
// issuing a host-only acm_admin or acm_trainer session cookie. Never used on /r/[code].

const NO_STORE = ssoNoStoreHeaders();

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const fallbackPortal: SsoPortal = url.searchParams.get("portal") === "trainer" ? "trainer" : "admin";
  const silent = url.searchParams.get("prompt") === "none";
  const origin = resolveReviewsOrigin(await baseUrl());

  const fail = (portal: SsoPortal, code: string) => {
    const loginBase = portal === "trainer" ? "/trainer/login" : "/admin/login";
    return NextResponse.redirect(new URL(`${loginBase}?sso=${silent ? "none" : code}`, origin), { headers: NO_STORE });
  };

  const jar = await cookies();
  const expectedState = jar.get(REVIEWS_SSO_STATE_COOKIE)?.value;
  jar.delete({ name: REVIEWS_SSO_STATE_COOKIE, path: "/api/sso/callback" });

  const payload = verifySsoToken(token);
  if (!payload) {
    return fail(fallbackPortal, "invalid");
  }
  if (!expectedState || !safeCompare(expectedState, payload.state)) {
    return fail(payload.portal, "csrf");
  }

  // Atomic one-time nonce claim via Postgres primary key conflict check.
  const inserted = await db
    .insert(ssoNonces)
    .values({ nonce: payload.nonce, expiresAt: new Date(payload.exp) })
    .onConflictDoNothing()
    .returning({ nonce: ssoNonces.nonce });
  if (inserted.length === 0) {
    return fail(payload.portal, "replayed");
  }

  // Sampled (~5%) opportunistic pruning of expired SSO nonces to avoid per-login table churn.
  if (Math.random() < 0.05) {
    void db
      .delete(ssoNonces)
      .where(lt(ssoNonces.expiresAt, new Date()))
      .catch(() => {});
  }

  const email = payload.email.trim().toLowerCase();

  if (payload.portal === "admin") {
    const [centralActive, syncedPrincipal, [existing]] = await Promise.all([
      isCentralPolicyActive(),
      findSyncedReviewsPrincipal(email),
      db.select().from(admins).where(eq(admins.email, email)),
    ]);
    const hasSyncedAccess = Boolean(syncedPrincipal && (syncedPrincipal.isSuper || syncedPrincipal.roles.length > 0));

    // When central Arena policy sync is active, fail closed if the user's Reviews roles were revoked in Arena.
    if (centralActive && !payload.isSuper && !hasSyncedAccess) {
      return fail("admin", "not_authorized");
    }

    if (existing) {
      if (isTestAccount(existing)) {
        return fail("admin", "test_account");
      }
      if (!existing.active) {
        return fail("admin", "inactive");
      }
      if (!existing.passwordHash) {
        await db.update(admins).set({ passwordHash: SSO_PASSWORD_SENTINEL }).where(eq(admins.id, existing.id));
      }
      await startAdminSession(existing);
      await audit(asActor("admin", existing), "admin.sso_login", undefined, { via: "arena", silent });
      return NextResponse.redirect(new URL("/admin", origin), { headers: NO_STORE });
    }

    // Auto-provision verified Arena super-admins or staff holding a centrally synced Reviews role.
    if (payload.isSuper || hasSyncedAccess) {
      const [created] = await db
        .insert(admins)
        .values({
          name: payload.name,
          email,
          passwordHash: SSO_PASSWORD_SENTINEL,
          active: true,
        })
        .onConflictDoNothing({ target: admins.email })
        .returning();
      const targetAdmin = created ?? (await db.select().from(admins).where(eq(admins.email, email)))[0];
      if (targetAdmin) {
        if (isTestAccount(targetAdmin)) {
          return fail("admin", "test_account");
        }
        if (!targetAdmin.active) {
          return fail("admin", "inactive");
        }
        if (!targetAdmin.passwordHash) {
          await db.update(admins).set({ passwordHash: SSO_PASSWORD_SENTINEL }).where(eq(admins.id, targetAdmin.id));
        }
        if (payload.isSuper || syncedPrincipal?.isSuper) {
          await db.insert(adminRoles).values({ adminId: targetAdmin.id, roleSlug: "super_admin" }).onConflictDoNothing();
        }
        invalidatePolicyCache();
        await startAdminSession(targetAdmin);
        await audit(asActor("admin", targetAdmin), created ? "admin.sso_provision" : "admin.sso_login", undefined, {
          via: "arena",
          silent,
        });
        return NextResponse.redirect(new URL("/admin", origin), { headers: NO_STORE });
      }
    }

    return fail("admin", "not_authorized");
  }

  // Trainer portal SSO (skip soft-deleted or ephemeral test trainer accounts to avoid silent SSO loops).
  const [trainer] = await db
    .select()
    .from(trainers)
    .where(and(eq(trainers.email, email), isNull(trainers.deletedAt)));
  if (!trainer) {
    return fail("trainer", "not_authorized");
  }
  if (isTestAccount(trainer)) {
    return fail("trainer", "test_account");
  }
  if (!trainer.active) {
    return fail("trainer", "inactive");
  }
  if (!trainer.passwordHash) {
    await db.update(trainers).set({ passwordHash: SSO_PASSWORD_SENTINEL }).where(eq(trainers.id, trainer.id));
  }
  await startTrainerSession(trainer);
  await audit(asActor("trainer", trainer), "trainer.sso_login", undefined, { via: "arena", silent });
  return NextResponse.redirect(new URL("/trainer", origin), { headers: NO_STORE });
}
