import type { ClubBotAndPetsSummary, PersonalBotAndPetsInsights } from "./wrapped-bot-parse";

// Pure TypeScript types for PXL Rewind (Annual Wrapped).
// Shared by DB schema, server builders, client slides, and OG card routes.

export type WrappedEditionStatus = "draft" | "live" | "archived";

export type CfProblemRef = {
  key: string;
  name: string;
  rating: number | null;
  solvedAt?: string;
  tags?: string[];
};

export type CfPersistentProblem = {
  key: string;
  name: string;
  rating: number | null;
  wrongAttempts: number;
  spanDays: number;
  solvedAt: string;
};

export type CfHeartbreak = {
  key: string;
  name: string;
  rating: number | null;
  verdict: string;
  passedTests: number;
  at: string;
};

export type CfTeamSummary = {
  teamName: string;
  teammates: string[];
  contests: number;
  solves: number;
  submissions: number;
};

export type CfRatingPoint = {
  contestId: number;
  contestName: string;
  rank: number;
  oldRating: number;
  newRating: number;
  delta: number;
  at: string;
};

export type CfYearSummary = {
  handle: string;
  year: number;
  rating: number | null;
  maxRating: number | null;
  rank: string | null;
  avatar: string | null;
  // Volume & cadence
  totalSubmissions: number;
  acceptedSubmissions: number;
  uniqueSolves: number;
  activeDays: number;
  longestStreak: number;
  longestWeekendStreak: number;
  monthlySolves: number[]; // length 12 (Jan..Dec)
  hourCounts: number[]; // length 24 (Amman time)
  weekdayCounts: number[]; // length 7 (Sun..Sat)
  busiestDay: { day: string; solves: number; submissions: number } | null;
  firstSolve: CfProblemRef | null;
  lastSolve: CfProblemRef | null;
  // Difficulty & topics
  hardestSolve: CfProblemRef | null;
  avgSolvedRating: number | null;
  ratingBuckets: Record<string, number>; // e.g. "800", "1200", "1600"
  topTags: { tag: string; count: number }[];
  // Verdicts, precision & struggle
  verdicts: {
    ok: number;
    wa: number;
    tle: number;
    mle: number;
    re: number;
    ce: number;
    other: number;
  };
  firstTrySolves: number;
  firstTryRate: number; // 0..100
  mostPersistent: CfPersistentProblem | null;
  longestGrudge: CfPersistentProblem | null;
  heartbreak: CfHeartbreak | null;
  // Languages & modes
  topLanguages: { lang: string; count: number }[];
  modes: {
    contestant: number;
    virtual: number;
    practice: number;
    outOfComp: number;
  };
  fastestContestSolve: { key: string; name: string; seconds: number } | null;
  latestClutchSolve: { key: string; name: string; relativeSec: number } | null;
  // ICPC / CF Teams
  teams: CfTeamSummary[];
  topTeammates: { handle: string; contests: number; solves: number }[];
  // Official rating arc
  ratedContests: number;
  ratingStart: number | null;
  ratingEnd: number | null;
  ratingPeak: number | null;
  ratingDelta: number | null;
  biggestGain: CfRatingPoint | null;
  biggestDrop: CfRatingPoint | null;
  bestRank: { contestName: string; rank: number } | null;
  rankUps: { from: string; to: string; contestName: string; rating: number }[];
  ratingTimeline: CfRatingPoint[];
};

export type DiscordReplyPartner = {
  discordId: string;
  username: string;
  handle?: string | null;
  count: number;
};

export type DiscordYearSummary = {
  discordId: string;
  username: string;
  messageCount: number;
  attachmentCount: number;
  reactionsReceived: number;
  repliesReceived: number;
  activeDays: number;
  longestStreak: number;
  topEmoji: string | null;
  topEmojiCount: number;
  channelCounts: Record<string, number>;
  topChannel: { name: string; count: number; pct: number } | null;
  hourCounts: number[]; // length 24 (Amman time)
  weekdayCounts: number[]; // length 7 (Sun..Sat)
  busiestDay: { day: string; count: number } | null;
  replyPartners: DiscordReplyPartner[];
  topMessageUrl: string | null;
  topMessageReactions: number;
  topMessageChannel: string | null;
  helpChannelMessages: number;
  // Legacy TLE / previous bot era stats
  legacyBotCommands: number;
  legacyBotTopCommands: { cmd: string; count: number }[];
  legacyBotNogudCount: number;
  /** Rich TLE Bot command & #pets channel analysis (optional for older cached snapshots). */
  botInsights?: PersonalBotAndPetsInsights | null;
};

