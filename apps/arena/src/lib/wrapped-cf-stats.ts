// Pure Codeforces yearly statistics engine (no DB, no network) so it can be unit-tested.
// Extracts rich creative stats for BOTH Arena members and extra PSUT roster handles:
// ICPC teams & teammates, most persistent problem, longest grudge, Test-N heartbreak,
// verdict DNA, first-try sniper rate, languages, contest clutch, rating rollercoaster, and more.

import { ammanMidnight, dayKey, longestStreak, longestWeekendRun, RANKS, TIME_ZONE } from "./scoring";
import type { CfRatingChange, CfSubmission, CfUser } from "./cf";
import type {
  CfHeartbreak,
  CfPersistentProblem,
  CfProblemRef,
  CfRatingPoint,
  CfTeamSummary,
  CfYearSummary,
} from "./wrapped-types";

const ammanHourFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  hourCycle: "h23",
});

const ammanWeekdayFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  weekday: "short",
});

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function ammanHour(d: Date): number {
  return Number(ammanHourFmt.format(d)) % 24;
}

export function ammanWeekday(d: Date): number {
  return WEEKDAY_INDEX[ammanWeekdayFmt.format(d)] ?? 0;
}

export function yearBounds(year: number): { startMs: number; endMs: number } {
  const start = ammanMidnight(`${year}-01-01`).getTime();
  const end = ammanMidnight(`${year + 1}-01-01`).getTime();
  return { startMs: start, endMs: end };
}

export function normalizeLang(raw: string | undefined): string {
  if (!raw) return "Other";
  const s = raw.toLowerCase();
  if (s.includes("c++") || s.includes("g++") || s.includes("clang++")) return "C++";
  if (s.includes("pypy") || s.includes("python")) return "Python";
  if (s.includes("java") && !s.includes("javascript")) return "Java";
  if (s.includes("rust")) return "Rust";
  if (s.includes("kotlin")) return "Kotlin";
  if (s.includes("go")) return "Go";
  if (s.includes("c#") || s.includes("csharp")) return "C#";
  if (s.includes("javascript") || s.includes("node")) return "JavaScript";
  if (s.includes("gnu c") || s === "c") return "C";
  return raw.split(" ")[0] || "Other";
}

export function rankNameFor(rating: number): string {
  let name = "Newbie";
  for (const r of RANKS) {
    if (rating >= r.min) name = r.name;
  }
  return name;
}

function problemKeyOf(s: CfSubmission): string {
  return `${s.problem.contestId ?? s.contestId ?? 0}-${s.problem.index}`;
}

/**
 * Compute a complete, rich CfYearSummary for `handle` in calendar `year` (Amman time).
 * `submissions` may include submissions outside `year`; only those inside `[year-01-01, year+1-01-01)` Amman count,
 * while earlier non-AC attempts are NOT needed (we track persistence within the year, or across all provided attempts).
 */
