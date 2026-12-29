import { resolvePolicySyncUrl, type PolicySnapshot, type PxlApp } from "./engine";
import {
  MAX_SNAPSHOT_TOKEN_BYTES,
  derivePolicyPullAuthToken,
  safeCompare,
  snapshotContentEtag,
  verifyPolicySnapshotToken,
  type PolicySnapshotPayload,
} from "./tokens";

// ---------------------------------------------------------------------------
// 3-Tier Resilient Policy Sync Controller (L1 Memory -> L2 Durable Store -> L3 Fallback)
//
// Generalized for any PXL subscriber app (`aud: PxlApp`).
// Design guarantees:
// - Never blocks normal requests on Arena once L1 or L2 is warm (stale-while-revalidate).
// - Survives simultaneous Arena + subscriber restarts by loading the last verified
//   snapshot from an optional L2 DurablePolicyStore (supporting either signed `token`
//   rows or verified JSON `snapshot` rows), retrying L2 hydration on transient DB read
//   errors and retrying L2 persistence (`l2Dirty`) with deduplication + throttle on
//   transient DB write errors so revocations are always durably committed.
// - Monotonic version + issuedAt anti-rollback + bounded push maxAge.
// - Single inflight refresh promise + exponential backoff on Arena outages (0ms impact).
// ---------------------------------------------------------------------------

export type SyncSource = "push" | "pull" | "db" | "none";

export type PersistedPolicyWriteRow = {
  version: number;
  etag: string | null;
  token: string;
  snapshot: PolicySnapshot;
  syncedAt: Date;
};

export type PersistedPolicyRow = {
  version: number;
  etag: string | null;
  /** Signed PolicySnapshot envelope token (preferred when stored, e.g. Reviews). */
  token?: string | null;
  /** Persisted PolicySnapshot JSON payload (used when L2 stores snapshot directly, e.g. Analytics). */
  snapshot?: PolicySnapshot | null;
  syncedAt: Date;
};

export type DurablePolicyStore = {
  read: () => Promise<PersistedPolicyRow | null>;
  write: (row: PersistedPolicyWriteRow) => Promise<void>;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type PolicySnapshotState = {
  version: number;
  etag: string;
  issuedAt: number;
  syncedAt: number | null;
  source: SyncSource;
  snapshot: PolicySnapshot;
};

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
  /** Target PXL app audience enforced on pull auth derivation and snapshot token verification. */
  aud: PxlApp;
  secret: () => string | null;
  snapshotUrl: () => string | null;
  /** Optional durable L2 store (e.g. Postgres `policy_sync_cache`). Omit for RAM-only sync. */
  store?: DurablePolicyStore;
  fetchImpl?: FetchLike;
  onUpdated?: () => void;
  now?: () => number;
  freshTtlMs?: number;
  fetchTimeoutMs?: number;
  pushMaxAgeMs?: number;
  /** Optional max age enforced on pulled snapshots (default: unlimited so offline restarts stay valid). */
  pullMaxAgeMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** Minimum delay between background L2 dirty-write retries (default: 5s). */
  flushRetryMs?: number;
};

function isValidPersistedSnapshot(raw: unknown): raw is PolicySnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const s = raw as Record<string, unknown>;
  return (
    Array.isArray(s.roles) &&
    Boolean(s.features) &&
    typeof s.features === "object" &&
    !Array.isArray(s.features) &&
    (s.principals === undefined || Array.isArray(s.principals))
  );
}

export class PolicySyncController {
  private hydrated = false;
  private hydratePromise: Promise<void> | null = null;
  private inflightRefresh: Promise<boolean> | null = null;
  private inflightFlush: Promise<void> | null = null;

  private currentPayload: PolicySnapshotPayload | null = null;
  private currentToken: string | null = null;
  private currentEtag: string | null = null;
  private l2Dirty = false;
  private nextFlushRetryAt = 0;
  private source: SyncSource = "none";
  private lastVerifiedAt = 0;
  private lastSyncedAt: number | null = null;
  private consecutiveFailures = 0;
  private nextRetryAt = 0;
  private lastError: string | null = null;

