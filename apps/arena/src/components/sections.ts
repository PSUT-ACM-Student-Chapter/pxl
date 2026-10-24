// The sections that GIT GUD lists in its SideMenu and the scoreboards in their
// tabs, in one place so labels, hints and icons stay consistent. `icon` is a glyph on a
// small colored square, like the scoreboard cards.

export type BadgeKey = "quest";

export type SubItem = { id: string; label: string; hint: string; icon: string; color: string; badge?: BadgeKey };

export const GIT_GUD_SECTIONS: SubItem[] = [
  { id: "quest", label: "GITGUD", hint: "roll, solve, earn GP", icon: "!", color: "bg-signal text-white", badge: "quest" },
  { id: "gimme", label: "GIMME", hint: "a problem that fits your filters", icon: "?", color: "bg-sky" },
  { id: "upsolve", label: "UPSOLVE", hint: "contest leftovers and old misses", icon: "↻", color: "bg-beige" },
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
