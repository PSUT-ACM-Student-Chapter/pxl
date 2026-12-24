import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { dayMonthFmt, fullDateFmt } from "@/components/format";
import { TEAM_PAIR_MENU } from "@/components/sections";
import { Badge, Button, ButtonLink, Card, Inset } from "@/components/ui";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { isActiveCoach, coachRow, myTrainees } from "@/lib/coaching";
import { checkFeature } from "@/lib/policy";
import { getSingleTeamAnalysis } from "@/lib/team-analytics";
import {
  getTeamCoachingWorkspace,
  listTeamsCoachedByUser,
  type TeamCoachAssignmentItem,
} from "@/lib/team-coaching";
import { TeamAnalysisPanel } from "../../../teams/_components/TeamAnalysisPanel";
import { CoachingWorkspaceShell, type SwitcherEntity } from "../../_components/CoachingWorkspaceShell";
import { GoalFormDialog, UnifiedGoalList, type UnifiedGoalDisplayItem } from "../../_components/UnifiedGoals";
import {
  deleteTeamNoteAction,
  removeTeamAssignmentAction,
  toggleTeamAssignmentAction,
} from "../actions";
import {
  AddTeamAssignmentDialog,
  AddTeamNoteDialog,
  CreateTeamIdeRoomDialog,
  PasteTeamListDialog,
  TeamPoolPanel,
} from "../_components/TeamCoachingForms";

export const metadata: Metadata = {
  title: "Team Coaching · PXL Arena",
};

type Tab = (typeof TEAM_PAIR_MENU)[number]["items"][number]["id"];
const TABS: Tab[] = TEAM_PAIR_MENU.flatMap((g) => g.items.map((i) => i.id));

const STATE_BADGE = {
  done: { label: "✓ Done", tone: "success" as const },
  overdue: { label: "Overdue", tone: "danger" as const },
  open: { label: "Open", tone: "neutral" as const },
};

const KIND_LABEL = {
  problem: "CF Problem",
  gym: "Virtual / Gym",
  link: "Task / Link",
} as const;

