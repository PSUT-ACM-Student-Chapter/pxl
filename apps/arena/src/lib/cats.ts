// PXL's three cat best friends: Luna (orange cat), Whiskers (white kitty), and
// Socks (black cat with white paws). Pure data, tips/praises/jokes selection,
// and funny opt-out prompts shared by the roaming companion and Settings/Help cards.

export type CatId = "luna" | "whiskers" | "socks" | "mocha" | "nova";
export type CatPose = "sit" | "walk1" | "walk2" | "sleep" | "happy" | "play";
export type CatMessageKind = "tip" | "praise" | "joke" | "outfit" | "theme";
export type CatOutfit = "shades" | "crown" | "beanie" | "bowtie" | "scarf" | "halo" | "cape" | "headphones";
export type CatToyKind = "yarn" | "laser" | "mouse" | "box" | "fish";

export interface ArenaPlayActivity {
  toy: CatToyKind;
  friend?: CatId;
  caption: string;
}

export interface CatProfile {
  id: CatId;
  name: string;
  tagline: string;
  description: string;
  /** True for ultra-rare legendary cats unlocked in the Cat Shop. */
  rare?: boolean;
  /** Pill / badge accent color (works on light and dark retro panels). */
  accent: string;
  /** Pixel-art palette for CatSprite. */
  palette: {
    outline: string;
    fur: string;
    shade: string;
    belly: string;
    paws: string;
    inner: string;
    blush: string;
    eyes: string;
    shine: string;
  };
}

export interface CatTip {
  id: string;
  cat: CatId;
  kind: CatMessageKind;
  text: string;
  /** Optional path prefixes where this message is extra relevant (e.g. "/daily"). */
  paths?: readonly string[];
  href?: string;
  hrefLabel?: string;
}

export interface DisablePrompt {
  title: string;
  body: string;
  keepLabel: string;
  confirmLabel: string;
}

export type SelectedPetPreference = "auto" | CatId;

export const CATS_DISABLED_KEY = "pxl-cats-disabled";
export const CATS_PREF_EVENT = "pxl:cats-pref";
export const CATS_SELECTED_KEY = "pxl-pet-selected";
export const CATS_SELECTED_EVENT = "pxl:pet-selected";
export const CATS_SUMMON_EVENT = "pxl:cats-summon";
export const CATS_WARDROBE_KEY = "pxl-cats-wardrobe";
export const CATS_WARDROBE_EVENT = "pxl:cats-wardrobe";

/** 90 seconds of inactivity triggers a quiet pet stroll. */
export const IDLE_TRIGGER_MS = 90_000;
/** Calm random pass-by interval bounds (ms) so pets feel cozy, not noisy. */
export const RANDOM_MIN_MS = 240_000;
export const RANDOM_MAX_MS = 360_000;
/** Initial pass-by delay so first page load stays calm. */
export const INITIAL_RANDOM_MIN_MS = 90_000;
export const INITIAL_RANDOM_MAX_MS = 140_000;

/** Starter cat crew available to every member from day one. */
export const CAT_IDS: readonly CatId[] = ["luna", "whiskers", "socks"];
/** Ultra-rare legendary cats unlocked in the Cat Shop with GP. */
export const RARE_CAT_IDS: readonly CatId[] = ["mocha", "nova"];
/** All 5 PXL cats (3 starters + 2 legendary). */
export const ALL_CAT_IDS: readonly CatId[] = ["luna", "whiskers", "socks", "mocha", "nova"];

export function isCatId(v: unknown): v is CatId {
  return typeof v === "string" && (ALL_CAT_IDS as readonly string[]).includes(v);
}

export const MESSAGE_KIND_META: Record<CatMessageKind, { label: string; icon: string }> = {
  tip: { label: "TIP", icon: "💡" },
  praise: { label: "PRAISE", icon: "✨" },
  joke: { label: "JOKE", icon: "😸" },
  outfit: { label: "DRIP", icon: "😎" },
  theme: { label: "THEME", icon: "🎨" },
};

