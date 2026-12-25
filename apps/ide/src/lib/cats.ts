// PXL's three cat best friends in PXL IDE: Luna (orange cat), Whiskers (white
// kitty), and Socks (black cat with white paws). Pure data, IDE tips/praises/jokes,
// playful toy & two-cat playdate scenes, sidebar-nook vs. editor-walk placement,
// and funny opt-out prompts.

export type CatId = "luna" | "whiskers" | "socks";
export type CatPose = "sit" | "walk1" | "walk2" | "sleep" | "happy" | "play";
export type CatMessageKind = "tip" | "praise" | "joke" | "outfit" | "theme";
export type CatOutfit = "shades" | "crown" | "beanie" | "bowtie" | "scarf";
export type CatToyKind = "yarn" | "laser" | "mouse" | "box" | "fish";
export type IdeCatSpot = "files" | "io" | "walk" | "error";

export interface CatProfile {
  id: CatId;
  name: string;
  tagline: string;
  accent: string;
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

export interface IdeCatTip {
  id: string;
  cat: CatId;
  kind: CatMessageKind;
  text: string;
}

export interface IdePlayActivity {
  toy: CatToyKind;
  /** Optional second cat joining in for a silly playdate! */
  friend?: CatId;
  caption: string;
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

/** 90 seconds of inactivity triggers a quiet pet stroll. */
export const IDLE_TRIGGER_MS = 90_000;
/** Calm random pass-by interval bounds (ms) so pets stay unobtrusive while coding. */
export const RANDOM_MIN_MS = 240_000;
export const RANDOM_MAX_MS = 360_000;
/** Initial pass-by delay so first load stays calm. */
export const INITIAL_RANDOM_MIN_MS = 90_000;
export const INITIAL_RANDOM_MAX_MS = 140_000;

export const CAT_IDS: readonly CatId[] = ["luna", "whiskers", "socks"];

export function isCatId(v: unknown): v is CatId {
  return typeof v === "string" && (CAT_IDS as readonly string[]).includes(v);
}

export const MESSAGE_KIND_META: Record<CatMessageKind, { label: string; icon: string }> = {
  tip: { label: "TIP", icon: "💡" },
  praise: { label: "PRAISE", icon: "✨" },
  joke: { label: "JOKE", icon: "😸" },
  outfit: { label: "DRIP", icon: "😎" },
  theme: { label: "THEME", icon: "🎨" },
};

export const CAT_OUTFIT_IDS: readonly CatOutfit[] = ["shades", "crown", "beanie", "bowtie", "scarf"];

export const CAT_OUTFITS: Record<CatOutfit, { label: string; icon: string; boast: (name: string) => string }> = {
  shades: {
    label: "COOL SHADES",
    icon: "😎",
    boast: (n) => `${n} put on 8-bit pixel shades. +50 coolness, zero compiler warnings.`,
  },
  crown: {
    label: "TINY CROWN",
    icon: "👑",
    boast: (n) => `Bow before ${n}, Royal Debugger of PXL IDE!`,
  },
  beanie: {
    label: "COZY BEANIE",
    icon: "🧶",
    boast: (n) => `${n} put on a cozy pom-pom beanie! Peak comfy coding energy.`,
  },
  bowtie: {
    label: "BOWTIE",
    icon: "🎀",
    boast: (n) => `${n} dressed up in a dapper bowtie because your code deserves formal attire.`,
  },
  scarf: {
    label: "ACM SCARF",
    icon: "🧣",
    boast: (n) => `${n} is rocking the cozy PSUT ACM blue scarf while watching you code!`,
  },
};

export const CATS: Record<CatId, CatProfile> = {
  luna: {
    id: "luna",
    name: "Luna",
    tagline: "Orange tabby · Coding hype",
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
    tagline: "White kitty · IDE shortcuts",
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
    tagline: "Black cat with white paws · Chill debugger",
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
};

export const PET_LINES: Record<CatId, readonly string[]> = {
  luna: [
    "Purrrr! Now hit Ctrl+Enter and watch it AC!",
    "Mrrp! Orange-cat energy transferred to your compiler!",
    "Luna purrs loudly beside your keyboard!",
  ],
  whiskers: [
    "Purr… zero compile errors detected in that pet.",
    "Mew! Whiskers approves of your clean code.",
    "Whiskers blinks slowly. Your next run is blessed.",
  ],
  socks: [
    "Socks flashes his crisp white paws in approval.",
    "Purrrr… Socks is guarding your edge cases.",
    "Mrrrow. Socks settles in to supervise your debugging.",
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
    body: "Are you really firing three unpaid pair-programming cats? Luna will go back to sleeping on PXL's keyboard and typing ';;;;;;' into main.cpp.",
    keepLabel: "Let them stay 🐾",
    confirmLabel: "Shoo them away",
  },
  {
    title: "CLOSE THE CAT DOOR?",
    body: "Whiskers just memorized every IDE shortcut to impress you, and Socks caught a sneaky off-by-one bug. Send them back to the cat lounge anyway?",
    keepLabel: "Keep them around 🐾",
    confirmLabel: "Close the cat door",
  },
  {
    title: "WAIT — THINK OF THE PAWS!",
    body: "Socks spent 20 minutes washing his white socks just to pop up under your files. Turning them off will cause three dramatic sighs from behind the monitor.",
    keepLabel: "Stay, kitties 🐾",
    confirmLabel: "Turn cats off",
  },
  {
    title: "WHO WILL JUDGE YOUR VARIABLE NAMES?",
    body: "Wait — who is going to judge your variable names if we leave? Luna was just about to find that missing semicolon.",
    keepLabel: "Stay & Keep Coding 🐾",
    confirmLabel: "Send to Nap",
  },
  {
    title: "CARDBOARD BOX DEPLOYED…",
    body: "Fine, we'll go sleep in the cardboard box… call us if you hit a segfault. (Statistically, debugging speed drops 42% without emotional support kitties.)",
    keepLabel: "Stay & Keep Coding 🐾",
    confirmLabel: "Send to Nap",
  },
  {
    title: "LEAVING ALREADY?",
    body: "Wait — who's going to cheer when you finally pass that DP problem? Let Luna at least finish her catnip before you minimize us!",
    keepLabel: "Stay & Keep Coding 🐾",
    confirmLabel: "Send to Nap",
  },
];

export const IDE_CAT_TIPS: readonly IdeCatTip[] = [
  // ── Luna: coding tips, hype praises & silly jokes ────────────────────────
  {
    id: "luna-run",
    cat: "luna",
    kind: "tip",
    text: "Hit Ctrl+Enter (or ⌘+Enter) to compile and run without lifting your hands off the keyboard!",
  },
  {
    id: "luna-expected",
    cat: "luna",
    kind: "tip",
    text: "Check 'compare with expected' in the INPUT panel to get an instant diff against sample output!",
  },
  {
    id: "luna-overflow",
    cat: "luna",
    kind: "tip",
    text: "Multiplying two 10⁹ ints? Use 1LL * a * b (or long long) before overflow bites!",
  },
  {
    id: "luna-offbyone",
    cat: "luna",
    kind: "tip",
    text: "Off-by-one errors love hiding in < vs <=. Double-check your loop bounds before hitting Run!",
  },
  {
    id: "luna-rubber-duck",
    cat: "luna",
    kind: "tip",
    text: "Stuck on a sneaky bug? Click 🦆 Rubber Duck in the bottom bar and explain your code to me & my tiny ducky!",
  },
  {
    id: "whiskers-rubber-duck",
    cat: "whiskers",
    kind: "tip",
    text: "Pro tip: 80% of WA bugs vanish the second you explain your loop out loud. Open 🦆 Rubber Duck and walk Whiskers through it!",
  },
  {
    id: "socks-rubber-duck",
    cat: "socks",
    kind: "tip",
    text: "Socks brought a squeaky yellow ducky just for you. Click 🦆 Rubber Duck whenever your code refuses to cooperate.",
  },
  {
    id: "luna-praise-1",
    cat: "luna",
    kind: "praise",
    text: "Look at that clean logic! Luna says you're coding like a grandmaster in the making!",
  },
  {
    id: "luna-praise-2",
    cat: "luna",
    kind: "praise",
    text: "Even when the compiler yells, you don't quit. Luna is giving you a standing ovation with tiny paws!",
  },
  {
    id: "luna-joke-1",
    cat: "luna",
    kind: "joke",
    text: "Why did Luna fail to compile? She kept eating all the pointers before they could dereference!",
  },
  {
    id: "luna-joke-2",
    cat: "luna",
    kind: "joke",
    text: "What's a cat's favorite sorting algorithm? Purr-ge sort — guaranteed O(n log n) naps!",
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

  // ── Whiskers: IDE shortcuts, thoughtful praises & nerdy jokes ────────────
  {
    id: "whiskers-panels",
    cat: "whiskers",
    kind: "tip",
    text: "Press Alt+B to toggle Files and Alt+J to toggle Input/Output for maximum editor space.",
  },
  {
    id: "whiskers-templates",
    cat: "whiskers",
    kind: "tip",
    text: "Save your favorite DSU, Segment Tree, or starter in the ★ Templates tab to reuse in one click.",
  },
  {
    id: "whiskers-trash",
    cat: "whiskers",
    kind: "tip",
    text: "Deleted a file by accident? Trash in the status bar keeps deleted files safe for 30 days.",
  },
  {
    id: "whiskers-fastio",
    cat: "whiskers",
    kind: "tip",
    text: "C++ tip: ios::sync_with_stdio(false); cin.tie(nullptr); speeds up large input (use '\\n' over endl).",
  },
  {
    id: "whiskers-praise-1",
    cat: "whiskers",
    kind: "praise",
    text: "Whiskers inspected your variable names and approves. 10/10 readable, zero spaghetti detected!",
  },
  {
    id: "whiskers-praise-2",
    cat: "whiskers",
    kind: "praise",
    text: "Every test run gets you closer. Whiskers is genuinely impressed by your focus today!",
  },
  {
    id: "whiskers-joke-1",
    cat: "whiskers",
    kind: "joke",
    text: "Why do cats make terrible pair programmers? They keep trying to catch the mouse on your screen!",
  },
  {
    id: "whiskers-joke-2",
    cat: "whiskers",
    kind: "joke",
    text: "Why was the C++ cat calm during a segmentation fault? Because it still had 8 lives left!",
  },

  // ── Socks: chill debugging tips, quiet praises & dry humor ───────────────
  {
    id: "socks-present",
    cat: "socks",
    kind: "tip",
    text: "Teaching a lecture or sharing your screen? Press Alt+P for clean Presentation Mode.",
  },
  {
    id: "socks-edge",
    cat: "socks",
    kind: "tip",
    text: "Before submitting, test n = 0, n = 1, all equal values, and the maximum constraint!",
  },
  {
    id: "socks-break",
    cat: "socks",
    kind: "tip",
    text: "Socks says: a 30-second stretch and a sip of water often finds the bug faster than staring harder.",
  },
  {
    id: "socks-praise-1",
    cat: "socks",
    kind: "praise",
    text: "Socks quietly watched you debug that. Immaculate patience — two pristine white paws up!",
  },
  {
    id: "socks-praise-2",
    cat: "socks",
    kind: "praise",
    text: "You're doing awesome, even if the problem feels tricky right now. Socks believes in you.",
  },
  {
    id: "socks-joke-1",
    cat: "socks",
    kind: "joke",
    text: "A bug walked into Socks' cardboard box. It is now a feature and refuses to leave.",
  },
  {
    id: "socks-joke-2",
    cat: "socks",
    kind: "joke",
    text: "Socks' code review: 'Needs fewer infinite loops, more tuna.'",
  },
];

const SOLO_PLAY_SCENES: Record<CatId, readonly IdePlayActivity[]> = {
  luna: [
    { toy: "yarn", caption: "Luna is batting a tangled yarn ball!" },
    { toy: "fish", caption: "Luna is wrestling a pixel fish plushie!" },
    { toy: "laser", caption: "Luna is pouncing on a rogue red laser dot!" },
  ],
  whiskers: [
    { toy: "mouse", caption: "Whiskers is debugging a wind-up toy mouse!" },
    { toy: "laser", caption: "Whiskers is chasing a suspicious red dot!" },
    { toy: "yarn", caption: "Whiskers is untangling a ball of O(n) yarn!" },
  ],
  socks: [
    { toy: "box", caption: "Socks found a tiny box. If he fits, he sits." },
    { toy: "fish", caption: "Socks is politely guarding his pixel fish." },
    { toy: "mouse", caption: "Socks is staring dramatically at a toy mouse." },
  ],
};

const PLAYDATE_SCENES: readonly (IdePlayActivity & { main: CatId; friend: CatId })[] = [
  {
    main: "luna",
    friend: "whiskers",
    toy: "yarn",
    caption: "Luna & Whiskers are having a yarn-ball duel!",
  },
  {
    main: "whiskers",
    friend: "socks",
    toy: "laser",
    caption: "Whiskers & Socks are hunting a red laser dot together!",
  },
  {
    main: "luna",
    friend: "socks",
    toy: "box",
    caption: "Luna stole Socks' cardboard box. Socks is judging.",
  },
  {
    main: "socks",
    friend: "luna",
    toy: "fish",
    caption: "Socks & Luna are playing tug-of-war with a pixel fish!",
  },
  {
    main: "whiskers",
    friend: "luna",
    toy: "mouse",
    caption: "Whiskers & Luna are chasing a runaway toy mouse!",
  },
  {
    main: "socks",
    friend: "whiskers",
    toy: "yarn",
    caption: "Socks & Whiskers tangled the yarn around your semicolons!",
  },
];

/** Pick a silly solo-toy activity or a two-cat playdate scene for the IDE. */
export function pickIdeActivity(cat: CatId, rand = Math.random): IdePlayActivity {
  // ~42% chance a second cat joins in for a silly playdate!
  if (rand() < 0.42) {
    const dates = PLAYDATE_SCENES.filter((s) => s.main === cat);
    if (dates.length > 0) {
      const picked = dates[Math.floor(rand() * dates.length) % dates.length];
      if (picked) return { toy: picked.toy, friend: picked.friend, caption: picked.caption };
    }
  }
  const solo = SOLO_PLAY_SCENES[cat];
  return solo[Math.floor(rand() * solo.length) % solo.length] ?? solo[0];
}

/** Pick a random cat, optionally avoiding the previous visitor. */
export function pickRandomCat(exclude?: CatId, rand = Math.random): CatId {
  const pool = exclude ? CAT_IDS.filter((id) => id !== exclude) : CAT_IDS;
  const idx = Math.floor(rand() * pool.length) % pool.length;
  return pool[idx] ?? "luna";
}

/** Pick an IDE tip, praise, or joke for the given cat, avoiding repeating the last shown message. */
export function pickIdeCatTip(cat: CatId, excludeTipId?: string, rand = Math.random): IdeCatTip {
  const own = IDE_CAT_TIPS.filter((t) => t.cat === cat);
  const filtered = excludeTipId ? own.filter((t) => t.id !== excludeTipId) : own;
  const pool = filtered.length > 0 ? filtered : own;
  const idx = Math.floor(rand() * pool.length) % pool.length;
  return pool[idx] ?? IDE_CAT_TIPS[0];
}

/**
 * Choose where a cat should appear in the IDE:
 * - On desktop, randomly pop up in a square under Files or under I/O (whichever panels are open).
 * - If both panels are closed (or on mobile), walk down from the editor to a random side.
 */
export function pickIdeCatSpot({
  showExplorer,
  showIo,
  isMobile,
  rand = Math.random,
}: {
  showExplorer: boolean;
  showIo: boolean;
  isMobile: boolean;
  rand?: () => number;
}): IdeCatSpot {
  if (isMobile) return "walk";
  const open: ("files" | "io")[] = [];
  if (showExplorer) open.push("files");
  if (showIo) open.push("io");
  if (open.length === 0) return "walk";
  if (open.length === 1) return open[0];
  return rand() < 0.5 ? "files" : "io";
}

/** Pick a funny opt-out confirmation prompt. */
export function pickDisablePrompt(seed = 0): DisablePrompt {
  const idx = Math.abs(seed) % DISABLE_CATS_PROMPTS.length;
  return DISABLE_CATS_PROMPTS[idx] ?? DISABLE_CATS_PROMPTS[0];
}

/** Generate a cute, cat-voiced reaction for a compiler or runtime error line. */
export function describeErrorForCat(
  cat: CatId,
  error: { line: number; message: string },
): { caption: string; text: string; toy: CatToyKind } {
  const name = CATS[cat].name;
  const msg = error.message.toLowerCase();
  const line = error.line;

  if (msg.includes("expected ';'") || msg.includes("';' expected")) {
    return {
      toy: "mouse",
      caption: `${name} is hunting a missing semicolon on line ${line}!`,
      text: `Line ${line} is missing a semicolon! (${name} swears they didn't knock it off the desk.)`,
    };
  }
  if (msg.includes("was not declared") || msg.includes("cannot find symbol") || msg.includes("nameerror")) {
    return {
      toy: "laser",
      caption: `${name} is sniffing around line ${line} for a typo!`,
      text: `Something on line ${line} isn't declared yet — check spelling, scope, or a missing #include / import.`,
    };
  }
  if (msg.includes("indexerror") || msg.includes("outofbounds") || msg.includes("segmentation") || msg.includes("bounds")) {
    return {
      toy: "yarn",
      caption: `${name} caught an out-of-bounds paw on line ${line}!`,
      text: `Careful on line ${line} — looks like an array/index stepped past its bounds!`,
    };
  }
  if (msg.includes("zero") && (msg.includes("div") || msg.includes("modulo"))) {
    return {
      toy: "box",
      caption: `${name} hid in a box from division by zero!`,
      text: `Whoa, division by zero near line ${line}! Guard that denominator before dividing.`,
    };
  }
  if (msg.includes("syntaxerror") || msg.includes("expected") || msg.includes("unterminated")) {
    return {
      toy: "laser",
      caption: `${name} spotted a syntax bug on line ${line}!`,
      text: `Tiny syntax hiccup on line ${line} — double-check matching braces, parentheses, or quotes!`,
    };
  }
  return {
    toy: "laser",
    caption: `${name} is pouncing on a bug near line ${line}!`,
    text: `Spotted an issue on line ${line}: "${error.message.slice(0, 90)}${error.message.length > 90 ? "…" : ""}"`,
  };
}

/** Occasionally pick a cool pixel outfit for a cat to show off (~55% chance). */
export function pickRandomOutfit(chance = 0.55, rand = Math.random): CatOutfit | undefined {
  if (rand() >= chance) return undefined;
  const idx = Math.floor(rand() * CAT_OUTFIT_IDS.length) % CAT_OUTFIT_IDS.length;
  return CAT_OUTFIT_IDS[idx];
}

/** Generate a funny cat reaction + matching outfit when switching IDE themes. */
export function pickIdeThemeReaction(
  cat: CatId,
  theme: { id: string; label: string; dark: boolean },
  rand = Math.random,
): { text: string; outfit: CatOutfit; caption: string } {
  const name = CATS[cat].name;
  if (theme.id === "dracula") {
    return {
      outfit: "beanie",
      caption: `${name} loves the spooky Dracula vibes!`,
      text: `${name}: "Dracula theme?! Now we're coding like nocturnal vampires. Fang-tastic choice!"`,
    };
  }
  if (theme.id === "nord") {
    return {
      outfit: "scarf",
      caption: `${name} bundled up for Nord theme!`,
      text: `${name} put on a cozy scarf for ${theme.label}. "Brrr, crisp arctic syntax highlighting!"`,
    };
  }
  if (theme.id.startsWith("catppuccin-")) {
    return {
      outfit: theme.dark ? "beanie" : "bowtie",
      caption: `${name} purrs in ${theme.label}!`,
      text: `${name}: "${theme.label}?! It literally has CAT in the name — officially our signature theme!"`,
    };
  }
  if (!theme.dark) {
    const lines = [
      `${name} immediately deployed emergency pixel sunglasses for ${theme.label}. "MY EYES!!"`,
      `${theme.label}?! Bold daylight coding! ${name} brought shades just in case.`,
      `${name}: "Whoa, so bright! At least no bugs can hide in the shadows now."`,
    ];
    return {
      outfit: "shades",
      caption: `${name} put on shades for ${theme.label}!`,
      text: lines[Math.floor(rand() * lines.length) % lines.length] ?? lines[0],
    };
  }
  const lines =
    cat === "socks"
      ? [
          `Socks: "${theme.label}! Now I am 90% invisible — only my crisp white paws remain."`,
          `Socks approves of ${theme.label}. Peak midnight-coder stealth mode.`,
        ]
      : [
          `${name}: "${theme.label} activated! Official 2 AM competitive programming vibes."`,
          `${name}: "Your eyes just thanked you for switching to ${theme.label}."`,
          `${name} put on a cozy beanie for ${theme.label} — looking sleek!`,
        ];
  return {
    outfit: cat === "socks" ? "bowtie" : "beanie",
    caption: `${name} is vibing in ${theme.label}!`,
    text: lines[Math.floor(rand() * lines.length) % lines.length] ?? lines[0],
  };
}
