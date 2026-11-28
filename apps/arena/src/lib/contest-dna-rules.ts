import type { CfSubmission } from "./cf";
import { median } from "./scoring";

export type RatedRoundRow = {
  contestId: number;
  contestName: string;
  rank: number;
  oldRating: number;
  newRating: number;
};

export type DivisionStat = {
  division: string;
  rounds: number;
  avgDelta: number;
  bestDelta: number;
  bestRank: number;
};

export type SpeedBand = {
  rating: number;
  medianMin: number;
  n: number;
};

export type TeammateStat = {
  handle: string;
  contests: number;
};

export type VerdictBreakdown = {
  waEarly: number;
  waLate: number;
  tle: number;
  reMle: number;
  other: number;
  totalRejected: number;
};

export type ContestDna = {
  /** Instant from ratingChanges (always available). */
  bestRank: { rank: number; contestId: number; contestName: string } | null;
  roundsSummary: {
    total: number;
    gained: number;
    lost: number;
    gainRate: number | null;
    biggestGain: { delta: number; contestId: number; contestName: string } | null;
  };
  divisions: DivisionStat[];
  /** From Codeforces user.status (null when CF didn't answer or handle has no CF subs). */
  cf: {
    speeds: SpeedBand[];
    teamContests: number;
    distinctTeams: number;
    teammates: TeammateStat[];
    upsolve: { missed: number; upsolved: number; rate: number | null };
    verdicts: VerdictBreakdown;
    languages: { name: string; count: number; pct: number }[];
  } | null;
};

/** Classify a Codeforces contest name into a readable division bucket. */
export function classifyDivision(name: string): string {
  if (/educational/i.test(name)) return "Educational";
  if (/div\.\s*1\s*\+\s*div\.\s*2/i.test(name) || /global round/i.test(name)) return "Div. 1 + 2 / Global";
  if (/div\.\s*1/i.test(name)) return "Div. 1";
  if (/div\.\s*2/i.test(name)) return "Div. 2";
  if (/div\.\s*3/i.test(name)) return "Div. 3";
  if (/div\.\s*4/i.test(name)) return "Div. 4";
  return "Other";
}

function normalizeLang(raw: string): string {
  if (/c\+\+|g\+\+|clang\+\+/i.test(raw)) return "C++";
  if (/pypy|python/i.test(raw)) return "Python";
  if (/java/i.test(raw) && !/javascript/i.test(raw)) return "Java";
  if (/kotlin/i.test(raw)) return "Kotlin";
  if (/rust/i.test(raw)) return "Rust";
  if (/c#|mono/i.test(raw)) return "C#";
  if (/go/i.test(raw)) return "Go";
  if (/javascript|node/i.test(raw)) return "JavaScript";
  return raw.split(" ")[0] || "Other";
}

/** Pure division + best rank + win-rate computation from rated contest history. */
export function computeDivisionStats(history: RatedRoundRow[]) {
  const bestRank = history.reduce<ContestDna["bestRank"]>(
    (best, r) => (!best || r.rank < best.rank ? { rank: r.rank, contestId: r.contestId, contestName: r.contestName } : best),
    null,
  );
  const gained = history.filter((r) => r.newRating > r.oldRating).length;
  const lost = history.filter((r) => r.newRating < r.oldRating).length;
  const biggestGain = history.reduce<ContestDna["roundsSummary"]["biggestGain"]>((best, r) => {
    const delta = r.newRating - r.oldRating;
    return !best || delta > best.delta ? { delta, contestId: r.contestId, contestName: r.contestName } : best;
  }, null);
  const roundsSummary: ContestDna["roundsSummary"] = {
    total: history.length,
    gained,
    lost,
    gainRate: history.length ? Math.round((gained / history.length) * 100) : null,
    biggestGain: biggestGain && biggestGain.delta > 0 ? biggestGain : null,
  };

  const byDiv = new Map<string, RatedRoundRow[]>();
  for (const r of history) {
    const div = classifyDivision(r.contestName);
    byDiv.set(div, [...(byDiv.get(div) ?? []), r]);
  }
  const order = ["Div. 1", "Div. 1 + 2 / Global", "Div. 2", "Educational", "Div. 3", "Div. 4", "Other"];
  const divisions: DivisionStat[] = [...byDiv.entries()]
    .map(([division, list]) => {
      const deltas = list.map((x) => x.newRating - x.oldRating);
      return {
        division,
        rounds: list.length,
        avgDelta: Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length),
        bestDelta: Math.max(...deltas),
        bestRank: Math.min(...list.map((x) => x.rank)),
      };
    })
    .sort((a, b) => order.indexOf(a.division) - order.indexOf(b.division));

  return { bestRank, roundsSummary, divisions };
}

