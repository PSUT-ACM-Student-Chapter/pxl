export const DEFAULT_MIN_SECRET_LENGTH: number;
export const DEFAULT_MAX_SESSION_BYTES: number;

export function safeEqual(a: unknown, b: unknown): boolean;
export function normalizeHmacSecret(secret: string | null | undefined, minLength?: number): string | null;
export function hmacSha256Hex(secret: string, payload: string, opts?: { minSecretLength?: number }): string;
export function hmacSha256Base64Url(secret: string, payload: string, opts?: { minSecretLength?: number }): string;

export type SignSessionTokenOptions = {
  secret: string | null | undefined;
  /** Explicit app/purpose domain separator (e.g. `"arena:session"`, `"reviews:admin"`). */
  domain: string;
  ttlMs: number;
  nowMs?: number;
  maxBytes?: number;
  minSecretLength?: number;
};

export type VerifySessionTokenOptions = {
  secret: string | null | undefined;
  domain: string;
  nowMs?: number;
  maxBytes?: number;
  minSecretLength?: number;
};

export type VerifiedSessionToken<T = unknown> = {
  v: 1;
  domain: string;
  iat: number;
  exp: number;
  data: T;
};

export function signSessionToken<T>(data: T, opts: SignSessionTokenOptions): string | null;
export function verifySessionToken<T = unknown>(
  token: string | null | undefined,
  opts: VerifySessionTokenOptions,
): VerifiedSessionToken<T> | null;
