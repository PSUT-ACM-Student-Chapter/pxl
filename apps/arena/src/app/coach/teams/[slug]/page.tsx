import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { dayMonthFmt, fullDateFmt } from "@/components/format";
import { TEAM_PAIR_MENU } from "@/components/sections";
import { SideMenu, WithSideMenu } from "@/components/SideMenu";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { checkFeature } from "@/lib/policy";
import { getTeamCoachingWorkspace, type TeamCoachAssignmentItem } from "@/lib/team-coaching";
import {
  deleteTeamGoalAction,
  deleteTeamNoteAction,
  removeTeamAssignmentAction,
  toggleTeamAssignmentAction,
  toggleTeamGoalAction,
} from "../actions";
import {
  AddTeamAssignmentForm,
  AddTeamGoalForm,
  AddTeamNoteForm,
  CreateTeamCoachingRoomForm,
} from "../_components/TeamCoachingForms";

export const metadata: Metadata = {
  title: "Team Coaching · PXL Arena",
};

type Tab = (typeof TEAM_PAIR_MENU)[number]["items"][number]["id"];
const TABS: Tab[] = TEAM_PAIR_MENU.flatMap((g) => g.items.map((i) => i.id));

const BTN_PRIMARY_SM =
  "inline-flex min-h-8 cursor-pointer items-center justify-center border-2 border-control bg-acm px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-acm-dark";
const BTN_DANGER_SM =
  "inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 border-2 border-control bg-signal px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] transition-transform hover:opacity-90 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none";

const STATE_BADGE = {
  done: { label: "✓ DONE", cls: "bg-phosphor text-console" },
  overdue: { label: "OVERDUE", cls: "bg-signal text-white" },
  open: { label: "OPEN", cls: "bg-panel text-ink" },
} as const;

const KIND_LABEL = {
  problem: "CF PROBLEM",
  gym: "GYM / VIRTUAL",
  link: "TASK",
} as const;

