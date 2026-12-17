import crypto from "node:crypto";
import {
  buildRunnerJoinPath,
  buildRunnerJoinUrl,
  type IcpcRunnerInviteConfig,
} from "./icpc-runner-utils";

export { buildRunnerJoinPath, buildRunnerJoinUrl, type IcpcRunnerInviteConfig };

export function runnerInviteKvKey(contestId: string): string {
  return `icpc:runner-invite:${contestId}`;
}

export function generateRunnerInviteCode(): string {
  return crypto.randomBytes(18).toString("base64url");
}

const UUID_SIMPLE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRunnerInviteConfig(raw: string | null | undefined): IcpcRunnerInviteConfig | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<IcpcRunnerInviteConfig> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.code !== "string" || parsed.code.trim().length < 12) return null;
    const createdBy =
      typeof parsed.createdBy === "string" && UUID_SIMPLE_RE.test(parsed.createdBy.trim())
        ? parsed.createdBy.trim()
        : null;
    return {
      code: parsed.code.trim(),
      enabled: Boolean(parsed.enabled),
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : new Date(0).toISOString(),
      createdBy,
    };
  } catch {
    return null;
  }
}

/** Constant-time verification of a volunteer runner QR invite code. */
export function verifyRunnerInviteCode(
  config: IcpcRunnerInviteConfig | null | undefined,
  candidate: string | null | undefined,
): boolean {
  if (!config || !config.enabled || !config.code || !candidate) return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  const expectedDigest = crypto.createHash("sha256").update(config.code).digest();
  const actualDigest = crypto.createHash("sha256").update(trimmed).digest();
  return crypto.timingSafeEqual(expectedDigest, actualDigest);
}
