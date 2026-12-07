import assert from "node:assert/strict";
import test from "node:test";
import { buildPersonalInsights, classifyArchetype, classifyClock, classifyTalkToSolve, verdictRoast } from "./wrapped-archetypes";
import type { ArenaYearSummary, CfYearSummary, DiscordYearSummary } from "./wrapped-types";

function emptyCf(overrides: Partial<CfYearSummary> = {}): CfYearSummary {
  return {
    handle: "tester",
    year: 2026,
    rating: 1200,
    maxRating: 1250,
    rank: "pupil",
    avatar: null,
    totalSubmissions: 0,
    acceptedSubmissions: 0,
    uniqueSolves: 0,
    activeDays: 0,
    longestStreak: 0,
    longestWeekendStreak: 0,
    monthlySolves: Array(12).fill(0),
    hourCounts: Array(24).fill(0),
    weekdayCounts: Array(7).fill(0),
    busiestDay: null,
    firstSolve: null,
    lastSolve: null,
    hardestSolve: null,
    avgSolvedRating: null,
    ratingBuckets: {},
    topTags: [],
    verdicts: { ok: 0, wa: 0, tle: 0, mle: 0, re: 0, ce: 0, other: 0 },
    firstTrySolves: 0,
    firstTryRate: 0,
    mostPersistent: null,
    longestGrudge: null,
    heartbreak: null,
    topLanguages: [],
    modes: { contestant: 0, virtual: 0, practice: 0, outOfComp: 0 },
    fastestContestSolve: null,
    latestClutchSolve: null,
    teams: [],
    topTeammates: [],
    ratedContests: 0,
    ratingStart: null,
    ratingEnd: null,
    ratingPeak: null,
    ratingDelta: null,
    biggestGain: null,
    biggestDrop: null,
    bestRank: null,
    rankUps: [],
    ratingTimeline: [],
    ...overrides,
  };
}

function emptyArena(overrides: Partial<ArenaYearSummary> = {}): ArenaYearSummary {
  return {
    isArenaActive: false,
    gpEarned: 0,
    questsSolved: 0,
    questsRerolls: 0,
    questsAbandoned: 0,
    bestQuestCombo: 0,
    fastestQuestSec: null,
    dailySolves: 0,
    dailyFirstBloods: 0,
    hiitDaysSolved: 0,
    hiitEditionsJoined: 0,
    duelsPlayed: 0,
    duelWins: 0,
    duelLosses: 0,
    duelDraws: 0,
    duelRating: 1200,
    topRival: null,
    tournamentsPlayed: 0,
    tournamentWins: 0,
    minidivsPlayed: 0,
    minidivsHosted: 0,
    minidivsWon: 0,
    ideRuns: 0,
    ideOkRuns: 0,
    ideCpuMs: 0,
    ideFiles: 0,
    ideTopLang: null,
    lecturesDone: 0,
    lecturesTaught: 0,
    coachStudyMin: 0,
    coachAssignmentsDone: 0,
    traineesCoached: 0,
    traineesRatingGain: 0,
    coachHandle: null,
    badgesUnlocked: 0,
    weeklyCrowns: 0,
    monthlyCrowns: 0,
    shopItemsBought: 0,
    shopGpSpent: 0,
    soloRate: null,
    ...overrides,
  };
}

function emptyDiscord(overrides: Partial<DiscordYearSummary> = {}): DiscordYearSummary {
  return {
    discordId: "123",
    username: "tester",
    messageCount: 0,
    attachmentCount: 0,
    reactionsReceived: 0,
    repliesReceived: 0,
    activeDays: 0,
    longestStreak: 0,
    topEmoji: null,
    topEmojiCount: 0,
    channelCounts: {},
    topChannel: null,
    hourCounts: Array(24).fill(0),
    weekdayCounts: Array(7).fill(0),
    busiestDay: null,
    replyPartners: [],
    topMessageUrl: null,
    topMessageReactions: 0,
    topMessageChannel: null,
    helpChannelMessages: 0,
    legacyBotCommands: 0,
    legacyBotTopCommands: [],
    legacyBotNogudCount: 0,
    ...overrides,
  };
}

test("classifyArchetype handles coaches, teams, duelists, main characters, and newcomers", () => {
  assert.equal(classifyArchetype(emptyCf(), emptyArena({ lecturesTaught: 4 }), null).id, "sensei");
  assert.equal(
    classifyArchetype(
      emptyCf({ uniqueSolves: 140 }),
      emptyArena(),
      emptyDiscord({ messageCount: 350 }),
    ).id,
    "main_character",
  );
  assert.equal(
    classifyArchetype(
      emptyCf({ teams: [{ teamName: "PSUT-1", teammates: ["b"], contests: 5, solves: 24, submissions: 50 }] }),
      emptyArena(),
      null,
    ).id,
    "icpc_squad",
  );
  assert.equal(classifyArchetype(emptyCf(), emptyArena({ duelsPlayed: 10 }), null).id, "duelist");
  assert.equal(classifyArchetype(emptyCf({ uniqueSolves: 3 }), emptyArena(), null).id, "arena_rookie");
});

test("classifyClock detects 2 AM owls and fresh clocks", () => {
  const hours = Array(24).fill(0);
  hours[2] = 45;
  assert.equal(classifyClock(hours).title, "THE 2 AM OWL");
  assert.equal(classifyClock(Array(24).fill(0)).title, "FRESH CLOCK");
});

test("classifyTalkToSolve produces playful crossover badges", () => {
  assert.equal(classifyTalkToSolve(emptyCf({ uniqueSolves: 100 }), emptyDiscord({ messageCount: 15 }))?.title, "THE SILENT ASSASSIN");
  assert.equal(classifyTalkToSolve(emptyCf({ uniqueSolves: 10 }), emptyDiscord({ messageCount: 400 }))?.title, "CERTIFIED YAPPER");
  assert.equal(classifyTalkToSolve(emptyCf({ uniqueSolves: 20 }), emptyDiscord({ messageCount: 50, helpChannelMessages: 30 }))?.title, "THE 24/7 TA");
});

test("verdictRoast and buildPersonalInsights highlight key stories", () => {
  const cf = emptyCf({
    uniqueSolves: 50,
    firstTrySolves: 30,
    firstTryRate: 60,
    verdicts: { ok: 50, wa: 10, tle: 25, mle: 0, re: 2, ce: 1, other: 0 },
    mostPersistent: { key: "2000-C", name: "Boss", rating: 1700, wrongAttempts: 9, spanDays: 3, solvedAt: "2026-05-01T00:00:00Z" },
    heartbreak: { key: "2000-D", name: "Pain", rating: 1900, verdict: "WRONG_ANSWER", passedTests: 88, at: "2026-06-01T00:00:00Z" },
  });
  assert.match(verdictRoast(cf), /TLE/);
  const insights = buildPersonalInsights(cf, emptyArena(), null);
  assert.ok(insights.some((i) => i.label === "Most Persistent"));
  assert.ok(insights.some((i) => i.label === "Heartbreak of the Year"));
});
