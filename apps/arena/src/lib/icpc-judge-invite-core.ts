// Pure Node-side crypto, parsing, signed cookie token, and rate-limit helpers
// for ICPC Judge Onboarding (no DB or Next.js cookies imports — directly unit-testable).

import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { hmac, safeEqual } from "./crypto";
import {
  formatRoomCode,
  isJudgeInviteActive,
  JUDGE_PAIRING_CODE_LEN,
  JUDGE_ROOM_CODE_ALPHABET,
  JUDGE_ROOM_CODE_LEN,
  normalizeRoomCode,
  type IcpcJudgeInviteAdminView,
  type IcpcJudgeInviteConfig,
} from "./icpc-judge-invite-utils";

export * from "./icpc-judge-invite-utils";

const scryptAsync = promisify(scrypt);
const DUMMY_PASSCODE_HASH =
  "00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000";

const UUID_SIMPLE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const JUDGE_OAUTH_TTL_SEC = 10 * 60;
export const JUDGE_REQ_TTL_SEC = 24 * 3600;

export function judgeInviteKvKey(contestId: string): string {
  return `icpc:judge-invite:${contestId}`;
}

function randomFromAlphabet(len: number, alphabet = JUDGE_ROOM_CODE_ALPHABET): string {
  const bytes = randomBytes(len * 2);
  let out = "";
  for (let i = 0; i < bytes.length && out.length < len; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  while (out.length < len) {
    out += alphabet[randomBytes(1)[0] % alphabet.length];
  }
  return out;
}

export function generateJudgeInviteCode(): string {
  return randomBytes(18).toString("base64url");
}

export function generateJudgeRoomCode(): string {
  return randomFromAlphabet(JUDGE_ROOM_CODE_LEN);
}

export function generatePairingCode(): string {
  return randomFromAlphabet(JUDGE_PAIRING_CODE_LEN);
}

export function generateClientToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashClientToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function verifyClientTokenHash(token: string | null | undefined, expectedHex: string): boolean {
  if (!token || !expectedHex) return false;
  return safeEqual(hashClientToken(token), expectedHex);
}

export function parseJudgeInviteConfig(raw: string | null | undefined): IcpcJudgeInviteConfig | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<IcpcJudgeInviteConfig> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.code !== "string" || parsed.code.trim().length < 12) return null;
    const roomCode = normalizeRoomCode(parsed.roomCode);
    if (roomCode.length !== JUDGE_ROOM_CODE_LEN) return null;
    const createdBy =
      typeof parsed.createdBy === "string" && UUID_SIMPLE_RE.test(parsed.createdBy.trim())
        ? parsed.createdBy.trim()
        : null;
    const expiresAt =
      typeof parsed.expiresAt === "string" && Number.isFinite(Date.parse(parsed.expiresAt))
        ? parsed.expiresAt
        : null;
    const passcodeHash =
      typeof parsed.passcodeHash === "string" && parsed.passcodeHash.includes(":")
        ? parsed.passcodeHash.trim()
        : null;
    return {
      code: parsed.code.trim(),
      roomCode,
      enabled: Boolean(parsed.enabled),
      expiresAt,
      passcodeHash,
      allowJudgeApprovals: Boolean(parsed.allowJudgeApprovals),
      allowExternalGuests: parsed.allowExternalGuests !== false,
      allowLabPass: parsed.allowLabPass !== false,
      grantDomjudge: Boolean(parsed.grantDomjudge),
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : new Date(0).toISOString(),
      createdBy,
    };
  } catch {
    return null;
  }
}

export function toJudgeInviteAdminView(config: IcpcJudgeInviteConfig | null): IcpcJudgeInviteAdminView | null {
  if (!config) return null;
  return {
    code: config.code,
    roomCode: config.roomCode,
    formattedRoomCode: formatRoomCode(config.roomCode),
    enabled: config.enabled,
    expiresAt: config.expiresAt,
    hasPasscode: Boolean(config.passcodeHash),
    allowJudgeApprovals: config.allowJudgeApprovals,
    allowExternalGuests: config.allowExternalGuests,
    allowLabPass: config.allowLabPass,
    grantDomjudge: config.grantDomjudge,
    createdAt: config.createdAt,
    createdBy: config.createdBy,
  };
}

function timingSafeStringEq(expected: string, actual: string): boolean {
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(actual).digest();
  return timingSafeEqual(a, b);
}

