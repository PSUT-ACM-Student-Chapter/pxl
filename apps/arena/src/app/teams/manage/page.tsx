import Link from "next/link";
import { redirect } from "next/navigation";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Tabs } from "@/components/Tabs";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { checkFeature } from "@/lib/policy";
import { getTeamsManagerDataset, type TeamIssueKey } from "@/lib/team-analytics";
import { canManageTeams } from "@/lib/teams";
import { ManagerAnalysisView, type SerializedManagerTeamRow } from "./_components/ManagerAnalysisView";
import { ManagerRostersClient } from "./_components/ManagerRostersClient";

export const metadata = {
  title: "Teams Manager · PXL Arena",
  description: "Inspect all PSUT Arena teams, team analytics, readiness checks, student IDs, and CSV exports.",
};

const VALID_ISSUES: TeamIssueKey[] = [
  "incomplete",
  "missing_cf",
  "has_external",
  "no_coach",
  "overdue_coaching",
  "inactive_14d",
  "multi_team",
];

const ISSUE_CHIPS: { key: TeamIssueKey; label: string }[] = [
  { key: "incomplete", label: "Incomplete" },
  { key: "missing_cf", label: "Missing CF" },
  { key: "has_external", label: "External" },
  { key: "no_coach", label: "No Coach" },
  { key: "overdue_coaching", label: "Overdue Tasks" },
  { key: "inactive_14d", label: "Inactive 14d" },
  { key: "multi_team", label: "Multi-Team" },
];

