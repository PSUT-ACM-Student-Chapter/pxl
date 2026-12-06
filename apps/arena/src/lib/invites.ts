import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { allowlist, allowlistInviteRedemptions, allowlistInvites, db, memberKinds, users } from "@/db";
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
  name: string | null;
};

export type AdminInviteRow = InviteDetails & {
  creatorLabel: string | null;
  redemptions: InviteRedemptionRow[];
};

/** All invite links with redemption history and summary stats for Admin → People → Allowlist. */
export async function listInvitesWithStats() {
  const [invites, redemptions] = await Promise.all([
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
        name: users.name,
      })
      .from(allowlistInviteRedemptions)
      .leftJoin(users, eq(users.email, allowlistInviteRedemptions.email))
      .orderBy(desc(allowlistInviteRedemptions.redeemedAt)),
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
  const totalRedemptions = redemptions.length;
  const linkedAccounts = redemptions.filter((r) => Boolean(r.handle)).length;

  return { rows, activeCount, totalRedemptions, linkedAccounts };
}

export type RedeemInviteResult =
  | { ok: true; inviteId: string; kind: string; alreadyRedeemed: boolean }
  | { ok: false; reason: "invite_invalid" | "invite_revoked" | "invite_expired" | "invite_full" };

/**
 * Atomically claim an invite link for `emailRaw` and ensure the email is on the allowlist.
 * Re-using the same invite link with the same email is idempotent (does not consume a second seat).
 */
export async function redeemInviteForEmail(rawCode: string, emailRaw: string): Promise<RedeemInviteResult> {
  const code = sanitizeInviteCode(rawCode);
  if (!code) return { ok: false, reason: "invite_invalid" };
  const email = emailRaw.trim().toLowerCase();
  if (!email) return { ok: false, reason: "invite_invalid" };

  const [invite] = await db.select().from(allowlistInvites).where(eq(allowlistInvites.code, code));
  if (!invite) return { ok: false, reason: "invite_invalid" };

  // Idempotent: if this email already redeemed this link, don't burn another seat.
  const [prior] = await db
    .select({ id: allowlistInviteRedemptions.id })
    .from(allowlistInviteRedemptions)
    .where(and(eq(allowlistInviteRedemptions.inviteId, invite.id), eq(allowlistInviteRedemptions.email, email)));

  const status = evaluateInviteStatus(invite);
  if (!prior) {
    if (status === "revoked") return { ok: false, reason: "invite_revoked" };
    if (status === "expired") return { ok: false, reason: "invite_expired" };
    if (status === "full") return { ok: false, reason: "invite_full" };

    // Atomic conditional increment so concurrent redemptions can never exceed maxUses.
    const now = new Date();
    const [claimed] = await db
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
      const [fresh] = await db.select().from(allowlistInvites).where(eq(allowlistInvites.id, invite.id));
      const freshStatus = fresh ? evaluateInviteStatus(fresh) : "revoked";
      if (freshStatus === "revoked") return { ok: false, reason: "invite_revoked" };
      if (freshStatus === "expired") return { ok: false, reason: "invite_expired" };
      return { ok: false, reason: "invite_full" };
    }

    await db
      .insert(allowlistInviteRedemptions)
      .values({ inviteId: invite.id, email })
      .onConflictDoNothing();
  }

  // Upsert into allowlist without shortening an existing non-expiring or longer entry.
  const [existingAllow] = await db.select().from(allowlist).where(eq(allowlist.email, email));
  const note = buildAllowlistNote(invite.label, invite.note);
  if (!existingAllow) {
    await db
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
    await db
      .update(allowlist)
      .set({ kind: invite.kind, note, expiresAt: invite.accessExpiresAt })
      .where(eq(allowlist.email, email));
  }

  return { ok: true, inviteId: invite.id, kind: invite.kind, alreadyRedeemed: Boolean(prior) };
}

/** Attach the created/admitted user's ID to their redemption record for clean admin tracking. */
export async function attachRedemptionUser(inviteId: string, emailRaw: string, userId: string) {
  const email = emailRaw.trim().toLowerCase();
  await db
    .update(allowlistInviteRedemptions)
    .set({ userId })
    .where(and(eq(allowlistInviteRedemptions.inviteId, inviteId), eq(allowlistInviteRedemptions.email, email)));
}
