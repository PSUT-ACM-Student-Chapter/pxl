// Pure archetype classifier, Talk-to-Solve analyzer, Coding Clock persona,
// and creative insight generator (no DB, no network) so everything is unit-tested.
// Carefully balanced for ALL user segments:
//   - Brand-new Arena members & CF-only active coders
//   - Arena power-users (Duels, Gitgud, Daily Gud, HIIT, PXL IDE)
//   - Coaches & Track Trainers
//   - ICPC Team players
//   - Discord community regulars

import type {
  ArenaYearSummary,
  CfYearSummary,
  DiscordYearSummary,
  TalkToSolveBadge,
  WrappedArchetype,
  WrappedInsight,
} from "./wrapped-types";

export const ARCHETYPES: Record<string, WrappedArchetype> = {
  sensei: {
    id: "sensei",
    title: "THE SENSEI",
    icon: "🎓",
    accent: "grape",
    tagline: "Raising the next generation of PSUT legends.",
    description: "You spent the year teaching lectures, mentoring trainees, and lifting the whole chapter's rating.",
    pxlMood: "happy",
  },
  icpc_squad: {
    id: "icpc_squad",
    title: "THE ICPC CAPTAIN",
    icon: "🏆",
    accent: "amber",
    tagline: "Three brains, one keyboard, zero hesitation.",
    description: "You thrived in team contests and gym virtuals — competitive programming is a team sport to you.",
    pxlMood: "wow",
  },
  midnight_sniper: {
    id: "midnight_sniper",
    title: "THE MIDNIGHT SNIPER",
    icon: "🎯",
    accent: "signal",
    tagline: "First Blood before Amman even finishes yawning.",
    description: "When the clock hits midnight or a fresh problem drops, your AC hits the judge first.",
    pxlMood: "wow",
  },
  duelist: {
    id: "duelist",
    title: "THE ARENA DUELIST",
    icon: "⚔",
    accent: "signal",
    tagline: "1v1 me, 45 minutes, no excuses.",
    description: "You lived for head-to-head Arena duels and tournament brackets — thriving under live pressure.",
    pxlMood: "wow",
  },
  ironman: {
    id: "ironman",
    title: "THE IRONMAN",
    icon: "🔥",
    accent: "amber",
    tagline: "Consistency beats talent when talent skips a day.",
    description: "Day after day, streak after streak — you showed up and put green verdicts on the board.",
    pxlMood: "happy",
  },
  main_character: {
    id: "main_character",
    title: "THE MAIN CHARACTER",
    icon: "★",
    accent: "acm",
    tagline: "Carrying both the scoreboard and #general.",
    description: "High solves on Codeforces AND active in the PSUT Discord — you were everywhere this year.",
    pxlMood: "wow",
  },
  dp_wizard: {
    id: "dp_wizard",
    title: "THE DP WIZARD",
    icon: "✦",
    accent: "grape",
    tagline: "Memoized the entire year in O(n).",
    description: "Dynamic programming, trees, and graphs — while others panicked, you wrote the transition.",
    pxlMood: "think",
  },
  speedrunner: {
    id: "speedrunner",
    title: "THE SPEEDRUNNER",
    icon: "⚡",
    accent: "phosphor",
    tagline: "First-try AC before the statement finishes loading.",
    description: "Razor-sharp precision, high first-try sniper rate, and blistering fast quest & contest solves.",
    pxlMood: "wow",
  },
  chaos_merchant: {
    id: "chaos_merchant",
    title: "THE CHAOS MERCHANT",
    icon: "🎲",
    accent: "signal",
    tagline: "No risk, no +150, no story to tell.",
    description: "Wild rating swings, bold attempts, and fearless rerolls — your year was pure cinema.",
    pxlMood: "wow",
  },
  unstoppable_grinder: {
    id: "unstoppable_grinder",
    title: "THE RELENTLESS GRINDER",
    icon: "🛡",
    accent: "phosphor",
    tagline: "10 Wrong Answers? Make it 11, then AC.",
    description: "You never backed down from a tough problem and put in serious volume across the entire year.",
    pxlMood: "happy",
  },
  rising_star: {
    id: "rising_star",
    title: "THE RISING STAR",
    icon: "▲",
    accent: "phosphor",
    tagline: "That rating graph only knows one direction: UP.",
    description: "Big rating gains and rank-ups — everyone on the PSUT scoreboard noticed your climb.",
    pxlMood: "wow",
  },
  community_pillar: {
    id: "community_pillar",
    title: "THE COMMUNITY PILLAR",
    icon: "💬",
    accent: "acm",
    tagline: "The heartbeat of the PSUT ACM Discord.",
    description: "Whether helping in #cp-help or keeping the server alive after contests, you made PSUT feel like home.",
    pxlMood: "happy",
  },
  silent_assassin: {
    id: "silent_assassin",
    title: "THE SILENT ASSASSIN",
    icon: "🕶",
    accent: "acm",
    tagline: "Zero noise. Pure green verdicts.",
    description: "You quietly racked up solves in the background and let your Codeforces profile do the talking.",
    pxlMood: "think",
  },
  arena_rookie: {
    id: "arena_rookie",
    title: "THE NEW CHALLENGER",
    icon: "▶",
    accent: "acm",
    tagline: "Player 1 has entered the Arena.",
    description: "Every Grandmaster started with their first Accepted submission. Your breakout season starts now.",
    pxlMood: "happy",
  },
};

