// The GIT GUD store: cosmetics and perks members buy with GIT GUD points.
// Nothing here changes scores, rerolls or abandons; it's all looks and
// small perks. Prices are defaults: admins can change them (and hide items)
// in /admin → STORE. This file is shared by the site and the Discord bot.

export type Slot = "frame" | "skin" | "effect" | "title";
export type Equipped = Partial<Record<Slot, string>>;

type Base = { id: string; name: string; description: string; price: number };
export type FrameItem = Base & { kind: "frame"; ring: string; glow?: string };
export type SkinItem = Base & { kind: "skin"; ink: string; paper: string; eyes?: string };
export type EffectItem = Base & { kind: "effect"; className: string };
export type TitleItem = Base & { kind: "title"; title: string };
export type PerkItem = Base & { kind: "perk"; perk: "badge-slot" | "discord-role"; role?: { name: string; color: number } };
export type StoreItem = FrameItem | SkinItem | EffectItem | TitleItem | PerkItem;

export const STORE_ITEMS: StoreItem[] = [
  // Frames: a ring around your avatar (profile, scoreboards, podium, top bar).
  { kind: "frame", id: "frame-gold", name: "Gold frame", description: "A solid gold ring around your avatar.", price: 300, ring: "linear-gradient(135deg, #fff3b0, #f2b134 40%, #b8860b)", glow: "0 0 10px rgba(242,177,52,0.7)" },
  { kind: "frame", id: "frame-neon", name: "Neon frame", description: "A glowing phosphor-green ring, straight from the CRT.", price: 300, ring: "#3ddc5f", glow: "0 0 12px rgba(61,220,95,0.85)" },
  { kind: "frame", id: "frame-fire", name: "Fire frame", description: "For people on a streak.", price: 400, ring: "linear-gradient(0deg, #d7263d, #ff8c00 55%, #ffd34d)", glow: "0 0 12px rgba(255,120,0,0.7)" },
  { kind: "frame", id: "frame-ice", name: "Ice frame", description: "Cool under pressure.", price: 400, ring: "linear-gradient(135deg, #e8fbff, #7fd3ff 50%, #0085ca)", glow: "0 0 10px rgba(127,211,255,0.8)" },
  { kind: "frame", id: "frame-acm", name: "ACM frame", description: "The chapter's checkerboard.", price: 350, ring: "conic-gradient(#0085ca 25%, #f5f0e3 0 50%, #0085ca 0 75%, #f5f0e3 0) 0 0 / 8px 8px" },
  { kind: "frame", id: "frame-rainbow", name: "Rainbow frame", description: "Every rank color at once.", price: 700, ring: "conic-gradient(#808080, #008000, #03a89e, #0000ff, #aa00aa, #ff8c00, #ff0000, #808080)", glow: "0 0 12px rgba(170,0,170,0.5)" },

  // Avatar skins: new colors for your pixel invader.
  { kind: "skin", id: "skin-gold", name: "Golden invader", description: "Pure gold pixels.", price: 700, ink: "#b8860b", paper: "#fff3c4" },
  { kind: "skin", id: "skin-crt", name: "CRT invader", description: "Green on black, like an old terminal.", price: 350, ink: "#3ddc5f", paper: "#0f2a1a", eyes: "#0f2a1a" },
  { kind: "skin", id: "skin-ruby", name: "Ruby invader", description: "Deep red.", price: 350, ink: "#d7263d", paper: "#ffe3e6" },
  { kind: "skin", id: "skin-ocean", name: "Ocean invader", description: "ACM blue on sky.", price: 350, ink: "#005f91", paper: "#cfe8f7" },
  { kind: "skin", id: "skin-ghost", name: "Ghost invader", description: "Barely there.", price: 450, ink: "#f5f0e3", paper: "#13162b", eyes: "#13162b" },
  { kind: "skin", id: "skin-grape", name: "Grape invader", description: "Purple, for future candidate masters.", price: 350, ink: "#5b4b9a", paper: "#efeaff" },

  // Name effects: a glow on your handle (its color stays your Codeforces rank color).
  { kind: "effect", id: "fx-gold", name: "Gold glow", description: "Your handle shines gold.", price: 250, className: "fx-gold" },
  { kind: "effect", id: "fx-neon", name: "Neon glow", description: "A green CRT glow.", price: 250, className: "fx-neon" },
  { kind: "effect", id: "fx-fire", name: "Fire glow", description: "Your handle is on fire.", price: 300, className: "fx-fire" },
  { kind: "effect", id: "fx-pixel", name: "Pixel shadow", description: "A chunky retro drop shadow.", price: 200, className: "fx-pixel" },

  // Titles: shown under your name on your profile, the scoreboards and /rank.
  { kind: "title", id: "title-greedy", name: "Greedy Goblin", description: "Takes the best option. Every time.", price: 100, title: "Greedy Goblin" },
  { kind: "title", id: "title-dp", name: "DP Demon", description: "Remembers everything.", price: 100, title: "DP Demon" },
  { kind: "title", id: "title-graph", name: "Graph Ghost", description: "Haunts every edge.", price: 100, title: "Graph Ghost" },
  { kind: "title", id: "title-math", name: "Math Wizard", description: "Proofs by intimidation.", price: 100, title: "Math Wizard" },
  { kind: "title", id: "title-bits", name: "Bit Wizard", description: "XOR is a lifestyle.", price: 100, title: "Bit Wizard" },
  { kind: "title", id: "title-binary", name: "Binary Bard", description: "Halves every problem.", price: 100, title: "Binary Bard" },
  { kind: "title", id: "title-owl", name: "Night Owl", description: "Solves at 3 AM.", price: 150, title: "Night Owl" },
  { kind: "title", id: "title-upsolver", name: "Upsolve Machine", description: "Leaves nothing unsolved.", price: 150, title: "Upsolve Machine" },
  { kind: "title", id: "title-grinder", name: "The Grinder", description: "Never stops.", price: 300, title: "The Grinder" },
  { kind: "title", id: "title-legend", name: "Living Legend", description: "For the truly committed.", price: 1500, title: "Living Legend" },

  // Perks.
  { kind: "perk", id: "perk-badge-slot", name: "Extra badge slot", description: "Pin 4 badges on your profile instead of 3.", price: 500, perk: "badge-slot" },
  {
    kind: "perk",
    id: "perk-discord-gold",
    name: "Gold Gitgudder (Discord)",
    description: "A gold role in the club's Discord server. Connect Discord with /link to receive it.",
    price: 800,
    perk: "discord-role",
    role: { name: "Gold Gitgudder", color: 0xf2b134 },
  },
];

export const SLOT_LABELS: Record<Slot | "perk", string> = { frame: "FRAMES", skin: "AVATAR SKINS", effect: "NAME GLOWS", title: "TITLES", perk: "PERKS" };

export function storeItem(id: string | undefined | null) {
  return STORE_ITEMS.find((i) => i.id === id) ?? null;
}

/** The equipped item of a slot, if it still exists and is of that kind. */
export function equippedItem<K extends Slot>(equipped: Equipped | null | undefined, slot: K) {
  const item = storeItem(equipped?.[slot]);
  return item?.kind === slot ? (item as Extract<StoreItem, { kind: K }>) : null;
}
