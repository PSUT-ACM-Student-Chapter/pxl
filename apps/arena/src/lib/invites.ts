import "server-only";
import { randomBytes } from "node:crypto";
import { and, count, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { allowlist, allowlistInviteRedemptions, allowlistInvites, db, memberKinds, users } from "@/db";
import { STUDENT_DOMAIN } from "./auth";
import { buildAllowlistNote, evaluateInviteStatus, sanitizeInviteCode, type InviteStatus } from "./invite-rules";

export function generateInviteCode(): string {
  // 9 random bytes → 12 base64url chars (72 bits of entropy, clean to copy/share).
  return randomBytes(9).toString("base64url");
}

export type InviteDetails = {
  id: string;
  code: string;
  label: string;
  kind: string;
  kindLabel: string;
  note: string | null;
  maxUses: number | null;
  usesCount: number;
  expiresAt: Date | null;
  accessExpiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  status: InviteStatus;
};

/** Look up a single invite link by its public code (for `/invite/[code]`). */
export async function findInviteByCode(rawCode: string): Promise<InviteDetails | null> {
  const code = sanitizeInviteCode(rawCode);
  if (!code) return null;
  const [row] = await db
    .select({
      id: allowlistInvites.id,
      code: allowlistInvites.code,
      label: allowlistInvites.label,
      kind: allowlistInvites.kind,
      kindLabel: memberKinds.label,
      note: allowlistInvites.note,
      maxUses: allowlistInvites.maxUses,
      usesCount: allowlistInvites.usesCount,
      expiresAt: allowlistInvites.expiresAt,
      accessExpiresAt: allowlistInvites.accessExpiresAt,
      revokedAt: allowlistInvites.revokedAt,
      createdAt: allowlistInvites.createdAt,
    })
    .from(allowlistInvites)
    .leftJoin(memberKinds, eq(memberKinds.slug, allowlistInvites.kind))
    .where(eq(allowlistInvites.code, code));
  if (!row) return null;
  return {
    ...row,
    kindLabel: row.kindLabel ?? row.kind,
    status: evaluateInviteStatus(row),
  };
}

export type InviteRedemptionRow = {
  id: string;
  inviteId: string;
  email: string;
  redeemedAt: Date;
  handle: string | null;
};

export type AdminInviteRow = InviteDetails & {
  creatorLabel: string | null;
  redemptions: InviteRedemptionRow[];
};

const REDEMPTION_PREVIEW_LIMIT = 200;

/** All invite links with bounded recent redemption history and SQL-aggregated KPIs for Admin → People → Allowlist. */
export async function listInvitesWithStats() {
  const [invites, redemptions, [agg]] = await Promise.all([
    db
      .select({
        id: allowlistInvites.id,
        code: allowlistInvites.code,
        label: allowlistInvites.label,
        kind: allowlistInvites.kind,
        kindLabel: memberKinds.label,
        note: allowlistInvites.note,
        maxUses: allowlistInvites.maxUses,
        usesCount: allowlistInvites.usesCount,
        expiresAt: allowlistInvites.expiresAt,
        accessExpiresAt: allowlistInvites.accessExpiresAt,
        revokedAt: allowlistInvites.revokedAt,
        createdAt: allowlistInvites.createdAt,
        creatorHandle: users.cfHandle,
        creatorName: users.name,
      })
      .from(allowlistInvites)
      .leftJoin(memberKinds, eq(memberKinds.slug, allowlistInvites.kind))
      .leftJoin(users, eq(users.id, allowlistInvites.createdBy))
      .orderBy(desc(allowlistInvites.createdAt)),
    db
      .select({
        id: allowlistInviteRedemptions.id,
        inviteId: allowlistInviteRedemptions.inviteId,
        email: allowlistInviteRedemptions.email,
        redeemedAt: allowlistInviteRedemptions.redeemedAt,
        handle: users.cfHandle,
      })
      .from(allowlistInviteRedemptions)
      .leftJoin(users, eq(users.email, allowlistInviteRedemptions.email))
      .orderBy(desc(allowlistInviteRedemptions.redeemedAt))
      .limit(REDEMPTION_PREVIEW_LIMIT),
    db
      .select({
        totalRedemptions: count(),
        linkedAccounts: sql<number>`count(distinct ${users.id}) filter (where ${users.cfHandle} is not null)::int`,
      })
      .from(allowlistInviteRedemptions)
      .leftJoin(users, eq(users.email, allowlistInviteRedemptions.email)),
  ]);

  const byInvite = new Map<string, InviteRedemptionRow[]>();
  for (const r of redemptions) {
    const list = byInvite.get(r.inviteId) ?? [];
    list.push(r);
    byInvite.set(r.inviteId, list);
  }

  const now = new Date();
  const rows: AdminInviteRow[] = invites.map((inv) => ({
    id: inv.id,
    code: inv.code,
    label: inv.label,
    kind: inv.kind,
    kindLabel: inv.kindLabel ?? inv.kind,
    note: inv.note,
    maxUses: inv.maxUses,
    usesCount: inv.usesCount,
    expiresAt: inv.expiresAt,
    accessExpiresAt: inv.accessExpiresAt,
    revokedAt: inv.revokedAt,
    createdAt: inv.createdAt,
    status: evaluateInviteStatus(inv, now),
    creatorLabel: inv.creatorHandle ?? inv.creatorName ?? null,
    redemptions: byInvite.get(inv.id) ?? [],
  }));

  const activeCount = rows.filter((r) => r.status === "active").length;

  return {
    rows,
    activeCount,
    totalRedemptions: agg?.totalRedemptions ?? 0,
    linkedAccounts: agg?.linkedAccounts ?? 0,
  };
}

export type RedeemInviteResult =
  | { ok: true; inviteId: string | null; kind: string; alreadyRedeemed: boolean }
  | { ok: false; reason: "invite_invalid" | "invite_revoked" | "invite_expired" | "invite_full" | "banned" };

class InviteClaimFailed extends Error {
  constructor(readonly reason: "invite_revoked" | "invite_expired" | "invite_full") {
    super(reason);
  }
}

/**
 * Transactionally claim an invite link for `emailRaw` and ensure the email is on the allowlist.
 * - Open `@std.psut.edu.jo` students skip redemption so they never burn guest seats.
 * - Banned accounts are rejected before touching seats or the allowlist.
 * - Re-using an already-redeemed link does NOT re-insert a removed user into `allowlist`
 *   (so admin removals and revocations cannot be bypassed).
 */
export async function redeemInviteForEmail(rawCode: string, emailRaw: string): Promise<RedeemInviteResult> {
  const code = sanitizeInviteCode(rawCode);
  if (!code) return { ok: false, reason: "invite_invalid" };
  const email = emailRaw.trim().toLowerCase();
  if (!email) return { ok: false, reason: "invite_invalid" };

  // Open PSUT students already have access; never burn a guest seat or pollute allowlist.
  const { isAllowlistOnlyEnabled } = await import("./runtime-settings");
  if (email.endsWith(`@${STUDENT_DOMAIN}`) && !(await isAllowlistOnlyEnabled())) {
    return { ok: true, inviteId: null, kind: "student", alreadyRedeemed: true };
  }

  // Never let a banned user consume a capped invite seat or write to allowlist.
  const [existingUser] = await db
    .select({ banned: users.banned })
    .from(users)
    .where(eq(users.email, email));
  if (existingUser?.banned) return { ok: false, reason: "banned" };

  const [invite] = await db.select().from(allowlistInvites).where(eq(allowlistInvites.code, code));
  if (!invite) return { ok: false, reason: "invite_invalid" };

  try {
    return await db.transaction(async (tx) => {
      // Insert redemption first (unique on inviteId + email) so concurrent double-clicks
      // from the same email never increment usesCount twice.
      const [inserted] = await tx
        .insert(allowlistInviteRedemptions)
        .values({ inviteId: invite.id, email })
        .onConflictDoNothing()
        .returning({ id: allowlistInviteRedemptions.id });

      // Already redeemed by this email: do NOT re-insert into allowlist (respects admin removal).
      if (!inserted) {
        return { ok: true as const, inviteId: invite.id, kind: invite.kind, alreadyRedeemed: true };
      }

      const now = new Date();
      const [claimed] = await tx
        .update(allowlistInvites)
        .set({ usesCount: sql`${allowlistInvites.usesCount} + 1` })
        .where(
          and(
            eq(allowlistInvites.id, invite.id),
            isNull(allowlistInvites.revokedAt),
            or(isNull(allowlistInvites.expiresAt), sql`${allowlistInvites.expiresAt} > ${now.toISOString()}::timestamptz`),
            or(isNull(allowlistInvites.maxUses), lt(allowlistInvites.usesCount, allowlistInvites.maxUses)),
          ),
        )
        .returning({ id: allowlistInvites.id });

      if (!claimed) {
        const [fresh] = await tx.select().from(allowlistInvites).where(eq(allowlistInvites.id, invite.id));
        const freshStatus = fresh ? evaluateInviteStatus(fresh, now) : "revoked";
        throw new InviteClaimFailed(
          freshStatus === "revoked" ? "invite_revoked" : freshStatus === "expired" ? "invite_expired" : "invite_full",
        );
      }

      // Upsert into allowlist without shortening an existing non-expiring or longer entry.
      const [existingAllow] = await tx.select().from(allowlist).where(eq(allowlist.email, email));
      const note = buildAllowlistNote(invite.label, invite.note);
      if (!existingAllow) {
        await tx
          .insert(allowlist)
          .values({
            email,
            kind: invite.kind,
            note,
            expiresAt: invite.accessExpiresAt,
            addedBy: invite.createdBy,
          })
          .onConflictDoNothing();
      } else if (existingAllow.expiresAt && (!invite.accessExpiresAt || invite.accessExpiresAt > existingAllow.expiresAt)) {
        await tx
          .update(allowlist)
          .set({ kind: invite.kind, note, expiresAt: invite.accessExpiresAt })
          .where(eq(allowlist.email, email));
      }

      return { ok: true as const, inviteId: invite.id, kind: invite.kind, alreadyRedeemed: false };
    });
  } catch (e) {
    if (e instanceof InviteClaimFailed) return { ok: false, reason: e.reason };
    throw e;
  }
}

/** Attach the created/admitted user's ID to their redemption record for clean admin tracking. */
export async function attachRedemptionUser(inviteId: string, emailRaw: string, userId: string) {
  const email = emailRaw.trim().toLowerCase();
  await db
    .update(allowlistInviteRedemptions)
    .set({ userId })
    .where(and(eq(allowlistInviteRedemptions.inviteId, inviteId), eq(allowlistInviteRedemptions.email, email)));
}
