"use client";

import { useState } from "react";
import { DonutChart, SlidingCardDeck } from "@/components/AnalyticsVisuals";
import { Window } from "@/components/Window";
import type { PlatformAnalytics } from "@/lib/analytics";
import type { AnalyticsRange } from "@/lib/analytics-math";
import { rankColor, RANKS } from "@/lib/scoring";

const RANGE_LABEL: Record<AnalyticsRange, string> = {
  "7d": "LAST 7 DAYS",
  "30d": "LAST 30 DAYS",
  "90d": "LAST 90 DAYS",
  "6m": "LAST 6 MONTHS",
  all: "ALL TIME",
};

const COHORT_COLORS = ["#0085ca", "#3ddc5f", "#f2b134", "#5b4b9a", "#d7263d", "#2b95d6"];

function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

/**
 * Interactive platform & growth dashboard for /admin?section=overview&tab=growth.
 * Groups analytics into 3 clean sliding card decks with SVG donut/pie charts and
 * dark-mode-safe retro styling.
 */
export function GrowthAnalyticsCharts({ data }: { data: PlatformAnalytics }) {
  const [growthMode, setGrowthMode] = useState<"signups" | "cumulative">("signups");
  const [pulseMode, setPulseMode] = useState<"active" | "solves" | "contests" | "difficulty">("active");

  const { growth, retention, skill, adoption, notifications: notif, onboarding } = data;
  const rangeTitle = RANGE_LABEL[data.range];
  const seriesTitle = data.range === "all" ? "LAST 12 MONTHS" : rangeTitle;
  const labelEvery = growth.series.length > 18 ? 4 : growth.series.length > 10 ? 2 : 1;

  const maxGrowth = Math.max(1, ...growth.series.map((w) => (growthMode === "signups" ? w.signups : w.cumulative)));
  const pulseVal = (w: (typeof retention.series)[number]) =>
    pulseMode === "active"
      ? w.active
      : pulseMode === "solves"
        ? w.solves
        : pulseMode === "contests"
          ? w.contestants
          : (w.medianDifficulty ?? 0);
  const maxPulse = Math.max(1, ...retention.series.map(pulseVal));
  const maxBand = Math.max(1, ...skill.bands.map((b) => b.n));
  const maxEng = Math.max(1, ...adoption.engagement.map((e) => e.active));

  const latestBucket = retention.series.at(-1);
  const prevBucket = retention.series.at(-2);
  const pulseDiff = latestBucket && prevBucket ? pulseVal(latestBucket) - pulseVal(prevBucket) : 0;

  // Derived pie/donut slices
  const unverifiedMembers = Math.max(0, growth.totalMembers - growth.verifiedMembers);
  const active30Verified = growth.funnel.find((f) => f.id === "active30")?.count ?? 0;
  const dormantVerified = Math.max(0, growth.verifiedMembers - active30Verified);

  const ratingTierCounts = [
    { label: "Newbie (<1200)", value: skill.bands.filter((b) => b.band < 1200).reduce((s, b) => s + b.n, 0), color: "#888888" },
    { label: "Pupil (1200–1399)", value: skill.bands.filter((b) => b.band >= 1200 && b.band < 1400).reduce((s, b) => s + b.n, 0), color: "#3ddc5f" },
    { label: "Specialist (1400–1599)", value: skill.bands.filter((b) => b.band >= 1400 && b.band < 1600).reduce((s, b) => s + b.n, 0), color: "#03a89e" },
    { label: "Expert (1600–1899)", value: skill.bands.filter((b) => b.band >= 1600 && b.band < 1900).reduce((s, b) => s + b.n, 0), color: "#0085ca" },
    { label: "CM+ (1900+)", value: skill.bands.filter((b) => b.band >= 1900).reduce((s, b) => s + b.n, 0), color: "#a855f7" },
  ];

  const gainedEntries = Math.round((skill.momentum.entries * skill.momentum.gainersPct) / 100);
  const otherEntries = Math.max(0, skill.momentum.entries - gainedEntries);

  const onboardingSteps = [
    { label: "Started /welcome", count: onboarding.started, color: "#0085ca" },
    { label: "Step 1 · Accounts", count: onboarding.step1Viewed, color: "#2b95d6" },
    { label: "Step 2 · Batch & Alerts", count: onboarding.step2Viewed, color: "#5b4b9a" },
    { label: "Step 3 · Finish", count: onboarding.step3Viewed, color: "#f2b134" },
    { label: "Completed", count: onboarding.completed, color: "#3ddc5f" },
  ];
  const maxOnb = Math.max(1, ...onboardingSteps.map((s) => s.count));

  return (
    <div className="space-y-6">
      {/* Executive KPI strip */}
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">TOTAL MEMBERS</span>
          <span className="mt-1 block font-pixel text-xl text-title">{growth.totalMembers}</span>
          <span className="block font-term text-base leading-tight text-ink/80">
            +{growth.newInRange} in {rangeTitle.toLowerCase()}
            {growth.growthDeltaPct !== null && (
              <span className={growth.growthDeltaPct >= 0 ? " text-acm" : " text-signal"}>
                {" "}
                ({signed(growth.growthDeltaPct)}% vs prev)
              </span>
            )}
          </span>
        </li>

        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">STICKINESS (WAU/MAU)</span>
          <span className="mt-1 block font-pixel text-xl text-title">{retention.stickinessWauMau}%</span>
          <span className="block font-term text-base leading-tight text-ink/80">
            {retention.dau} DAU · {retention.wau} WAU · {retention.mau} MAU
          </span>
        </li>

        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">WOW RETENTION</span>
          <span className="mt-1 block font-pixel text-xl text-title">{retention.wow.returningPct}%</span>
          <span className="block font-term text-base leading-tight text-ink/80">
            {retention.wow.retained}/{retention.wow.prevWeekActive} returned · +{retention.wow.newActive} new active
          </span>
        </li>

        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">CLUB RATING DELTA</span>
          <span className={`mt-1 block font-pixel text-xl ${skill.momentum.netDelta >= 0 ? "text-acm" : "text-signal"}`}>
            {signed(skill.momentum.netDelta)}
          </span>
          <span className="block font-term text-base leading-tight text-ink/80">
            {skill.momentum.gainersPct}% gained · {skill.momentum.participants} contestants
          </span>
        </li>
      </ul>

      {/* Deck 1: Acquisition, Onboarding & Cohorts */}
      <SlidingCardDeck
        kicker="1 · ACQUISITION & ONBOARDING"
        slides={[
          {
            id: "onboarding",
            label: "Onboarding Funnel",
            content: (
              <Window title={`ONBOARDING_FUNNEL.EXE (${rangeTitle})`}>
                {onboarding.started === 0 && onboarding.completed === 0 ? (
                  <p className="font-term text-xl text-ink/70">
                    &gt; no /welcome onboarding sessions recorded in this period yet.
                  </p>
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-3">
                      <p className="font-term text-lg text-ink/85">
                        &gt; <strong className="text-title">{onboarding.completed}</strong> of{" "}
                        <strong className="text-title">{onboarding.started}</strong> completed ({onboarding.completionPct}
                        %)
                      </p>
                      <ul className="space-y-2.5">
                        {onboardingSteps.map((s) => {
                          const w = Math.min(100, Math.round((s.count / maxOnb) * 100));
                          return (
                            <li key={s.label} className="space-y-1">
                              <div className="flex items-baseline justify-between gap-2 text-sm">
                                <span className="font-semibold text-title">{s.label}</span>
                                <span className="font-term text-base text-ink/80">
                                  <strong>{s.count}</strong> ({w}%)
                                </span>
                              </div>
                              <div className="h-3.5 w-full border border-line/40 bg-surface">
                                <div
                                  className="h-full transition-all"
                                  style={{ width: `${s.count ? Math.max(4, w) : 0}%`, backgroundColor: s.color }}
                                />
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                      <p className="text-xs text-ink/70">
                        Step skips — Step 1: <strong>{onboarding.skippedStep1}</strong> · Step 2:{" "}
                        <strong>{onboarding.skippedStep2}</strong> · Step 3: <strong>{onboarding.skippedStep3}</strong>
                      </p>
                    </div>

                    <div className="space-y-3">
                      <DonutChart
                        title="COMPLETION STATUS"
                        centerValue={`${onboarding.completionPct}%`}
                        centerLabel="DONE"
                        slices={[
                          { label: "Completed", value: onboarding.completed, color: "#3ddc5f" },
                          {
                            label: "Drop-off / In progress",
                            value: Math.max(0, onboarding.started - onboarding.completed),
                            color: "#f2b134",
                          },
                        ]}
                      />
                      <DonutChart
                        title="ACTIONS TAKEN IN /WELCOME"
                        centerLabel="ACTIONS"
                        slices={[
                          { label: "Discord Linked", value: onboarding.discordLinked, color: "#5865f2" },
                          { label: "Codeforces Verified", value: onboarding.cfVerified, color: "#0085ca" },
                          { label: "Batch / Preset Saved", value: onboarding.profileSaved, color: "#3ddc5f" },
                          { label: "Push Opt-In", value: onboarding.pushEnabled, color: "#f2b134" },
                          { label: "CF API Key", value: onboarding.apiKeyConnected, color: "#5b4b9a" },
                        ]}
                        emptyText="No optional actions taken yet."
                      />
                    </div>
                  </div>
                )}
              </Window>
            ),
          },
          {
            id: "growth-activation",
            label: "Growth & Activation",
            content: (
              <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
                <Window title={`MEMBER_GROWTH (${seriesTitle})`}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="font-term text-lg">
                      &gt;{" "}
                      {growthMode === "signups" ? (
                        <>
                          <strong className="text-title">{growth.series.reduce((a, b) => a + b.signups, 0)}</strong> new
                          accounts ({data.granularity})
                        </>
                      ) : (
                        <>
                          <strong className="text-title">{growth.totalMembers}</strong> total ({growth.verifiedMembers}{" "}
                          verified)
                        </>
                      )}
                    </p>
                    <div className="flex gap-1" role="group" aria-label="Growth metric">
                      <button
                        type="button"
                        onClick={() => setGrowthMode("signups")}
                        className={growthMode === "signups" ? "btn !py-1 !text-[9px]" : "chip"}
                      >
                        NEW SIGNUPS
                      </button>
                      <button
                        type="button"
                        onClick={() => setGrowthMode("cumulative")}
                        className={growthMode === "cumulative" ? "btn !py-1 !text-[9px]" : "chip"}
                      >
                        TOTAL
                      </button>
                    </div>
                  </div>
                  <div className="flex h-36 items-end gap-[3px] border-b-2 border-line/35 pt-4" role="list">
                    {growth.series.map((w) => {
                      const val = growthMode === "signups" ? w.signups : w.cumulative;
                      const h = val ? Math.max(6, Math.round((val / maxGrowth) * 100)) : 2;
                      return (
                        <div key={w.key} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                          <span
                            tabIndex={0}
                            aria-label={`${w.label}: ${val}`}
                            className="block w-full max-w-6 rounded-t-[3px] bg-acm transition-all"
                            style={{ height: `${h}%`, opacity: val ? 1 : 0.18 }}
                          />
                          <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border-2 border-line bg-panel px-2 py-1 text-xs shadow-[2px_2px_0_0_var(--color-shadow)] group-focus-within:block group-hover:block">
                            <strong className="font-pixel text-[9px] text-title">{val}</strong> · {w.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-1 flex gap-[3px] font-term text-xs text-ink/70" aria-hidden>
                    {growth.series.map((w, i) => (
                      <span key={w.key} className="min-w-0 flex-1 truncate text-center">
                        {i % labelEvery === 0 ? w.shortLabel : ""}
                      </span>
                    ))}
                  </div>
                </Window>

                <Window title="ACTIVATION_FUNNEL">
                  <div className="space-y-4">
                    <DonutChart
                      title="MEMBER STATUS BREAKDOWN"
                      centerValue={growth.totalMembers}
                      centerLabel="MEMBERS"
                      slices={[
                        { label: "Active (30d)", value: active30Verified, color: "#3ddc5f" },
                        { label: "Verified · Dormant", value: dormantVerified, color: "#0085ca" },
                        { label: "Unverified CF", value: unverifiedMembers, color: "#f2b134" },
                      ]}
                    />
                    <ul className="space-y-2">
                      {growth.funnel.map((step) => (
                        <li key={step.id} className="space-y-1">
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="font-semibold text-title">{step.label}</span>
                            <span className="font-term text-sm text-ink/80">
                              <strong>{step.count}</strong> ({step.pctOfTotal}%)
                            </span>
                          </div>
                          <div className="h-2.5 w-full border border-line/40 bg-surface">
                            <div
                              className="h-full bg-acm transition-all"
                              style={{ width: `${step.count ? Math.max(3, step.pctOfTotal) : 0}%` }}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Window>
              </div>
            ),
          },
          {
            id: "cohorts",
            label: "Batches & Member Types",
            content: (
              <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
                <Window title="BY_BATCH (INTAKE YEAR)">
                  {growth.byBatch.length === 0 ? (
                    <p className="font-term text-xl text-ink/70">&gt; no members yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b-2 border-line font-pixel text-[8px] text-ink/70">
                            <th className="py-1.5 pr-3">BATCH</th>
                            <th className="py-1.5 pr-3 text-right">MEMBERS</th>
                            <th className="py-1.5 pr-3 text-right">VERIFIED</th>
                            <th className="py-1.5 text-right">ACTIVE 30D</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line/20 font-term text-base">
                          {growth.byBatch.map((b) => (
                            <tr key={b.label}>
                              <td className="py-1.5 pr-3 font-sans text-sm font-semibold text-title">{b.label}</td>
                              <td className="py-1.5 pr-3 text-right">{b.total}</td>
                              <td className="py-1.5 pr-3 text-right">{b.verified}</td>
                              <td className="py-1.5 text-right">
                                {b.active30d} <span className="text-xs text-ink/65">({b.activePct}%)</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Window>

                <Window title="BY_MEMBER_TYPE">
                  <DonutChart
                    title="MEMBER TYPE DISTRIBUTION"
                    centerValue={growth.totalMembers}
                    centerLabel="TOTAL"
                    slices={growth.byKind.map((k, idx) => ({
                      label: k.label,
                      value: k.total,
                      color: COHORT_COLORS[idx % COHORT_COLORS.length],
                    }))}
                  />
                </Window>
              </div>
            ),
          },
        ]}
      />

      {/* Deck 2: Activity & Competitive Skill */}
      <SlidingCardDeck
        kicker="2 · ACTIVITY & COMPETITIVE SKILL"
        slides={[
          {
            id: "pulse",
            label: "Activity Pulse",
            content: (
              <Window title={`ACTIVITY_PULSE (${seriesTitle})`}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-term text-lg">
                    &gt; latest:{" "}
                    <strong className="text-title">{latestBucket ? pulseVal(latestBucket) : 0}</strong>{" "}
                    {pulseMode === "active"
                      ? "active solvers"
                      : pulseMode === "solves"
                        ? "accepted solves"
                        : pulseMode === "contests"
                          ? "rated contestants"
                          : "median problem rating"}
                    {latestBucket && prevBucket && (
                      <span className={pulseDiff >= 0 ? " text-acm" : " text-signal"}>
                        {" "}
                        ({signed(pulseDiff)} vs prev)
                      </span>
                    )}
                  </p>
                  <div className="flex flex-wrap gap-1" role="group" aria-label="Pulse metric">
                    {(
                      [
                        ["active", "ACTIVE"],
                        ["solves", "SOLVES"],
                        ["contests", "CONTESTS"],
                        ["difficulty", "DIFFICULTY"],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setPulseMode(k)}
                        className={pulseMode === k ? "btn !py-1 !text-[9px]" : "chip"}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex h-40 items-end gap-[3px] border-b-2 border-line/35 pt-4" role="list">
                  {retention.series.map((w) => {
                    const val = pulseVal(w);
                    const h = val ? Math.max(6, Math.round((val / maxPulse) * 100)) : 2;
                    return (
                      <div key={w.key} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                        <span
                          tabIndex={0}
                          aria-label={`${w.label}: ${val}`}
                          className={`block w-full max-w-6 rounded-t-[3px] transition-all ${
                            pulseMode === "solves"
                              ? "bg-phosphor"
                              : pulseMode === "contests"
                                ? "bg-amber"
                                : pulseMode === "difficulty"
                                  ? "bg-grape"
                                  : "bg-acm"
                          }`}
                          style={{ height: `${h}%`, opacity: val ? 1 : 0.16 }}
                        />
                        <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border-2 border-line bg-panel px-2 py-1 text-xs shadow-[2px_2px_0_0_var(--color-shadow)] group-focus-within:block group-hover:block">
                          <strong className="font-pixel text-[9px] text-title">{val}</strong> · {w.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1 flex gap-[3px] font-term text-xs text-ink/70" aria-hidden>
                  {retention.series.map((w, i) => (
                    <span key={w.key} className="min-w-0 flex-1 truncate text-center">
                      {i % labelEvery === 0 ? w.shortLabel : ""}
                    </span>
                  ))}
                </div>
              </Window>
            ),
          },
          {
            id: "rating-spread",
            label: "Rating Spread",
            content: (
              <Window title="PSUT_RATING_SPREAD">
                {skill.bands.length === 0 ? (
                  <p className="font-term text-xl text-ink/70">&gt; no rated members yet.</p>
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-3">
                      <p className="font-term text-lg">
                        &gt; <strong className="text-title">{skill.ratedCount}</strong> rated · median{" "}
                        <strong>{skill.medianRating}</strong> · avg <strong>{skill.avgRating}</strong>
                      </p>
                      <div className="flex h-36 items-end gap-[3px] border-b-2 border-line/35 pt-4" role="list">
                        {skill.bands.map((b) => {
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
                      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink/75">
                        {RANKS.slice(0, 7).map((k) => (
                          <li key={k.name} className="flex items-center gap-1">
                            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: k.color }} />
                            {k.name}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <DonutChart
                      title="MEMBERS BY RANK TIER"
                      centerValue={skill.ratedCount}
                      centerLabel="RATED"
                      slices={ratingTierCounts}
                    />
                  </div>
                )}
              </Window>
            ),
          },
          {
            id: "contest-momentum",
            label: "Contest Momentum",
            content: (
              <Window title={`CONTEST_MOMENTUM (${rangeTitle})`}>
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="grid grid-cols-2 gap-3 content-start">
                    <div className="border-2 border-line/30 bg-surface p-3">
                      <span className="block font-pixel text-[7px] text-ink/70">CONTESTANTS</span>
                      <span className="mt-1 block font-pixel text-lg text-title">{skill.momentum.participants}</span>
                      <span className="font-term text-base text-ink/75">{skill.momentum.entries} rated entries</span>
                    </div>
                    <div className="border-2 border-line/30 bg-surface p-3">
                      <span className="block font-pixel text-[7px] text-ink/70">NET RATING CHANGE</span>
                      <span className={`mt-1 block font-pixel text-lg ${skill.momentum.netDelta >= 0 ? "text-acm" : "text-signal"}`}>
                        {signed(skill.momentum.netDelta)}
                      </span>
                      <span className="font-term text-base text-ink/75">avg {signed(skill.momentum.avgDelta)} / entry</span>
                    </div>
                  </div>
                  <DonutChart
                    title="CONTEST ENTRY OUTCOMES"
                    centerValue={`${skill.momentum.gainersPct}%`}
                    centerLabel="GAINED"
                    slices={[
                      { label: "Gained rating", value: gainedEntries, color: "#3ddc5f" },
                      { label: "Lost / unchanged", value: otherEntries, color: "#d7263d" },
                    ]}
                    emptyText="No rated contest entries in this period."
                  />
                </div>
              </Window>
            ),
          },
        ]}
      />

      {/* Deck 3: Notifications, Feature Adoption & Club Programs */}
      <SlidingCardDeck
        kicker="3 · NOTIFICATIONS, ADOPTION & PROGRAMS"
        slides={[
          {
            id: "notifications",
            label: "Notifications & Discord",
            content: (
              <Window title={`NOTIFICATIONS_&_DISCORD_IMPACT (${rangeTitle})`}>
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="border-2 border-line/30 bg-surface p-2.5">
                        <span className="block font-pixel text-[7px] text-ink/70">SENT</span>
                        <span className="mt-1 block font-pixel text-base text-title">{notif.sent}</span>
                      </div>
                      <div className="border-2 border-line/30 bg-surface p-2.5">
                        <span className="block font-pixel text-[7px] text-ink/70">READ</span>
                        <span className="mt-1 block font-pixel text-base text-title">{notif.readRatePct}%</span>
                      </div>
                      <div className="border-2 border-line/30 bg-surface p-2.5">
                        <span className="block font-pixel text-[7px] text-ink/70">CLICKED</span>
                        <span className="mt-1 block font-pixel text-base text-acm">{notif.clickRatePct}%</span>
                      </div>
                    </div>
                    <div className="border-2 border-line/30 bg-surface p-3">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="font-semibold text-title">In-app funnel (read vs clicked)</span>
                        <span className="font-term text-sm text-ink/80">
                          {notif.clickedUsers}/{notif.notifiedUsers} users clicked
                        </span>
                      </div>
                      <div className="mt-1.5 h-3.5 w-full overflow-hidden border border-line/40 bg-panel">
                        <div className="relative h-full w-full">
                          <div
                            className="absolute inset-y-0 left-0 bg-sky transition-all"
                            style={{ width: `${notif.read ? Math.max(2, notif.readRatePct) : 0}%` }}
                          />
                          <div
                            className="absolute inset-y-0 left-0 bg-acm transition-all"
                            style={{ width: `${notif.clicked ? Math.max(2, notif.clickRatePct) : 0}%` }}
                          />
                        </div>
                      </div>
                      <p className="mt-1.5 text-xs text-ink/70">
                        {notif.nudgeClicks} nudge clicks by {notif.nudgeClickUsers} member
                        {notif.nudgeClickUsers === 1 ? "" : "s"}.
                      </p>
                    </div>
                  </div>

                  <DonutChart
                    title="WHERE MEMBERS LINKED DISCORD"
                    centerLabel="LINKS"
                    slices={[
                      { label: "/welcome Wizard", value: notif.linkedFromOnboarding, color: "#3ddc5f" },
                      { label: "Nudges / Bell / Inbox / Email", value: notif.linkedFromNotif, color: "#0085ca" },
                      { label: "/me Settings", value: notif.linkedFromMe, color: "#f2b134" },
                      { label: "Discord /link Bot", value: notif.linkedFromBot, color: "#5865f2" },
                    ]}
                    emptyText="No Discord links recorded in this period."
                  />
                </div>
              </Window>
            ),
          },
          {
            id: "adoption",
            label: "Feature Adoption",
            content: (
              <Window title={`FEATURE_ADOPTION (${rangeTitle})`}>
                <p className="mb-3 font-term text-lg text-ink/80">
                  &gt; distinct members / visitors using each feature
                </p>
                <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                  {adoption.engagement.map((e) => {
                    const barPct = Math.round((e.active / maxEng) * 100);
                    return (
                      <li key={e.label} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-sm">
                          <span className="font-semibold text-title">{e.label}</span>
                          <span className="font-term text-base text-ink/80">
                            <strong className="text-title">{e.active}</strong> · {e.events} {e.unit}
                          </span>
                        </div>
                        <div className="h-3 w-full border border-line/40 bg-surface">
                          <div
                            className="h-full transition-all"
                            style={{ width: `${e.active ? Math.max(3, barPct) : 0}%`, backgroundColor: e.color }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Window>
            ),
          },
          {
            id: "programs",
            label: "Club Programs",
            content: (
              <Window title={`CLUB_PROGRAMS (${rangeTitle})`}>
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="space-y-3">
                    <div className="border-2 border-line/30 bg-surface p-3">
                      <div className="font-pixel text-[8px] text-title">TRAINING · {data.semesterName.toUpperCase()}</div>
                      <p className="mt-1 font-term text-lg">
                        <strong>{adoption.programs.trainingEnrolled}</strong> enrolled ·{" "}
                        <strong>{adoption.programs.trainingLecturesDone}</strong> lectures done ·{" "}
                        <strong>{adoption.programs.trainingProblemChecks}</strong> checks
                      </p>
                    </div>
                    <div className="border-2 border-line/30 bg-surface p-3">
                      <div className="font-pixel text-[8px] text-title">COACHING</div>
                      <p className="mt-1 font-term text-lg">
                        <strong>{adoption.programs.coachingActivePairs}</strong> active pairs ·{" "}
                        <strong>{adoption.programs.coachingPoolWaiting}</strong> waiting ·{" "}
                        <strong>{adoption.programs.coachingSessions}</strong> sessions
                      </p>
                    </div>
                    <div className="border-2 border-line/30 bg-surface p-3">
                      <div className="font-pixel text-[8px] text-title">BADGES &amp; BROADCASTS</div>
                      <p className="mt-1 font-term text-lg">
                        <strong>{adoption.programs.badgesEarned}</strong> badges ·{" "}
                        <strong>{adoption.programs.broadcastBatches}</strong> broadcasts ({adoption.programs.notificationDeliveries} sent)
                      </p>
                    </div>
                  </div>
                  <DonutChart
                    title="DISCORD COVERAGE ACROSS MEMBERS"
                    centerValue={`${adoption.programs.discordLinkPct}%`}
                    centerLabel="LINKED"
                    slices={[
                      { label: "Discord Linked", value: adoption.programs.discordLinked, color: "#5865f2" },
                      {
                        label: "Not Linked Yet",
                        value: Math.max(0, growth.totalMembers - adoption.programs.discordLinked),
                        color: "#94a3b8",
                      },
                    ]}
                  />
                </div>
              </Window>
            ),
          },
        ]}
      />
    </div>
  );
}
