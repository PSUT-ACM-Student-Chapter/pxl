import Link from "next/link";
import { ConfirmButton } from "@/components/ConfirmButton";
import { dayMonthFmt } from "@/components/format";
import { Badge, ButtonLink, Card } from "@/components/ui";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import type { CoachedTeamCard, managerTeamPoolList } from "@/lib/team-coaching";
import { unassignTeamCoachAction } from "../actions";
import { AssignTeamCoachForm } from "./TeamCoachingForms";

type ManagerTeamPoolEntry = Awaited<ReturnType<typeof managerTeamPoolList>>[number];

const BTN_DANGER_SM =
  "inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[2px] border-2 border-control bg-signal px-2.5 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] transition-transform hover:opacity-90 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none";

/** Content for `/coach/manage?tab=teams`. */
export function TeamCoachingManageTab({
  teams,
  eligibleCoaches,
  teamPool = [],
  writable = true,
}: {
  teams: CoachedTeamCard[];
  eligibleCoaches: { id: string; name: string; cfHandle: string | null }[];
  teamPool?: ManagerTeamPoolEntry[];
  writable?: boolean;
}) {
  const coachedCount = teams.filter((t) => t.coaches.length > 0).length;
  const uncoachedCount = teams.length - coachedCount;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card padding="sm" className="bg-panel">
          <p className="font-pixel text-[8px] text-ink/70">ACTIVE TEAMS</p>
          <p className="mt-1 font-term text-3xl leading-none font-bold text-title">{teams.length}</p>
        </Card>
        <Card padding="sm" className="bg-panel">
          <p className="font-pixel text-[8px] text-ink/70">COACHED</p>
          <p className="mt-1 font-term text-3xl leading-none font-bold text-title">{coachedCount}</p>
        </Card>
        <Card padding="sm" className="bg-panel">
          <p className="font-pixel text-[8px] text-ink/70">UNASSIGNED</p>
          <p className="mt-1 font-term text-3xl leading-none font-bold text-title">{uncoachedCount}</p>
        </Card>
        <Card padding="sm" className={teamPool.length > 0 ? "bg-amber/15" : "bg-panel"}>
          <p className="font-pixel text-[8px] text-ink/70">IN TEAM POOL</p>
          <p className="mt-1 font-term text-3xl leading-none font-bold text-title">{teamPool.length}</p>
        </Card>
      </div>

      {teamPool.length > 0 && (
        <Window title={`TEAM_POOL (${teamPool.length})`}>
          <ul className="divide-y divide-line-soft">
            {teamPool.map((t) => (
              <li key={t.teamId} className="flex flex-wrap items-start justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link href={`/coach/teams/${t.slug}`} className="font-semibold text-title hover:underline">
                      {t.name}
                    </Link>
                    {t.contestLabel && <Badge tone="warning">{t.contestLabel}</Badge>}
                    <span className="text-xs text-ink/65">waiting since {dayMonthFmt.format(t.joinedAt)}</span>
                  </div>
                  {t.note && <UserText className="text-xs text-ink/80" text={t.note} />}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Badge tone={t.pendingOffers === 0 ? "warning" : "info"}>
                    {t.pendingOffers === 0
                      ? "No offers yet"
                      : `Offered by ${t.pendingCoaches.join(", ")}`}
                  </Badge>
                  <ButtonLink href={`/coach/teams/${t.slug}`} variant="ghost" size="sm">
                    Open
                  </ButtonLink>
                </div>
              </li>
            ))}
          </ul>
        </Window>
      )}

      {writable && (
        <details
          open={uncoachedCount > 0}
          className="group rounded-[2px] border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 hover:bg-panel/60">
            <span className="font-pixel text-[10px] text-title">ASSIGN A TEAM COACH</span>
            <span className="inline-block font-mono text-xs text-ink/65 transition-transform group-open:rotate-180" aria-hidden>
              ▾
            </span>
          </summary>
          <div className="border-t-2 border-line-soft p-4">
            <AssignTeamCoachForm
              teams={teams.map((t) => ({ id: t.id, name: t.name, contestLabel: t.contestLabel }))}
              coaches={eligibleCoaches}
            />
          </div>
        </details>
      )}

      <Window title={`ALL ACTIVE TEAMS (${teams.length})`}>
        {teams.length === 0 ? (
          <p className="font-term text-lg text-ink/75">No active teams yet.</p>
        ) : (
          <div className="space-y-3">
            {teams.map((team) => (
              <Card key={team.id} padding="sm" className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        href={`/coach/teams/${team.slug}`}
                        className="font-pixel text-xs text-title hover:underline"
                      >
                        {team.name}
                      </Link>
                      {team.contestLabel && <Badge tone="warning">{team.contestLabel}</Badge>}
                      {team.visibility === "private" && <Badge tone="neutral">Private</Badge>}
                      <Badge tone="neutral">
                        {team.members.length}/{team.maxSize} members
                      </Badge>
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
                    <ButtonLink href={`/teams/${team.slug}`} variant="ghost" size="sm">
                      Roster
                    </ButtonLink>
                    <ButtonLink href={`/coach/teams/${team.slug}`} variant="primary" size="sm">
                      Open plan
                    </ButtonLink>
                  </div>
                </div>

                <div className="border-t border-line-soft pt-2.5">
                  {team.coaches.length === 0 ? (
                    <p className="text-xs text-ink/65">No coach assigned yet (team can self-coach or join the pool).</p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {team.coaches.map((c) => (
                        <div
                          key={c.assignmentId}
                          className="inline-flex items-center gap-2 rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs"
                        >
                          <span aria-hidden>🧑‍🏫</span>
                          <span className="font-medium text-ink">
                            {c.name}
                            {c.cfHandle ? ` (@${c.cfHandle})` : ""}
                          </span>
                          {writable && (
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
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </Window>
    </div>
  );
}