export default async function TeamsManagePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; status?: string; label?: string; q?: string; issue?: string }>;
}) {
  const gate = await checkFeature("teams");
  if (!gate.visible) return <FeatureUnavailable title="Teams" decision={gate} />;

  const user = await requireUser();
  if (!(await canManageTeams(user))) redirect("/teams");

  const sp = await searchParams;
  const tab = sp.tab === "analysis" ? "analysis" : "rosters";
  const status = sp.status === "archived" || sp.status === "all" ? sp.status : "active";
  const contestLabel = sp.label?.trim() ?? "";
  const query = sp.q?.trim() ?? "";
  const issue: TeamIssueKey | "" = VALID_ISSUES.includes(sp.issue as TeamIssueKey)
    ? (sp.issue as TeamIssueKey)
    : "";

  const now = new Date(await serverNow());
  const { teams, allFilteredTeamsCount, summary, contestLabels } = await getTeamsManagerDataset({
    status,
    contestLabel: contestLabel || undefined,
    query: query || undefined,
    issue,
    includeAnalysisDetails: tab === "analysis",
    now,
  });

  const writable = gate.access === "full";
  const serializedTeams: SerializedManagerTeamRow[] =
    tab === "rosters"
      ? teams.map((t) => ({
          ...t,
          archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
          createdAt: t.createdAt.toISOString(),
          lastSolveAt: t.lastSolveAt ? t.lastSolveAt.toISOString() : null,
        }))
      : [];

  const analysisTeams =
    tab === "analysis"
      ? teams.map((t) => ({
          id: t.id,
          name: t.name,
          slug: t.slug,
          contestLabel: t.contestLabel,
          maxSize: t.maxSize,
          memberCount: t.members.length,
          coaches: t.coaches,
          avgRating: t.avgRating,
          combinedRating: t.combinedRating,
          ratingSpread: t.ratingSpread,
          ratingDelta30d: t.ratingDelta30d,
          solves30d: t.solves30d,
          uniqueSolves30d: t.uniqueSolves30d,
          hardest30d: t.hardest30d,
          openTasks: t.openTasks,
          overdueTasks: t.overdueTasks,
          doneTasks: t.doneTasks,
          topTags: t.topTags,
          icpcContestTitles: t.icpcContestTitles,
          issues: t.issues,
          readinessScore: t.readinessScore,
        }))
      : [];

  const buildQs = (overrides: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged: Record<string, string | undefined> = {
      tab,
      status: status !== "active" ? status : undefined,
      label: contestLabel || undefined,
      q: query || undefined,
      issue: issue || undefined,
      ...overrides,
    };
    for (const [k, v] of Object.entries(merged)) {
      if (v) p.set(k, v);
    }
    return p.toString();
  };

  const baseFilterQs = buildQs({ tab: undefined, issue: undefined });
  const exportQs = new URLSearchParams({
    status,
    ...(contestLabel ? { label: contestLabel } : {}),
    ...(query ? { q: query } : {}),
  }).toString();

  const sameContestConflictCount = summary.conflicts.filter((c) => c.sameContestConflict).length;
  const hasActiveFilters = Boolean(query || contestLabel || issue || status !== "active");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/teams" className="font-pixel text-[9px] text-acm-dark hover:underline">
            ← ALL TEAMS
          </Link>
          <h1 className="mt-2 font-pixel text-base text-title sm:text-lg">TEAMS MANAGER</h1>
          <p className="mt-1 font-term text-xl text-acm-dark">
            &gt; full club roster, team analytics, readiness checks, conflict detection, and bulk management.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/api/teams/export?format=teams&${exportQs}`} className="btn !px-3.5 !py-2 !text-[10px]">
            ↓ EXPORT BY TEAM (CSV)
          </a>
          <a href={`/api/teams/export?format=members&${exportQs}`} className="chip">
            ↓ Export by member (CSV)
          </a>
        </div>
      </div>

      {!writable && <FeatureReadOnlyBanner title="Teams" decision={gate} />}

      {/* Same-contest conflict alert on Rosters tab */}
      {tab === "rosters" && sameContestConflictCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-[3px] border-line bg-signal/15 px-4 py-3 text-xs">
          <div>
            <span className="mr-2 border-2 border-line bg-signal px-1.5 py-0.5 font-pixel text-[8px] text-white">
              CONFLICT
            </span>
            <span className="font-semibold text-title">
              {sameContestConflictCount} student{sameContestConflictCount === 1 ? "" : "s"} registered on multiple active teams under the same contest label.
            </span>
          </div>
          <Link href={`/teams/manage?${buildQs({ tab: "analysis", issue: undefined })}`} className="chip">
            Inspect in Analysis ▶
          </Link>
        </div>
      )}

      {/* Tabs */}
      <Tabs
        label="Teams Manager views"
        tabs={[
          {
            href: `/teams/manage?${buildQs({ tab: "rosters" })}`,
            icon: "👥",
            label: "Rosters",
            count: teams.length,
            current: tab === "rosters",
          },
          {
            href: `/teams/manage?${buildQs({ tab: "analysis" })}`,
            icon: "📈",
            label: "Team Analysis",
            count: summary.conflicts.length > 0 ? summary.conflicts.length : undefined,
            current: tab === "analysis",
          },
        ]}
      />

      {/* Shared Filter Bar */}
      <Window title="FILTERS & ISSUE CHECKS">
        <form method="GET" action="/teams/manage" className="flex flex-wrap items-stretch gap-2">
          <input type="hidden" name="tab" value={tab} />
          {issue && <input type="hidden" name="issue" value={issue} />}
          <select
            name="status"
            aria-label="Filter teams by status"
            defaultValue={status}
            className="field !w-auto max-w-full text-xs font-mono font-semibold"
          >
            <option value="active">Active only</option>
            <option value="archived">Archived only</option>
            <option value="all">All teams</option>
          </select>
          <select
            name="label"
            aria-label="Filter teams by contest label"
            defaultValue={contestLabel}
            className="field !w-auto max-w-full text-xs font-mono font-semibold"
          >
            <option value="">All contest labels</option>
            <option value="__none__">No contest label</option>
            {contestLabels.map((lbl) => (
              <option key={lbl} value={lbl}>
                {lbl}
              </option>
            ))}
          </select>
          <input
            type="search"
            name="q"
            aria-label="Search teams by name, contest label, or Codeforces team"
            defaultValue={query}
            placeholder="Search team name, contest label, or CF team..."
            className="field min-w-48 flex-1 text-sm"
          />
          <button type="submit" className="btn !px-4 !py-2 !text-[10px]">
            APPLY
          </button>
          {hasActiveFilters && (
            <Link href={`/teams/manage?tab=${tab}`} className="chip">
              Reset
            </Link>
          )}
        </form>

        {/* 1-click issue filter chips */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line/15 pt-3">
          <span className="mr-1 font-pixel text-[8px] text-ink/65">ISSUES:</span>
          <Link
            href={`/teams/manage?${buildQs({ issue: undefined })}`}
            className={`border-2 border-line px-2 py-0.5 font-mono text-[11px] font-semibold ${
              !issue ? "bg-acm text-white" : "bg-panel text-ink hover:bg-surface"
            }`}
          >
            All ({allFilteredTeamsCount})
          </Link>
          {ISSUE_CHIPS.map((c) => {
            const cnt = summary.issueCounts[c.key];
            const active = issue === c.key;
            return (
              <Link
                key={c.key}
                href={`/teams/manage?${buildQs({ issue: active ? undefined : c.key })}`}
                className={`border-2 border-line px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  active
                    ? "bg-acm text-white"
                    : cnt > 0
                      ? "bg-surface text-title hover:bg-panel"
                      : "bg-panel/40 text-ink/55 hover:bg-panel"
                }`}
              >
                {c.label} ({cnt})
              </Link>
            );
          })}
        </div>
      </Window>

      {tab === "analysis" ? (
        <ManagerAnalysisView
          teams={analysisTeams}
          summary={summary}
          baseFilterQs={baseFilterQs}
        />
      ) : (
        <Window title={`TEAM ROSTERS (${teams.length})`}>
          <ManagerRostersClient
            teams={serializedTeams}
            contestLabels={contestLabels}
            writable={writable}
          />
        </Window>
      )}
    </div>
  );
}
