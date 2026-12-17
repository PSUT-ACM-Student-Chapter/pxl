import crypto from "node:crypto";
import { hmac, safeEqual } from "./crypto";
import {
  buildRunnerJoinPath,
  buildRunnerJoinUrl,
  isRunnerInviteActive,
  sanitizeRunnerInviteForViewer,
  UUID_RE,
  type IcpcRunnerInviteConfig,
  type RunnerQrShareMode,
} from "./icpc-runner-utils";

export {
  buildRunnerJoinPath,
  buildRunnerJoinUrl,
  isRunnerInviteActive,
  type IcpcRunnerInviteConfig,
  type RunnerQrShareMode,
};

export function runnerInviteKvKey(contestId: string): string {
  return `icpc:runner-invite:${contestId}`;
}

export function generateRunnerInviteCode(): string {
  return crypto.randomBytes(18).toString("base64url");
}

const VALID_SHARE_MODES = new Set<RunnerQrShareMode>([
  "managers_only",
  "runners_share",
  "runners_create",
]);

const SHARE_REF_TOKEN_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{16,64}$/i;

const SHARE_REF_SIG_LEN = 22;

export function parseRunnerInviteConfig(raw: string | null | undefined): IcpcRunnerInviteConfig | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<IcpcRunnerInviteConfig> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.code !== "string" || parsed.code.trim().length < 12) return null;
    const createdBy =
      typeof parsed.createdBy === "string" && UUID_RE.test(parsed.createdBy.trim())
        ? parsed.createdBy.trim()
        : null;
    const runnerAccess: RunnerQrShareMode =
      typeof parsed.runnerAccess === "string" && VALID_SHARE_MODES.has(parsed.runnerAccess as RunnerQrShareMode)
        ? (parsed.runnerAccess as RunnerQrShareMode)
        : "managers_only";
    const expiresAt =
      typeof parsed.expiresAt === "string" && Number.isFinite(Date.parse(parsed.expiresAt))
        ? parsed.expiresAt
        : null;
    return {
      code: parsed.code.trim(),
      enabled: Boolean(parsed.enabled),
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : new Date(0).toISOString(),
      createdBy,
      runnerAccess,
      expiresAt,
    };
  } catch {
    return null;
  }
}

/** Constant-time verification of a volunteer runner QR invite code (including expiry check). */
export function verifyRunnerInviteCode(
  config: IcpcRunnerInviteConfig | null | undefined,
  candidate: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!isRunnerInviteActive(config, nowMs) || !config || !candidate) return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  const expectedDigest = crypto.createHash("sha256").update(config.code).digest();
  const actualDigest = crypto.createHash("sha256").update(trimmed).digest();
  return crypto.timingSafeEqual(expectedDigest, actualDigest);
}

/** Basic syntax guard for a signed `?ref=<userId>.<sig>` referral token. */
export function isPlausibleRunnerShareRef(raw: string | null | undefined): boolean {
  return Boolean(raw && SHARE_REF_TOKEN_RE.test(raw.trim()));
}

/**
 * Mint an HMAC-signed referral token bound to `(contestId, inviteCode, sharerUserId)`.
 * Rotating the QR code automatically invalidates previously shared referral tokens.
 */
export function signRunnerShareRef(
  contestId: string,
  inviteCode: string,
  sharerUserId: string,
): string | null {
  const cleanUser = sharerUserId.trim().toLowerCase();
  const cleanCode = inviteCode.trim();
  if (!contestId || cleanCode.length < 12 || !UUID_RE.test(cleanUser)) return null;
  const sig = hmac(`icpc:runner-ref:v1:${contestId}:${cleanCode}:${cleanUser}`).slice(0, SHARE_REF_SIG_LEN);
  return `${cleanUser}.${sig}`;
}

/**
 * Verify a signed referral token in constant time and return the normalized sharer UUID,
 * or `null` if invalid/tampered/mismatched with the current active QR code.
 */
export function verifyRunnerShareRef(
  contestId: string,
  inviteCode: string,
  rawRef: string | null | undefined,
): string | null {
  const cleanCode = inviteCode.trim();
  const trimmed = (rawRef ?? "").trim();
  if (!contestId || cleanCode.length < 12 || !trimmed || !SHARE_REF_TOKEN_RE.test(trimmed)) {
    return null;
  }
  const dot = trimmed.indexOf(".");
  if (dot <= 0) return null;
  const userId = trimmed.slice(0, dot).toLowerCase();
  const providedSig = trimmed.slice(dot + 1);
  if (!UUID_RE.test(userId) || providedSig.length !== SHARE_REF_SIG_LEN) return null;
  const expectedSig = hmac(`icpc:runner-ref:v1:${contestId}:${cleanCode}:${userId}`).slice(
    0,
    SHARE_REF_SIG_LEN,
  );
  return safeEqual(providedSig, expectedSig) ? userId : null;
}

/**
 * Sanitize a runner invite config for the given viewer and mint an HMAC-signed
 * referral token whenever the viewer is permitted to view an active QR.
 */
export function prepareRunnerInviteForViewer(
  contestId: string,
  config: IcpcRunnerInviteConfig | null | undefined,
  userId: string,
  perms: { canManage: boolean; canRun: boolean },
  nowMs: number,
): { runnerInvite: IcpcRunnerInviteConfig | null; runnerShareRef: string | null } {
  const runnerInvite = sanitizeRunnerInviteForViewer(config, perms, nowMs);
  const runnerShareRef =
    runnerInvite && isRunnerInviteActive(runnerInvite, nowMs)
      ? signRunnerShareRef(contestId, runnerInvite.code, userId)
      : null;
  return { runnerInvite, runnerShareRef };
}

