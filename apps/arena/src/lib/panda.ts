// Bo — PXL's secret, unannounced ICPC 2018 World Finals Beijing panda friend.
// Re-exports shared profile/verdict helpers from `@pxl/ui/pets/panda` and keeps
// Arena-specific dialogue pools and cameo rules local.

import { ammanClock } from "@pxl/ui/pets/panda";

export {
  ammanClock,
  BO_BAMBOO_LINES,
  BO_GLASSES_LINES,
  BO_PROFILE,
  BO_SECRET_UNLOCK_LINE,
  BO_VERDICT_LINES,
  matchesBoSecretQuery,
  pickBoVerdictLine,
  type PandaPose,
} from "@pxl/ui/pets/panda";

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

export const BO_PET_LINES: readonly string[] = [
  "Bo adjusts his Beijing World Finals collar and nods approvingly.",
  "Bo gives you a quiet panda fist-bump. +1 World Finals energy.",
  "Bo pats his Great Wall shirt proudly. Keep solving!",
  "Bo blinks behind his round glasses. Clean logic detected.",
];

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
