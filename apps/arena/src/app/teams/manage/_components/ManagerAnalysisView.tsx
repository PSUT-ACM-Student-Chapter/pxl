"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { DonutChart } from "@/components/AnalyticsVisuals";
import { Window } from "@/components/Window";
import type { ManagerAnalyticsSummary, ManagerTeamRow, TeamIssueKey } from "@/lib/team-analytics";
import { formatRatingDelta } from "@/lib/team-rules";

export type SerializedManagerTeamRow = Omit<ManagerTeamRow, "archivedAt" | "createdAt" | "lastSolveAt"> & {
  archivedAt: string | null;
  createdAt: string;
  lastSolveAt: string | null;
};

export type SerializedManagerAnalysisRow = {
  id: string;
  name: string;
  slug: string;
  contestLabel: string | null;
  maxSize: number;
  memberCount: number;
  coaches: { id: string; name: string; cfHandle: string | null }[];
  avgRating: number | null;
  combinedRating: number | null;
  ratingSpread: number | null;
  ratingDelta30d: number | null;
  solves30d: number;
  uniqueSolves30d: number;
  hardest30d: number | null;
  openTasks: number;
  overdueTasks: number;
  doneTasks: number;
  topTags: string[];
  icpcContestTitles: string[];
  issues: TeamIssueKey[];
  readinessScore: number;
};

type SortKey =
  | "readiness"
  | "avgRating"
  | "combinedRating"
  | "uniqueSolves30d"
  | "hardest30d"
  | "ratingDelta30d"
  | "name";

const ISSUE_META: Record<TeamIssueKey, { label: string; tone: string }> = {
  incomplete: { label: "Incomplete", tone: "bg-amber text-console" },
  missing_cf: { label: "Missing CF", tone: "bg-signal text-white" },
  has_external: { label: "Has External", tone: "bg-panel text-ink" },
  no_coach: { label: "No Coach", tone: "bg-sky text-ink" },
  overdue_coaching: { label: "Overdue Tasks", tone: "bg-signal text-white" },
  inactive_14d: { label: "Inactive 14d", tone: "bg-beige text-console" },
  multi_team: { label: "Multi-Team", tone: "bg-signal text-white" },
};

const PALETTE = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626", "#7c3aed", "#0891b2", "#ea580c", "#64748b"];

function readinessBadgeClass(score: number): string {
  if (score >= 85) return "bg-phosphor text-console";
  if (score >= 60) return "bg-amber text-console";
  return "bg-signal text-white";
}