export type RunnerInviteMutationInput = {
  action: "enable" | "rotate" | "disable" | "update_policy";
  runnerAccess?: RunnerQrShareMode;
  expiresInMinutes?: number | null;
};

const ACCESS_LABELS: Record<RunnerQrShareMode, string> = {
  managers_only: "Managers Only",
  runners_share: "Runners Can Share",
  runners_create: "Runners Can Create",
};

/**
 * Pure state-transition and authorization engine for volunteer runner QR invites.
 * Enforces manager-only policy changes, archived contest lockdown, and code rotation
 * whenever re-enabling a previously disabled or expired invite.
 */
export function applyRunnerInviteMutation(params: {
  existing: IcpcRunnerInviteConfig | null;
  input: RunnerInviteMutationInput;
  actorUserId: string;
  canManage: boolean;
  canRun: boolean;
  contestStatus: string;
  nowMs: number;
  generateCode?: () => string;
}):
  | { ok: false; error: string }
  | { ok: true; next: IcpcRunnerInviteConfig; message: string; auditSummary: string } {
  const {
    existing,
    input,
    actorUserId,
    canManage,
    canRun,
    contestStatus,
    nowMs,
    generateCode = generateRunnerInviteCode,
  } = params;

  if (!canManage && !canRun) {
    return { ok: false, error: "Permission denied." };
  }

  const { action, runnerAccess: requestedAccess, expiresInMinutes } = input;

  if (!canManage) {
    if (existing?.runnerAccess !== "runners_create") {
      return {
        ok: false,
        error: "Only admins or balloon managers can create or modify runner QR codes.",
      };
    }
    if (
      action === "update_policy" ||
      (requestedAccess !== undefined && requestedAccess !== existing.runnerAccess)
    ) {
      return {
        ok: false,
        error: "Only admins or balloon managers can change runner QR permissions.",
      };
    }
  }

  if (contestStatus === "archived" && action !== "disable") {
    return {
      ok: false,
      error: "Cannot enable or modify runner QR invites on an archived contest.",
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const existingWasActive = isRunnerInviteActive(existing, nowMs);
  const existingWasExpired =
    Boolean(existing?.expiresAt) &&
    Number.isFinite(Date.parse(existing!.expiresAt!)) &&
    Date.parse(existing!.expiresAt!) <= nowMs;

  const nextRunnerAccess: RunnerQrShareMode = canManage
    ? (requestedAccess ?? existing?.runnerAccess ?? "managers_only")
    : existing!.runnerAccess;

  let nextExpiresAt: string | null;
  if (action === "update_policy") {
    // update_policy only updates runnerAccess; never alters or resurrects expiry state.
    nextExpiresAt = existing?.expiresAt ?? null;
  } else if (expiresInMinutes !== undefined) {
    nextExpiresAt =
      expiresInMinutes === null ? null : new Date(nowMs + expiresInMinutes * 60_000).toISOString();
  } else if (action === "enable" || action === "rotate") {
    // Re-enabling or rotating an expired link without an explicit duration defaults to 60 minutes.
    nextExpiresAt = existingWasExpired
      ? new Date(nowMs + 60 * 60_000).toISOString()
      : (existing?.expiresAt ?? null);
  } else {
    nextExpiresAt = existing?.expiresAt ?? null;
  }

  let next: IcpcRunnerInviteConfig;
  if (action === "disable") {
    next = {
      code: existing?.code ?? generateCode(),
      enabled: false,
      createdAt: existing?.createdAt ?? nowIso,
      createdBy: existing?.createdBy ?? actorUserId,
      runnerAccess: nextRunnerAccess,
      expiresAt: nextExpiresAt,
    };
  } else if (action === "rotate") {
    next = {
      code: generateCode(),
      enabled: true,
      createdAt: nowIso,
      createdBy: actorUserId,
      runnerAccess: nextRunnerAccess,
      expiresAt: nextExpiresAt,
    };
  } else if (action === "update_policy") {
    // Never silently resurrect an expired QR via update_policy; preserve active state only.
    next = {
      code: existing?.code ?? generateCode(),
      enabled: existingWasActive,
      createdAt: existing?.createdAt ?? nowIso,
      createdBy: existing?.createdBy ?? actorUserId,
      runnerAccess: nextRunnerAccess,
      expiresAt: nextExpiresAt,
    };
  } else {
    // enable: always generate a fresh code unless updating expiry on an already-active QR.
    const shouldRegenerateCode = !existingWasActive;
    next = {
      code: shouldRegenerateCode ? generateCode() : existing!.code,
      enabled: true,
      createdAt: shouldRegenerateCode ? nowIso : existing!.createdAt,
      createdBy: shouldRegenerateCode ? actorUserId : (existing!.createdBy ?? actorUserId),
      runnerAccess: nextRunnerAccess,
      expiresAt: nextExpiresAt,
    };
  }

  const auditSummary =
    action === "disable"
      ? "Disabled volunteer Balloon Runner QR invite link."
      : action === "rotate"
        ? "Rotated volunteer Balloon Runner QR invite link."
        : action === "update_policy"
          ? `Updated volunteer Balloon Runner QR policy (${ACCESS_LABELS[next.runnerAccess]}).`
          : existingWasActive
            ? "Updated volunteer Balloon Runner QR expiry."
            : "Enabled volunteer Balloon Runner QR invite link.";

  const message =
    action === "disable"
      ? "Volunteer runner QR disabled."
      : action === "rotate"
        ? "Generated a fresh QR code — previous QR links are now invalid."
        : action === "update_policy"
          ? `Runner QR permission set to "${ACCESS_LABELS[next.runnerAccess]}".`
          : existingWasActive
            ? "Updated QR auto-expiry."
            : "Volunteer runner QR is now active.";

  return { ok: true, next, message, auditSummary };
}
