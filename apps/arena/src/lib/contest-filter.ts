// Configurable rules for hiding noisy contests (long practice/marathon rounds,
// unrated rounds, Kotlin Heroes, etc.) from /contests, /live, the calendar feed,
// duels and Discord reminders. Pure, so it can be unit-tested and imported on the client.

export type ContestFilterConfig = {
  /** Hide contests strictly longer than this many hours (null = no duration limit). */
  maxDurationHours: number | null;
  /** Case-insensitive title substrings to hide (e.g. "unrated", "kotlin"). */
  ignorePatterns: string[];
  /** Contest keys explicitly shown despite matching the rules (e.g. "cf:2100", "ac:abc400"). */
  allowedIds: string[];
};

export const MAX_DURATION_HOURS_MIN = 0.25;
export const MAX_DURATION_HOURS_MAX = 168;
export const MAX_IGNORE_PATTERNS = 50;
export const MAX_PATTERN_LENGTH = 100;
export const MAX_ALLOWED_IDS = 100;

export const CONTEST_KEY_RE = /^(cf:\d+|ac:[A-Za-z0-9_-]{1,80})$/;

export const DEFAULT_CONTEST_FILTER: ContestFilterConfig = {
  maxDurationHours: 4,
  ignorePatterns: ["kotlin", "unrated", "mirror", "testing", "april fools", "practice"],
  allowedIds: [],
};

/** Clean a list of title patterns: trim, drop empties, cap length & count, dedupe case-insensitively. */
export function cleanPatterns(list: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const p = raw.trim().slice(0, MAX_PATTERN_LENGTH);
    if (!p) continue;
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= MAX_IGNORE_PATTERNS) break;
  }
  return out;
}

/** Clean a list of contest override keys ("cf:<id>" or "ac:<id>"). */
export function cleanAllowedIds(list: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const k = raw.trim();
    if (!CONTEST_KEY_RE.test(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= MAX_ALLOWED_IDS) break;
  }
  return out;
}

/** Parse one-pattern-per-line textarea input into a clean pattern list. */
export function parsePatternsText(text: string): string[] {
  return cleanPatterns(text.split(/\r?\n/));
}

/** Normalize persisted JSON into a valid ContestFilterConfig (falling back to defaults on invalid input). */
export function normalizeContestFilter(raw: unknown): ContestFilterConfig {
  if (!raw || typeof raw !== "object") {
    return {
      maxDurationHours: DEFAULT_CONTEST_FILTER.maxDurationHours,
      ignorePatterns: [...DEFAULT_CONTEST_FILTER.ignorePatterns],
      allowedIds: [],
    };
  }
  const obj = raw as Record<string, unknown>;

  let maxDurationHours: number | null = DEFAULT_CONTEST_FILTER.maxDurationHours;
  if (obj.maxDurationHours === null || obj.maxDurationHours === "" || obj.maxDurationHours === 0) {
    maxDurationHours = null;
  } else if (typeof obj.maxDurationHours === "number" && Number.isFinite(obj.maxDurationHours) && obj.maxDurationHours > 0) {
    const clamped = Math.min(MAX_DURATION_HOURS_MAX, Math.max(MAX_DURATION_HOURS_MIN, obj.maxDurationHours));
    maxDurationHours = Math.round(clamped * 100) / 100;
  }

  const ignorePatterns = Array.isArray(obj.ignorePatterns)
    ? cleanPatterns(obj.ignorePatterns.filter((x): x is string => typeof x === "string"))
    : [...DEFAULT_CONTEST_FILTER.ignorePatterns];

  const allowedIds = Array.isArray(obj.allowedIds)
    ? cleanAllowedIds(obj.allowedIds.filter((x): x is string => typeof x === "string"))
    : [];

  return { maxDurationHours, ignorePatterns, allowedIds };
}

/** Why a contest is hidden under `filter`, or null if it should be shown. */
export function contestHideReason(contest: { key?: string; name: string; durationSec: number }, filter: ContestFilterConfig): string | null {
  if (contest.key && filter.allowedIds?.includes(contest.key)) return null;
  if (filter.maxDurationHours != null && filter.maxDurationHours > 0 && contest.durationSec > Math.round(filter.maxDurationHours * 3600)) {
    return `longer than ${filter.maxDurationHours}h`;
  }
  const lower = contest.name.toLowerCase();
  for (const p of filter.ignorePatterns ?? []) {
    if (p && lower.includes(p.toLowerCase())) {
      return `matches "${p}"`;
    }
  }
  return null;
}

/** True when a contest matches the configured duration or title-pattern blocklist (and isn't overridden). */
export function isContestHidden(contest: { key?: string; name: string; durationSec: number }, filter: ContestFilterConfig): boolean {
  return contestHideReason(contest, filter) !== null;
}
