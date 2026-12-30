import {
  IDE_CAPABILITY_KEYS,
  IDE_FEATURES,
  IDE_FEATURE_KEYS,
  evaluatePolicy,
  isFeatureMode,
  normalizeAudienceRule,
  type FeatureAccess,
  type FeatureMode,
  type FeaturePolicyRecord,
  type IdeCapability,
  type IdeFeatureKey,
  type PolicySnapshot,
} from "@pxl/policy";
import type { ArenaTarget } from "./arena-target";

// Resilient client-side policy evaluator for PXL IDE:
// - L1: live per-user evaluated policy from Arena `/api/ide/contest/active` (when signed in)
//       or latest public snapshot from `GET <arenaOrigin>/api/policy/snapshot?app=ide` (ETag 304)
// - L2: browser `localStorage` cache (namespaced per Arena target so prod/dev/judge never mix)
// - L3: static `@pxl/policy` `IDE_FEATURES` defaults (IDE always boots & works offline!)

export type IdeFeatureDecision = {
  access: FeatureAccess;
  mode: FeatureMode;
  visible: boolean;
  canWrite: boolean;
  readOnly: boolean;
  message: string | null;
};

export type IdePolicyOverlay = {
  features?: Partial<Record<IdeFeatureKey, Partial<IdeFeatureDecision>>>;
  caps?: readonly string[];
};

export type IdePolicyState = {
  features: Record<IdeFeatureKey, IdeFeatureDecision>;
  caps: IdeCapability[];
  version: number | null;
  source: "user" | "snapshot" | "cached" | "defaults";
};

export type CachedIdePolicyEntry = {
  version: number;
  etag: string | null;
  fetchedAt: number;
  snapshot: PolicySnapshot;
};

const VALID_ACCESS = new Set<FeatureAccess>(["full", "read_only", "hidden"]);
const IDE_CAP_SET = new Set<string>(IDE_CAPABILITY_KEYS);
const IDE_FEATURE_SET = new Set<string>(IDE_FEATURE_KEYS);

export function policyStorageKeyForTarget(target: ArenaTarget): string {
  if (target === "dev") return "pxl-ide:dev:policy-snapshot";
  if (target === "judge") return "pxl-ide:judge:policy-snapshot";
  return "pxl-ide:policy-snapshot";
}

function sanitizePublicSnapshot(raw: unknown): PolicySnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as { features?: unknown };
  if (!obj.features || typeof obj.features !== "object" || Array.isArray(obj.features)) return null;

  const features: Record<string, FeaturePolicyRecord> = {};
  for (const [key, value] of Object.entries(obj.features as Record<string, unknown>)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (!IDE_FEATURE_SET.has(key)) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const rec = value as Record<string, unknown>;
    features[key] = {
      key,
      mode: isFeatureMode(rec.mode) ? rec.mode : "disabled",
      audience: normalizeAudienceRule(rec.audience),
      startsAt: typeof rec.startsAt === "string" ? rec.startsAt : null,
      endsAt: typeof rec.endsAt === "string" ? rec.endsAt : null,
      message: typeof rec.message === "string" ? rec.message.slice(0, 280) : null,
      navVisible: typeof rec.navVisible === "boolean" ? rec.navVisible : true,
    };
  }
  return { roles: [], features };
}

/** Evaluate a public IDE PolicySnapshot using `@pxl/policy` for an anonymous/local visitor. */
export function evaluateIdePublicSnapshot(
  snapshot: PolicySnapshot,
  opts?: { version?: number | null; source?: "snapshot" | "cached" | "defaults"; nowMs?: number; signedIn?: boolean },
): IdePolicyState {
  const pol = evaluatePolicy<IdeCapability, IdeFeatureKey>(
    snapshot,
    IDE_FEATURES,
    { signedIn: Boolean(opts?.signedIn), roles: [] },
    opts?.nowMs ?? Date.now(),
  );

  const features = {} as Record<IdeFeatureKey, IdeFeatureDecision>;
  for (const key of IDE_FEATURE_KEYS) {
    const res = pol.feature(key);
    features[key] = {
      access: res.access,
      mode: res.mode,
      visible: res.visible,
      canWrite: res.writable,
      readOnly: res.access === "read_only",
      message: res.message,
    };
  }

  return {
    features,
    caps: [],
    version: opts?.version ?? null,
    source: opts?.source ?? "snapshot",
  };
}

export const DEFAULT_IDE_POLICY_STATE: IdePolicyState = evaluateIdePublicSnapshot(
  { roles: [], features: {} },
  { version: null, source: "defaults", nowMs: 0 },
);

export const DEFAULT_SIGNED_IN_IDE_POLICY_STATE: IdePolicyState = evaluateIdePublicSnapshot(
  { roles: [], features: {} },
  { version: null, source: "defaults", nowMs: 0, signedIn: true },
);

/**
 * Evaluate the offline/cached public baseline policy for the visitor's current auth state.
 * Keeps auth-gated features like `ide.workspaces` open while signed in (unless explicitly
 * disabled or read-only in the cached snapshot) so silent auto sign-in never flashes a
 * false "CLOUD PAUSED" banner or blocks initial cloud workspace sync before
 * `/api/ide/contest/active` returns the per-user policy overlay.
 */
