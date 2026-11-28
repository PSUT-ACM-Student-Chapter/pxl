import Link from "next/link";
import { SolvesListClient } from "@/components/SolvesListClient";
import { Window } from "@/components/Window";
import * as cf from "@/lib/cf";
import { addDaysKey, currentStreak, dayKey, longestStreak, median, rankColor } from "@/lib/scoring";
import type { Solve, StalkSort } from "@/lib/stalk";
import { tagColor } from "@/lib/tag-colors";

export const SOLVES_PER_OPTIONS = [10, 15, 20] as const;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export type SolvesQuery = {
  sort: StalkSort;
  from: number;
  to: number;
  tag: string;
  onlyUnsolved: boolean;
  onlyStruggles: boolean;
  recentDays: number;
  per: number;
  page: number;
};

export function parseSolvesQuery(sp: Record<string, string | string[] | undefined>): SolvesQuery {
  const str = (k: string) => (typeof sp[k] === "string" ? sp[k] : "");
  const askedPer = Number(sp.per);
  return {
    sort: sp.sort === "hardest" ? "hardest" : "recent",
    from: Number(sp.from) || 0,
    to: Number(sp.to) || 4000,
    tag: str("tag"),
    onlyUnsolved: sp.unsolved === "1",
    onlyStruggles: sp.struggles === "1",
    recentDays: Number(sp.days) || 0,
    per: (SOLVES_PER_OPTIONS as readonly number[]).includes(askedPer) ? askedPer : 10,
    page: Math.max(1, Number(sp.page) || 1),
  };
}

