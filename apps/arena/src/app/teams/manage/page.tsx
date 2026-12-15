import Link from "next/link";
import { redirect } from "next/navigation";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { extractStudentIdFromEmail } from "@/lib/form-schema";
import { checkFeature } from "@/lib/policy";
import { canManageTeams, listTeamsForManager } from "@/lib/teams";

export const metadata = {
  title: "Teams Manager · PXL Arena",
  description: "Inspect all PSUT Arena teams, verified student IDs, and export competition CSV rosters.",
};

export default async function TeamsManagePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  const gate = await checkFeature("teams");
  if (!gate.visible) return <FeatureUnavailable title="Teams" decision={gate} />;

  const user = await requireUser();
  if (!(await canManageTeams(user))) redirect("/teams");

  const sp = await searchParams;
  const status = sp.status === "archived" || sp.status === "all" ? sp.status : "active";
  const query = sp.q?.trim() ?? "";

  const teams = await listTeamsForManager({ status, query: query || undefined });
  const totalMembers = teams.reduce((acc, t) => acc + t.members.length, 0);
  const fullTeams = teams.filter((t) => t.members.length >= t.maxSize).length;
  const exportQs = new URLSearchParams({ status, ...(query ? { q: query } : {}) }).toString();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/teams" className="font-pixel text-[9px] text-acm-dark hover:underline">
            ← ALL TEAMS
          </Link>
          <h1 className="mt-2 font-pixel text-base text-title sm:text-lg">TEAMS MANAGER</h1>
          <p className="mt-1 font-term text-xl text-acm-dark">
            &gt; full club roster (including private &amp; archived teams), auto-extracted PSUT student IDs, and CSV exports.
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

      {/* Summary strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">MATCHING TEAMS</p>
          <p className="mt-1 font-pixel text-lg text-title">{teams.length}</p>
        </div>
        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">FULL TEAMS</p>
          <p className="mt-1 font-pixel text-lg text-title">{fullTeams}</p>
        </div>
        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">TOTAL ROSTER SLOTS FILLED</p>
          <p className="mt-1 font-pixel text-lg text-title">{totalMembers}</p>
        </div>
      </div>

      {/* Filters */}
      <Window title="FILTER & ROSTERS">
        <form method="GET" action="/teams/manage" className="mb-5 flex flex-wrap items-stretch gap-2">
          <select
            name="status"
            defaultValue={status}
            className="field !w-auto text-xs font-mono font-semibold"
          >
            <option value="active">Active only</option>
            <option value="archived">Archived only</option>
            <option value="all">All teams</option>
          </select>
          <input
            type="search"
            name="q"
            defaultValue={query}
            placeholder="Filter by team name or contest label..."
            className="field min-w-48 flex-1 text-sm"
          />
          <button type="submit" className="btn !px-4 !py-2 !text-[10px]">
            APPLY
          </button>
          {(query || status !== "active") && (
            <Link href="/teams/manage" className="chip">
              Reset
            </Link>
          )}
        </form>

        {teams.length === 0 ? (
          <p className="font-term text-lg text-ink/75">No teams match the current filter.</p>
        ) : (
          <div className="space-y-4">
            {teams.map((team) => (
              <div key={team.slug} className="border-[3px] border-line bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/20 pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/teams/${team.slug}`} className="font-pixel text-xs text-title hover:underline">
                      {team.name}
                    </Link>
                    {team.contestLabel && (
                      <span className="border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] text-console">
                        {team.contestLabel}
                      </span>
                    )}
                    <span
                      className={`border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] ${
                        team.visibility === "private" ? "bg-console text-paper" : "bg-sky text-ink"
                      }`}
                    >
                      {team.visibility.toUpperCase()}
                    </span>
                    {team.archivedAt && (
                      <span className="border-2 border-line bg-beige px-1.5 py-0.5 font-pixel text-[8px] text-console">
                        ARCHIVED
                      </span>
                    )}
                  </div>
                  <span className="font-pixel text-[9px] text-ink/80">
                    {team.members.length}/{team.maxSize} MEMBERS
                  </span>
                </div>

                <div className="mt-2.5 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-line/30 font-pixel text-[8px] text-ink/70">
                        <th className="py-1 pr-3">Role</th>
                        <th className="py-1 pr-3">Name</th>
                        <th className="py-1 pr-3">Student ID</th>
                        <th className="py-1 pr-3">Email</th>
                        <th className="py-1 pr-3">CF Handle</th>
                        <th className="py-1 pr-3">Rating</th>
                        <th className="py-1">Batch</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/15">
                      {team.members.map((m, idx) => (
                        <tr key={`${team.slug}-${m.email || m.name}-${idx}`}>
                          <td className="py-1.5 pr-3 font-pixel text-[8px]">
                            {m.role === "captain" ? "★ CAPTAIN" : "MEMBER"}
                          </td>
                          <td className="py-1.5 pr-3 font-medium">
                            {m.name}
                            {m.isExternal && (
                              <span className="ml-1.5 border border-line/60 bg-panel px-1 py-px font-pixel text-[7px] text-ink/75">
                                EXT
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 pr-3 font-mono font-semibold text-title">
                            {m.studentId ?? extractStudentIdFromEmail(m.email) ?? "—"}
                          </td>
                          <td className="py-1.5 pr-3 font-mono">{m.email || "—"}</td>
                          <td className="py-1.5 pr-3 font-mono">
                            {m.cfHandle ? (
                              m.isExternal ? (
                                <span>{m.cfHandle}</span>
                              ) : (
                                <Link href={`/u/${encodeURIComponent(m.cfHandle)}`} className="text-acm-dark hover:underline">
                                  {m.cfHandle}
                                </Link>
                              )
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-1.5 pr-3 font-mono">{m.cfRating ?? "—"}</td>
                          <td className="py-1.5 font-mono">{m.batch ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </Window>
    </div>
  );
}