export type ArenaRatingYearSummary = {
  eventsPlayed: number;
  startRating: number | null;
  endRating: number;
  peakRating: number;
  netGain: number;
  peakTier: string;
  bestMascotClass: {
    id: string;
    name: string;
    bestPerformance: number;
    bestRank: number;
    events: number;
  } | null;
};

export type ArenaYearSummary = {
  // Activity flag so UI knows whether to spotlight Arena Chronicles prominently
  isArenaActive: boolean;
  gpEarned: number;
  questsSolved: number;
  questsRerolls: number;
  questsAbandoned: number;
  bestQuestCombo: number;
  fastestQuestSec: number | null;
  dailySolves: number;
  dailyFirstBloods: number;
  hiitDaysSolved: number;
  hiitEditionsJoined: number;
  duelsPlayed: number;
  duelWins: number;
  duelLosses: number;
  duelDraws: number;
  duelRating: number;
  topRival: { handle: string; name: string; played: number; wins: number; losses: number } | null;
  tournamentsPlayed: number;
  tournamentWins: number;
  minidivsPlayed: number;
  minidivsHosted: number;
  minidivsWon: number;
  // PXL IDE
  ideRuns: number;
  ideOkRuns: number;
  ideCpuMs: number;
  ideFiles: number;
  ideTopLang: string | null;
  // Learning, coaching & training
  lecturesDone: number;
  lecturesTaught: number;
  coachStudyMin: number;
  coachAssignmentsDone: number;
  traineesCoached: number;
  traineesRatingGain: number;
  coachHandle: string | null;
  // Badges, crowns & shop
  badgesUnlocked: number;
  weeklyCrowns: number;
  monthlyCrowns: number;
  shopItemsBought: number;
  shopGpSpent: number;
  soloRate: number | null; // % of marked solves that were solo
  /** PXL Arena Rating yearly arc (optional for older cached snapshots). */
  arenaRating?: ArenaRatingYearSummary | null;
};

export type WrappedArchetype = {
  id: string;
  title: string;
  icon: string;
  accent: string; // semantic color key: "signal" | "acm" | "phosphor" | "amber" | "grape"
  tagline: string;
  description: string;
  pxlMood: "idle" | "happy" | "think" | "wow" | "sleep";
};

export type TalkToSolveBadge = {
  title: string;
  ratio: string;
  blurb: string;
};

export type WrappedInsight = {
  icon: string;
  label: string;
  value: string;
  detail: string;
};

export type PersonalCodingTwin = {
  handle: string;
  rating: number | null;
  matchPct: number;
  reasons: string[];
};

export type ClubCodingTwin = {
  a: { handle: string; rating: number | null };
  b: { handle: string; rating: number | null };
  matchPct: number;
  reasons: string[];
};

export type PersonalCp31Summary = {
  solvedInYear: number;
  totalAllTime: number;
  totalSheetProblems: number;
  topRating: number | null;
  fullClearedRatings: number[];
  byRating: { rating: number; done: number; total: number }[];
};

export type ClubCp31Summary = {
  totalSolves: number;
  uniqueProblemsSolved: number;
  totalSheetProblems: number;
  activeGrinders: number;
  byRating: { rating: number; solves: number; uniqueCovered: number; total: number }[];
  topGrinders: { handle: string; rating: number | null; solved: number }[];
};

