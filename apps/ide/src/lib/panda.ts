// Bo — PXL's secret, unannounced ICPC 2018 World Finals Beijing panda friend
// for PXL IDE. Never listed in the rubber-duck buddy tabs or Settings crew.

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

export const BO_DUCK_PROFILE = {
  id: "bo" as const,
  name: "Bo",
  role: "ICPC 2018 Beijing Guest 🐼",
  accent: "#1f2433",
  greeting:
    "Bo quietly pulled up a chair in his ICPC 2018 Beijing World Finals shirt. Walk me through your idea — no rush, just clean logic.",
  squeakLine: "Bo adjusts his round glasses and nods calmly.",
  celebration: "ACCEPTED! First-to-solve energy right there! Bo raises a Beijing World Finals balloon for you!",
};

export const BO_PET_LINES: readonly string[] = [
  "Bo adjusts his Beijing World Finals collar and nods approvingly.",
  "Bo gives you a quiet panda fist-bump. +1 World Finals energy.",
  "Bo pats his Great Wall shirt proudly. Clean code!",
  "Bo blinks behind his round glasses. Ready for the next test case.",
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

export const BO_IDE_LINES: readonly { id: string; text: string; night?: boolean }[] = [
  {
    id: "bo-ide-1",
    text: "When in doubt, binary search the answer — or feed me bamboo.",
  },
  {
    id: "bo-ide-2",
    text: "Did you use `int` where `long long` was needed? Be honest.",
  },
  {
    id: "bo-ide-3",
    text: "Draw the graph on paper first. My paws aren't great with pointers, so don't make yours dangle.",
  },
  {
    id: "bo-ide-4",
    text: "Fun fact: I flew all the way from the 2018 World Finals in Beijing just to watch you forget a semicolon.",
  },
  {
    id: "bo-ide-5",
    text: "My round glasses give me +10 perception for off-by-one errors.",
  },
  {
    id: "bo-ide-6",
    text: "If your greedy algorithm works on sample cases, it's probably wrong. Prove it!",
  },
  {
    id: "bo-ide-night-1",
    text: "It's past midnight. Even in Beijing time, you should check your base cases before sleeping.",
    night: true,
  },
  {
    id: "bo-ide-night-2",
    text: "Hydrate and check for `long long` overflow before you submit at 2 AM.",
    night: true,
  },
  {
    id: "bo-ide-2018",
    text: "20:18 Amman time — Bo's favorite minute of the day. Peking University & CYSC memories!",
    night: true,
  },
];

export const BO_RUN_SUCCESS_LINES: readonly { sound: string; text: string }[] = [
  { sound: "ACCEPTED!", text: "ACCEPTED! First-to-solve energy right there! Bo raises a Beijing 2018 balloon!" },
  { sound: "BEIJING!", text: "Clean AC. Even the Beijing 2018 judges would frame that solution." },
  { sound: "GREAT WALL!", text: "Solid as the Great Wall! Bo approves of that clean execution." },
];

const BO_SECRET_QUERY_RE = /\b(bo|panda|beijing|icpc\s*2018|world\s*finals)\b/i;
const BO_RUN_TRIGGER_RE = /\b(beijing|world\s*finals|icpc\s*2018)\b/i;

/** Returns true when a rubber-duck message secretly invokes Bo. */
export function matchesBoSecretQuery(input: string): boolean {
  return BO_SECRET_QUERY_RE.test(input.trim());
}

/** Returns true when run code or stdout secretly summons Bo on a clean run. */
export function matchesBoRunTrigger(code: string, stdout: string): boolean {
  return BO_RUN_TRIGGER_RE.test(code) || BO_RUN_TRIGGER_RE.test(stdout);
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

/** Probability that an unannounced IDE sidebar/walk cameo is Bo instead of a cat. */
export function boIdeCameoChance(now = new Date()): number {
  const { hour, minute } = ammanClock(now);
  if (hour === 20 && minute === 18) return 0.35;
  if (hour < 5) return 0.06;
  return 0.025;
}

export function pickBoIdeLine(now = new Date(), excludeId?: string, rand = Math.random) {
  const { hour, minute } = ammanClock(now);
  if (hour === 20 && minute === 18 && excludeId !== "bo-ide-2018") {
    return BO_IDE_LINES.find((l) => l.id === "bo-ide-2018") ?? BO_IDE_LINES[0];
  }
  const nightPool = hour < 5 ? BO_IDE_LINES.filter((l) => l.night && l.id !== "bo-ide-2018") : [];
  const generalPool = BO_IDE_LINES.filter((l) => !l.night);
  const base = nightPool.length > 0 && rand() < 0.5 ? nightPool : generalPool;
  const filtered = excludeId ? base.filter((l) => l.id !== excludeId) : base;
  const chosen = filtered.length > 0 ? filtered : BO_IDE_LINES;
  return chosen[Math.floor(rand() * chosen.length) % chosen.length] ?? BO_IDE_LINES[0];
}

export function pickBoVerdictLine(verdict: VerdictKind, rand = Math.random): string {
  const lines = BO_VERDICT_LINES[verdict];
  return lines[Math.floor(rand() * lines.length) % lines.length] ?? lines[0];
}

const BO_DUCK_REPLIES: readonly string[] = [
  "Bo listens calmly: state your invariant in one sentence — where is the first line that could break it?",
  "From the Beijing 2018 playbook: try a hand-crafted counterexample with n = 1, n = 2, and all-equal elements.",
  "Bo taps his Great Wall shirt: check 64-bit long long overflows, 0- vs 1-based indices, and resetting state per test case.",
  "If you had to explain this function to a teammate in 30 seconds at a World Finals desk, which line would you double-check first?",
];

export function replyAsBo(input: string, turn: number, lastReply?: string): string {
  const clean = input.trim();
  if (!clean) return BO_DUCK_PROFILE.greeting;
  if (/\b(tle|time\s*limit|slow|loop)\b/i.test(clean)) {
    return "Bo checks the clock: count operations at max N. Any hidden O(N²) loop, heavy copy, or un-tied cin/cout?";
  }
  if (/\b(overflow|int|long|mod|ll)\b/i.test(clean)) {
    return "Bo nods: check every intermediate product and prefix sum — cast to 64-bit long long before multiplying, and normalize negative mods.";
  }
  if (/\b(rte|crash|segfault|bounds|index|null|stack)\b/i.test(clean)) {
    return "Bo points at your indices: check i = 0, i = n - 1, empty containers before .back()/.top(), and recursion depth.";
  }
  let idx = turn % BO_DUCK_REPLIES.length;
  if (BO_DUCK_REPLIES[idx] === lastReply) idx = (idx + 1) % BO_DUCK_REPLIES.length;
  return BO_DUCK_REPLIES[idx];
}
