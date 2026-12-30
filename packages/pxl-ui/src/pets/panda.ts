// Shared core definitions for Bo — PXL's secret ICPC 2018 World Finals Beijing panda friend.

import type { VerdictKind } from "./pet-toys";

export type PandaPose =
  | "sit"
  | "happy"
  | "play"
  | "walk1"
  | "walk2"
  | "sleep"
  | "1st_solve"
  | "eat_bamboo"
  | "coding"
  | "gold_medal"
  | "celebrate"
  | "tired_2am"
  | "duck_debug";

export const BO_PROFILE = {
  id: "bo",
  name: "Bo",
  tagline: "ICPC 2018 Beijing · Secret friend",
  accent: "#1f2433",
} as const;

export const BO_GLASSES_LINES: readonly string[] = [
  "Adjusting lenses… yep, that looks like an O(N log N) bottleneck.",
  "My round glasses give me +10 perception for off-by-one errors.",
  "Adjusting glasses… did you check `<` vs `<=` on that binary search?",
];

export const BO_BAMBOO_LINES: readonly string[] = [
  "Peking University & CYSC memories! Bo munches the fresh bamboo happily — affection boosted!",
  "Fresh bamboo! Bo's Beijing 2018 nostalgia meter just hit 100%.",
];

export const BO_SECRET_UNLOCK_LINE =
  "Beijing 2018 World Finals mode unlocked! Time complexity reduced by O(1) moral support.";

export const BO_VERDICT_LINES: Record<VerdictKind, readonly string[]> = {
  AC: [
    "ACCEPTED! First-to-solve energy right there!",
    "Clean AC. Even the Beijing 2018 judges would frame that solution.",
  ],
  WA: [
    "Wrong Answer on test 2? Let's check edge cases: N = 1, empty arrays, and negative numbers.",
    "WA happens to World Finalists too. Print your intermediate state on a tiny counterexample.",
  ],
  TLE: [
    "TLE! Did you forget `ios::sync_with_stdio(false)` or leave an O(N²) loop inside?",
    "Time Limit Exceeded — check your constraints and count inner-loop operations at max N.",
  ],
  RE: [
    "Runtime Error — check array bounds and division by zero. I'll guard the stack while you look.",
    "RE alert! Watch for empty `.back()` / `.top()` calls and 1-based vs 0-based indexing.",
  ],
};

export const BO_SECRET_QUERY_RE = /\b(bo|panda|beijing|icpc\s*2018|world\s*finals)\b/i;

/** Returns true when a search query or chat message secretly invokes Bo. */
export function matchesBoSecretQuery(input: string): boolean {
  return BO_SECRET_QUERY_RE.test(input.trim());
}

/** Current hour (0-23) and minute (0-59) in Asia/Amman time. */
export function ammanClock(now = new Date()): { hour: number; minute: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Amman",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return { hour, minute };
  } catch {
    const utc3 = new Date(now.getTime() + 3 * 60 * 60 * 1000);
    return { hour: utc3.getUTCHours(), minute: utc3.getUTCMinutes() };
  }
}

export function pickBoVerdictLine(verdict: VerdictKind, rand = Math.random): string {
  const lines = BO_VERDICT_LINES[verdict];
  return lines[Math.floor(rand() * lines.length) % lines.length] ?? lines[0];
}
