import { CAT_OUTFIT_IDS, CAT_OUTFITS, isCatId, isCatOutfit, type CatId, type CatOutfit } from "./cats";
import type { Rarity } from "./shop-catalog";

export interface CatTreatItem {
  id: string;
  name: string;
  icon: string;
  price: number;
  description: string;
  reaction: (catName: string) => string;
}

export interface CatUnlockItem {
  id: string;
  kind: "cat" | "outfit" | "toy";
  name: string;
  icon: string;
  price: number;
  rarity: Rarity;
  description: string;
  catId?: CatId;
  outfitId?: CatOutfit;
}

/** Repeatable treats members can buy with GP to feed any unlocked cat! */
export const CAT_TREATS: readonly CatTreatItem[] = [
  {
    id: "treat-kibble",
    name: "Crunchy Kibble",
    icon: "🥣",
    price: 25,
    description: "Classic pixel crunchies. Keeps every kitty happy and purring!",
    reaction: (n) => `${n} crunched every last kibble! *purrrr~*`,
  },
  {
    id: "treat-tuna",
    name: "Sashimi Tuna Bite",
    icon: "🐟",
    price: 60,
    description: "Fresh from the 8-bit ocean. Instant purr motor activation.",
    reaction: (n) => `${n} zoomed over for the sashimi tuna! Pure joy!`,
  },
  {
    id: "treat-milk",
    name: "Warm Star Milk",
    icon: "🥛",
    price: 90,
    description: "Foamy saucer that leaves an adorable milk mustache.",
    reaction: (n) => `${n} lapped up the warm star milk with tiny happy whiskers!`,
  },
  {
    id: "treat-feast",
    name: "Royal Salmon Feast",
    icon: "🍣",
    price: 180,
    description: "Five-star banquet. Guaranteed celebratory zoomies!",
    reaction: (n) => `${n} devoured the Royal Salmon Feast and blessed your next AC!`,
  },
];

/** One-time Cat Shop unlocks (stored in `purchases`, paid with GP). */
export const CAT_UNLOCKS: readonly CatUnlockItem[] = [
  // ── Premium Cat Outfits (usable in Wardrobe for any cat) ─────────────────
  {
    id: "cat-outfit-halo",
    kind: "outfit",
    outfitId: "halo",
    name: "Pixel Halo",
    icon: "😇",
    price: 450,
    rarity: "rare",
    description: "A glowing golden halo for your cat crew. Zero WA sins!",
  },
  {
    id: "cat-outfit-cape",
    kind: "outfit",
    outfitId: "cape",
    name: "Hero Cape",
    icon: "🦸",
    price: 750,
    rarity: "epic",
    description: "Crimson cape with a gold clasp. Ready to rescue your rating!",
  },
  {
    id: "cat-outfit-headphones",
    kind: "outfit",
    outfitId: "headphones",
    name: "Lo-Fi Headphones",
    icon: "🎧",
    price: 950,
    rarity: "epic",
    description: "Mint studio headphones for deep-focus coding streaks.",
  },
  // ── Special Cat Toys ─────────────────────────────────────────────────────
  {
    id: "cat-toy-catnip",
    kind: "toy",
    name: "Golden Catnip Mouse",
    icon: "🐭",
    price: 220,
    rarity: "rare",
    description: "A sparkling plush mouse that sends the whole crew into zoomies.",
  },
  {
    id: "cat-toy-feather",
    kind: "toy",
    name: "Rainbow Feather Wand",
    icon: "🪶",
    price: 350,
    rarity: "rare",
    description: "Guaranteed mid-air backflips during study breaks.",
  },
  {
    id: "cat-toy-castle",
    kind: "toy",
    name: "Cardboard AC Castle",
    icon: "🏰",
    price: 600,
    rarity: "epic",
    description: "A deluxe multi-story cardboard fortress for cat naps.",
  },
  // ── Ultra-Rare 4th & 5th Legendary Cats ──────────────────────────────────
  {
    id: "cat-unlock-nova",
    kind: "cat",
    catId: "nova",
    name: "Nova · Galaxy Cat",
    icon: "🌌",
    price: 5000,
    rarity: "legendary",
    description: "Ultra-rare 4th cat! Mythic stardust kitty reserved for dedicated Arena champions.",
  },
  {
    id: "cat-unlock-mocha",
    kind: "cat",
    catId: "mocha",
    name: "Mocha · Fluffy Tabby",
    icon: "☕",
    price: 10000,
    rarity: "legendary",
    description: "Ultra-rare 5th cat! Fluffy brown tabby with dark stripes, big golden eyes, and a crisp white muzzle.",
  },
];

export type WardrobeChoice = CatOutfit | "random" | "none";

export function catTreatById(id: string): CatTreatItem | undefined {
  return CAT_TREATS.find((t) => t.id === id);
}

export function catUnlockById(id: string): CatUnlockItem | undefined {
  return CAT_UNLOCKS.find((u) => u.id === id);
}

/** Returns all cats this member has unlocked (always includes the 3 starters). */
export function unlockedCatsFromOwned(ownedIds: Iterable<string>): CatId[] {
  const owned = new Set(ownedIds);
  const res: CatId[] = ["luna", "whiskers", "socks"];
  if (owned.has("cat-unlock-mocha")) res.push("mocha");
  if (owned.has("cat-unlock-nova")) res.push("nova");
  return res;
}

/** Returns all outfits this member can assign in their personal Cat Wardrobe. */
export function unlockedOutfitsFromOwned(ownedIds: Iterable<string>): CatOutfit[] {
  const owned = new Set(ownedIds);
  const res: CatOutfit[] = [...CAT_OUTFIT_IDS];
  for (const item of CAT_UNLOCKS) {
    if (item.kind === "outfit" && item.outfitId && owned.has(item.id)) {
      res.push(item.outfitId);
    }
  }
  return res;
}

/** Validates a wardrobe assignment value against the member's unlocked outfits. */
export function isValidWardrobeChoice(choice: unknown, unlockedOutfits: readonly CatOutfit[]): choice is WardrobeChoice {
  if (choice === "random" || choice === "none") return true;
  return isCatOutfit(choice) && unlockedOutfits.includes(choice);
}

/** Resolves a cat's assigned outfit from the member's wardrobe map (undefined = random/none). */
export function resolveWardrobeOutfit(
  wardrobe: Record<string, string> | null | undefined,
  catId: CatId,
): { mode: "fixed"; outfit: CatOutfit } | { mode: "none" } | { mode: "random" } {
  const raw = wardrobe?.[catId];
  if (raw === "none") return { mode: "none" };
  if (isCatOutfit(raw)) return { mode: "fixed", outfit: raw };
  return { mode: "random" };
}

export function formatOutfitChoiceLabel(choice: WardrobeChoice): string {
  if (choice === "random") return "🎲 Auto-swap";
  if (choice === "none") return "🐾 No outfit";
  return `${CAT_OUTFITS[choice].icon} ${CAT_OUTFITS[choice].label}`;
}

export { isCatId };
