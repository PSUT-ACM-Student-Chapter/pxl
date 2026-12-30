// The PXL shop: cosmetics members buy with GIT GUD points (GP), from their
// profile → SHOP. Nothing here changes scores or ranks: it's all looks. Some
// items also need a goal reached first (a streak, gitguds solved, a rating…),
// so they're trophies as much as purchases. Holiday and season items (`event`)
// are only on sale during their holiday or season; whoever got one keeps it forever.
// Shared by the server (prices, buying) and the browser (previews).

import type { CSSProperties } from "react";
import { LOOK_FX, type Look } from "@pxl/ui/look-fx";

export type Slot = "frame" | "skin" | "name" | "effect" | "icon" | "title" | "banner" | "backdrop" | "badge" | "celebration";
export type Equipped = Partial<Record<Slot, string>>;
export type Rarity = "common" | "rare" | "epic" | "legendary";
export type GoalKind = "gitguds" | "streak" | "solved" | "daily" | "rating" | "level" | "duels" | "hiit" | "hiit_streak";
export type Goal = { kind: GoalKind; n: number };
export type ShopPrefs = { pinnedItemId?: string | null; packagePity?: number };

/** Multi-source spendable GP bonuses (never alters Gitgud leaderboard rankings). */
export const GP_BONUS_RATES = {
  daily: 15,
  /** Base GP per solved HIIT problem (upsolve or on-time). */
  hiit: 20,
  /** Extra bonus GP on top of base `hiit` when solved within the 24h on-time window (35 GP total). */
  hiitOnTime: 15,
  /** Milestone bonus GP per edition where the member reaches a 7-day HIIT streak. */
  hiitStreak7: 50,
  /** Milestone bonus GP per completed HIIT campaign (all scheduled days, >= 7 days). */
  hiitFinisher: 100,
  duelWin: 25,
  contest: 30,
} as const;

export type GpBonusBreakdown = {
  daily: number;
  hiit: number;
  duels: number;
  contests: number;
};

/** Compute total bonus spendable GP from non-Gitgud Arena activity counts. */
export function computeBonusGp(counts: {
  daily: number;
  hiit: number;
  hiitOnTime?: number;
  hiitStreak7?: number;
  hiitFinished?: number;
  duels: number;
  contests: number;
}): {
  total: number;
  breakdown: GpBonusBreakdown;
} {
  const clamp = (n: number | undefined) => Math.max(0, Math.floor(n ?? 0));
  const hiitBase = clamp(counts.hiit);
  // On-time count cannot exceed total HIIT solves.
  const hiitOnTime = Math.min(hiitBase, clamp(counts.hiitOnTime));
  const hiitStreak7 = clamp(counts.hiitStreak7);
  const hiitFinished = clamp(counts.hiitFinished);
  const breakdown: GpBonusBreakdown = {
    daily: clamp(counts.daily) * GP_BONUS_RATES.daily,
    hiit:
      hiitBase * GP_BONUS_RATES.hiit +
      hiitOnTime * GP_BONUS_RATES.hiitOnTime +
      hiitStreak7 * GP_BONUS_RATES.hiitStreak7 +
      hiitFinished * GP_BONUS_RATES.hiitFinisher,
    duels: clamp(counts.duels) * GP_BONUS_RATES.duelWin,
    contests: clamp(counts.contests) * GP_BONUS_RATES.contest,
  };
  return {
    total: breakdown.daily + breakdown.hiit + breakdown.duels + breakdown.contests,
    breakdown,
  };
}

type Base = { id: string; name: string; description: string; price: number; rarity: Rarity; goal?: Goal; event?: Look[] };
export type FrameItem = Base & { slot: "frame"; ring: string; glow?: string; anim?: "spin" | "pulse" | "glitch" };
export type SkinItem = Base & { slot: "skin"; ink: string; paper: string; eyes?: string };
export type NameItem = Base & { slot: "name"; color?: string; gradient?: string; anim?: boolean };
export type EffectItem = Base & { slot: "effect"; className: string };
export type IconItem = Base & { slot: "icon"; glyph: string };
export type TitleItem = Base & { slot: "title"; title: string };
export type BannerItem = Base & { slot: "banner"; background: string };
export type BadgeItem = Base & { slot: "badge"; glyph: string; color: string };
export type CelebrationKind = "confetti" | "fireworks" | "matrix" | "zoomies";
export type CelebrationItem = Base & { slot: "celebration"; effect: CelebrationKind; glyph: string; accent: string };
// Drawn faintly (BACKDROP_OPACITY) behind the player card, so use mid-tone colors that show in light and dark mode.
export type BackdropItem = Base & { slot: "backdrop"; pattern: string };
export type ShopItem = FrameItem | SkinItem | NameItem | EffectItem | IconItem | TitleItem | BannerItem | BackdropItem | BadgeItem | CelebrationItem;

export const SLOTS: { slot: Slot; label: string; hint: string }[] = [
  { slot: "frame", label: "OUTLINES", hint: "A ring around your avatar, everywhere it shows." },
  { slot: "name", label: "NAME COLORS", hint: "Paint your handle. Your rating still shows next to it." },
  { slot: "effect", label: "NAME GLOWS", hint: "A glow around your handle." },
  { slot: "icon", label: "ICONS", hint: "A little icon next to your name." },
  { slot: "title", label: "TITLES", hint: "« A title » under your name." },
  { slot: "celebration", label: "CELEBRATIONS", hint: "A retro AC celebration when you solve a Gitgud or Daily Gud (respects reduced motion)." },
  { slot: "skin", label: "AVATAR SKINS", hint: "New colors for your pixel invader." },
  { slot: "banner", label: "BANNERS", hint: "The band across the top of your player card." },
  { slot: "backdrop", label: "BACKDROPS", hint: "A faint pattern behind your player card. Faint on purpose: your stats stay easy to read." },
  { slot: "badge", label: "BADGES", hint: "Collectible emblems for your profile's collection." },
];

export const RARITY: Record<Rarity, { label: string; tone: string }> = {
  common: { label: "COMMON", tone: "bg-surface text-ink" },
  rare: { label: "RARE", tone: "bg-acm text-white" },
  epic: { label: "EPIC", tone: "bg-grape text-white" },
  legendary: { label: "LEGENDARY", tone: "bg-amber text-ink" },
};

