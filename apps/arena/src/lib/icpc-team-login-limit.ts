// Pure sliding-window failed-login rate limiter for onsite ICPC team passcode login.
// Separates campus-NAT IP failure budgets from strict per-(contest, username) brute-force locks:
// - Campus-NAT IP bucket counts FAILED logins only (never successful or concurrent in-flight logins).
// - Per-(contest, username) bucket enforces `existingFailures + inFlight < maxUserAttempts` atomically
//   so parallel POSTs cannot bypass the 5-attempt cap or amplify scrypt CPU load.

export const TEAM_LOGIN_WINDOW_MS = 5 * 60_000;
export const DEFAULT_MAX_USER_LOGIN_ATTEMPTS = 5;
export const DEFAULT_MAX_IP_LOGIN_ATTEMPTS = 400;
export const MAX_TRACKED_IP_KEYS = 2_000;
export const MAX_TRACKED_USER_KEYS = 4_000;
const EXPIRED_SWEEP_INTERVAL_MS = 30_000;

export type LoginLimitAcquireResult =
  | { allowed: true; release: () => void }
  | { allowed: false; reason: "ip" | "user" };

export type LoginLimitCheckResult =
  | { allowed: true }
  | { allowed: false; reason: "ip" | "user" };

export class TeamLoginRateLimiter {
  private readonly ipFailures: Map<string, number[]>;
  private readonly userFailures: Map<string, number[]>;
  private readonly userInFlight: Map<string, number>;
  private readonly windowMs: number;
  private readonly maxIpKeys: number;
  private readonly maxUserKeys: number;
  private lastIpSweepMs = 0;
  private lastUserSweepMs = 0;

  constructor(opts?: {
    ipStore?: Map<string, number[]>;
    userStore?: Map<string, number[]>;
    inFlightStore?: Map<string, number>;
    windowMs?: number;
    maxIpKeys?: number;
    maxUserKeys?: number;
  }) {
    this.ipFailures = opts?.ipStore ?? new Map<string, number[]>();
    this.userFailures = opts?.userStore ?? new Map<string, number[]>();
    this.userInFlight = opts?.inFlightStore ?? new Map<string, number>();
    this.windowMs = opts?.windowMs ?? TEAM_LOGIN_WINDOW_MS;
    this.maxIpKeys = opts?.maxIpKeys ?? MAX_TRACKED_IP_KEYS;
    this.maxUserKeys = opts?.maxUserKeys ?? MAX_TRACKED_USER_KEYS;
  }

  private pruneAndCount(store: Map<string, number[]>, key: string, nowMs: number): number {
    const existing = store.get(key);
    if (!existing || existing.length === 0) return 0;
    const cutoff = nowMs - this.windowMs;
    const recent = existing.filter((t) => t > cutoff);
    if (recent.length === 0) {
      store.delete(key);
      return 0;
    }
    if (recent.length !== existing.length) {
      store.set(key, recent);
    }
    return recent.length;
  }

  private pushFailure(
    store: Map<string, number[]>,
    key: string,
    maxKeys: number,
    nowMs: number,
    isIpStore: boolean,
  ): void {
    const cutoff = nowMs - this.windowMs;
    const recent = (store.get(key) ?? []).filter((t) => t > cutoff);
    recent.push(nowMs);
    store.delete(key);
    store.set(key, recent);

    if (store.size > maxKeys) {
      const lastSweep = isIpStore ? this.lastIpSweepMs : this.lastUserSweepMs;
      if (nowMs - lastSweep >= EXPIRED_SWEEP_INTERVAL_MS) {
        if (isIpStore) this.lastIpSweepMs = nowMs;
        else this.lastUserSweepMs = nowMs;
        for (const [k, ts] of store) {
          if (ts.every((t) => t <= cutoff)) store.delete(k);
        }
      }
      while (store.size > maxKeys) {
        const oldest = store.keys().next().value;
        if (oldest === undefined) break;
        store.delete(oldest);
      }
    }
  }

