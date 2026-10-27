// The GIT GUD store: cosmetics and perks members buy with GIT GUD points.
// Nothing here changes scores, rerolls or abandons; it's all looks and
// small perks. Prices are defaults: admins can change them (and hide items)
// in /admin → STORE. This file is shared by the site and the Discord bot.
// Event items (`event`) are only for sale on those holidays (see looks.ts);
// whoever bought one keeps it forever.

import { type Holiday, LOOK_FX } from "./look-fx";

export type Slot = "frame" | "skin" | "effect" | "title";
export type Equipped = Partial<Record<Slot, string>>;

type Base = { id: string; name: string; description: string; price: number; event?: Holiday[] };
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

// Limited editions, on sale only during their holidays.
const HALLOWEEN: Holiday[] = ["halloween"];
const CHRISTMAS: Holiday[] = ["christmas"];
const RAMADAN: Holiday[] = ["ramadan"];
const EID: Holiday[] = ["eid-al-fitr", "eid-al-adha"];
const JORDAN: Holiday[] = ["independence-day", "army-day"];
const NEW_YEAR: Holiday[] = ["new-year"];
STORE_ITEMS.push(
  // Halloween
  { kind: "frame", id: "frame-pumpkin", event: HALLOWEEN, name: "Pumpkin frame", description: "Orange and black, like a jack-o'-lantern.", price: 300, ring: "repeating-conic-gradient(#e07b24 0 30deg, #13162b 0 60deg)", glow: "0 0 10px rgba(224,123,36,0.7)" },
  { kind: "skin", id: "skin-pumpkin", event: HALLOWEEN, name: "Pumpkin invader", description: "Carved out of a pumpkin.", price: 350, ink: "#e07b24", paper: "#13162b", eyes: "#f2d046" },
  { kind: "effect", id: "fx-spooky", event: HALLOWEEN, name: "Spooky glow", description: "A purple haunt around your handle.", price: 250, className: "fx-spooky" },
  { kind: "title", id: "title-haunted", event: HALLOWEEN, name: "The Haunted Compiler", description: "Your code works and nobody knows why.", price: 150, title: "The Haunted Compiler" },
  // Christmas
  { kind: "frame", id: "frame-candy", event: CHRISTMAS, name: "Candy cane frame", description: "Red and white stripes.", price: 300, ring: "repeating-linear-gradient(45deg, #c4302b 0 5px, #ffffff 5px 10px)" },
  { kind: "skin", id: "skin-snow", event: CHRISTMAS, name: "Snowman invader", description: "White as fresh snow.", price: 350, ink: "#ffffff", paper: "#7fb8e0", eyes: "#13162b" },
  { kind: "title", id: "title-santa", event: CHRISTMAS, name: "Santa's Debugger", description: "Checks the code twice.", price: 150, title: "Santa's Debugger" },
  // Ramadan
  { kind: "frame", id: "frame-lantern", event: RAMADAN, name: "Lantern frame", description: "Gold on a night-blue sky.", price: 350, ring: "linear-gradient(135deg, #fff3b0, #f2b134 45%, #1c1640)", glow: "0 0 12px rgba(242,177,52,0.75)" },
  { kind: "skin", id: "skin-fanoos", event: RAMADAN, name: "Fanoos invader", description: "Glows like a Ramadan lantern.", price: 350, ink: "#f2b134", paper: "#1c1640", eyes: "#1c1640" },
  { kind: "effect", id: "fx-lantern", event: RAMADAN, name: "Lantern glow", description: "A warm golden glow.", price: 250, className: "fx-lantern" },
  { kind: "title", id: "title-suhoor", event: RAMADAN, name: "Suhoor Solver", description: "Solves between suhoor and fajr.", price: 150, title: "Suhoor Solver" },
  // Both Eids
  { kind: "frame", id: "frame-eid", event: EID, name: "Eid frame", description: "Confetti and gold for Eid.", price: 300, ring: "conic-gradient(#f2b134, #e0457b, #3ddc5f, #0085ca, #9a8ae6, #f2b134)", glow: "0 0 10px rgba(242,177,52,0.6)" },
  { kind: "title", id: "title-maamoul", event: ["eid-al-fitr"], name: "Maamoul Muncher", description: "Fuelled by Eid cookies.", price: 120, title: "Maamoul Muncher" },
  { kind: "title", id: "title-mansaf", event: ["eid-al-adha"], name: "Mansaf Master", description: "Three plates in, still solving.", price: 120, title: "Mansaf Master" },
  // Independence Day and Army Day
  { kind: "frame", id: "frame-jordan", event: JORDAN, name: "Jordan frame", description: "Black, white, green and red.", price: 300, ring: "conic-gradient(#ce1126 0 25%, #13162b 0 50%, #ffffff 0 75%, #007a3d 0)" },
  { kind: "title", id: "title-nashama", event: JORDAN, name: "Nashama Coder", description: "Codes for Jordan.", price: 150, title: "Nashama Coder" },
  // New Year
  { kind: "frame", id: "frame-fireworks", event: NEW_YEAR, name: "Fireworks frame", description: "Bursts of color at midnight.", price: 300, ring: "radial-gradient(circle, #f2d046, #e0457b 45%, #0085ca 70%, #9a8ae6)", glow: "0 0 14px rgba(224,69,123,0.6)" },
  { kind: "title", id: "title-new-rating", event: NEW_YEAR, name: "New Year, New Rating", description: "This is the year.", price: 150, title: "New Year, New Rating" },
  // The little ones
  { kind: "title", id: "title-fake-gm", event: ["april-fools"], name: "Totally Legit Grandmaster", description: "Trust me.", price: 100, title: "Totally Legit Grandmaster" },
  { kind: "title", id: "title-moms-favorite", event: ["mothers-day"], name: "Mom's Favorite Coder", description: "She said so.", price: 100, title: "Mom's Favorite Coder" },
  { kind: "title", id: "title-hard-worker", event: ["labour-day"], name: "Hard Worker", description: "Grinds even on Labour Day.", price: 100, title: "Hard Worker" },
);

/** "Halloween", "Eid al-Fitr or Eid al-Adha"… for an event item. */
export function eventLabel(event: Holiday[]) {
  return event.map((h) => LOOK_FX[h].label).join(" or ");
}

export const SLOT_LABELS: Record<Slot | "perk", string> = { frame: "FRAMES", skin: "AVATAR SKINS", effect: "NAME GLOWS", title: "TITLES", perk: "PERKS" };

export function storeItem(id: string | undefined | null) {
  return STORE_ITEMS.find((i) => i.id === id) ?? null;
}

/** The equipped item of a slot, if it still exists and is of that kind. */
export function equippedItem<K extends Slot>(equipped: Equipped | null | undefined, slot: K) {
  const item = storeItem(equipped?.[slot]);
  return item?.kind === slot ? (item as Extract<StoreItem, { kind: K }>) : null;
}