export function classifyArchetype(
  cf: CfYearSummary,
  arena: ArenaYearSummary,
  discord: DiscordYearSummary | null,
): WrappedArchetype {
  // 1. Coaches & Trainers who actively taught/mentored this year
  if (arena.lecturesTaught >= 2 || arena.traineesCoached >= 2) {
    return ARCHETYPES.sensei;
  }

  // 2. Main Character: high CF solves AND active Discord presence
  if (cf.uniqueSolves >= 100 && (discord?.messageCount ?? 0) >= 200) {
    return ARCHETYPES.main_character;
  }

  // 3. ICPC Captain: active team player (3+ team contests or 20+ team solves)
  const totalTeamContests = cf.teams.reduce((s, t) => s + t.contests, 0);
  const totalTeamSolves = cf.teams.reduce((s, t) => s + t.solves, 0);
  if (totalTeamContests >= 3 || totalTeamSolves >= 20) {
    return ARCHETYPES.icpc_squad;
  }

  // 4. Arena Duelist: active in 1v1 duels or tournaments
  if (arena.duelsPlayed >= 8 || arena.tournamentWins >= 1 || arena.tournamentsPlayed >= 2) {
    return ARCHETYPES.duelist;
  }

  // 5. Midnight Sniper: Daily First Bloods OR >30% solves in 00:00-02:59 Amman
  const midnightSolves = (cf.hourCounts[0] ?? 0) + (cf.hourCounts[1] ?? 0) + (cf.hourCounts[2] ?? 0);
  if (arena.dailyFirstBloods >= 3 || (cf.uniqueSolves >= 30 && midnightSolves / Math.max(1, cf.uniqueSolves) >= 0.3)) {
    return ARCHETYPES.midnight_sniper;
  }

  // 6. Rising Star: +150 net rating or rank-ups
  if ((cf.ratingDelta ?? 0) >= 150 || cf.rankUps.length >= 2) {
    return ARCHETYPES.rising_star;
  }

  // 7. Ironman: strong streak or HIIT dedication
  if (cf.longestStreak >= 21 || arena.hiitDaysSolved >= 15) {
    return ARCHETYPES.ironman;
  }

  // 8. Speedrunner: high first-try accuracy or strong quest combo
  if ((cf.uniqueSolves >= 40 && cf.firstTryRate >= 68) || arena.bestQuestCombo >= 5) {
    return ARCHETYPES.speedrunner;
  }

  // 9. DP Wizard: dp/graphs/trees in top 2 tags with solid volume
  const top2Tags = new Set(cf.topTags.slice(0, 2).map((t) => t.tag));
  if (cf.uniqueSolves >= 40 && (top2Tags.has("dp") || top2Tags.has("trees") || top2Tags.has("graphs"))) {
    return ARCHETYPES.dp_wizard;
  }

  // 10. Chaos Merchant: wild swings or heavy rerolls or high WA persistence
  const maxSwing = Math.max(cf.biggestGain?.delta ?? 0, Math.abs(cf.biggestDrop?.delta ?? 0));
  if (maxSwing >= 130 || arena.questsRerolls >= 15 || (cf.mostPersistent?.wrongAttempts ?? 0) >= 12) {
    return ARCHETYPES.chaos_merchant;
  }

  // 11. Community Pillar: active in Discord even with moderate CF solves
  if ((discord?.messageCount ?? 0) >= 120 || (discord?.helpChannelMessages ?? 0) >= 25) {
    return ARCHETYPES.community_pillar;
  }

  // 12. Relentless Grinder: strong CF solve volume
  if (cf.uniqueSolves >= 120) {
    return ARCHETYPES.unstoppable_grinder;
  }

  // 13. Silent Assassin: solid CF solves with quiet Discord
  if (cf.uniqueSolves >= 25) {
    return ARCHETYPES.silent_assassin;
  }

  // 14. Welcoming fallback for brand-new / low-volume members
  return ARCHETYPES.arena_rookie;
}