export function summarizeCfYear(
  handle: string,
  year: number,
  submissions: readonly CfSubmission[],
  ratingChanges: readonly CfRatingChange[],
  info?: Partial<CfUser> | null,
): CfYearSummary {
  const { startMs, endMs } = yearBounds(year);
  const handleLower = handle.toLowerCase();

  // Sort chronologically (oldest first) so first-AC, wrong-before-AC, and first/last solve are exact.
  const sorted = [...submissions].sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.id - b.id);

  // Track earliest attempt & wrong count per problem across all supplied submissions so a problem
  // started in previous months/years and finally solved in `year` gets its true persistence credit.
  const wrongBeforeAc = new Map<string, number>();
  const firstAttemptMs = new Map<string, number>();
  const solvedEver = new Set<string>();

  const yearSolves = new Map<
    string,
    {
      ref: CfProblemRef;
      solvedMs: number;
      wrongBefore: number;
      spanDays: number;
      mode: string;
    }
  >();

  let totalSubmissions = 0;
  let acceptedSubmissions = 0;
  const verdicts = { ok: 0, wa: 0, tle: 0, mle: 0, re: 0, ce: 0, other: 0 };
  const monthlySolves = Array<number>(12).fill(0);
  const hourCounts = Array<number>(24).fill(0);
  const weekdayCounts = Array<number>(7).fill(0);
  const dayMap = new Map<string, { solves: number; submissions: number }>();
  const tagCounts = new Map<string, number>();
  const langCounts = new Map<string, number>();
  const ratingBuckets: Record<string, number> = {};
  const modes = { contestant: 0, virtual: 0, practice: 0, outOfComp: 0 };

  let heartbreak: CfHeartbreak | null = null;
  let fastestContestSolve: { key: string; name: string; seconds: number } | null = null;
  let latestClutchSolve: { key: string; name: string; relativeSec: number } | null = null;

  // ICPC / CF Teams tracking — keyed by canonical sorted member roster so same teammates
  // under different team names merge into one squad; PRACTICE submissions never inflate contests.
  const teamMap = new Map<
    string,
    {
      fallbackName: string;
      latestName: string | null;
      nameContests: Map<string, Set<number>>;
      teammates: Map<string, string>;
      contests: Set<number>;
      solves: Set<string>;
      submissions: number;
    }
  >();
  const teammateMap = new Map<string, { handle: string; contests: Set<number>; solves: Set<string> }>();

  for (const sub of sorted) {
    const ms = sub.creationTimeSeconds * 1000;
    const key = problemKeyOf(sub);
    const inYear = ms >= startMs && ms < endMs;
    const isOk = sub.verdict === "OK";

    if (!firstAttemptMs.has(key)) {
      firstAttemptMs.set(key, ms);
    }

    if (!solvedEver.has(key) && !isOk && sub.verdict && sub.verdict !== "COMPILATION_ERROR") {
      wrongBeforeAc.set(key, (wrongBeforeAc.get(key) ?? 0) + 1);
    }

    if (inYear) {
      totalSubmissions++;
      const d = new Date(ms);
      const dk = dayKey(d);
      const dayEntry = dayMap.get(dk) ?? { solves: 0, submissions: 0 };
      dayEntry.submissions++;
      dayMap.set(dk, dayEntry);

      // Verdicts
      switch (sub.verdict) {
        case "OK":
          verdicts.ok++;
          acceptedSubmissions++;
          break;
        case "WRONG_ANSWER":
          verdicts.wa++;
          break;
        case "TIME_LIMIT_EXCEEDED":
          verdicts.tle++;
          break;
        case "MEMORY_LIMIT_EXCEEDED":
          verdicts.mle++;
          break;
        case "RUNTIME_ERROR":
          verdicts.re++;
          break;
        case "COMPILATION_ERROR":
          verdicts.ce++;
          break;
        default:
          verdicts.other++;
          break;
      }

      // Heartbreak of the year: highest passedTestCount on a non-AC judged verdict
      if (
        !isOk &&
        sub.verdict &&
        sub.verdict !== "COMPILATION_ERROR" &&
        sub.passedTestCount >= 3 &&
        (!heartbreak || sub.passedTestCount > heartbreak.passedTests)
      ) {
        heartbreak = {
          key,
          name: sub.problem.name,
          rating: sub.problem.rating ?? null,
          verdict: sub.verdict,
          passedTests: sub.passedTestCount,
          at: d.toISOString(),
        };
      }

      // Languages
      const lang = normalizeLang(sub.programmingLanguage);
      langCounts.set(lang, (langCounts.get(lang) ?? 0) + 1);

      // ICPC / CF Teams — only actual contest/virtual/out-of-comp participations (never PRACTICE upsolves)
      const pType = sub.author?.participantType ?? "PRACTICE";
      const members = sub.author?.members ?? [];
      const teamName = sub.author?.teamName?.trim();
      if (pType !== "PRACTICE" && (members.length > 1 || Boolean(teamName))) {
        const rosterHandles = new Map<string, string>();
        for (const m of members) {
          const mk = m.handle.toLowerCase();
          if (!rosterHandles.has(mk)) rosterHandles.set(mk, m.handle);
        }
        if (!rosterHandles.has(handleLower)) rosterHandles.set(handleLower, handle);
        const sortedKeys = [...rosterHandles.keys()].sort();
        const fallbackName = [...rosterHandles.values()].sort().join(" + ");
        const tKey =
          sortedKeys.length > 1
            ? sortedKeys.join("|")
            : `solo:${handleLower}:${(teamName || fallbackName).toLowerCase()}`;

        let entry = teamMap.get(tKey);
        if (!entry) {
          entry = {
            fallbackName,
            latestName: null,
            nameContests: new Map(),
            teammates: new Map(),
            contests: new Set(),
            solves: new Set(),
            submissions: 0,
          };
          teamMap.set(tKey, entry);
        }
        entry.submissions++;
        if (sub.contestId) {
          entry.contests.add(sub.contestId);
          if (teamName) {
            entry.latestName = teamName;
            let nc = entry.nameContests.get(teamName);
            if (!nc) {
              nc = new Set();
              entry.nameContests.set(teamName, nc);
            }
            nc.add(sub.contestId);
          }
        } else if (teamName) {
          entry.latestName = teamName;
        }
        if (isOk) entry.solves.add(key);

        for (const [mk, mh] of rosterHandles) {
          if (mk === handleLower) continue;
          if (!entry.teammates.has(mk)) entry.teammates.set(mk, mh);
          let tm = teammateMap.get(mk);
          if (!tm) {
            tm = { handle: mh, contests: new Set(), solves: new Set() };
            teammateMap.set(mk, tm);
          }
          if (sub.contestId) tm.contests.add(sub.contestId);
          if (isOk) tm.solves.add(key);
        }
      }
    }

    // Record first unique AC
    if (isOk && !solvedEver.has(key)) {
      solvedEver.add(key);
      if (inYear) {
        const d = new Date(ms);
        const dk = dayKey(d);
        const monthIdx = Math.max(0, Math.min(11, Number(dk.slice(5, 7)) - 1));
        monthlySolves[monthIdx]++;

        const hour = Number(ammanHourFmt.format(d)) % 24;
        hourCounts[hour]++;

        const wd = WEEKDAY_INDEX[ammanWeekdayFmt.format(d)] ?? 0;
        weekdayCounts[wd]++;

        const dayEntry = dayMap.get(dk) ?? { solves: 0, submissions: 0 };
        dayEntry.solves++;
        dayMap.set(dk, dayEntry);

        const wrongBefore = wrongBeforeAc.get(key) ?? 0;
        const firstMs = firstAttemptMs.get(key) ?? ms;
        const spanDays = Math.max(0, Math.round((ms - firstMs) / 86_400_000));

        const pType = sub.author?.participantType ?? "PRACTICE";
        if (pType === "CONTESTANT") modes.contestant++;
        else if (pType === "VIRTUAL") modes.virtual++;
        else if (pType === "OUT_OF_COMPETITION") modes.outOfComp++;
        else modes.practice++;

        // Contest speed & clutch (live contestant solves only, valid relativeTimeSeconds < 10h)
        if (pType === "CONTESTANT" && sub.relativeTimeSeconds > 0 && sub.relativeTimeSeconds < 36_000) {
          if (!fastestContestSolve || sub.relativeTimeSeconds < fastestContestSolve.seconds) {
            fastestContestSolve = { key, name: sub.problem.name, seconds: sub.relativeTimeSeconds };
          }
          if (!latestClutchSolve || sub.relativeTimeSeconds > latestClutchSolve.relativeSec) {
            latestClutchSolve = { key, name: sub.problem.name, relativeSec: sub.relativeTimeSeconds };
          }
        }

        const ref: CfProblemRef = {
          key,
          name: sub.problem.name,
          rating: sub.problem.rating ?? null,
          solvedAt: d.toISOString(),
          tags: sub.problem.tags ?? [],
        };

        yearSolves.set(key, { ref, solvedMs: ms, wrongBefore, spanDays, mode: pType });

        for (const tag of sub.problem.tags ?? []) {
          tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
        }

        if (sub.problem.rating) {
          const bucket = String(Math.floor(sub.problem.rating / 200) * 200);
          ratingBuckets[bucket] = (ratingBuckets[bucket] ?? 0) + 1;
        }
      }
    }
  }

  // Derive solve-based highlights
  const solveList = [...yearSolves.values()].sort((a, b) => a.solvedMs - b.solvedMs);
  const firstSolve = solveList[0]?.ref ?? null;
  const lastSolve = solveList.length > 0 ? solveList[solveList.length - 1].ref : null;

  let hardestSolve: CfProblemRef | null = null;
  let ratedSum = 0;
  let ratedCount = 0;
  let firstTrySolves = 0;
  let mostPersistent: CfPersistentProblem | null = null;
  let longestGrudge: CfPersistentProblem | null = null;

  for (const s of solveList) {
    if (s.wrongBefore === 0) firstTrySolves++;
    if (s.ref.rating) {
      ratedSum += s.ref.rating;
      ratedCount++;
      if (!hardestSolve || (hardestSolve.rating ?? 0) < s.ref.rating) {
        hardestSolve = s.ref;
      }
    }
    if (
      s.wrongBefore >= 2 &&
      (!mostPersistent ||
        s.wrongBefore > mostPersistent.wrongAttempts ||
        (s.wrongBefore === mostPersistent.wrongAttempts && (s.ref.rating ?? 0) > (mostPersistent.rating ?? 0)))
    ) {
      mostPersistent = {
        key: s.ref.key,
        name: s.ref.name,
        rating: s.ref.rating,
        wrongAttempts: s.wrongBefore,
        spanDays: s.spanDays,
        solvedAt: s.ref.solvedAt!,
      };
    }
    if (s.spanDays >= 2 && (!longestGrudge || s.spanDays > longestGrudge.spanDays)) {
      longestGrudge = {
        key: s.ref.key,
        name: s.ref.name,
        rating: s.ref.rating,
        wrongAttempts: s.wrongBefore,
        spanDays: s.spanDays,
        solvedAt: s.ref.solvedAt!,
      };
    }
  }

  const solveDays = new Set<string>();
  let busiestDay: { day: string; solves: number; submissions: number } | null = null;
  for (const [day, stats] of dayMap) {
    if (stats.solves > 0) solveDays.add(day);
    if (
      stats.solves > 0 &&
      (!busiestDay || stats.solves > busiestDay.solves || (stats.solves === busiestDay.solves && stats.submissions > busiestDay.submissions))
    ) {
      busiestDay = { day, solves: stats.solves, submissions: stats.submissions };
    }
  }

  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([tag, count]) => ({ tag, count }));

  const topLanguages = [...langCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([lang, count]) => ({ lang, count }));

  const teams: CfTeamSummary[] = [...teamMap.values()]
    .filter((t) => t.contests.size > 0)
    .map((t) => {
      let bestName = t.latestName ?? t.fallbackName;
      let bestCount = -1;
      for (const [name, cSet] of t.nameContests) {
        if (cSet.size > bestCount || (cSet.size === bestCount && name === t.latestName)) {
          bestName = name;
          bestCount = cSet.size;
        }
      }
      return {
        teamName: bestName,
        teammates: [...t.teammates.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
        contests: t.contests.size,
        solves: t.solves.size,
        submissions: t.submissions,
      };
    })
    .sort((a, b) => b.contests - a.contests || b.solves - a.solves);

  const topTeammates = [...teammateMap.values()]
    .map((t) => ({ handle: t.handle, contests: t.contests.size, solves: t.solves.size }))
    .sort((a, b) => b.contests - a.contests || b.solves - a.solves)
    .slice(0, 5);

  // Official rating arc inside `year`
  const yearRatings = [...ratingChanges]
    .filter((r) => {
      const ms = r.ratingUpdateTimeSeconds * 1000;
      return ms >= startMs && ms < endMs;
    })
    .sort((a, b) => a.ratingUpdateTimeSeconds - b.ratingUpdateTimeSeconds);

  const ratingTimeline: CfRatingPoint[] = yearRatings.map((r) => ({
    contestId: r.contestId,
    contestName: r.contestName,
    rank: r.rank,
    oldRating: r.oldRating,
    newRating: r.newRating,
    delta: r.newRating - r.oldRating,
    at: new Date(r.ratingUpdateTimeSeconds * 1000).toISOString(),
  }));

  let ratingStart: number | null = null;
  let ratingEnd: number | null = null;
  let ratingPeak: number | null = null;
  let ratingDelta: number | null = null;
  let biggestGain: CfRatingPoint | null = null;
  let biggestDrop: CfRatingPoint | null = null;
  let bestRank: { contestName: string; rank: number } | null = null;
  const rankUps: { from: string; to: string; contestName: string; rating: number }[] = [];

  if (ratingTimeline.length > 0) {
    ratingStart = ratingTimeline[0].oldRating;
    ratingEnd = ratingTimeline[ratingTimeline.length - 1].newRating;
    ratingDelta = ratingEnd - ratingStart;
    ratingPeak = Math.max(ratingStart, ...ratingTimeline.map((p) => p.newRating));

    let bestRankBefore = rankNameFor(ratingStart);
    let maxRatingSoFar = ratingStart;

    for (const pt of ratingTimeline) {
      if (!biggestGain || pt.delta > biggestGain.delta) biggestGain = pt;
      if (!biggestDrop || pt.delta < biggestDrop.delta) biggestDrop = pt;
      if (!bestRank || pt.rank < bestRank.rank) bestRank = { contestName: pt.contestName, rank: pt.rank };

      if (pt.newRating > maxRatingSoFar) {
        const nextRank = rankNameFor(pt.newRating);
        if (nextRank !== bestRankBefore) {
          rankUps.push({ from: bestRankBefore, to: nextRank, contestName: pt.contestName, rating: pt.newRating });
          bestRankBefore = nextRank;
        }
        maxRatingSoFar = pt.newRating;
      }
    }
    if (biggestGain && biggestGain.delta <= 0) biggestGain = null;
    if (biggestDrop && biggestDrop.delta >= 0) biggestDrop = null;
  }

  return {
    handle: info?.handle ?? handle,
    year,
    rating: info?.rating ?? ratingEnd ?? null,
    maxRating: info?.maxRating ?? ratingPeak ?? null,
    rank: info?.rank ?? (ratingEnd ? rankNameFor(ratingEnd) : null),
    avatar: info?.titlePhoto ?? info?.avatar ?? null,
    totalSubmissions,
    acceptedSubmissions,
    uniqueSolves: solveList.length,
    activeDays: solveDays.size,
    longestStreak: longestStreak(solveDays),
    longestWeekendStreak: longestWeekendRun(solveDays),
    monthlySolves,
    hourCounts,
    weekdayCounts,
    busiestDay,
    firstSolve,
    lastSolve,
    hardestSolve,
    avgSolvedRating: ratedCount > 0 ? Math.round(ratedSum / ratedCount) : null,
    ratingBuckets,
    topTags,
    verdicts,
    firstTrySolves,
    firstTryRate: solveList.length > 0 ? Math.round((firstTrySolves / solveList.length) * 100) : 0,
    mostPersistent,
    longestGrudge: longestGrudge && longestGrudge.key !== mostPersistent?.key ? longestGrudge : null,
    heartbreak,
    topLanguages,
    modes,
    fastestContestSolve,
    latestClutchSolve,
    teams,
    topTeammates,
    ratedContests: ratingTimeline.length,
    ratingStart,
    ratingEnd,
    ratingPeak,
    ratingDelta,
    biggestGain,
    biggestDrop,
    bestRank,
    rankUps,
    ratingTimeline,
  };
}
