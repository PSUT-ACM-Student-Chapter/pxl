import { estimatePerformance, rankIndex, rankName } from "./rating-moves";

// Pure club-wide rated-round analytics for /contests?tab=analysis.
// Given raw rows from Postgres (rating_changes, contests, solves, live_events,
// problems), computes:
//   1. Overview KPIs & club highlights
//   2. Rating tier health & recent rank breakthroughs
//   3. Performance by Codeforces division
//   4. Upsolve follow-through for recent rounds
//   5. Club problem funnel (A -> B -> C -> ...) & toughest tags / rating walls
//   6. Club form & consistency leaderboard

export type AnalysisWindow = "10" | "30" | "semester" | "all";

export type Division = "Div. 1" | "Div. 1+2" | "Div. 2" | "Div. 3" | "Div. 4" | "Edu" | "Global" | "Other";

export type RawRatingRow = {
  userId: string;
  handle: string;
  contestId: number;
  contestName: string;
  rank: number;
  oldRating: number;
  newRating: number;
  at: number; // ms
};

export type RawContestWindow = {
  contestId: number;
  endsAt: number; // ms
};

export type RawSolveRow = {
  userId: string;
  contestId: number;
  solvedAt: number; // ms
};

export type RawLiveEventRow = {
  userId: string;
  contestId: number;
  problemIndex: string;
  verdict: string;
};

export type RawProblemMeta = {
  contestId: number;
  index: string;
  rating: number | null;
  tags: string[];
};

export type RoundUpsolvePoint = {
  contestId: number;
  shortName: string;
  turnout: number;
  upsolves: number;
  upsolveRate: number; // % of round participants who upsolved >= 1 problem
};

export type DivisionStat = {
  division: Division;
  rounds: number;
  avgTurnout: number;
  avgDelta: number;
  avgPerf: number;
  gainRate: number;
};

export type TierStat = {
  tier: string; // "Newbie", "Pupil", "Specialist", "Expert", "CM+"
  minRating: number;
  entries: number;
  uniqueMembers: number;
  avgDelta: number;
  avgPerf: number;
  gainRate: number;
  upsolveRate: number;
};

export type PromotionEvent = {
  handle: string;
  from: string;
  to: string;
  oldRating: number;
  newRating: number;
  delta: number;
  contestId: number;
  shortName: string;
};

export type ClubHighlights = {
  peakTurnout: { count: number; contestId: number; shortName: string } | null;
  bestPerf: { perf: number; handle: string; contestId: number; shortName: string } | null;
  bestPlace: { rank: number; handle: string; contestId: number; shortName: string } | null;
  ironman: { handle: string; rounds: number; totalRounds: number } | null;
};

export type MemberForm = {
  handle: string;
  rounds: number;
  totalDelta: number;
  avgPerf: number;
  medianRank: number;
  gained: number;
  lost: number;
  promotions: number;
  latestRating: number;
  upsolves: number;
};

export type FunnelStep = {
  slot: string; // "A", "B", "C", "D", "E", "F+"
  participants: number;
  attempted: number;
  solved: number;
  solveRate: number; // 0-100 (% of participants in rounds with this slot)
  avgWrongBeforeAc: number;
};

export type WallItem = {
  label: string;
  attempts: number; // distinct (user, contest, problem) attempts
  solves: number;
  solveRate: number; // 0-100
};

export type RoundAnalysisData = {
  summary: {
    rounds: number;
    uniqueMembers: number;
    participations: number;
    avgTurnout: number;
    gainRate: number;
    promotions: number;
    drops: number;
    totalUpsolves: number;
    upsolveRate: number; // % of participations that followed up with >=1 upsolve
    liveSweptRounds: number;
  };
  highlights: ClubHighlights;
  recentUpsolves: RoundUpsolvePoint[];
  divisions: DivisionStat[];
  tiers: TierStat[];
  recentPromotions: PromotionEvent[];
  members: MemberForm[];
  funnel: FunnelStep[];
  wallTags: WallItem[];
  wallRatings: WallItem[];
};

