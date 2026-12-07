import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { availableShareKinds, buildDiscordCopyText, buildDiscordShareEmbed, isWrappedShareKind } from "./wrapped-share";
import type { PersonalWrappedPayload } from "./wrapped-types";

function samplePayload(): PersonalWrappedPayload {
  return {
    year: 2026,
    userId: "u-1",
    handle: "omar_psut",
    name: "Omar",
    kind: "student",
    batch: 2024,
    equipped: {},
    cf: {
      handle: "omar_psut",
      year: 2026,
      rating: 1840,
      maxRating: 1885,
      rank: "expert",
      avatar: null,
      totalSubmissions: 180,
      acceptedSubmissions: 110,
      uniqueSolves: 96,
      activeDays: 70,
      longestStreak: 19,
      longestWeekendStreak: 5,
      monthlySolves: Array(12).fill(8),
      hourCounts: Array(24).fill(4),
      weekdayCounts: Array(7).fill(12),
      busiestDay: null,
      firstSolve: null,
      lastSolve: null,
      hardestSolve: { key: "2000-E", name: "Tree DP", rating: 2200 },
      avgSolvedRating: 1650,
      ratingBuckets: {},
      topTags: [{ tag: "dp", count: 30 }],
      verdicts: { ok: 110, wa: 50, tle: 10, mle: 2, re: 3, ce: 5, other: 0 },
      firstTrySolves: 60,
      firstTryRate: 63,
      mostPersistent: null,
      longestGrudge: null,
      heartbreak: null,
      topLanguages: [{ lang: "C++", count: 180 }],
      modes: { contestant: 20, virtual: 10, practice: 150, outOfComp: 0 },
      fastestContestSolve: null,
      latestClutchSolve: null,
      teams: [],
      topTeammates: [],
      ratedContests: 4,
      ratingStart: 1610,
      ratingEnd: 1840,
      ratingPeak: 1885,
      ratingDelta: 230,
      biggestGain: { contestId: 2040, contestName: "Round 1040", rank: 280, oldRating: 1705, newRating: 1840, delta: 135, at: "2026-08-20T16:35:00Z" },
      biggestDrop: null,
      bestRank: { contestName: "Round 1040", rank: 280 },
      rankUps: [{ from: "Specialist", to: "Expert", contestName: "Round 1040", rating: 1840 }],
      ratingTimeline: [],
    },
    arena: {
      isArenaActive: true,
      gpEarned: 150,
      questsSolved: 4,
      questsRerolls: 1,
      questsAbandoned: 0,
      bestQuestCombo: 3,
      fastestQuestSec: 420,
      dailySolves: 12,
      dailyFirstBloods: 3,
      hiitDaysSolved: 5,
      hiitEditionsJoined: 1,
      duelsPlayed: 5,
      duelWins: 4,
      duelLosses: 1,
      duelDraws: 0,
      duelRating: 1320,
      topRival: { handle: "zaid_acm", name: "Zaid", played: 3, wins: 2, losses: 1 },
      tournamentsPlayed: 1,
      tournamentWins: 0,
      minidivsPlayed: 2,
      minidivsHosted: 1,
      minidivsWon: 1,
      ideRuns: 45,
      ideOkRuns: 30,
      ideCpuMs: 12000,
      ideFiles: 8,
      ideTopLang: "C++",
      lecturesDone: 4,
      lecturesTaught: 0,
      coachStudyMin: 120,
      coachAssignmentsDone: 3,
      traineesCoached: 0,
      traineesRatingGain: 0,
      coachHandle: null,
      badgesUnlocked: 6,
      weeklyCrowns: 1,
      monthlyCrowns: 0,
      shopItemsBought: 1,
      shopGpSpent: 50,
      soloRate: 90,
    },
    discord: {
      discordId: "1001",
      username: "omar_psut",
      messageCount: 420,
      attachmentCount: 20,
      reactionsReceived: 215,
      repliesReceived: 94,
      activeDays: 112,
      longestStreak: 19,
      topEmoji: "🔥",
      topEmojiCount: 64,
      channelCounts: { general: 200 },
      topChannel: { name: "general", count: 200, pct: 48 },
      hourCounts: Array(24).fill(5),
      weekdayCounts: Array(7).fill(20),
      busiestDay: null,
      replyPartners: [],
      topMessageUrl: null,
      topMessageReactions: 0,
      topMessageChannel: null,
      helpChannelMessages: 20,
      legacyBotCommands: 67,
      legacyBotTopCommands: [{ cmd: ";gitgud", count: 18 }],
      legacyBotNogudCount: 4,
      botInsights: {
        signatureCommand: { cmd: ";stay", count: 3, lift: 5.2 },
        topCommands: [{ cmd: ";gitgud", category: "gitgud", count: 18 }],
        gotgudCount: 14,
        nogudCount: 4,
        followThroughPct: 78,
        avgGitgudDelta: 200,
        leaderboardChecks: 18,
        oracleCount: 2,
        prizeHunterCount: 1,
        topStalked: { target: "yourself", count: 2, isSelf: true },
        farewell: { total: 5, signed: true, gifts: 1, stayBribes: 2, checks: 1 },
        pets: {
          posts: 2,
          media: 3,
          reactions: 33,
          topEmoji: "❤️",
          topPost: {
            messageId: "70001",
            channelId: "9990002",
            authorId: "1001",
            authorName: "omar_psut",
            reactions: 33,
            topEmoji: "❤️",
            at: "2026-05-14T16:00:00Z",
            attachmentCount: 2,
            url: "https://discord.com/channels/1/2/70001",
          },
        },
        pxlBotQuote: "You tried to bribe PXL to ;stay 2× during Christmas Farewell.",
        pxlPetsQuote: "Thank you for paying your 2× pet tax.",
      },
    },
    archetype: {
      id: "midnight",
      title: "THE 2 AM OWL",
      icon: "🦉",
      accent: "grape",
      tagline: "Sharpest when Amman sleeps.",
      description: "Night owl coder.",
      pxlMood: "happy",
    },
    talkToSolve: null,
    clockArchetype: { title: "2 AM OWL", peakHour: 2, blurb: "Peak solves at 2 AM." },
    insights: [],
    championTitles: ["🎄 PXL'S #1 FAN"],
    builtAt: "2026-12-05T00:00:00Z",
  };
}