  private readonly aud: PxlApp;
  private readonly freshTtlMs: number;
  private readonly fetchTimeoutMs: number;
  private readonly pushMaxAgeMs: number;
  private readonly pullMaxAgeMs: number | undefined;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly flushRetryMs: number;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;

  constructor(private readonly opts: PolicySyncControllerOptions) {
    this.aud = opts.aud;
    this.freshTtlMs = opts.freshTtlMs ?? 60_000;
    this.fetchTimeoutMs = opts.fetchTimeoutMs ?? 2_000;
    this.pushMaxAgeMs = opts.pushMaxAgeMs ?? 5 * 60_000;
    this.pullMaxAgeMs = opts.pullMaxAgeMs;
    this.baseBackoffMs = opts.baseBackoffMs ?? 10_000;
    this.maxBackoffMs = opts.maxBackoffMs ?? 60_000;
    this.flushRetryMs = opts.flushRetryMs ?? 5_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? (() => Date.now());
  }

  isConfigured(): boolean {
    return Boolean(this.opts.secret() && this.opts.snapshotUrl());
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    const store = this.opts.store;
    if (!store) {
      this.hydrated = true;
      return;
    }
    if (this.hydratePromise) return this.hydratePromise;
    this.hydratePromise = (async () => {
      try {
        const secret = this.opts.secret();
        if (!secret) return;
        const row = await store.read();
        // Only mark hydrated once store.read() actually succeeded without throwing,
        // so transient boot-time DB errors never permanently disable L2 recovery.
        this.hydrated = true;
        if (!row) return;

        const syncedAtMs =
          row.syncedAt instanceof Date && Number.isFinite(row.syncedAt.getTime())
            ? row.syncedAt.getTime()
            : this.now();

        let hydratedPayload: PolicySnapshotPayload | null = null;
        let hydratedToken: string | null = null;
        let hydratedEtag: string | null = null;

        if (typeof row.token === "string" && row.token.length > 0) {
          // L2 restore from signed token: verify signature & audience (no maxAge so offline restarts use last-known-good).
          const verified = verifyPolicySnapshotToken(row.token, {
            secret,
            expectedAud: this.aud,
          });
          if (!verified) return;
          hydratedPayload = verified;
          hydratedToken = row.token;
          hydratedEtag = snapshotContentEtag({
            aud: verified.aud,
            version: verified.version,
            snapshot: verified.snapshot,
          });
        } else if (
          Number.isSafeInteger(row.version) &&
          row.version >= 0 &&
          isValidPersistedSnapshot(row.snapshot)
        ) {
          // L2 restore from JSON snapshot column (e.g. apps/analytics policy_sync_cache).
          // Use `issuedAt: 0` so post-restart same-version replays never falsely trip
          // `verified.issuedAt < currentPayload.issuedAt`, and always compute canonical ETag.
          hydratedPayload = {
            v: 1,
            aud: this.aud,
            version: row.version,
            issuedAt: 0,
            snapshot: row.snapshot,
          };
          hydratedToken = null;
          hydratedEtag = snapshotContentEtag({
            aud: this.aud,
            version: row.version,
            snapshot: row.snapshot,
          });
        } else {
          return;
        }

        // Strict `>`: never let a retried L2 hydration overwrite a live equal-version L1 state
        // or wipe `l2Dirty` / `currentToken` from an in-flight push or pull.
        if (!this.currentPayload || hydratedPayload.version > this.currentPayload.version) {
          this.currentPayload = hydratedPayload;
          this.currentToken = hydratedToken;
          this.currentEtag = hydratedEtag;
          this.l2Dirty = false;
          this.source = "db";
          this.lastSyncedAt = syncedAtMs;
        }
      } catch {
        // Non-fatal: keep hydrated=false so a later call can retry L2 hydration.
      } finally {
        this.hydratePromise = null;
      }
    })();
    return this.hydratePromise;
  }