/** Classify a Codeforces contest name into a clean division bucket. */
export function classifyDivision(name: string): Division {
  const n = name.toLowerCase();
  if (n.includes("educational")) return "Edu";
  if (n.includes("global round")) return "Global";
  const has1 = /div\.\s*1\b/.test(n);
  const has2 = /div\.\s*2\b/.test(n);
  if (has1 && has2) return "Div. 1+2";
  if (has1) return "Div. 1";
  if (has2) return "Div. 2";
  if (/div\.\s*3\b/.test(n)) return "Div. 3";
  if (/div\.\s*4\b/.test(n)) return "Div. 4";
  return "Other";
}

/** Compact label for chart ticks/cards: "CF #1139 (D2)", "Edu #176", etc. */
export function shortContestName(name: string): string {
  const edu = /educational codeforces round\s+(\d+)/i.exec(name);
  if (edu) return `Edu #${edu[1]}`;
  const glob = /codeforces global round\s+(\d+)/i.exec(name);
  if (glob) return `Global #${glob[1]}`;
  const cf = /codeforces round\s+#?(\d+)/i.exec(name);
  if (cf) {
    const div = classifyDivision(name);
    const tag =
      div === "Div. 1" ? "D1" : div === "Div. 2" ? "D2" : div === "Div. 3" ? "D3" : div === "Div. 4" ? "D4" : div === "Div. 1+2" ? "D1+2" : "";
    return tag ? `CF #${cf[1]} (${tag})` : `CF #${cf[1]}`;
  }
  return name.length > 22 ? `${name.slice(0, 20)}…` : name;
}

/** Normalize problem index into funnel bucket: A, B, C, D, E, F+. */
function funnelSlot(index: string): string {
  const letter = index.trim().toUpperCase().charAt(0);
  if (!letter || letter < "A" || letter > "Z") return "F+";
  return letter >= "F" ? "F+" : letter;
}