export const GOALS: Record<GoalKind, (n: number) => string> = {
  gitguds: (n) => `Solve ${n} gitguds`,
  streak: (n) => `Reach a ${n}-day streak`,
  solved: (n) => `Solve ${n} problems on Codeforces`,
  daily: (n) => `Solve ${n} Daily Gud problems`,
  rating: (n) => `Reach ${n} Codeforces rating`,
  level: (n) => `Reach level ${n}`,
  duels: (n) => `Win ${n} duels`,
  hiit: (n) => `Solve ${n} HIIT daily problems`,
  hiit_streak: (n) => `Reach a ${n}-day HIIT streak`,
};

const RAINBOW = "conic-gradient(#808080, #008000, #03a89e, #0000ff, #aa00aa, #ff8c00, #ff0000, #808080)";

export const SHOP_ITEMS: ShopItem[] = [
  // ── Day-1 starter items (45–75 GP: reachable after just 1–2 solves) ──────
  { slot: "icon", id: "icon-spark", rarity: "common", price: 45, name: "First Spark", description: "Every grandmaster started with AC #1.", glyph: "✦" },
  { slot: "title", id: "title-freshman", rarity: "common", price: 50, name: "Fresh Compiler", description: "Zero warnings, pure vibes.", title: "Fresh Compiler" },
  { slot: "badge", id: "badge-first-ac", rarity: "common", price: 60, name: "Green Verdict", description: "That first Accepted hits different.", glyph: "✓", color: "#dcfce7" },
  { slot: "frame", id: "frame-starter", rarity: "common", price: 75, name: "Pixel Blue", description: "Clean retro border for Day 1.", ring: "linear-gradient(135deg, #7fd3ff, #0085ca 55%, #0b1f4b)" },

  // ── Exclusive HIIT milestone cosmetics (earned via HIIT daily consistency) ──
  { slot: "badge", id: "badge-hiit-moon", rarity: "rare", price: 180, name: "Lunar Crescent", description: "A question a day keeps the moon away.", glyph: "🌒", color: "#1e1b4b", goal: { kind: "hiit", n: 3 } },
  { slot: "frame", id: "frame-lunar", rarity: "rare", price: 250, name: "Crescent Halo", description: "Soft moonlight around your avatar, forged in HIIT.", ring: "linear-gradient(135deg, #e0e7ff, #6366f1 50%, #1e1b4b)", glow: "0 0 12px rgba(99,102,241,0.7)", goal: { kind: "hiit", n: 5 } },
  { slot: "title", id: "title-moon-dodger", rarity: "rare", price: 200, name: "Moon Dodger", description: "Consistent daily HIIT solver.", title: "Moon Dodger", goal: { kind: "hiit", n: 7 } },
  { slot: "banner", id: "banner-lunar-eclipse", rarity: "epic", price: 450, name: "Lunar Eclipse", description: "Midnight indigo horizon for 7-day HIIT streakers.", background: "linear-gradient(120deg, #0f172a 0%, #312e81 48%, #6366f1 78%, #f59e0b 100%)", goal: { kind: "hiit_streak", n: 7 } },
  { slot: "backdrop", id: "backdrop-moonlit-grid", rarity: "epic", price: 500, name: "Moonlit Grid", description: "Faint indigo starlight grid for dedicated HIIT regulars.", pattern: "radial-gradient(circle at 12px 12px, #6366f1 1.5px, transparent 1.5px) 0 0 / 24px 24px, linear-gradient(90deg, #818cf8 1px, transparent 1px) 0 0 / 24px 24px, linear-gradient(0deg, #818cf8 1px, transparent 1px) 0 0 / 24px 24px", goal: { kind: "hiit_streak", n: 14 } },

  // ── Solve celebration effects (played on Gitgud / Daily solves) ──────────
  { slot: "celebration", id: "celeb-confetti", rarity: "common", price: 65, name: "Pixel Confetti", description: "A crisp retro burst of ACM confetti on every AC.", effect: "confetti", glyph: "🎊", accent: "#0085ca" },
  { slot: "celebration", id: "celeb-fireworks", rarity: "rare", price: 250, name: "Pixel Fireworks", description: "Arcade starbursts across the screen when you crack a problem.", effect: "fireworks", glyph: "🎆", accent: "#f2b134" },
  { slot: "celebration", id: "celeb-matrix", rarity: "epic", price: 400, name: "CRT Matrix Burst", description: "Phosphor-green binary rain celebrating your AC.", effect: "matrix", glyph: "🟩", accent: "#3ddc5f" },
  { slot: "celebration", id: "celeb-zoomies", rarity: "legendary", price: 650, name: "Cat Zoomies Stampede", description: "PXL's cats sprint across the bottom of your screen in celebration.", effect: "zoomies", glyph: "🐾", accent: "#e0457b" },

  // ── Outlines: a ring around your avatar ──────────────────────────────────
  { slot: "frame", id: "frame-bronze", rarity: "common", price: 100, name: "Bronze outline", description: "Everyone starts somewhere.", ring: "linear-gradient(135deg, #f0c9a0, #b06b2f 50%, #6e3b14)" },
  { slot: "frame", id: "frame-silver", rarity: "common", price: 150, name: "Silver outline", description: "Polished and clean.", ring: "linear-gradient(135deg, #ffffff, #b8c0cc 50%, #6b7280)" },
  { slot: "frame", id: "frame-acm", rarity: "common", price: 150, name: "ACM outline", description: "The chapter's checkerboard.", ring: "conic-gradient(#0085ca 25%, #f5f0e3 0 50%, #0085ca 0 75%, #f5f0e3 0) 0 0 / 8px 8px" },
  { slot: "frame", id: "frame-gold", rarity: "rare", price: 300, name: "Gold outline", description: "A solid gold ring.", ring: "linear-gradient(135deg, #fff3b0, #f2b134 40%, #b8860b)", glow: "0 0 10px rgba(242,177,52,0.7)" },
  { slot: "frame", id: "frame-neon", rarity: "rare", price: 300, name: "Neon outline", description: "Phosphor green, straight from the CRT.", ring: "#3ddc5f", glow: "0 0 12px rgba(61,220,95,0.85)" },
  { slot: "frame", id: "frame-fire", rarity: "rare", price: 400, name: "Fire outline", description: "For people on a streak.", ring: "linear-gradient(0deg, #d7263d, #ff8c00 55%, #ffd34d)", glow: "0 0 12px rgba(255,120,0,0.7)" },
  { slot: "frame", id: "frame-ice", rarity: "rare", price: 400, name: "Ice outline", description: "Cool under pressure.", ring: "linear-gradient(135deg, #e8fbff, #7fd3ff 50%, #0085ca)", glow: "0 0 10px rgba(127,211,255,0.8)" },
  { slot: "frame", id: "frame-toxic", rarity: "rare", price: 350, name: "Toxic outline", description: "Radioactive. Handle with care.", ring: "repeating-linear-gradient(45deg, #b6ff00 0 6px, #13162b 6px 12px)", glow: "0 0 10px rgba(182,255,0,0.6)" },
  { slot: "frame", id: "frame-pulse", rarity: "epic", price: 700, name: "Heartbeat outline", description: "Red, and it beats.", ring: "#d7263d", glow: "0 0 14px rgba(215,38,61,0.8)", anim: "pulse" },
  { slot: "frame", id: "frame-glitch", rarity: "epic", price: 800, name: "Glitch outline", description: "Something's wrong with the signal.", ring: "linear-gradient(90deg, #ff00c8, #00e5ff)", anim: "glitch" },
  { slot: "frame", id: "frame-rainbow", rarity: "epic", price: 900, name: "Rank rainbow", description: "Every Codeforces rank color, spinning.", ring: RAINBOW, glow: "0 0 12px rgba(170,0,170,0.5)", anim: "spin" },
  { slot: "frame", id: "frame-galaxy", rarity: "legendary", price: 1800, name: "Galaxy outline", description: "A slowly turning galaxy.", ring: "conic-gradient(#0b1f4b, #5b4b9a, #e0457b, #f2b134, #3ddc5f, #0085ca, #0b1f4b)", glow: "0 0 16px rgba(91,75,154,0.8)", anim: "spin" },
  { slot: "frame", id: "frame-streak", rarity: "legendary", price: 1200, goal: { kind: "streak", n: 30 }, name: "Eternal flame", description: "Only for a 30-day streak. It never goes out.", ring: "linear-gradient(0deg, #8b0000, #ff4500 40%, #ffd34d)", glow: "0 0 18px rgba(255,69,0,0.9)", anim: "pulse" },
  { slot: "frame", id: "frame-expert", rarity: "legendary", price: 1000, goal: { kind: "rating", n: 1600 }, name: "Expert's ring", description: "Earned at Expert. Deep blue.", ring: "linear-gradient(135deg, #a6c8ff, #0000ff 55%, #00007a)", glow: "0 0 14px rgba(0,0,255,0.6)" },

  // ── Name colors ──────────────────────────────────────────────────────────
  { slot: "name", id: "name-sky", rarity: "common", price: 120, name: "Sky blue", description: "ACM blue.", color: "#0085ca" },
  { slot: "name", id: "name-mint", rarity: "common", price: 120, name: "Mint", description: "Fresh green.", color: "#16a34a" },
  { slot: "name", id: "name-coral", rarity: "common", price: 120, name: "Coral", description: "Warm and loud.", color: "#e0457b" },
  { slot: "name", id: "name-amber", rarity: "common", price: 120, name: "Amber", description: "Golden hour.", color: "#d97706" },
  { slot: "name", id: "name-sunset", rarity: "rare", price: 350, name: "Sunset", description: "Orange melting into pink.", gradient: "linear-gradient(90deg, #ff8c00, #e0457b)" },
  { slot: "name", id: "name-ocean", rarity: "rare", price: 350, name: "Deep ocean", description: "Teal into navy.", gradient: "linear-gradient(90deg, #03a89e, #0b1f4b)" },
  { slot: "name", id: "name-forest", rarity: "rare", price: 350, name: "Forest", description: "Lime into pine.", gradient: "linear-gradient(90deg, #84cc16, #166534)" },
  { slot: "name", id: "name-royal", rarity: "rare", price: 400, name: "Royal", description: "Purple and gold.", gradient: "linear-gradient(90deg, #5b4b9a, #f2b134)" },
  { slot: "name", id: "name-gold", rarity: "epic", price: 800, name: "Molten gold", description: "Shimmering gold that moves.", gradient: "linear-gradient(90deg, #b8860b, #fff3b0, #f2b134, #b8860b)", anim: true },
  { slot: "name", id: "name-vapor", rarity: "epic", price: 800, name: "Vaporwave", description: "Pink, cyan and purple, flowing.", gradient: "linear-gradient(90deg, #ff71ce, #01cdfe, #b967ff, #ff71ce)", anim: true },
  { slot: "name", id: "name-rainbow", rarity: "legendary", price: 2000, name: "Rank rainbow", description: "Every rank color, flowing through your name.", gradient: "linear-gradient(90deg, #808080, #008000, #03a89e, #0000ff, #aa00aa, #ff8c00, #ff0000, #808080)", anim: true },
  { slot: "name", id: "name-legend", rarity: "legendary", price: 1500, goal: { kind: "gitguds", n: 100 }, name: "Gitgud legend", description: "For 100 gitguds solved. Red into gold.", gradient: "linear-gradient(90deg, #d7263d, #ff8c00, #f2b134, #d7263d)", anim: true },

  // ── Name glows ───────────────────────────────────────────────────────────
  { slot: "effect", id: "fx-pixel", rarity: "common", price: 100, name: "Pixel shadow", description: "A chunky retro drop shadow.", className: "fx-pixel" },
  { slot: "effect", id: "fx-gold", rarity: "rare", price: 250, name: "Gold glow", description: "Your handle shines gold.", className: "fx-gold" },
  { slot: "effect", id: "fx-neon", rarity: "rare", price: 250, name: "Neon glow", description: "A green CRT glow.", className: "fx-neon" },
  { slot: "effect", id: "fx-ice", rarity: "rare", price: 250, name: "Frost glow", description: "An icy blue haze.", className: "fx-ice" },
  { slot: "effect", id: "fx-fire", rarity: "epic", price: 600, name: "Flicker flame", description: "Your handle flickers like fire.", className: "fx-fire" },
  { slot: "effect", id: "fx-sparkle", rarity: "epic", price: 650, name: "Sparkle", description: "A soft pulsing shine.", className: "fx-sparkle" },

  // ── Icons next to your name ──────────────────────────────────────────────
  { slot: "icon", id: "icon-coffee", rarity: "common", price: 100, name: "Coffee", description: "Fuelled by caffeine.", glyph: "☕" },
  { slot: "icon", id: "icon-cat", rarity: "common", price: 100, name: "Cat", description: "Sits on the keyboard.", glyph: "🐈" },
  { slot: "icon", id: "icon-penguin", rarity: "common", price: 100, name: "Penguin", description: "Linux user, obviously.", glyph: "🐧" },
  { slot: "icon", id: "icon-snake", rarity: "common", price: 100, name: "Python", description: "Indents with feeling.", glyph: "🐍" },
  { slot: "icon", id: "icon-owl", rarity: "common", price: 120, name: "Owl", description: "Solves at 3 AM.", glyph: "🦉" },
  { slot: "icon", id: "icon-clover", rarity: "common", price: 120, name: "Lucky clover", description: "Passes on pretests by luck.", glyph: "🍀" },
  { slot: "icon", id: "icon-bolt", rarity: "rare", price: 300, name: "Lightning", description: "Fast solves only.", glyph: "⚡" },
  { slot: "icon", id: "icon-rocket", rarity: "rare", price: 300, name: "Rocket", description: "Rating going up.", glyph: "🚀" },
  { slot: "icon", id: "icon-brain", rarity: "rare", price: 300, name: "Big brain", description: "Galaxy-brained observations.", glyph: "🧠" },
  { slot: "icon", id: "icon-target", rarity: "rare", price: 300, name: "Bullseye", description: "First try, every try.", glyph: "🎯" },
  { slot: "icon", id: "icon-sword", rarity: "rare", price: 350, goal: { kind: "duels", n: 5 }, name: "Duelist's sword", description: "For winning 5 duels.", glyph: "⚔️" },
  { slot: "icon", id: "icon-fire", rarity: "epic", price: 600, goal: { kind: "streak", n: 14 }, name: "On fire", description: "For a 14-day streak.", glyph: "🔥" },
  { slot: "icon", id: "icon-dragon", rarity: "epic", price: 800, name: "Dragon", description: "Hoards accepted verdicts.", glyph: "🐉" },
  { slot: "icon", id: "icon-gem", rarity: "epic", price: 800, name: "Diamond", description: "Unbreakable.", glyph: "💎" },
  { slot: "icon", id: "icon-crown", rarity: "legendary", price: 2500, name: "Crown", description: "Rule the scoreboards.", glyph: "👑" },
  { slot: "icon", id: "icon-star", rarity: "legendary", price: 1500, goal: { kind: "level", n: 10 }, name: "Gold star", description: "For reaching level 10.", glyph: "🌟" },

  // ── Titles ───────────────────────────────────────────────────────────────
  { slot: "title", id: "title-greedy", rarity: "common", price: 100, name: "Greedy Goblin", description: "Takes the best option. Every time.", title: "Greedy Goblin" },
  { slot: "title", id: "title-dp", rarity: "common", price: 100, name: "DP Demon", description: "Remembers everything.", title: "DP Demon" },
  { slot: "title", id: "title-graph", rarity: "common", price: 100, name: "Graph Ghost", description: "Haunts every edge.", title: "Graph Ghost" },
  { slot: "title", id: "title-math", rarity: "common", price: 100, name: "Math Wizard", description: "Proofs by intimidation.", title: "Math Wizard" },
  { slot: "title", id: "title-bits", rarity: "common", price: 100, name: "Bit Wizard", description: "XOR is a lifestyle.", title: "Bit Wizard" },
  { slot: "title", id: "title-binary", rarity: "common", price: 100, name: "Binary Bard", description: "Halves every problem.", title: "Binary Bard" },
  { slot: "title", id: "title-off-by-one", rarity: "common", price: 120, name: "Off-By-One", description: "Was it < or <=? Yes.", title: "Off-By-One" },
  { slot: "title", id: "title-tle", rarity: "common", price: 120, name: "TLE Survivor", description: "Optimized it at the last second.", title: "TLE Survivor" },
  { slot: "title", id: "title-owl", rarity: "rare", price: 250, name: "Night Owl", description: "Solves at 3 AM.", title: "Night Owl" },
  { slot: "title", id: "title-upsolver", rarity: "rare", price: 250, name: "Upsolve Machine", description: "Leaves nothing unsolved.", title: "Upsolve Machine" },
  { slot: "title", id: "title-speed", rarity: "rare", price: 300, name: "Speedrunner", description: "Gone before the timer starts.", title: "Speedrunner" },
  { slot: "title", id: "title-grinder", rarity: "epic", price: 600, goal: { kind: "gitguds", n: 25 }, name: "The Grinder", description: "For 25 gitguds solved.", title: "The Grinder" },
  { slot: "title", id: "title-daily", rarity: "epic", price: 600, goal: { kind: "daily", n: 50 }, name: "Daily Devotee", description: "For 50 Daily Gud problems.", title: "Daily Devotee" },
  { slot: "title", id: "title-thousand", rarity: "epic", price: 800, goal: { kind: "solved", n: 1000 }, name: "The Thousand", description: "For 1,000 problems solved on Codeforces.", title: "The Thousand" },
  { slot: "title", id: "title-legend", rarity: "legendary", price: 2000, goal: { kind: "level", n: 15 }, name: "Living Legend", description: "For reaching level 15.", title: "Living Legend" },
  { slot: "title", id: "title-cm", rarity: "legendary", price: 1500, goal: { kind: "rating", n: 1900 }, name: "Candidate Master", description: "Earned at 1900. The real deal.", title: "Candidate Master" },

  // ── Avatar skins ─────────────────────────────────────────────────────────
  { slot: "skin", id: "skin-crt", rarity: "common", price: 150, name: "CRT invader", description: "Green on black, like an old terminal.", ink: "#3ddc5f", paper: "#0f2a1a", eyes: "#0f2a1a" },
  { slot: "skin", id: "skin-ruby", rarity: "common", price: 150, name: "Ruby invader", description: "Deep red.", ink: "#d7263d", paper: "#ffe3e6" },
  { slot: "skin", id: "skin-ocean", rarity: "common", price: 150, name: "Ocean invader", description: "ACM blue on sky.", ink: "#005f91", paper: "#cfe8f7" },
  { slot: "skin", id: "skin-grape", rarity: "common", price: 150, name: "Grape invader", description: "Purple, for future candidate masters.", ink: "#5b4b9a", paper: "#efeaff" },
  { slot: "skin", id: "skin-mint", rarity: "rare", price: 300, name: "Mint invader", description: "Cool and fresh.", ink: "#0f766e", paper: "#ccfbf1" },
  { slot: "skin", id: "skin-ghost", rarity: "rare", price: 350, name: "Ghost invader", description: "Barely there.", ink: "#f5f0e3", paper: "#13162b", eyes: "#13162b" },
  { slot: "skin", id: "skin-sunset", rarity: "rare", price: 350, name: "Sunset invader", description: "Orange on dusk.", ink: "#ff8c00", paper: "#3b1f4a", eyes: "#3b1f4a" },
  { slot: "skin", id: "skin-gold", rarity: "epic", price: 700, name: "Golden invader", description: "Pure gold pixels.", ink: "#b8860b", paper: "#fff3c4" },
  { slot: "skin", id: "skin-void", rarity: "legendary", price: 1500, goal: { kind: "streak", n: 21 }, name: "Void invader", description: "For a 21-day streak. Stares back.", ink: "#e0457b", paper: "#000000", eyes: "#3ddc5f" },

  // ── Banners across your player card ──────────────────────────────────────
  { slot: "banner", id: "banner-acm", rarity: "common", price: 120, name: "ACM checkers", description: "Blue and cream, like the posters.", background: "conic-gradient(#0085ca 25%, #f5f0e3 0 50%, #0085ca 0 75%, #f5f0e3 0) 0 0 / 12px 12px" },
  { slot: "banner", id: "banner-stripes", rarity: "common", price: 120, name: "Hazard stripes", description: "Caution: grinding ahead.", background: "repeating-linear-gradient(45deg, #f2b134 0 10px, #13162b 10px 20px)" },
  { slot: "banner", id: "banner-sunset", rarity: "rare", price: 300, name: "Sunset", description: "Orange, pink and purple.", background: "linear-gradient(90deg, #ff8c00, #e0457b, #5b4b9a)" },
  { slot: "banner", id: "banner-matrix", rarity: "rare", price: 300, name: "Terminal", description: "Green rain on black.", background: "repeating-linear-gradient(90deg, #0f2a1a 0 6px, #3ddc5f 6px 8px)" },
  { slot: "banner", id: "banner-ocean", rarity: "rare", price: 300, name: "Ocean", description: "Waves of blue.", background: "repeating-radial-gradient(circle at 0 100%, #0085ca 0 8px, #cfe8f7 8px 16px)" },
  { slot: "banner", id: "banner-rainbow", rarity: "epic", price: 700, name: "Rank rainbow", description: "Every rank color in a row.", background: "linear-gradient(90deg, #808080, #008000, #03a89e, #0000ff, #aa00aa, #ff8c00, #ff0000)" },
  { slot: "banner", id: "banner-gold", rarity: "legendary", price: 1500, goal: { kind: "gitguds", n: 50 }, name: "Hall of fame", description: "For 50 gitguds solved. Pure gold.", background: "linear-gradient(90deg, #b8860b, #fff3b0, #f2b134, #fff3b0, #b8860b)" },

  // ── Backdrops behind your player card ────────────────────────────────────
  { slot: "backdrop", id: "backdrop-grid", rarity: "common", price: 150, name: "Graph paper", description: "For plotting your rating going up.", pattern: "linear-gradient(#0085ca 1px, transparent 1px) 0 0 / 16px 16px, linear-gradient(90deg, #0085ca 1px, transparent 1px) 0 0 / 16px 16px" },
  { slot: "backdrop", id: "backdrop-dots", rarity: "common", price: 150, name: "Polka dots", description: "Cheerful, like an AC on the first try.", pattern: "radial-gradient(#e0457b 0 3px, transparent 4px) 0 0 / 20px 20px" },
  { slot: "backdrop", id: "backdrop-checkers", rarity: "common", price: 180, name: "Checkerboard", description: "Your move.", pattern: "conic-gradient(#5b4b9a 25%, transparent 0 50%, #5b4b9a 0 75%, transparent 0) 0 0 / 28px 28px" },
  { slot: "backdrop", id: "backdrop-waves", rarity: "rare", price: 300, name: "Ripples", description: "Rings spreading out from the corner.", pattern: "repeating-radial-gradient(circle at 0 100%, #0085ca 0 6px, transparent 6px 18px)" },
  { slot: "backdrop", id: "backdrop-circuit", rarity: "rare", price: 350, name: "Circuit board", description: "Traces and solder points.", pattern: "radial-gradient(#3ddc5f 0 3px, transparent 4px) 0 0 / 40px 28px, repeating-linear-gradient(90deg, #3ddc5f 0 2px, transparent 2px 40px), repeating-linear-gradient(0deg, #3ddc5f 0 2px, transparent 2px 28px)" },
  { slot: "backdrop", id: "backdrop-sunburst", rarity: "epic", price: 700, name: "Sunburst", description: "Rays from behind your avatar.", pattern: "repeating-conic-gradient(from 0deg at 10% 50%, #f2b134 0 8deg, transparent 0 16deg)" },
  { slot: "backdrop", id: "backdrop-stars", rarity: "epic", price: 800, name: "Starfield", description: "A sky full of tiny stars.", pattern: "radial-gradient(#f2b134 0 2px, transparent 3px) 0 0 / 34px 30px, radial-gradient(#0085ca 0 1.5px, transparent 2.5px) 17px 15px / 34px 30px, radial-gradient(#e0457b 0 1px, transparent 2px) 8px 22px / 26px 26px" },
  { slot: "backdrop", id: "backdrop-rainbow", rarity: "legendary", price: 1600, name: "Rank rainbow", description: "Every rank color, washed across your card.", pattern: "linear-gradient(100deg, #808080, #008000, #03a89e, #0000ff, #aa00aa, #ff8c00, #ff0000)" },

  // ── Collectible badges ───────────────────────────────────────────────────
  { slot: "badge", id: "badge-hello", rarity: "common", price: 100, name: "Hello World", description: "Where it all started.", glyph: "👋", color: "#cfe8f7" },
  { slot: "badge", id: "badge-bug", rarity: "common", price: 100, name: "Bug Squasher", description: "It's not a bug, it's a feature.", glyph: "🐞", color: "#ffe3e6" },
  { slot: "badge", id: "badge-pizza", rarity: "common", price: 100, name: "Contest Pizza", description: "The real reason we came.", glyph: "🍕", color: "#fde68a" },
  { slot: "badge", id: "badge-keyboard", rarity: "common", price: 120, name: "Mechanical Keyboard", description: "Clicky.", glyph: "⌨️", color: "#e5e7eb" },
  { slot: "badge", id: "badge-trophy", rarity: "rare", price: 300, name: "Trophy Hunter", description: "Collects everything.", glyph: "🏆", color: "#fff3b0" },
  { slot: "badge", id: "badge-dice", rarity: "rare", price: 300, name: "Random Seed", description: "srand(time(0)).", glyph: "🎲", color: "#efeaff" },
  { slot: "badge", id: "badge-tree", rarity: "rare", price: 350, name: "Segment Tree", description: "Range queries in your sleep.", glyph: "🌳", color: "#dcfce7" },
  { slot: "badge", id: "badge-moon", rarity: "rare", price: 350, name: "Moonlight Coder", description: "Coding under the moon.", glyph: "🌙", color: "#1c1640" },
  { slot: "badge", id: "badge-unicorn", rarity: "epic", price: 800, name: "Unicorn", description: "Accepted on the first submit.", glyph: "🦄", color: "#fbcfe8" },
  { slot: "badge", id: "badge-daily", rarity: "epic", price: 600, goal: { kind: "daily", n: 20 }, name: "Daily Regular", description: "For 20 Daily Gud problems.", glyph: "📅", color: "#cfe8f7" },
  { slot: "badge", id: "badge-hundred", rarity: "legendary", price: 1500, goal: { kind: "gitguds", n: 100 }, name: "Centurion", description: "For 100 gitguds solved.", glyph: "💯", color: "#fff3b0" },
  { slot: "badge", id: "badge-duel", rarity: "legendary", price: 1200, goal: { kind: "duels", n: 20 }, name: "Arena Champion", description: "For winning 20 duels.", glyph: "🥇", color: "#fde68a" },
];

