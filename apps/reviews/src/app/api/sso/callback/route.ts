import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { adminRoles, admins, db, trainers } from "@/db";
import { asActor, audit } from "@/lib/audit";
import { startAdminSession, startTrainerSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { findSyncedReviewsPrincipal, invalidatePolicyCache, isCentralPolicyActive } from "@/lib/policy";
import { SSO_PASSWORD_SENTINEL, verifySsoToken } from "@/lib/sso";

// GET /api/sso/callback?token=<signed-arena-token>
// Completes one-click Arena SSO for Reviews admins & trainers, issuing a
// host-only acm_admin or acm_trainer session cookie. Never used on /r/[code].

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const origin = await baseUrl();

  const payload = verifySsoToken(token);
  if (!payload) {
    return NextResponse.redirect(new URL("/admin/login?sso=invalid", origin), { headers: NO_STORE });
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
      return NextResponse.redirect(new URL("/admin/login?sso=not_authorized", origin), { headers: NO_STORE });
    }

    if (existing) {
      if (!existing.active) {
        return NextResponse.redirect(new URL("/admin/login?sso=inactive", origin), { headers: NO_STORE });
      }
      if (!existing.passwordHash) {
        await db.update(admins).set({ passwordHash: SSO_PASSWORD_SENTINEL }).where(eq(admins.id, existing.id));
      }
      await startAdminSession(existing);
      await audit(asActor("admin", existing), "admin.sso_login", undefined, { via: "arena" });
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
        .returning();
      if (created) {
        if (payload.isSuper || syncedPrincipal?.isSuper) {
          await db.insert(adminRoles).values({ adminId: created.id, roleSlug: "super_admin" }).onConflictDoNothing();
        }
        invalidatePolicyCache();
        await startAdminSession(created);
        await audit(asActor("admin", created), "admin.sso_provision", undefined, { via: "arena" });
        return NextResponse.redirect(new URL("/admin", origin), { headers: NO_STORE });
      }
    }

    return NextResponse.redirect(new URL("/admin/login?sso=not_authorized", origin), { headers: NO_STORE });
  }

  // Trainer portal SSO
  const [trainer] = await db.select().from(trainers).where(eq(trainers.email, email));
  if (!trainer) {
    return NextResponse.redirect(new URL("/trainer/login?sso=not_authorized", origin), { headers: NO_STORE });
  }
  if (!trainer.active) {
    return NextResponse.redirect(new URL("/trainer/login?sso=inactive", origin), { headers: NO_STORE });
  }
  if (!trainer.passwordHash) {
    await db.update(trainers).set({ passwordHash: SSO_PASSWORD_SENTINEL }).where(eq(trainers.id, trainer.id));
  }
  await startTrainerSession(trainer);
  await audit(asActor("trainer", trainer), "trainer.sso_login", undefined, { via: "arena" });
  return NextResponse.redirect(new URL("/trainer", origin), { headers: NO_STORE });
}