/** Starter outfits included free for every cat. */
export const CAT_OUTFIT_IDS: readonly CatOutfit[] = ["shades", "crown", "beanie", "bowtie", "scarf"];
/** Premium outfits unlocked in the Cat Shop with GP. */
export const SHOP_OUTFIT_IDS: readonly CatOutfit[] = ["halo", "cape", "headphones"];
export const ALL_OUTFIT_IDS: readonly CatOutfit[] = [...CAT_OUTFIT_IDS, ...SHOP_OUTFIT_IDS];

export function isCatOutfit(v: unknown): v is CatOutfit {
  return typeof v === "string" && (ALL_OUTFIT_IDS as readonly string[]).includes(v);
}

export const CAT_OUTFITS: Record<CatOutfit, { label: string; icon: string; boast: (name: string) => string }> = {
  shades: {
    label: "COOL SHADES",
    icon: "😎",
    boast: (n) => `${n} put on 8-bit pixel shades. +50 coolness, O(1) swagger.`,
  },
  crown: {
    label: "TINY CROWN",
    icon: "👑",
    boast: (n) => `All hail ${n}, Supreme Monarch of the Arena!`,
  },
  beanie: {
    label: "COZY BEANIE",
    icon: "🧶",
    boast: (n) => `${n} put on a cozy pom-pom beanie! Peak comfy coding energy.`,
  },
  bowtie: {
    label: "BOWTIE",
    icon: "🎀",
    boast: (n) => `${n} dressed up in a dapper red bowtie just for your coding session.`,
  },
  scarf: {
    label: "ACM SCARF",
    icon: "🧣",
    boast: (n) => `${n} is repping the cozy PSUT ACM blue scarf today. Pure chapter pride!`,
  },
  halo: {
    label: "PIXEL HALO",
    icon: "😇",
    boast: (n) => `${n} unlocked a glowing pixel halo! Zero WA sins committed today.`,
  },
  cape: {
    label: "HERO CAPE",
    icon: "🦸",
    boast: (n) => `${n} is soaring in a crimson Hero Cape! Ready to rescue your rating!`,
  },
  headphones: {
    label: "LO-FI PHONES",
    icon: "🎧",
    boast: (n) => `${n} put on lo-fi coding headphones. Pure focus beats for AC streaks.`,
  },
};

export const CATS: Record<CatId, CatProfile> = {
  luna: {
    id: "luna",
    name: "Luna",
    tagline: "Orange tabby · Daily hype",
    description: "PXL's energetic orange bestie. Loves streaks, duels, and yelling 'one more problem!'",
    accent: "#e67e22",
    palette: {
      outline: "#13162b",
      fur: "#f79d42",
      shade: "#d46a1c",
      belly: "#ffebd0",
      paws: "#ffebd0",
      inner: "#ff9eb5",
      blush: "#ff88a4",
      eyes: "#1d5c38",
      shine: "#ffffff",
    },
  },
  whiskers: {
    id: "whiskers",
    name: "Whiskers",
    tagline: "White kitty · Shortcuts & tricks",
    description: "Fluffy snowy-white scholar. Always peeking at your shortcuts, training tracks, and upsolves.",
    accent: "#4b7bec",
    palette: {
      outline: "#13162b",
      fur: "#ffffff",
      shade: "#d5dfed",
      belly: "#f3f6fb",
      paws: "#f3f6fb",
      inner: "#ffa6bc",
      blush: "#ff94b0",
      eyes: "#2a8cd4",
      shine: "#ffffff",
    },
  },
  socks: {
    id: "socks",
    name: "Socks",
    tagline: "Black cat with white paws · Chill vibes",
    description: "Sleek tuxedo-pawed night owl. Keeps you company when idle and guards hidden Arena secrets.",
    accent: "#5b4b9a",
    palette: {
      outline: "#13162b",
      fur: "#252940",
      shade: "#3f4566",
      belly: "#ffffff",
      paws: "#ffffff",
      inner: "#f59eb3",
      blush: "#ff8fa8",
      eyes: "#e6a800",
      shine: "#ffffff",
    },
  },
  mocha: {
    id: "mocha",
    name: "Mocha",
    tagline: "Legendary Fluffy Tabby · Cozy queen",
    description: "Ultra-rare fluffy brown tabby with dark espresso stripes, big golden eyes, and a snow-white muzzle.",
    rare: true,
    accent: "#7c5838",
    palette: {
      outline: "#13162b",
      fur: "#8b735b",
      shade: "#47382b",
      belly: "#f9f7f4",
      paws: "#f9f7f4",
      inner: "#d9a0a0",
      blush: "#e89ca8",
      eyes: "#9ea832",
      shine: "#ffffff",
    },
  },
  nova: {
    id: "nova",
    name: "Nova",
    tagline: "Mythic Galaxy Cat · Cosmic AC sage",
    description: "Ultra-rare stardust kitty born in a binary nebula. Only appears to dedicated Arena champions.",
    rare: true,
    accent: "#7c5cff",
    palette: {
      outline: "#13162b",
      fur: "#2d225a",
      shade: "#6c5ce7",
      belly: "#c8b6ff",
      paws: "#7ef9ff",
      inner: "#ff85c0",
      blush: "#ff70b8",
      eyes: "#ffd24d",
      shine: "#ffffff",
    },
  },
};

