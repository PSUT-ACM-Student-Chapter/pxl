import { resolvePolicySyncUrl, type PolicySnapshot } from "@pxl/policy";
import {
  derivePolicyPullAuthToken,
  snapshotContentEtag,
  verifyPolicySnapshotToken,
  type PolicySnapshotPayload,
} from "@pxl/policy/tokens";

// ---------------------------------------------------------------------------
// 3-Tier Resilient Policy Sync Controller (L1 Memory -> L2 Durable Store -> L3 Fallback)
//
// Design guarantees:
// - Never blocks normal requests on Arena once L1 or L2 is warm (stale-while-revalidate).
// - Survives simultaneous Arena + Reviews restarts by loading the last verified
//   signed snapshot from L2 (Postgres `policy_sync_cache`), retrying L2 hydration
//   on transient DB read errors and retrying L2 persistence (`l2Dirty`) on transient
//   DB write errors so revocations are always durably committed.
// - Monotonic version + issuedAt anti-rollback + bounded push maxAge.
// - Single inflight refresh promise + exponential backoff on Arena outages (0ms impact).
// ---------------------------------------------------------------------------

export type SyncSource = "push" | "pull" | "db" | "none";

export type PersistedPolicyRow = {
  version: number;
  etag: string | null;
  token: string;
  syncedAt: Date;
};

