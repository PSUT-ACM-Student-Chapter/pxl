import type { TourContext } from "./tours";

/** Surfaces where PXL Tips & Tricks can appear. */
export type TipSurface = "home" | "post-problem" | "post-form";

export type TipBadge = "PRO TIP" | "STUDENT" | "COACH" | "TRAINER" | "MANAGER" | "ADMIN";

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

export const ARENA_TIPS: ArenaTip[] = [
  {
    id: "cmd-k",
    icon: "⌨",
    badge: "PRO TIP",
    title: "Jump anywhere with Ctrl+K",
    text: "Press Ctrl+K (⌘K on Mac) on any page to search members, problems, or jump straight to any tab in milliseconds.",
    surfaces: ["home", "post-problem", "post-form"],
  },
  {
    id: "gitgud-by-letter",
    icon: "🎯",
    badge: "STUDENT",
    title: "Train without rating bias",
    text: "Use GitGud BY LETTER (like Div. 2 C/D) or a rating range to hide problem ratings until you solve — just like a real contest.",
    surfaces: ["home", "post-problem"],
    href: "/gitgud",
    hrefLabel: "OPEN GITGUD ▶",
    when: (ctx) => ctx.member,
  },
  {
    id: "double-week",
    icon: "⚡",
    badge: "STUDENT",
    title: "Double GP Week every month",
    text: "The last 7 days of every month (Amman time) award ×2 GP on GitGuds — stack a combo and skip rerolls for ×1.25 on top.",
    surfaces: ["home", "post-problem"],
    href: "/gitgud",
    hrefLabel: "ROLL A GITGUD ▶",
    when: (ctx) => ctx.member,
  },
  {
    id: "calendar-sync",
    icon: "📅",
    badge: "PRO TIP",
    title: "Auto-reminders for every round",
    text: "Subscribe once to the Arena calendar feed so your phone alerts you 1h and 10m before Codeforces, AtCoder, and Mini Divs.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/contests",
    hrefLabel: "CONTESTS ▶",
  },
  {
    id: "private-api-key",
    icon: "🔑",
    badge: "STUDENT",
    title: "Count your private group solves",
    text: "Solving ACM training sheets in private Codeforces groups? Add a read-only CF API key in Settings so those solves count here too.",
    surfaces: ["home", "post-problem"],
    href: "/me",
    hrefLabel: "ADD API KEY ▶",
    when: (ctx) => ctx.member,
  },
  {
    id: "connect-discord",
    icon: "💬",
    badge: "STUDENT",
    title: "Get instant Discord DM alerts",
    text: "Link your Discord account so PXL can DM you for 1v1 duels, new training sheets, and tournament matches.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/me#discord",
    hrefLabel: "LINK DISCORD ▶",
    when: (ctx) => ctx.member && !ctx.hasDiscord,
  },
  {
    id: "duel-a-friend",
    icon: "⚔",
    badge: "STUDENT",
    title: "Challenge a friend to a 1v1 duel",
    text: "Turn practice into a race: pick a rating or problem on /duels and see who lands AC first.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/duels",
    hrefLabel: "START A DUEL ▶",
    when: (ctx) => ctx.member,
  },
  {
    id: "join-coach-pool",
    icon: "🧑‍🏫",
    badge: "STUDENT",
    title: "Want structured guidance? Try Coach Mode",
    text: "Join the Coaching Pool to get paired with a senior PSUT coach for weekly training blocks, timed hints, and progress reviews.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/coach",
    hrefLabel: "OPEN COACHING ▶",
    when: (ctx) => ctx.member && !ctx.hasCoach && ctx.trainees.length === 0,
  },
  {
    id: "coach-timed-hints",
    icon: "💡",
    badge: "STUDENT",
    title: "Use timed hints instead of editorials",
    text: "In your Coaching Plan, start the study timer and unlock progressive hints gradually so you still earn the aha moment.",
    surfaces: ["home", "post-problem"],
    href: "/coach",
    hrefLabel: "MY PLAN ▶",
    when: (ctx) => ctx.hasCoach,
  },
  {
    id: "upsolve-after-rounds",
    icon: "📈",
    badge: "STUDENT",
    title: "Check Live Standings & Rounds Analysis",
    text: "After a Codeforces round, open Contests → Live to see PSUT First Bloods, solve rates, and which problems to upsolve next.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/contests?tab=live",
    hrefLabel: "LIVE STANDINGS ▶",
  },
  {
    id: "coach-bulk-blocks",
    icon: "▤",
    badge: "COACH",
    title: "Group problems into Training Blocks",
    text: "In a trainee's workspace, group problems into 2–4 week blocks and bulk-paste up to 30 CF links at once for automatic progress reports.",
    surfaces: ["home", "post-problem"],
    href: "/coach",
    hrefLabel: "COACH DASHBOARD ▶",
    when: (ctx) => ctx.trainees.length > 0,
  },
  {
    id: "trainer-clone-archive",
    icon: "📚",
    badge: "TRAINER",
    title: "Clone past lectures in seconds",
    text: "Open your track's Trainer Panel → ARCHIVE tab to reuse lectures, notes, and problem sets from earlier semesters.",
    surfaces: ["home", "post-form"],
    href: "/training",
    hrefLabel: "TRAINING ▶",
    when: (ctx) => ctx.trainerTracks.length > 0,
  },
  {
    id: "forms-templates",
    icon: "📋",
    badge: "MANAGER",
    title: "Save recurring forms as templates",
    text: "Turn any registration or feedback form into a reusable template and use Team Finder + Nudges to help solo registrants pair up.",
    surfaces: ["home", "post-form"],
    href: "/forms",
    hrefLabel: "OPEN FORMS ▶",
    when: (ctx) => ctx.formsManager,
  },
  {
    id: "hiit-draft-ahead",
    icon: "🌙",
    badge: "MANAGER",
    title: "Schedule HIIT days ahead of time",
    text: "Draft an entire HIIT sprint with progressive hints and next-day editorials in advance — upcoming days stay hidden until their date.",
    surfaces: ["home"],
    href: "/hiit/manage",
    hrefLabel: "MANAGE HIIT ▶",
    when: (ctx) => ctx.hiitManager,
  },
  {
    id: "admin-test-accounts",
    icon: "🧪",
    badge: "ADMIN",
    title: "Test safely with Ephemeral Accounts",
    text: "Use Admin → System → Test Accounts to preview any role, duel, or coaching flow with 1-click return to your admin session.",
    surfaces: ["home"],
    href: "/admin?section=system&tab=test-accounts",
    hrefLabel: "TEST ACCOUNTS ▶",
    when: (ctx) => ctx.isAdmin || ctx.isDeveloper,
  },
  {
    id: "admin-broadcast-preview",
    icon: "📣",
    badge: "ADMIN",
    title: "Check reach before broadcasting",
    text: "In Admin → Comms → Notifications, inspect the live In-App / Discord / Email reach preview before sending an announcement.",
    surfaces: ["home", "post-form"],
    href: "/admin?section=comms",
    hrefLabel: "COMMS ▶",
    when: (ctx) => ctx.isAdmin,
  },
];

/** Filter tips for the viewer's role/state and the requested UI surface. */
export function tipsForSurface(ctx: TourContext | null, surface: TipSurface): ArenaTip[] {
  return ARENA_TIPS.filter((tip) => {
    if (!tip.surfaces.includes(surface)) return false;
    if (!tip.when) return true;
    return ctx ? tip.when(ctx) : false;
  });
}

/** Pick a deterministic tip index for a given day/seed so homepage tips rotate gently each day. */
export function pickTipIndex(count: number, seed: number): number {
  if (count <= 0) return 0;
  return Math.abs(Math.floor(seed)) % count;
}
