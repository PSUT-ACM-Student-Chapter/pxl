// Shared pixel-art cat definitions, palettes, outfits, and timing constants
// used by `@pxl/ui/pets` across PXL Arena and PXL IDE.

export type CatId = "luna" | "whiskers" | "socks" | "mocha" | "nova";
export type CatPose = "sit" | "walk1" | "walk2" | "sleep" | "happy" | "play";
export type CatMessageKind = "tip" | "praise" | "joke" | "outfit" | "theme";
export type CatOutfit =
  | "shades"
  | "crown"
  | "beanie"
  | "bowtie"
  | "scarf"
  | "halo"
  | "cape"
  | "headphones";
export type CatToyKind = "yarn" | "laser" | "mouse" | "box" | "fish";

export interface CatProfile {
  id: CatId;
  name: string;
  tagline: string;
  description?: string;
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

/** Pick a random cat, optionally from a custom unlocked pool and avoiding the one that just visited. */
export function pickRandomCat(
  exclude?: CatId,
  rand = Math.random,
  available: readonly CatId[] = CAT_IDS,
): CatId {
  const base = available.length > 0 ? available : CAT_IDS;
  const pool = exclude && base.length > 1 ? base.filter((id) => id !== exclude) : base;
  const idx = Math.floor(rand() * pool.length) % pool.length;
  return pool[idx] ?? "luna";
}

/** Occasionally pick a cool pixel outfit for a cat to show off (~50% chance). */
export function pickRandomOutfit(chance = 0.5, rand = Math.random): CatOutfit | undefined {
  if (rand() >= chance) return undefined;
  const idx = Math.floor(rand() * CAT_OUTFIT_IDS.length) % CAT_OUTFIT_IDS.length;
  return CAT_OUTFIT_IDS[idx];
}
