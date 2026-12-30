// Every page's tabs and menu sections, in one place so labels, hints and
// icons stay consistent, and so the search (`lib/nav.ts`) lists every tab.
// `icon` is a glyph on a small colored square, like the scoreboard cards.

export type BadgeKey = "quest" | "feedback";

export type SubItem = { id: string; label: string; hint: string; icon: string; color: string; badge?: BadgeKey };

export const GIT_GUD_SECTIONS: SubItem[] = [
  { id: "quest", label: "GITGUD", hint: "roll, solve, earn GP", icon: "!", color: "bg-signal text-white", badge: "quest" },
  { id: "gimme", label: "GIMME", hint: "a problem that fits your filters", icon: "?", color: "bg-sky" },
  { id: "upsolve", label: "UPSOLVE", hint: "contest leftovers and old misses", icon: "↻", color: "bg-beige" },
  { id: "sheet", label: "TLE SHEET", hint: "the CP-31 sheet, 800 to 1900", icon: "#", color: "bg-phosphor" },
];

// /contests?tab=
export const CONTEST_TABS = {
  all: { label: "CONTESTS", icon: "🏆", hint: "PSUT contests, Codeforces and AtCoder rounds in one timeline" },
  live: { label: "LIVE", icon: "●", hint: "follow PSUT live during a Codeforces round, or replay the last one" },
  results: { label: "RESULTS & ANALYSIS", icon: "▲", hint: "rated round deltas, rank-ups and club-wide analysis" },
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
  arena: { label: "ARENA RATING", icon: "◆", unit: "", blurb: "PXL Arena Elo-MMR rating across Solo ICPC rounds and Tournaments (All-Time & Semester)." },
  rating: { label: "CODEFORCES RATING", icon: "▲", unit: "", blurb: "Codeforces rating, with what each member gained this season." },
  streak: { label: "STREAKS", icon: "▶", unit: "days", blurb: "Days in a row with at least one new solve." },
  duel: { label: "DUELS", icon: "⚔", unit: "", blurb: "Duel rating from 1v1 races (everyone starts at 1200)." },
  weekly: { label: "WEEKLY WRAP-UP", icon: "📰", unit: "", blurb: "The story of every PSUT week: podiums, hardest solve, first bloods and duels." },
} as const;
export const GP_PERIODS = { day: { label: "Today", board: "gg-day" }, week: { label: "This week", board: "gg-week" }, month: { label: "This month", board: "gg-month" }, all: { label: "All time", board: "gg-all" } } as const;

// /u/<handle>?tab=: who they are, how they're improving, and their full history.
export const PROFILE_TABS = [
  { id: "overview", label: "OVERVIEW", icon: "☺", hint: "activity, badges, recent solves and duels" },
  { id: "progress", label: "PROGRESS & CHARTS", icon: "▲", hint: "rating, difficulty, weaknesses and insights" },
  { id: "solves", label: "SOLVES", icon: "✓", hint: "filterable solves, WAs, pace and consistency" },
  { id: "contests", label: "CONTESTS", icon: "⚔", hint: "contest speed, divisions, ICPC teams and verdict DNA" },
] as const;

// /coach?tab= and /coach/manage?tab=.
export const COACHING_TABS = {
  trainee: { label: "MY PLAN", icon: "🎯", hint: "your personal plan, self-coaching, offers, and teams" },
  coach: { label: "COACHING", icon: "🧑‍🏫", hint: "all your 1:1 trainees and coached teams in one unified roster" },
  pool: { label: "POOL", icon: "🏊", hint: "students and teams looking for a coach" },
  settings: { label: "SETTINGS", icon: "⚙", hint: "capacity, bio, 1:1 & team availability" },
} as const;
export const MANAGE_TABS = {
  overview: { label: "OVERVIEW", icon: "◉", hint: "club coaching health, approvals, red flags and pool" },
  trainees: { label: "TRAINEES", icon: "🚩", hint: "every pair's numbers, filters and red flags" },
  coaches: { label: "COACHES & POOL", icon: "🧑‍🏫", hint: "approve coaches, manage caps, pair members and pool" },
  teams: { label: "TEAM COACHING", icon: "👥", hint: "assign coaches to competition teams and view team pool" },
  tree: { label: "TREE", icon: "🌳", hint: "who coaches whom across the club" },
} as const;