export const PET_LINES: Record<CatId, readonly string[]> = {
  luna: [
    "Purrrr! Okay, now go crush one more problem!",
    "Mrrp! Ear scritches accepted. +10 moral support!",
    "Luna does a happy little orange-cat wiggle!",
  ],
  whiskers: [
    "Purr… optimal petting complexity: O(1) joy.",
    "Mew! Whiskers approves of your gentle clicks.",
    "Whiskers blinks slowly at you. That means AC energy.",
  ],
  socks: [
    "Socks shows off his pristine white paws. Very distinguished.",
    "Purrrr… Socks is now officially supervising your session.",
    "Mrrrow. Socks nods calmly from the shadows.",
  ],
  mocha: [
    "Mrrp~ Mocha rests her fluffy chin on your desk and purrs!",
    "Purrrr… Mocha's big golden eyes approve of your clean code.",
    "Mocha twitches her snow-white whiskers — +99% cozy luck!",
  ],
  nova: [
    "Nova purrs in cosmic O(log N) starlight!",
    "Sparkle-mew! Nova's stardust paws leave tiny golden pixels.",
    "Nova gazes into the nebula… and sees a green AC in your future!",
  ],
};

export const DISABLE_CATS_PROMPTS: readonly DisablePrompt[] = [
  {
    title: "BANISH THE CATS?",
    body: "Luna just knocked your semicolons off the desk in protest. Whiskers is staring at you with giant pixel eyes, and Socks already packed a tiny cardboard box. Still sure?",
    keepLabel: "Keep the cats 🐾",
    confirmLabel: "Yes, I'm heartless",
  },
  {
    title: "EVICT THREE GOOD KITTIES?",
    body: "Are you really firing three unpaid emotional-support engineers? Luna will go back to sleeping on PXL's keyboard and typing ';;;;;;' into your code.",
    keepLabel: "Let them stay 🐾",
    confirmLabel: "Shoo them away",
  },
  {
    title: "CLOSE THE CAT DOOR?",
    body: "Whiskers just learned binary search to impress you, and Socks brought you a freshly caught edge-case bug. Send them back to the cat lounge anyway?",
    keepLabel: "Keep them around 🐾",
    confirmLabel: "Close the cat door",
  },
  {
    title: "WAIT — THINK OF THE PAWS!",
    body: "Socks spent 20 minutes washing his white socks just to walk across your screen. Turning them off will result in three dramatic sighs from behind PXL's monitor.",
    keepLabel: "Stay & Keep Coding 🐾",
    confirmLabel: "Send to Nap",
  },
  {
    title: "WHO WILL JUDGE YOUR VARIABLE NAMES?",
    body: "Wait—who is going to judge your variable names if I leave? Are you sure? I was just about to find that missing semicolon.",
    keepLabel: "Stay & Keep Coding 🐾",
    confirmLabel: "Send to Nap",
  },
  {
    title: "FINE… BACK TO THE CARDBOARD BOX",
    body: "Fine, I'll go sleep in the cardboard box... call me if you hit a segfault.",
    keepLabel: "Stay & Keep Coding 🐾",
    confirmLabel: "Send to Nap",
  },
  {
    title: "STATISTICALLY RISKY MOVE",
    body: "Statistically, debugging speed drops 42% without emotional support kitties. Leaving already? Who's going to cheer when you finally pass that DP problem?",
    keepLabel: "Stay & Keep Coding 🐾",
    confirmLabel: "Send to Nap",
  },
];