export function baselineIdePolicyForAuth(
  cached: CachedIdePolicyEntry | null,
  signedIn: boolean,
  nowMs?: number,
): IdePolicyState {
  if (cached) {
    return evaluateIdePublicSnapshot(cached.snapshot, {
      version: cached.version,
      source: "cached",
      signedIn,
      nowMs,
    });
  }
  return signedIn ? DEFAULT_SIGNED_IN_IDE_POLICY_STATE : DEFAULT_IDE_POLICY_STATE;
}

/**
 * Overlay server-evaluated per-user IDE decisions (from Arena `/api/ide/contest/active`)
 * onto the public/cached baseline so targeted rules, schedules, and per-user overrides
 * take effect immediately without exposing any PII in public snapshots.
 */
export function mergeUserIdePolicy(
  base: IdePolicyState,
  overlay: IdePolicyOverlay | null | undefined,
  opts?: { authenticated?: boolean },
): IdePolicyState {
  if (!overlay || typeof overlay !== "object") return base;

  const features = { ...base.features };
  let appliedAny = false;

  if (overlay.features && typeof overlay.features === "object") {
    for (const key of IDE_FEATURE_KEYS) {
      const incoming = Object.hasOwn(overlay.features, key) ? overlay.features[key] : undefined;
      if (!incoming || typeof incoming !== "object") continue;
      if (!incoming.access || !VALID_ACCESS.has(incoming.access)) continue;
      const access = incoming.access;
      const mode: FeatureMode = isFeatureMode(incoming.mode) ? incoming.mode : base.features[key].mode;
      features[key] = {
        access,
        mode,
        visible: access !== "hidden",
        canWrite: access === "full",
        readOnly: access === "read_only",
        message: typeof incoming.message === "string" ? incoming.message.slice(0, 280) : null,
      };
      appliedAny = true;
    }
  }

  const caps = Array.isArray(overlay.caps)
    ? Array.from(new Set(overlay.caps.filter((c): c is IdeCapability => typeof c === "string" && IDE_CAP_SET.has(c))))
    : base.caps;

  if (!appliedAny && !Array.isArray(overlay.caps)) return base;

  return {
    features,
    caps,
    version: base.version,
    source: opts?.authenticated === false ? "snapshot" : "user",
  };
}

export function readCachedIdePolicy(target: ArenaTarget): CachedIdePolicyEntry | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(policyStorageKeyForTarget(target));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedIdePolicyEntry>;
    if (typeof parsed.version !== "number" || !Number.isSafeInteger(parsed.version) || parsed.version < 0) return null;
    const snapshot = sanitizePublicSnapshot(parsed.snapshot);
    if (!snapshot) return null;
    return {
      version: parsed.version,
      etag: typeof parsed.etag === "string" ? parsed.etag : null,
      fetchedAt: typeof parsed.fetchedAt === "number" && Number.isFinite(parsed.fetchedAt) ? parsed.fetchedAt : 0,
      snapshot,
    };
  } catch {
    return null;
  }
}

export function writeCachedIdePolicy(target: ArenaTarget, entry: CachedIdePolicyEntry): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(policyStorageKeyForTarget(target), JSON.stringify(entry));
  } catch {}
}

export type FetchIdePolicyResult =
  | { status: "updated"; entry: CachedIdePolicyEntry }
  | { status: "not_modified" }
  | { status: "error" };

/**
 * Fetch the public ETag-ed IDE policy snapshot from Arena (`GET <arenaOrigin>/api/policy/snapshot?app=ide`).
 * Respects `If-None-Match` (304) and degrades silently when offline or unreachable.
 */
export async function fetchIdePolicySnapshot(
  arenaOrigin: string,
  opts?: {
    etag?: string | null;
    minVersion?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  },
): Promise<FetchIdePolicyResult> {
  const fetchFn = opts?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") return { status: "error" };

  let url: string;
  try {
    url = new URL("/api/policy/snapshot?app=ide", arenaOrigin).toString();
  } catch {
    return { status: "error" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts?.timeoutMs ?? 4_000);
  try {
    const headers: Record<string, string> = { accept: "application/json" };
    if (opts?.etag) headers["If-None-Match"] = opts.etag;

    const res = await fetchFn(url, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: controller.signal,
    });

    if (res.status === 304) return { status: "not_modified" };
    if (!res.ok) return { status: "error" };

    const body = (await res.json()) as {
      aud?: unknown;
      version?: unknown;
      etag?: unknown;
      snapshot?: unknown;
    };
    if (body?.aud !== "ide") return { status: "error" };
    if (typeof body.version !== "number" || !Number.isSafeInteger(body.version) || body.version < (opts?.minVersion ?? 0)) {
      return { status: "error" };
    }
    const snapshot = sanitizePublicSnapshot(body.snapshot);
    if (!snapshot) return { status: "error" };

    const etag = res.headers.get("etag") ?? (typeof body.etag === "string" ? body.etag : null);
    return {
      status: "updated",
      entry: {
        version: body.version,
        etag,
        fetchedAt: opts?.nowMs ?? Date.now(),
        snapshot,
      },
    };
  } catch {
    return { status: "error" };
  } finally {
    clearTimeout(timer);
  }
}

export function ideFeatureMessage(
  decision: Pick<IdeFeatureDecision, "message"> | null | undefined,
  fallback: string,
): string {
  const msg = decision?.message?.trim();
  return msg ? msg : fallback;
}