function AssignmentRow({
  a,
  teamId,
  memberCount,
  writable,
  canEdit,
}: {
  a: TeamCoachAssignmentItem;
  teamId: string;
  memberCount: number;
  writable: boolean;
  canEdit: boolean;
}) {
  const badge = STATE_BADGE[a.state];
  const isManualDone = Boolean(a.doneAt);
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-2 border-line bg-surface p-3.5">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] ${badge.cls}`}>
            {badge.label}
          </span>
          <span className="border-2 border-line bg-panel px-1.5 py-0.5 font-pixel text-[8px] text-ink">
            {KIND_LABEL[a.kind]}
          </span>
          {a.dueAt && (
            <span className="font-mono text-xs text-ink/75">Due {dayMonthFmt.format(a.dueAt)}</span>
          )}
        </div>

        <div className="font-semibold text-title">
          {a.url ? (
            <a href={a.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
              {a.title} ↗
            </a>
          ) : (
            <span>{a.title}</span>
          )}
        </div>

        {a.note && <p className="text-sm text-ink/80">{a.note}</p>}

        {a.problemKey && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
            <span className="font-mono text-ink/70">
              Solved ({a.solvedBy.length}/{memberCount}):
            </span>
            {a.solvedBy.length === 0 ? (
              <span className="font-mono text-ink/55">none yet</span>
            ) : (
              a.solvedBy.map((s) => (
                <span
                  key={s.userId}
                  className="border border-line bg-phosphor px-1.5 py-0.5 font-mono text-[11px] font-semibold text-console"
                >
                  ✓ {s.cfHandle ?? s.name}
                </span>
              ))
            )}
          </div>
        )}
      </div>

      {writable && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(a.solvedBy.length === 0 || isManualDone) && (
            <form action={toggleTeamAssignmentAction}>
              <input type="hidden" name="teamId" value={teamId} />
              <input type="hidden" name="assignmentId" value={a.id} />
              <input type="hidden" name="done" value={isManualDone ? "false" : "true"} />
              <button type="submit" className="chip">
                {isManualDone ? "Reopen" : "✓ Mark done"}
              </button>
            </form>
          )}
          {canEdit && (
            <form action={removeTeamAssignmentAction}>
              <input type="hidden" name="teamId" value={teamId} />
              <input type="hidden" name="assignmentId" value={a.id} />
              <ConfirmButton
                title="REMOVE ASSIGNMENT"
                message={`Remove "${a.title}" from this team's practice set?`}
                confirmLabel="REMOVE"
                danger
                className={BTN_DANGER_SM}
              >
                Remove
              </ConfirmButton>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

export default async function TeamCoachingWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [gate, teamsGate] = await Promise.all([checkFeature("coaching"), checkFeature("teams")]);
  if (!gate.visible) return <FeatureUnavailable title="Coaching" decision={gate} />;

  const user = await requireUser();
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const ws = await getTeamCoachingWorkspace(slug, user);
  if (!ws) notFound();

  const tab: Tab = TABS.includes(sp.tab as Tab) ? (sp.tab as Tab) : "next";
  const writable = gate.access === "full";
  const editable = writable && !ws.team.archivedAt;
  const canCreateIdeRoom = editable && teamsGate.visible && teamsGate.access === "full";

  const overdueItems = ws.assignments.filter((a) => a.state === "overdue");
  const openItems = ws.assignments.filter((a) => a.state === "open");
  const doneCount = ws.assignments.filter((a) => a.state === "done").length;
  const upNext = [...overdueItems, ...openItems].slice(0, 4);

  const menuGroups = TEAM_PAIR_MENU.map((g) => ({
    title: g.title,
    items: g.items.map((item) => {
      if (item.id === "plan") {
        return {
          ...item,
          hint:
            overdueItems.length > 0
              ? `${overdueItems.length} overdue · ${openItems.length} open`
              : `${openItems.length} open · ${doneCount} done`,
        };
      }
      if (item.id === "targets") {
        const doneGoals = ws.goals.filter((g) => g.doneAt).length;
        return { ...item, hint: `${doneGoals}/${ws.goals.length} completed` };
      }
      if (item.id === "notes") {
        const totalNotes = ws.sharedNotes.length + ws.privateNotes.length;
        return { ...item, hint: `${totalNotes} note${totalNotes === 1 ? "" : "s"}` };
      }
      return item;
    }),
  }));

  return (
    <div className="space-y-6">
      {/* Compact Header — matches /coach/[handle] */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5 font-pixel text-[9px]">
            <Link href="/coach?tab=teams" className="text-acm-dark hover:underline">
              ← TEAM COACHING
            </Link>
            <span className="text-ink/40">·</span>
            <Link href={`/teams/${ws.team.slug}`} className="text-acm-dark hover:underline">
              TEAM ROSTER ↗
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-pixel text-base text-title sm:text-lg">{ws.team.name}</h1>
            {ws.team.contestLabel && (
              <span className="border-2 border-line bg-amber px-2 py-0.5 font-pixel text-[9px] text-console">
                {ws.team.contestLabel}
              </span>
            )}
            <span className="border-2 border-line bg-acm px-2 py-0.5 font-pixel text-[9px] text-white">
              {ws.viewerRole === "coach" ? "COACH" : ws.viewerRole === "manager" ? "MANAGER" : "MEMBER"}
            </span>
            {ws.team.archivedAt && (
              <span className="border-2 border-line bg-beige px-2 py-0.5 font-pixel text-[9px] text-console">
                ARCHIVED
              </span>
            )}
          </div>
          {ws.coaches.length > 0 && (
            <p className="text-xs text-ink/75">
              Coach{ws.coaches.length === 1 ? "" : "es"}:{" "}
              <span className="font-medium text-ink">
                {ws.coaches.map((c) => (c.cfHandle ? `${c.name} (@${c.cfHandle})` : c.name)).join(", ")}
              </span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-pixel text-[9px]">
          {overdueItems.length > 0 && (
            <span className="border-2 border-line bg-signal px-2.5 py-1 text-white">
              {overdueItems.length} OVERDUE
            </span>
          )}
          <span className="border-2 border-line bg-panel px-2.5 py-1 text-ink">
            {openItems.length} OPEN
          </span>
          <span className="border-2 border-line bg-phosphor px-2.5 py-1 text-console">
            {doneCount} DONE
          </span>
        </div>
      </div>

      {!writable && <FeatureReadOnlyBanner title="Coaching" decision={gate} />}

      {/* Unified SideMenu workspace (mirrors /coach/[handle]) */}
      <WithSideMenu
        menu={
          <SideMenu
            label="Team coaching sections"
            groups={menuGroups}
            current={tab}
            href={(id) => `/coach/teams/${ws.team.slug}?tab=${id}`}
          />
        }
      >
        {/* ======================== NEXT (OVERVIEW) ======================== */}
        {tab === "next" && (
          <div className="space-y-6">
            {/* Roster + 1:1 Plan links */}
            <Window title={`MEMBERS & 1:1 PLANS (${ws.members.length}/${ws.team.maxSize})`}>
              <div className="space-y-2">
                {ws.members.map((m) => {
                  const canOpenOneOnOne =
                    Boolean(m.cfHandle && m.oneOnOneCoachId) &&
                    (m.oneOnOneCoachId === user.id || m.userId === user.id || ws.canManageSoloCoaching);
                  return (
                    <div
                      key={m.userId}
                      className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface px-3 py-2 text-sm"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        {m.role === "captain" && <span title="Captain">★</span>}
                        <span className="font-medium text-ink">{m.name}</span>
                        {m.cfHandle && (
                          <Link
                            href={`/u/${encodeURIComponent(m.cfHandle)}`}
                            className="font-mono text-xs text-acm-dark hover:underline"
                          >
                            @{m.cfHandle}
                          </Link>
                        )}
                        {m.cfRating != null && (
                          <span className="font-mono text-xs text-ink/65">({m.cfRating})</span>
                        )}
                        {!canOpenOneOnOne && m.oneOnOneCoachName && (
                          <span className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink/75">
                            1:1: {m.oneOnOneCoachName}
                          </span>
                        )}
                      </div>
                      {canOpenOneOnOne && m.cfHandle && (
                        <Link
                          href={`/coach/${encodeURIComponent(m.cfHandle)}`}
                          className="chip"
                        >
                          1:1 Plan ▶
                        </Link>
                      )}
                    </div>
                  );
                })}
              </div>
            </Window>

            {/* Shared PXL IDE Rooms */}
            <Window title={`SHARED PXL IDE ROOMS (${ws.ideRooms.length})`}>
              {ws.ideRooms.length === 0 ? (
                <p className="mb-3 font-term text-lg text-ink/75">
                  No shared IDE rooms yet. Create one below for live team practice.
                </p>
              ) : (
                <div className="mb-3 grid gap-2.5 sm:grid-cols-2">
                  {ws.ideRooms.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-pixel text-[10px] text-title">{r.title}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-ink/65">
                          {dayMonthFmt.format(r.createdAt)}
                        </p>
                      </div>
                      <a
                        href={`/api/ide/launch?room=${encodeURIComponent(r.roomId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={BTN_PRIMARY_SM}
                      >
                        Open IDE ↗
                      </a>
                    </div>
                  ))}
                </div>
              )}

              {canCreateIdeRoom && (
                <details className="border-t-2 border-line/15 pt-2.5">
                  <summary className="cursor-pointer font-pixel text-[9px] text-acm-dark hover:underline">
                    + CREATE NEW TEAM IDE ROOM
                  </summary>
                  <div className="mt-3">
                    <CreateTeamCoachingRoomForm teamId={ws.team.id} />
                  </div>
                </details>
              )}
            </Window>

            {/* Up Next (overdue + open summary) */}
            <Window title={`UP NEXT (${upNext.length})`}>
              {upNext.length === 0 ? (
                <p className="font-term text-lg text-ink/80">
                  All caught up! No overdue or open team tasks right now.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {upNext.map((a) => (
                    <AssignmentRow
                      key={a.id}
                      a={a}
                      teamId={ws.team.id}
                      memberCount={ws.members.length}
                      writable={editable}
                      canEdit={ws.canEdit}
                    />
                  ))}
                </div>
              )}
              <div className="mt-3 flex justify-end">
                <Link href={`/coach/teams/${ws.team.slug}?tab=plan`} className="chip">
                  Full practice set ({ws.assignments.length}) ▶
                </Link>
              </div>
            </Window>
          </div>
        )}

        {/* ======================== PLAN (PRACTICE SET) ======================== */}
        {tab === "plan" && (
          <div className="space-y-6">
            {ws.canEdit && editable && (
              <Window title="ASSIGN PRACTICE ITEM">
                <AddTeamAssignmentForm teamId={ws.team.id} />
              </Window>
            )}

            <Window title={`PRACTICE SET & UPSOLVING (${ws.assignments.length})`}>
              {ws.assignments.length === 0 ? (
                <p className="font-term text-lg text-ink/75">
                  No practice problems or virtual contests assigned yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {ws.assignments.map((a) => (
                    <AssignmentRow
                      key={a.id}
                      a={a}
                      teamId={ws.team.id}
                      memberCount={ws.members.length}
                      writable={editable}
                      canEdit={ws.canEdit}
                    />
                  ))}
                </div>
              )}
            </Window>
          </div>
        )}

        {/* ======================== GOALS ======================== */}
        {tab === "targets" && (
          <Window title={`TEAM GOALS (${ws.goals.length})`}>
            {ws.goals.length === 0 ? (
              <p className="mb-4 font-term text-lg text-ink/75">No team goals set yet.</p>
            ) : (
              <ul className="mb-4 space-y-2">
                {ws.goals.map((g) => (
                  <li
                    key={g.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface px-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      {editable ? (
                        <form action={toggleTeamGoalAction}>
                          <input type="hidden" name="teamId" value={ws.team.id} />
                          <input type="hidden" name="goalId" value={g.id} />
                          <input type="hidden" name="done" value={g.doneAt ? "false" : "true"} />
                          <button
                            type="submit"
                            aria-label={g.doneAt ? "Mark goal incomplete" : "Mark goal complete"}
                            className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center border-2 border-control font-mono text-xs font-bold ${
                              g.doneAt ? "bg-phosphor text-console" : "bg-panel text-ink"
                            }`}
                          >
                            {g.doneAt ? "✓" : ""}
                          </button>
                        </form>
                      ) : (
                        <span
                          className={`inline-flex h-6 w-6 items-center justify-center border-2 border-line font-mono text-xs font-bold ${
                            g.doneAt ? "bg-phosphor text-console" : "bg-panel text-ink"
                          }`}
                        >
                          {g.doneAt ? "✓" : ""}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className={`text-sm font-medium ${g.doneAt ? "text-ink/60 line-through" : "text-ink"}`}>
                          {g.title}
                        </p>
                        {g.dueAt && (
                          <p className="font-mono text-[11px] text-ink/65">
                            Target: {dayMonthFmt.format(g.dueAt)}
                          </p>
                        )}
                      </div>
                    </div>
                    {ws.canEdit && editable && (
                      <form action={deleteTeamGoalAction}>
                        <input type="hidden" name="teamId" value={ws.team.id} />
                        <input type="hidden" name="goalId" value={g.id} />
                        <ConfirmButton
                          title="DELETE GOAL"
                          message={`Delete goal "${g.title}"?`}
                          confirmLabel="DELETE"
                          danger
                          className={BTN_DANGER_SM}
                        >
                          Delete
                        </ConfirmButton>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {ws.canEdit && editable && (
              <div className="border-t-2 border-line/15 pt-4">
                <AddTeamGoalForm teamId={ws.team.id} />
              </div>
            )}
          </Window>
        )}

        {/* ======================== NOTES & FEEDBACK ======================== */}
        {tab === "notes" && (
          <div className="space-y-6">
            <Window title={`SESSION FEEDBACK (${ws.sharedNotes.length})`}>
              {ws.sharedNotes.length === 0 ? (
                <p className="mb-4 font-term text-lg text-ink/75">No session feedback posted yet.</p>
              ) : (
                <div className="mb-4 space-y-2.5">
                  {ws.sharedNotes.map((n) => (
                    <div key={n.id} className="border-2 border-line bg-surface p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/20 pb-1.5 text-xs text-ink/75">
                        <span className="font-medium text-title">
                          {n.authorName ?? "Coach"}
                          {n.authorHandle ? ` (@${n.authorHandle})` : ""}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono">{fullDateFmt.format(n.createdAt)}</span>
                          {ws.canEdit && editable && (
                            <form action={deleteTeamNoteAction}>
                              <input type="hidden" name="teamId" value={ws.team.id} />
                              <input type="hidden" name="noteId" value={n.id} />
                              <ConfirmButton
                                title="DELETE FEEDBACK"
                                message="Delete this session feedback note?"
                                confirmLabel="DELETE"
                                danger
                                className={BTN_DANGER_SM}
                              >
                                Delete
                              </ConfirmButton>
                            </form>
                          )}
                        </div>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-sm text-ink">{n.body}</p>
                    </div>
                  ))}
                </div>
              )}

              {ws.canEdit && editable && <AddTeamNoteForm teamId={ws.team.id} visibility="shared" />}
            </Window>

            {ws.canEdit && (
              <Window
                title={`PRIVATE COACH NOTES (${ws.privateNotes.length})`}
                barProps={{ className: "bg-console text-paper" }}
              >
                <p className="mb-3 font-term text-base text-ink/75">
                  Hidden from team members — visible only to assigned coaches and Team Coaching Managers.
                </p>
                {ws.privateNotes.length === 0 ? (
                  <p className="mb-4 font-term text-lg text-ink/70">No private coach notes yet.</p>
                ) : (
                  <div className="mb-4 space-y-2.5">
                    {ws.privateNotes.map((n) => (
                      <div key={n.id} className="border-2 border-line bg-surface p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/20 pb-1.5 text-xs text-ink/75">
                          <span className="font-medium text-title">
                            {n.authorName ?? "Coach"}
                            {n.authorHandle ? ` (@${n.authorHandle})` : ""}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono">{fullDateFmt.format(n.createdAt)}</span>
                            {editable && (
                              <form action={deleteTeamNoteAction}>
                                <input type="hidden" name="teamId" value={ws.team.id} />
                                <input type="hidden" name="noteId" value={n.id} />
                                <ConfirmButton
                                  title="DELETE PRIVATE NOTE"
                                  message="Delete this private coach note?"
                                  confirmLabel="DELETE"
                                  danger
                                  className={BTN_DANGER_SM}
                                >
                                  Delete
                                </ConfirmButton>
                              </form>
                            )}
                          </div>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-sm text-ink">{n.body}</p>
                      </div>
                    ))}
                  </div>
                )}

                {editable && <AddTeamNoteForm teamId={ws.team.id} visibility="coach_only" />}
              </Window>
            )}
          </div>
        )}
      </WithSideMenu>
    </div>
  );
}