export const ARENA_CAT_TIPS: readonly CatTip[] = [
  // ── Luna: hype tips, warm praises & silly jokes ──────────────────────────
  {
    id: "luna-daily",
    cat: "luna",
    kind: "tip",
    text: "Four fresh Daily Gud problems drop every day. Even one warm-up keeps your streak blazing!",
    paths: ["/", "/daily"],
    href: "/daily",
    hrefLabel: "DAILY GUD ▶",
  },
  {
    id: "luna-gitgud",
    cat: "luna",
    kind: "tip",
    text: "Feeling stuck on what to practice? Roll a Git Gud quest right at your rating sweet spot!",
    paths: ["/", "/gitgud"],
    href: "/gitgud",
    hrefLabel: "ROLL GITGUD ▶",
  },
  {
    id: "luna-duels",
    cat: "luna",
    kind: "tip",
    text: "Everything's spicier with a rival — challenge a friend to a 1v1 duel with real CPC scoring!",
    paths: ["/", "/duels", "/leaderboard"],
    href: "/duels",
    hrefLabel: "START A DUEL ▶",
  },
  {
    id: "luna-hiit",
    cat: "luna",
    kind: "tip",
    text: "HIIT is a question a day with hints and next-day editorials. Great way to build consistency!",
    paths: ["/", "/hiit"],
    href: "/hiit",
    hrefLabel: "OPEN HIIT ▶",
  },
  {
    id: "luna-push-alerts",
    cat: "luna",
    kind: "tip",
    text: "Turn on Mobile & Browser Push so I can pounce on your phone the second a duel or round drops — even when the tab is closed!",
    paths: ["/me", "/notifications"],
    href: "/me#notifications",
    hrefLabel: "PUSH SETTINGS ▶",
  },
  {
    id: "luna-praise-1",
    cat: "luna",
    kind: "praise",
    text: "You showing up to practice today? Absolute legend behavior. Luna is 100% cheering for you!",
  },
  {
    id: "luna-praise-2",
    cat: "luna",
    kind: "praise",
    text: "Your problem-solving brain is literally glowing right now. That next green AC is already yours!",
  },
  {
    id: "luna-joke-1",
    cat: "luna",
    kind: "joke",
    text: "Why did the orange cat get TLE? Too busy chasing its own tail in an O(n²) loop!",
  },
  {
    id: "luna-joke-2",
    cat: "luna",
    kind: "joke",
    text: "What's a cat's favorite data structure? A purr-iority queue! (Luna is very proud of that one.)",
  },
  {
    id: "luna-joke-3",
    cat: "luna",
    kind: "joke",
    text: "I walked across your keyboard and fixed a regex. You're welcome.",
  },
  {
    id: "luna-joke-4",
    cat: "luna",
    kind: "joke",
    text: "It compiles! Ship it before I knock it off the desk.",
  },
  {
    id: "luna-tip-overflow",
    cat: "luna",
    kind: "tip",
    text: "Have you checked integer overflow on that accumulator? Off-by-one errors love hiding in `<` vs `<=`.",
  },

  // ── Whiskers: shortcuts/tips, thoughtful praises & nerdy jokes ───────────
  {
    id: "whiskers-cmdk",
    cat: "whiskers",
    kind: "tip",
    text: "Press Ctrl+K (or ⌘+K) anywhere in the Arena to jump straight to any page or player.",
  },
  {
    id: "whiskers-upsolve",
    cat: "whiskers",
    kind: "tip",
    text: "The fastest rating gains come from upsolving the first problem you missed in your last contest.",
    paths: ["/", "/upsolve", "/contests"],
    href: "/upsolve",
    hrefLabel: "UPSOLVE ▶",
  },
  {
    id: "whiskers-training",
    cat: "whiskers",
    kind: "tip",
    text: "All PSUT ACM training lectures, slides, and curated problem sheets live in one place.",
    paths: ["/", "/training"],
    href: "/training",
    hrefLabel: "TRAINING ▶",
  },
  {
    id: "whiskers-tours",
    cat: "whiskers",
    kind: "tip",
    text: "Want a guided walkthrough of any Arena corner? PXL's interactive tours are waiting in Help.",
    paths: ["/", "/help"],
    href: "/help",
    hrefLabel: "OPEN HELP ▶",
  },
  {
    id: "whiskers-inbox",
    cat: "whiskers",
    kind: "tip",
    text: "Need your full alert history? Jump straight to your Inbox from the 🔔 bell or Settings, and toggle Simple/Advanced notification controls anytime.",
    paths: ["/me"],
    href: "/notifications",
    hrefLabel: "OPEN INBOX ▶",
  },
  {
    id: "whiskers-api-key",
    cat: "whiskers",
    kind: "tip",
    text: "Solving ACM sheets in private Codeforces groups? Add a read-only CF API key in Settings so every single solve counts!",
    paths: ["/me"],
  },
  {
    id: "whiskers-notif-filter",
    cat: "whiskers",
    kind: "tip",
    text: "Use the Unread and Category filters above to slice through your inbox fast, or hop to Settings to tune which alerts reach you.",
    paths: ["/notifications"],
    href: "/me#notifications",
    hrefLabel: "ALERT SETTINGS ▶",
  },
  {
    id: "whiskers-praise-1",
    cat: "whiskers",
    kind: "praise",
    text: "Whiskers ran the math: every problem you wrestle with levels up your intuition. You're doing great!",
  },
  {
    id: "whiskers-praise-2",
    cat: "whiskers",
    kind: "praise",
    text: "Honestly? Your persistence beats raw talent every time. Keep going — you're sharper than you think!",
  },
  {
    id: "whiskers-joke-1",
    cat: "whiskers",
    kind: "joke",
    text: "Why do cats hate recursion? Because they only have 9 stack frames before they overflow!",
  },
  {
    id: "whiskers-joke-2",
    cat: "whiskers",
    kind: "joke",
    text: "How does a kitty search a sorted shelf of treats? Binary purr-ch — O(log treats)!",
  },

  // ── Socks: cozy tips, wholesome praises & dry cat humor ──────────────────
  {
    id: "socks-hydrate",
    cat: "socks",
    kind: "tip",
    text: "Been staring at that DP recurrence for a while? Grab some water and stretch your wrists.",
  },
  {
    id: "socks-dark",
    cat: "socks",
    kind: "tip",
    text: "Late-night coding session? Switch between Light, Dark, or Follow Device in the account menu.",
  },
  {
    id: "socks-prefs",
    cat: "socks",
    kind: "tip",
    text: "Customize your notifications, Codeforces handle, and home blocks anytime in Settings.",
    paths: ["/", "/me"],
    href: "/me",
    hrefLabel: "SETTINGS ▶",
  },
  {
    id: "socks-notif-chill",
    cat: "socks",
    kind: "tip",
    text: "Too many pings interrupting your 2 AM focus? Mute specific training tracks or quiet noisy channels in Notification Settings.",
    paths: ["/me", "/notifications"],
    href: "/me#notifications",
    hrefLabel: "QUIET MODE ▶",
  },
  {
    id: "socks-constraints",
    cat: "socks",
    kind: "tip",
    text: "Quiet reminder from Socks: read constraints twice — n ≤ 20 vs n ≤ 2×10⁵ changes everything.",
  },
  {
    id: "socks-praise-1",
    cat: "socks",
    kind: "praise",
    text: "Socks noticed you quietly putting in the work. No drama, just pure respect from the tuxedo paws.",
  },
  {
    id: "socks-praise-2",
    cat: "socks",
    kind: "praise",
    text: "Even on tough days, you're still here learning. Socks gives you two immaculate white-paw thumbs up.",
  },
  {
    id: "socks-joke-1",
    cat: "socks",
    kind: "joke",
    text: "My code has zero bugs — only undocumented mice that Socks graciously refuses to chase.",
  },
  {
    id: "socks-joke-2",
    cat: "socks",
    kind: "joke",
    text: "Why did Socks sit on the keyboard during a contest? He heard you needed a hard reset.",
  },

  // ── Mocha (Legendary Fluffy Tabby): cozy queen & pretest charm ───────────
  {
    id: "mocha-luck-1",
    cat: "mocha",
    kind: "praise",
    text: "Mocha rests her fluffy chin on your desk — her big golden eyes bless your pretests with AC energy!",
  },
  {
    id: "mocha-tip-1",
    cat: "mocha",
    kind: "tip",
    text: "Mocha's cozy tip: test n = 1, max N, and all-equal arrays before hitting Submit!",
  },
  {
    id: "mocha-joke-1",
    cat: "mocha",
    kind: "joke",
    text: "Mocha stared at your code for 3 seconds and somehow spotted the missing semicolon.",
  },

  // ── Nova (Mythic Galaxy Cat): cosmic hype & grandmaster wisdom ───────────
  {
    id: "nova-praise-1",
    cat: "nova",
    kind: "praise",
    text: "Nova's stardust whiskers glow bright! Only true Arena legends unlock a cosmic companion.",
  },
  {
    id: "nova-tip-1",
    cat: "nova",
    kind: "tip",
    text: "Nova whispers from the binary nebula: when stuck, write the brute force first and look for a pattern!",
  },
  {
    id: "nova-joke-1",
    cat: "nova",
    kind: "joke",
    text: "Nova's favorite data structure? A Star Tree — wait, no, a Segment Tree in outer space!",
  },
];