  /**
   * Read-only pre-check (does not reserve an in-flight slot).
   */
  check(params: {
    contestId: string;
    ip: string;
    username: string;
    maxIpAttempts?: number;
    maxUserAttempts?: number;
    nowMs?: number;
  }): LoginLimitCheckResult {
    const nowMs = params.nowMs ?? Date.now();
    const maxIp = Math.max(1, params.maxIpAttempts ?? DEFAULT_MAX_IP_LOGIN_ATTEMPTS);
    const maxUser = Math.max(1, params.maxUserAttempts ?? DEFAULT_MAX_USER_LOGIN_ATTEMPTS);
    const ipKey = `ip:${params.contestId}:${params.ip}`;
    if (this.pruneAndCount(this.ipFailures, ipKey, nowMs) >= maxIp) {
      return { allowed: false, reason: "ip" };
    }
    const userKey = `u:${params.contestId}:${params.username.toLowerCase()}`;
    const failures = this.pruneAndCount(this.userFailures, userKey, nowMs);
    const active = this.userInFlight.get(userKey) ?? 0;
    if (failures + active >= maxUser) {
      return { allowed: false, reason: "user" };
    }
    return { allowed: true };
  }

  /**
   * Atomically check IP + per-username budgets and reserve an in-flight verification slot for `(contestId, username)`.
   * - Campus-NAT IP bucket is strictly read-only here (300 teams logging in simultaneously never block each other).
   * - Per-username in-flight reservation prevents parallel POSTs from bypassing `maxUserAttempts` or amplifying scrypt CPU.
   * Caller MUST invoke `release()` in a `finally` block.
   */
  tryAcquire(params: {
    contestId: string;
    ip: string;
    username: string;
    maxIpAttempts?: number;
    maxUserAttempts?: number;
    nowMs?: number;
  }): LoginLimitAcquireResult {
    const pre = this.check(params);
    if (!pre.allowed) return pre;

    const userKey = `u:${params.contestId}:${params.username.toLowerCase()}`;
    const prev = this.userInFlight.get(userKey) ?? 0;
    this.userInFlight.set(userKey, prev + 1);

    let released = false;
    return {
      allowed: true,
      release: () => {
        if (released) return;
        released = true;
        const cur = this.userInFlight.get(userKey) ?? 0;
        if (cur <= 1) this.userInFlight.delete(userKey);
        else this.userInFlight.set(userKey, cur - 1);
      },
    };
  }

  /**
   * Record a FAILED login attempt.
   * Always records against the campus-NAT IP bucket; set `recordUser: false` for nonexistent usernames
   * so random-username spraying cannot evict real team lockouts from `userFailures`.
   */
  recordFailure(params: {
    contestId: string;
    ip: string;
    username: string;
    recordUser?: boolean;
    nowMs?: number;
  }): void {
    const nowMs = params.nowMs ?? Date.now();
    const ipKey = `ip:${params.contestId}:${params.ip}`;
    this.pushFailure(this.ipFailures, ipKey, this.maxIpKeys, nowMs, true);
    if (params.recordUser !== false) {
      const userKey = `u:${params.contestId}:${params.username.toLowerCase()}`;
      this.pushFailure(this.userFailures, userKey, this.maxUserKeys, nowMs, false);
    }
  }

  /** Clear per-team failure counter on successful login (IP failure history is left untouched). */
  recordSuccess(params: { contestId: string; username: string }): void {
    this.userFailures.delete(`u:${params.contestId}:${params.username.toLowerCase()}`);
  }
}

const globalForLoginLimiter = globalThis as typeof globalThis & {
  __pxlIcpcTeamLoginIpAttempts__?: Map<string, number[]>;
  __pxlIcpcTeamLoginUserAttempts__?: Map<string, number[]>;
  __pxlIcpcTeamLoginUserInFlight__?: Map<string, number>;
  __pxlIcpcTeamLoginLimiter__?: TeamLoginRateLimiter;
};

export function getSharedTeamLoginRateLimiter(): TeamLoginRateLimiter {
  if (!globalForLoginLimiter.__pxlIcpcTeamLoginLimiter__) {
    const ipStore = (globalForLoginLimiter.__pxlIcpcTeamLoginIpAttempts__ ??= new Map());
    const userStore = (globalForLoginLimiter.__pxlIcpcTeamLoginUserAttempts__ ??= new Map());
    const inFlightStore = (globalForLoginLimiter.__pxlIcpcTeamLoginUserInFlight__ ??= new Map());
    globalForLoginLimiter.__pxlIcpcTeamLoginLimiter__ = new TeamLoginRateLimiter({
      ipStore,
      userStore,
      inFlightStore,
    });
  }
  return globalForLoginLimiter.__pxlIcpcTeamLoginLimiter__;
}