function fmtGap(minutes: number) {
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

function timeBand(hour: number) {
  if (hour >= 5 && hour < 12) return "Morning";
  if (hour >= 12 && hour < 17) return "Afternoon";
  if (hour >= 17 && hour < 22) return "Evening";
  return "Late night";
}

function heatBg(n: number) {
  if (n === 0) return "var(--heat-0)";
  if (n === 1) return "var(--heat-1)";
  if (n === 2) return "var(--heat-2)";
  if (n <= 4) return "var(--heat-3)";
  return "var(--heat-4)";
}

/**
 * Unified solves explorer used inside `/u/[handle]?tab=solves` (PSUT members)
 * and `/u/[handle]` (external Codeforces handles): consistency, WAs, session
 * pace, clickable difficulty/topic charts, and a filterable problem list.
 */
export function SolvesExplorer({
  handle,
  solves,
  viewerSolved,
  now,
  basePath,
  tabParam,
  query,
}: {
  handle: string;
  solves: Solve[];
  viewerSolved: Set<string> | null;
  now: number;
  basePath: string;
  tabParam?: string;
  query: SolvesQuery;
}) {
  const { sort, from, to, tag, onlyUnsolved, onlyStruggles, recentDays, per } = query;
  const canCompare = viewerSolved !== null;
  const tags = [...new Set(solves.flatMap((s) => s.tags))].filter((t) => t !== "*special").sort();

  // Pace & 30-day consistency
  const todayKey = dayKey(new Date(now));
  const perDay = new Map<string, number>();
  const cutoff7 = now - 7 * 86400_000;
  const cutoff30 = now - 30 * 86400_000;
  let solves7d = 0;
  let solves30d = 0;
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  const hourCounts = new Map<string, number>();

  for (const s of solves) {
    const t = s.at.getTime();
    if (t >= cutoff7) solves7d++;
    if (t >= cutoff30) solves30d++;
    const dk = dayKey(s.at);
    perDay.set(dk, (perDay.get(dk) ?? 0) + 1);
    const amman = new Date(t + 3 * 3600_000);
    weekdayCounts[amman.getUTCDay()]++;
    const band = timeBand(amman.getUTCHours());
    hourCounts.set(band, (hourCounts.get(band) ?? 0) + 1);
  }

  const last30Grid = Array.from({ length: 30 }, (_, i) => {
    const d = addDaysKey(todayKey, -(29 - i));
    return { day: d, count: perDay.get(d) ?? 0 };
  });
  const activeDays30 = last30Grid.filter((d) => d.count > 0).length;
  const activeDayKeys = new Set(perDay.keys());
  const curStreak = currentStreak(activeDayKeys, new Date(now));
  const bestStreak = longestStreak(activeDayKeys);

  // Wrong tries & first-try AC rate
  const withTries = solves.filter((s) => s.wrong !== null);
  const firstTryPct = withTries.length ? Math.round((withTries.filter((s) => s.wrong === 0).length / withTries.length) * 100) : null;
  const totalWrong = withTries.reduce((a, s) => a + (s.wrong ?? 0), 0);
  const avgWrong = withTries.length ? Math.round((totalWrong / withTries.length) * 10) / 10 : null;

  // Median time between consecutive solves within a practice session (2m .. 4h)
  const chrono = [...solves].sort((a, b) => a.at.getTime() - b.at.getTime());
  const gapsMin: number[] = [];
  for (let i = 1; i < chrono.length; i++) {
    const diffMin = (chrono[i].at.getTime() - chrono[i - 1].at.getTime()) / 60_000;
    if (diffMin >= 2 && diffMin <= 240) gapsMin.push(diffMin);
  }
  const sessionGapMin = gapsMin.length >= 2 ? median(gapsMin) : null;

  const peakDayIdx = weekdayCounts.reduce((b, n, i) => (n > weekdayCounts[b] ? i : b), 0);
  const peakDay = solves.length ? DAYS[peakDayIdx] : null;
  const peakBand = [...hourCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  // Difficulty & topics
  const ratedByTime = solves.filter((s) => s.rating != null).sort((a, b) => b.at.getTime() - a.at.getTime());
  const recentMed = ratedByTime.length ? Math.round(median(ratedByTime.slice(0, 20).map((s) => s.rating!)) ?? 0) : null;
  const allMed = ratedByTime.length ? Math.round(median(ratedByTime.map((s) => s.rating!)) ?? 0) : null;
  const hardest = ratedByTime.reduce<Solve | null>((best, s) => (!best || (s.rating ?? 0) > (best.rating ?? 0) ? s : best), null);
  const unsolvedByMe = viewerSolved ? solves.filter((s) => !viewerSolved.has(s.key)).length : 0;

  const bucketMap = new Map<number, number>();
  for (const s of ratedByTime) bucketMap.set(s.rating!, (bucketMap.get(s.rating!) ?? 0) + 1);
  const bKeys = [...bucketMap.keys()];
  const buckets: { rating: number; n: number }[] = [];
  if (bKeys.length) {
    const lo = Math.min(...bKeys);
    const hi = Math.max(...bKeys);
    for (let r = lo; r <= hi; r += 100) buckets.push({ rating: r, n: bucketMap.get(r) ?? 0 });
  }

  const tagCounts = new Map<string, number>();
  for (const s of solves) {
    for (const t of s.tags) {
      if (t !== "*special") tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
  }
  const topTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);

  const link = (
    overrides: Partial<{ sort: string; from: number; to: number; tag: string; unsolved: boolean; struggles: boolean; days: number; per: number; page: number }> = {},
  ) => {
    const nextSort = overrides.sort ?? sort;
    const nextFrom = overrides.from ?? from;
    const nextTo = overrides.to ?? to;
    const nextTag = overrides.tag ?? tag;
    const nextUnsolved = overrides.unsolved ?? onlyUnsolved;
    const nextStruggles = overrides.struggles ?? onlyStruggles;
    const nextDays = overrides.days ?? recentDays;
    const nextPer = overrides.per ?? per;
    const nextPage = overrides.page ?? 1;
    const q = new URLSearchParams({
      ...(tabParam ? { tab: tabParam } : {}),
      ...(nextSort !== "recent" ? { sort: nextSort } : {}),
      ...(nextFrom ? { from: String(nextFrom) } : {}),
      ...(nextTo < 4000 ? { to: String(nextTo) } : {}),
      ...(nextTag ? { tag: nextTag } : {}),
      ...(nextUnsolved ? { unsolved: "1" } : {}),
      ...(nextStruggles ? { struggles: "1" } : {}),
      ...(nextDays ? { days: String(nextDays) } : {}),
      ...(nextPer !== 10 ? { per: String(nextPer) } : {}),
      ...(nextPage > 1 ? { page: String(nextPage) } : {}),
    });
    const qs = q.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };

  return (
    <div className="space-y-6">
      {/* KPI Snapshot Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">CONSISTENCY (30D)</span>
          <span className="mt-1 block font-pixel text-lg text-title">{activeDays30}/30d</span>
          <span className="block font-term text-base text-ink/75">
            streak {curStreak}d · best {bestStreak}d · {solves7d} in 7d
          </span>
        </div>

        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">ACCURACY &amp; WAs</span>
          {firstTryPct != null ? (
            <>
              <span className="mt-1 block font-pixel text-lg text-acm-dark">{firstTryPct}% 1st-try</span>
              <span className="block font-term text-base text-ink/75">
                avg {avgWrong} WAs/solve ({totalWrong} total)
              </span>
            </>
          ) : (
            <>
              <span className="mt-1 block font-pixel text-lg text-title">{solves.length}</span>
              <span className="block font-term text-base text-ink/75">{solves30d} solves in last 30d</span>
            </>
          )}
        </div>

        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">SESSION PACE</span>
          <span className="mt-1 block font-pixel text-lg text-title">
            {sessionGapMin != null ? `${fmtGap(sessionGapMin)}/prob` : "—"}
          </span>
          <span className="block font-term text-base text-ink/75">
            {peakDay && peakBand ? `peak: ${peakDay} · ${peakBand}` : "median gap in sessions"}
          </span>
        </div>

        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">PRACTICE LEVEL</span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-pixel text-lg text-title">{recentMed ?? "—"}</span>
            {recentMed != null && allMed != null && recentMed !== allMed && (
              <span className={`font-term text-base font-semibold ${recentMed > allMed ? "text-acm-dark" : "text-signal"}`}>
                {recentMed > allMed ? `+${recentMed - allMed} ↑` : `${recentMed - allMed} ↓`}
              </span>
            )}
          </div>
          <span className="block truncate font-term text-base text-ink/75">
            {hardest ? (
              <>
                hardest:{" "}
                <a href={cf.problemUrl(hardest.key)} target="_blank" rel="noreferrer" className="underline">
                  {hardest.rating} ({hardest.key.replace("-", "")})
                </a>
              </>
            ) : (
              "recent 20 median"
            )}
          </span>
        </div>
      </div>

      {/* 30-day activity rhythm + VS YOU callout */}
      <Window title="30_DAY_RHYTHM.DAT">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center justify-between text-xs text-ink/70">
              <span>30 days ago</span>
              <span className="font-term text-base text-ink/85">
                <strong>{solves30d}</strong> solves across <strong>{activeDays30}</strong> active days
              </span>
              <span>today</span>
            </div>
            <div className="grid grid-cols-15 gap-1 sm:grid-cols-30" role="list" aria-label="Solves per day over the last 30 days">
              {last30Grid.map((d) => (
                <span
                  key={d.day}
                  role="listitem"
                  title={`${d.day}: ${d.count} solve${d.count === 1 ? "" : "s"}`}
                  className="block aspect-square rounded-[2px] border border-line/35"
                  style={{ backgroundColor: heatBg(d.count) }}
                />
              ))}
            </div>
          </div>

          {canCompare && (
            <div className="border-2 border-acm/60 bg-surface px-3 py-2 text-right">
              <div className="font-pixel text-[8px] text-ink/70">PRACTICE IDEAS VS YOU</div>
              <div className="font-term text-xl">
                <strong className="text-acm-dark">{unsolvedByMe}</strong> problems they solved that you haven&apos;t
              </div>
              <Link href={link({ unsolved: !onlyUnsolved })} className="font-pixel text-[8px] text-acm-dark underline">
                {onlyUnsolved ? "SHOW ALL SOLVES" : "FILTER UNSOLVED BY ME ▶"}
              </Link>
            </div>
          )}
        </div>
      </Window>

      {/* Clickable Difficulty Spread + Top Topics */}
      {(buckets.length > 0 || topTags.length > 0) && (
        <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
          {buckets.length > 0 && (
            <Window title="DIFFICULTY_SPREAD (CLICK TO FILTER)">
              {(() => {
                const maxB = Math.max(1, ...buckets.map((b) => b.n));
                return (
                  <div className="space-y-1.5">
                    <div className="flex h-28 items-end gap-[2px] border-b-2 border-ink/35 pt-3">
                      {buckets.map((b) => {
                        const h = b.n ? Math.max(6, Math.round((b.n / maxB) * 100)) : 2;
                        const active = from === b.rating && to === b.rating;
                        return (
                          <Link
                            key={b.rating}
                            href={active ? link({ from: 0, to: 4000 }) : link({ from: b.rating, to: b.rating })}
                            title={`${b.rating}: ${b.n} solved (click to filter)`}
                            className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
                          >
                            <span
                              className={`block w-full rounded-t-[3px] transition-opacity ${active ? "ring-2 ring-ink" : "group-hover:brightness-90"}`}
                              style={{ height: `${h}%`, opacity: b.n ? 1 : 0.15, backgroundColor: rankColor(b.rating) }}
                            />
                          </Link>
                        );
                      })}
                    </div>
                    <div className="flex gap-[2px] font-term text-xs text-ink/70">
                      {buckets.map((b, i) => (
                        <span key={b.rating} className="min-w-0 flex-1 truncate text-center">
                          {i % (buckets.length > 10 ? 3 : 2) === 0 ? b.rating : ""}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </Window>
          )}

          {topTags.length > 0 && (
            <Window title="TOP_TOPICS (CLICK TO FILTER)">
              {(() => {
                const maxT = Math.max(1, topTags[0][1]);
                return (
                  <ul className="space-y-1.5">
                    {topTags.map(([t, n]) => {
                      const active = tag === t;
                      return (
                        <li key={t}>
                          <Link
                            href={active ? link({ tag: "" }) : link({ tag: t })}
                            className={`block px-1 py-0.5 hover:bg-beige ${active ? "bg-sky" : ""}`}
                          >
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <span className="truncate font-semibold">{t}</span>
                              <span className="font-term text-sm text-ink/75">{n}</span>
                            </div>
                            <div className="mt-0.5 h-2.5 w-full bg-ink/10">
                              <div className="h-full" style={{ width: `${Math.max(4, Math.round((n / maxT) * 100))}%`, backgroundColor: tagColor(t) }} />
                            </div>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                );
              })()}
            </Window>
          )}
        </div>
      )}

      {/* Instant filterable problem list */}
      <Window title={`${handle.toUpperCase()}.SOLVED (${solves.length})`}>
        <SolvesListClient
          key={`${sort}-${from}-${to}-${tag}-${onlyUnsolved}-${onlyStruggles}-${recentDays}-${per}-${query.page}`}
          solves={solves.map((s) => ({
            key: s.key,
            name: s.name,
            rating: s.rating,
            tags: s.tags,
            at: s.at.getTime(),
            wrong: s.wrong,
            viewerSolved: viewerSolved?.has(s.key) ?? false,
          }))}
          tags={tags}
          now={now}
          canCompare={canCompare}
          hasTryData={firstTryPct != null}
          initial={{ sort, from, to, tag, onlyUnsolved, onlyStruggles, recentDays, per, page: query.page }}
        />
      </Window>
    </div>
  );
}