export type DurablePolicyStore = {
  read: () => Promise<PersistedPolicyRow | null>;
  write: (row: PersistedPolicyRow) => Promise<void>;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type PolicySyncStatus = {
  configured: boolean;
  active: boolean;
  source: SyncSource;
  version: number | null;
  issuedAt: number | null;
  syncedAt: number | null;
  degraded: boolean;
  lastError: string | null;
};

export type PolicySyncControllerOptions = {
  secret: () => string | null;
  snapshotUrl: () => string | null;
  store: DurablePolicyStore;
  fetchImpl?: FetchLike;
  onUpdated?: () => void;
  now?: () => number;
  freshTtlMs?: number;
  fetchTimeoutMs?: number;
  pushMaxAgeMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
};

export class PolicySyncController {
  private hydrated = false;
  private hydratePromise: Promise<void> | null = null;
  private inflightRefresh: Promise<boolean> | null = null;

  private currentPayload: PolicySnapshotPayload | null = null;
  private currentToken: string | null = null;
  private currentEtag: string | null = null;
  private l2Dirty = false;
  private source: SyncSource = "none";
  private lastVerifiedAt = 0;
  private lastSyncedAt: number | null = null;
  private consecutiveFailures = 0;
  private nextRetryAt = 0;
  private lastError: string | null = null;

  private readonly freshTtlMs: number;
  private readonly fetchTimeoutMs: number;
  private readonly pushMaxAgeMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;

  constructor(private readonly opts: PolicySyncControllerOptions) {
    this.freshTtlMs = opts.freshTtlMs ?? 60_000;
    this.fetchTimeoutMs = opts.fetchTimeoutMs ?? 2_000;
    this.pushMaxAgeMs = opts.pushMaxAgeMs ?? 5 * 60_000;
    this.baseBackoffMs = opts.baseBackoffMs ?? 10_000;
    this.maxBackoffMs = opts.maxBackoffMs ?? 60_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? (() => Date.now());
  }

  isConfigured(): boolean {
    return Boolean(this.opts.secret() && this.opts.snapshotUrl());
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    if (this.hydratePromise) return this.hydratePromise;
    this.hydratePromise = (async () => {
      try {
        const secret = this.opts.secret();
        if (!secret) return;
        const row = await this.opts.store.read();
        // Only mark hydrated once store.read() actually succeeded without throwing,
        // so transient boot-time DB errors never permanently disable L2 recovery.
        this.hydrated = true;
        if (!row) return;
        // L2 restore: verify signature & audience (no maxAge so an offline restart still uses last-known-good).
        const verified = verifyPolicySnapshotToken(row.token, {
          secret,
          expectedAud: "reviews",
        });
        if (!verified) return;
        if (!this.currentPayload || verified.version >= this.currentPayload.version) {
          this.currentPayload = verified;
          this.currentToken = row.token;
          this.currentEtag = snapshotContentEtag({
            aud: verified.aud,
            version: verified.version,
            snapshot: verified.snapshot,
          });
          this.l2Dirty = false;
          this.source = "db";
          this.lastSyncedAt = row.syncedAt.getTime();
        }
      } catch {
        // Non-fatal: keep hydrated=false so a later call can retry L2 hydration.
      } finally {
        this.hydratePromise = null;
      }
    })();
    return this.hydratePromise;
  }

  /** Retry persisting L1 -> L2 if a previous Postgres write failed transiently. */
  private async flushDirtyL2(nowMs: number): Promise<void> {
    if (!this.l2Dirty || !this.currentPayload || !this.currentToken) return;
    try {
      await this.opts.store.write({
        version: this.currentPayload.version,
        etag: this.currentEtag,
        token: this.currentToken,
        syncedAt: new Date(this.lastSyncedAt ?? nowMs),
      });
      this.l2Dirty = false;
    } catch {
      // Keep l2Dirty=true so the next refresh/push retries persistence.
    }
  }

  /**
   * Read the current verified PolicySnapshot without blocking on Arena once L1 or L2 is warm.
   * Triggers a non-blocking background refresh when L1 is stale past freshTtlMs.
   * On cold start with empty L2, awaits one bounded-timeout pull attempt before falling back to L3 (null).
   */
  async getSnapshot(): Promise<PolicySnapshot | null> {
    if (!this.isConfigured()) return null;
    await this.ensureHydrated();

    const nowMs = this.now();
    const cached = this.currentPayload;
    if (cached) {
      if (this.l2Dirty) {
        void this.flushDirtyL2(nowMs);
      }
      if (nowMs - this.lastVerifiedAt >= this.freshTtlMs && nowMs >= this.nextRetryAt) {
        // Stale-while-revalidate: serve L1/L2 immediately (0ms latency) and refresh in background.
        void this.refreshFromArena();
      }
      return cached.snapshot;
    }

    // Cold start (empty L1 and empty L2): try one bounded-timeout pull unless in backoff.
    if (nowMs >= this.nextRetryAt) {
      await this.refreshFromArena();
    }
    return this.currentPayload?.snapshot ?? null;
  }

  /** Force an immediate pull from Arena (used by the Admin "Sync now" button). */
  async forceRefresh(): Promise<{ ok: boolean; version: number | null; error: string | null }> {
    if (!this.isConfigured()) {
      return { ok: false, version: null, error: "Central policy sync is not configured." };
    }
    await this.ensureHydrated();
    this.nextRetryAt = 0;
    const ok = await this.refreshFromArena();
    if (this.l2Dirty) await this.flushDirtyL2(this.now());
    return {
      ok,
      version: this.currentPayload?.version ?? null,
      error: ok ? null : this.lastError,
    };
  }

  /** Apply an HMAC-signed snapshot token pushed directly from Arena (`POST /api/policy/sync`). */
  async applyPushedToken(
    token: string,
  ): Promise<{ ok: true; version: number } | { ok: false; status: number; error: string }> {
    const secret = this.opts.secret();
    if (!secret) return { ok: false, status: 503, error: "Policy sync secret is not configured." };
    await this.ensureHydrated();

    const nowMs = this.now();
    const verified = verifyPolicySnapshotToken(token, {
      secret,
      expectedAud: "reviews",
      maxAgeMs: this.pushMaxAgeMs,
      maxFutureSkewMs: 60_000,
      nowMs,
    });
    if (!verified) {
      return { ok: false, status: 401, error: "Invalid, expired, or tampered policy snapshot token." };
    }

    if (
      this.currentPayload &&
      (verified.version < this.currentPayload.version ||
        (verified.version === this.currentPayload.version && verified.issuedAt < this.currentPayload.issuedAt))
    ) {
      return { ok: false, status: 409, error: "Stale policy snapshot version rejected (anti-rollback)." };
    }

    const etag = snapshotContentEtag({
      aud: verified.aud,
      version: verified.version,
      snapshot: verified.snapshot,
    });

    // No-op on exact same-version replay when L2 is already persisted.
    if (
      !this.l2Dirty &&
      this.currentPayload &&
      verified.version === this.currentPayload.version &&
      this.currentEtag === etag &&
      verified.issuedAt <= this.currentPayload.issuedAt
    ) {
      return { ok: true, version: verified.version };
    }

    await this.commitSnapshot(verified, token, etag, "push", nowMs);
    return { ok: true, version: verified.version };
  }

  async getStatus(): Promise<PolicySyncStatus> {
    const configured = this.isConfigured();
    if (configured) await this.ensureHydrated();
    return {
      configured,
      active: Boolean(configured && this.currentPayload),
      source: this.source,
      version: this.currentPayload?.version ?? null,
      issuedAt: this.currentPayload?.issuedAt ?? null,
      syncedAt: this.lastSyncedAt,
      degraded: this.consecutiveFailures > 0,
      lastError: this.lastError,
    };
  }

  private async refreshFromArena(): Promise<boolean> {
    if (this.inflightRefresh) return this.inflightRefresh;
    this.inflightRefresh = this.doRefreshFromArena().finally(() => {
      this.inflightRefresh = null;
    });
    return this.inflightRefresh;
  }

  private async doRefreshFromArena(): Promise<boolean> {
    const secret = this.opts.secret();
    const url = this.opts.snapshotUrl();
    const pullAuth = derivePolicyPullAuthToken("reviews", secret);
    if (!secret || !url || !pullAuth) return false;

    const nowMs = this.now();
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${pullAuth}`,
        Accept: "application/json",
      };
      if (this.currentEtag) headers["If-None-Match"] = this.currentEtag;

      const res = await this.fetchImpl(url, {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(this.fetchTimeoutMs),
        cache: "no-store",
      });

      if (res.status === 304) {
        this.lastVerifiedAt = nowMs;
        this.consecutiveFailures = 0;
        this.nextRetryAt = 0;
        this.lastError = null;
        if (this.l2Dirty) await this.flushDirtyL2(nowMs);
        return true;
      }

      if (!res.ok) {
        this.recordFailure(nowMs, `Arena returned HTTP ${res.status}`);
        return false;
      }

      const body = (await res.json()) as { token?: unknown };
      if (typeof body?.token !== "string") {
        this.recordFailure(nowMs, "Arena snapshot response missing token");
        return false;
      }

      const verified = verifyPolicySnapshotToken(body.token, {
        secret,
        expectedAud: "reviews",
        minVersion: this.currentPayload?.version,
        maxFutureSkewMs: 60_000,
        nowMs,
      });
      if (!verified) {
        this.recordFailure(nowMs, "Arena snapshot token failed verification or rollback check");
        return false;
      }

      const etag = snapshotContentEtag({
        aud: verified.aud,
        version: verified.version,
        snapshot: verified.snapshot,
      });
      await this.commitSnapshot(verified, body.token, etag, "pull", nowMs);
      return true;
    } catch (err) {
      this.recordFailure(nowMs, err instanceof Error ? err.message : "Network error contacting Arena");
      return false;
    }
  }

  private async commitSnapshot(
    verified: PolicySnapshotPayload,
    token: string,
    etag: string,
    source: "push" | "pull",
    nowMs: number,
  ): Promise<void> {
    // Re-check monotonic version in case a concurrent push overtook an inflight pull.
    if (this.currentPayload && verified.version < this.currentPayload.version) {
      return;
    }

    const contentChanged = this.currentPayload?.version !== verified.version || this.currentEtag !== etag;
    this.currentPayload = verified;
    this.currentToken = token;
    this.currentEtag = etag;
    this.source = source;
    this.lastVerifiedAt = nowMs;
    this.lastSyncedAt = nowMs;
    this.consecutiveFailures = 0;
    this.nextRetryAt = 0;
    this.lastError = null;

    if (!contentChanged && !this.l2Dirty) {
      return;
    }

    this.l2Dirty = true;
    await this.flushDirtyL2(nowMs);

    if (contentChanged) {
      try {
        this.opts.onUpdated?.();
      } catch {
        // Non-fatal: cache invalidation may throw outside request context; never poison sync health.
      }
    }
  }

  private recordFailure(nowMs: number, message: string): void {
    this.consecutiveFailures++;
    this.lastError = message;
    const delay = Math.min(this.maxBackoffMs, this.baseBackoffMs * 2 ** (this.consecutiveFailures - 1));
    this.nextRetryAt = nowMs + delay;
  }
}

/** Validate and resolve Arena's `/api/policy/snapshot?app=reviews` endpoint (SSRF-safe). */
export function resolveArenaPolicySnapshotUrl(opts?: {
  explicitUrl?: string;
  arenaBaseUrl?: string;
  nodeEnv?: string;
}): string | null {
  return resolvePolicySyncUrl({
    explicitUrl: opts?.explicitUrl ?? process.env.ARENA_POLICY_SNAPSHOT_URL,
    baseUrl: opts?.arenaBaseUrl ?? process.env.NEXT_PUBLIC_ARENA_URL,
    expectedPath: "/api/policy/snapshot",
    requiredQuery: { app: "reviews" },
    nodeEnv: opts?.nodeEnv ?? process.env.NODE_ENV,
  });
}