/** Pick a random cat, optionally from a custom unlocked pool and avoiding the one that just visited. */
export function pickRandomCat(exclude?: CatId, rand = Math.random, available: readonly CatId[] = CAT_IDS): CatId {
  const base = available.length > 0 ? available : CAT_IDS;
  const pool = exclude && base.length > 1 ? base.filter((id) => id !== exclude) : base;
  const idx = Math.floor(rand() * pool.length) % pool.length;
  return pool[idx] ?? "luna";
}

/** Pick a tip, praise, or joke for a specific cat, preferring path-relevant tips occasionally and avoiding repeats. */
export function pickArenaCatTip(
  cat: CatId,
  pathname: string,
  excludeTipId?: string,
  rand = Math.random,
): CatTip {
  const own = ARENA_CAT_TIPS.filter((t) => t.cat === cat);
  const matching = own.filter((t) =>
    t.paths?.some((p) => (p === "/" ? pathname === "/" : pathname.startsWith(p))),
  );
  // Mix path-relevant tips (~40%) with praises, jokes, and general tips (~60%).
  const preferred = matching.length > 0 && rand() < 0.4 ? matching : own;
  const filteredPreferred = excludeTipId ? preferred.filter((t) => t.id !== excludeTipId) : preferred;
  const filteredOwn = excludeTipId ? own.filter((t) => t.id !== excludeTipId) : own;
  const pool = filteredPreferred.length > 0 ? filteredPreferred : filteredOwn.length > 0 ? filteredOwn : own;
  const idx = Math.floor(rand() * pool.length) % pool.length;
  return pool[idx] ?? ARENA_CAT_TIPS[0];
}