export function classifyClock(hourCounts: readonly number[]): { title: string; peakHour: number; blurb: string } {
  let peakHour = 21;
  let peakVal = -1;
  let total = 0;
  for (let h = 0; h < 24; h++) {
    const v = hourCounts[h] ?? 0;
    total += v;
    if (v > peakVal) {
      peakVal = v;
      peakHour = h;
    }
  }
  if (total === 0) {
    return { title: "FRESH CLOCK", peakHour: 20, blurb: "Your Amman coding clock is ready to start ticking." };
  }
  const fmt = (h: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? "AM" : "PM"}`;
  if (peakHour >= 0 && peakHour < 5) {
    return {
      title: "THE 2 AM OWL",
      peakHour,
      blurb: `Peak focus at ${fmt(peakHour)} Amman — when the campus sleeps, your compiler wakes up.`,
    };
  }
  if (peakHour >= 5 && peakHour < 12) {
    return {
      title: "THE EARLY BIRD",
      peakHour,
      blurb: `Peak focus at ${fmt(peakHour)} Amman — solving problems before most people find coffee.`,
    };
  }
  if (peakHour >= 12 && peakHour < 18) {
    return {
      title: "THE AFTERNOON GRINDER",
      peakHour,
      blurb: `Peak focus at ${fmt(peakHour)} Amman — squeezing AC verdicts right between lectures.`,
    };
  }
  return {
    title: "THE NIGHT SHIFT",
    peakHour,
    blurb: `Peak focus at ${fmt(peakHour)} Amman — classic prime-time Codeforces energy.`,
  };
}

export function classifyTalkToSolve(
  cf: CfYearSummary,
  discord: DiscordYearSummary | null,
): TalkToSolveBadge | null {
  if (!discord || discord.messageCount === 0) return null;
  const solves = cf.uniqueSolves;
  const msgs = discord.messageCount;

  if (solves >= 80 && msgs >= 300) {
    return {
      title: "THE MAIN CHARACTER",
      ratio: `${msgs} msgs · ${solves} ACs`,
      blurb: "Dominating Codeforces AND carrying the Discord chat simultaneously.",
    };
  }
  if (discord.helpChannelMessages >= 20) {
    return {
      title: "THE 24/7 TA",
      ratio: `${discord.helpChannelMessages} help msgs`,
      blurb: "Showing up in help channels to unblock fellow PSUT coders. Respect.",
    };
  }
  if (solves >= 40 && msgs <= Math.max(25, Math.round(solves * 0.4))) {
    return {
      title: "THE SILENT ASSASSIN",
      ratio: `${solves} ACs · ${msgs} msgs`,
      blurb: "Minimal chat, maximum green verdicts. Your submissions do the talking.",
    };
  }
  if (msgs >= 200 && solves < Math.max(25, Math.round(msgs / 12))) {
    return {
      title: "CERTIFIED YAPPER",
      ratio: `${msgs} msgs · ${solves} ACs`,
      blurb: "Carrying #general on your back — PSUT Discord wouldn't be the same without you.",
    };
  }
  const perSolve = solves > 0 ? (msgs / solves).toFixed(1) : "∞";
  return {
    title: "BALANCED CODER",
    ratio: `${perSolve} msgs / AC`,
    blurb: "Healthy mix of grinding problems and hanging out with the community.",
  };
}

export function verdictRoast(cf: CfYearSummary): string {
  const { wa, tle, mle, re, ce } = cf.verdicts;
  const totalBad = wa + tle + mle + re + ce;
  if (totalBad === 0) return "Clean sheet! Not a single red verdict in sight.";
  if (tle >= 15 && tle / totalBad >= 0.22) return `${tle} TLEs — time to swap std::endl for '\\n' and check that O(n²)!`;
  if (ce >= 10 && ce / totalBad >= 0.2) return `${ce} Compile Errors — missing semicolons were your true arch-nemesis.`;
  if (re >= 10 && re / totalBad >= 0.18) return `${re} Runtime Errors — out-of-bounds arrays fear your name.`;
  if (mle >= 5) return `${mle} Memory Limit Exceeded — allocating 10⁸ long longs like RAM is free.`;
  if (cf.firstTryRate >= 65 && cf.uniqueSolves >= 20) return `${cf.firstTryRate}% first-try AC rate — surgical precision.`;
  return `${wa} Wrong Answers couldn't stop you — every red verdict was just a hint in disguise.`;
}

