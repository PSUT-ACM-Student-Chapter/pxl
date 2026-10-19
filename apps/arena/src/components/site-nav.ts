// What the site menu (SiteNav) lists, in one place so every page stays consistent.
// `icon` is a glyph on a small colored square, like the scoreboard cards.

export type BadgeKey = "incoming" | "live" | "quest" | "daily" | "training";

export type SubItem = { id: string; label: string; hint: string; icon: string; color: string; badge?: BadgeKey };

export type NavItem = {
  href: string;
  label: string;
  hint: string;
  icon: string;
  color: string;
  badge?: BadgeKey;
  external?: boolean;
  /** Sub-sections shown under the item while you're on its page, picked by `?param=`. */
  sub?: { param: string; fallback: string; items: SubItem[]; keep?: string[] };
};

export type NavGroup = { title: string; items: NavItem[] };

export const GIT_GUD_SECTIONS: SubItem[] = [
  { id: "quest", label: "QUEST", hint: "roll, solve, earn GP", icon: "!", color: "bg-signal text-white", badge: "quest" },
  { id: "daily", label: "DAILY GUD", hint: "same 4 problems for everyone", icon: "◷", color: "bg-amber", badge: "daily" },
  { id: "training", label: "TRAINING", hint: "the adaptive ladder", icon: "▲", color: "bg-phosphor", badge: "training" },
  { id: "gimme", label: "GIMME", hint: "a problem that fits your filters", icon: "?", color: "bg-sky" },
  { id: "upsolve", label: "UPSOLVE", hint: "leftovers from your contests", icon: "↻", color: "bg-beige" },
  { id: "retry", label: "RETRY", hint: "tried, never accepted", icon: "✕", color: "bg-paper" },
];

export const SCOREBOARDS: SubItem[] = [
  { id: "gg-week", label: "WEEKLY GG", hint: "GIT GUD points this week", icon: "★", color: "bg-amber" },
  { id: "gg-month", label: "MONTHLY GG", hint: "GIT GUD points this month", icon: "★", color: "bg-acm text-white" },
  { id: "gg-all", label: "ALL-TIME GG", hint: "every GIT GUD point ever", icon: "★", color: "bg-navy text-paper" },
  { id: "rating", label: "RATING", hint: "Codeforces rating", icon: "▲", color: "bg-sky" },
  { id: "duel", label: "DUELS", hint: "duel rating (Elo)", icon: "⚔", color: "bg-beige" },
  { id: "streak", label: "STREAKS", hint: "days in a row", icon: "▶", color: "bg-signal text-white" },
  { id: "improved", label: "MOST IMPROVED", hint: "rating gained this season", icon: "⇡", color: "bg-phosphor" },
  { id: "pace", label: "BELOW PACE", hint: "solving less than usual", icon: "↓", color: "bg-amber" },
  { id: "zzz", label: "ZZZ SLACKERS", hint: "no solves in 7+ days", icon: "Z", color: "bg-grape text-white" },
];

export const NAV: NavGroup[] = [
  {
    title: "PLAY",
    items: [
      {
        href: "/gitgud",
        label: "GIT GUD",
        hint: "quests, dailies, training",
        icon: "▶",
        color: "bg-signal text-white",
        sub: { param: "tab", fallback: "quest", items: GIT_GUD_SECTIONS },
      },
      { href: "/duels", label: "DUELS", hint: "1v1 on a Codeforces problem", icon: "⚔", color: "bg-beige", badge: "incoming" },
      { href: "/minidiv", label: "MINI DIV", hint: "a timed round with friends", icon: "◷", color: "bg-sky" },
    ],
  },
  {
    title: "COMPETE",
    items: [
      {
        href: "/leaderboard",
        label: "SCOREBOARDS",
        hint: "who's on top",
        icon: "★",
        color: "bg-amber",
        // The batch filter stays when switching boards.
        sub: { param: "board", fallback: "gg-week", items: SCOREBOARDS, keep: ["scope"] },
      },
      { href: "/live", label: "LIVE", hint: "Codeforces rounds right now", icon: "●", color: "bg-signal text-white", badge: "live" },
      { href: "/contests", label: "CONTESTS", hint: "upcoming rounds", icon: "▦", color: "bg-acm text-white" },
    ],
  },
  {
    title: "RECORDS",
    items: [
      { href: "/daily", label: "DAILY CALENDAR", hint: "every round's first bloods", icon: "▤", color: "bg-phosphor" },
      { href: "/wrapup", label: "WEEKLY WRAP-UP", hint: "the story of every week", icon: "≡", color: "bg-beige-dark text-white" },
      { href: "/stalk", label: "STALK", hint: "anyone's solved list", icon: "◎", color: "bg-grape text-white" },
    ],
  },
];
