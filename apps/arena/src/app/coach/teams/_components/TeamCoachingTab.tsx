import Link from "next/link";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Window } from "@/components/Window";
import type { CoachedTeamCard } from "@/lib/team-coaching";
import { unassignTeamCoachAction } from "../actions";
import { AssignTeamCoachForm } from "./TeamCoachingForms";

const BTN_PRIMARY_SM =
  "inline-flex min-h-8 cursor-pointer items-center justify-center border-2 border-control bg-acm px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-acm-dark";
const BTN_DANGER_SM =
  "inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 border-2 border-control bg-signal px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] transition-transform hover:opacity-90 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none";

function CoachedTeamCardView({ team }: { team: CoachedTeamCard }) {
  const hasCoach = team.coaches.length > 0;
  const totalTasks = team.openAssignments + team.overdueAssignments + team.doneAssignments;

  return (
    <div className="border-[3px] border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
      {/* Top row: Team identity + status + primary CTA */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {hasCoach ? (
              <Link
                href={`/coach/teams/${team.slug}`}
                className="font-pixel text-xs text-title hover:underline"
              >
                {team.name}
              </Link>
            ) : (
              <Link
                href={`/teams/${team.slug}`}
                className="font-pixel text-xs text-title hover:underline"
              >
                {team.name}
              </Link>
            )}
            {team.contestLabel && (
              <span className="border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] text-console">
                {team.contestLabel}
              </span>
            )}
            {team.visibility === "private" && (
              <span className="border-2 border-line bg-console px-1.5 py-0.5 font-pixel text-[8px] text-paper">
                PRIVATE
              </span>
            )}
            {hasCoach ? (
              team.overdueAssignments > 0 ? (
                <span className="border-2 border-line bg-signal px-1.5 py-0.5 font-pixel text-[8px] text-white">
                  {team.overdueAssignments} OVERDUE
                </span>
              ) : (
                <span className="border-2 border-line bg-phosphor px-1.5 py-0.5 font-pixel text-[8px] text-console">
                  ON TRACK
                </span>
              )
            ) : (
              <span className="border-2 border-line bg-panel px-1.5 py-0.5 font-pixel text-[8px] text-ink/70">
                NO COACH YET
              </span>
            )}
          </div>

          {hasCoach && (
            <p className="text-xs text-ink/75">
              Coach{team.coaches.length === 1 ? "" : "es"}:{" "}
              <span className="font-medium text-ink">
                {team.coaches.map((c) => (c.cfHandle ? `${c.name} (@${c.cfHandle})` : c.name)).join(", ")}
              </span>
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {hasCoach ? (
            <Link href={`/coach/teams/${team.slug}`} className={BTN_PRIMARY_SM}>
              Open plan ▶
            </Link>
          ) : (
            <Link href={`/teams/${team.slug}`} className="chip">
              Team page ↗
            </Link>
          )}
        </div>
      </div>

      {/* Middle row: Roster chips */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {team.members.map((m) => (
          <span
            key={m.userId}
            className="inline-flex items-center gap-1 border-2 border-line bg-panel px-2 py-0.5 text-xs text-ink"
          >
            {m.role === "captain" && <span title="Captain">★</span>}
            <span className="font-medium">{m.name}</span>
            {m.cfHandle && (
              <Link
                href={`/u/${encodeURIComponent(m.cfHandle)}`}
                className="font-mono text-[11px] text-acm-dark hover:underline"
              >
                @{m.cfHandle}
              </Link>
            )}
          </span>
        ))}
      </div>

      {/* Bottom strip: compact metric pills + quick tab jumps (matches solo coach cards) */}
      {hasCoach && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t-2 border-line/15 pt-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-ink/80">
            <span className="border border-line/40 bg-panel px-2 py-0.5">
              {team.doneAssignments}/{totalTasks} done
            </span>
            <span className="border border-line/40 bg-panel px-2 py-0.5">
              {team.openAssignments} open
            </span>
            <span className="border border-line/40 bg-panel px-2 py-0.5">
              {team.activeRooms} IDE room{team.activeRooms === 1 ? "" : "s"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-pixel text-[8px] text-acm-dark">
            <Link href={`/coach/teams/${team.slug}?tab=plan`} className="hover:underline">
              PLAN
            </Link>
            <span className="text-ink/30">·</span>
            <Link href={`/coach/teams/${team.slug}?tab=targets`} className="hover:underline">
              GOALS
            </Link>
            <span className="text-ink/30">·</span>
            <Link href={`/coach/teams/${team.slug}?tab=notes`} className="hover:underline">
              NOTES
            </Link>
            <span className="text-ink/30">·</span>
            <Link href={`/teams/${team.slug}`} className="text-ink/70 hover:text-title hover:underline">
              ROSTER ↗
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

/** Content for `/coach?tab=teams` — mirrors Solo Coach Dashboard KPIs and card layout. */
export function TeamCoachingPersonalTab({
  coachedTeams,
  myTeams,
  canCoach,
}: {
  coachedTeams: CoachedTeamCard[];
  myTeams: CoachedTeamCard[];
  canCoach: boolean;
}) {
  const coachedIds = new Set(coachedTeams.map((t) => t.id));
  const myCoachedTeams = myTeams.filter((t) => !coachedIds.has(t.id) && t.coaches.length > 0);

  const totalOverdue = coachedTeams.reduce((n, t) => n + t.overdueAssignments, 0);
  const totalOpen = coachedTeams.reduce((n, t) => n + t.openAssignments, 0);
  const totalRooms = coachedTeams.reduce((n, t) => n + t.activeRooms, 0);

  return (
    <div className="space-y-6">
      {/* KPI strip for team coaches (matches /coach?tab=coach) */}
      {(canCoach || coachedTeams.length > 0) && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <div className="font-pixel text-[8px] text-ink/70">TEAMS COACHED</div>
            <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
              {coachedTeams.length}
            </div>
            <p className="mt-1 text-xs text-ink/70">members linked 1:1</p>
          </div>

          <div
            className={`border-2 border-line p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] ${
              totalOverdue > 0 ? "bg-signal/10" : "bg-phosphor/15"
            }`}
          >
            <div className="font-pixel text-[8px] text-ink/70">OVERDUE</div>
            <div
              className={`mt-1 font-term text-3xl leading-none font-bold ${
                totalOverdue > 0 ? "text-signal" : "text-acm-dark"
              }`}
            >
              {totalOverdue}
            </div>
            <p className="mt-1 text-xs text-ink/75">
              {totalOverdue > 0 ? "team tasks past due" : "all teams on track"}
            </p>
          </div>

          <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <div className="font-pixel text-[8px] text-ink/70">OPEN TASKS</div>
            <div className="mt-1 font-term text-3xl leading-none font-bold text-title">{totalOpen}</div>
            <p className="mt-1 text-xs text-ink/70">problems &amp; gyms</p>
          </div>

          <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <div className="font-pixel text-[8px] text-ink/70">IDE ROOMS</div>
            <div className="mt-1 font-term text-3xl leading-none font-bold text-title">{totalRooms}</div>
            <p className="mt-1 text-xs text-ink/70">shared workspaces</p>
          </div>
        </div>
      )}

      {(canCoach || coachedTeams.length > 0) && (
        <Window title={`TEAMS I COACH (${coachedTeams.length})`}>
          {coachedTeams.length === 0 ? (
            <p className="font-term text-lg text-ink/80">
              No competition teams are assigned to you yet. Once a manager assigns a team, its members will automatically appear on your 1:1 dashboard too.
            </p>
          ) : (
            <div className="space-y-3">
              {coachedTeams.map((team) => (
                <CoachedTeamCardView key={team.id} team={team} />
              ))}
            </div>
          )}
        </Window>
      )}

      {myCoachedTeams.length > 0 && (
        <Window title={`MY COACHED TEAMS (${myCoachedTeams.length})`}>
          <div className="space-y-3">
            {myCoachedTeams.map((team) => (
              <CoachedTeamCardView key={team.id} team={team} />
            ))}
          </div>
        </Window>
      )}

      {!canCoach && coachedTeams.length === 0 && myCoachedTeams.length === 0 && (
        <Window title="TEAM COACHING">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-term text-lg text-ink/80">
              None of your teams have an assigned coach yet. Manage your teams on the Teams page.
            </p>
            <Link href="/teams" className="btn !px-4 !py-2 !text-[10px]">
              GO TO TEAMS ▶
            </Link>
          </div>
        </Window>
      )}
    </div>
  );
}

/** Content for `/coach/manage?tab=teams`. */
export function TeamCoachingManageTab({
  teams,
  eligibleCoaches,
  writable = true,
}: {
  teams: CoachedTeamCard[];
  eligibleCoaches: { id: string; name: string; cfHandle: string | null }[];
  writable?: boolean;
}) {
  const coachedCount = teams.filter((t) => t.coaches.length > 0).length;
  const uncoachedCount = teams.length - coachedCount;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">ACTIVE TEAMS</p>
          <p className="mt-1 font-term text-3xl leading-none font-bold text-title">{teams.length}</p>
        </div>
        <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">COACHED</p>
          <p className="mt-1 font-term text-3xl leading-none font-bold text-title">{coachedCount}</p>
        </div>
        <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">UNASSIGNED</p>
          <p className="mt-1 font-term text-3xl leading-none font-bold text-title">{uncoachedCount}</p>
        </div>
      </div>

      {writable && (
        <Window title="ASSIGN A TEAM COACH">
          <AssignTeamCoachForm
            teams={teams.map((t) => ({ id: t.id, name: t.name, contestLabel: t.contestLabel }))}
            coaches={eligibleCoaches}
          />
        </Window>
      )}

      <Window title={`ALL ACTIVE TEAMS (${teams.length})`}>
        {teams.length === 0 ? (
          <p className="font-term text-lg text-ink/75">No active teams yet.</p>
        ) : (
          <div className="space-y-3">
            {teams.map((team) => (
              <div
                key={team.id}
                className="border-[3px] border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        href={`/coach/teams/${team.slug}`}
                        className="font-pixel text-xs text-title hover:underline"
                      >
                        {team.name}
                      </Link>
                      {team.contestLabel && (
                        <span className="border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] text-console">
                          {team.contestLabel}
                        </span>
                      )}
                      {team.visibility === "private" && (
                        <span className="border-2 border-line bg-console px-1.5 py-0.5 font-pixel text-[8px] text-paper">
                          PRIVATE
                        </span>
                      )}
                      <span className="border-2 border-line bg-panel px-1.5 py-0.5 font-pixel text-[8px] text-ink">
                        {team.members.length}/{team.maxSize} MEMBERS
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-ink/75">
                      <span>{team.openAssignments} open</span>
                      {team.overdueAssignments > 0 && (
                        <span className="font-semibold text-signal">· {team.overdueAssignments} overdue</span>
                      )}
                      <span>· {team.doneAssignments} done</span>
                      <span>
                        · {team.activeRooms} IDE room{team.activeRooms === 1 ? "" : "s"}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Link href={`/teams/${team.slug}`} className="chip">
                      Roster
                    </Link>
                    <Link href={`/coach/teams/${team.slug}`} className={BTN_PRIMARY_SM}>
                      Open plan ▶
                    </Link>
                  </div>
                </div>

                <div className="mt-3 border-t-2 border-line/15 pt-2.5">
                  {team.coaches.length === 0 ? (
                    <p className="font-term text-base text-ink/65">No coach assigned yet.</p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {team.coaches.map((c) => (
                        <div
                          key={c.assignmentId}
                          className="inline-flex items-center gap-2 border-2 border-line bg-panel px-2.5 py-1 text-xs"
                        >
                          <span aria-hidden>🧑‍🏫</span>
                          <span className="font-medium text-ink">
                            {c.name}
                            {c.cfHandle ? ` (@${c.cfHandle})` : ""}
                          </span>
                          <form action={unassignTeamCoachAction}>
                            <input type="hidden" name="teamId" value={team.id} />
                            <input type="hidden" name="coachId" value={c.coachId} />
                            <ConfirmButton
                              title="UNASSIGN TEAM COACH"
                              message={`Unassign ${c.name} from coaching ${team.name}?`}
                              confirmLabel="UNASSIGN"
                              danger
                              className={BTN_DANGER_SM}
                            >
                              Unassign
                            </ConfirmButton>
                          </form>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Window>
    </div>
  );
}