function median(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

const DIVISION_ORDER: Division[] = ["Div. 1", "Div. 1+2", "Div. 2", "Edu", "Div. 3", "Div. 4", "Global", "Other"];
const FUNNEL_SLOTS = ["A", "B", "C", "D", "E", "F+"] as const;
const TIER_BUCKETS = [
  { tier: "Newbie", minRating: 0, test: (r: number) => r < 1200 },
  { tier: "Pupil", minRating: 1200, test: (r: number) => r >= 1200 && r < 1400 },
  { tier: "Specialist", minRating: 1400, test: (r: number) => r >= 1400 && r < 1600 },
  { tier: "Expert", minRating: 1600, test: (r: number) => r >= 1600 && r < 1900 },
  { tier: "CM+", minRating: 1900, test: (r: number) => r >= 1900 },
] as const;

export function buildRoundAnalysis(input: {
  ratings: RawRatingRow[];
  contests: RawContestWindow[];
  solves: RawSolveRow[];
  liveEvents: RawLiveEventRow[];
  problems: RawProblemMeta[];
}): RoundAnalysisData {
  const { ratings, contests, solves, liveEvents, problems } = input;

  if (!ratings.length) {
    return {
      summary: {
        rounds: 0,
        uniqueMembers: 0,
        participations: 0,
        avgTurnout: 0,
        gainRate: 0,
        promotions: 0,
        drops: 0,
        totalUpsolves: 0,
        upsolveRate: 0,
        liveSweptRounds: 0,
      },
      highlights: { peakTurnout: null, bestPerf: null, bestPlace: null, ironman: null },
      recentUpsolves: [],
      divisions: [],
      tiers: [],
      recentPromotions: [],
      members: [],
      funnel: [],
      wallTags: [],
      wallRatings: [],
    };
  }

  // Index participants & fallback contest end timestamps from ratings.
  const participantsByContest = new Map<number, Set<string>>();
  const contestMaxAt = new Map<number, number>();
  for (const r of ratings) {
    let set = participantsByContest.get(r.contestId);
    if (!set) {
      set = new Set();
      participantsByContest.set(r.contestId, set);
    }
    set.add(r.userId);
    const prev = contestMaxAt.get(r.contestId) ?? 0;
    if (r.at > prev) contestMaxAt.set(r.contestId, r.at);
  }

  const contestEnd = new Map<number, number>(contestMaxAt);
  for (const c of contests) contestEnd.set(c.contestId, c.endsAt);

  // Upsolves: post-contest solves by members who actually participated in that round.
  const upsolvesByContest = new Map<number, { count: number; users: Set<string> }>();
  const upsolvesByUser = new Map<string, number>();
  const participantUpsolvedPairs = new Set<string>();
  let totalUpsolves = 0;

  for (const s of solves) {
    const end = contestEnd.get(s.contestId);
    if (end == null || s.solvedAt <= end) continue;
    if (!participantsByContest.get(s.contestId)?.has(s.userId)) continue;
    let entry = upsolvesByContest.get(s.contestId);
    if (!entry) {
      entry = { count: 0, users: new Set() };
      upsolvesByContest.set(s.contestId, entry);
    }
    entry.count++;
    entry.users.add(s.userId);
    totalUpsolves++;
    upsolvesByUser.set(s.userId, (upsolvesByUser.get(s.userId) ?? 0) + 1);
    participantUpsolvedPairs.add(`${s.contestId}:${s.userId}`);
  }

  // Single pass over ratings to aggregate rounds, divisions, tiers, members, promotions & highlights.
  const roundAgg = new Map<
    number,
    {
      contestName: string;
      shortName: string;
      division: Division;
      at: number;
      turnout: number;
      bestRank: number;
      bestHandle: string;
      topPerf: number;
      topPerfHandle: string;
    }
  >();
  const divAgg = new Map<Division, { rounds: Set<number>; participations: number; deltaSum: number; perfSum: number; gained: number }>();
  const tierAgg = new Map<
    string,
    { minRating: number; entries: number; users: Set<string>; deltaSum: number; perfSum: number; gained: number; upsolved: number }
  >();
  const memberAgg = new Map<
    string,
    {
      handle: string;
      rounds: number;
      totalDelta: number;
      perfSum: number;
      ranks: number[];
      gained: number;
      lost: number;
      promotions: number;
      latestAt: number;
      latestRating: number;
    }
  >();
  const promoList: (PromotionEvent & { at: number })[] = [];

  let totalGained = 0;
  let totalPromotions = 0;
  let totalDrops = 0;

  for (const r of ratings) {
    const delta = r.newRating - r.oldRating;
    const perf = estimatePerformance(r.oldRating, r.newRating);
    const shortName = shortContestName(r.contestName);
    const division = classifyDivision(r.contestName);

    if (delta > 0) totalGained++;

    // Round aggregate
    let round = roundAgg.get(r.contestId);
    if (!round) {
      round = {
        contestName: r.contestName,
        shortName,
        division,
        at: r.at,
        turnout: 0,
        bestRank: r.rank,
        bestHandle: r.handle,
        topPerf: perf,
        topPerfHandle: r.handle,
      };
      roundAgg.set(r.contestId, round);
    }
    round.turnout++;
    if (r.at > round.at) round.at = r.at;
    if (r.rank < round.bestRank) {
      round.bestRank = r.rank;
      round.bestHandle = r.handle;
    }
    if (perf > round.topPerf) {
      round.topPerf = perf;
      round.topPerfHandle = r.handle;
    }

    // Division aggregate
    let div = divAgg.get(division);
    if (!div) {
      div = { rounds: new Set(), participations: 0, deltaSum: 0, perfSum: 0, gained: 0 };
      divAgg.set(division, div);
    }
    div.rounds.add(r.contestId);
    div.participations++;
    div.deltaSum += delta;
    div.perfSum += perf;
    if (delta > 0) div.gained++;

    // Tier aggregate (use oldRating !== 0 so negative ratings stay in Newbie)
    const startRating = r.oldRating !== 0 ? r.oldRating : r.newRating;
    const bucket = TIER_BUCKETS.find((b) => b.test(startRating)) ?? TIER_BUCKETS[0];
    let tier = tierAgg.get(bucket.tier);
    if (!tier) {
      tier = { minRating: bucket.minRating, entries: 0, users: new Set(), deltaSum: 0, perfSum: 0, gained: 0, upsolved: 0 };
      tierAgg.set(bucket.tier, tier);
    }
    tier.entries++;
    tier.users.add(r.userId);
    tier.deltaSum += delta;
    tier.perfSum += perf;
    if (delta > 0) tier.gained++;
    if (participantUpsolvedPairs.has(`${r.contestId}:${r.userId}`)) tier.upsolved++;

    // Rank moves (skip debut accounts where oldRating === 0)
    let promo = 0;
    if (r.oldRating !== 0) {
      const fromIdx = rankIndex(r.oldRating);
      const toIdx = rankIndex(r.newRating);
      if (toIdx > fromIdx) {
        promo = 1;
        totalPromotions++;
        promoList.push({
          handle: r.handle,
          from: rankName(fromIdx),
          to: rankName(toIdx),
          oldRating: r.oldRating,
          newRating: r.newRating,
          delta,
          contestId: r.contestId,
          shortName,
          at: r.at,
        });
      } else if (toIdx < fromIdx) {
        totalDrops++;
      }
    }

    // Member aggregate
    let member = memberAgg.get(r.userId);
    if (!member) {
      member = {
        handle: r.handle,
        rounds: 0,
        totalDelta: 0,
        perfSum: 0,
        ranks: [],
        gained: 0,
        lost: 0,
        promotions: 0,
        latestAt: -1,
        latestRating: r.newRating,
      };
      memberAgg.set(r.userId, member);
    }
    member.rounds++;
    member.totalDelta += delta;
    member.perfSum += perf;
    member.ranks.push(r.rank);
    if (delta > 0) member.gained++;
    else if (delta < 0) member.lost++;
    member.promotions += promo;
    if (r.at >= member.latestAt) {
      member.latestAt = r.at;
      member.latestRating = r.newRating;
    }
  }

  const roundsNewestFirst = [...roundAgg.entries()].sort((a, b) => b[1].at - a[1].at);

  const recentUpsolves: RoundUpsolvePoint[] = roundsNewestFirst.slice(0, 10).map(([contestId, r]) => {
    const up = upsolvesByContest.get(contestId);
    return {
      contestId,
      shortName: r.shortName,
      turnout: r.turnout,
      upsolves: up?.count ?? 0,
      upsolveRate: Math.round(((up?.users.size ?? 0) / r.turnout) * 100),
    };
  });

  const divisions: DivisionStat[] = DIVISION_ORDER.filter((d) => divAgg.has(d)).map((division) => {
    const d = divAgg.get(division)!;
    const roundCount = d.rounds.size;
    return {
      division,
      rounds: roundCount,
      avgTurnout: Math.round((d.participations / roundCount) * 10) / 10,
      avgDelta: Math.round(d.deltaSum / d.participations),
      avgPerf: Math.round(d.perfSum / d.participations),
      gainRate: Math.round((d.gained / d.participations) * 100),
    };
  });

  const tiers: TierStat[] = TIER_BUCKETS.filter((b) => tierAgg.has(b.tier)).map((b) => {
    const t = tierAgg.get(b.tier)!;
    return {
      tier: b.tier,
      minRating: b.minRating,
      entries: t.entries,
      uniqueMembers: t.users.size,
      avgDelta: Math.round(t.deltaSum / t.entries),
      avgPerf: Math.round(t.perfSum / t.entries),
      gainRate: Math.round((t.gained / t.entries) * 100),
      upsolveRate: Math.round((t.upsolved / t.entries) * 100),
    };
  });

  const recentPromotions: PromotionEvent[] = promoList
    .sort((a, b) => b.at - a.at || b.newRating - a.newRating)
    .slice(0, 12)
    .map(({ handle, from, to, oldRating, newRating, delta, contestId, shortName }) => ({
      handle,
      from,
      to,
      oldRating,
      newRating,
      delta,
      contestId,
      shortName,
    }));

  const members: MemberForm[] = [...memberAgg.entries()]
    .map(([userId, m]) => ({
      handle: m.handle,
      rounds: m.rounds,
      totalDelta: m.totalDelta,
      avgPerf: Math.round(m.perfSum / m.rounds),
      medianRank: median(m.ranks),
      gained: m.gained,
      lost: m.lost,
      promotions: m.promotions,
      latestRating: m.latestRating,
      upsolves: upsolvesByUser.get(userId) ?? 0,
    }))
    .sort((a, b) => b.totalDelta - a.totalDelta || b.avgPerf - a.avgPerf);

  // Club highlights
  let peakRound = roundsNewestFirst[0];
  let bestPerfRound = roundsNewestFirst[0];
  let bestPlaceRound = roundsNewestFirst[0];
  for (const entry of roundsNewestFirst) {
    if (entry[1].turnout > peakRound[1].turnout) peakRound = entry;
    if (entry[1].topPerf > bestPerfRound[1].topPerf) bestPerfRound = entry;
    if (entry[1].bestRank < bestPlaceRound[1].bestRank) bestPlaceRound = entry;
  }
  const ironmanMember = [...members].sort((a, b) => b.rounds - a.rounds || b.totalDelta - a.totalDelta)[0];

  const highlights: ClubHighlights = {
    peakTurnout: peakRound ? { count: peakRound[1].turnout, contestId: peakRound[0], shortName: peakRound[1].shortName } : null,
    bestPerf: bestPerfRound
      ? { perf: bestPerfRound[1].topPerf, handle: bestPerfRound[1].topPerfHandle, contestId: bestPerfRound[0], shortName: bestPerfRound[1].shortName }
      : null,
    bestPlace: bestPlaceRound
      ? { rank: bestPlaceRound[1].bestRank, handle: bestPlaceRound[1].bestHandle, contestId: bestPlaceRound[0], shortName: bestPlaceRound[1].shortName }
      : null,
    ironman: ironmanMember ? { handle: ironmanMember.handle, rounds: ironmanMember.rounds, totalRounds: roundAgg.size } : null,
  };

  // Problem funnel & walls (liveEvents ordered oldest-first so wrong tries only count before AC)
  const problemMeta = new Map<string, RawProblemMeta>();
  const contestSlots = new Map<number, Set<string>>();
  for (const p of problems) {
    problemMeta.set(`${p.contestId}-${p.index}`, p);
    let set = contestSlots.get(p.contestId);
    if (!set) {
      set = new Set();
      contestSlots.set(p.contestId, set);
    }
    set.add(funnelSlot(p.index));
  }

  type AttemptState = { contestId: number; userId: string; index: string; solved: boolean; wrong: number };
  const attemptMap = new Map<string, AttemptState>();
  const liveUsersByContest = new Map<number, Set<string>>();

  for (const e of liveEvents) {
    let usersSet = liveUsersByContest.get(e.contestId);
    if (!usersSet) {
      usersSet = new Set();
      liveUsersByContest.set(e.contestId, usersSet);
    }
    usersSet.add(e.userId);

    let slotSet = contestSlots.get(e.contestId);
    if (!slotSet) {
      slotSet = new Set();
      contestSlots.set(e.contestId, slotSet);
    }
    slotSet.add(funnelSlot(e.problemIndex));

    const key = `${e.contestId}:${e.userId}:${e.problemIndex}`;
    let cur = attemptMap.get(key);
    if (!cur) {
      cur = { contestId: e.contestId, userId: e.userId, index: e.problemIndex, solved: false, wrong: 0 };
      attemptMap.set(key, cur);
    }
    if (!cur.solved) {
      if (e.verdict === "OK") cur.solved = true;
      else if (e.verdict !== "COMPILATION_ERROR" && e.verdict !== "SKIPPED" && e.verdict !== "TESTING") cur.wrong++;
    }
  }

  const liveSweptRounds = liveUsersByContest.size;

  const funnel: FunnelStep[] = [];
  if (liveSweptRounds > 0) {
    for (const slot of FUNNEL_SLOTS) {
      let participants = 0;
      for (const [contestId, uSet] of liveUsersByContest) {
        if (contestSlots.get(contestId)?.has(slot)) participants += uSet.size;
      }
      if (participants === 0) continue;

      const attemptedUsers = new Set<string>();
      const solvedUsers = new Set<string>();
      let wrongOnSolvedSum = 0;
      let solvedAttemptsCount = 0;

      for (const a of attemptMap.values()) {
        if (funnelSlot(a.index) !== slot) continue;
        const uk = `${a.contestId}:${a.userId}`;
        attemptedUsers.add(uk);
        if (a.solved) {
          solvedUsers.add(uk);
          wrongOnSolvedSum += a.wrong;
          solvedAttemptsCount++;
        }
      }

      funnel.push({
        slot,
        participants,
        attempted: attemptedUsers.size,
        solved: solvedUsers.size,
        solveRate: Math.round((solvedUsers.size / participants) * 100),
        avgWrongBeforeAc: solvedAttemptsCount ? Math.round((wrongOnSolvedSum / solvedAttemptsCount) * 10) / 10 : 0,
      });
    }
  }

  const tagAgg = new Map<string, { attempts: number; solves: number }>();
  const ratingAgg = new Map<number, { attempts: number; solves: number }>();

  for (const a of attemptMap.values()) {
    const meta = problemMeta.get(`${a.contestId}-${a.index}`);
    if (!meta) continue;
    for (const tag of meta.tags) {
      let cur = tagAgg.get(tag);
      if (!cur) {
        cur = { attempts: 0, solves: 0 };
        tagAgg.set(tag, cur);
      }
      cur.attempts++;
      if (a.solved) cur.solves++;
    }
    if (meta.rating != null) {
      const bucket = Math.floor(meta.rating / 200) * 200;
      let cur = ratingAgg.get(bucket);
      if (!cur) {
        cur = { attempts: 0, solves: 0 };
        ratingAgg.set(bucket, cur);
      }
      cur.attempts++;
      if (a.solved) cur.solves++;
    }
  }

  const wallTags: WallItem[] = [...tagAgg.entries()]
    .filter(([, v]) => v.attempts >= 3)
    .map(([label, v]) => ({
      label,
      attempts: v.attempts,
      solves: v.solves,
      solveRate: Math.round((v.solves / v.attempts) * 100),
    }))
    .sort((a, b) => a.solveRate - b.solveRate || b.attempts - a.attempts)
    .slice(0, 8);

  const wallRatings: WallItem[] = [...ratingAgg.entries()]
    .filter(([, v]) => v.attempts >= 2)
    .sort((a, b) => a[0] - b[0])
    .map(([bucket, v]) => ({
      label: `${bucket}–${bucket + 100}`,
      attempts: v.attempts,
      solves: v.solves,
      solveRate: Math.round((v.solves / v.attempts) * 100),
    }));

  return {
    summary: {
      rounds: roundAgg.size,
      uniqueMembers: memberAgg.size,
      participations: ratings.length,
      avgTurnout: Math.round((ratings.length / roundAgg.size) * 10) / 10,
      gainRate: Math.round((totalGained / ratings.length) * 100),
      promotions: totalPromotions,
      drops: totalDrops,
      totalUpsolves,
      upsolveRate: Math.round((participantUpsolvedPairs.size / ratings.length) * 100),
      liveSweptRounds,
    },
    highlights,
    recentUpsolves,
    divisions,
    tiers,
    recentPromotions,
    members,
    funnel,
    wallTags,
    wallRatings,
  };
}