/** Constant-time verification of a direct Judge Invite link `?code=` token. */
export function verifyJudgeInviteLinkCode(
  config: IcpcJudgeInviteConfig | null | undefined,
  candidate: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!config || !isJudgeInviteActive(config, nowMs) || !candidate) return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  return timingSafeStringEq(config.code, trimmed);
}

/** Constant-time verification of a 6-char Judge Room Code (`XXX-XXX`). */
export function verifyJudgeRoomCode(
  config: IcpcJudgeInviteConfig | null | undefined,
  candidate: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!config || !isJudgeInviteActive(config, nowMs) || !candidate) return false;
  const normalized = normalizeRoomCode(candidate);
  if (normalized.length !== JUDGE_ROOM_CODE_LEN) return false;
  return timingSafeStringEq(config.roomCode, normalized);
}

/** Hash an optional IDE-style judge invite passcode with scrypt (trimmed, case-sensitive). */
export async function hashJudgeInvitePasscode(passcode: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const normalized = passcode.trim();
  const key = (await scryptAsync(normalized, salt, 32)) as Buffer;
  return `${salt}:${key.toString("hex")}`;
}

async function verifyScryptPasscode(candidate: string, storedHash: string): Promise<boolean> {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const actual = (await scryptAsync(candidate, salt, 32)) as Buffer;
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const MAX_PASSCODE_CANDIDATE_LEN = 128;

/** Constant-time verification of the optional IDE-style invite passcode gate. */
export async function verifyJudgeInvitePasscode(
  config: IcpcJudgeInviteConfig | null | undefined,
  passcode: string | null | undefined,
): Promise<boolean> {
  if (!config) return false;
  if (!config.passcodeHash) return true;
  const candidate = (passcode ?? "").trim();
  if (!candidate || candidate.length > MAX_PASSCODE_CANDIDATE_LEN) {
    await verifyScryptPasscode("dummy", DUMMY_PASSCODE_HASH);
    return false;
  }
  return verifyScryptPasscode(candidate, config.passcodeHash);
}

/**
 * Extract the trusted client IP behind Cloudflare + Traefik (which append to the right of XFF).
 * Never trusts the attacker-controlled leftmost X-Forwarded-For value.
 */
export function getJudgeJoinClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const rightmost = parts.at(-1);
    if (rightmost) return rightmost;
  }
  return "unknown";
}

export type JudgeRequestProjectedStatus = "pending" | "approved" | "denied" | "revoked" | "expired";

/** Project a stored judge request status against `nowMs`, expiring both unapproved and unredeemed expired rows. */
export function projectJudgeRequestStatus(
  status: JudgeRequestProjectedStatus,
  expiresAtMs: number,
  nowMs = Date.now(),
): JudgeRequestProjectedStatus {
  if (expiresAtMs <= nowMs && (status === "pending" || status === "approved")) {
    return "expired";
  }
  return status;
}

/** Classify whether a Google judge applicant is currently admissible to Arena or an external guest. */
export function classifyGoogleJudgeAdmissibility(input: {
  email: string;
  studentDomain: string;
  allowlistOnly: boolean;
  isBootstrapAdmin: boolean;
  isAdminUser: boolean;
  hasValidAllowlist: boolean;
  allowExternalGuests: boolean;
}): {
  isStudent: boolean;
  isOpenStudent: boolean;
  isCurrentlyAdmissible: boolean;
  isExternalGuest: boolean;
  allowed: boolean;
} {
  const cleanEmail = input.email.trim().toLowerCase();
  const isStudent = cleanEmail.endsWith(`@${input.studentDomain.toLowerCase()}`);
  const isOpenStudent = isStudent && !input.allowlistOnly;
  const isCurrentlyAdmissible =
    isOpenStudent || input.isBootstrapAdmin || input.isAdminUser || input.hasValidAllowlist;
  const isExternalGuest = !isCurrentlyAdmissible;
  const allowed = !isExternalGuest || input.allowExternalGuests;
  return { isStudent, isOpenStudent, isCurrentlyAdmissible, isExternalGuest, allowed };
}

// ---------------------------------------------------------------------------
// Bounded Sliding-Window Rate Limiter (protects room code & passcode gates)
// ---------------------------------------------------------------------------

const RATE_WINDOW_MS = 5 * 60_000;
const MAX_RATE_KEYS = 2000;
const rateBuckets = new Map<string, number[]>();