// Limited editions: only on sale during their holidays.
SHOP_ITEMS.push(
  { slot: "frame", id: "frame-pumpkin", event: ["halloween"], rarity: "rare", price: 300, name: "Pumpkin outline", description: "Orange and black, like a jack-o'-lantern.", ring: "repeating-conic-gradient(#e07b24 0 30deg, #13162b 0 60deg)", glow: "0 0 10px rgba(224,123,36,0.7)" },
  { slot: "icon", id: "icon-ghost", event: ["halloween"], rarity: "rare", price: 250, name: "Ghost", description: "Boo.", glyph: "👻" },
  { slot: "frame", id: "frame-candy", event: ["christmas"], rarity: "rare", price: 300, name: "Candy cane outline", description: "Red and white stripes.", ring: "repeating-linear-gradient(45deg, #c4302b 0 5px, #ffffff 5px 10px)" },
  { slot: "icon", id: "icon-snowman", event: ["christmas"], rarity: "rare", price: 250, name: "Snowman", description: "Cool code only.", glyph: "⛄" },
  { slot: "frame", id: "frame-lantern", event: ["ramadan"], rarity: "rare", price: 350, name: "Lantern outline", description: "Gold on a night-blue sky.", ring: "linear-gradient(135deg, #fff3b0, #f2b134 45%, #1c1640)", glow: "0 0 12px rgba(242,177,52,0.75)" },
  { slot: "title", id: "title-suhoor", event: ["ramadan"], rarity: "rare", price: 200, name: "Suhoor Solver", description: "Solves between suhoor and fajr.", title: "Suhoor Solver" },
  { slot: "frame", id: "frame-eid", event: ["eid-al-fitr", "eid-al-adha"], rarity: "rare", price: 300, name: "Eid outline", description: "Confetti and gold for Eid.", ring: "conic-gradient(#f2b134, #e0457b, #3ddc5f, #0085ca, #9a8ae6, #f2b134)", glow: "0 0 10px rgba(242,177,52,0.6)" },
  { slot: "frame", id: "frame-jordan", event: ["independence-day", "army-day"], rarity: "rare", price: 300, name: "Jordan outline", description: "Black, white, green and red.", ring: "conic-gradient(#ce1126 0 25%, #13162b 0 50%, #ffffff 0 75%, #007a3d 0)" },
  { slot: "title", id: "title-nashama", event: ["independence-day", "army-day"], rarity: "rare", price: 200, name: "Nashama Coder", description: "Codes for Jordan.", title: "Nashama Coder" },
  { slot: "banner", id: "banner-fireworks", event: ["new-year"], rarity: "rare", price: 300, name: "Fireworks", description: "Bursts of color at midnight.", background: "radial-gradient(circle at 20% 50%, #f2d046 0 6px, transparent 7px), radial-gradient(circle at 60% 40%, #e0457b 0 6px, transparent 7px), radial-gradient(circle at 85% 60%, #0085ca 0 6px, transparent 7px), #0b1f4b" },
  { slot: "title", id: "title-fake-gm", event: ["april-fools"], rarity: "common", price: 100, name: "Totally Legit Grandmaster", description: "Trust me.", title: "Totally Legit Grandmaster" },

  // Winter (December to February in Amman).
  { slot: "icon", id: "icon-snowflake", event: ["winter"], rarity: "common", price: 120, name: "Snowflake", description: "No two solutions alike.", glyph: "❄️" },
  { slot: "title", id: "title-cold-start", event: ["winter"], rarity: "common", price: 120, name: "Cold Start", description: "Slow first submit, then unstoppable.", title: "Cold Start" },
  { slot: "badge", id: "badge-scarf", event: ["winter"], rarity: "common", price: 100, name: "Warm Scarf", description: "Coding in a cold lab.", glyph: "🧣", color: "#ffe3e6" },
  { slot: "frame", id: "frame-frost", event: ["winter"], rarity: "rare", price: 350, name: "Frost outline", description: "Ice crystals all the way round.", ring: "repeating-conic-gradient(#ffffff 0 15deg, #9fdcff 0 30deg)", glow: "0 0 10px rgba(159,220,255,0.85)" },
  { slot: "name", id: "name-icicle", event: ["winter"], rarity: "rare", price: 350, name: "Icicle", description: "Ice blue, glinting.", gradient: "linear-gradient(90deg, #0085ca, #7fd3ff, #c7ecff, #0085ca)", anim: true },
  { slot: "skin", id: "skin-frost", event: ["winter"], rarity: "rare", price: 300, name: "Frost invader", description: "Ice blue on a winter night.", ink: "#9fdcff", paper: "#0b1f4b", eyes: "#0b1f4b" },
  { slot: "banner", id: "banner-snowfall", event: ["winter"], rarity: "rare", price: 300, name: "Snowfall", description: "Flakes falling on a night sky.", background: "radial-gradient(circle, #ffffff 0 2px, transparent 3px) 0 0 / 14px 14px, radial-gradient(circle, #cfe8f7 0 1px, transparent 2px) 7px 7px / 14px 14px, #0b1f4b" },
  { slot: "backdrop", id: "backdrop-snow", event: ["winter"], rarity: "rare", price: 300, name: "Snowdrift", description: "Flakes drifting behind your card.", pattern: "radial-gradient(#7fd3ff 0 3px, transparent 4px) 0 0 / 24px 24px, radial-gradient(#0085ca 0 2px, transparent 3px) 12px 12px / 24px 24px" },
  { slot: "frame", id: "frame-aurora", event: ["winter"], rarity: "epic", price: 800, name: "Aurora outline", description: "Northern lights, slowly turning.", ring: "conic-gradient(#3ddc5f, #03a89e, #5b4b9a, #e0457b, #3ddc5f)", glow: "0 0 14px rgba(61,220,95,0.6)", anim: "spin" },

  // Christmas (20 to 30 December, like its decorations).
  { slot: "icon", id: "icon-present", event: ["christmas"], rarity: "common", price: 120, name: "Present", description: "It's an AC. It's always an AC.", glyph: "🎁" },
  { slot: "badge", id: "badge-stocking", event: ["christmas"], rarity: "common", price: 100, name: "Stocking", description: "Hung by the monitor with care.", glyph: "🧦", color: "#ffe3e6" },
  { slot: "icon", id: "icon-tree", event: ["christmas"], rarity: "rare", price: 250, name: "Christmas tree", description: "A segment tree, decorated.", glyph: "🎄" },
  { slot: "title", id: "title-santa", event: ["christmas"], rarity: "rare", price: 200, name: "Santa's Helper", description: "Delivers accepted verdicts on time.", title: "Santa's Helper" },
  { slot: "skin", id: "skin-elf", event: ["christmas"], rarity: "rare", price: 300, name: "Elf invader", description: "Green, with rosy eyes.", ink: "#1f8a3b", paper: "#fff4e0", eyes: "#c4302b" },
  { slot: "banner", id: "banner-lights", event: ["christmas"], rarity: "rare", price: 300, name: "Fairy lights", description: "A string of colored bulbs.", background: "radial-gradient(circle at 10% 60%, #d7263d 0 4px, transparent 5px), radial-gradient(circle at 30% 40%, #f2d046 0 4px, transparent 5px), radial-gradient(circle at 50% 60%, #3ddc5f 0 4px, transparent 5px), radial-gradient(circle at 70% 40%, #0085ca 0 4px, transparent 5px), radial-gradient(circle at 90% 60%, #e0457b 0 4px, transparent 5px), #13162b" },
  { slot: "frame", id: "frame-wreath", event: ["christmas"], rarity: "epic", price: 700, name: "Wreath outline", description: "Pine green with red berries.", ring: "repeating-conic-gradient(#1f8a3b 0 24deg, #c4302b 0 30deg)", glow: "0 0 12px rgba(242,208,70,0.6)", anim: "pulse" },
  { slot: "backdrop", id: "backdrop-candy", event: ["christmas"], rarity: "rare", price: 300, name: "Wrapping paper", description: "Red and green stripes, like a present.", pattern: "repeating-linear-gradient(45deg, #c4302b 0 10px, transparent 10px 20px, #1f8a3b 20px 30px, transparent 30px 40px)" },
  { slot: "name", id: "name-tinsel", event: ["christmas"], rarity: "epic", price: 700, name: "Tinsel", description: "Red, gold and green, shimmering.", gradient: "linear-gradient(90deg, #c4302b, #f2b134, #1f8a3b, #c4302b)", anim: true },
);