describe("wrapped-share", () => {
  it("lists all available share kinds and builds overview embed with 16:9 card PNG", () => {
    const p = samplePayload();
    const kinds = availableShareKinds(p).map((k) => k.id);
    assert.deepEqual(kinds, ["overview", "solves", "rating", "arena", "bot", "pets"]);
    assert.equal(isWrappedShareKind("pets"), true);
    assert.equal(isWrappedShareKind("invalid"), false);

    const overview = buildDiscordShareEmbed(p, "overview", "https://arena.psutacm.com/");
    assert.ok(overview.title.includes("omar\\_psut"));
    assert.equal(overview.image?.url, "https://arena.psutacm.com/api/wrapped/2026/card?handle=omar_psut&format=og");
    assert.ok(overview.fields.some((f) => f.name.includes("Champion")));

    const botEmbed = buildDiscordShareEmbed(p, "bot", "https://arena.psutacm.com", {
      costume: "wizard",
      theme: "sunset",
    });
    assert.equal(
      botEmbed.image?.url,
      "https://arena.psutacm.com/api/wrapped/2026/card?handle=omar_psut&format=og&kind=bot&costume=wizard&theme=sunset",
    );
    assert.equal(botEmbed.color, 0xe0457b);
    assert.ok(botEmbed.fields.some((f) => f.value.includes("5.2×")));

    const petsCopy = buildDiscordCopyText(p, "pets", "https://arena.psutacm.com");
    assert.ok(petsCopy.includes("#pets Tax Report"));
    assert.ok(petsCopy.includes("33"));
  });
});