// /coach/<handle>?tab=, for its SideMenu; the first opens by default. The only list of its tabs, so none can miss the menu.
export const PAIR_MENU = [
  {
    title: "COACHING",
    items: [
      { id: "next", label: "NEXT", hint: "what to work on now", icon: "▶", color: "bg-signal text-white" },
      { id: "plan", label: "PLAN", hint: "blocks, topics and problems", icon: "#", color: "bg-sky" },
      { id: "targets", label: "TARGETS", hint: "goals, HIIT and rules", icon: "★", color: "bg-amber text-console" },
      { id: "progress", label: "PROGRESS", hint: "rating, activity and charts", icon: "↗", color: "bg-acm text-white" },
      { id: "notes", label: "NOTES", hint: "feedback, notebook and notes", icon: "✎", color: "bg-grape text-white" },
    ],
  },
] as const satisfies readonly { title: string; items: readonly SubItem[] }[];

// /coach/teams/<slug>?tab=, matching PAIR_MENU 1:1 for unified solo, self, and team coaching UX.
export const TEAM_PAIR_MENU = [
  {
    title: "TEAM COACHING",
    items: [
      { id: "next", label: "NEXT", hint: "roster, IDE rooms and due items", icon: "▶", color: "bg-signal text-white" },
      { id: "plan", label: "PLAN", hint: "practice problems, gyms and links", icon: "#", color: "bg-sky" },
      { id: "targets", label: "TARGETS", hint: "team goals, HIIT and milestones", icon: "★", color: "bg-amber text-console" },
      { id: "progress", label: "PROGRESS", hint: "team velocity, topics and analytics", icon: "↗", color: "bg-acm text-white" },
      { id: "notes", label: "NOTES", hint: "team playbook, feedback and private notes", icon: "✎", color: "bg-grape text-white" },
    ],
  },
] as const satisfies readonly { title: string; items: readonly SubItem[] }[];

// /icpc?tab=: CONTESTS (directory), SEAT MAPS (reusable lab layouts), and optional DOMJUDGE / PC² backup launchpads.
export const ICPC_TABS = {
  contests: { label: "CONTESTS", icon: "🎈", hint: "hosted ICPC team contests, lab login and admin studio" },
  seatMaps: { label: "SEAT MAPS", icon: "🗺", hint: "configure reusable lab seat maps ahead of time and attach them to contests" },
  domjudge: { label: "DOMJUDGE", icon: "⚖", hint: "optional backup judge launchpad, jury UI, access policy and Cloudflare sync" },
  pc2: { label: "PC²", icon: "🖥", hint: "launch the standalone PC² backup server (WTI, Admin noVNC, Files)" },
} as const;

// /admin?section=, grouped for its SideMenu (filtered by capabilities in policy-catalog.ts).
export const ADMIN_GROUPS: { title: string; items: SubItem[] }[] = [
  {
    title: "DASHBOARD",
    items: [
      { id: "overview", label: "OVERVIEW", hint: "summary, growth and to-dos", icon: "◉", color: "bg-navy text-paper" },
    ],
  },
  {
    title: "COMMUNITY",
    items: [
      { id: "people", label: "PEOPLE", hint: "members, allowlist, types", icon: "☺", color: "bg-sky" },
      { id: "training", label: "TRAINING", hint: "semesters, tracks, trainers", icon: "✎", color: "bg-phosphor" },
      { id: "feedback", label: "FEEDBACK", hint: "add-on ideas and bug reports", icon: "?", color: "bg-amber", badge: "feedback" },
      { id: "wrapped", label: "PXL REWIND", hint: "annual wrapped, CF roster & champions", icon: "✨", color: "bg-grape text-white" },
    ],
  },
  {
    title: "OPERATIONS",
    items: [
      { id: "club", label: "CLUB & SITE", hint: "banner, home, badges, games, ratings", icon: "★", color: "bg-grape text-white" },
      { id: "comms", label: "COMMS", hint: "notifications and Discord bot", icon: "◆", color: "bg-acm text-white" },
      { id: "policy", label: "POLICY", hint: "features, experiments, roles and inspector", icon: "⚿", color: "bg-console text-paper" },
      { id: "system", label: "SYSTEM", hint: "sync, IDE, test accounts, log", icon: "⚙", color: "bg-panel" },
    ],
  },
];

export type AdminTabDef = { id: string; label: string; icon: string; hint: string };

