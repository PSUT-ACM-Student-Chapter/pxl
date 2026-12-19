import Link from "next/link";
import { DonutChart } from "@/components/AnalyticsVisuals";
import { dayMonthFmt } from "@/components/format";
import { Window } from "@/components/Window";
import type { SingleTeamAnalysis } from "@/lib/team-analytics";
import { formatRatingDelta } from "@/lib/team-rules";

const BUCKET_COLORS = ["#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#64748b"];

function balanceTone(label: SingleTeamAnalysis["strength"]["balanceLabel"]): string {
  if (label === "Balanced") return "bg-phosphor text-console";
  if (label === "Moderate gap") return "bg-amber text-console";
  if (label === "Wide gap") return "bg-signal text-white";
  return "bg-panel text-ink";
}

function momentumTone(m: SingleTeamAnalysis["velocity"]["momentum"]): string {
  if (m === "Rising") return "bg-phosphor text-console";
  if (m === "Steady") return "bg-sky text-ink";
  if (m === "Cooling") return "bg-amber text-console";
  return "bg-panel text-ink";
}

function heatmapCellClass(level: 0 | 1 | 2 | 3): string {
  if (level === 0) return "bg-[var(--heat-0)] border-line/20";
  if (level === 1) return "bg-[var(--heat-1)] border-line/35";
  if (level === 2) return "bg-[var(--heat-2)] border-line/50";
  return "bg-[var(--heat-4)] border-line/70";
}

function icpcStatusTone(status: string): string {
  if (status === "running") return "bg-phosphor text-console";
  if (status === "scheduled") return "bg-amber text-console";
  return "bg-panel text-ink";
}

