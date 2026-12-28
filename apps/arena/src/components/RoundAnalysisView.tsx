"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Window } from "@/components/Window";
import { signed } from "@/lib/rating-moves";
import type { AnalysisWindow, RoundAnalysisData } from "@/lib/round-analysis";
import { rankColor, rankInk } from "@/lib/scoring";

const WINDOWS: { id: AnalysisWindow; label: string }[] = [
  { id: "10", label: "LAST 10" },
  { id: "30", label: "LAST 30" },
  { id: "semester", label: "THIS SEMESTER" },
  { id: "all", label: "LAST 120" },
];

type MemberSort = "totalDelta" | "avgPerf" | "rounds" | "medianRank" | "upsolves";

export function RoundAnalysisView({
  data,
  window: activeWindow,
  semesterName,
}: {
  data: RoundAnalysisData;
  window: AnalysisWindow;
  semesterName: string | null;
}) {
  const [sortBy, setSortBy] = useState<MemberSort>("totalDelta");
  const [search, setSearch] = useState("");
  const [showAllMembers, setShowAllMembers] = useState(false);

  const sortedMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? data.members.filter((m) => m.handle.toLowerCase().includes(q)) : data.members;
    return [...list].sort((a, b) => {
      switch (sortBy) {
        case "avgPerf":
          return b.avgPerf - a.avgPerf || b.rounds - a.rounds;
        case "rounds":
          return b.rounds - a.rounds || b.totalDelta - a.totalDelta;
        case "medianRank":
          return a.medianRank - b.medianRank || b.rounds - a.rounds;
        case "upsolves":
          return b.upsolves - a.upsolves || b.totalDelta - a.totalDelta;
        default:
          return b.totalDelta - a.totalDelta || b.avgPerf - a.avgPerf;
      }
    });
  }, [data.members, search, sortBy]);

  const visibleMembers = showAllMembers ? sortedMembers : sortedMembers.slice(0, 15);
  const { summary, highlights, tiers, recentPromotions, recentUpsolves } = data;

  return (
    <div className="space-y-6">
      {/* Window Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Analysis timeframe">
          {WINDOWS.map((w) => {
            const active = w.id === activeWindow;
            return (
              <Link
                key={w.id}
                href={`/contests?tab=results&view=analysis&window=${w.id}`}
                aria-current={active ? "page" : undefined}
                className={active ? "btn !py-1.5 !text-[9px]" : "chip"}
              >
                {w.label}
              </Link>
            );
          })}
        </div>
        <p className="font-term text-lg text-ink/75">
          &gt; {summary.rounds} rated round{summary.rounds === 1 ? "" : "s"} · {summary.uniqueMembers} unique PSUT members
          {activeWindow === "semester" && semesterName ? ` (${semesterName})` : ""}
        </p>
      </div>

      {summary.rounds === 0 ? (
        <Window title="ANALYSIS.LOG">
          <p className="font-term text-xl text-ink/70">&gt; no rated rounds found in this timeframe yet.</p>
        </Window>
      ) : (
        <>
          {/* Overview KPIs */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile label="RATED ROUNDS" value={String(summary.rounds)} hint={`${summary.participations} total PSUT entries`} />
            <KpiTile label="AVG TURNOUT" value={String(summary.avgTurnout)} hint={`${summary.uniqueMembers} unique members played`} />
            <KpiTile
              label="GAIN RATE"
              value={`${summary.gainRate}%`}
              tone={summary.gainRate >= 50 ? "text-acm-dark" : "text-title"}
              hint={`▲${summary.promotions} rank-ups · ▼${summary.drops} drops`}
            />
            <KpiTile
              label="UPSOLVE RATE"
              value={`${summary.upsolveRate}%`}
              tone={summary.upsolveRate >= 35 ? "text-acm-dark" : "text-title"}
              hint={`${summary.totalUpsolves} post-round solves`}
            />
          </div>

          {/* Club Highlights Strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {highlights.peakTurnout && (
              <HighlightCard
                icon="👥"
                label="PEAK TURNOUT"
                value={`${highlights.peakTurnout.count} PSUT`}
                sub={highlights.peakTurnout.shortName}
                href={`/contests?tab=results&round=${highlights.peakTurnout.contestId}`}
              />
            )}
            {highlights.bestPerf && (
              <HighlightCard
                icon="🔥"
                label="BEST EST. PERF"
                value={String(highlights.bestPerf.perf)}
                valueColor={rankInk(highlights.bestPerf.perf)}
                sub={`${highlights.bestPerf.handle} · ${highlights.bestPerf.shortName}`}
                href={`/u/${encodeURIComponent(highlights.bestPerf.handle)}`}
              />
            )}
            {highlights.bestPlace && (
              <HighlightCard
                icon="🏆"
                label="BEST GLOBAL PLACE"
                value={`#${highlights.bestPlace.rank}`}
                sub={`${highlights.bestPlace.handle} · ${highlights.bestPlace.shortName}`}
                href={`/contests?tab=results&round=${highlights.bestPlace.contestId}`}
              />
            )}
            {highlights.ironman && (
              <HighlightCard
                icon="🛡️"
                label="MOST ACTIVE"
                value={highlights.ironman.handle}
                sub={`${highlights.ironman.rounds}/${highlights.ironman.totalRounds} rounds (${Math.round((highlights.ironman.rounds / Math.max(1, highlights.ironman.totalRounds)) * 100)}%)`}
                href={`/u/${encodeURIComponent(highlights.ironman.handle)}`}
              />
            )}
          </div>

          {/* 1. Rating Tier Health & Rank Breakthroughs */}
          <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
            <Window title="RATING_TIER_HEALTH.EXE">
              <div className="space-y-3">
                <p className="font-term text-base text-ink/75">
                  &gt; how each skill tier performed in rounds — spot which group is climbing and who needs training support.
                </p>
                {tiers.map((t) => (
                  <div key={t.tier} className="border-2 border-line/70 bg-surface p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full border border-line/50"
                          style={{ backgroundColor: rankColor(t.minRating) }}
                        />
                        <span className="font-pixel text-[10px]" style={{ color: rankInk(t.minRating) }}>
                          {t.tier.toUpperCase()}
                        </span>
                        <span className="font-term text-base text-ink/70">
                          {t.uniqueMembers} member{t.uniqueMembers === 1 ? "" : "s"} · {t.entries} entries
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`font-pixel text-xs ${t.avgDelta > 0 ? "text-acm-dark" : t.avgDelta < 0 ? "text-signal" : "text-title"}`}>
                          {signed(t.avgDelta)}
                        </span>
                        <span className="font-term text-base text-ink/80">perf {t.avgPerf}</span>
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      <div className="flex items-center gap-2">
                        <div className="h-2.5 flex-1 overflow-hidden border border-line/50 bg-panel">
                          <div className="h-full bg-phosphor" style={{ width: `${t.gainRate}%` }} />
                        </div>
                        <span className="w-20 text-right font-term text-sm text-ink/75">{t.gainRate}% gained</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="h-2.5 flex-1 overflow-hidden border border-line/50 bg-panel">
                          <div className="h-full bg-acm" style={{ width: `${t.upsolveRate}%` }} />
                        </div>
                        <span className="w-24 text-right font-term text-sm text-ink/75">{t.upsolveRate}% upsolved</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Window>

            <Window title={`RANK_BREAKTHROUGHS.EXE (${recentPromotions.length})`}>
              {recentPromotions.length === 0 ? (
                <p className="font-term text-lg text-ink/70">&gt; no rank promotions recorded in this timeframe yet.</p>
              ) : (
                <ul className="divide-y divide-ink/10">
                  {recentPromotions.map((p) => (
                    <li key={`${p.contestId}-${p.handle}`} className="py-2 first:pt-0 last:pb-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <Link
                          href={`/u/${encodeURIComponent(p.handle)}`}
                          className="truncate text-sm font-semibold hover:underline"
                          style={{ color: rankInk(p.newRating) }}
                        >
                          🎉 {p.handle}
                        </Link>
                        <Link href={`/contests?tab=results&round=${p.contestId}`} className="shrink-0 font-term text-sm text-ink/65 hover:underline">
                          {p.shortName}
                        </Link>
                      </div>
                      <p className="font-term text-base text-ink/80">
                        {p.from} → <strong style={{ color: rankInk(p.newRating) }}>{p.to}</strong> · {p.oldRating} → {p.newRating} (
                        <span className="text-acm-dark">{signed(p.delta)}</span>)
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Window>
          </div>

          {/* 3. Division Breakdown & 4. Upsolve Follow-Through */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Window title="PERFORMANCE_BY_DIVISION.EXE">
              <div className="space-y-3">
                {data.divisions.map((d) => (
                  <div key={d.division} className="border-2 border-line/70 bg-surface p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-2">
                        <span className="font-pixel text-[10px] text-title">{d.division}</span>
                        <span className="font-term text-base text-ink/70">
                          {d.rounds} round{d.rounds === 1 ? "" : "s"} · {d.avgTurnout} avg turnout
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`font-pixel text-xs ${d.avgDelta > 0 ? "text-acm-dark" : d.avgDelta < 0 ? "text-signal" : "text-title"}`}>
                          {signed(d.avgDelta)}
                        </span>
                        <span className="inline-flex items-center gap-1 font-term text-base text-ink/80">
                          <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: rankColor(d.avgPerf) }} />
                          perf {d.avgPerf}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-2.5 flex-1 overflow-hidden border border-line/60 bg-panel">
                        <div className="h-full bg-phosphor" style={{ width: `${d.gainRate}%` }} />
                      </div>
                      <span className="w-20 text-right font-term text-sm text-ink/75">{d.gainRate}% gained</span>
                    </div>
                  </div>
                ))}
              </div>
            </Window>

            <Window title="UPSOLVE_FOLLOW_THROUGH.EXE">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink/10 pb-2.5">
                  <p className="font-term text-lg text-ink/80">
                    &gt; <strong>{summary.totalUpsolves}</strong> post-round solves · <strong>{summary.upsolveRate}%</strong> of entries upsolved ≥1 problem
                  </p>
                  <Link href="/gitgud" className="chip hover:bg-sky/60">
                    UPSOLVE ON GIT GUD ↗
                  </Link>
                </div>

                <div className="space-y-2">
                  {recentUpsolves.map((r) => (
                    <Link
                      key={r.contestId}
                      href={`/contests?tab=results&round=${r.contestId}`}
                      className="block border border-transparent px-2 py-1.5 hover:border-line hover:bg-surface"
                    >
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate font-semibold text-title">{r.shortName}</span>
                        <span className="shrink-0 font-term text-base text-ink/80">
                          <strong>{r.upsolves}</strong> upsolve{r.upsolves === 1 ? "" : "s"} · {r.upsolveRate}% of {r.turnout}
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden border border-line/40 bg-panel">
                        <div className="h-full bg-acm" style={{ width: `${Math.min(100, r.upsolveRate)}%` }} />
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            </Window>
          </div>

          {/* 5. Club Problem Funnel & Bottlenecks */}
          <Window title={`PROBLEM_FUNNEL_AND_WALLS.EXE (${summary.liveSweptRounds} SWEPT ROUND${summary.liveSweptRounds === 1 ? "" : "S"})`}>
            {data.funnel.length === 0 ? (
              <p className="font-term text-lg text-ink/70">
                &gt; no live-swept submission data recorded for the rounds in this window yet. Future rounds automatically populate this funnel.
              </p>
            ) : (
              <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                {/* Slot funnel */}
                <div className="space-y-2.5">
                  <p className="font-pixel text-[9px] tracking-wider text-ink/70">SOLVE DROP-OFF BY PROBLEM SLOT</p>
                  {data.funnel.map((step) => (
                    <div key={step.slot} className="grid grid-cols-[2.2rem_1fr_7.5rem] items-center gap-2.5">
                      <span className="font-pixel text-xs text-title">{step.slot}</span>
                      <div className="relative h-6 overflow-hidden border-2 border-line/60 bg-surface">
                        <div
                          className={`h-full transition-all ${step.solveRate >= 50 ? "bg-phosphor/80" : step.solveRate >= 20 ? "bg-acm/80" : "bg-signal/75"}`}
                          style={{ width: `${Math.max(step.solved > 0 ? 3 : 0, step.solveRate)}%` }}
                        />
                        <span className="absolute inset-0 flex items-center px-2 font-term text-sm font-semibold text-title">
                          {step.solveRate}% ({step.solved}/{step.participants})
                        </span>
                      </div>
                      <span className="text-right font-term text-sm text-ink/70">
                        {step.solved > 0 ? `${step.avgWrongBeforeAc} avg WA` : `${step.attempted} tried`}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Toughest topics + rating wall */}
                <div className="space-y-4">
                  {data.wallTags.length > 0 && (
                    <div>
                      <p className="mb-2 font-pixel text-[9px] tracking-wider text-ink/70">TOUGHEST TOPICS IN ROUNDS</p>
                      <div className="flex flex-wrap gap-2">
                        {data.wallTags.map((t) => (
                          <div key={t.label} className="border-2 border-line/70 bg-surface px-2.5 py-1">
                            <span className="text-xs font-semibold text-title">{t.label}</span>
                            <span className="ml-2 font-term text-sm text-signal">
                              {t.solveRate}% ({t.solves}/{t.attempts})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {data.wallRatings.length > 0 && (
                    <div>
                      <p className="mb-2 font-pixel text-[9px] tracking-wider text-ink/70">CONVERSION BY PROBLEM RATING</p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {data.wallRatings.map((r) => (
                          <div key={r.label} className="border border-line/60 bg-surface px-2.5 py-1.5">
                            <div className="flex items-center justify-between text-xs font-semibold text-title">
                              <span>{r.label}</span>
                              <span className={r.solveRate >= 50 ? "text-acm-dark" : "text-signal"}>{r.solveRate}%</span>
                            </div>
                            <span className="font-term text-xs text-ink/65">
                              {r.solves}/{r.attempts} solved
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </Window>

          {/* 6. Club Form & Consistency Leaderboard */}
          <Window title={`FORM_LEADERBOARD.EXE (${sortedMembers.length} MEMBERS)`}>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink/10 pb-3">
                <div className="flex flex-wrap gap-1" role="group" aria-label="Sort club form leaderboard">
                  {(
                    [
                      ["totalDelta", "TOTAL Δ"],
                      ["avgPerf", "AVG PERF"],
                      ["rounds", "ROUNDS"],
                      ["medianRank", "MEDIAN RANK"],
                      ["upsolves", "UPSOLVES"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSortBy(id)}
                      className={sortBy === id ? "btn !py-1 !text-[9px]" : "chip"}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter handle…"
                  aria-label="Filter members by handle"
                  className="field w-44 !py-1 text-sm"
                />
              </div>

              {visibleMembers.length === 0 ? (
                <p className="font-term text-lg text-ink/70">&gt; no member matches &ldquo;{search}&rdquo;.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b-2 border-line font-pixel text-[8px] text-ink/70">
                        <th className="py-2 pr-2">#</th>
                        <th className="py-2 pr-3">MEMBER</th>
                        <th className="py-2 px-2 text-center">ROUNDS</th>
                        <th className="py-2 px-2 text-center">W / L</th>
                        <th className="py-2 px-2 text-right">TOTAL Δ</th>
                        <th className="py-2 px-2 text-right">AVG PERF</th>
                        <th className="py-2 px-2 text-right">MED RANK</th>
                        <th className="py-2 pl-2 text-right">UPSOLVES</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink/10">
                      {visibleMembers.map((m, i) => (
                        <tr key={m.handle} className="hover:bg-surface">
                          <td className="py-2 pr-2 font-term text-base text-ink/70">{i + 1}</td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            <Link
                              href={`/u/${encodeURIComponent(m.handle)}`}
                              className="font-semibold hover:underline"
                              style={{ color: rankInk(m.latestRating) }}
                            >
                              {m.handle}
                            </Link>
                            {m.promotions > 0 && (
                              <span className="ml-1.5 border border-phosphor/60 bg-phosphor/15 px-1 font-term text-xs text-acm-dark" title="Rank-ups">
                                ▲{m.promotions}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center font-term text-base text-title">{m.rounds}</td>
                          <td className="py-2 px-2 text-center font-term text-base text-ink/75">
                            <span className="text-acm-dark">{m.gained}</span> / <span className="text-signal">{m.lost}</span>
                          </td>
                          <td
                            className={`py-2 px-2 text-right font-pixel text-[10px] ${
                              m.totalDelta > 0 ? "text-acm-dark" : m.totalDelta < 0 ? "text-signal" : "text-ink/70"
                            }`}
                          >
                            {signed(m.totalDelta)}
                          </td>
                          <td className="py-2 px-2 text-right font-term text-base text-title">
                            <span className="inline-flex items-center gap-1">
                              <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: rankColor(m.avgPerf) }} />
                              {m.avgPerf}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right font-term text-base text-ink/75">#{m.medianRank}</td>
                          <td className="py-2 pl-2 text-right font-term text-base text-title">{m.upsolves}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {sortedMembers.length > 15 && (
                <div className="pt-1 text-center">
                  <button type="button" onClick={() => setShowAllMembers((v) => !v)} className="chip">
                    {showAllMembers ? "SHOW TOP 15" : `SHOW ALL ${sortedMembers.length} MEMBERS`}
                  </button>
                </div>
              )}
            </div>
          </Window>
        </>
      )}
    </div>
  );
}

function KpiTile({ label, value, hint, tone = "text-title" }: { label: string; value: string; hint: string; tone?: string }) {
  return (
    <div className="border-2 border-line bg-surface p-3">
      <span className="block font-pixel text-[7px] tracking-widest text-ink/70">{label}</span>
      <span className={`mt-1 block font-pixel text-base ${tone}`}>{value}</span>
      <span className="mt-0.5 block truncate font-term text-sm text-ink/75">{hint}</span>
    </div>
  );
}

function HighlightCard({
  icon,
  label,
  value,
  valueColor,
  sub,
  href,
}: {
  icon: string;
  label: string;
  value: string;
  valueColor?: string;
  sub: string;
  href: string;
}) {
  return (
    <Link href={href} className="block border-2 border-line bg-panel p-3 transition-colors hover:bg-surface">
      <div className="flex items-center gap-1.5 font-pixel text-[8px] tracking-wider text-ink/70">
        <span aria-hidden>{icon}</span>
        <span>{label}</span>
      </div>
      <div className="mt-1 truncate font-pixel text-sm text-title" style={valueColor ? { color: valueColor } : undefined}>
        {value}
      </div>
      <div className="mt-0.5 truncate font-term text-base text-ink/75">{sub}</div>
    </Link>
  );
}