/** Sub-tabs inside consolidated /admin sections. First tab is the default. */
export const ADMIN_TABS: Record<string, readonly AdminTabDef[]> = {
  overview: [
    { id: "summary", label: "SUMMARY", icon: "◉", hint: "key numbers, to-dos and recent actions" },
    { id: "growth", label: "GROWTH & ANALYTICS", icon: "↗", hint: "signups, funnel, retention, skill and platform adoption" },
    { id: "links", label: "LINKS & DASHBOARDS", icon: "⊞", hint: "PostHog, Cloudflare, Coolify, Reviews and other panels" },
  ],
  people: [
    { id: "members", label: "MEMBERS", icon: "☺", hint: "search, edit, roles, ban, delete" },
    { id: "access", label: "ALLOWLIST", icon: "✓", hint: "let non-PSUT people sign in" },
    { id: "kinds", label: "MEMBER TYPES", icon: "#", hint: "alumni, trainers, custom types" },
    { id: "tle", label: "OLD BOT GP", icon: "⇪", hint: "GIT GUD points from the retired TLE bot" },
  ],
  club: [
    { id: "announce", label: "ANNOUNCEMENT", icon: "!", hint: "a banner on every page" },
    { id: "home", label: "HOME LAYOUT", icon: "▤", hint: "global order and visibility of home blocks" },
    { id: "badges", label: "CLUB BADGES", icon: "★", hint: "create and award event badges" },
    { id: "contests", label: "CONTESTS", icon: "▲", hint: "hide long or ignored contests" },
    { id: "games", label: "GAMES", icon: "⚔", hint: "daily gud, duels, mini divs" },
    { id: "ratings", label: "ARENA RATINGS", icon: "◆", hint: "Elo-MMR presets, rank ladder, simulator & ledger" },
  ],
  comms: [
    { id: "notifications", label: "NOTIFICATIONS", icon: "🔔", hint: "channels, reminders, broadcasts and log" },
    { id: "discord", label: "DISCORD", icon: "◆", hint: "the PXL bot, channels and commands" },
  ],
  policy: [
    { id: "features", label: "FEATURES", icon: "◈", hint: "toggle features, audiences, schedules, and exceptions" },
    { id: "experiments", label: "EXPERIMENTS", icon: "⚗", hint: "A/B rollouts, traffic splits, user counts, and staff previews" },
    { id: "roles", label: "ROLES", icon: "⚿", hint: "roles, permissions, and compare matrix" },
    { id: "inspector", label: "CHECK ACCESS", icon: "⌕", hint: "see what any member or role can access" },
  ],
  system: [
    { id: "setup", label: "SETUP & HEALTH", icon: "🩺", hint: "integrations health, runtime knobs and encrypted keys" },
    { id: "handover", label: "NEW SEMESTER", icon: "🎓", hint: "guided semester rollover & committee handover wizard" },
    { id: "data", label: "SYNC & DATA", icon: "↻", hint: "sync, season, backups, CSV export" },
    { id: "ide", label: "PXL IDE", icon: "⌨", hint: "the code runner and usage" },
    { id: "test-accounts", label: "TEST ACCOUNTS", icon: "🧪", hint: "ephemeral sandbox accounts & data" },
    { id: "log", label: "ACTIVITY LOG", icon: "≡", hint: "who did what, when" },
  ],
};

/** Backwards-compatible mapping for old /admin?section=<legacy> bookmarks and links. */
export const ADMIN_LEGACY_SECTION: Record<string, { section: string; tab?: string }> = {
  growth: { section: "overview", tab: "growth" },
  analytics: { section: "overview", tab: "growth" },
  members: { section: "people", tab: "members" },
  access: { section: "people", tab: "access" },
  kinds: { section: "people", tab: "kinds" },
  announce: { section: "club", tab: "announce" },
  home: { section: "club", tab: "home" },
  badges: { section: "club", tab: "badges" },
  games: { section: "club", tab: "games" },
  notifications: { section: "comms", tab: "notifications" },
  discord: { section: "comms", tab: "discord" },
  features: { section: "policy", tab: "features" },
  roles: { section: "policy", tab: "roles" },
  inspector: { section: "policy", tab: "inspector" },
  setup: { section: "system", tab: "setup" },
  handover: { section: "system", tab: "handover" },
  data: { section: "system", tab: "data" },
  ide: { section: "system", tab: "ide" },
  "test-accounts": { section: "system", tab: "test-accounts" },
  log: { section: "system", tab: "log" },
};

