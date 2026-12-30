// The badge catalog (pure data, safe for client components).
//
// Every automatic badge is a *family* measured by one number (upsolves, best
// streak, max rating…) with ascending tier targets. Earning tier i stores the
// badge id `${family}:${i}`. Progress bars, tiers and rarity all follow from that.

import { PXL_RANK_TIERS } from "@pxl/rating";

export type Category = "growth" | "habits" | "topics" | "contests" | "gitgud" | "duels" | "club" | "events" | "secret";

export type Tier = { target: number; label?: string; desc: string };

export type Family = {
  id: string;
  name: string;
  icon: string;
  category: Category;
  tiers: Tier[];
  /** Shown as ??? until earned, and how to get it is only ever shown on its owner's own profile. */
  hidden?: boolean;
  /** Can't be earned any more (the feature was retired): only shown to members who have it. */
  retired?: boolean;
};

export const CATEGORIES: { id: Category; name: string; blurb: string }[] = [
  { id: "growth", name: "Growth", blurb: "Beat your past self." },
  { id: "habits", name: "Habits", blurb: "The routines that make you better." },
  { id: "topics", name: "Topic mastery", blurb: "ICPC needs breadth. Find your weak spots." },
  { id: "contests", name: "Contests", blurb: "Show up and compete." },
  { id: "gitgud", name: "Git gud", blurb: "Gitguds and the Daily Gud." },
  { id: "duels", name: "Duels", blurb: "Fight your friends." },
  { id: "club", name: "Club", blurb: "Awarded by the PSUT ACM committee." },
  { id: "events", name: "Events", blurb: "Only earned on holidays and special days. Miss it, wait a year." },
  { id: "secret", name: "Secret", blurb: "Find them yourself." },
];

const t3 = (a: number, b: number, c: number, what: (n: number) => string): Tier[] => [
  { target: a, desc: what(a) },
  { target: b, desc: what(b) },
  { target: c, desc: what(c) },
];

const topic = (id: string, name: string, icon: string, what: string): Family => ({
  id,
  name,
  icon,
  category: "topics",
  tiers: t3(10, 25, 50, (n) => `Solve ${n} ${what} problems`),
});

/** Codeforces ranks by rating, for LEVEL UP. */
export const RANKS = [
  { rating: 1200, name: "Pupil" },
  { rating: 1400, name: "Specialist" },
  { rating: 1600, name: "Expert" },
  { rating: 1900, name: "Candidate Master" },
  { rating: 2100, name: "Master" },
  { rating: 2300, name: "International Master" },
  { rating: 2400, name: "Grandmaster" },
  { rating: 2600, name: "International GM" },
  { rating: 3000, name: "Legendary GM" },
];

/** PXL Arena Rating tier milestones (Kilo -> Peta), derived directly from @pxl/rating. */
export const ARENA_RANK_MILESTONES = PXL_RANK_TIERS.filter((t) =>
  t.id === "kilo" || t.id === "mega" || t.id === "giga" || t.id === "tera" || t.id === "peta",
);