/** Generate 3-5 bite-sized, personalized creative insights for the member's summary & cards. */
export function buildPersonalInsights(
  cf: CfYearSummary,
  arena: ArenaYearSummary,
  discord: DiscordYearSummary | null,
): WrappedInsight[] {
  const out: WrappedInsight[] = [];

  if (cf.mostPersistent) {
    out.push({
      icon: "🛡",
      label: "Most Persistent",
      value: `${cf.mostPersistent.wrongAttempts} tries → AC`,
      detail: `${cf.mostPersistent.name}${cf.mostPersistent.rating ? ` (${cf.mostPersistent.rating})` : ""}`,
    });
  }

  if (cf.heartbreak) {
    const vLabel = cf.heartbreak.verdict.replace(/_/g, " ");
    out.push({
      icon: "💔",
      label: "Heartbreak of the Year",
      value: `Failed on Test ${cf.heartbreak.passedTests + 1}`,
      detail: `${vLabel} on ${cf.heartbreak.name}`,
    });
  }

  if (cf.teams.length > 0) {
    const top = cf.teams[0];
    out.push({
      icon: "🤝",
      label: "Top ICPC / CF Squad",
      value: top.teamName,
      detail: `${top.contests} contest${top.contests === 1 ? "" : "s"} · ${top.solves} solves${top.teammates.length ? ` with ${top.teammates.slice(0, 2).join(", ")}` : ""}`,
    });
  }

  if (cf.uniqueSolves >= 10) {
    out.push({
      icon: "🎯",
      label: "First-Try Sniper",
      value: `${cf.firstTryRate}%`,
      detail: `${cf.firstTrySolves} of ${cf.uniqueSolves} problems AC'd on attempt #1`,
    });
  }

  if (arena.topRival) {
    out.push({
      icon: "⚔",
      label: "Arena Rival",
      value: `@${arena.topRival.handle}`,
      detail: `${arena.topRival.played} duels (${arena.topRival.wins}W – ${arena.topRival.losses}L)`,
    });
  } else if (arena.ideRuns >= 10) {
    out.push({
      icon: "💻",
      label: "PXL IDE Runs",
      value: `${arena.ideRuns} runs`,
      detail: `${(arena.ideCpuMs / 1000).toFixed(1)}s CPU burned${arena.ideTopLang ? ` · fav ${arena.ideTopLang.toUpperCase()}` : ""}`,
    });
  }

  if (discord && discord.replyPartners.length > 0) {
    const b = discord.replyPartners[0];
    out.push({
      icon: "💬",
      label: "Discord Bestie",
      value: b.handle ? `@${b.handle}` : b.username,
      detail: `${b.count} back-and-forth replies in PSUT Discord`,
    });
  }

  return out.slice(0, 6);
}

export const GOAL_PLEDGES = [
  "Reach the next Codeforces rank",
  "Solve 150+ problems next year",
  "Win 10 Arena 1v1 Duels",
  "Keep a 30-day solve streak",
  "Compete in PCPC / ICPC with a PSUT team",
  "Finish a full HIIT season",
  "Coach or help beginners in #cp-help",
] as const;
