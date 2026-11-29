// Every page's tabs and menu sections, in one place so labels, hints and
// icons stay consistent, and so the search (`lib/nav.ts`) lists every tab.
// `icon` is a glyph on a small colored square, like the scoreboard cards.

export type BadgeKey = "quest";

export type SubItem = { id: string; label: string; hint: string; icon: string; color: string; badge?: BadgeKey };

export const GIT_GUD_SECTIONS: SubItem[] = [
  { id: "quest", label: "GITGUD", hint: "roll, solve, earn GP", icon: "!", color: "bg-signal text-white", badge: "quest" },
  { id: "gimme", label: "GIMME", hint: "a problem that fits your filters", icon: "?", color: "bg-sky" },
  { id: "upsolve", label: "UPSOLVE", hint: "contest leftovers and old misses", icon: "↻", color: "bg-beige" },
  { id: "sheet", label: "TLE SHEET", hint: "the CP-31 sheet, 800 to 1900", icon: "#", color: "bg-phosphor" },
];

// /contests?tab=
export const CONTEST_TABS = {
  upcoming: { label: "UPCOMING", icon: "📅", hint: "upcoming Codeforces, AtCoder and Mini Div rounds" },
  live: { label: "LIVE", icon: "●", hint: "follow PSUT live during a Codeforces round, or replay the last one" },
  results: { label: "ROUND RESULTS", icon: "▲", hint: "rating changes: who gained, lost and ranked up in each rated round" },
} as const;

// /minidiv?tab=: JOIN (open lobbies and running rounds, then past ones) and
// HOST (the form), so neither is buried under the other.
export const MINIDIV_TABS = {
  join: { label: "JOIN A MINI DIV", icon: "▶", hint: "open lobbies, running and past rounds" },
  host: { label: "HOST A MINI DIV", icon: "✚", hint: "start a mini contest with friends" },
} as const;

// /leaderboard?view= (and ?period= for GIT GUD points).
export const LEADERBOARD_VIEWS = {
  gp: { label: "GIT GUD POINTS", icon: "★", unit: "GP", blurb: "Points from gitguds: harder, faster, no rerolls and combos pay more." },
  rating: { label: "CODEFORCES RATING", icon: "▲", unit: "", blurb: "Codeforces rating, with what each member gained this season." },
  streak: { label: "STREAKS", icon: "▶", unit: "days", blurb: "Days in a row with at least one new solve." },
  duel: { label: "DUELS", icon: "⚔", unit: "", blurb: "Duel rating from 1v1 races (everyone starts at 1200)." },
  weekly: { label: "WEEKLY WRAP-UP", icon: "📰", unit: "", blurb: "The story of every PSUT week: podiums, hardest solve, first bloods and duels." },
} as const;
export const GP_PERIODS = { day: { label: "Today", board: "gg-day" }, week: { label: "This week", board: "gg-week" }, month: { label: "This month", board: "gg-month" }, all: { label: "All time", board: "gg-all" } } as const;

// /u/<handle>?tab=: who they are, how they're improving, and the full history.
export const PROFILE_TABS = [
  { id: "overview", label: "OVERVIEW", icon: "☺", hint: "badges, stats and showcase" },
  { id: "progress", label: "PROGRESS", icon: "▲", hint: "rating, solves and charts" },
  { id: "history", label: "HISTORY", icon: "◷", hint: "rating, performance and difficulty charts" },
  { id: "solves", label: "SOLVES", icon: "✓", hint: "filterable solves, WAs, pace and consistency" },
  { id: "contests", label: "CONTESTS", icon: "⚔", hint: "contest speed, divisions, ICPC teams and verdict DNA" },
] as const;

