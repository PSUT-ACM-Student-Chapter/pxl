import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  isExperimentApp,
  isVariantOfExperiment,
  type ExperimentApp,
  type ExperimentDefinition,
} from "./catalog";
import { normalizeExperimentConfig, type ExperimentConfig } from "./engine";

export const EXP_VISITOR_COOKIE = "pxl_exp_id";
export const EXP_OVERRIDE_COOKIE = "pxl_exp_ovr";

const VISITOR_ID_RE = /^[a-f0-9-]{16,64}$/i;
const SNAPSHOT_DOMAIN = "pxl-experiments-snapshot:v1:";
const MIN_SECRET_LENGTH = 16;

export type ExperimentsSnapshotPayload = {
  v: 1;
  aud: ExperimentApp;
  version: number;
  issuedAt: number;
  experiments: Record<string, ExperimentConfig>;
};

export function isValidVisitorId(raw: string | null | undefined): raw is string {
  return typeof raw === "string" && VISITOR_ID_RE.test(raw.trim());
}

/**
 * Parse a compact `key:variant,key2:variant2` override string (cookie or query param)
 * strictly against the known experiment catalog. Unknown keys or invalid variants are dropped.
 */
export function parseOverrideMap(
  raw: string | null | undefined,
  catalog: readonly ExperimentDefinition[],
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "string") return out;
  const byKey = new Map(catalog.map((d) => [d.key, d]));
  const parts = raw.slice(0, 1024).split(",");
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const sep = trimmed.indexOf(":");
    if (sep <= 0) continue;
    const key = trimmed.slice(0, sep).trim();
    const variant = trimmed.slice(sep + 1).trim();
    const def = byKey.get(key);
    if (!def || def.retired || !isVariantOfExperiment(def, variant)) continue;
    out[key] = variant;
  }
  return out;
}

/** Serialize validated overrides back into a compact cookie string. */
export function serializeOverrideMap(
  map: Readonly<Record<string, string>>,
  catalog: readonly ExperimentDefinition[],
): string {
  const byKey = new Map(catalog.map((d) => [d.key, d]));
  const entries: string[] = [];
  for (const [key, variant] of Object.entries(map)) {
    const def = byKey.get(key);
    if (!def || def.retired || !isVariantOfExperiment(def, variant)) continue;
    entries.push(`${key}:${variant}`);
  }
  entries.sort();
  return entries.join(",");
}

function normalizeSecret(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length >= MIN_SECRET_LENGTH ? trimmed : null;
}

function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Compute a stable quoted ETag over a zero-PII experiments snapshot. */
export function experimentsSnapshotEtag(payload: ExperimentsSnapshotPayload): string {
  const hash = createHash("sha256")
    .update(JSON.stringify({ aud: payload.aud, version: payload.version, experiments: payload.experiments }))
    .digest("base64url")
    .slice(0, 22);
  return `"exp-${payload.aud}-v${payload.version}-${hash}"`;
}

/** Sign an experiments snapshot payload with domain-separated HMAC-SHA256. */
export function signExperimentsSnapshot(
  payload: ExperimentsSnapshotPayload,
  secret: string | null | undefined,
): string | null {
  const normSecret = normalizeSecret(secret);
  if (!normSecret) return null;
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", normSecret)
    .update(`${SNAPSHOT_DOMAIN}${body}`)
    .digest("base64url");
  return `${body}.${sig}`;
}

/** Verify and decode a signed experiments snapshot token for a specific target app. */
export function verifyExperimentsSnapshot(
  token: string | null | undefined,
  expectedAud: ExperimentApp,
  secret: string | null | undefined,
  catalog: readonly ExperimentDefinition[],
  opts?: { maxAgeMs?: number; nowMs?: number },
): ExperimentsSnapshotPayload | null {
  const normSecret = normalizeSecret(secret);
  if (!normSecret || !token || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;

  const expectedSig = createHmac("sha256", normSecret)
    .update(`${SNAPSHOT_DOMAIN}${body}`)
    .digest("base64url");
  if (!safeCompareStrings(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    if (parsed.v !== 1) return null;
    if (typeof parsed.aud !== "string" || !isExperimentApp(parsed.aud) || parsed.aud !== expectedAud) return null;
    if (typeof parsed.version !== "number" || !Number.isInteger(parsed.version) || parsed.version < 0) return null;
    if (typeof parsed.issuedAt !== "number" || !Number.isFinite(parsed.issuedAt) || parsed.issuedAt <= 0) return null;
    if (opts?.maxAgeMs != null && Number.isFinite(opts.maxAgeMs) && opts.maxAgeMs >= 0) {
      const now = opts.nowMs ?? Date.now();
      if (now - parsed.issuedAt > opts.maxAgeMs || parsed.issuedAt - now > 60_000) return null;
    }

    const rawExperiments =
      typeof parsed.experiments === "object" && parsed.experiments !== null && !Array.isArray(parsed.experiments)
        ? (parsed.experiments as Record<string, unknown>)
        : {};
    const experiments: Record<string, ExperimentConfig> = {};
    for (const def of catalog) {
      if (def.app !== expectedAud) continue;
      if (Object.hasOwn(rawExperiments, def.key)) {
        experiments[def.key] = normalizeExperimentConfig(def, rawExperiments[def.key]);
      }
    }

    return {
      v: 1,
      aud: expectedAud,
      version: parsed.version,
      issuedAt: parsed.issuedAt,
      experiments,
    };
  } catch {
    return null;
  }
}