/** Pure submission DNA computation from Codeforces user.status. */
export function computeSubmissionDna(handle: string, subs: CfSubmission[]): NonNullable<ContestDna["cf"]> {
  const me = handle.toLowerCase();

  // 1. Contest solve speed by difficulty (median minutes between consecutive ACs in official rounds)
  const officialOk = subs
    .filter(
      (s) =>
        s.contestId &&
        s.contestId < 100000 &&
        s.verdict === "OK" &&
        s.problem.rating != null &&
        (s.author.participantType === "CONTESTANT" || s.author.participantType === "OUT_OF_COMPETITION"),
    )
    .sort((a, b) => a.relativeTimeSeconds - b.relativeTimeSeconds);

  const firstOkKey = new Set<string>();
  const byContest = new Map<number, CfSubmission[]>();
  for (const s of officialOk) {
    const key = `${s.contestId}-${s.problem.index}`;
    if (firstOkKey.has(key)) continue;
    firstOkKey.add(key);
    let list = byContest.get(s.contestId!);
    if (!list) {
      list = [];
      byContest.set(s.contestId!, list);
    }
    list.push(s);
  }

  const minsByRating = new Map<number, number[]>();
  for (const list of byContest.values()) {
    let last = 0;
    const parts = new Map<string, number>();
    for (const s of list) {
      let spent = Math.max(0, s.relativeTimeSeconds - last);
      last = s.relativeTimeSeconds;
      if (/^[A-Z]\d$/.test(s.problem.index)) {
        spent += parts.get(s.problem.index[0]) ?? 0;
        parts.set(s.problem.index[0], spent);
      }
      const r = s.problem.rating!;
      let bucket = minsByRating.get(r);
      if (!bucket) {
        bucket = [];
        minsByRating.set(r, bucket);
      }
      bucket.push(spent / 60);
    }
  }
  const speeds: SpeedBand[] = [...minsByRating.entries()]
    .map(([rating, list]) => ({ rating, medianMin: Math.max(1, Math.round(median(list) ?? 0)), n: list.length }))
    .sort((a, b) => a.rating - b.rating);

  // 2. ICPC / Team contests & frequent teammates
  const teamContestIds = new Set<string>();
  const distinctTeamNames = new Set<string>();
  const teammateContests = new Map<string, Set<string>>();
  for (const s of subs) {
    const members = s.author.members ?? [];
    if (members.length <= 1 || !s.contestId) continue;
    const cid = `${s.contestId}-${s.author.participantType}`;
    teamContestIds.add(cid);
    const teamKey = s.author.teamName?.trim() || members.map((m) => m.handle.toLowerCase()).sort().join("+");
    distinctTeamNames.add(teamKey);
    for (const m of members) {
      if (m.handle.toLowerCase() === me) continue;
      let set = teammateContests.get(m.handle);
      if (!set) {
        set = new Set<string>();
        teammateContests.set(m.handle, set);
      }
      set.add(cid);
    }
  }
  const teammates: TeammateStat[] = [...teammateContests.entries()]
    .map(([h, set]) => ({ handle: h, contests: set.size }))
    .sort((a, b) => b.contests - a.contests || a.handle.localeCompare(b.handle))
    .slice(0, 8);

  // 3. Contest upsolve discipline (problems attempted & NOT solved during official rounds, later solved in practice)
  const solvedInRound = new Set<string>();
  const triedInRound = new Set<string>();
  const solvedEver = new Set<string>();
  for (const s of subs) {
    if (!s.contestId) continue;
    const key = `${s.contestId}-${s.problem.index}`;
    if (s.verdict === "OK") solvedEver.add(key);
    if (s.contestId < 100000 && (s.author.participantType === "CONTESTANT" || s.author.participantType === "OUT_OF_COMPETITION")) {
      triedInRound.add(key);
      if (s.verdict === "OK") solvedInRound.add(key);
    }
  }
  let missed = 0;
  let upsolved = 0;
  for (const key of triedInRound) {
    if (!solvedInRound.has(key)) {
      missed++;
      if (solvedEver.has(key)) upsolved++;
    }
  }

  // 4. Verdict & failure DNA + languages
  const verdicts: VerdictBreakdown = { waEarly: 0, waLate: 0, tle: 0, reMle: 0, other: 0, totalRejected: 0 };
  const langCounts = new Map<string, number>();

  for (const s of subs) {
    if (s.programmingLanguage) {
      const lang = normalizeLang(s.programmingLanguage);
      langCounts.set(lang, (langCounts.get(lang) ?? 0) + 1);
    }
    if (!s.verdict || s.verdict === "OK" || s.verdict === "TESTING" || s.verdict === "COMPILATION_ERROR") continue;
    verdicts.totalRejected++;
    if (s.verdict === "WRONG_ANSWER") {
      if (s.passedTestCount < 3) verdicts.waEarly++;
      else verdicts.waLate++;
    } else if (s.verdict === "TIME_LIMIT_EXCEEDED") {
      verdicts.tle++;
    } else if (s.verdict === "RUNTIME_ERROR" || s.verdict === "MEMORY_LIMIT_EXCEEDED") {
      verdicts.reMle++;
    } else {
      verdicts.other++;
    }
  }

  const totalLang = [...langCounts.values()].reduce((a, b) => a + b, 0);
  const languages = [...langCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count, pct: totalLang ? Math.round((count / totalLang) * 100) : 0 }));

  return {
    speeds,
    teamContests: teamContestIds.size,
    distinctTeams: distinctTeamNames.size,
    teammates,
    upsolve: { missed, upsolved, rate: missed > 0 ? Math.round((upsolved / missed) * 100) : null },
    verdicts,
    languages,
  };
}
