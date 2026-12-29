/**
 * Bounded per-user + global rate limiter for background Codeforces handle-check
 * polling. Prevents orientation/workshop bursts from saturating Codeforces'
 * global 1 req / 2.1s API queue while capping in-memory Map size.
 */
export class HandlePollThrottle {
  private readonly lastUserPollAt = new Map<string, number>();
  private readonly inFlightUsers = new Set<string>();
  private globalInFlight = false;
  private lastGlobalDoneAt = 0;

  constructor(
    private readonly opts: {
      userGapMs?: number;
      globalGapMs?: number;
      maxTrackedUsers?: number;
    } = {},
  ) {}

  private get userGapMs() {
    return this.opts.userGapMs ?? 10_000;
  }

  private get globalGapMs() {
    return this.opts.globalGapMs ?? 5_000;
  }

  private get maxTrackedUsers() {
    return this.opts.maxTrackedUsers ?? 500;
  }

  /** Try to lock a manual confirmation for `userId`. Returns false if one is already running. */
  tryAcquireManual(userId: string): boolean {
    if (this.inFlightUsers.has(userId)) return false;
    this.inFlightUsers.add(userId);
    return true;
  }

  releaseManual(userId: string): void {
    this.inFlightUsers.delete(userId);
  }

  /**
   * Check per-user and global budgets in-memory BEFORE querying Postgres or CF.
   * Caller must call `releasePoll(userId, ranExternalCall, now)` in a `finally` block.
   */
  tryAcquirePoll(userId: string, now = Date.now()): boolean {
    if (this.inFlightUsers.has(userId)) return false;
    if (this.globalInFlight) return false;
    if (now - this.lastGlobalDoneAt < this.globalGapMs) return false;
    const prev = this.lastUserPollAt.get(userId) ?? 0;
    if (now - prev < this.userGapMs) return false;

    this.recordUser(userId, now);
    this.globalInFlight = true;
    this.inFlightUsers.add(userId);
    return true;
  }

  releasePoll(userId: string, ranExternalCall: boolean, now = Date.now()): void {
    this.globalInFlight = false;
    this.inFlightUsers.delete(userId);
    if (ranExternalCall) {
      this.lastGlobalDoneAt = now;
    }
  }

  clearUser(userId: string): void {
    this.lastUserPollAt.delete(userId);
  }

  get trackedUserCount(): number {
    return this.lastUserPollAt.size;
  }

  private recordUser(userId: string, now: number): void {
    if (this.lastUserPollAt.size >= this.maxTrackedUsers) {
      for (const [k, ts] of this.lastUserPollAt) {
        if (now - ts >= this.userGapMs) this.lastUserPollAt.delete(k);
      }
      while (this.lastUserPollAt.size >= this.maxTrackedUsers) {
        const oldest = this.lastUserPollAt.keys().next().value;
        if (oldest === undefined) break;
        this.lastUserPollAt.delete(oldest);
      }
    }
    this.lastUserPollAt.delete(userId);
    this.lastUserPollAt.set(userId, now);
  }
}