  /**
   * Deduplicated L1 -> L2 flush with lost-revocation protection.
   * Only clears `l2Dirty` when the exact snapshot written is still current in L1;
   * if a newer snapshot arrived while writing, loops to persist it immediately.
   */
  private async flushDirtyL2(nowMs: number, opts?: { background?: boolean }): Promise<void> {
    const store = this.opts.store;
    if (!store) {
      this.l2Dirty = false;
      return;
    }
    if (!this.l2Dirty || !this.currentPayload || !this.currentToken) return;
    if (opts?.background && nowMs < this.nextFlushRetryAt) return;
    if (this.inflightFlush) return this.inflightFlush;

    this.inflightFlush = (async () => {
      try {
        while (this.l2Dirty && this.currentPayload && this.currentToken) {
          const targetPayload = this.currentPayload;
          const targetToken = this.currentToken;
          const targetEtag = this.currentEtag;
          const targetSyncedAt = this.lastSyncedAt ?? this.now();

          await store.write({
            version: targetPayload.version,
            etag: targetEtag,
            token: targetToken,
            snapshot: targetPayload.snapshot,
            syncedAt: new Date(targetSyncedAt),
          });

          this.nextFlushRetryAt = 0;
          if (
            this.currentPayload === targetPayload &&
            this.currentEtag === targetEtag &&
            this.currentToken === targetToken
          ) {
            this.l2Dirty = false;
            break;
          }
          // State advanced concurrently while store.write() was inflight; loop to persist latest.
        }
      } catch {
        // Keep l2Dirty=true and throttle background retries so Postgres hiccups never stampede.
        this.nextFlushRetryAt = this.now() + this.flushRetryMs;
      } finally {
        this.inflightFlush = null;
      }
    })();

    return this.inflightFlush;
  }

  /**
   * Read the current verified snapshot + metadata without blocking on Arena once L1 or L2 is warm.
   * Triggers a non-blocking background refresh when L1 is stale past `freshTtlMs`.
   * On cold start with empty L2, awaits one bounded-timeout pull attempt before falling back to L3 (`null`).
   */
  async getSnapshotState(): Promise<PolicySnapshotState | null> {
    if (!this.isConfigured()) return null;
    await this.ensureHydrated();

    const nowMs = this.now();
    const cached = this.currentPayload;
    if (cached) {
      if (this.l2Dirty) {
        void this.flushDirtyL2(nowMs, { background: true });
      }
      if (nowMs - this.lastVerifiedAt >= this.freshTtlMs && nowMs >= this.nextRetryAt) {
        // Stale-while-revalidate: serve L1/L2 immediately (0ms latency) and refresh in background.
        void this.refreshFromArena();
      }
      return {
        version: cached.version,
        etag: this.currentEtag ?? snapshotContentEtag({ aud: cached.aud, version: cached.version, snapshot: cached.snapshot }),
        issuedAt: cached.issuedAt,
        syncedAt: this.lastSyncedAt,
        source: this.source,
        snapshot: cached.snapshot,
      };
    }

    // Cold start (empty L1 and empty L2): try one bounded-timeout pull unless in backoff.
    if (nowMs >= this.nextRetryAt) {
      await this.refreshFromArena();
    }
    const afterPull = this.currentPayload;
    if (!afterPull) return null;
    return {
      version: afterPull.version,
      etag:
        this.currentEtag ??
        snapshotContentEtag({ aud: afterPull.aud, version: afterPull.version, snapshot: afterPull.snapshot }),
      issuedAt: afterPull.issuedAt,
      syncedAt: this.lastSyncedAt,
      source: this.source,
      snapshot: afterPull.snapshot,
    };
  }

  /** Read the current verified PolicySnapshot without blocking on Arena once L1 or L2 is warm. */
  async getSnapshot(): Promise<PolicySnapshot | null> {
    const state = await this.getSnapshotState();
    return state?.snapshot ?? null;
  }

  /** Force an immediate pull from Arena (used by admin "Sync now" actions). */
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
    if (!this.opts.snapshotUrl()) {
      return { ok: false, status: 503, error: "Policy sync URL is not configured." };
    }
    await this.ensureHydrated();