export function ManagerAnalysisView({
  teams,
  summary,
  baseFilterQs,
}: {
  teams: SerializedManagerAnalysisRow[];
  summary: ManagerAnalyticsSummary;
  baseFilterQs: string;
}) {
  const [sortBy, setSortBy] = useState<SortKey>("avgRating");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const sortedTeams = useMemo(() => {
    const dir = sortDir === "desc" ? -1 : 1;
    const numCmp = (a: number | null, b: number | null) => {
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return (a - b) * dir;
    };
    return [...teams].sort((a, b) => {
      switch (sortBy) {
        case "readiness":
          return (a.readinessScore - b.readinessScore) * dir || a.name.localeCompare(b.name);
        case "avgRating":
          return numCmp(a.avgRating, b.avgRating) || a.name.localeCompare(b.name);
        case "combinedRating":
          return numCmp(a.combinedRating, b.combinedRating) || a.name.localeCompare(b.name);
        case "uniqueSolves30d":
          return (a.uniqueSolves30d - b.uniqueSolves30d) * dir || a.name.localeCompare(b.name);
        case "hardest30d":
          return numCmp(a.hardest30d, b.hardest30d) || a.name.localeCompare(b.name);
        case "ratingDelta30d":
          return numCmp(a.ratingDelta30d, b.ratingDelta30d) || a.name.localeCompare(b.name);
        case "name":
          return a.name.localeCompare(b.name) * (sortDir === "asc" ? 1 : -1);
      }
    });
  }, [teams, sortBy, sortDir]);

  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const comparedTeams = useMemo(
    () => compareIds.map((id) => teamById.get(id)).filter((t): t is SerializedManagerAnalysisRow => Boolean(t)),
    [compareIds, teamById],
  );
  const compareIdSet = useMemo(() => new Set(comparedTeams.map((t) => t.id)), [comparedTeams]);
  const maxClubWeekSolves = useMemo(
    () => Math.max(...summary.weeklyVelocity.map((w) => w.uniqueSolves), 1),
    [summary.weeklyVelocity],
  );

  function addCompareTeam(id: string) {
    if (!id || compareIdSet.has(id) || comparedTeams.length >= 4) return;
    setCompareIds((prev) => [...prev.filter((x) => teamById.has(x)), id].slice(0, 4));
  }

  function removeCompareTeam(id: string) {
    setCompareIds((prev) => prev.filter((x) => x !== id));
  }

  function compareTopThree() {
    setCompareIds(sortedTeams.slice(0, 3).map((t) => t.id));
  }

  function toggleSort(key: SortKey) {
    if (sortBy === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  }

  function rosterIssueHref(issue: TeamIssueKey): string {
    const p = new URLSearchParams(baseFilterQs);
    p.set("tab", "rosters");
    p.set("issue", issue);
    return `/teams/manage?${p.toString()}`;
  }

  const fullPct = summary.totalTeams > 0 ? Math.round((summary.fullTeams / summary.totalTeams) * 100) : 0;

  const ratingTierSlices = summary.byRatingTier.map((s, i) => ({
    label: s.label,
    value: s.count,
    color: ["#7c3aed", "#2563eb", "#0891b2", "#16a34a", "#64748b"][i] ?? PALETTE[i % PALETTE.length],
  }));

  const topContestLabels = summary.byContestLabel.slice(0, 7);
  const otherContestCount = summary.byContestLabel.slice(7).reduce((sum, s) => sum + s.count, 0);
  const contestSlices = [
    ...topContestLabels.map((s, i) => ({
      label: s.label,
      value: s.count,
      color: PALETTE[i % PALETTE.length],
    })),
    ...(otherContestCount > 0 ? [{ label: "Other", value: otherContestCount, color: "#64748b" }] : []),
  ];

  const coachingSlices = [
    { label: "Coached (on track)", value: Math.max(0, summary.byCoaching.coached - summary.byCoaching.overdue), color: "#16a34a" },
    { label: "Coached (overdue)", value: summary.byCoaching.overdue, color: "#dc2626" },
    { label: "Uncoached", value: summary.byCoaching.uncoached, color: "#64748b" },
  ];

  const batchMixSlices = [
    { label: "Same-batch teams", value: summary.sameBatchTeams, color: "#2563eb" },
    { label: "Cross-batch teams", value: summary.crossBatchTeams, color: "#f59e0b" },
  ];

  const sortArrow = (k: SortKey) => (sortBy === k ? (sortDir === "desc" ? " ↓" : " ↑") : "");

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-[3px] border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">FULL TEAMS</p>
          <p className="mt-1 font-pixel text-lg text-title">
            {summary.fullTeams}/{summary.totalTeams}
          </p>
          <p className="mt-1 text-xs text-ink/70">
            {fullPct}% complete · {summary.incompleteTeams} incomplete
          </p>
        </div>

        <div className="border-[3px] border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">UNIQUE MEMBERS</p>
          <p className="mt-1 font-pixel text-lg text-title">{summary.uniqueArenaMembers}</p>
          <p className="mt-1 text-xs text-ink/70">
            {summary.totalSlotsFilled} slots filled
            {summary.externalMembers > 0 ? ` · ${summary.externalMembers} external` : ""}
          </p>
        </div>

        <div className="border-[3px] border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">AVG TEAM RATING</p>
          <p className="mt-1 font-pixel text-lg text-title">{summary.avgTeamRating ?? "—"}</p>
          <p className="mt-1 text-xs text-ink/70">
            {summary.unlinkedCfMembers} unlinked CF · {summary.unlinkedDiscordMembers} no Discord
          </p>
        </div>

        <div className="border-[3px] border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">30D TEAM SOLVES</p>
          <p className="mt-1 font-pixel text-lg text-title">{summary.totalUniqueSolves30d}</p>
          <p className="mt-1 text-xs text-ink/70">
            {summary.icpcSyncedTeams} ICPC-synced · {summary.issueCounts.inactive_14d} inactive (14d)
          </p>
        </div>
      </div>

      {/* Club-Wide Weekly Solve Velocity */}
      {summary.weeklyVelocity.length > 0 && (() => {
        const hasClubSolves = summary.weeklyVelocity.some((w) => w.uniqueSolves > 0);
        const total8w = summary.weeklyVelocity.reduce((sum, w) => sum + w.uniqueSolves, 0);
        return (
          <Window title="CLUB TEAM SOLVE VELOCITY (LAST 8 WEEKS)">
            {!hasClubSolves ? (
              <p className="font-term text-base text-ink/75">
                &gt; No team Codeforces solves recorded in the last 8 weeks for the current filter.
              </p>
            ) : (
              <>
                <div
                  role="img"
                  aria-label={`Club weekly team solves over the last 8 weeks, totaling ${total8w} weekly unique solves.`}
                  className="grid h-36 grid-cols-8 gap-1 border-b-2 border-line/30 pb-2 pt-2 sm:gap-2"
                >
                  {summary.weeklyVelocity.map((w) => {
                    const pct =
                      w.uniqueSolves > 0
                        ? Math.max(10, Math.round((w.uniqueSolves / maxClubWeekSolves) * 100))
                        : 4;
                    return (
                      <div key={w.weekKey} className="flex h-full flex-col items-center gap-1">
                        <span className="font-mono text-[10px] font-semibold text-title">
                          {w.uniqueSolves}
                        </span>
                        <div className="flex w-full flex-1 items-end">
                          <div
                            title={`Week of ${w.weekKey}: ${w.uniqueSolves} unique problems (${w.totalSolves} total solves)`}
                            className={`w-full border border-line ${w.uniqueSolves > 0 ? "bg-acm" : "bg-surface"}`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1.5 grid grid-cols-8 gap-1 text-center font-mono text-[8px] text-ink/70 sm:gap-2 sm:text-[9px]">
                  {summary.weeklyVelocity.map((w) => (
                    <span key={w.weekKey} className="whitespace-nowrap">
                      {w.label}
                    </span>
                  ))}
                </div>
              </>
            )}
          </Window>
        );
      })()}

      {/* Side-by-Side Team Comparison */}
      {teams.length >= 2 && (() => {
        const topN = Math.min(3, sortedTeams.length);
        const maxNum = (vals: (number | null)[]) => {
          const nums = vals.filter((v): v is number => v !== null);
          return nums.length >= 2 ? Math.max(...nums) : null;
        };
        const bestAvg = maxNum(comparedTeams.map((t) => t.avgRating));
        const bestCombined = maxNum(comparedTeams.map((t) => t.combinedRating));
        const bestSolves = maxNum(comparedTeams.map((t) => t.uniqueSolves30d));
        const bestHardest = maxNum(comparedTeams.map((t) => t.hardest30d));
        const bestReadiness = maxNum(comparedTeams.map((t) => t.readinessScore));

        return (
          <Window title="SIDE-BY-SIDE TEAM COMPARISON (PICK 2–4 TEAMS)">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Add team to side-by-side comparison"
                value=""
                onChange={(e) => addCompareTeam(e.target.value)}
                disabled={comparedTeams.length >= 4}
                className="field !w-auto max-w-full text-xs font-mono"
              >
                <option value="">
                  {comparedTeams.length >= 4 ? "Max 4 teams selected" : "+ Add team to compare..."}
                </option>
                {sortedTeams
                  .filter((t) => !compareIdSet.has(t.id))
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} {t.avgRating !== null ? `(${t.avgRating})` : ""}
                    </option>
                  ))}
              </select>
              <button type="button" onClick={compareTopThree} className="btn !px-3 !py-1.5 !text-[9px]">
                COMPARE TOP {topN}
              </button>
              {comparedTeams.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCompareIds([])}
                  className="chip !px-2.5 !py-1 !text-[10px]"
                >
                  Clear
                </button>
              )}
            </div>

            {comparedTeams.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {comparedTeams.map((t) => (
                  <span
                    key={t.id}
                    className="inline-flex items-center gap-1 border-2 border-line bg-panel pl-2 pr-1 py-0.5 text-xs font-semibold text-title"
                  >
                    {t.name}
                    <button
                      type="button"
                      onClick={() => removeCompareTeam(t.id)}
                      aria-label={`Remove ${t.name} from comparison`}
                      className="cursor-pointer px-1.5 py-0.5 font-mono text-signal hover:underline focus-visible:outline-2 focus-visible:outline-amber"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}

            {comparedTeams.length >= 2 ? (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b-2 border-line font-pixel text-[8px] text-title">
                      <th scope="col" className="sticky left-0 bg-panel py-2 pr-3">
                        METRIC
                      </th>
                      {comparedTeams.map((t) => (
                        <th key={t.id} scope="col" className="py-2 pr-3 whitespace-nowrap">
                          <Link href={`/teams/${t.slug}?tab=analysis`} className="hover:underline">
                            {t.name}
                          </Link>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/15 font-mono">
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        Slots
                      </th>
                      {comparedTeams.map((t) => (
                        <td key={t.id} className="py-1.5 pr-3">
                          {t.memberCount}/{t.maxSize}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        Contest Label
                      </th>
                      {comparedTeams.map((t) => (
                        <td key={t.id} className="py-1.5 pr-3 font-sans">
                          {t.contestLabel ?? "—"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        ICPC Sync
                      </th>
                      {comparedTeams.map((t) => (
                        <td key={t.id} className="py-1.5 pr-3 font-sans">
                          {t.icpcContestTitles.length > 0 ? t.icpcContestTitles.join(", ") : "—"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        Avg Rating (Spread)
                      </th>
                      {comparedTeams.map((t) => (
                        <td
                          key={t.id}
                          className={`py-1.5 pr-3 font-semibold ${
                            bestAvg !== null && t.avgRating === bestAvg ? "text-acm-dark" : "text-title"
                          }`}
                        >
                          {t.avgRating ?? "—"}
                          {t.ratingSpread !== null ? ` (spread ${t.ratingSpread})` : ""}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        Combined Rating
                      </th>
                      {comparedTeams.map((t) => (
                        <td
                          key={t.id}
                          className={`py-1.5 pr-3 ${
                            bestCombined !== null && t.combinedRating === bestCombined
                              ? "font-bold text-acm-dark"
                              : ""
                          }`}
                        >
                          {t.combinedRating ?? "—"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        30d Rating Δ
                      </th>
                      {comparedTeams.map((t) => (
                        <td
                          key={t.id}
                          className={`py-1.5 pr-3 font-semibold ${
                            t.ratingDelta30d === null
                              ? "text-ink/50"
                              : t.ratingDelta30d > 0
                                ? "text-acm-dark"
                                : t.ratingDelta30d < 0
                                  ? "text-signal"
                                  : "text-ink/70"
                          }`}
                        >
                          {formatRatingDelta(t.ratingDelta30d)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        30d Unique Solves
                      </th>
                      {comparedTeams.map((t) => (
                        <td
                          key={t.id}
                          className={`py-1.5 pr-3 font-semibold ${
                            bestSolves !== null && t.uniqueSolves30d === bestSolves ? "text-acm-dark" : "text-title"
                          }`}
                        >
                          {t.uniqueSolves30d} ({t.solves30d} tot)
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        Hardest 30d
                      </th>
                      {comparedTeams.map((t) => (
                        <td
                          key={t.id}
                          className={`py-1.5 pr-3 ${
                            bestHardest !== null && t.hardest30d === bestHardest ? "font-bold text-acm-dark" : ""
                          }`}
                        >
                          {t.hardest30d ?? "—"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        Top Topics (30d)
                      </th>
                      {comparedTeams.map((t) => (
                        <td key={t.id} className="py-1.5 pr-3">
                          {t.topTags.length > 0 ? t.topTags.join(", ") : "—"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="sticky left-0 bg-panel py-1.5 pr-3 font-sans font-semibold text-ink/80">
                        Readiness
                      </th>
                      {comparedTeams.map((t) => (
                        <td key={t.id} className="py-1.5 pr-3">
                          <span
                            className={`inline-block border border-line px-1.5 py-0.5 font-pixel text-[8px] ${readinessBadgeClass(
                              t.readinessScore,
                            )} ${bestReadiness !== null && t.readinessScore === bestReadiness ? "ring-1 ring-acm" : ""}`}
                          >
                            {t.readinessScore}%
                          </span>
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-2 font-term text-base text-ink/75">
                &gt; Select at least 2 teams (or click COMPARE TOP {topN}) to compare ratings, velocity, topics, and readiness side-by-side.
              </p>
            )}
          </Window>
        );
      })()}

      {/* Readiness Health Checks */}
      <Window title="READINESS HEALTH CHECKS (CLICK TO FILTER ROSTERS)">
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {(Object.keys(ISSUE_META) as TeamIssueKey[]).map((key) => {
            const count = summary.issueCounts[key];
            const meta = ISSUE_META[key];
            return (
              <Link
                key={key}
                href={rosterIssueHref(key)}
                className={`flex items-center justify-between border-2 border-line px-3 py-2.5 transition-transform hover:-translate-y-0.5 ${
                  count > 0 ? "bg-surface" : "bg-panel/40 opacity-75"
                }`}
              >
                <div>
                  <p className="font-pixel text-[8px] uppercase text-title">{meta.label}</p>
                  <p className="mt-0.5 text-xs text-ink/70">
                    {count === 0 ? "All clear" : `${count} team${count === 1 ? "" : "s"}`}
                  </p>
                </div>
                <span
                  className={`border-2 border-line px-2 py-0.5 font-pixel text-[9px] ${
                    count > 0 ? meta.tone : "bg-phosphor text-console"
                  }`}
                >
                  {count}
                </span>
              </Link>
            );
          })}
        </div>
      </Window>

      {/* Duplicate / Multi-Team Conflict Detector */}
      <Window
        title={`MULTI-TEAM & DUPLICATE MEMBER DETECTOR (${summary.conflicts.length})`}
        barProps={
          summary.conflicts.some((c) => c.sameContestConflict)
            ? { className: "bg-signal !text-white" }
            : undefined
        }
      >
        {summary.conflicts.length === 0 ? (
          <p className="font-term text-lg text-ink/75">
            &gt; No active students appear on multiple teams in this view.
          </p>
        ) : (
          <div className="space-y-2.5">
            <p className="text-xs text-ink/75">
              Students on 2+ active teams are listed below.{" "}
              <span className="font-semibold text-signal">SAME CONTEST</span> means they appear on multiple teams with the exact same contest label.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b-2 border-line/30 font-pixel text-[8px] text-ink/70">
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 pr-3">Student</th>
                    <th className="py-1.5 pr-3">Student ID</th>
                    <th className="py-1.5">Active Teams</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/15">
                  {summary.conflicts.map((c) => (
                    <tr key={c.userId} className="align-top">
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {c.sameContestConflict ? (
                          <span className="border-2 border-line bg-signal px-1.5 py-0.5 font-pixel text-[7px] text-white">
                            SAME CONTEST
                          </span>
                        ) : (
                          <span className="border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[7px] text-console">
                            MULTI-TEAM
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-medium">
                        {c.name}
                        {c.cfHandle && (
                          <Link
                            href={`/u/${encodeURIComponent(c.cfHandle)}`}
                            className="ml-1.5 font-mono text-acm-dark hover:underline"
                          >
                            @{c.cfHandle}
                          </Link>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono text-title">{c.studentId ?? "—"}</td>
                      <td className="py-2">
                        <div className="flex flex-wrap gap-1.5">
                          {c.teams.map((t) => (
                            <Link
                              key={t.id}
                              href={`/teams/${t.slug}`}
                              className="inline-flex items-center gap-1 border border-line bg-panel px-2 py-0.5 text-xs hover:underline"
                            >
                              <span className="font-medium text-title">{t.name}</span>
                              {t.contestLabel && (
                                <span className="font-mono text-[10px] text-ink/70">({t.contestLabel})</span>
                              )}
                            </Link>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Window>

      {/* Visual Breakdowns */}
      <div className="grid gap-4 lg:grid-cols-2">
        <DonutChart
          title="TEAM STRENGTH TIERS (AVG CF RATING)"
          slices={ratingTierSlices}
          centerValue={summary.totalTeams}
          centerLabel="TEAMS"
        />
        <DonutChart
          title="CONTEST / EVENT LABELS"
          slices={contestSlices}
          centerValue={summary.byContestLabel.length}
          centerLabel="LABELS"
        />
        <DonutChart
          title="COACHING COVERAGE"
          slices={coachingSlices}
          centerValue={`${summary.totalTeams > 0 ? Math.round((summary.byCoaching.coached / summary.totalTeams) * 100) : 0}%`}
          centerLabel="COACHED"
        />
        <DonutChart
          title="BATCH DIVERSITY (SAME VS CROSS-BATCH)"
          slices={batchMixSlices}
          centerValue={summary.sameBatchTeams + summary.crossBatchTeams}
          centerLabel="TEAMS"
          emptyText="No batch data on members yet."
        />
      </div>

      {/* Top Batches & Visibility */}
      {(summary.byBatch.length > 0 || summary.bySize.length > 0) && (() => {
        const maxBatch = Math.max(...summary.byBatch.map((x) => x.count), 1);
        const maxSize = Math.max(...summary.bySize.map((x) => x.count), 1);
        return (
          <div className="grid gap-4 lg:grid-cols-2">
            <Window title="MEMBERS BY BATCH">
              {summary.byBatch.length === 0 ? (
                <p className="font-term text-base text-ink/70">No batch data available.</p>
              ) : (
                <div className="space-y-2">
                  {summary.byBatch.map((b) => {
                    const pct = Math.round((b.count / maxBatch) * 100);
                    return (
                      <div key={b.label} className="space-y-0.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-medium text-title">{b.label}</span>
                          <span className="font-mono text-ink/80">{b.count} slots</span>
                        </div>
                        <div className="h-2.5 w-full border border-line/40 bg-panel">
                          <div className="h-full bg-acm" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Window>

            <Window title="TEAM SIZES & VISIBILITY">
              <div className="mb-3 flex flex-wrap gap-2 text-xs">
                <span className="border-2 border-line bg-sky px-2 py-0.5 font-pixel text-[8px] text-ink">
                  PUBLIC: {summary.byVisibility.public}
                </span>
                <span className="border-2 border-line bg-console px-2 py-0.5 font-pixel text-[8px] text-paper">
                  PRIVATE: {summary.byVisibility.private}
                </span>
              </div>
              <div className="space-y-2">
                {summary.bySize.map((s) => {
                  const pct = Math.round((s.count / maxSize) * 100);
                  return (
                    <div key={s.label} className="space-y-0.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-medium text-title">{s.label}</span>
                        <span className="font-mono text-ink/80">{s.count} teams</span>
                      </div>
                      <div className="h-2.5 w-full border border-line/40 bg-panel">
                        <div className="h-full bg-amber" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Window>
          </div>
        );
      })()}

      {/* Sortable Team Power & Activity Leaderboard */}
      <Window title={`TEAM POWER & ACTIVITY LEADERBOARD (${sortedTeams.length})`}>
        {sortedTeams.length === 0 ? (
          <p className="font-term text-lg text-ink/75">No teams match the current filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b-2 border-line font-pixel text-[8px] text-title">
                  <th
                    className="py-2 pr-3"
                    aria-sort={sortBy === "name" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button type="button" onClick={() => toggleSort("name")} className="cursor-pointer hover:underline">
                      TEAM{sortArrow("name")}
                    </button>
                  </th>
                  <th className="py-2 pr-3">SLOTS</th>
                  <th
                    className="py-2 pr-3"
                    aria-sort={sortBy === "avgRating" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button type="button" onClick={() => toggleSort("avgRating")} className="cursor-pointer hover:underline">
                      AVG / SPREAD{sortArrow("avgRating")}
                    </button>
                  </th>
                  <th
                    className="py-2 pr-3"
                    aria-sort={sortBy === "combinedRating" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button type="button" onClick={() => toggleSort("combinedRating")} className="cursor-pointer hover:underline">
                      COMBINED{sortArrow("combinedRating")}
                    </button>
                  </th>
                  <th
                    className="py-2 pr-3"
                    aria-sort={sortBy === "ratingDelta30d" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button type="button" onClick={() => toggleSort("ratingDelta30d")} className="cursor-pointer hover:underline">
                      30D Δ{sortArrow("ratingDelta30d")}
                    </button>
                  </th>
                  <th
                    className="py-2 pr-3"
                    aria-sort={sortBy === "uniqueSolves30d" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button type="button" onClick={() => toggleSort("uniqueSolves30d")} className="cursor-pointer hover:underline">
                      30D SOLVES{sortArrow("uniqueSolves30d")}
                    </button>
                  </th>
                  <th
                    className="py-2 pr-3"
                    aria-sort={sortBy === "hardest30d" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button type="button" onClick={() => toggleSort("hardest30d")} className="cursor-pointer hover:underline">
                      HARDEST{sortArrow("hardest30d")}
                    </button>
                  </th>
                  <th className="py-2 pr-3">COACHING</th>
                  <th
                    className="py-2"
                    aria-sort={sortBy === "readiness" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button type="button" onClick={() => toggleSort("readiness")} className="cursor-pointer hover:underline">
                      READINESS{sortArrow("readiness")}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/15">
                {sortedTeams.map((t) => (
                  <tr key={t.id} className="align-top">
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/teams/${t.slug}?tab=analysis`}
                          className="font-semibold text-title hover:underline"
                        >
                          {t.name}
                        </Link>
                        {t.contestLabel && (
                          <span className="border border-line bg-amber px-1 py-px font-pixel text-[7px] text-console">
                            {t.contestLabel}
                          </span>
                        )}
                        {t.icpcContestTitles.length > 0 && (
                          <span
                            title={`Synced in: ${t.icpcContestTitles.join(", ")}`}
                            className="border border-line bg-phosphor px-1 py-px font-pixel text-[7px] text-console"
                          >
                            ICPC
                          </span>
                        )}
                      </div>
                      {t.issues.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {t.issues.slice(0, 3).map((iss) => (
                            <span
                              key={iss}
                              className={`border border-line/60 px-1 py-px font-pixel text-[7px] ${ISSUE_META[iss].tone}`}
                            >
                              {ISSUE_META[iss].label.toUpperCase()}
                            </span>
                          ))}
                          {t.issues.length > 3 && (
                            <span
                              title={t.issues.slice(3).map((iss) => ISSUE_META[iss].label).join(", ")}
                              className="border border-line/60 bg-panel px-1 py-px font-pixel text-[7px] text-ink"
                            >
                              +{t.issues.length - 3}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                      {t.memberCount}/{t.maxSize}
                    </td>
                    <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                      <span className="font-semibold text-title">{t.avgRating ?? "—"}</span>
                      {t.ratingSpread !== null && (
                        <span className="ml-1 text-ink/65">(spread {t.ratingSpread})</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{t.combinedRating ?? "—"}</td>
                    <td
                      className={`py-2.5 pr-3 font-mono font-semibold ${
                        t.ratingDelta30d === null
                          ? "text-ink/50"
                          : t.ratingDelta30d > 0
                            ? "text-acm-dark"
                            : t.ratingDelta30d < 0
                              ? "text-signal"
                              : "text-ink/70"
                      }`}
                    >
                      {formatRatingDelta(t.ratingDelta30d)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                      <span className="font-semibold text-title">{t.uniqueSolves30d}</span>
                      <span className="text-ink/65"> ({t.solves30d} tot)</span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{t.hardest30d ?? "—"}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {t.coaches.length === 0 ? (
                        <span className="text-ink/55">None</span>
                      ) : (
                        <div>
                          <span className="font-medium text-ink">
                            {t.coaches.map((c) => c.cfHandle ?? c.name).join(", ")}
                          </span>
                          <div className="font-mono text-[10px] text-ink/70">
                            {t.doneTasks}✓ · {t.openTasks} open
                            {t.overdueTasks > 0 && (
                              <span className="font-semibold text-signal"> · {t.overdueTasks} late</span>
                            )}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] ${readinessBadgeClass(
                          t.readinessScore,
                        )}`}
                      >
                        {t.readinessScore}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Window>
    </div>
  );
}