/** Pick a funny opt-out confirmation prompt. */
export function pickDisablePrompt(seed = 0): DisablePrompt {
  const idx = Math.abs(seed) % DISABLE_CATS_PROMPTS.length;
  return DISABLE_CATS_PROMPTS[idx] ?? DISABLE_CATS_PROMPTS[0];
}

/** Occasionally pick a cool pixel outfit for a cat to show off (~50% chance). */
export function pickRandomOutfit(chance = 0.5, rand = Math.random): CatOutfit | undefined {
  if (rand() >= chance) return undefined;
  const idx = Math.floor(rand() * CAT_OUTFIT_IDS.length) % CAT_OUTFIT_IDS.length;
  return CAT_OUTFIT_IDS[idx];
}

/** Generate a funny cat reaction + matching outfit when the user switches light/dark theme. */
export function pickThemeReaction(
  cat: CatId,
  theme: "light" | "dark" | "system",
  rand = Math.random,
): { text: string; outfit: CatOutfit } {
  const name = CATS[cat].name;
  if (theme === "light") {
    const lines = [
      `${name} immediately deployed emergency pixel sunglasses. "WHO TURNED ON THE SUN?!"`,
      `Light mode?! Bold move. ${name} put on shades just to survive the brightness.`,
      `${name}: "Ahh, light mode! Finally I can see where I dropped my semicolons."`,
    ];
    return { text: lines[Math.floor(rand() * lines.length) % lines.length] ?? lines[0], outfit: "shades" };
  }
  if (theme === "dark") {
    const lines =
      cat === "socks"
        ? [
            `Socks: "Dark mode! Now I am 90% invisible — only my crisp white paws remain."`,
            `Socks blends seamlessly into dark mode. Pure ninja kitty energy.`,
          ]
        : [
            `${name}: "Dark mode activated! Official 2 AM competitive programming vibes."`,
            `${name}: "Your retinas just sent me a thank-you note for switching to dark mode."`,
            `${name} put on a cozy beanie for late-night dark-mode coding.`,
          ];
    return {
      text: lines[Math.floor(rand() * lines.length) % lines.length] ?? lines[0],
      outfit: cat === "socks" ? "bowtie" : "beanie",
    };
  }
  return {
    text: `${name}: "Follow-device mode — letting the OS decide your destiny. Very diplomatic."`,
    outfit: "bowtie",
  };
}