export function checkJudgeJoinRateLimit(key: string, maxAttempts: number, nowMs = Date.now()): boolean {
  const cutoff = nowMs - RATE_WINDOW_MS;
  const recent = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length >= maxAttempts) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(nowMs);
  rateBuckets.delete(key);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > MAX_RATE_KEYS) {
    for (const [k, ts] of rateBuckets) {
      if (ts.every((t) => t <= cutoff)) rateBuckets.delete(k);
    }
    while (rateBuckets.size > MAX_RATE_KEYS) {
      const oldest = rateBuckets.keys().next().value;
      if (oldest === undefined) break;
      rateBuckets.delete(oldest);
    }
  }
  return true;
}

/** Check whether a rate-limit key is currently exhausted without consuming an attempt (for fail-only buckets). */
export function isJudgeJoinRateLimited(key: string, maxAttempts: number, nowMs = Date.now()): boolean {
  const cutoff = nowMs - RATE_WINDOW_MS;
  const recent = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length === 0) {
    rateBuckets.delete(key);
    return false;
  }
  return recent.length >= maxAttempts;
}

// ---------------------------------------------------------------------------
// Signed HttpOnly Cookie Payloads (domain-separated HMACs)
// ---------------------------------------------------------------------------

function signPayload(domain: string, payload: unknown): string {
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${b64}.${hmac(`${domain}:${b64}`)}`;
}

function verifyPayload<T extends { exp: number }>(
  domain: string,
  token: string | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): T | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!safeEqual(sig, hmac(`${domain}:${b64}`))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as T;
    if (!parsed || typeof parsed !== "object" || typeof parsed.exp !== "number") return null;
    if (parsed.exp <= nowSec) return null;
    return parsed;
  } catch {
    return null;
  }
}

export type JudgeOAuthIntent = {
  contestId: string;
  slug: string;
  code: string;
  exp: number;
};

export function mintJudgeOAuthCookieValue(
  input: { contestId: string; slug: string; code: string },
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const payload: JudgeOAuthIntent = {
    contestId: input.contestId,
    slug: input.slug,
    code: input.code,
    exp: nowSec + JUDGE_OAUTH_TTL_SEC,
  };
  return signPayload("icpc-judge-oauth:v1", payload);
}

export function verifyJudgeOAuthCookieValue(
  raw: string | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): JudgeOAuthIntent | null {
  const parsed = verifyPayload<JudgeOAuthIntent>("icpc-judge-oauth:v1", raw, nowSec);
  if (!parsed?.contestId || !parsed.slug || !parsed.code) return null;
  return parsed;
}

export type JudgeRequestCookiePayload = {
  contestId: string;
  requestId: string;
  token: string;
  exp: number;
};

export function mintJudgeRequestCookieValue(
  input: { contestId: string; requestId: string; token: string },
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const payload: JudgeRequestCookiePayload = {
    contestId: input.contestId,
    requestId: input.requestId,
    token: input.token,
    exp: nowSec + JUDGE_REQ_TTL_SEC,
  };
  return signPayload("icpc-judge-req:v1", payload);
}

export function verifyJudgeRequestCookieValue(
  raw: string | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): JudgeRequestCookiePayload | null {
  const parsed = verifyPayload<JudgeRequestCookiePayload>("icpc-judge-req:v1", raw, nowSec);
  if (!parsed?.contestId || !parsed.requestId || !parsed.token) return null;
  return parsed;
}

export type JudgeSeatSessionPayload = {
  contestId: string;
  requestId: string;
  token: string;
  exp: number;
};

export function mintJudgeSeatSessionCookieValue(
  input: { contestId: string; requestId: string; token: string; expiresAt: Date },
  nowSec = Math.floor(Date.now() / 1000),
): { value: string; maxAgeSec: number } {
  const exp = Math.max(nowSec + 60, Math.floor(input.expiresAt.getTime() / 1000));
  const payload: JudgeSeatSessionPayload = {
    contestId: input.contestId,
    requestId: input.requestId,
    token: input.token,
    exp,
  };
  return {
    value: signPayload("icpc-judge-seat:v1", payload),
    maxAgeSec: Math.max(60, exp - nowSec),
  };
}

export function verifyJudgeSeatSessionCookieValue(
  raw: string | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): JudgeSeatSessionPayload | null {
  const parsed = verifyPayload<JudgeSeatSessionPayload>("icpc-judge-seat:v1", raw, nowSec);
  if (!parsed?.contestId || !parsed.requestId || !parsed.token) return null;
  return parsed;
}
