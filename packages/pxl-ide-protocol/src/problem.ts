// Shared Arena <-> PXL IDE problem-context handoff contract.
// Pure, zero-dependency, runtime-agnostic helpers for building `/api/ide/launch`
// URLs, serializing/parsing launch hash fragments, deriving safe workspace file
// names, and redacting private problem identifiers before analytics capture.

import { LIMITS } from "./ide";

export const IDE_PROBLEM_SOURCES = [
  "gitgud",
  "daily",
  "hiit",
  "training",
  "upsolve",
  "duel",
  "minidiv",
  "coach",
  "vault",
  "icpc",
  "codeforces",
] as const;

export type IdeProblemSource = (typeof IDE_PROBLEM_SOURCES)[number];

export const IDE_PROBLEM_SOURCE_LABELS: Record<IdeProblemSource, string> = {
  gitgud: "Gitgud",
  daily: "Daily Gud",
  hiit: "HIIT",
  training: "Training",
  upsolve: "Upsolve",
  duel: "Duel",
  minidiv: "Mini Div",
  coach: "Coach",
  vault: "Vault",
  icpc: "ICPC",
  codeforces: "Codeforces",
};

export type IdeProblemContext = {
  source: IdeProblemSource;
  /** Compact problem identifier (e.g. "1950C", "A", or sanitized slug). */
  key: string;
  /** Optional short human label shown in the IDE context pill. */
  label?: string;
  /** Optional validated external statement URL (Codeforces / Arena / trusted OJ). */
  url?: string;
  /** Optional Arena training track slug when `source === "training"`. */
  track?: string;
  /** When true (private CF gym/group or custom coach problem), analytics redacts `key` to "private". */
  isPrivate?: boolean;
};

const SOURCE_SET = new Set<string>(IDE_PROBLEM_SOURCES);

const ALLOWED_PROBLEM_HOSTS = new Set<string>([
  "codeforces.com",
  "www.codeforces.com",
  "m1.codeforces.com",
  "m2.codeforces.com",
  "m3.codeforces.com",
  "arena.psutacm.com",
  "dev-arena.psutacm.com",
  "atcoder.jp",
  "cses.fi",
  "vjudge.net",
  "open.kattis.com",
  "oj.uz",
  "usaco.org",
  "leetcode.com",
  "www.leetcode.com",
  "codechef.com",
  "www.codechef.com",
  "spoj.com",
  "www.spoj.com",
]);

const LOCAL_DEV_HOSTS = new Set<string>(["localhost", "127.0.0.1"]);

export function isIdeProblemSource(raw: unknown): raw is IdeProblemSource {
  return typeof raw === "string" && SOURCE_SET.has(raw);
}

/** Sanitize a problem key to safe compact identifier characters (max 48 chars). */
export function sanitizeIdeProblemKey(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/[^A-Za-z0-9._:-]/g, "")
    .slice(0, 48);
}

/** Sanitize an optional display label for the IDE problem pill (max 80 chars). */
export function sanitizeIdeProblemLabel(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || undefined;
}

/** Sanitize an optional training track slug (max 32 chars). */
export function sanitizeIdeProblemTrack(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32);
  return cleaned || undefined;
}

/** Validate and normalize an external problem statement URL against trusted OJ/Arena hosts. */
export function sanitizeIdeProblemUrl(
  raw: string | null | undefined,
  opts?: { allowLocalhost?: boolean },
): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return undefined;
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === "https:") {
      if (!ALLOWED_PROBLEM_HOSTS.has(host)) return undefined;
      return parsed.toString();
    }
    if (opts?.allowLocalhost && parsed.protocol === "http:" && LOCAL_DEV_HOSTS.has(host)) {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Codeforces gym/group contests start at 100000 and may be private when synced via API key. */
export function isPrivateCodeforcesContestId(contestId: number | null | undefined): boolean {
  return typeof contestId === "number" && Number.isFinite(contestId) && contestId >= 100000;
}

/** True when a problem key starts with a Codeforces gym/group contest ID (>= 100000). */
export function isPrivateProblemKey(key: string | null | undefined): boolean {
  if (!key) return false;
  const m = /^(\d+)[-_]?[A-Za-z]\d*$/.exec(key.trim());
  if (!m) return false;
  return isPrivateCodeforcesContestId(Number(m[1]));
}

function isPrivateProblemUrl(url: string | undefined): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return lower.includes("/group/") || lower.includes("/gym/");
}

