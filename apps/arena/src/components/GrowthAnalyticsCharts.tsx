"use client";

import { useState } from "react";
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

function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

/**
 * Interactive platform & growth analytics dashboard for /admin?section=overview&tab=growth:
 * 1) Growth & acquisition (adaptive signups/cumulative, activation funnel, batch & type cohorts)
 * 2) Retention & stickiness (DAU/WAU/MAU, WoW retention, dormant count, adaptive pulse)
 * 3) Club skill & competitive impact (rating spread, contest momentum, difficulty)
 * 4) Full platform adoption (12 features + Training, Coaching, Comms, Badges)
 */
export function GrowthAnalyticsCharts({ data }: { data: PlatformAnalytics }) {
  const [growthMode, setGrowthMode] = useState<"signups" | "cumulative">("signups");
  const [pulseMode, setPulseMode] = useState<"active" | "solves" | "contests" | "difficulty">("active");

  const { growth, retention, skill, adoption, notifications: notif } = data;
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
              <span className={growth.growthDeltaPct >= 0 ? " text-acm-dark" : " text-signal"}>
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
          <span className={`mt-1 block font-pixel text-xl ${skill.momentum.netDelta >= 0 ? "text-acm-dark" : "text-signal"}`}>
            {signed(skill.momentum.netDelta)}
          </span>
          <span className="block font-term text-base leading-tight text-ink/80">
            {skill.momentum.gainersPct}% gained · {skill.momentum.participants} contestants
          </span>
        </li>
      </ul>

      {/* Pillar 1: Growth & Acquisition */}
      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Window title={`MEMBER_GROWTH (${seriesTitle})`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="font-term text-lg">
              &gt;{" "}
              {growthMode === "signups" ? (
                <>
                  <strong className="text-title">{growth.series.reduce((a, b) => a + b.signups, 0)}</strong> new accounts ({data.granularity})
                </>
              ) : (
                <>
                  <strong className="text-title">{growth.totalMembers}</strong> total members ({growth.verifiedMembers} verified)
                </>
              )}
            </p>
            <div className="flex gap-1" role="group" aria-label="Growth metric">
              <button type="button" onClick={() => setGrowthMode("signups")} className={growthMode === "signups" ? "btn !py-1 !text-[9px]" : "chip"}>
                NEW SIGNUPS
              </button>
              <button type="button" onClick={() => setGrowthMode("cumulative")} className={growthMode === "cumulative" ? "btn !py-1 !text-[9px]" : "chip"}>
                TOTAL
              </button>
            </div>
          </div>

          <div className="flex h-36 items-end gap-1 border-b-2 border-ink/35 pt-4" role="list" aria-label="Member growth over selected period">
            {growth.series.map((w) => {
              const val = growthMode === "signups" ? w.signups : w.cumulative;
              const h = val ? Math.max(6, Math.round((val / maxGrowth) * 100)) : 2;
              return (
                <div key={w.key} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                  {growth.series.length <= 15 && <span className="mb-1 font-term text-xs leading-none text-ink/75">{val || ""}</span>}
                  <span
                    tabIndex={0}
                    aria-label={`${w.label}: ${w.signups} signups, ${w.cumulative} total`}
                    className="block w-full max-w-9 rounded-t-[3px] border border-line/50 transition-all group-hover:brightness-95"
                    style={{
                      height: `${h}%`,
                      opacity: val ? 1 : 0.18,
                      backgroundColor: growthMode === "signups" ? "var(--color-sky)" : "var(--color-navy)",
                    }}
                  />
                  <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border-2 border-line bg-panel px-2 py-1 text-xs shadow-[2px_2px_0_0_var(--color-shadow)] group-focus-within:block group-hover:block">
                    <div className="font-semibold text-title">{w.label}</div>
                    <div className="font-term text-sm">
                      +{w.signups} joined · {w.cumulative} total
                    </div>
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-1 font-term text-xs text-ink/70" aria-hidden>
            {growth.series.map((w, i) => (
              <span key={w.key} className="min-w-0 flex-1 truncate text-center">
                {i % labelEvery === 0 ? w.shortLabel : ""}
              </span>
            ))}
          </div>
        </Window>

        <Window title="ACTIVATION_FUNNEL">
          <p className="mb-3 font-term text-lg text-ink/80">&gt; where new members activate or drop off</p>
          <ul className="space-y-2.5">
            {growth.funnel.map((step, i) => (
              <li key={step.id} className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-semibold">
                    {i + 1}. {step.label}
                  </span>
                  <span className="font-term text-base text-ink/80">
                    <strong className="text-title">{step.count}</strong> ({step.pctOfTotal}% of all
                    {step.conversionFromPrev !== null ? ` · ${step.conversionFromPrev}% from prev` : ""})
                  </span>
                </div>
                <div className="h-3.5 w-full border border-line/50 bg-surface">
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${step.count ? Math.max(4, step.pctOfTotal) : 0}%`,
                      backgroundColor: i === 0 ? "var(--color-navy)" : i === growth.funnel.length - 1 ? "var(--color-phosphor)" : "var(--color-acm)",
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </Window>
      </div>

      {/* Pillar 2: Adaptive Activity Pulse + Retention Breakdown */}
      <Window title={`ACTIVITY_PULSE (${seriesTitle})`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="font-term text-lg">
            &gt; latest ({latestBucket?.label ?? "—"}):{" "}
            <strong className="text-title">
              {pulseMode === "active"
                ? `${latestBucket?.active ?? 0} active members`
                : pulseMode === "solves"
                  ? `${latestBucket?.solves ?? 0} solves`
                  : pulseMode === "contests"
                    ? `${latestBucket?.contestants ?? 0} contestants (${latestBucket?.contestEntries ?? 0} entries)`
                    : latestBucket?.medianDifficulty
                      ? `${latestBucket.medianDifficulty} median problem rating`
                      : "no rated solves"}
            </strong>{" "}
            {prevBucket && pulseMode !== "difficulty" && (
              <span className={pulseDiff >= 0 ? "text-acm-dark" : "text-signal"}>({signed(pulseDiff)} vs prev)</span>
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
            ).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setPulseMode(id)} className={pulseMode === id ? "btn !py-1 !text-[9px]" : "chip"}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex h-36 items-end gap-1 border-b-2 border-ink/35 pt-4" role="list" aria-label="Club activity over selected period">
          {retention.series.map((w) => {
            const val = pulseVal(w);
            const h = val ? Math.max(6, Math.round((val / maxPulse) * 100)) : 2;
            const color =
              pulseMode === "active"
                ? "var(--color-acm)"
                : pulseMode === "solves"
                  ? "var(--color-phosphor)"
                  : pulseMode === "contests"
                    ? "var(--color-amber)"
                    : "var(--color-grape)";
            return (
              <div key={w.key} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                {retention.series.length <= 15 && <span className="mb-1 font-term text-xs leading-none text-ink/75">{val || ""}</span>}
                <span
                  tabIndex={0}
                  aria-label={`${w.label}: ${w.active} active, ${w.solves} solves, ${w.contestants} contestants`}
                  className="block w-full max-w-9 rounded-t-[3px] border border-line/50 transition-all group-hover:brightness-95"
                  style={{ height: `${h}%`, opacity: val ? 1 : 0.18, backgroundColor: color }}
                />
                <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border-2 border-line bg-panel px-2 py-1 text-xs shadow-[2px_2px_0_0_var(--color-shadow)] group-focus-within:block group-hover:block">
                  <div className="font-semibold text-title">{w.label}</div>
                  <div className="font-term text-sm">
                    {w.active} active · {w.solves} solves · {w.contestants} contestants
                    {w.medianDifficulty ? ` · med ${w.medianDifficulty}` : ""}
                  </div>
                </span>
              </div>
            );
          })}
        </div>
        <div className="mt-1.5 flex gap-1 font-term text-xs text-ink/70" aria-hidden>
          {retention.series.map((w, i) => (
            <span key={w.key} className="min-w-0 flex-1 truncate text-center">
              {i % labelEvery === 0 ? w.shortLabel : ""}
            </span>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t-2 border-ink/15 pt-4 sm:grid-cols-4">
          <div className="border-2 border-line bg-surface p-2.5">
            <span className="block font-pixel text-[7px] text-ink/70">DAU / MAU</span>
            <span className="mt-0.5 block font-pixel text-base text-title">{retention.stickinessDauMau}%</span>
            <span className="font-term text-sm text-ink/75">daily stickiness</span>
          </div>
          <div className="border-2 border-line bg-surface p-2.5">
            <span className="block font-pixel text-[7px] text-ink/70">30D ACTIVE RATE</span>
            <span className="mt-0.5 block font-pixel text-base text-title">{retention.activeRate30d}%</span>
            <span className="font-term text-sm text-ink/75">of verified members</span>
          </div>
          <div className="border-2 border-line bg-surface p-2.5">
            <span className="block font-pixel text-[7px] text-ink/70">DORMANT (30D+)</span>
            <span className="mt-0.5 block font-pixel text-base text-signal">{retention.dormant30d}</span>
            <span className="font-term text-sm text-ink/75">verified, no recent solve</span>
          </div>
          <div className="border-2 border-line bg-surface p-2.5">
            <span className="block font-pixel text-[7px] text-ink/70">QUIET THIS WEEK</span>
            <span className="mt-0.5 block font-pixel text-base text-title">{retention.wow.churnedFromPrev}</span>
            <span className="font-term text-sm text-ink/75">active last wk, not this wk</span>
          </div>
        </div>
      </Window>

      {/* Pillar 3: Club Skill & Competitive Impact */}
      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Window title="PSUT_RATING_SPREAD">
          {skill.bands.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no rated members yet.</p>
          ) : (
            <div className="space-y-3">
              <p className="font-term text-lg">
                &gt; <strong className="text-title">{skill.ratedCount}</strong> rated · median <strong>{skill.medianRating}</strong> · avg{" "}
                <strong>{skill.avgRating}</strong>
              </p>
              <div className="flex h-36 items-end gap-[3px] border-b-2 border-ink/35 pt-4" role="list" aria-label="PSUT members by Codeforces rating band">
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
              <div className="flex gap-[3px] font-term text-xs text-ink/70" aria-hidden>
                {skill.bands.map((b, i) => (
                  <span key={b.band} className="min-w-0 flex-1 truncate text-center">
                    {i % (skill.bands.length > 10 ? 3 : 2) === 0 ? b.band : ""}
                  </span>
                ))}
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
          )}
        </Window>

        <Window title={`CONTEST_MOMENTUM (${rangeTitle})`}>
          <p className="mb-3 font-term text-lg text-ink/80">&gt; rated Codeforces performance across PSUT members</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="border-2 border-line bg-surface p-3">
              <span className="block font-pixel text-[7px] text-ink/70">CONTESTANTS</span>
              <span className="mt-1 block font-pixel text-lg text-title">{skill.momentum.participants}</span>
              <span className="font-term text-base text-ink/75">{skill.momentum.entries} rated entries</span>
            </div>
            <div className="border-2 border-line bg-surface p-3">
              <span className="block font-pixel text-[7px] text-ink/70">NET RATING CHANGE</span>
              <span className={`mt-1 block font-pixel text-lg ${skill.momentum.netDelta >= 0 ? "text-acm-dark" : "text-signal"}`}>
                {signed(skill.momentum.netDelta)}
              </span>
              <span className="font-term text-base text-ink/75">avg {signed(skill.momentum.avgDelta)} / entry</span>
            </div>
            <div className="col-span-2 border-2 border-line bg-surface p-3">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-semibold">Positive rating entries</span>
                <span className="font-term text-base text-title">
                  <strong>{skill.momentum.gainersPct}%</strong> gained rating
                </span>
              </div>
              <div className="mt-1.5 h-3.5 w-full border border-line/50 bg-panel">
                <div
                  className="h-full bg-phosphor transition-all"
                  style={{ width: `${skill.momentum.entries ? Math.max(4, skill.momentum.gainersPct) : 0}%` }}
                />
              </div>
            </div>
          </div>
        </Window>
      </div>

      {/* Pillar 4: Full Platform Adoption & Structured Programs */}
      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Window title={`FEATURE_ADOPTION (${rangeTitle})`}>
          <p className="mb-3 font-term text-lg text-ink/80">&gt; distinct members / visitors using each feature</p>
          <ul className="space-y-2">
            {adoption.engagement.map((e) => {
              const barPct = Math.round((e.active / maxEng) * 100);
              return (
                <li key={e.label} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-semibold">{e.label}</span>
                    <span className="font-term text-base text-ink/80">
                      <strong className="text-title">{e.active}</strong> active · {e.events} {e.unit}
                    </span>
                  </div>
                  <div className="h-3 w-full border border-line/50 bg-surface">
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

        <Window title={`CLUB_PROGRAMS (${rangeTitle})`}>
          <div className="space-y-3">
            <div className="border-2 border-line bg-surface p-3">
              <div className="font-pixel text-[8px] text-title">TRAINING · {data.semesterName.toUpperCase()}</div>
              <p className="mt-1 font-term text-lg">
                <strong>{adoption.programs.trainingEnrolled}</strong> enrolled ·{" "}
                <strong>{adoption.programs.trainingLecturesDone}</strong> lectures completed ·{" "}
                <strong>{adoption.programs.trainingProblemChecks}</strong> sheet checks
              </p>
            </div>
            <div className="border-2 border-line bg-surface p-3">
              <div className="font-pixel text-[8px] text-title">COACHING</div>
              <p className="mt-1 font-term text-lg">
                <strong>{adoption.programs.coachingActivePairs}</strong> active pairs ·{" "}
                <strong>{adoption.programs.coachingPoolWaiting}</strong> in waiting pool ·{" "}
                <strong>{adoption.programs.coachingSessions}</strong> sessions
              </p>
            </div>
            <div className="border-2 border-line bg-surface p-3">
              <div className="font-pixel text-[8px] text-title">DISCORD & NOTIFICATIONS</div>
              <p className="mt-1 font-term text-lg">
                <strong>{adoption.programs.discordLinked}</strong> Discord linked ({adoption.programs.discordLinkPct}%) ·{" "}
                <strong>{adoption.programs.broadcastBatches}</strong> broadcasts ({adoption.programs.notificationDeliveries} deliveries)
              </p>
            </div>
            <div className="border-2 border-line bg-surface p-3">
              <div className="font-pixel text-[8px] text-title">BADGES UNLOCKED</div>
              <p className="mt-1 font-term text-lg">
                <strong>{adoption.programs.badgesEarned}</strong> badges earned in {rangeTitle.toLowerCase()}
              </p>
            </div>
          </div>
        </Window>
      </div>

      {/* Pillar 5: Notification Click Rates & Discord Adoption Impact */}
      <Window title={`NOTIFICATIONS_&_DISCORD_IMPACT (${rangeTitle})`}>
        <p className="mb-3 font-term text-lg text-ink/80">
          &gt; how well alerts get read, clicked, and convert members into Discord DMs or better notification settings
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="border-2 border-line bg-surface p-3">
            <span className="block font-pixel text-[7px] text-ink/70">NOTIFICATION READ RATE</span>
            <span className="mt-1 block font-pixel text-lg text-title">{notif.readRatePct}%</span>
            <span className="font-term text-base text-ink/75">
              {notif.read} / {notif.sent} read · {notif.notifiedUsers} members
            </span>
          </div>

          <div className="border-2 border-line bg-surface p-3">
            <span className="block font-pixel text-[7px] text-ink/70">LINK CLICK RATE (CTR)</span>
            <span className="mt-1 block font-pixel text-lg text-acm-dark">{notif.clickRatePct}%</span>
            <span className="font-term text-base text-ink/75">
              {notif.clicked} clicks · {notif.clickedUsers} distinct members
            </span>
          </div>

          <div className="border-2 border-line bg-surface p-3">
            <span className="block font-pixel text-[7px] text-ink/70">PROMPT → DISCORD LINK</span>
            <span className="mt-1 block font-pixel text-lg text-acm-dark">
              {notif.nudgeConversionPct !== null ? `${notif.nudgeConversionPct}%` : "—"}
            </span>
            <span className="font-term text-base text-ink/75">
              {notif.linkedFromNotif} linked from {notif.nudgeClickUsers} clicker{notif.nudgeClickUsers === 1 ? "" : "s"} · {notif.prefsFromNotif} adjusted prefs
            </span>
          </div>

          <div className="border-2 border-line bg-surface p-3">
            <span className="block font-pixel text-[7px] text-ink/70">DISCORD ADOPTION</span>
            <span className="mt-1 block font-pixel text-lg text-title">{adoption.programs.discordLinkPct}%</span>
            <span className="font-term text-base text-ink/75">
              {adoption.programs.discordLinked} / {growth.totalMembers} linked
            </span>
          </div>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div className="border-2 border-line bg-surface p-3">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-semibold">In-app funnel (read vs clicked)</span>
              <span className="font-term text-base text-title">
                <strong>{notif.readRatePct}%</strong> read · <strong>{notif.clickRatePct}%</strong> clicked
              </span>
            </div>
            <div className="mt-1.5 h-3.5 w-full overflow-hidden border border-line/50 bg-panel">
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
              Dark blue = clicked a notification link · Light blue = marked read.
            </p>
          </div>

          <div className="border-2 border-line bg-surface p-3">
            <div className="font-pixel text-[8px] text-title">WHERE MEMBERS LINKED DISCORD ({rangeTitle})</div>
            <p className="mt-1.5 font-term text-lg">
              <strong>{notif.linkedFromNotif}</strong> via nudges / bell / inbox / email ·{" "}
              <strong>{notif.linkedFromMe}</strong> via /me ·{" "}
              <strong>{notif.linkedFromBot}</strong> via Discord /link
            </p>
            <p className="mt-0.5 text-xs text-ink/70">
              {notif.nudgeClicks} total nudge clicks by {notif.nudgeClickUsers} member{notif.nudgeClickUsers === 1 ? "" : "s"} in this period.
            </p>
          </div>
        </div>
      </Window>

      {/* Cohort Breakdown: Batch & Member Type */}
      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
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
                <tbody className="divide-y divide-ink/15 font-term text-base">
                  {growth.byBatch.map((b) => (
                    <tr key={b.label}>
                      <td className="py-1.5 pr-3 font-sans text-sm font-semibold">{b.label}</td>
                      <td className="py-1.5 pr-3 text-right">{b.total}</td>
                      <td className="py-1.5 pr-3 text-right">{b.verified}</td>
                      <td className="py-1.5 text-right">
                        <strong className="text-title">{b.active30d}</strong> ({b.activePct}%)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Window>

        <Window title="BY_MEMBER_TYPE">
          {growth.byKind.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no members yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b-2 border-line font-pixel text-[8px] text-ink/70">
                    <th className="py-1.5 pr-3">TYPE</th>
                    <th className="py-1.5 pr-3 text-right">MEMBERS</th>
                    <th className="py-1.5 text-right">ACTIVE 30D</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink/15 font-term text-base">
                  {growth.byKind.map((k) => (
                    <tr key={k.slug}>
                      <td className="py-1.5 pr-3 font-sans text-sm font-semibold">{k.label}</td>
                      <td className="py-1.5 pr-3 text-right">{k.total}</td>
                      <td className="py-1.5 text-right">
                        <strong className="text-title">{k.active30d}</strong> ({k.activePct}%)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Window>
      </div>
    </div>
  );
}
