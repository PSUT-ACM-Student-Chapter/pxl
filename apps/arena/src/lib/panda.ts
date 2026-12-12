// Bo — PXL's secret, unannounced ICPC 2018 World Finals Beijing panda friend.
// Never listed in the Cat Shop, Help, or Settings crew. Pure data, dialogue
// pools, verdict reactions, and secret trigger helpers shared across Arena.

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

export interface BoMessage {
  id: string;
  kind?: "tip" | "praise" | "joke";
  text: string;
  /** Optional path prefixes where this message is extra fitting. */
  paths?: readonly string[];
  /** True for late-night / 20:18 Amman-time specials. */
  night?: boolean;
}

export const PANDA_SUMMON_EVENT = "pxl:bo-summon";

export const BO_PROFILE = {
  id: "bo",
  name: "Bo",
  tagline: "ICPC 2018 Beijing · Secret friend",
  accent: "#1f2433",
} as const;

export const BO_PET_LINES: readonly string[] = [
  "Bo adjusts his Beijing World Finals collar and nods approvingly.",
  "Bo gives you a quiet panda fist-bump. +1 World Finals energy.",
  "Bo pats his Great Wall shirt proudly. Keep solving!",
  "Bo blinks behind his round glasses. Clean logic detected.",
];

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

export const BO_ARENA_LINES: readonly BoMessage[] = [
  // ── Tips ──────────────────────────────────────────────────────────────────
  {
    id: "bo-tip-bs",
    kind: "tip",
    text: "When in doubt, binary search the answer — or feed me bamboo.",
  },
  {
    id: "bo-tip-ll",
    kind: "tip",
    text: "Did you use `int` where `long long` was needed? Be honest.",
  },
  {
    id: "bo-tip-graph",
    kind: "tip",
    text: "Draw the graph on paper first. My paws aren't great with pointers, so don't make yours dangle.",
  },
  {
    id: "bo-beijing-2",
    kind: "tip",
    text: "From Beijing to Amman: read the statement twice, check n = 1, and trust your proof.",
  },
  // ── Jokes & Trivia ────────────────────────────────────────────────────────
  {
    id: "bo-joke-semicolon",
    kind: "joke",
    text: "Fun fact: I flew all the way from the 2018 World Finals in Beijing just to watch you forget a semicolon.",
  },
  {
    id: "bo-joke-glasses",
    kind: "joke",
    text: "My round glasses give me +10 perception for off-by-one errors.",
  },
  {
    id: "bo-joke-greedy",
    kind: "joke",
    text: "If your greedy algorithm works on sample cases, it's probably wrong. Prove it!",
  },
  // ── Praise & Lore ─────────────────────────────────────────────────────────
  {
    id: "bo-beijing-1",
    kind: "praise",
    text: "Bo wandered in wearing his ICPC 2018 Beijing World Finals shirt. No announcement — just quiet moral support.",
  },
  {
    id: "bo-beijing-3",
    kind: "praise",
    text: "Bo isn't in the shop and isn't in the docs. Consider this a rare World Finals buff.",
  },
  // ── Contest & ICPC pages ──────────────────────────────────────────────────
  {
    id: "bo-contest-1",
    kind: "tip",
    text: "Contest nerves? Bo survived the Beijing World Finals floor — breathe, pick the easiest problem, and get on the board.",
    paths: ["/icpc", "/live", "/tournaments", "/contests"],
  },
  {
    id: "bo-contest-2",
    kind: "praise",
    text: "Bo is quietly cheering from the corner of the scoreboard. One balloon at a time!",
    paths: ["/icpc", "/live", "/tournaments", "/contests"],
  },
  // ── Late-Night Grinder (00:00 - 04:00) & 20:18 ────────────────────────────
  {
    id: "bo-night-1",
    kind: "tip",
    text: "It's past midnight. Even in Beijing time, you should check your base cases before sleeping.",
    night: true,
  },
  {
    id: "bo-night-2",
    kind: "tip",
    text: "Hydrate and check for `long long` overflow before you submit at 2 AM.",
    night: true,
  },
  {
    id: "bo-2018",
    kind: "praise",
    text: "20:18 Amman time — Bo's favorite minute of the day. Peking University & CYSC memories!",
    night: true,
  },
];

const CONTEST_PATH_PREFIXES = ["/icpc", "/live", "/tournaments", "/contests"] as const;

const BO_SECRET_QUERY_RE = /\b(bo|panda|beijing|icpc\s*2018|world\s*finals)\b/i;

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

/**
 * Probability that an unannounced roaming cameo is Bo instead of a cat.
 * Disabled on /contest-mode (0). Base ~2.5%, boosted on ICPC/contest pages (8%), late night (6%), and 20:18 Amman time (35%).
 */
export function boCameoChance(pathname: string, now = new Date()): number {
  if (pathname.startsWith("/contest-mode")) return 0;
  let chance = 0.025;
  if (CONTEST_PATH_PREFIXES.some((p) => pathname.startsWith(p))) {
    chance = Math.max(chance, 0.08);
  }
  const { hour, minute } = ammanClock(now);
  if (hour === 20 && minute === 18) {
    chance = Math.max(chance, 0.35);
  } else if (hour < 5) {
    chance = Math.max(chance, 0.06);
  }
  return chance;
}

/** Pick a fitting unannounced line for Bo, avoiding repeats. */
export function pickBoArenaLine(
  pathname: string,
  now = new Date(),
  excludeId?: string,
  rand = Math.random,
): BoMessage {
  const { hour, minute } = ammanClock(now);
  if (hour === 20 && minute === 18 && excludeId !== "bo-2018") {
    const special = BO_ARENA_LINES.find((m) => m.id === "bo-2018");
    if (special) return special;
  }

  const contestMatch = BO_ARENA_LINES.filter((m) => m.paths?.some((p) => pathname.startsWith(p)));
  const nightMatch = hour < 5 ? BO_ARENA_LINES.filter((m) => m.night && m.id !== "bo-2018") : [];
  const general = BO_ARENA_LINES.filter((m) => !m.paths && !m.night);

  let pool: readonly BoMessage[] = general;
  if (contestMatch.length > 0 && rand() < 0.6) pool = contestMatch;
  else if (nightMatch.length > 0 && rand() < 0.5) pool = nightMatch;

  const filtered = excludeId ? pool.filter((m) => m.id !== excludeId) : pool;
  const fallback = excludeId ? BO_ARENA_LINES.filter((m) => m.id !== excludeId) : BO_ARENA_LINES;
  const chosen = filtered.length > 0 ? filtered : fallback.length > 0 ? fallback : BO_ARENA_LINES;
  return chosen[Math.floor(rand() * chosen.length) % chosen.length] ?? BO_ARENA_LINES[0];
}

export function pickBoVerdictLine(verdict: VerdictKind, rand = Math.random): string {
  const lines = BO_VERDICT_LINES[verdict];
  return lines[Math.floor(rand() * lines.length) % lines.length] ?? lines[0];
}