// /coach?tab= and /coach/manage?tab=.
export const COACHING_TABS = {
  trainee: { label: "GET COACHED", icon: "🎯", hint: "your coach, offers, pool and available coaches" },
  coach: { label: "COACH DASHBOARD", icon: "🧑‍🏫", hint: "all your trainees at a glance, triage and quick links" },
  pool: { label: "THE POOL", icon: "🏊", hint: "students looking for a coach and your sent offers" },
  settings: { label: "COACH SETTINGS", icon: "⚙", hint: "volunteer, capacity, bio and coaching status" },
} as const;
export const MANAGE_TABS = {
  overview: { label: "OVERVIEW", icon: "◉", hint: "club coaching health, approvals, red flags and pool" },
  trainees: { label: "TRAINEES", icon: "🚩", hint: "every pair's numbers, filters and red flags" },
  coaches: { label: "COACHES & POOL", icon: "🧑‍🏫", hint: "approve coaches, manage caps, pair members and pool" },
  tree: { label: "TREE", icon: "🌳", hint: "who coaches whom across the club" },
} as const;

// /coach/<handle>?tab=, for its SideMenu; the first opens by default. The only list of its tabs, so none can miss the menu.
export const PAIR_MENU = [
  {
    title: "COACHING",
    items: [
      { id: "next", label: "NEXT", hint: "what to work on now", icon: "▶", color: "bg-signal text-white" },
      { id: "plan", label: "PLAN", hint: "blocks, topics and problems", icon: "#", color: "bg-sky" },
      { id: "targets", label: "TARGETS", hint: "goals and contest rules", icon: "★", color: "bg-amber" },
      { id: "progress", label: "PROGRESS", hint: "rating, activity and charts", icon: "↗", color: "bg-acm text-white" },
      { id: "notes", label: "NOTES", hint: "feedback, notebook and notes", icon: "✎", color: "bg-grape text-white" },
    ],
  },
] as const satisfies readonly { title: string; items: readonly SubItem[] }[];

// /admin?section=, grouped for its SideMenu (developers see only DEVELOPER_SECTIONS).
export const ADMIN_GROUPS: { title: string; items: SubItem[] }[] = [
  {
    title: "PEOPLE",
    items: [
      { id: "members", label: "MEMBERS", hint: "search, edit, ban, delete", icon: "☺", color: "bg-sky" },
      { id: "access", label: "ALLOWLIST", hint: "let non-PSUT people sign in", icon: "✓", color: "bg-phosphor" },
      { id: "kinds", label: "MEMBER TYPES", hint: "alumni, trainers, your own", icon: "#", color: "bg-amber" },
      { id: "feedback", label: "FEEDBACK", hint: "add-on ideas and bug reports", icon: "?", color: "bg-phosphor" },
    ],
  },
  {
    title: "CLUB",
    items: [
      { id: "training", label: "TRAINING", hint: "tracks, trainers, channels", icon: "✎", color: "bg-phosphor" },
      { id: "badges", label: "CLUB BADGES", hint: "award event badges", icon: "★", color: "bg-grape text-white" },
      { id: "announce", label: "ANNOUNCEMENT", hint: "a banner on every page", icon: "!", color: "bg-signal text-white" },
      { id: "home", label: "HOME LAYOUT", hint: "global order and visibility of home blocks", icon: "▤", color: "bg-sky" },
      { id: "notifications", label: "NOTIFICATIONS", hint: "channels, broadcasts and delivery log", icon: "🔔", color: "bg-amber" },
      { id: "games", label: "GAMES", hint: "daily gud, duels, mini divs", icon: "⚔", color: "bg-beige" },
      { id: "discord", label: "DISCORD", hint: "the PXL bot and channels", icon: "◆", color: "bg-acm text-white" },
    ],
  },
  {
    title: "SYSTEM",
    items: [
      { id: "overview", label: "OVERVIEW", hint: "numbers and to-dos", icon: "◉", color: "bg-navy text-paper" },
      { id: "test-accounts", label: "TEST ACCOUNTS", hint: "ephemeral sandbox accounts & data", icon: "🧪", color: "bg-grape text-white" },
      { id: "data", label: "SYNC & DATA", hint: "sync, season, backups, export", icon: "↻", color: "bg-acm text-white" },
      { id: "ide", label: "PXL IDE", hint: "the code runner and usage", icon: "⌨", color: "bg-crt text-phosphor" },
      { id: "log", label: "ACTIVITY LOG", hint: "who did what, when", icon: "≡", color: "bg-panel" },
    ],
  },
];
