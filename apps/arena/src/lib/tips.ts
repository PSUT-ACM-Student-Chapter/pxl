import type { TourContext } from "./tours";

/** Surfaces where PXL Tips & Tricks can appear. */
export type TipSurface = "home" | "post-problem" | "post-form" | "settings" | "notifications";

export type TipBadge = "PRO TIP" | "SETUP" | "STUDENT" | "COACH" | "TRAINER" | "MANAGER" | "ADMIN";

export type ArenaTip = {
  id: string;
  icon: string;
  badge: TipBadge;
  title: string;
  text: string;
  surfaces: TipSurface[];
  href?: string;
  hrefLabel?: string;
  external?: boolean;
  /** Optional predicate to tailor tips to the viewer's role and setup state. */
  when?: (ctx: TourContext) => boolean;
};

/**
 * Curated, high-signal shortlist of Arena tips (setup nudges + non-obvious shortcuts).
 * Kept intentionally small so tips stay helpful rather than noisy.
 */
export const ARENA_TIPS: ArenaTip[] = [
  {
    id: "setup-handle",
    icon: "🔗",
    badge: "SETUP",
    title: "Finish account setup",
    text: "Link your Codeforces handle in Settings to unlock scoreboards, GitGud, and Duels.",
    surfaces: ["home"],
    href: "/me",
    hrefLabel: "Settings",
    when: (ctx) => ctx.signedIn && !ctx.member,
  },
  {
    id: "connect-discord",
    icon: "💬",
    badge: "SETUP",
    title: "Connect Discord",
    text: "Link Discord for instant duel invites, coaching reminders, and round alerts.",
    surfaces: ["home", "settings"],
    href: "/me#discord",
    hrefLabel: "Connect",
    when: (ctx) => ctx.member && !ctx.hasDiscord,
  },
  {
    id: "private-api-key",
    icon: "🔑",
    badge: "SETUP",
    title: "Count private group solves",
    text: "Add a read-only CF API key in Settings so private ACM training sheets count on your profile.",
    surfaces: ["home"],
    href: "/me",
    hrefLabel: "Settings",
    when: (ctx) => ctx.member,
  },
  {
    id: "cmd-k",
    icon: "⌨",
    badge: "PRO TIP",
    title: "Quick jump with Ctrl+K",
    text: "Press Ctrl+K (⌘K on Mac) anywhere to search members, problems, or jump between pages.",
    surfaces: ["home"],
  },
  {
    id: "gitgud-by-letter",
    icon: "🎯",
    badge: "STUDENT",
    title: "Roll GitGud by letter",
    text: "Roll Div. 2 C/D without rating spoilers — split versions (C1/C2) keep your bonus.",
    surfaces: ["home"],
    href: "/gitgud",
    hrefLabel: "GitGud",
    when: (ctx) => ctx.member,
  },
  {
    id: "calendar-sync",
    icon: "📅",
    badge: "PRO TIP",
    title: "Subscribe to the contest calendar",
    text: "Sync the Arena calendar feed once to get automatic phone reminders before rounds.",
    surfaces: ["home"],
    href: "/contests",
    hrefLabel: "Contests",
  },
  {
    id: "coach-bulk-blocks",
    icon: "▤",
    badge: "COACH",
    title: "Bulk-add training blocks",
    text: "Paste up to 30 Codeforces links at once in Coach Mode and track idle trainees with Pulse.",
    surfaces: ["home"],
    href: "/coach",
    hrefLabel: "Coach",
    when: (ctx) => ctx.trainees.length > 0,
  },
  {
    id: "admin-test-accounts",
    icon: "🧪",
    badge: "ADMIN",
    title: "Preview roles safely",
    text: "Use Admin → System → Test Accounts for ephemeral sandbox sessions with 1-click return.",
    surfaces: ["home"],
    href: "/admin?section=system&tab=test-accounts",
    hrefLabel: "Test Accounts",
    when: (ctx) => ctx.isAdmin || ctx.isDeveloper,
  },
];

/** Filter tips for the viewer's role/state and the requested UI surface, resolving 1-click links where available. */
export function tipsForSurface(ctx: TourContext | null, surface: TipSurface): ArenaTip[] {
  return ARENA_TIPS.filter((tip) => {
    if (!tip.surfaces.includes(surface)) return false;
    if (!tip.when) return true;
    return ctx ? tip.when(ctx) : false;
  }).map((tip) => {
    if (tip.id === "connect-discord" && ctx?.discordOAuthReady) {
      return { ...tip, href: "/auth/discord?src=nudge", hrefLabel: "1-Click Connect", external: false };
    }
    return tip;
  });
}

/** Pick a deterministic tip index for a given day/seed so homepage tips rotate gently each day. */
export function pickTipIndex(count: number, seed: number): number {
  if (count <= 0 || !Number.isFinite(seed)) return 0;
  return Math.abs(Math.floor(seed)) % count;
}
