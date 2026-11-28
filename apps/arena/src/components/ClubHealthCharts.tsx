"use client";

import { useState } from "react";
import { Window } from "@/components/Window";
import type { ClubAnalytics } from "@/lib/admin";
import { rankColor, RANKS } from "@/lib/scoring";

/**
 * Interactive club health charts for the admin Overview:
 * 1) 12-week active solvers & total solves pulse
 * 2) Live PSUT rating distribution by 100-rating band
 * 3) 30-day feature engagement breakdown
 */
export function ClubHealthCharts({ data }: { data: ClubAnalytics }) {
  const [pulseMode, setPulseMode] = useState<"active" | "solves">("active");

  const maxPulse = Math.max(1, ...data.weekly.map((w) => (pulseMode === "active" ? w.active : w.solves)));
  const maxBand = Math.max(1, ...data.bands.map((b) => b.n));
  const maxEng = Math.max(1, ...data.engagement30d.map((e) => e.active));

  const thisWk = data.weekly.at(-1);
  const prevWk = data.weekly.at(-2);
  const pulseDiff = thisWk && prevWk ? (pulseMode === "active" ? thisWk.active - prevWk.active : thisWk.solves - prevWk.solves) : 0;

  return (
    <div className="space-y-6">
      <Window title="CLUB_PULSE (12 WEEKS)">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="font-term text-lg">
            &gt; this week:{" "}
            <strong className="text-title">
              {pulseMode === "active" ? `${thisWk?.active ?? 0} active members` : `${thisWk?.solves ?? 0} solves`}
            </strong>{" "}
            {prevWk && (
              <span className={pulseDiff >= 0 ? "text-acm-dark" : "text-signal"}>
                ({pulseDiff >= 0 ? `+${pulseDiff}` : pulseDiff} vs last week)
              </span>
            )}
          </p>
          <div className="flex gap-1" role="group" aria-label="Pulse metric">
            <button type="button" onClick={() => setPulseMode("active")} className={pulseMode === "active" ? "btn !py-1 !text-[9px]" : "chip"}>
              ACTIVE MEMBERS
            </button>
            <button type="button" onClick={() => setPulseMode("solves")} className={pulseMode === "solves" ? "btn !py-1 !text-[9px]" : "chip"}>
              TOTAL SOLVES
            </button>
          </div>
        </div>

        <div className="flex h-36 items-end gap-1.5 border-b-2 border-ink/35 pt-4" role="list" aria-label="Club weekly activity over 12 weeks">
          {data.weekly.map((w) => {
            const val = pulseMode === "active" ? w.active : w.solves;
            const h = val ? Math.max(6, Math.round((val / maxPulse) * 100)) : 2;
            return (
              <div key={w.week} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                <span className="mb-1 font-term text-xs leading-none text-ink/75">{val || ""}</span>
                <span
                  tabIndex={0}
                  aria-label={`Week of ${w.week}: ${w.active} active members, ${w.solves} solves`}
                  className="block w-full max-w-9 rounded-t-[3px] border border-line/50 transition-all group-hover:brightness-95"
                  style={{
                    height: `${h}%`,
                    opacity: val ? 1 : 0.18,
                    backgroundColor: pulseMode === "active" ? "var(--color-acm)" : "var(--color-phosphor)",
                  }}
                />
                <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border-2 border-line bg-panel px-2 py-1 text-xs shadow-[2px_2px_0_0_var(--color-shadow)] group-focus-within:block group-hover:block">
                  <div className="font-semibold text-title">Week of {w.week}</div>
                  <div className="font-term text-sm">{w.active} active · {w.solves} solves</div>
                </span>
              </div>
            );
          })}
        </div>
        <div className="mt-1.5 flex gap-1.5 font-term text-xs text-ink/70" aria-hidden>
          {data.weekly.map((w, i) => (
            <span key={w.week} className="min-w-0 flex-1 truncate text-center">
              {i % 2 === 0 ? w.week.slice(5) : ""}
            </span>
          ))}
        </div>
      </Window>

      <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
        <Window title="PSUT_RATING_SPREAD">
          {data.bands.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no rated members yet.</p>
          ) : (
            <div className="space-y-3">
              <p className="font-term text-lg">
                &gt; <strong className="text-title">{data.ratedCount}</strong> rated · median <strong>{data.medianRating}</strong> · avg{" "}
                <strong>{data.avgRating}</strong>
              </p>
              <div className="flex h-36 items-end gap-[3px] border-b-2 border-ink/35 pt-4" role="list" aria-label="PSUT members by Codeforces rating band">
                {data.bands.map((b) => {
                  const h = b.n ? Math.max(6, Math.round((b.n / maxBand) * 100)) : 2;
                  return (
                    <div key={b.band} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                      <span
                        tabIndex={0}
                        aria-label={`${b.band}-${b.band + 99}: ${b.n} members`}
                        className="block w-full max-w-7 rounded-t-[3px]"
                        style={{ height: `${h}%`, opacity: b.n ? 1 : 0.16, backgroundColor: rankColor(b.band) }}
                      />
                      <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border-2 border-line bg-panel px-2 py-1 text-xs shadow-[2px_2px_0_0_var(--color-shadow)] group-focus-within:block group-hover:block">
                        <strong className="font-pixel text-[9px] text-title">{b.n}</strong> in {b.band}–{b.band + 99}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="flex gap-[3px] font-term text-xs text-ink/70" aria-hidden>
                {data.bands.map((b, i) => (
                  <span key={b.band} className="min-w-0 flex-1 truncate text-center">
                    {i % (data.bands.length > 10 ? 3 : 2) === 0 ? b.band : ""}
                  </span>
                ))}
              </div>
              <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink/75">
                {RANKS.slice(0, 6).map((k) => (
                  <li key={k.name} className="flex items-center gap-1">
                    <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: k.color }} />
                    {k.name}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Window>

        <Window title="FEATURE_ENGAGEMENT (30D)">
          <div className="space-y-2.5">
            <p className="font-term text-lg text-ink/80">&gt; distinct members active in each Arena feature (last 30 days)</p>
            <ul className="space-y-2">
              {data.engagement30d.map((e) => {
                const pct = Math.round((e.active / maxEng) * 100);
                return (
                  <li key={e.label} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-semibold">{e.label}</span>
                      <span className="font-term text-base text-ink/80">
                        <strong className="text-title">{e.active}</strong> member{e.active === 1 ? "" : "s"} · {e.events} total
                      </span>
                    </div>
                    <div className="h-3.5 w-full border border-line/50 bg-surface">
                      <div
                        className="h-full transition-all"
                        style={{ width: `${e.active ? Math.max(4, pct) : 0}%`, backgroundColor: e.color }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </Window>
      </div>
    </div>
  );
}