    const nowMs = this.now();
    const verified = verifyPolicySnapshotToken(token, {
      secret,
      expectedAud: this.aud,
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
    const pullAuth = derivePolicyPullAuthToken(this.aud, secret);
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
        await res.body?.cancel().catch(() => undefined);
        this.lastVerifiedAt = nowMs;
        this.consecutiveFailures = 0;
        this.nextRetryAt = 0;
        this.lastError = null;
        if (this.l2Dirty) await this.flushDirtyL2(nowMs);
        return true;
      }

      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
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
        expectedAud: this.aud,
        minVersion: this.currentPayload?.version,
        maxAgeMs: this.pullMaxAgeMs,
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
    // Re-check monotonic version & same-version issuedAt in case a concurrent push overtook an inflight pull.
    if (
      this.currentPayload &&
      (verified.version < this.currentPayload.version ||
        (verified.version === this.currentPayload.version && verified.issuedAt < this.currentPayload.issuedAt))
    ) {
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

    this.l2Dirty = Boolean(this.opts.store);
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

/** Validate and resolve Arena's `/api/policy/snapshot?app=<aud>` endpoint (SSRF-safe). */
export function resolveArenaPolicySnapshotUrlForApp(
  aud: PxlApp,
  opts?: {
    explicitUrl?: string | null;
    arenaBaseUrl?: string | null;
    nodeEnv?: string;
  },
): string | null {
  const explicitUrl = opts && "explicitUrl" in opts ? opts.explicitUrl : process.env.ARENA_POLICY_SNAPSHOT_URL;
  const arenaBaseUrl = opts && "arenaBaseUrl" in opts ? opts.arenaBaseUrl : process.env.NEXT_PUBLIC_ARENA_URL;
  return resolvePolicySyncUrl({
    explicitUrl,
    baseUrl: arenaBaseUrl,
    expectedPath: "/api/policy/snapshot",
    requiredQuery: { app: aud },
    nodeEnv: opts?.nodeEnv ?? process.env.NODE_ENV,
  });
}

// ---------------------------------------------------------------------------
// Shared `POST /api/policy/sync` Webhook Handler Helper
// Verifies the domain-separated Bearer token BEFORE buffering any request body
// so unauthenticated floods allocate zero body memory, then stream-reads with
// a strict running byte cap.
// ---------------------------------------------------------------------------

const MAX_SYNC_BODY_BYTES = MAX_SNAPSHOT_TOKEN_BYTES + 4_096;

function parseBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

async function readBoundedBodyText(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413, error: "Payload too large." };
  }

  const body = request.body;
  if (!body) return { ok: false, status: 400, error: "Missing request body." };

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: "Payload too large." };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "Failed to read request body." };
  }

  return { ok: true, text: Buffer.concat(chunks, total).toString("utf8") };
}

export type PolicySyncPushHttpResult = {
  status: number;
  body: { ok: true; version: number } | { error: string };
};

/**
 * Shared request handler for subscriber `POST /api/policy/sync` webhooks.
 * Returns `{ status, body }` so Next.js routes can wrap with `NextResponse.json` + `Cache-Control: no-store`.
 */
export async function handlePolicySyncPushRequest(
  request: Request,
  opts: {
    expectedAuthToken: () => string | null;
    applyToken: (
      token: string,
    ) => Promise<{ ok: true; version: number } | { ok: false; status: number; error: string }>;
    maxBodyBytes?: number;
  },
): Promise<PolicySyncPushHttpResult> {
  const expectedAuth = opts.expectedAuthToken();
  if (!expectedAuth) {
    return { status: 503, body: { error: "Policy sync secret is not configured." } };
  }
  const provided = parseBearerToken(request.headers.get("authorization"));
  if (!provided || !safeCompare(provided, expectedAuth)) {
    return { status: 401, body: { error: "Unauthorized." } };
  }

  const read = await readBoundedBodyText(request, opts.maxBodyBytes ?? MAX_SYNC_BODY_BYTES);
  if (!read.ok) {
    return { status: read.status, body: { error: read.error } };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(read.text);
  } catch {
    return { status: 400, body: { error: "Invalid JSON payload." } };
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    !Object.hasOwn(parsed, "token") ||
    typeof (parsed as { token?: unknown }).token !== "string" ||
    !(parsed as { token: string }).token
  ) {
    return { status: 400, body: { error: "Missing signed snapshot token." } };
  }

  const res = await opts.applyToken((parsed as { token: string }).token);
  if (!res.ok) {
    return { status: res.status, body: { error: res.error } };
  }

  return { status: 200, body: { ok: true, version: res.version } };
}
