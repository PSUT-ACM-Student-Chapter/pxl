"use client";

import { useState } from "react";
import Link from "next/link";
import { SubTabs } from "@pxl/ui/SubTabs";
import { Badge, ButtonLink, Card, Inset, StatusStrip } from "@/components/ui";
import type { HiitLeader } from "@/lib/hiit";
import type { HiitEditionAnalytics } from "@/lib/hiit-analytics";
import type { HiitCohortRow } from "@/lib/hiit-analytics-rules";
import { rankInk } from "@/lib/scoring";

const LANG_LABELS: Record<string, string> = {
  cpp: "C++",
  python: "Python",
  java: "Java",
};

function signedDelta(n: number | null, suffix = ""): string {
  if (n == null) return "—";
  return `${n > 0 ? "+" : ""}${n}${suffix}`;
}

function deltaTone(n: number | null): "success" | "danger" | "neutral" {
  if (n == null || n === 0) return "neutral";
  return n > 0 ? "success" : "danger";
}

function CohortTable({ rows, emptyLabel }: { rows: readonly HiitCohortRow[]; emptyLabel: string }) {
  if (rows.length === 0) {
    return <p className="text-sm text-ink/70">{emptyLabel}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[30rem] text-sm">
        <thead>
          <tr className="border-b-2 border-line-soft text-left font-pixel text-[8px] text-ink/70">
            <th scope="col" className="py-2 pr-3">COHORT</th>
            <th scope="col" title="Enrolled or engaged participants in this cohort" className="py-2 pr-3 text-right">
              ACTIVE
            </th>
            <th scope="col" className="py-2 pr-3 text-right">SOLVERS</th>
            <th scope="col" title="Average unlocked days solved per solver" className="py-2 pr-3 text-right">
              AVG DAYS
            </th>
            <th scope="col" title="Percentage of solves completed within the 24h on-time window" className="py-2 pr-3 text-right">
              ON-TIME
            </th>
            <th scope="col" title="Share of solvers who solved at least 70% of unlocked days" className="py-2 pr-3 text-right">
              ≥70% DONE
            </th>
            <th scope="col" title="Share of solvers who ran code in PXL IDE for this edition" className="py-2 text-right">
              PXL IDE
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {rows.map((row) => {
            const hasSolvers = row.solvers > 0;
            return (
              <tr key={row.key}>
                <td className="py-2 pr-3 font-semibold text-title">{row.label}</td>
                <td className="py-2 pr-3 text-right font-mono text-xs text-ink/80">{row.participants}</td>
                <td className="py-2 pr-3 text-right font-mono text-xs font-semibold text-title">{row.solvers}</td>
                <td className="py-2 pr-3 text-right font-mono text-xs text-ink/85">
                  {hasSolvers ? row.avgDaysSolved : "—"}
                </td>
                <td className="py-2 pr-3 text-right font-mono text-xs text-ink/85">
                  {hasSolvers ? `${row.onTimePct}%` : "—"}
                </td>
                <td className="py-2 pr-3 text-right font-mono text-xs text-ink/85">
                  {hasSolvers ? `${row.highCompletionPct}%` : "—"}
                </td>
                <td className="py-2 text-right font-mono text-xs text-ink/85">
                  {hasSolvers ? `${row.ideAdoptionPct}%` : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Calm, high-signal HIIT analytics workspace tab:
 * - Top KPI StatusStrip with integrated Growth / Analytics Studio actions
 * - Solve Funnel + PXL IDE Attribution split
 * - Joined User-Impact (Before/During/After weekly CF solve pace + CF rating delta) & Batch/Rating Cohort SubTabs
 * - Per-Day Problem Evaluation Table (difficulty calibration, hints/editorial usage, IDE share)
 * - Top Participants leaderboard
 */
export function HiitAnalyticsPanel({
  analytics,
  leaderboardTop,
  canViewAdminGrowth,
  analyticsStudioUrl,
}: {
  analytics: HiitEditionAnalytics;
  leaderboardTop: HiitLeader[];
  canViewAdminGrowth: boolean;
  analyticsStudioUrl: string | null;
}) {
  const [cohortView, setCohortView] = useState<"batch" | "tier">("batch");

  const { funnel, ide, impact, cohorts, dayDiagnostics } = analytics;
  const hasSolvers = funnel.solvers > 0;
  const hasSolves = analytics.totalSolves > 0;
  const maxFunnel = Math.max(
    1,
    funnel.enrolled,
    funnel.engaged,
    funnel.ideRunners,
    funnel.cfAttempters,
    funnel.solvers,
  );
  const maxDaySolvers = Math.max(1, ...dayDiagnostics.map((d) => d.solvers));

  const funnelSteps = [
    {
      label: "Enrolled (Join button)",
      value: funnel.enrolled,
      color: "bg-acm",
      sub: funnel.invitedEnrolled > 0 ? `${funnel.invitedEnrolled} via friend invite` : null,
    },
    {
      label: "Engaged (hints, IDE, or CF)",
      value: funnel.engaged,
      color: "bg-grape",
      sub: null,
    },
    {
      label: "Ran code in PXL IDE",
      value: funnel.ideRunners,
      color: "bg-amber",
      sub: ide.totalRuns > 0 ? `${ide.totalRuns} run${ide.totalRuns === 1 ? "" : "s"}` : null,
    },
    {
      label: "Submitted on Codeforces",
      value: funnel.cfAttempters,
      color: "bg-acm",
      sub: null,
    },
    {
      label: "Solved ≥ 1 day",
      value: funnel.solvers,
      color: "bg-phosphor",
      sub: hasSolves ? `${analytics.totalSolves} total solve${analytics.totalSolves === 1 ? "" : "s"}` : null,
    },
    {
      label: "Solved on time (≤ 24h)",
      value: funnel.onTimeSolvers,
      color: "bg-phosphor",
      sub: hasSolves ? `${analytics.onTimePct}% of solves` : null,
    },
  ];

  const cohortRows = cohortView === "batch" ? cohorts.byBatch : cohorts.byRatingTier;
  const stripActions =
    canViewAdminGrowth || analyticsStudioUrl ? (
      <div className="flex flex-wrap items-center gap-1.5">
        {canViewAdminGrowth && (
          <ButtonLink href="/admin?section=overview&tab=growth" variant="ghost" size="sm">
            Admin Growth ↗
          </ButtonLink>
        )}
        {analyticsStudioUrl && (
          <ButtonLink href={analyticsStudioUrl} external variant="ghost" size="sm">
            Analytics Studio ↗
          </ButtonLink>
        )}
      </div>
    ) : undefined;

  return (
    <div className="space-y-5">
      {/* Headline KPIs + integrated cross-app deep-links */}
      <div className="space-y-1.5">
        <StatusStrip
          ariaLabel="HIIT edition analytics summary"
          items={[
            { label: "Verified solvers", value: funnel.solvers, tone: hasSolvers ? "ok" : "neutral" },
            {
              label: "On-time rate",
              value: hasSolves ? `${analytics.onTimePct}%` : "—",
              tone: hasSolves && analytics.onTimePct >= 60 ? "ok" : "neutral",
            },
            {
              label: "Avg days / solver",
              value: hasSolvers ? analytics.avgDaysPerSolver : "—",
              tone: "neutral",
            },
            {
              label: "PXL IDE share",
              value: hasSolvers ? `${ide.ideSolverPct}%` : "—",
              tone: hasSolvers && ide.ideSolverPct >= 25 ? "ok" : "neutral",
            },
          ]}
          actions={stripActions}
        />
        <p className="px-0.5 text-xs text-ink/65">
          Refreshes every 2 min · Unified across CF solves, eligible manual check-ins, signed-in PXL IDE runs, and rating history.
        </p>
      </div>

      {/* Row 1: Solve Funnel + PXL IDE Breakdown */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card tone="default" padding="md" className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-pixel text-[9px] text-title">SOLVE FUNNEL</h3>
            <span className="text-xs text-ink/70">{analytics.unlockedDays} unlocked days</span>
          </div>
          <ul className="space-y-2.5">
            {funnelSteps.map((step) => {
              const width = step.value > 0 ? Math.max(4, Math.round((step.value / maxFunnel) * 100)) : 0;
              return (
                <li key={step.label} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium text-ink/90">{step.label}</span>
                    <span className="font-mono text-ink/80">
                      <strong className="text-title">{step.value}</strong>
                      {step.sub ? <span className="ml-1.5 text-ink/65">({step.sub})</span> : null}
                    </span>
                  </div>
                  <div aria-hidden="true" className="h-2.5 w-full border border-line-soft bg-panel">
                    {width > 0 && <div className={`h-full ${step.color}`} style={{ width: `${width}%` }} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>

        <Card tone="default" padding="md" className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-pixel text-[9px] text-title">PXL IDE ATTRIBUTION</h3>
            {ide.totalRuns > 0 ? (
              <Badge tone="info">
                {ide.totalRuns} IDE run{ide.totalRuns === 1 ? "" : "s"}
              </Badge>
            ) : (
              <Badge tone="neutral">Waiting for IDE runs</Badge>
            )}
          </div>

          {!hasSolvers && ide.totalRuns === 0 ? (
            <Inset tone="neutral" className="text-xs text-ink/75">
              Once students open HIIT problems in PXL IDE and run code while signed in, IDE adoption, runs-to-solve,
              and language mix appear here automatically.
            </Inset>
          ) : (
            <div className="space-y-4">
              {/* IDE vs External Solvers Split — gated on verified solvers so early-campaign 0/0 never shows empty bar */}
              {hasSolvers ? (
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-ink/90">Solvers using PXL IDE vs external editor</span>
                    <span className="font-mono text-ink/80">
                      <strong className="text-title">{ide.ideSolvers}</strong> IDE ·{" "}
                      <strong className="text-title">{ide.externalSolvers}</strong> external
                    </span>
                  </div>
                  <div aria-hidden="true" className="flex h-3.5 w-full border border-line-soft bg-panel">
                    {ide.ideSolvers > 0 && (
                      <div
                        className="h-full bg-acm"
                        style={{ width: `${ide.ideSolverPct}%` }}
                        title={`PXL IDE: ${ide.ideSolvers} (${ide.ideSolverPct}%)`}
                      />
                    )}
                    {ide.externalSolvers > 0 && (
                      <div
                        className="h-full bg-grape/55"
                        style={{ width: `${100 - ide.ideSolverPct}%` }}
                        title={`External: ${ide.externalSolvers} (${100 - ide.ideSolverPct}%)`}
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-ink/70">
                    <span>
                      <span aria-hidden="true" className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-acm" />
                      PXL IDE ({ide.ideSolverPct}%)
                    </span>
                    <span>
                      <span
                        aria-hidden="true"
                        className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-grape/55"
                      />
                      External / Local ({100 - ide.ideSolverPct}%)
                    </span>
                  </div>
                </div>
              ) : (
                <Inset tone="neutral" className="text-xs text-ink/75">
                  Waiting for the first verified solve to compute the PXL IDE vs. external editor solver split.
                </Inset>
              )}

              {/* Compact IDE metrics */}
              <div className="grid grid-cols-2 gap-2.5">
                <Inset tone="neutral" className="space-y-0.5">
                  <p className="font-pixel text-[8px] text-ink/65">MEDIAN IDE RUNS / SOLVE</p>
                  <p className="font-pixel text-base text-title">
                    {ide.medianRunsPerSolvedDay != null ? ide.medianRunsPerSolvedDay : "—"}
                  </p>
                </Inset>
                <Inset tone="neutral" className="space-y-0.5">
                  <p className="font-pixel text-[8px] text-ink/65">LAUNCHED FROM HIIT</p>
                  <p className="font-pixel text-base text-title">{ide.hiitTaggedRuns}</p>
                </Inset>
              </div>

              {/* Language breakdown */}
              <div className="space-y-1.5">
                <p className="font-pixel text-[8px] text-ink/70">LANGUAGE MIX</p>
                {ide.languages.length === 0 ? (
                  <p className="text-xs text-ink/65">No signed-in IDE runs recorded for this edition&apos;s problems yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {ide.languages.map((lang) => (
                      <Badge key={lang.language} tone="neutral">
                        {LANG_LABELS[lang.language] ?? lang.language}: {lang.pct}% ({lang.runs} runs · {lang.users} users)
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Row 2: Joined User Improvement & Cohort Breakdown */}
      <Card tone="default" padding="md" className="space-y-4">
        <div>
          <h3 className="font-pixel text-[9px] text-title">USER IMPROVEMENT &amp; COHORT IMPACT</h3>
          <p className="mt-1 text-xs text-ink/70">
            Comparing all-Codeforces weekly solve pace &amp; rated contest deltas for active participants (solved ≥{" "}
            {impact.cohortMinDays} day{impact.cohortMinDays === 1 ? "" : "s"}, n = {impact.cohortSize}).
          </p>
        </div>

        {impact.cohortSize === 0 ? (
          <Inset tone="neutral" className="text-xs text-ink/75">
            Not enough active solvers yet to measure before-vs-during practice lift.
          </Inset>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Inset tone="neutral" className="space-y-1">
              <p className="font-pixel text-[8px] text-ink/65">28D BEFORE HIIT</p>
              <p className="font-pixel text-base text-title">
                {impact.beforeWeeklyAvg != null ? `${impact.beforeWeeklyAvg}/wk` : "—"}
              </p>
              <p className="text-xs text-ink/70">Baseline CF solves/week</p>
            </Inset>

            <Inset tone="neutral" className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <p className="font-pixel text-[8px] text-ink/65">DURING HIIT</p>
                {impact.liftDuringPct != null && (
                  <Badge tone={deltaTone(impact.liftDuringPct)}>{signedDelta(impact.liftDuringPct, "%")}</Badge>
                )}
              </div>
              <p className="font-pixel text-base text-title">
                {impact.duringReady && impact.duringWeeklyAvg != null ? `${impact.duringWeeklyAvg}/wk` : "Early"}
              </p>
              <p className="text-xs text-ink/70">
                {impact.duringReady ? "Campaign CF solves/week" : "Needs ≥ 3 elapsed days"}
              </p>
            </Inset>

            <Inset tone="neutral" className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <p className="font-pixel text-[8px] text-ink/65">28D AFTER HIIT</p>
                {impact.liftAfterPct != null && (
                  <Badge tone={deltaTone(impact.liftAfterPct)}>{signedDelta(impact.liftAfterPct, "%")}</Badge>
                )}
              </div>
              <p className="font-pixel text-base text-title">
                {impact.afterReady && impact.afterWeeklyAvg != null ? `${impact.afterWeeklyAvg}/wk` : "Pending"}
              </p>
              <p className="text-xs text-ink/70">
                {impact.afterReady ? "Post-HIIT habit retention" : "Available 7d after end"}
              </p>
            </Inset>

            <Inset tone="neutral" className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <p className="font-pixel text-[8px] text-ink/65">CF RATING DELTA</p>
                {impact.ratedSampleSize > 0 && (
                  <Badge tone={deltaTone(impact.avgRatingDelta)}>Avg {signedDelta(impact.avgRatingDelta)}</Badge>
                )}
              </div>
              <p className="font-pixel text-base text-title">
                {impact.ratedSampleSize > 0 ? `Med ${signedDelta(impact.medianRatingDelta)}` : "—"}
              </p>
              <p className="text-xs text-ink/70">
                {impact.ratedSampleSize > 0
                  ? `${impact.improvedRatingCount}/${impact.ratedSampleSize} gained rating`
                  : "No rated contests in window"}
              </p>
            </Inset>
          </div>
        )}

        {/* Cohort breakdown via shared @pxl/ui/SubTabs */}
        <div className="space-y-3 border-t border-line-soft pt-3.5">
          <SubTabs
            label="Cohort breakdown view"
            activeId={cohortView}
            onChange={setCohortView}
            tabs={[
              { id: "batch", label: "By PSUT Batch", count: cohorts.byBatch.length },
              { id: "tier", label: "By CF Rating Tier", count: cohorts.byRatingTier.length },
            ]}
          />

          <CohortTable
            rows={cohortRows}
            emptyLabel="No participant cohort data yet for this edition."
          />
        </div>
      </Card>

      {/* Row 3: Per-Day Problem Evaluation & Retention Table */}
      <Card tone="default" padding="md" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-pixel text-[9px] text-title">
              PER-DAY PROBLEM EVALUATION ({dayDiagnostics.length} UNLOCKED)
            </h3>
            <p className="mt-1 text-xs text-ink/70">
              Inspect day-by-day retention, wrong tries, hint/editorial reliance, and PXL IDE usage to calibrate difficulty.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-ink/75">
            <span>
              <span aria-hidden="true" className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-phosphor" />
              On time
            </span>
            <span>
              <span aria-hidden="true" className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-acm" />
              Upsolved
            </span>
          </div>
        </div>

        {dayDiagnostics.length === 0 ? (
          <p className="text-sm text-ink/70">No days have unlocked yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] text-sm">
              <thead>
                <tr className="border-b-2 border-line-soft text-left font-pixel text-[8px] text-ink/70">
                  <th scope="col" className="py-2 pr-2">DAY</th>
                  <th scope="col" className="py-2 pr-3">PROBLEM</th>
                  <th scope="col" className="py-2 pr-3 text-right">RATING</th>
                  <th scope="col" className="w-40 py-2 pr-3">SOLVERS (ON-TIME)</th>
                  <th scope="col" title="Median rejected Codeforces tries before first AC" className="py-2 pr-2 text-right">
                    MED WA
                  </th>
                  <th scope="col" title="Share of active solvers/readers who opened at least 1 hint" className="py-2 pr-2 text-right">
                    HINTS
                  </th>
                  <th scope="col" title="Share of active solvers/readers who opened the editorial" className="py-2 pr-2 text-right">
                    EDITORIAL
                  </th>
                  <th scope="col" title="Share of solvers/runners who ran code in PXL IDE" className="py-2 text-right">
                    IDE
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {dayDiagnostics.map((d) => {
                  const onTimeW = Math.round((d.onTimeSolvers / maxDaySolvers) * 100);
                  const upsolveW = Math.round((d.upsolvedSolvers / maxDaySolvers) * 100);
                  const barTitle = `${d.onTimeSolvers} on time · ${d.upsolvedSolvers} upsolved`;
                  return (
                    <tr key={d.dayId}>
                      <td className="py-2 pr-2 font-pixel text-[8px] text-ink/70">D{d.dayNumber}</td>
                      <td className="max-w-[14rem] py-2 pr-3">
                        <p title={d.title} className="truncate font-semibold text-title">
                          {d.title}
                        </p>
                        {d.topic && <p className="truncate font-mono text-[11px] text-ink/65">#{d.topic}</p>}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-xs text-ink/80">
                        {d.rating != null ? `*${d.rating}` : "—"}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2">
                          <div
                            aria-hidden="true"
                            title={barTitle}
                            className="flex h-3 w-24 shrink-0 border border-line-soft bg-panel"
                          >
                            {onTimeW > 0 && <div className="h-full bg-phosphor" style={{ width: `${onTimeW}%` }} />}
                            {upsolveW > 0 && <div className="h-full bg-acm" style={{ width: `${upsolveW}%` }} />}
                          </div>
                          <span className="font-mono text-xs text-ink/85">
                            <strong className="text-title">{d.solvers}</strong>
                            {d.solvers > 0 ? ` (${d.onTimePct}%)` : ""}
                          </span>
                        </div>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono text-xs text-ink/80">
                        {d.medianWrongTries != null ? d.medianWrongTries : "—"}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono text-xs text-ink/80">
                        {d.hintOpenPct != null ? `${d.hintOpenPct}%` : "—"}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono text-xs text-ink/80">
                        {d.editorialOpenPct != null ? `${d.editorialOpenPct}%` : "—"}
                      </td>
                      <td className="py-2 text-right font-mono text-xs text-ink/80">
                        {d.idePct != null ? `${d.idePct}%` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Row 4: Top Participants Leaderboard */}
      {leaderboardTop.length > 0 && (
        <Card tone="default" padding="md" className="space-y-2.5">
          <h3 className="font-pixel text-[9px] text-title">TOP PARTICIPANTS</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[24rem] text-sm">
              <thead>
                <tr className="border-b-2 border-line-soft text-left font-pixel text-[8px] text-ink/70">
                  <th scope="col" className="py-1.5 pr-2">#</th>
                  <th scope="col" className="py-1.5 pr-2">MEMBER</th>
                  <th scope="col" className="py-1.5 pr-2 text-right">ON TIME</th>
                  <th scope="col" className="py-1.5 pr-2 text-right">UPSOLVED</th>
                  <th scope="col" className="py-1.5 text-right">STREAK</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {leaderboardTop.map((row, i) => (
                  <tr key={row.userId}>
                    <td className="py-1.5 pr-2 font-pixel text-[8px] text-ink/65">{i + 1}</td>
                    <td className="py-1.5 pr-2 font-semibold">
                      <Link
                        href={`/u/${encodeURIComponent(row.handle)}`}
                        className="hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                        style={{ color: rankInk(row.rating) }}
                      >
                        {row.handle}
                      </Link>
                    </td>
                    <td className="py-1.5 pr-2 text-right font-mono text-xs font-semibold text-title">{row.onTime}</td>
                    <td className="py-1.5 pr-2 text-right font-mono text-xs text-ink/75">{row.upsolved}</td>
                    <td className="py-1.5 text-right font-mono text-xs text-title">🔥 {row.streak}d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
