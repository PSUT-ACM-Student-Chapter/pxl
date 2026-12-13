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

export const ARENA_TIPS: ArenaTip[] = [
  // --- Account setup, Discord & Notifications ---
  {
    id: "setup-handle",
    icon: "🔗",
    badge: "SETUP",
    title: "Finish setting up your account",
    text: "Link your Codeforces handle and pick your batch in Settings to unlock scoreboards, GitGud, Daily Gud, Duels, and Coach Mode.",
    surfaces: ["home"],
    href: "/me",
    hrefLabel: "SETUP ACCOUNT ▶",
    when: (ctx) => ctx.signedIn && !ctx.member,
  },
  {
    id: "connect-discord",
    icon: "💬",
    badge: "SETUP",
    title: "Connect Discord for instant DMs",
    text: "Link your Discord account so PXL can DM you for 1v1 duels, new training sheets, coaching reminders, and tournament matches.",
    surfaces: ["home", "post-problem", "post-form", "settings", "notifications"],
    href: "/me#discord",
    hrefLabel: "CONNECT DISCORD ▶",
    when: (ctx) => ctx.member && !ctx.hasDiscord,
  },
  {
    id: "notifications-control",
    icon: "🔔",
    badge: "SETUP",
    title: "Customize your notifications & browser push",
    text: "Enable browser push alerts and pick exactly which events notify you in-app, on Discord, or by email — mute anything noisy.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/notifications",
    hrefLabel: "NOTIFICATIONS ▶",
    when: (ctx) => ctx.signedIn,
  },
  {
    id: "settings-push-and-inbox",
    icon: "📱",
    badge: "PRO TIP",
    title: "Turn on push & jump to your Inbox anytime",
    text: "Enable browser or phone push under Notifications below so duels and reminders reach you even when the tab is closed — and hit INBOX above to read all alerts.",
    surfaces: ["settings"],
    href: "/notifications",
    hrefLabel: "OPEN INBOX ▶",
    when: (ctx) => ctx.signedIn,
  },
  {
    id: "notifications-push-guide",
    icon: "📱",
    badge: "PRO TIP",
    title: "Get alerts even when the browser is closed",
    text: "Tap Enable Push above to receive instant phone & desktop alerts. On iPhone/iPad, use Share → Add to Home Screen first, then open Arena from there.",
    surfaces: ["notifications"],
    href: "/me#notifications",
    hrefLabel: "ALERT SETTINGS ▶",
    when: (ctx) => ctx.signedIn,
  },
  {
    id: "notifications-mute-tracks",
    icon: "🔕",
    badge: "PRO TIP",
    title: "Mute noisy categories or training tracks",
    text: "Too many pings? Open Settings to toggle individual topics, mute specific training tracks, or switch between Simple and Advanced channel controls.",
    surfaces: ["notifications"],
    href: "/me#notifications",
    hrefLabel: "CUSTOMIZE ▶",
    when: (ctx) => ctx.signedIn,
  },
  {
    id: "private-api-key",
    icon: "🔑",
    badge: "SETUP",
    title: "Count your private group solves",
    text: "Solving ACM training sheets in private Codeforces groups? Add a read-only CF API key in Settings so those solves count on your profile too.",
    surfaces: ["home", "post-problem"],
    href: "/me",
    hrefLabel: "ADD API KEY ▶",
    when: (ctx) => ctx.member,
  },

  // --- GitGud & Daily Practice ---
  {
    id: "gitgud-by-letter",
    icon: "🎯",
    badge: "STUDENT",
    title: "GitGud without rating bias",
    text: "Roll BY LETTER (like Div. 2 C/D) or a rating range to hide problem ratings until you solve — and switch split versions (C1/C2) without losing your bonus.",
    surfaces: ["home", "post-problem"],
    href: "/gitgud",
    hrefLabel: "OPEN GITGUD ▶",
    when: (ctx) => ctx.member,
  },
  {
    id: "double-week",
    icon: "⚡",
    badge: "STUDENT",
    title: "Stack GitGud combos & Double GP Week",
    text: "The last 7 days of every month (Amman time) award ×2 GP on GitGuds — keep your combo alive and skip rerolls for ×1.25 on top.",
    surfaces: ["home", "post-problem"],
    href: "/gitgud",
    hrefLabel: "ROLL A GITGUD ▶",
    when: (ctx) => ctx.member,
  },
  {
    id: "daily-gud",
    icon: "🌅",
    badge: "STUDENT",
    title: "Race PSUT on today's Daily Gud",
    text: "Four shared problems drop every midnight Amman time (warm-up to hard). Solve fast to claim PSUT First Blood and climb the daily calendar.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/daily",
    hrefLabel: "TODAY'S DAILY ▶",
  },
  {
    id: "hiit-sprint",
    icon: "🌙",
    badge: "STUDENT",
    title: "Build consistency with HIIT",
    text: "One curated problem a day with progressive hints, next-day editorials, and a streak board — great for staying sharp between rounds.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/hiit",
    hrefLabel: "OPEN HIIT ▶",
  },

  // --- Live Rounds & Contests ---
  {
    id: "live-standings",
    icon: "🔴",
    badge: "PRO TIP",
    title: "Follow PSUT live during rounds",
    text: "Open Contests → Live during or right after a Codeforces round for PSUT standings, First Bloods, problem solve rates, and Rounds Analysis.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/contests?tab=live",
    hrefLabel: "LIVE STANDINGS ▶",
  },
  {
    id: "calendar-sync",
    icon: "📅",
    badge: "PRO TIP",
    title: "Never miss a round with calendar sync",
    text: "Subscribe once to the Arena calendar feed so your phone reminds you 1h and 10m before Codeforces, AtCoder, and PSUT Mini Divs.",
    surfaces: ["home", "post-problem", "post-form", "notifications"],
    href: "/contests",
    hrefLabel: "CONTESTS ▶",
  },

  // --- Coach Mode ---
  {
    id: "join-coach-pool",
    icon: "🧑‍🏫",
    badge: "STUDENT",
    title: "Level up faster with Coach Mode",
    text: "Join the Coaching Pool to get paired with a senior PSUT coach for structured training blocks, timed hints, goals, and contest rules.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/coach",
    hrefLabel: "OPEN COACHING ▶",
    when: (ctx) => ctx.member && !ctx.hasCoach && ctx.trainees.length === 0,
  },
  {
    id: "coach-timed-hints",
    icon: "💡",
    badge: "STUDENT",
    title: "Use Coach Mode timed hints & study timer",
    text: "In your Coaching Plan, start the study timer, hide problem ratings, unlock hints gradually, and save takeaways to export a PDF cheat sheet.",
    surfaces: ["home", "post-problem"],
    href: "/coach",
    hrefLabel: "MY PLAN ▶",
    when: (ctx) => ctx.hasCoach,
  },
  {
    id: "coach-bulk-blocks",
    icon: "▤",
    badge: "COACH",
    title: "Coach smarter with Training Blocks & Pulse",
    text: "Group problems into 2–4 week blocks, bulk-paste up to 30 CF links at once, add timed hints, and use Pulse alerts to spot idle trainees early.",
    surfaces: ["home", "post-problem"],
    href: "/coach",
    hrefLabel: "COACH DASHBOARD ▶",
    when: (ctx) => ctx.trainees.length > 0,
  },

  // --- Other Core Arena Features ---
  {
    id: "training-tracks",
    icon: "📚",
    badge: "STUDENT",
    title: "Follow structured Training Tracks",
    text: "Browse PSUT ACM's lectures from beginner to regional level with live notes, starter code, progressive hints, and XP progression.",
    surfaces: ["home", "post-form"],
    href: "/training",
    hrefLabel: "TRAINING ▶",
  },
  {
    id: "duel-and-minidiv",
    icon: "⚔",
    badge: "STUDENT",
    title: "Challenge friends in 1v1 Duels & Mini Divs",
    text: "Turn practice into a race: start a 1v1 duel on any rating or problem, or host a custom PSUT Mini Div with your friends.",
    surfaces: ["home", "post-problem", "post-form"],
    href: "/duels",
    hrefLabel: "OPEN DUELS ▶",
    when: (ctx) => ctx.member,
  },
  {
    id: "stalk-and-upsolve",
    icon: "🔍",
    badge: "STUDENT",
    title: "See what teammates solve with Stalk",
    text: "Check recent PSUT solves on /stalk and your profile's Upsolve & Topic Progress tabs to spot weak topics and pick your next problem.",
    surfaces: ["home", "post-problem"],
    href: "/stalk",
    hrefLabel: "OPEN STALK ▶",
    when: (ctx) => ctx.member,
  },
  {
    id: "cmd-k",
    icon: "⌨",
    badge: "PRO TIP",
    title: "Jump anywhere with Ctrl+K",
    text: "Press Ctrl+K (⌘K on Mac) on any page to search members, problems, or jump straight to any Arena section in milliseconds.",
    surfaces: ["home", "post-problem", "post-form"],
  },

  // --- Trainers, Managers & Admins ---
  {
    id: "trainer-clone-archive",
    icon: "🗂",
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
    icon: "🗓",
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

/** Filter tips for the viewer's role/state and the requested UI surface, resolving 1-click links where available. */
export function tipsForSurface(ctx: TourContext | null, surface: TipSurface): ArenaTip[] {
  return ARENA_TIPS.filter((tip) => {
    if (!tip.surfaces.includes(surface)) return false;
    if (!tip.when) return true;
    return ctx ? tip.when(ctx) : false;
  }).map((tip) => {
    if (tip.id === "connect-discord" && ctx?.discordOAuthReady) {
      return { ...tip, href: "/auth/discord?src=nudge", hrefLabel: "1-CLICK CONNECT ▶", external: false };
    }
    return tip;
  });
}

/** Pick a deterministic tip index for a given day/seed so homepage tips rotate gently each day. */
export function pickTipIndex(count: number, seed: number): number {
  if (count <= 0 || !Number.isFinite(seed)) return 0;
  return Math.abs(Math.floor(seed)) % count;
}