export type PersonalWrappedPayload = {
  year: number;
  userId: string;
  handle: string;
  name: string;
  kind: string;
  batch: number | null;
  equipped: Record<string, string>;
  cf: CfYearSummary;
  arena: ArenaYearSummary;
  discord: DiscordYearSummary | null;
  archetype: WrappedArchetype;
  talkToSolve: TalkToSolveBadge | null;
  clockArchetype: { title: string; peakHour: number; blurb: string };
  insights: WrappedInsight[];
  // Titles where this member finished #1 in PXL Champions of the year!
  championTitles: string[];
  /** Most similar PSUT coder this year (optional for older cached snapshots). */
  codingTwin?: PersonalCodingTwin | null;
  /** TLE Eliminators CP-31 sheet progress (optional for older cached snapshots). */
  cp31?: PersonalCp31Summary | null;
  builtAt: string;
};

export type ChampionWing = "cf" | "arena" | "discord" | "impact";

export type ClubChampionEntry = {
  rank: 1 | 2 | 3;
  handle: string | null;
  name: string;
  rating: number | null;
  value: string;
  detail: string;
  url?: string | null;
};

export type ClubChampionCategory = {
  id: string;
  wing: ChampionWing;
  title: string;
  subtitle: string;
  icon: string;
  podium: ClubChampionEntry[];
};

export type ClubBatchRow = {
  batch: number;
  coders: number;
  solves: number;
  avgSolves: number;
  netRating: number;
};

export type ClubWrappedPayload = {
  year: number;
  totals: {
    totalCoders: number; // verified Arena members + deduplicated extra CF handles
    arenaMembers: number;
    rosterHandles: number;
    totalSolves: number;
    totalSubmissions: number;
    netRatingDelta: number;
    ratedContestsEntered: number;
    uniqueTeams: number;
    totalDuels: number;
    totalQuestsSolved: number;
    totalDailyFirstBloods: number;
    totalHiitSolves: number;
    totalIdeRuns: number;
    totalIdeCpuSec: number;
    totalLecturesTaught: number;
    totalCoachHours: number;
    // Discord (ALL server members, linked + unlinked)
    discordMessages: number;
    discordChatters: number;
    discordReactions: number;
    discordAttachments: number;
    legacyBotCommands: number;
  };
  solveHourCounts: number[]; // length 24 (Amman)
  discordHourCounts: number[]; // length 24 (Amman)
  monthlySolves: number[]; // length 12
  busiestCfDay: { day: string; solves: number } | null;
  busiestDiscordDay: { day: string; messages: number } | null;
  topTags: { tag: string; count: number }[];
  topLanguages: { lang: string; count: number }[];
  topEmojis: { emoji: string; count: number }[];
  topChannels: { name: string; count: number }[];
  legacyBotTopCommands: { cmd: string; count: number }[];
  topTeams: { teamName: string; members: string[]; contests: number; solves: number }[];
  batchWars: ClubBatchRow[];
  champions: ClubChampionCategory[];
  verdictTotals: { ok: number; wa: number; tle: number; mle: number; re: number; ce: number };
  /** Club-wide Codeforces difficulty distribution (e.g. "800", "1200", "1600"). */
  ratingBuckets?: Record<string, number>;
  /** Club-wide upsolves vs live contests vs virtuals split. */
  modeTotals?: { practice: number; contestant: number; virtual: number; outOfComp: number };
  /** Club-wide 1st-try AC percentage across solved problems. */
  clubFirstTryRate?: number | null;
  /** Club-wide Codeforces rank-ups grouped by target rank. */
  clubRankUps?: { rank: string; count: number }[];
  /** Hardest rated Codeforces problem solved by a public PSUT coder this year. */
  hardestClubSolve?: { key: string; name: string; rating: number; handle: string; solverRating: number | null } | null;
  /** Top 3 most-similar public PSUT coder duos of the year. */
  codingTwins?: ClubCodingTwin[];
  /** Lookup of each public coder's #1 Coding Twin (lowercase handle -> twin). */
  twinByHandle?: Record<string, PersonalCodingTwin>;
  /** TLE Eliminators CP-31 sheet club progress & top grinders. */
  cp31?: ClubCp31Summary | null;
  /** Rich TLE Bot economy, ChristmasFarewell lore & #pets Hall of Fame. */
  botAndPets?: ClubBotAndPetsSummary | null;
  builtAt: string;
};
