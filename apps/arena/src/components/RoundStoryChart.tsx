"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { signed } from "@/lib/rating-moves";
import { rankColor, rankInk } from "@/lib/scoring";

export type RoundMember = {
  handle: string;
  rank: number;
  oldRating: number;
  newRating: number;
  delta: number;
};

/** Estimate single-round performance (undoes CF's -900 new-account first-round offset). */
function estPerf(m: RoundMember) {
  if (m.oldRating === 0) {
    const base = m.newRating <= 1200 ? 1400 : 1500;
    const adjusted = m.newRating <= 1200 ? m.newRating + 900 : m.newRating;
    return base + 4 * (adjusted - base);
  }
  return m.oldRating + 4 * (m.newRating - m.oldRating);
}

/**
 * Interactive club round breakdown replacing the noisy global visualrank PNG:
 * 4 summary callouts + a center-zero diverging bar chart of every PSUT member's
 * rating change, sortable by Δ or global place and filterable by gain/loss.
 */
export function RoundStoryChart({ members }: { members: RoundMember[] }) {
  const [sort, setSort] = useState<"delta" | "place">("delta");
  const [filter, setFilter] = useState<"all" | "up" | "down">("all");

  const stats = useMemo(() => {
    const net = members.reduce((a, m) => a + m.delta, 0);
    const avg = members.length ? Math.round(net / members.length) : 0;
    const gained = members.filter((m) => m.delta > 0).length;
    const lost = members.filter((m) => m.delta < 0).length;
    const topClimber = members.reduce<RoundMember | null>((best, m) => (!best || m.delta > best.delta ? m : best), null);
    const topPerf = members.reduce<{ m: RoundMember; perf: number } | null>((best, m) => {
      const perf = estPerf(m);
      return !best || perf > best.perf ? { m, perf } : best;
    }, null);
    return { net, avg, gained, lost, topClimber, topPerf };
  }, [members]);

  const rows = useMemo(() => {
    const filtered = members.filter((m) => (filter === "up" ? m.delta > 0 : filter === "down" ? m.delta < 0 : true));
    return [...filtered].sort((a, b) => (sort === "delta" ? b.delta - a.delta || a.rank - b.rank : a.rank - b.rank));
  }, [members, sort, filter]);

  const maxAbs = Math.max(20, ...members.map((m) => Math.abs(m.delta)));

  if (!members.length) {
    return <p className="font-term text-xl text-ink/70">&gt; no PSUT members rated in this round.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <StatTile label="TURNOUT" value={String(members.length)} hint={`▲${stats.gained} gained · ▼${stats.lost} lost`} />
        <StatTile
          label="AVG Δ"
          value={signed(stats.avg)}
          tone={stats.avg > 0 ? "text-acm-dark" : stats.avg < 0 ? "text-signal" : "text-title"}
          hint={`net ${signed(stats.net)} across club`}
        />
        <StatTile
          label="TOP PERFORMANCE"
          value={stats.topPerf ? String(stats.topPerf.perf) : "—"}
          hint={stats.topPerf ? stats.topPerf.m.handle : "—"}
          href={stats.topPerf ? `/u/${encodeURIComponent(stats.topPerf.m.handle)}` : undefined}
        />
        <StatTile
          label="BIGGEST CLIMBER"
          value={stats.topClimber ? signed(stats.topClimber.delta) : "—"}
          tone={stats.topClimber && stats.topClimber.delta > 0 ? "text-acm-dark" : "text-title"}
          hint={stats.topClimber ? `${stats.topClimber.handle} (#${stats.topClimber.rank})` : "—"}
          href={stats.topClimber ? `/u/${encodeURIComponent(stats.topClimber.handle)}` : undefined}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-y-2 border-ink/10 py-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Sort round results">
          <button type="button" onClick={() => setSort("delta")} className={sort === "delta" ? "btn !py-1 !text-[9px]" : "chip"}>
            SORT: Δ
          </button>
          <button type="button" onClick={() => setSort("place")} className={sort === "place" ? "btn !py-1 !text-[9px]" : "chip"}>
            SORT: PLACE
          </button>
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter round results">
          {(
            [
              ["all", `ALL (${members.length})`],
              ["up", `GAINED (${stats.gained})`],
              ["down", `LOST (${stats.lost})`],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setFilter(id)} className={filter === id ? "btn !py-1 !text-[9px]" : "chip"}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="font-term text-lg text-ink/70">&gt; nobody matches that filter.</p>
      ) : (
        <div className="space-y-1.5" role="list" aria-label="PSUT rating changes in this round">
          {rows.map((m) => {
            const pct = Math.min(100, Math.round((Math.abs(m.delta) / maxAbs) * 100));
            const perf = estPerf(m);
            const up = m.delta >= 0;
            return (
              <div
                key={m.handle}
                role="listitem"
                className="grid grid-cols-[3.5rem_minmax(6.5rem,9rem)_1fr_4.2rem] items-center gap-2 border-2 border-transparent px-1.5 py-1 hover:border-line hover:bg-surface sm:grid-cols-[4rem_minmax(8rem,10.5rem)_1fr_5rem_5.5rem]"
              >
                <span className="font-term text-base text-ink/75">#{m.rank}</span>
                <div className="min-w-0">
                  <Link
                    href={`/u/${encodeURIComponent(m.handle)}`}
                    className="block truncate text-sm font-semibold hover:underline"
                    style={{ color: rankInk(m.newRating) }}
                  >
                    {m.handle}
                  </Link>
                  <span className="block font-term text-xs leading-none text-ink/65">
                    {m.oldRating} → {m.newRating}
                  </span>
                </div>

                {/* Diverging bar around 0 */}
                <div className="relative flex h-6 items-center" aria-hidden>
                  <div className="flex h-full w-1/2 justify-end pr-0.5">
                    {!up && (
                      <div
                        className="my-auto h-4 rounded-l-[3px] border border-line/60 bg-signal transition-all"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    )}
                  </div>
                  <div className="h-full w-[2px] shrink-0 bg-ink/40" />
                  <div className="flex h-full w-1/2 justify-start pl-0.5">
                    {up && m.delta > 0 && (
                      <div
                        className="my-auto h-4 rounded-r-[3px] border border-line/60 bg-phosphor transition-all"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    )}
                  </div>
                </div>

                <span className={`text-right font-pixel text-[10px] ${m.delta > 0 ? "text-acm-dark" : m.delta < 0 ? "text-signal" : "text-ink/70"}`}>
                  {signed(m.delta)}
                </span>

                <span
                  className="hidden items-center justify-end gap-1 font-term text-sm text-ink/80 sm:flex"
                  title={`Estimated round performance: ${perf}`}
                >
                  <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: rankColor(perf) }} />
                  perf {perf}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StatTile({ label, value, hint, tone = "text-title", href }: { label: string; value: string; hint: string; tone?: string; href?: string }) {
  const inner = (
    <>
      <span className="block font-pixel text-[7px] tracking-widest text-ink/70">{label}</span>
      <span className={`mt-1 block font-pixel text-base ${tone}`}>{value}</span>
      <span className="block truncate font-term text-sm text-ink/75">{hint}</span>
    </>
  );
  const cls = "block border-2 border-line bg-surface p-2.5";
  return href ? (
    <Link href={href} className={`${cls} hover:bg-beige`}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}