const ARENA_SOLO_SCENES: Record<CatId, readonly ArenaPlayActivity[]> = {
  luna: [
    { toy: "yarn", caption: "Luna is batting a yarn ball across the Arena!" },
    { toy: "laser", caption: "Luna is pouncing on a rogue red laser dot!" },
    { toy: "fish", caption: "Luna is tossing a pixel fish in the air!" },
  ],
  whiskers: [
    { toy: "mouse", caption: "Whiskers is chasing a wind-up toy mouse!" },
    { toy: "laser", caption: "Whiskers spotted a suspicious red dot!" },
    { toy: "yarn", caption: "Whiskers is untangling a ball of yarn!" },
  ],
  socks: [
    { toy: "box", caption: "Socks found a cardboard box. If he fits, he sits." },
    { toy: "fish", caption: "Socks is playfully batting a pixel fish!" },
    { toy: "mouse", caption: "Socks is stalking a tiny toy mouse!" },
  ],
  mocha: [
    { toy: "fish", caption: "Mocha is resting her fluffy chin near a pixel fish!" },
    { toy: "yarn", caption: "Mocha is gently pawing a cozy yarn ball!" },
  ],
  nova: [
    { toy: "laser", caption: "Nova is chasing a cosmic starlight laser across the Arena!" },
    { toy: "mouse", caption: "Nova is batting a stardust toy mouse in zero gravity!" },
  ],
};

const ARENA_PLAYDATES: readonly (ArenaPlayActivity & { main: CatId; friend: CatId })[] = [
  { main: "luna", friend: "whiskers", toy: "yarn", caption: "Luna & Whiskers are having a yarn-ball duel!" },
  { main: "whiskers", friend: "socks", toy: "laser", caption: "Whiskers & Socks are chasing a laser dot together!" },
  { main: "luna", friend: "socks", toy: "box", caption: "Luna stole Socks' cardboard box!" },
  { main: "socks", friend: "luna", toy: "fish", caption: "Socks & Luna are playing tug-of-war with a pixel fish!" },
  { main: "whiskers", friend: "luna", toy: "mouse", caption: "Whiskers & Luna are chasing a runaway toy mouse!" },
  { main: "socks", friend: "whiskers", toy: "yarn", caption: "Socks & Whiskers tangled yarn all over the scoreboard!" },
  { main: "mocha", friend: "luna", toy: "fish", caption: "Mocha & Luna are sharing cozy fish treats!" },
  { main: "nova", friend: "socks", toy: "laser", caption: "Nova & Socks are chasing a cosmic laser dot!" },
];

/** Pick a playful toy activity or two-cat playdate for Arena visits. */
export function pickArenaActivity(cat: CatId, rand = Math.random): ArenaPlayActivity {
  if (rand() < 0.38) {
    const dates = ARENA_PLAYDATES.filter((s) => s.main === cat);
    const picked = dates[Math.floor(rand() * dates.length) % dates.length];
    if (picked) return { toy: picked.toy, friend: picked.friend, caption: picked.caption };
  }
  const solo = ARENA_SOLO_SCENES[cat];
  return solo[Math.floor(rand() * solo.length) % solo.length] ?? solo[0];
}