export const FAMILIES: Family[] = [
  // Growth
  {
    id: "level-up",
    name: "LEVEL UP",
    icon: "▲",
    category: "growth",
    tiers: RANKS.map((r) => ({ target: r.rating, label: r.name, desc: `Reach ${r.name} (${r.rating})` })),
  },
  {
    id: "arena-rank",
    name: "ARENA RANK",
    icon: "❖",
    category: "growth",
    tiers: ARENA_RANK_MILESTONES.map((r) => ({
      target: r.minRating,
      label: r.name,
      desc: `Reach ${r.name} (${r.minRating}) PXL Arena Rating`,
    })),
  },
  { id: "high-score", name: "NEW HIGH SCORE", icon: "★", category: "growth", tiers: t3(1, 5, 15, (n) => `Set a new personal max rating ${n === 1 ? "once" : `${n} times`}`) },
  { id: "stretch", name: "STRETCH", icon: "⇡", category: "growth", tiers: [
    { target: 200, desc: "Solve a problem 200 above your rating" },
    { target: 400, desc: "Solve a problem 400 above your rating" },
    { target: 600, desc: "Solve a problem 600 above your rating" },
  ] },
  { id: "comeback", name: "COMEBACK KID", icon: "↺", category: "growth", tiers: [{ target: 1, desc: "Gain +100 in a contest right after a rating drop" }] },
  { id: "rise-and-shine", name: "RISE AND SHINE", icon: "☼", category: "growth", tiers: [{ target: 1, desc: "Return after 30+ days away and solve 5 problems within a week" }] },
  { id: "solver", name: "SOLVER", icon: "✔", category: "growth", tiers: [
    { target: 1, desc: "Solve your first problem" },
    { target: 100, desc: "Solve 100 problems" },
    { target: 500, desc: "Solve 500 problems" },
    { target: 1000, desc: "Solve 1000 problems" },
  ] },

  // Habits
  { id: "upsolver", name: "UPSOLVER", icon: "⟲", category: "habits", tiers: t3(1, 10, 50, (n) => `After a contest you entered, solve ${n} of its problems you hadn't solved during it`) },
  { id: "streak", name: "STREAK", icon: "▶", category: "habits", tiers: [
    { target: 7, label: "On Fire", desc: "Solve something 7 days in a row" },
    { target: 30, label: "Unstoppable", desc: "Solve something 30 days in a row" },
    { target: 100, label: "Machine", desc: "Solve something 100 days in a row" },
  ] },
  { id: "weekend-warrior", name: "WEEKEND WARRIOR", icon: "W", category: "habits", tiers: [{ target: 4, desc: "Solve on 4 weekends (Fri/Sat) in a row" }] },
  { id: "well-rounded", name: "WELL-ROUNDED", icon: "◎", category: "habits", tiers: [{ target: 10, desc: "Solve 5+ problems in each of 10 different tags" }] },
  { id: "hiit-solver", name: "HIIT SOLVER", icon: "🌙", category: "habits", tiers: [
    { target: 1, label: "First Solve", desc: "Solve your first HIIT daily problem" },
    { target: 10, label: "Regular", desc: "Solve 10 HIIT daily problems" },
    { target: 30, label: "Veteran", desc: "Solve 30 HIIT daily problems" },
  ] },
  { id: "hiit-streak", name: "HIIT STREAK", icon: "🔥", category: "habits", tiers: [
    { target: 7, label: "7 Days", desc: "Solve 7 consecutive HIIT days in one edition" },
    { target: 14, label: "Fortnight", desc: "Solve 14 consecutive HIIT days in one edition" },
    { target: 30, label: "Full Moon", desc: "Solve 30 consecutive HIIT days in one edition" },
  ] },
  { id: "hiit-on-time", name: "ON-TIME MACHINE", icon: "⏱", category: "habits", tiers: t3(5, 15, 30, (n) => `Solve ${n} HIIT problems within their 24-hour on-time window`) },
  { id: "hiit-finisher", name: "MOON DODGER", icon: "🌕", category: "habits", tiers: t3(1, 2, 4, (n) => `Complete every scheduled day of ${n === 1 ? "a HIIT campaign (7+ days)" : `${n} HIIT campaigns (7+ days)`}`) },

  // Topics
  topic("graph-walker", "GRAPH WALKER", "G", "graph"),
  topic("dp-disciple", "DP DISCIPLE", "D", "dynamic programming"),
  topic("number-cruncher", "NUMBER CRUNCHER", "#", "math / number theory"),
  topic("tree-hugger", "TREE HUGGER", "Y", "tree"),
  topic("string-theory", "STRING THEORY", "S", "string"),
  topic("binary-searcher", "BINARY SEARCHER", "½", "binary search"),
  topic("data-structurer", "DATA STRUCTURER", "[]", "data structure"),
  topic("greedy-goblin", "GREEDY GOBLIN", "$", "greedy"),
  topic("constructive-mind", "CONSTRUCTIVE MIND", "⌂", "constructive"),
  topic("geometry-nerd", "GEOMETRY NERD", "△", "geometry"),

  // Contests
  { id: "debut", name: "DEBUT", icon: "♪", category: "contests", tiers: [{ target: 1, desc: "Play your first rated contest" }] },
  { id: "regular", name: "REGULAR", icon: "♜", category: "contests", tiers: [{ target: 10, desc: "Play 10 rated contests in one season" }] },
  { id: "veteran", name: "VETERAN", icon: "⚑", category: "contests", tiers: t3(25, 50, 100, (n) => `Play ${n} rated contests`) },
  { id: "top-rank", name: "TOP RANK", icon: "◆", category: "contests", tiers: [
    { target: 1, label: "Top 1000", desc: "Finish in the top 1000 of a rated round" },
    { target: 2, label: "Top 100", desc: "Finish in the top 100 of a rated round" },
  ] },
  { id: "plus-100", name: "+100 CLUB", icon: "+", category: "contests", tiers: [
    { target: 100, desc: "Gain 100+ rating in one round (after your first 6)" },
    { target: 200, desc: "Gain 200+ rating in one round (after your first 6)" },
  ] },
  { id: "psut-best", name: "PSUT'S BEST", icon: "♔", category: "contests", tiers: t3(1, 5, 20, (n) => `Be the top-ranked PSUT member in ${n === 1 ? "a round" : `${n} rounds`} (3+ PSUT players)`) },
  { id: "first-psut-solve", name: "FIRST PSUT SOLVE", icon: "!", category: "contests", tiers: t3(1, 10, 30, (n) => `Be the first PSUT member to solve a problem during a round, ${n} time${n === 1 ? "" : "s"}`) },
  { id: "speed-demon", name: "SPEED DEMON", icon: "»", category: "contests", tiers: [{ target: 1, desc: "Get problem A accepted within 5 minutes of a round starting" }] },
  { id: "full-clear", name: "FULL CLEAR", icon: "■", category: "contests", tiers: [{ target: 1, desc: "Solve every problem of a Div. 3 or Div. 4 round during the round" }] },

  // GIT GUD
  { id: "git-gud", name: "GIT GUD", icon: "G", category: "gitgud", tiers: t3(10, 50, 200, (n) => `Solve ${n} gitguds`) },
  { id: "no-reroll-run", name: "NO REROLL RUN", icon: "⇥", category: "gitgud", tiers: [{ target: 10, desc: "Solve 10 gitguds in a row without rerolling" }] },
  { id: "speedrunner", name: "SPEEDRUNNER", icon: "⏱", category: "gitgud", tiers: [{ target: 1, desc: "Solve a gitgud above your rating within 15 minutes of rolling it" }] },
  { id: "max-combo", name: "MAX COMBO", icon: "×", category: "gitgud", tiers: [{ target: 3, desc: "Reach the ×2 combo (3 gitguds in a row, then a 4th)" }] },
  { id: "weekly-crown", name: "WEEKLY GITGUDDER", icon: "♛", category: "gitgud", tiers: t3(1, 3, 10, (n) => `Finish #1 among weekly gitgudders ${n === 1 ? "once" : `${n} times`}`) },
  { id: "podium", name: "GG PODIUM", icon: "▀", category: "gitgud", tiers: t3(1, 5, 15, (n) => `Finish top 3 among weekly gitgudders ${n === 1 ? "once" : `${n} times`}`) },
  { id: "monthly-crown", name: "MONTHLY GITGUDDER", icon: "♚", category: "gitgud", tiers: t3(1, 3, 6, (n) => `Finish #1 among monthly gitgudders ${n === 1 ? "once" : `${n} times`}`) },
  { id: "gp-hoarder", name: "GP HOARDER", icon: "◈", category: "gitgud", tiers: t3(100, 1000, 5000, (n) => `Earn ${n.toLocaleString("en")} GIT GUD points in total`) },
  { id: "double-trouble", name: "DOUBLE TROUBLE", icon: "²", category: "gitgud", tiers: t3(1, 5, 20, (n) => `Solve ${n} gitgud${n === 1 ? "" : "s"} during a double GP week`) },
  { id: "ladder-climber", name: "LADDER CLIMBER", icon: "↑", category: "gitgud", retired: true, tiers: t3(5, 15, 30, (n) => `Reach a score of ${n} in survival training`) },
  { id: "time-lord", name: "TIME LORD", icon: "⧗", category: "gitgud", retired: true, tiers: t3(5, 10, 20, (n) => `Reach a score of ${n} in a time-trial training`) },
  { id: "daily-devotee", name: "DAILY DEVOTEE", icon: "☀", category: "gitgud", tiers: t3(7, 30, 100, (n) => `Solve a Daily Gud ${n} days in a row`) },
  { id: "first-blood", name: "FIRST BLOOD", icon: "♦", category: "gitgud", tiers: t3(1, 5, 20, (n) => `Be the first PSUT solver of a Daily Gud tier ${n === 1 ? "once" : `${n} times`}`) },

  { id: "minidiv-champ", name: "MINI DIV CHAMPION", icon: "♜", category: "contests", tiers: t3(1, 5, 15, (n) => `Win ${n === 1 ? "a Mini Div" : `${n} Mini Divs`} with 3+ players`) },
  { id: "minidiv-regular", name: "MINI DIV REGULAR", icon: "▦", category: "contests", tiers: t3(3, 10, 30, (n) => `Play ${n} Mini Divs`) },
  { id: "arena-semester-podium", name: "SEMESTER PODIUM", icon: "🏅", category: "contests", tiers: t3(1, 2, 4, (n) => `Finish Top 3 on a completed semester Arena Rating board ${n === 1 ? "once" : `${n} times`}`) },
  { id: "tournament-player", name: "TOURNAMENT CONTENDER", icon: "⛨", category: "contests", tiers: t3(1, 3, 10, (n) => `Compete in ${n === 1 ? "a tournament" : `${n} tournaments`}`) },
  { id: "tournament-podium", name: "TOURNAMENT FINALIST", icon: "🥈", category: "contests", tiers: t3(1, 3, 5, (n) => `Reach the final / top 2 in ${n === 1 ? "a tournament" : `${n} tournaments`}`) },
  { id: "tournament-champ", name: "TOURNAMENT CHAMPION", icon: "🏆", category: "contests", tiers: t3(1, 3, 5, (n) => `Win ${n === 1 ? "a tournament" : `${n} tournaments`}`) },
  { id: "giant-killer", name: "GIANT KILLER", icon: "⚡", category: "duels", tiers: [{ target: 1, desc: "Beat an opponent rated 300+ higher in a tournament match" }] },

  // Duels
  { id: "duelist", name: "DUELIST", icon: "⚔", category: "duels", tiers: [
    { target: 1, desc: "Win a duel" },
    { target: 10, label: "Gladiator", desc: "Win 10 duels" },
    { target: 50, label: "Champion", desc: "Win 50 duels" },
  ] },
  { id: "clean-kill", name: "CLEAN KILL", icon: "✧", category: "duels", tiers: [{ target: 1, desc: "Win a duel with zero wrong attempts" }] },
  { id: "photo-finish", name: "PHOTO FINISH", icon: "≈", category: "duels", tiers: [{ target: 1, desc: "Win a duel where both solved, by under a minute" }] },
  { id: "upset", name: "UPSET", icon: "↯", category: "duels", tiers: [{ target: 1, desc: "Beat someone rated 300+ above you" }] },
  { id: "sparring-partner", name: "SPARRING PARTNER", icon: "∞", category: "duels", tiers: [{ target: 10, desc: "Duel 10 different people" }] },
  { id: "rivalry", name: "RIVALRY", icon: "⇄", category: "duels", tiers: [{ target: 5, desc: "Play 5 duels against the same person" }] },
  { id: "wake-up-call", name: "WAKE-UP CALL", icon: "⏰", category: "duels", tiers: [{ target: 1, desc: "Duel someone who hadn't solved anything in 7+ days" }] },

  // Club (automatic one; the rest are admin-awarded club badges)
  { id: "founding-member", name: "FOUNDING MEMBER", icon: "◉", category: "club", tiers: [{ target: 1, desc: "Joined PXL Arena in its first month" }] },

  // Events: solves on holidays (Amman dates, see looks.ts and EVENT_BADGES below)
  { id: "ramadan-nights", name: "RAMADAN NIGHTS", icon: "☾", category: "events", tiers: [
    { target: 7, desc: "Solve on 7 different days of one Ramadan" },
    { target: 15, desc: "Solve on 15 different days of one Ramadan" },
    { target: 25, label: "Every night", desc: "Solve on 25 different days of one Ramadan" },
  ] },
  { id: "eid-al-fitr", name: "EID AL-FITR", icon: "✺", category: "events", tiers: [{ target: 1, desc: "Solve a problem during Eid al-Fitr" }] },
  { id: "eid-al-adha", name: "EID AL-ADHA", icon: "✹", category: "events", tiers: [{ target: 1, desc: "Solve a problem between the Day of Arafah and the end of Eid al-Adha" }] },
  { id: "blessed-days", name: "BLESSED DAYS", icon: "☪", category: "events", tiers: t3(1, 3, 6, (n) => `Solve on ${n === 1 ? "the Hijri New Year, the Mawlid or Isra and Mi'raj" : `${n} of these days (Hijri New Year, Mawlid, Isra and Mi'raj)`}`) },
  { id: "for-jordan", name: "FOR JORDAN", icon: "✪", category: "events", tiers: t3(1, 3, 6, (n) => `Solve on ${n === 1 ? "Independence Day or Army Day" : `${n} national days (Independence Day, Army Day)`}`) },
  { id: "spooky-solver", name: "SPOOKY SOLVER", icon: "🎃", category: "events", tiers: t3(1, 5, 13, (n) => `Solve ${n} problem${n === 1 ? "" : "s"} in one Halloween week (Oct 24–31)`) },
  { id: "santas-helper", name: "SANTA'S HELPER", icon: "🎄", category: "events", tiers: t3(1, 10, 25, (n) => `Solve ${n} problem${n === 1 ? "" : "s"} in one Christmas week (Dec 20–30)`) },
  { id: "new-year-solve", name: "FIRST SOLVE OF THE YEAR", icon: "🎆", category: "events", tiers: [{ target: 1, desc: "Solve a problem on New Year's Eve or New Year's Day" }] },
  { id: "no-joke", name: "NO JOKE", icon: "🃏", category: "events", hidden: true, tiers: [{ target: 1, desc: "Solve a problem on April Fools' Day" }] },
  { id: "holiday-hopper", name: "HOLIDAY HOPPER", icon: "✦", category: "events", tiers: t3(3, 7, 12, (n) => `Solve during ${n} different holidays`) },
  { id: "pxl-rewind", name: "PXL REWIND", icon: "📼", category: "events", tiers: t3(1, 2, 3, (n) => `Unlock your annual PXL Rewind ${n === 1 ? "once" : `${n} years`}`) },

  // Secret
  { id: "lucky-7", name: "LUCKY 7", icon: "7", category: "secret", hidden: true, tiers: [{ target: 777, desc: "Reach 777 solves" }] },
  { id: "off-by-one", name: "OFF BY ONE", icon: "±", category: "secret", hidden: true, tiers: [{ target: 1, desc: "In a duel, fail on test 1, then get accepted" }] },
  { id: "palindrome", name: "PALINDROME", icon: "⟷", category: "secret", hidden: true, tiers: [{ target: 1, desc: "Solve a problem whose contest number reads the same backwards" }] },
  { id: "full-house", name: "FULL HOUSE", icon: "♣", category: "secret", hidden: true, tiers: [{ target: 1, desc: "Solve problems A to F of the same contest" }] },
  { id: "leet", name: "1337", icon: "L", category: "secret", hidden: true, tiers: [{ target: 1, desc: "Solve a problem from contest 1337" }] },
  { id: "witching-hour", name: "WITCHING HOUR", icon: "☾", category: "secret", hidden: true, tiers: [{ target: 1, desc: "Solve a problem between 3 and 4 a.m. (Amman time)" }] },
];

export const FAMILY_BY_ID = new Map(FAMILIES.map((f) => [f.id, f]));

/**
 * Event badges only count solves from the Arena's launch on, so they really
 * are earned on the day (not from old Codeforces history).
 */
export const EVENTS_FROM = new Date("2026-10-12T00:00:00+03:00");
/** Badges counted within one year's event (one Ramadan, one Halloween week…); the rest add up across years. */
export const EVENT_PER_YEAR = new Set(["ramadan-nights", "spooky-solver", "santas-helper"]);

/** Event badges counted in *days* solved on these holidays (the rest count problems). */
export const EVENT_DAY_BADGES: Record<string, string[]> = {
  "ramadan-nights": ["ramadan"],
  "eid-al-fitr": ["eid-al-fitr"],
  "eid-al-adha": ["eid-al-adha"],
  "blessed-days": ["hijri-new-year", "mawlid", "isra-miraj"],
  "for-jordan": ["independence-day", "army-day"],
  "new-year-solve": ["new-year"],
  "no-joke": ["april-fools"],
};
export const EVENT_SOLVE_BADGES: Record<string, string[]> = {
  "spooky-solver": ["halloween"],
  "santas-helper": ["christmas"],
};

/** Codeforces tags per topic family. */
export const TOPIC_TAGS: Record<string, string[]> = {
  "graph-walker": ["graphs", "dfs and similar", "shortest paths", "graph matchings", "flows"],
  "dp-disciple": ["dp"],
  "number-cruncher": ["math", "number theory", "combinatorics"],
  "tree-hugger": ["trees"],
  "string-theory": ["strings", "string suffix structures", "hashing"],
  "binary-searcher": ["binary search", "ternary search"],
  "data-structurer": ["data structures", "dsu"],
  "greedy-goblin": ["greedy"],
  "constructive-mind": ["constructive algorithms"],
  "geometry-nerd": ["geometry"],
};

export const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];

/** Tile color for a tier: bronze, silver, gold, then diamond for anything beyond. */
export function tierColor(tierIndex: number, tierCount: number) {
  if (tierCount === 1) return "bg-amber";
  const ladder = ["bg-beige-dark", "bg-sky", "bg-amber", "bg-phosphor", "bg-grape text-white"];
  if (tierCount > 4) return tierIndex >= tierCount - 2 ? "bg-signal text-white" : ladder[Math.min(tierIndex, 3)];
  return ladder[tierIndex] ?? "bg-amber";
}

export function tierName(f: Family, i: number) {
  return f.tiers[i].label ?? (f.tiers.length > 1 ? ROMAN[i] : "");
}

/** Founding members joined before this instant (launch + one month). */
export const FOUNDING_CUTOFF = new Date("2026-11-12T00:00:00+03:00");
