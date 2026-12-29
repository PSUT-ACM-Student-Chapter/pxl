import { isSafeInternalHostname, readBoundedText } from "@pxl/server/http";
import { hmacSha256Base64Url, normalizeHmacSecret, safeEqual } from "@pxl/server/session";

// Resilient, zero-dependency server-side policy cache for PXL IDE (`server.mjs`).
// Fetches the public ETag-ed IDE feature snapshot from Arena (`GET /api/policy/snapshot?app=ide`),
// caches the last verified snapshot in memory with SWR + exponential backoff, and falls back
// cleanly to open static defaults when Arena is offline or during standalone dev.

const FRESH_TTL_MS = 30_000;
const FETCH_TIMEOUT_MS = 2_500;
const BACKOFF_STEPS_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
const MAX_SNAPSHOT_TOKEN_BYTES = 256 * 1024;
const MAX_RESPONSE_BYTES = MAX_SNAPSHOT_TOKEN_BYTES + 64 * 1024;
const SHA256_BASE64URL_LEN = 43;
const SNAPSHOT_DOMAIN = "pxl-policy-snapshot:v1";
const VALID_MODES = new Set(["enabled", "targeted", "read_only", "disabled"]);

/**
 * @param {{ env?: Record<string, string | undefined>; nodeEnv?: string; explicitUrl?: string; runUrl?: string }} [opts]
 */
export function resolveArenaIdeSnapshotUrl(opts = {}) {
  const env = opts.env ?? process.env;
  const nodeEnv = opts.nodeEnv ?? env.NODE_ENV ?? "development";
  const explicit = (opts.explicitUrl ?? env.IDE_POLICY_SNAPSHOT_URL ?? "").trim();
  const runUrl = (opts.runUrl ?? env.NEXT_PUBLIC_RUN_URL ?? "https://arena.psutacm.com/api/ide/public-run").trim();

  let raw = explicit;
  if (!raw && runUrl) {
    try {
      const origin = new URL(runUrl).origin;
      raw = `${origin}/api/policy/snapshot?app=ide`;
    } catch {
      return null;
    }
  }
  if (!raw) return null;

  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.protocol === "http:" && !isSafeInternalHostname(parsed.hostname)) {
      if (nodeEnv === "production" || !parsed.hostname.endsWith(".localhost")) {
        return null;
      }
    }
    if (parsed.pathname !== "/api/policy/snapshot") return null;
    parsed.searchParams.set("app", "ide");
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeFeatures(rawFeatures) {
  if (!rawFeatures || typeof rawFeatures !== "object" || Array.isArray(rawFeatures)) return null;
  const out = {};
  for (const [key, val] of Object.entries(rawFeatures)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (!key.startsWith("ide.")) continue;
    if (!val || typeof val !== "object" || Array.isArray(val)) return null;
    const mode = typeof val.mode === "string" && VALID_MODES.has(val.mode) ? val.mode : "disabled";
    out[key] = {
      key,
      mode,
      startsAt: typeof val.startsAt === "string" ? val.startsAt : null,
      endsAt: typeof val.endsAt === "string" ? val.endsAt : null,
      message: typeof val.message === "string" ? val.message.slice(0, 280) : null,
      navVisible: typeof val.navVisible === "boolean" ? val.navVisible : true,
    };
  }
  return out;
}

/**
 * @param {unknown} token
 * @param {{ secret?: string | null; minVersion?: number }} [opts]
 */
export function verifySignedIdeSnapshotToken(token, { secret = undefined, minVersion = 0 } = {}) {
  const key = normalizeHmacSecret(secret);
  if (!key || typeof token !== "string" || token.length > MAX_SNAPSHOT_TOKEN_BYTES) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot >= token.length - 1 || token.indexOf(".", dot + 1) !== -1) return null;
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (sig.length !== SHA256_BASE64URL_LEN) return null;
  const expected = hmacSha256Base64Url(key, `${SNAPSHOT_DOMAIN}:${b64}`);
  if (!safeEqual(sig, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || parsed.v !== 1 || parsed.aud !== "ide") return null;
    if (typeof parsed.version !== "number" || !Number.isSafeInteger(parsed.version) || parsed.version < minVersion) {
      return null;
    }
    if (typeof parsed.issuedAt !== "number" || !Number.isFinite(parsed.issuedAt)) return null;
    const features = sanitizeFeatures(parsed.snapshot?.features);
    if (!features) return null;
    return {
      version: parsed.version,
      issuedAt: parsed.issuedAt,
      snapshot: { roles: [], features },
    };
  } catch {
    return null;
  }
}