/** How strongly a backdrop shows over the card's own background: low enough that text on top stays easy to read. */
export const BACKDROP_OPACITY = 0.16;

export function shopItem(id: string | undefined | null) {
  return SHOP_ITEMS.find((i) => i.id === id) ?? null;
}

/** The equipped item of a slot, if it still exists and fits that slot. */
export function equippedItem<S extends Slot>(equipped: Equipped | null | undefined, slot: S) {
  const item = shopItem(equipped?.[slot]);
  return item && item.slot === slot ? (item as Extract<ShopItem, { slot: S }>) : null;
}

/** Inline style for a painted name ({} without one). Gradients fill the letters. */
export function nameStyle(item: NameItem | null | undefined): CSSProperties {
  if (!item) return {};
  if (item.gradient) return { backgroundImage: item.gradient, backgroundSize: item.anim ? "200% 100%" : undefined, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" };
  return { color: item.color };
}

/** "Halloween or Christmas"… for a holiday or season item. */
export function eventLabel(event: Look[]) {
  return event.map((h) => LOOK_FX[h].label).join(" or ");
}

/** This week's three featured items (the same for everyone; they change every Sunday), 25% off. */
export const FEATURED_OFF = 0.25;
export function featuredIds(weekKey: string) {
  let h = 2166136261;
  for (const c of weekKey) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const pool = SHOP_ITEMS.filter((i) => !i.event && !i.goal && i.rarity !== "common");
  const picks: string[] = [];
  for (let k = 0; picks.length < 3 && k < 50; k++) {
    h = Math.imul(h ^ k, 16777619) >>> 0;
    const id = pool[h % pool.length].id;
    if (!picks.includes(id)) picks.push(id);
  }
  return picks;
}

// Mystery packages: a random item you don't own yet. The odds go by price
// (1 / price), so cheap items come up most and the priciest are rare finds:
// with today's catalog about 71% common, 24.5% rare, 4% epic, 0.3% legendary.
// 200 GP is about what a first package is worth on average; since packages never
// repeat an item, later ones are worth more (decided on purpose, 2026-12).
export const PACKAGE_PRICE = 200;

/** What a package can give: items on sale now, without a goal (those stay trophies), that you don't own. */
export function packagePool<T extends ShopItem & { onSale: boolean }>(items: T[], owned: Set<string>) {
  return items.filter((i) => i.onSale && !i.goal && !owned.has(i.id));
}

/** Each item's chance in a package: proportional to 1 / its normal price. */
export function packageOdds<T extends { price: number }>(pool: T[]) {
  const total = pool.reduce((s, i) => s + 1 / i.price, 0);
  return pool.map((item) => ({ item, chance: 1 / item.price / total }));
}

/** The item a roll in [0, 1) lands on (null for an empty pool). */
export function pickFromPackage<T extends { price: number }>(pool: T[], roll: number): T | null {
  let left = roll;
  for (const { item, chance } of packageOdds(pool)) {
    left -= chance;
    if (left < 0) return item;
  }
  return pool.at(-1) ?? null; // float rounding at roll ≈ 1
}

/** Guaranteed Rare+ (Rare, Epic, or Legendary) on every Nth Mystery Package open. */
export const MYSTERY_PITY_THRESHOLD = 4;

/**
 * Roll a Mystery Package item with fair Rare+ pity: if the player has opened
 * `MYSTERY_PITY_THRESHOLD - 1` consecutive Common items and at least one
 * Rare/Epic/Legendary item remains unowned in the pool, restrict this roll to Rare+.
 */
export function pickFromPackageWithPity<T extends { price: number; rarity: Rarity }>(
  pool: T[],
  roll: number,
  pityCount: number,
): { item: T | null; pityTriggered: boolean; nextPity: number } {
  if (pool.length === 0) return { item: null, pityTriggered: false, nextPity: Math.max(0, pityCount) };
  const rarePlusPool = pool.filter((i) => i.rarity !== "common");
  const pityTriggered = pityCount >= MYSTERY_PITY_THRESHOLD - 1 && rarePlusPool.length > 0;
  const effectivePool = pityTriggered ? rarePlusPool : pool;
  const item = pickFromPackage(effectivePool, roll);
  if (!item) return { item: null, pityTriggered: false, nextPity: Math.max(0, pityCount) };
  const nextPity = item.rarity === "common" ? Math.min(MYSTERY_PITY_THRESHOLD - 1, Math.max(0, pityCount) + 1) : 0;
  return { item, pityTriggered, nextPity };
}

export type PostSolveShopNudge = {
  text: string;
  href: string;
  cta: string;
};

export type PinnedShopTarget = {
  id: string;
  name: string;
  cost: number;
};

/**
 * Resolve a member's pinned regular Shop item from today's catalog.
 * Returns null if unpinned, already owned, off-sale, or missing.
 */
export function resolvePinnedShopTarget<T extends { id: string; name: string; cost: number; onSale: boolean }>(
  pinnedItemId: string | null | undefined,
  catalog: readonly T[],
  ownedIds?: ReadonlySet<string>,
): PinnedShopTarget | null {
  if (!pinnedItemId) return null;
  if (ownedIds?.has(pinnedItemId)) return null;
  const item = catalog.find((i) => i.id === pinnedItemId && i.onSale);
  return item ? { id: item.id, name: item.name, cost: item.cost } : null;
}

/**
 * Build one cheerful, clutter-free post-solve Shop micro-nudge based on the
 * member's updated spendable balance and optional pinned dream item.
 */
export function buildPostSolveShopNudge(input: {
  balance: number;
  ownedIds: ReadonlySet<string>;
  pinnedItemId?: string | null;
  catalog: readonly { id: string; name: string; cost: number; onSale: boolean; goal?: Goal }[];
}): PostSolveShopNudge | null {
  const { balance, ownedIds, pinnedItemId, catalog } = input;
  const resolvedPinned = resolvePinnedShopTarget(pinnedItemId, catalog, ownedIds);
  if (resolvedPinned) {
    if (balance >= resolvedPinned.cost) {
      return { text: `Enough for ${resolvedPinned.name}`, href: "/shop", cta: "Try it on →" };
    }
    const away = resolvedPinned.cost - balance;
    return { text: `${away} GP away from ${resolvedPinned.name}`, href: "/shop", cta: "View Shop →" };
  }
  const hasPackageItems = catalog.some((i) => i.onSale && !i.goal && !ownedIds.has(i.id));
  if (balance >= PACKAGE_PRICE && hasPackageItems) {
    return { text: "Enough for a Mystery Package", href: "/shop#mystery-package", cta: "Unzip one →" };
  }
  // Find the cheapest affordable unowned starter/regular item or closest next unlock.
  const buyable = catalog
    .filter((i) => i.onSale && !i.goal && !ownedIds.has(i.id))
    .sort((a, b) => a.cost - b.cost);
  const affordable = buyable.find((i) => balance >= i.cost);
  if (affordable) {
    return { text: `Enough for ${affordable.name}`, href: "/shop", cta: "Try it on →" };
  }
  const closest = buyable[0];
  if (closest) {
    const away = closest.cost - balance;
    return { text: `${away} GP away from ${closest.name}`, href: "/shop", cta: "Shop →" };
  }
  return null;
}
