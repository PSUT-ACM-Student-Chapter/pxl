// Pure client-safe helpers and types for ICPC Judge Onboarding invites,
// short room codes, pairing verification codes, and approval request projections.

export const JUDGE_ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const JUDGE_ROOM_CODE_LEN = 6;
export const JUDGE_PAIRING_CODE_LEN = 4;

export type JudgeInviteExpiryPreset = "1h" | "2h" | "6h" | "contest_end" | "none";

export type IcpcJudgeInviteConfig = {
  code: string;
  roomCode: string; // normalized 6 chars without dash, e.g. "7K4M9P"
  enabled: boolean;
  expiresAt: string | null;
  passcodeHash: string | null;
  allowJudgeApprovals: boolean;
  allowExternalGuests: boolean;
  allowLabPass: boolean;
  grantDomjudge: boolean;
  createdAt: string;
  createdBy: string | null;
};

/** Safe projection passed to client components (never exposes `passcodeHash`). */
export type IcpcJudgeInviteAdminView = Omit<IcpcJudgeInviteConfig, "passcodeHash"> & {
  hasPasscode: boolean;
  formattedRoomCode: string;
};

export type JudgeRequestMode = "google" | "lab_pass";
export type JudgeRequestStatus = "pending" | "approved" | "denied" | "revoked";

export type JudgeRequestItem = {
  id: string;
  contestId: string;
  mode: JudgeRequestMode;
  status: JudgeRequestStatus;
  displayName: string;
  email: string | null;
  userId: string | null;
  isExternalGuest: boolean;
  grantDomjudge: boolean;
  pairingCode: string;
  expiresAt: string;
  createdAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
};

/** Strip non-alphanumerics and normalize a user-typed room code (maps 0->O, 1/I/L safely skipped by validation). */
export function normalizeRoomCode(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, JUDGE_ROOM_CODE_LEN);
}

/** Format a 6-char room code as `XXX-XXX` for easy reading on a whiteboard or projector. */
export function formatRoomCode(raw: string | null | undefined): string {
  const clean = normalizeRoomCode(raw);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)}-${clean.slice(3)}`;
}

/** True when a judge invite config is enabled and not past its `expiresAt` timestamp. */
export function isJudgeInviteActive(
  config: Pick<IcpcJudgeInviteConfig, "enabled" | "expiresAt"> | null | undefined,
  nowMs: number,
): boolean {
  if (!config || !config.enabled) return false;
  if (!config.expiresAt) return true;
  const expMs = Date.parse(config.expiresAt);
  return Number.isFinite(expMs) && expMs > nowMs;
}

/** Compute an invite expiration ISO string from a preset and contest end time. */
export function computeInviteExpiryIso(
  preset: JudgeInviteExpiryPreset,
  contestEndsAtMs: number,
  nowMs: number,
): string | null {
  switch (preset) {
    case "1h":
      return new Date(nowMs + 3600_000).toISOString();
    case "2h":
      return new Date(nowMs + 2 * 3600_000).toISOString();
    case "6h":
      return new Date(nowMs + 6 * 3600_000).toISOString();
    case "contest_end": {
      const target = Math.max(contestEndsAtMs + 30 * 60_000, nowMs + 3600_000);
      return new Date(target).toISOString();
    }
    case "none":
      return null;
  }
}

/**
 * Compute expiration for an approved Lab PC pass or time-boxed contest DOMjudge / external guest grant:
 * at least 6 hours from now, or contest end + 4 hours, capped at 7 days from now.
 */
export function computeJudgeAccessExpiry(contestEndsAt: Date, nowMs: number): Date {
  const minMs = nowMs + 6 * 3600_000;
  const contestGraceMs = contestEndsAt.getTime() + 4 * 3600_000;
  const maxMs = nowMs + 7 * 24 * 3600_000;
  return new Date(Math.min(maxMs, Math.max(minMs, contestGraceMs)));
}

export function buildJudgeJoinPath(slug: string, code: string): string {
  const params = new URLSearchParams();
  params.set("code", code);
  return `/icpc/${encodeURIComponent(slug)}/join-judge?${params.toString()}`;
}

export function buildJudgeJoinUrl(baseUrl: string, slug: string, code: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `${cleanBase}${buildJudgeJoinPath(slug, code)}`;
}

export function buildJudgeShortUrl(baseUrl: string, shortCode: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `${cleanBase}/c/${encodeURIComponent(shortCode)}/judge`;
}

export function buildJudgeHubUrl(baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `${cleanBase}/j`;
}

/** Mask an email address for non-manager judge delegators (e.g. "ab***@psut.edu.jo"). */
export function maskEmailForDelegator(email: string): string {
  const at = email.indexOf("@");
  if (at <= 1) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at);
  return `${local.slice(0, 2)}***${domain}`;
}