function AssignmentCard({
  a,
  teamId,
  memberCount,
  writable,
  canRemove,
  canToggle,
}: {
  a: TeamCoachAssignmentItem;
  teamId: string;
  memberCount: number;
  writable: boolean;
  canRemove: boolean;
  canToggle: boolean;
}) {
  const badge = STATE_BADGE[a.state];
  const isManualDone = Boolean(a.doneAt);

  return (
    <Card padding="sm" className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={badge.tone}>{badge.label}</Badge>
          <Badge tone="neutral">{KIND_LABEL[a.kind]}</Badge>
          {a.source === "team" && <Badge tone="info">Team</Badge>}
          {a.dueAt && <span className="font-mono text-[11px] text-ink/65">Due {dayMonthFmt.format(a.dueAt)}</span>}
        </div>

        <div className="text-sm font-semibold text-title">
          {a.url ? (
            <a href={a.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
              {a.title} ↗
            </a>
          ) : (
            <span>{a.title}</span>
          )}
        </div>

        {a.note && <p className="text-xs text-ink/80">{a.note}</p>}

        {a.problemKey && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
            <span className="font-mono text-[11px] text-ink/65">
              Solved ({a.solvedBy.length}/{memberCount}):
            </span>
            {a.solvedBy.length === 0 ? (
              <span className="font-mono text-[11px] text-ink/55">none yet</span>
            ) : (
              a.solvedBy.map((s) => (
                <Badge key={s.userId} tone="success">
                  ✓ {s.cfHandle ?? s.name}
                </Badge>
              ))
            )}
          </div>
        )}
      </div>

      {writable && (canToggle || canRemove) && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {canToggle && (a.solvedBy.length === 0 || isManualDone) && (
            <form action={toggleTeamAssignmentAction}>
              <input type="hidden" name="teamId" value={teamId} />
              <input type="hidden" name="assignmentId" value={a.id} />
              <input type="hidden" name="done" value={isManualDone ? "false" : "true"} />
              <Button type="submit" variant="secondary" size="sm">
                {isManualDone ? "Reopen" : "✓ Done"}
              </Button>
            </form>
          )}
          {canRemove && (
            <form action={removeTeamAssignmentAction}>
              <input type="hidden" name="teamId" value={teamId} />
              <input type="hidden" name="assignmentId" value={a.id} />
              <ConfirmButton
                title="Remove Practice Item"
                message={`Remove "${a.title}" from this team's practice set?`}
                confirmLabel="Remove"
                danger
                className="inline-flex min-h-8 cursor-pointer items-center justify-center rounded-[2px] border border-signal/60 bg-surface px-2.5 py-1 text-xs font-semibold text-signal hover:bg-signal/10"
              >
                Remove
              </ConfirmButton>
            </form>
          )}
        </div>
      )}
    </Card>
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
  const [{ slug }, sp, nowMs] = await Promise.all([params, searchParams, serverNow()]);
  const ws = await getTeamCoachingWorkspace(slug, user);
  if (!ws) notFound();

  const now = new Date(nowMs);
  const tab: Tab = TABS.includes(sp.tab as Tab) ? (sp.tab as Tab) : "next";
  const writable = gate.access === "full";
  const editable = writable && !ws.team.archivedAt;
  const canCreateIdeRoom = editable && teamsGate.visible && teamsGate.access === "full";
  const hasCoach = ws.coaches.length > 0;

  // Cross-entity switcher for coaches (jump between all coached teams & 1:1 trainees!) + Team Analysis on PROGRESS tab
  const [coachEntry, analysis] = await Promise.all([
    ws.viewerRole === "coach" ? coachRow(user.id) : Promise.resolve(null),
    tab === "progress"
      ? getSingleTeamAnalysis(ws.team.id, {
          windowDays: 30,
          includeCoaching: true,
          now,
          preloadedCoaches: ws.coaches.map((c) => ({ id: c.coachId, name: c.name, cfHandle: c.cfHandle })),
          preloadedActiveIdeRooms: ws.ideRooms.length,
        })
      : Promise.resolve(null),
  ]);

  let switcher: SwitcherEntity[] = [];
  if (ws.viewerRole === "coach" || isActiveCoach(coachEntry)) {
    const [myTeamsCoached, mySoloTrainees] = await Promise.all([
      listTeamsCoachedByUser(user.id),
      myTrainees(user.id),
    ]);
    switcher = [
      ...myTeamsCoached.map((t) => ({
        kind: "team" as const,
        key: `team:${t.slug}`,
        label: t.name,
        contestLabel: t.contestLabel,
        href: `/coach/teams/${t.slug}?tab=${tab}`,
      })),
      ...mySoloTrainees.flatMap((t) =>
        t.handle
          ? [
              {
                kind: "solo" as const,
                key: `solo:${t.handle}`,
                label: t.handle,
                rating: t.rating,
                href: `/coach/${encodeURIComponent(t.handle)}?tab=${tab}`,
              },
            ]
          : [],
      ),
    ];
  }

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
        const doneGoals = ws.goals.filter((g) => g.progress.done).length;
        return { ...item, hint: `${doneGoals}/${ws.goals.length} completed` };
      }
      if (item.id === "notes") {
        const totalNotes = ws.sharedNotes.length + ws.privateNotes.length;
        return { ...item, hint: `${totalNotes} note${totalNotes === 1 ? "" : "s"}` };
      }
      return item;
    }),
  }));

  const goalItems: UnifiedGoalDisplayItem[] = ws.goals.map((g) => ({
    id: g.id,
    kind: g.kind,
    title: g.title,
    source: g.source,
    dueLabel: g.dueAt ? dayMonthFmt.format(g.dueAt) : null,
    late: !g.progress.done && Boolean(g.dueAt && g.dueAt <= now),
    doneAt: g.doneAt ? g.doneAt.toISOString() : null,
    progress: g.progress,
    canEdit: ws.canEdit || (ws.canEditTeamSelf && g.source === "team"),
  }));

  const roleLabel =
    ws.viewerRole === "coach"
      ? "Team Coach"
      : ws.viewerRole === "manager"
        ? "Manager"
        : hasCoach
          ? "Team Member"
          : "Self-Coached";

  return (
    <CoachingWorkspaceShell
      breadcrumbs={[
        { label: "Coaching", href: "/coach" },
        { label: ws.team.name },
      ]}
      title={ws.team.name}
      subtitle={
        hasCoach
          ? `Coach${ws.coaches.length === 1 ? "" : "es"}: ${ws.coaches.map((c) => (c.cfHandle ? `${c.name} (@${c.cfHandle})` : c.name)).join(", ")}`
          : "Self-coached team workspace — all members can set goals, practice sets, and shared notes."
      }
      roleLabel={roleLabel}
      roleTone={ws.viewerRole === "coach" ? "accent" : hasCoach ? "neutral" : "info"}
      extraBadges={
        <>
          {ws.team.contestLabel && <Badge tone="warning">{ws.team.contestLabel}</Badge>}
          {ws.team.archivedAt && <Badge tone="neutral">Archived</Badge>}
          {overdueItems.length > 0 && <Badge tone="danger">{overdueItems.length} overdue</Badge>}
        </>
      }
      actions={
        <ButtonLink href={`/teams/${ws.team.slug}`} variant="secondary" size="sm">
          Team roster ↗
        </ButtonLink>
      }
      switcher={switcher}
      currentEntityKey={`team:${ws.team.slug}`}
      menuGroups={menuGroups}
      currentTab={tab}
      tabHref={(id) => `/coach/teams/${ws.team.slug}?tab=${id}`}
    >
      {!writable && <FeatureReadOnlyBanner title="Coaching" decision={gate} />}

      {/* Uncoached team: clean Pool & Offers bar on NEXT */}
      {tab === "next" && !hasCoach && (
        <TeamPoolPanel
          teamId={ws.team.id}
          teamName={ws.team.name}
          isCaptain={ws.isCaptain}
          writable={editable}
          poolEntry={ws.poolEntry}
          offers={ws.pendingOffers}
          openCoaches={ws.openCoaches}
        />
      )}

      {/* ======================== NEXT (OVERVIEW) ======================== */}
      {tab === "next" && (
        <div className="space-y-5">
          {/* Compact Team Roster + 1:1 Plan Links */}
          <Window title={`Roster (${ws.members.length}/${ws.team.maxSize})`}>
            <div className="grid gap-2 sm:grid-cols-2">
              {ws.members.map((m) => {
                const canOpenOneOnOne =
                  Boolean(m.cfHandle && m.oneOnOneCoachId) &&
                  (m.oneOnOneCoachId === user.id || m.userId === user.id || ws.canManageSoloCoaching);
                return (
                  <Card key={m.userId} padding="sm" className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-sm">
                        {m.role === "captain" && <span title="Captain">★</span>}
                        <span className="font-semibold text-title">{m.name}</span>
                        {m.cfHandle && (
                          <Link
                            href={`/u/${encodeURIComponent(m.cfHandle)}`}
                            className="font-mono text-xs text-acm-dark hover:underline"
                          >
                            @{m.cfHandle}
                          </Link>
                        )}
                      </div>
                      {m.cfRating != null && (
                        <p className="font-mono text-[11px] text-ink/65">Rating {m.cfRating}</p>
                      )}
                    </div>
                    {canOpenOneOnOne && m.cfHandle ? (
                      <ButtonLink href={`/coach/${encodeURIComponent(m.cfHandle)}`} variant="secondary" size="sm">
                        1:1 Plan ▶
                      </ButtonLink>
                    ) : m.oneOnOneCoachName ? (
                      <Badge tone="neutral">1:1: {m.oneOnOneCoachName}</Badge>
                    ) : null}
                  </Card>
                );
              })}
            </div>
          </Window>

          {/* Shared PXL IDE Rooms (with clean Dialog trigger) */}
          <Window
            title={`Shared PXL IDE Rooms (${ws.ideRooms.length})`}
            barRight={canCreateIdeRoom ? <CreateTeamIdeRoomDialog teamId={ws.team.id} /> : undefined}
          >
            {ws.ideRooms.length === 0 ? (
              <Inset tone="neutral" className="text-sm text-ink/75">
                No shared IDE rooms yet. Spin one up for live team virtuals or coaching sessions.
              </Inset>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {ws.ideRooms.map((r) => (
                  <Card key={r.id} padding="sm" className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-title">{r.title}</p>
                      <p className="font-mono text-[11px] text-ink/65">{dayMonthFmt.format(r.createdAt)}</p>
                    </div>
                    <ButtonLink
                      href={`/api/ide/launch?room=${encodeURIComponent(r.roomId)}`}
                      external
                      variant="primary"
                      size="sm"
                    >
                      Open IDE ↗
                    </ButtonLink>
                  </Card>
                ))}
              </div>
            )}
          </Window>

          {/* Up Next */}
          <Window
            title={`Up Next (${upNext.length})`}
            barRight={
              <ButtonLink href={`/coach/teams/${ws.team.slug}?tab=plan`} variant="ghost" size="sm">
                Full plan ({ws.assignments.length}) ▶
              </ButtonLink>
            }
          >
            {upNext.length === 0 ? (
              <Inset tone="success" className="text-sm">
                All caught up! No overdue or open practice items right now.
              </Inset>
            ) : (
              <div className="space-y-2.5">
                {upNext.map((a) => (
                  <AssignmentCard
                    key={a.id}
                    a={a}
                    teamId={ws.team.id}
                    memberCount={ws.members.length}
                    writable={editable}
                    canRemove={ws.canEdit || (ws.canEditTeamSelf && a.source === "team")}
                    canToggle={ws.canEdit || (ws.canEditTeamSelf && (a.source === "team" || a.kind !== "problem"))}
                  />
                ))}
              </div>
            )}
          </Window>
        </div>
      )}

      {/* ======================== PLAN (PRACTICE SET) ======================== */}
      {tab === "plan" && (
        <Window
          title={`Practice Set (${doneCount}/${ws.assignments.length} done)`}
          barRight={
            ws.canEditTeamSelf && editable ? (
              <div className="flex flex-wrap items-center gap-2">
                <PasteTeamListDialog teamId={ws.team.id} />
                <AddTeamAssignmentDialog
                  teamId={ws.team.id}
                  triggerLabel={ws.canEdit ? "+ Add item" : "+ Add team item"}
                />
              </div>
            ) : undefined
          }
        >
          {ws.assignments.length === 0 ? (
            <Inset tone="neutral" className="text-sm text-ink/75">
              {ws.canEditTeamSelf && editable ? (
                <>
                  No practice problems, virtual gyms, or links added yet. Click{" "}
                  <strong>{ws.canEdit ? "+ Add item" : "+ Add team item"}</strong> or{" "}
                  <strong>Paste list</strong> to get started.
                </>
              ) : (
                "No practice problems, virtual gyms, or links added yet."
              )}
            </Inset>
          ) : (
            <div className="space-y-2.5">
              {ws.assignments.map((a) => (
                <AssignmentCard
                  key={a.id}
                  a={a}
                  teamId={ws.team.id}
                  memberCount={ws.members.length}
                  writable={editable}
                  canRemove={ws.canEdit || (ws.canEditTeamSelf && a.source === "team")}
                  canToggle={ws.canEdit || (ws.canEditTeamSelf && (a.source === "team" || a.kind !== "problem"))}
                />
              ))}
            </div>
          )}
        </Window>
      )}

      {/* ======================== TARGETS (UNIFIED GOALS #386) ======================== */}
      {tab === "targets" && (
        <Window
          title={`Team Goals (${ws.goals.length})`}
          barRight={
            ws.canEditTeamSelf && editable ? (
              <GoalFormDialog
                scope="team"
                teamId={ws.team.id}
                options={ws.goalFormOptions}
                triggerLabel={ws.canEdit ? "+ Add goal" : "+ Add team goal"}
                noteLabel={
                  ws.canEdit
                    ? "Set auto-tracked HIIT, virtual contest, filtered solve, TLE, or custom goals for the team."
                    : "Added as a Team goal — everyone on the team and your coach can track progress together."
                }
              />
            ) : undefined
          }
        >
          <UnifiedGoalList
            scope="team"
            teamId={ws.team.id}
            goals={goalItems}
            writable={editable}
            emptyText="No team goals yet. Try adding a HIIT edition, virtual contest target, or DP solve goal!"
          />
        </Window>
      )}

      {/* ======================== PROGRESS (TEAM ANALYTICS!) ======================== */}
      {tab === "progress" && (
        analysis ? (
          <TeamAnalysisPanel slug={ws.team.slug} analysis={analysis} canOpenCoaching={false} />
        ) : (
          <Window title="Team Progress">
            <Inset tone="neutral" className="text-sm text-ink/75">
              Team analytics will appear once members link their Codeforces handles.
            </Inset>
          </Window>
        )
      )}

      {/* ======================== NOTES & TEAM PLAYBOOK ======================== */}
      {tab === "notes" && (
        <div className="space-y-5">
          <Window
            title={`Shared Feedback & Team Playbook (${ws.sharedNotes.length})`}
            barRight={
              ws.canEditTeamSelf && editable ? (
                <AddTeamNoteDialog
                  teamId={ws.team.id}
                  visibility="shared"
                  triggerLabel={ws.canEdit ? "+ Post feedback" : "+ Add team note"}
                />
              ) : undefined
            }
          >
            {ws.sharedNotes.length === 0 ? (
              <Inset tone="neutral" className="text-sm text-ink/75">
                No shared notes yet. Post virtual takeaways, topic ownership, or coach session feedback.
              </Inset>
            ) : (
              <div className="space-y-2.5">
                {ws.sharedNotes.map((n) => {
                  const canDelete = editable && (ws.canEdit || (ws.canEditTeamSelf && n.source === "team"));
                  return (
                    <Card key={n.id} padding="sm" className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft pb-1.5 text-xs text-ink/70">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-title">
                            {n.authorName ?? "Member"}
                            {n.authorHandle ? ` (@${n.authorHandle})` : ""}
                          </span>
                          <Badge tone={n.source === "team" ? "info" : "accent"}>
                            {n.source === "team" ? "Team note" : "Coach"}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono">{fullDateFmt.format(n.createdAt)}</span>
                          {canDelete && (
                            <form action={deleteTeamNoteAction}>
                              <input type="hidden" name="teamId" value={ws.team.id} />
                              <input type="hidden" name="noteId" value={n.id} />
                              <ConfirmButton
                                title="Delete Note"
                                message="Delete this shared note?"
                                confirmLabel="Delete"
                                danger
                                className="cursor-pointer font-mono text-xs text-signal hover:underline"
                              >
                                Delete
                              </ConfirmButton>
                            </form>
                          )}
                        </div>
                      </div>
                      <p className="whitespace-pre-wrap text-sm text-ink">{n.body}</p>
                    </Card>
                  );
                })}
              </div>
            )}
          </Window>

          {ws.canEdit && (
            <Window
              title={`Private Coach Notes (${ws.privateNotes.length})`}
              barProps={{ className: "bg-console text-paper" }}
              barRight={
                editable ? (
                  <AddTeamNoteDialog
                    teamId={ws.team.id}
                    visibility="coach_only"
                    triggerLabel="+ Private note"
                    triggerVariant="secondary"
                  />
                ) : undefined
              }
            >
              <p className="mb-3 text-xs text-ink/70">
                Hidden from team members — visible only to assigned coaches and Team Coaching Managers.
              </p>
              {ws.privateNotes.length === 0 ? (
                <Inset tone="neutral" className="text-sm text-ink/75">
                  No private coach notes yet.
                </Inset>
              ) : (
                <div className="space-y-2.5">
                  {ws.privateNotes.map((n) => (
                    <Card key={n.id} padding="sm" className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft pb-1.5 text-xs text-ink/70">
                        <span className="font-semibold text-title">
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
                                title="Delete Private Note"
                                message="Delete this private coach note?"
                                confirmLabel="Delete"
                                danger
                                className="cursor-pointer font-mono text-xs text-signal hover:underline"
                              >
                                Delete
                              </ConfirmButton>
                            </form>
                          )}
                        </div>
                      </div>
                      <p className="whitespace-pre-wrap text-sm text-ink">{n.body}</p>
                    </Card>
                  ))}
                </div>
              )}
            </Window>
          )}
        </div>
      )}
    </CoachingWorkspaceShell>
  );
}