/** Normalize a raw problem context object; returns null if `source` or `key` is invalid. */
export function normalizeIdeProblemContext(
  raw: {
    source?: string | null;
    key?: string | null;
    label?: string | null;
    url?: string | null;
    track?: string | null;
    isPrivate?: boolean | string | null;
  },
  opts?: { allowLocalhost?: boolean },
): IdeProblemContext | null {
  const sourceRaw = raw.source?.trim().toLowerCase();
  if (!isIdeProblemSource(sourceRaw)) return null;
  const key = sanitizeIdeProblemKey(raw.key);
  if (!key) return null;
  const label = sanitizeIdeProblemLabel(raw.label);
  const url = sanitizeIdeProblemUrl(raw.url, opts);
  const track = sanitizeIdeProblemTrack(raw.track);
  const explicitPrivate = raw.isPrivate === true || raw.isPrivate === "1" || raw.isPrivate === "true";
  const inferredPrivate = sourceRaw === "coach" || isPrivateProblemKey(key) || isPrivateProblemUrl(url);
  const isPrivate = explicitPrivate || inferredPrivate;
  return {
    source: sourceRaw,
    key,
    ...(label ? { label } : {}),
    ...(url ? { url } : {}),
    ...(track ? { track } : {}),
    ...(isPrivate ? { isPrivate: true } : {}),
  };
}

/**
 * Safe problem identifier for analytics events: redacts private gym/group or custom coach
 * problem keys to `"private"` so private names/IDs never leave the user's session.
 */
export function analyticsProblemKey(
  ctx: Pick<IdeProblemContext, "key" | "isPrivate"> & { source?: IdeProblemSource; url?: string } | null | undefined,
): string | undefined {
  if (!ctx) return undefined;
  if (ctx.isPrivate || ctx.source === "coach" || isPrivateProblemKey(ctx.key) || isPrivateProblemUrl(ctx.url)) {
    return "private";
  }
  const key = sanitizeIdeProblemKey(ctx.key);
  if (!key) return undefined;
  return key;
}

const CANONICAL_CF_KEY_RE = /^\d+-[A-Z]\d*$/;

/** True when a key matches Arena's canonical `"<contestId>-<INDEX>"` Codeforces/Gym format. */
export function isCanonicalCfProblemKey(raw: string | null | undefined): boolean {
  return typeof raw === "string" && CANONICAL_CF_KEY_RE.test(raw);
}

/**
 * Normalize Codeforces problem keys (`1950C`, `1950-c`, `104500A1`, `104500-A1`) to Arena's
 * canonical `"<contestId>-<INDEX>"` format so `code_runs.problem_key` joins 1:1 with
 * `hiit_days.problem_key`, `solves.problem_key`, and `problem_tries.problem_key`.
 * Non-CF keys are returned sanitized (empty -> null).
 */
export function canonicalCfProblemKey(raw: string | null | undefined): string | null {
  const key = sanitizeIdeProblemKey(raw);
  if (!key) return null;
  const m = /^(\d+)[-_]?([A-Za-z]\d*)$/.exec(key);
  if (m) return `${m[1]}-${m[2].toUpperCase()}`;
  return key;
}

/**
 * Extract optional, privacy-safe attribution metadata for `PublicRunRequest` from the IDE's
 * active problem context. Coach/custom private keys are omitted so private titles never enter
 * `code_runs`, while Codeforces/Gym numeric contest-index keys are canonicalized for Arena joins.
 */
