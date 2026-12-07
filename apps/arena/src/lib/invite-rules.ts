/** Pure validation and status rules for allowlist invite links. */

export const INVITE_CODE_RE = /^[A-Za-z0-9_-]{6,64}$/;

export type InviteStatus = "active" | "revoked" | "expired" | "full";

export type InviteStateInput = {
  revokedAt: Date | null;
  expiresAt: Date | null;
  maxUses: number | null;
  usesCount: number;
};

/** Sanitize an invite code from URLs or query params; returns null if invalid. */
export function sanitizeInviteCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return INVITE_CODE_RE.test(trimmed) ? trimmed : null;
}

/** Evaluate whether an invite link can still accept new sign-ups. */
export function evaluateInviteStatus(invite: InviteStateInput, now: Date = new Date()): InviteStatus {
  if (invite.revokedAt) return "revoked";
  if (invite.expiresAt && invite.expiresAt <= now) return "expired";
  if (invite.maxUses != null && invite.usesCount >= invite.maxUses) return "full";
  return "active";
}

/** Remaining seats for a capped invite link, or null when unlimited. */
export function remainingInviteUses(invite: Pick<InviteStateInput, "maxUses" | "usesCount">): number | null {
  if (invite.maxUses == null) return null;
  return Math.max(0, invite.maxUses - invite.usesCount);
}

/** Build the note stored on the allowlist entry when someone redeems an invite link. */
export function buildAllowlistNote(label: string, note: string | null): string {
  const custom = note?.trim();
  if (custom) return `${custom} (via invite: ${label})`;
  return `Joined via invite: ${label}`;
}