export function evaluateServerIdeFeature(snapshot, key, nowMs = Date.now()) {
  const row = snapshot?.features && Object.hasOwn(snapshot.features, key) ? snapshot.features[key] : null;
  if (!row) {
    return { access: "full", mode: "enabled", visible: true, canWrite: true, readOnly: false, message: null };
  }
  const message = row.message ?? null;
  if (row.mode === "disabled") {
    return { access: "hidden", mode: "disabled", visible: false, canWrite: false, readOnly: false, message };
  }

  // Match @pxl/policy schedule semantics: startsAt/endsAt apply to ALL non-disabled modes,
  // with half-open [startsAt, endsAt) window (nowMs >= endsMs is closed).
  const startsMs = row.startsAt ? Date.parse(row.startsAt) : Number.NaN;
  const endsMs = row.endsAt ? Date.parse(row.endsAt) : Number.NaN;
  const beforeStart = Number.isFinite(startsMs) && nowMs < startsMs;
  const afterEnd = Number.isFinite(endsMs) && nowMs >= endsMs;
  if (beforeStart || afterEnd) {
    return { access: "hidden", mode: row.mode, visible: false, canWrite: false, readOnly: false, message };
  }

  if (row.mode === "read_only") {
    return { access: "read_only", mode: "read_only", visible: true, canWrite: false, readOnly: true, message };
  }
  // enabled / targeted: public server gate allows traffic (client & Arena APIs enforce targeted rules per user).
  return { access: "full", mode: row.mode, visible: true, canWrite: true, readOnly: false, message };
}

/**
 * @param {{
 *   snapshotUrl?: () => string | null;
 *   secret?: () => string | null;
 *   fetchImpl?: typeof fetch;
 *   now?: () => number;
 *   freshTtlMs?: number;
 *   timeoutMs?: number;
 * }} [opts]
 */
export function createIdeServerPolicyCache(opts = {}) {
  const snapshotUrl = opts.snapshotUrl ?? (() => resolveArenaIdeSnapshotUrl());
  const secret = opts.secret ?? (() => normalizeHmacSecret(process.env.PXL_SSO_SECRET));
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const now = opts.now ?? (() => Date.now());
  const freshTtlMs = opts.freshTtlMs ?? FRESH_TTL_MS;
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;

  let currentSnapshot = null;
  let currentVersion = 0;
  let currentEtag = null;
  let lastVerifiedAt = 0;
  let failureCount = 0;
  let nextRetryAt = 0;
  let inflight = null;

  async function refresh() {
    if (inflight) return inflight;
    inflight = (async () => {
      const url = snapshotUrl();
      if (!url || typeof fetchImpl !== "function") return false;
      const nowMs = now();
      try {
        const headers = { accept: "application/json" };
        if (currentEtag) headers["If-None-Match"] = currentEtag;
        const res = await fetchImpl(url, {
          method: "GET",
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
          cache: "no-store",
        });

        if (res.status === 304 && currentSnapshot) {
          await res.body?.cancel?.().catch(() => {});
          lastVerifiedAt = nowMs;
          failureCount = 0;
          nextRetryAt = 0;
          return true;
        }
        if (!res.ok) {
          await res.body?.cancel?.().catch(() => {});
          throw new Error(`HTTP ${res.status}`);
        }

        const read = await readBoundedText(res, MAX_RESPONSE_BYTES);
        if (!read.ok) throw new Error(read.error);
        const body = JSON.parse(read.text);
        const configuredSecret = secret();
        let nextSnap = null;
        let nextVer = currentVersion;

        if (configuredSecret) {
          const verified = verifySignedIdeSnapshotToken(body?.token, {
            secret: configuredSecret,
            minVersion: currentVersion,
          });
          if (!verified) throw new Error("Invalid or stale signed IDE policy snapshot");
          nextSnap = verified.snapshot;
          nextVer = verified.version;
        } else {
          const ver = typeof body?.version === "number" && Number.isSafeInteger(body.version) ? body.version : 0;
          if (ver < currentVersion) throw new Error("Stale policy snapshot version");
          const features = sanitizeFeatures(body?.snapshot?.features);
          if (!features) throw new Error("Malformed IDE policy snapshot");
          nextSnap = { roles: [], features };
          nextVer = ver;
        }

        currentSnapshot = nextSnap;
        currentVersion = nextVer;
        currentEtag = res.headers.get("etag") || (typeof body?.etag === "string" ? body.etag : currentEtag);
        lastVerifiedAt = nowMs;
        failureCount = 0;
        nextRetryAt = 0;
        return true;
      } catch {
        failureCount++;
        const delay = BACKOFF_STEPS_MS[Math.min(failureCount - 1, BACKOFF_STEPS_MS.length - 1)];
        nextRetryAt = now() + delay;
        return false;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  function maybeTriggerRefresh() {
    const nowMs = now();
    if (nowMs < nextRetryAt) return;
    if (!currentSnapshot || nowMs - lastVerifiedAt >= freshTtlMs) {
      void refresh();
    }
  }

  return {
    warm() {
      void refresh();
    },
    refresh,
    getFeature(key) {
      maybeTriggerRefresh();
      return evaluateServerIdeFeature(currentSnapshot, key, now());
    },
    getStatus() {
      maybeTriggerRefresh();
      return {
        ok: true,
        cached: Boolean(currentSnapshot),
        version: currentSnapshot ? currentVersion : null,
        etag: currentEtag,
        snapshot: currentSnapshot ?? { roles: [], features: {} },
      };
    },
  };
}