export function ideRunAttributionFromContext(
  ctx: Pick<IdeProblemContext, "source" | "key" | "isPrivate"> | null | undefined,
): { problemKey?: string; problemSource?: IdeProblemSource } {
  if (!ctx || !isIdeProblemSource(ctx.source)) return {};
  if (ctx.source === "coach") return { problemSource: ctx.source };
  const key = canonicalCfProblemKey(ctx.key);
  if (ctx.isPrivate && !isCanonicalCfProblemKey(key)) return { problemSource: ctx.source };
  return {
    problemSource: ctx.source,
    ...(key ? { problemKey: key } : {}),
  };
}

/** Derive a safe, extension-free IDE workspace filename for a problem context (e.g. "1950C"). */
export function ideProblemFilename(ctx: Pick<IdeProblemContext, "key" | "isPrivate">): string {
  const sanitized = ctx.key.trim().slice(0, 64).replace(/[^A-Za-z0-9_-]+/g, "_");
  let start = 0;
  let end = sanitized.length;
  while (start < end && sanitized[start] === "_") start++;
  while (end > start && sanitized[end - 1] === "_") end--;
  const base = sanitized.slice(start, end).slice(0, 32);
  return base || "problem";
}

/** Build `/api/ide/launch?...` query path for Arena "Open in IDE" links (omits private labels/URLs from GET logs). */
export function buildArenaIdeLaunchPath(ctx: IdeProblemContext): string {
  const normalized = normalizeIdeProblemContext(ctx);
  if (!normalized) return "/api/ide/launch";
  const params = new URLSearchParams();
  params.set("from", normalized.source);
  params.set("problem", normalized.key);
  if (!normalized.isPrivate) {
    if (normalized.label) params.set("label", normalized.label);
    if (normalized.url) params.set("url", normalized.url);
  }
  if (normalized.track) params.set("track", normalized.track);
  if (normalized.isPrivate) params.set("private", "1");
  return `/api/ide/launch?${params.toString()}`;
}

/** Serialize problem context into `#p-src=...&p-key=...` hash fragment segments. */
export function buildIdeProblemHashParams(ctx: IdeProblemContext): string[] {
  const normalized = normalizeIdeProblemContext(ctx);
  if (!normalized) return [];
  const parts = [
    `p-src=${encodeURIComponent(normalized.source)}`,
    `p-key=${encodeURIComponent(normalized.key)}`,
  ];
  if (normalized.label) parts.push(`p-label=${encodeURIComponent(normalized.label)}`);
  if (normalized.url) parts.push(`p-url=${encodeURIComponent(normalized.url)}`);
  if (normalized.track) parts.push(`p-track=${encodeURIComponent(normalized.track)}`);
  if (normalized.isPrivate) parts.push("p-priv=1");
  return parts;
}

/** Parse Arena problem context from `window.location.hash` (with or without leading `#`). */
export function parseIdeProblemHashParams(rawHash: string): IdeProblemContext | null {
  const trimmed = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
  if (!trimmed || !trimmed.includes("p-src=")) return null;
  const params = new URLSearchParams(trimmed);
  return normalizeIdeProblemContext({
    source: params.get("p-src"),
    key: params.get("p-key"),
    label: params.get("p-label"),
    url: params.get("p-url"),
    track: params.get("p-track"),
    isPrivate: params.get("p-priv"),
  });
}

export type IdeProblemSample = { input: string; expected: string };

/** Parse the sample tests the PXL browser extension adds as `p-tests=[[input, expected], ...]`. */
export function parseIdeProblemSamples(rawHash: string): IdeProblemSample[] {
  const raw = new URLSearchParams(rawHash.replace(/^#/, "")).get("p-tests");
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (t): t is [string, string] =>
          Array.isArray(t) &&
          t.length === 2 &&
          t.every((part) => typeof part === "string" && part.length <= LIMITS.inputChars),
      )
      .slice(0, LIMITS.tests)
      .map(([input, expected]) => ({ input, expected }));
  } catch {
    return [];
  }
}