export function TeamAnalysisPanel({
  slug,
  analysis,
  canOpenCoaching,
}: {
  slug: string;
  analysis: SingleTeamAnalysis;
  canOpenCoaching: boolean;
}) {
  const windowLabel =
    analysis.windowDays === 0 ? "All time" : `Last ${analysis.windowDays} days`;

  const difficultySlices = analysis.solves.difficultyBuckets.map((b, idx) => ({
    label: b.label,
    value: b.count,
    color: BUCKET_COLORS[idx] ?? "#64748b",
  }));

  const maxTagCount = Math.max(...analysis.topics.topTags.map((t) => t.uniqueSolves), 1);
  const maxWeekSolves = Math.max(...analysis.velocity.weeks.map((w) => w.uniqueSolves), 0);
  const hasVelocitySolves = maxWeekSolves > 0;
  const heatmapStart = analysis.heatmap.days[0]?.dayKey ?? "";

  // Organize 91 days into 13 columns of 7 days for the heatmap
  const heatmapWeeks: SingleTeamAnalysis["heatmap"]["days"][] = [];
  for (let i = 0; i < analysis.heatmap.days.length; i += 7) {
    heatmapWeeks.push(analysis.heatmap.days.slice(i, i + 7));
  }

  return (
    <div className="space-y-6">
      {/* Timeframe selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-term text-lg text-ink/80">
          &gt; Team strength, velocity, solve quality, contests, heatmap &amp; member breakdown ({windowLabel.toLowerCase()}).
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: "30", days: 30, label: "30d" },
              { key: "90", days: 90, label: "90d" },
              { key: "all", days: 0, label: "All time" },
            ] as const
          ).map((opt) => {
            const active = analysis.windowDays === opt.days;
            return (
              <Link
                key={opt.key}
                href={`/teams/${slug}?tab=analysis&window=${opt.key}`}
                className={`border-2 border-line px-2.5 py-1 font-pixel text-[8px] ${
                  active ? "bg-acm text-white" : "bg-panel text-ink hover:bg-surface"
                }`}
              >
                {opt.label.toUpperCase()}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Team Strength & Practice Pulse KPI strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-[3px] border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">AVG CF RATING</p>
          <p className="mt-1 font-pixel text-lg text-title">
            {analysis.strength.avgRating ?? "—"}
          </p>
          <p className="mt-1 text-xs text-ink/70">
            {analysis.strength.combinedRating !== null
              ? `Combined ${analysis.strength.combinedRating} · Peak ${analysis.strength.maxRating}`
              : `${analysis.strength.ratedCount}/${analysis.strength.totalMembers} rated`}
          </p>
        </div>

        <div className="border-[3px] border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">TEAM BALANCE</p>
          <div className="mt-1.5 flex items-center gap-2">
            <span
              className={`border-2 border-line px-2 py-0.5 font-pixel text-[9px] ${balanceTone(
                analysis.strength.balanceLabel,
              )}`}
            >
              {analysis.strength.balanceLabel.toUpperCase()}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-ink/70">
            {analysis.strength.ratingSpread !== null
              ? `Spread: ${analysis.strength.ratingSpread} pts (${analysis.strength.minRating}–${analysis.strength.maxRating})`
              : "Need 2+ rated members"}
          </p>
        </div>

        <div className="border-[3px] border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">RATING MOMENTUM</p>
          <p
            className={`mt-1 font-pixel text-lg ${
              analysis.strength.ratingDelta30d === null
                ? "text-title"
                : analysis.strength.ratingDelta30d > 0
                  ? "text-acm-dark"
                  : analysis.strength.ratingDelta30d < 0
                    ? "text-signal"
                    : "text-title"
            }`}
          >
            {formatRatingDelta(analysis.strength.ratingDelta30d)}
          </p>
          <p className="mt-1 text-xs text-ink/70">
            30d net Δ · 90d net Δ: {formatRatingDelta(analysis.strength.ratingDelta90d)}
          </p>
        </div>

        <div className="border-[3px] border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">UNIQUE SOLVES ({windowLabel.toUpperCase()})</p>
          <p className="mt-1 font-pixel text-lg text-title">
            {analysis.solves.uniqueProblems}
          </p>
          <p className="mt-1 text-xs text-ink/70">
            {analysis.solves.totalSolves} total · {analysis.solves.overlapProblems} shared ({analysis.solves.overlapRatePct}%) · {analysis.solves.activeDays} active d
          </p>
        </div>
      </div>

      {/* Practice Quality: Stretch Solves, Solo Ratio & Wrong Tries */}
      <Window title={`PRACTICE & UPSOLVE QUALITY (${windowLabel.toUpperCase()})`}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="border-2 border-line bg-panel/60 p-3">
            <p className="font-pixel text-[7px] text-ink/70">STRETCH SOLVE RATE</p>
            <p className="mt-1 font-mono text-lg font-bold text-title">
              {analysis.quality.stretchRatePct !== null ? `${analysis.quality.stretchRatePct}%` : "—"}
            </p>
            <p className="text-[11px] text-ink/70">
              {analysis.quality.stretchRatedTotal > 0
                ? `${analysis.quality.stretchSolves}/${analysis.quality.stretchRatedTotal} at or above member rating`
                : "No rated solves in window"}
            </p>
          </div>
          <div className="border-2 border-line bg-panel/60 p-3">
            <p className="font-pixel text-[7px] text-ink/70">SOLO VS HINT / EDITORIAL</p>
            <p className="mt-1 font-mono text-lg font-bold text-title">
              {analysis.quality.soloRatePct !== null ? `${analysis.quality.soloRatePct}% solo` : "—"}
            </p>
            <p className="text-[11px] text-ink/70">
              {analysis.quality.soloSolves} solo · {analysis.quality.hintSolves} with hints
            </p>
          </div>
          <div className="border-2 border-line bg-panel/60 p-3">
            <p className="font-pixel text-[7px] text-ink/70">AVG WRONG TRIES</p>
            <p className="mt-1 font-mono text-lg font-bold text-title">
              {analysis.quality.avgWrongBeforeAc !== null ? analysis.quality.avgWrongBeforeAc : "—"}
            </p>
            <p className="text-[11px] text-ink/70">before first accepted submission</p>
          </div>
          <div className="border-2 border-line bg-panel/60 p-3">
            <p className="font-pixel text-[7px] text-ink/70">HARD-FOUGHT SOLVES</p>
            <p className="mt-1 font-mono text-lg font-bold text-title">
              {analysis.quality.struggledSolves}
            </p>
            <p className="text-[11px] text-ink/70">solved after 3+ wrong attempts</p>
          </div>
        </div>
      </Window>

      {/* Weekly Velocity & 90-Day Heatmap */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Window title="WEEKLY SOLVE VELOCITY (LAST 8 WEEKS)">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span
              className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${momentumTone(
                analysis.velocity.momentum,
              )}`}
            >
              {analysis.velocity.momentum.toUpperCase()}
            </span>
            <span className="font-mono text-ink/75">
              Last 4w: <strong className="text-title">{analysis.velocity.recent4w}</strong> vs prev 4w:{" "}
              <strong className="text-title">{analysis.velocity.prev4w}</strong>
            </span>
          </div>
          {!hasVelocitySolves ? (
            <p className="font-term text-base text-ink/75">
              &gt; No Codeforces solves recorded in the last 8 weeks yet.
            </p>
          ) : (
            <>
              <div
                role="img"
                aria-label={`Weekly unique solves over the last 8 weeks: ${analysis.velocity.recent4w} in the last 4 weeks versus ${analysis.velocity.prev4w} in the prior 4 weeks.`}
                className="grid h-36 grid-cols-8 gap-1 border-b-2 border-line/30 pb-2 pt-2 sm:gap-2"
              >
                {analysis.velocity.weeks.map((w) => {
                  const pct =
                    w.uniqueSolves > 0 ? Math.max(10, Math.round((w.uniqueSolves / maxWeekSolves) * 100)) : 4;
                  return (
                    <div key={w.weekKey} className="flex h-full flex-col items-center gap-1">
                      <span className="font-mono text-[10px] font-semibold text-title">
                        {w.uniqueSolves}
                      </span>
                      <div className="flex w-full flex-1 items-end">
                        <div
                          title={`Week of ${w.weekKey}: ${w.uniqueSolves} unique (${w.totalSolves} total)`}
                          className={`w-full border border-line ${w.uniqueSolves > 0 ? "bg-acm" : "bg-surface"}`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-1.5 grid grid-cols-8 gap-1 text-center font-mono text-[8px] text-ink/70 sm:gap-2 sm:text-[9px]">
                {analysis.velocity.weeks.map((w) => (
                  <span key={w.weekKey} className="whitespace-nowrap">
                    {w.label}
                  </span>
                ))}
              </div>
            </>
          )}
        </Window>

        <Window title="90-DAY ACTIVITY HEATMAP & STREAK">
          <div className="mb-3 flex flex-wrap gap-3 font-mono text-xs text-ink/80">
            <span>
              Streak: <strong className="text-title">{analysis.heatmap.currentStreakDays}d</strong>
            </span>
            <span>·</span>
            <span>
              Best 90d: <strong className="text-title">{analysis.heatmap.longestStreak90d}d</strong>
            </span>
            <span>·</span>
            <span>
              Active: <strong className="text-title">{analysis.heatmap.activeDays90d}d</strong> (
              {analysis.heatmap.avgActiveDaysPerWeek}d/wk)
            </span>
          </div>
          <div className="overflow-x-auto pb-1">
            <div
              role="img"
              aria-label={`90-day activity heatmap: ${analysis.heatmap.activeDays90d} active days, current streak ${analysis.heatmap.currentStreakDays} days, longest streak ${analysis.heatmap.longestStreak90d} days.`}
              className="inline-grid grid-flow-col grid-rows-7 gap-1"
            >
              {heatmapWeeks.flatMap((week) =>
                week.map((d) => (
                  <span
                    key={d.dayKey}
                    aria-hidden="true"
                    title={`${d.dayKey}: ${d.count} unique solve${d.count === 1 ? "" : "s"}`}
                    className={`h-3.5 w-3.5 border ${heatmapCellClass(d.level)}`}
                  />
                )),
              )}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-ink/70">
            <span>{heatmapStart ? `${heatmapStart} → Today` : "Last 90 days"}</span>
            <div className="flex items-center gap-1.5">
              <span>Less</span>
              {([0, 1, 2, 3] as const).map((lvl) => (
                <span key={lvl} className={`h-3 w-3 border ${heatmapCellClass(lvl)}`} aria-hidden="true" />
              ))}
              <span>More</span>
            </div>
          </div>
        </Window>
      </div>

      {/* Shared Contests & ICPC Registration Status */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Window title={`SHARED CODEFORCES ROUNDS (${analysis.contests.sharedCfRounds.length})`}>
          {analysis.contests.sharedCfRounds.length === 0 ? (
            <p className="font-term text-base text-ink/75">
              &gt; No rated Codeforces rounds with 2+ teammates together in the last 180 days.
            </p>
          ) : (
            <div className="space-y-2.5">
              {analysis.contests.sharedCfRounds.map((r) => (
                <div key={r.contestId} className="border-2 border-line/40 bg-panel/40 p-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a
                      href={`https://codeforces.com/contest/${r.contestId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-title hover:underline"
                    >
                      {r.contestName} ↗
                    </a>
                    <span className="font-mono text-[11px] text-ink/70">
                      {dayMonthFmt.format(r.at)} · Best #{r.bestRank} · Net{" "}
                      <strong className={r.netDelta > 0 ? "text-acm-dark" : r.netDelta < 0 ? "text-signal" : "text-title"}>
                        {formatRatingDelta(r.netDelta)}
                      </strong>
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {r.participants.map((p) => (
                      <span
                        key={`${r.contestId}-${p.userId}`}
                        className="border border-line/50 bg-surface px-1.5 py-0.5 font-mono text-[10px]"
                      >
                        {p.cfHandle ? `@${p.cfHandle}` : p.name} #{p.rank} ({formatRatingDelta(p.delta)})
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Window>

        <Window title={`ICPC CONTEST SYNC (${analysis.contests.icpcRegistrations.length})`}>
          {analysis.contests.icpcRegistrations.length === 0 ? (
            <p className="font-term text-base text-ink/75">
              &gt; Not registered/synced in any active or recent PSUT ICPC contest yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {analysis.contests.icpcRegistrations.map((reg) => (
                <div
                  key={`${reg.contestSlug}-${reg.icpcTeamName}`}
                  className="flex flex-wrap items-center justify-between gap-2 border-2 border-line/40 bg-panel/40 p-2.5 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        href={`/icpc/${reg.contestSlug}`}
                        className="font-semibold text-title hover:underline"
                      >
                        {reg.contestTitle}
                      </Link>
                      <span
                        className={`border border-line px-1.5 py-px font-pixel text-[7px] ${icpcStatusTone(
                          reg.status,
                        )}`}
                      >
                        {reg.status.toUpperCase()}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-ink/75">
                      Team: {reg.icpcTeamName} · {reg.matchedMembers} matched member
                      {reg.matchedMembers === 1 ? "" : "s"} · {dayMonthFmt.format(reg.startsAt)}
                    </p>
                  </div>
                  <Link href={`/icpc/${reg.contestSlug}`} className="chip !px-2 !py-0.5 !text-[10px]">
                    Contest ▶
                  </Link>
                </div>
              ))}
            </div>
          )}
        </Window>
      </div>

      {/* Coaching & Practice Readiness (members, coaches & managers only) */}
      {analysis.coaching && (
        <Window title="COACHING & PRACTICE READINESS">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="border-2 border-line bg-panel/60 p-3">
                <p className="font-pixel text-[7px] text-ink/70">ASSIGNED COACHES</p>
                <p className="mt-1 text-sm font-semibold text-title">
                  {analysis.coaching.coaches.length > 0
                    ? analysis.coaching.coaches.map((c) => (c.cfHandle ? `@${c.cfHandle}` : c.name)).join(", ")
                    : "None yet"}
                </p>
              </div>
              <div className="border-2 border-line bg-panel/60 p-3">
                <p className="font-pixel text-[7px] text-ink/70">TASK COMPLETION</p>
                <p className="mt-1 font-mono text-base font-bold text-title">
                  {analysis.coaching.completionPct !== null ? `${analysis.coaching.completionPct}%` : "—"}
                </p>
                <p className="text-[11px] text-ink/70">
                  {analysis.coaching.doneTasks}/{analysis.coaching.totalTasks} done
                  {analysis.coaching.overdueTasks > 0 && (
                    <span className="ml-1 font-semibold text-signal">
                      · {analysis.coaching.overdueTasks} overdue
                    </span>
                  )}
                </p>
              </div>
              <div className="border-2 border-line bg-panel/60 p-3">
                <p className="font-pixel text-[7px] text-ink/70">TEAM GOALS</p>
                <p className="mt-1 font-mono text-base font-bold text-title">
                  {analysis.coaching.doneGoals}/{analysis.coaching.totalGoals}
                </p>
                <p className="text-[11px] text-ink/70">completed</p>
              </div>
              <div className="border-2 border-line bg-panel/60 p-3">
                <p className="font-pixel text-[7px] text-ink/70">ACTIVE IDE ROOMS</p>
                <p className="mt-1 font-mono text-base font-bold text-title">
                  {analysis.coaching.activeIdeRooms}
                </p>
                <p className="text-[11px] text-ink/70">shared workspaces</p>
              </div>
            </div>
            {canOpenCoaching && (
              <Link href={`/coach/teams/${slug}`} className="btn !px-3.5 !py-2 !text-[10px]">
                OPEN COACHING ▶
              </Link>
            )}
          </div>
        </Window>
      )}

      {/* Difficulty Distribution & Topic Coverage */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Window title="DIFFICULTY DISTRIBUTION">
          <div className="mb-3 flex flex-wrap gap-3 text-xs font-mono text-ink/80">
            <span>
              Avg problem: <strong className="text-title">{analysis.solves.avgProblemRating ?? "—"}</strong>
            </span>
            <span>·</span>
            <span>
              Hardest solve: <strong className="text-title">{analysis.solves.hardestSolveRating ?? "—"}</strong>
            </span>
            {analysis.solves.lastSolveAt && (
              <>
                <span>·</span>
                <span>
                  Last solve: <strong className="text-title">{dayMonthFmt.format(analysis.solves.lastSolveAt)}</strong>
                </span>
              </>
            )}
          </div>
          <DonutChart
            slices={difficultySlices}
            centerValue={analysis.solves.uniqueProblems}
            centerLabel="UNIQUE"
            emptyText="No Codeforces solves recorded in this window yet."
          />
        </Window>

        <Window title="TOPIC COVERAGE & SPECIALISTS">
          {analysis.topics.topTags.length === 0 ? (
            <p className="font-term text-lg text-ink/75">
              &gt; No tagged solves in this window yet. Link Codeforces handles and solve problems to see topic strengths.
            </p>
          ) : (
            <div className="space-y-2.5">
              {analysis.topics.topTags.map((t) => {
                const pct = Math.round((t.uniqueSolves / maxTagCount) * 100);
                return (
                  <div key={t.tag} className="space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-title">{t.tag}</span>
                      <span className="font-mono text-ink/75">
                        <strong>{t.uniqueSolves}</strong> unique
                        {t.specialistName && (
                          <span className="ml-1.5 text-ink/65">
                            · lead: {t.specialistHandle ? `@${t.specialistHandle}` : t.specialistName} ({t.specialistCount})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="h-2 w-full border border-line/40 bg-panel">
                      <div className="h-full bg-acm" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Weak Core ICPC Topics */}
          <div className="mt-4 border-t-2 border-line/15 pt-3">
            <p className="font-pixel text-[8px] uppercase text-ink/70">
              CORE ICPC TOPICS TO PRACTICE NEXT
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {analysis.topics.weakCoreTopics.map((w) => (
                <span
                  key={w.tag}
                  className={`border border-line px-2 py-0.5 font-mono text-[11px] ${
                    w.uniqueSolves === 0 ? "bg-amber text-console" : "bg-panel text-ink"
                  }`}
                >
                  {w.tag}: <strong>{w.uniqueSolves}</strong>
                </span>
              ))}
            </div>
          </div>
        </Window>
      </div>

      {/* Per-Member Contribution Breakdown */}
      <Window title={`PER-MEMBER CONTRIBUTION (${windowLabel.toUpperCase()})`}>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b-2 border-line font-pixel text-[8px] uppercase text-title">
                <th className="py-2 pr-3">Member</th>
                <th className="py-2 pr-3">CF Handle</th>
                <th className="py-2 pr-3">Rating (Max)</th>
                <th className="py-2 pr-3">30d Δ</th>
                <th className="py-2 pr-3">Solves</th>
                <th className="py-2 pr-3">Avg / Hardest</th>
                <th className="py-2 pr-3">Active Days</th>
                <th className="py-2 pr-3">Last Solve</th>
                <th className="py-2">Top Topics</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/15">
              {analysis.members.map((m, idx) => (
                <tr key={m.userId ?? `ext-${m.name}-${idx}`} className={m.isExternal ? "bg-panel/35" : ""}>
                  <td className="py-2 pr-3 font-medium text-ink">
                    {m.role === "captain" && <span className="mr-1" title="Captain">★</span>}
                    {m.name}
                    {m.isExternal && (
                      <span className="ml-1.5 border border-line/60 bg-surface px-1 py-px font-pixel text-[7px] text-ink/75">
                        EXT
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-3 font-mono whitespace-nowrap">
                    {m.cfHandle ? (
                      m.isExternal ? (
                        <span>{m.cfHandle}</span>
                      ) : (
                        <Link href={`/u/${encodeURIComponent(m.cfHandle)}`} className="text-acm-dark hover:underline">
                          {m.cfHandle}
                        </Link>
                      )
                    ) : (
                      <span className="text-ink/50">not linked</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 font-mono whitespace-nowrap">
                    {m.cfRating !== null ? (
                      <>
                        <strong className="text-title">{m.cfRating}</strong>
                        {m.cfMaxRating !== null && (
                          <span className="ml-1 text-ink/60">({m.cfMaxRating})</span>
                        )}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td
                    className={`py-2 pr-3 font-mono font-semibold ${
                      m.ratingDelta30d === null
                        ? "text-ink/50"
                        : m.ratingDelta30d > 0
                          ? "text-acm-dark"
                          : m.ratingDelta30d < 0
                            ? "text-signal"
                            : "text-ink/70"
                    }`}
                  >
                    {formatRatingDelta(m.ratingDelta30d)}
                  </td>
                  <td className="py-2 pr-3 font-mono font-semibold text-title">{m.solvesInWindow}</td>
                  <td className="py-2 pr-3 font-mono whitespace-nowrap">
                    {m.avgProblemRating ?? "—"} / {m.hardestRating ?? "—"}
                  </td>
                  <td className="py-2 pr-3 font-mono">{m.activeDays}</td>
                  <td className="py-2 pr-3 font-mono whitespace-nowrap">
                    {m.lastSolveAt ? dayMonthFmt.format(m.lastSolveAt) : "—"}
                  </td>
                  <td className="py-2">
                    {m.topTags.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {m.topTags.map((tag) => (
                          <span key={tag} className="border border-line/40 bg-panel px-1.5 py-px font-mono text-[10px]">
                            {tag}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-ink/50">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Window>
    </div>
  );
}
