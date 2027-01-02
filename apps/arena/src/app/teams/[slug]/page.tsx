import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { fullDateFmt } from "@/components/format";
import { Tabs } from "@/components/Tabs";
import { Window } from "@pxl/ui/window";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { serverNow } from "@/lib/clock";
import { checkFeature } from "@/lib/policy";
import { getSingleTeamAnalysis } from "@/lib/team-analytics";
import { canManageTeamCoaching, listCoachesForTeam } from "@/lib/team-coaching";
import {
  getTeamDetail,
  listActiveMembersForInvite,
  type FullExternalTeamMember,
  type FullTeamMember,
} from "@/lib/teams";
import {
  archiveIdeRoomAction,
  cancelInviteAction,
  removeExternalMemberAction,
  setJoinCodeAction,
  setTeamArchivedAction,
} from "../actions";
import { TeamAnalysisPanel } from "../_components/TeamAnalysisPanel";
import {
  CopyJoinLinkButton,
  CopyTextButton,
  CreateIdeRoomForm,
  EditTeamForm,
  InviteMemberForm,
  LeaveTeamForm,
  MemberManageButtons,
} from "../_components/TeamForms";

export default async function TeamDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string; window?: string }>;
}) {
  const gate = await checkFeature("teams");
  if (!gate.visible) return <FeatureUnavailable title="Teams" decision={gate} />;

  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const tab = sp.tab === "analysis" ? "analysis" : "overview";
  const windowDays: 30 | 90 | 0 = sp.window === "90" ? 90 : sp.window === "all" ? 0 : 30;

  const user = await currentUser();
  const team = await getTeamDetail(slug, user);
  if (!team) notFound();

  const [origin, inviteCandidates, assignedCoaches, isTeamCoachingManager, nowMs] = await Promise.all([
    team.canSeePrivate && team.joinCode ? baseUrl() : Promise.resolve(""),
    tab === "overview" && team.canManage && !team.archivedAt && gate.access === "full"
      ? listActiveMembersForInvite(team.id)
      : Promise.resolve([]),
    listCoachesForTeam(team.id),
    canManageTeamCoaching(user),
    tab === "analysis" ? serverNow() : Promise.resolve(0),
  ]);

  const joinUrl = team.joinCode ? `${origin}/teams/join/${team.joinCode}` : "";
  const totalMembers = team.members.length + team.externalMembers.length;
  const isFull = totalMembers >= team.maxSize;
  const isAssignedCoach = Boolean(user && assignedCoaches.some((c) => c.coachId === user.id));
  const canOpenCoaching = Boolean(team.viewerRole || isAssignedCoach || isTeamCoachingManager);
  const canSeeCoachingStats = Boolean(canOpenCoaching || team.isManager);
  const canCreateRoom = Boolean(
    (team.viewerRole || team.isManager || isAssignedCoach || isTeamCoachingManager) &&
      !team.archivedAt &&
      gate.access === "full",
  );

  const analysis =
    tab === "analysis"
      ? await getSingleTeamAnalysis(team.id, {
          windowDays,
          includeCoaching: canSeeCoachingStats,
          now: new Date(nowMs),
          preloadedCoaches: assignedCoaches.map((c) => ({ id: c.coachId, name: c.name, cfHandle: c.cfHandle })),
          preloadedActiveIdeRooms: team.ideRooms.length,
        })
      : null;

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/teams" className="font-pixel text-[9px] text-acm-dark hover:underline">
            ← ALL TEAMS
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="font-pixel text-base text-title sm:text-lg">{team.name}</h1>
            {team.contestLabel && (
              <span className="border-2 border-line bg-amber px-2 py-0.5 font-pixel text-[9px] text-console">
                {team.contestLabel}
              </span>
            )}
            <span
              className={`border-2 border-line px-2 py-0.5 font-pixel text-[9px] ${
                team.visibility === "private" ? "bg-console text-paper" : "bg-sky text-ink"
              }`}
            >
              {team.visibility.toUpperCase()}
            </span>
            {team.archivedAt && (
              <span className="border-2 border-line bg-beige px-2 py-0.5 font-pixel text-[9px] text-console">
                ARCHIVED
              </span>
            )}
          </div>
          {team.bio && <p className="mt-2 max-w-2xl text-sm text-ink/90">{team.bio}</p>}
          {assignedCoaches.length > 0 && (
            <p className="mt-1.5 font-mono text-xs text-ink/80">
              Coach{assignedCoaches.length === 1 ? "" : "es"}:{" "}
              {assignedCoaches.map((c) => (c.cfHandle ? `${c.name} (@${c.cfHandle})` : c.name)).join(", ")}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`border-[3px] border-line px-3 py-1.5 font-pixel text-[10px] ${
              isFull ? "bg-phosphor text-console" : "bg-panel text-ink"
            }`}
          >
            {totalMembers}/{team.maxSize} MEMBERS
          </span>
          {canOpenCoaching && (
            <Link
              href={`/coach/teams/${team.slug}`}
              className="inline-flex min-h-8 items-center justify-center border-2 border-control bg-acm px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-acm-dark"
            >
              Coaching workspace ▶
            </Link>
          )}
          {team.isManager && (
            <Link href="/teams/manage" className="chip">
              Manager view
            </Link>
          )}
        </div>
      </div>

      {!(gate.access === "full") && <FeatureReadOnlyBanner title="Teams" decision={gate} />}

      <Tabs
        label="Team sections"
        tabs={[
          {
            href: `/teams/${team.slug}`,
            icon: "👥",
            label: "Roster & Rooms",
            count: totalMembers,
            current: tab === "overview",
          },
          {
            href: `/teams/${team.slug}?tab=analysis`,
            icon: "📈",
            label: "Team Analysis",
            current: tab === "analysis",
          },
        ]}
      />

      {tab === "analysis" && analysis ? (
        <TeamAnalysisPanel slug={team.slug} analysis={analysis} canOpenCoaching={canOpenCoaching} />
      ) : (
        <>
          {/* Roster */}
          <Window title={`TEAM ROSTER (${totalMembers}/${team.maxSize})`}>
        {team.canSeePrivate && (
          <p className="mb-3 font-term text-base text-ink/80">
            Student IDs are automatically extracted from each member&apos;s PSUT email. Private roster details are visible only to team members and managers.
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-[3px] border-line font-pixel text-[9px] uppercase text-title">
                <th className="py-2 pr-3">Member</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2 pr-3">CF Handle</th>
                <th className="py-2 pr-3">Rating</th>
                <th className="py-2 pr-3">Batch</th>
                {team.canSeePrivate && (
                  <>
                    <th className="py-2 pr-3">Student ID</th>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Discord</th>
                  </>
                )}
                {team.canManage && (gate.access === "full") && <th className="py-2">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-line/20">
              {team.members.map((m) => {
                const full = team.canSeePrivate ? (m as FullTeamMember) : null;
                return (
                  <tr key={m.userId} className="align-top">
                    <td className="py-2.5 pr-3 font-medium text-ink">{m.name}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] ${
                          m.role === "captain" ? "bg-amber text-console" : "bg-panel text-ink"
                        }`}
                      >
                        {m.role === "captain" ? "★ CAPTAIN" : "MEMBER"}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs whitespace-nowrap">
                      {m.cfHandle ? (
                        <span className="inline-flex items-center">
                          <Link href={`/u/${encodeURIComponent(m.cfHandle)}`} className="text-acm-dark hover:underline">
                            {m.cfHandle}
                          </Link>
                          <CopyTextButton value={m.cfHandle} label="Copy handle" />
                        </span>
                      ) : (
                        <span className="text-ink/50">not linked</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs">{m.cfRating ?? "—"}</td>
                    <td className="py-2.5 pr-3 font-mono text-xs">{m.batch ?? "—"}</td>
                    {full && (
                      <>
                        <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-title">
                          {full.studentId ?? <span className="font-normal text-ink/50">—</span>}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-xs text-ink/85">{full.email}</td>
                        <td className="py-2.5 pr-3 text-xs">
                          {full.discordLinked ? (
                            <span className="border border-line bg-phosphor px-1.5 py-0.5 font-pixel text-[8px] text-console">
                              LINKED
                            </span>
                          ) : (
                            <span className="text-ink/50">—</span>
                          )}
                        </td>
                      </>
                    )}
                    {team.canManage && (gate.access === "full") && (
                      <td className="py-2.5">
                        {m.userId !== user?.id || team.isManager ? (
                          <MemberManageButtons
                            teamId={team.id}
                            targetUserId={m.userId}
                            targetName={m.name}
                            targetRole={m.role}
                            canTransfer={team.canManage}
                          />
                        ) : (
                          <span className="text-xs text-ink/50">you</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {team.externalMembers.map((m) => {
                const full = team.canSeePrivate ? (m as FullExternalTeamMember) : null;
                return (
                  <tr key={`ext:${m.id}`} className="align-top bg-panel/35">
                    <td className="py-2.5 pr-3 font-medium text-ink">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{m.name}</span>
                        <span
                          title="Not signed up on PXL Arena yet — automatically links when they sign in with their PSUT email."
                          className="border border-dashed border-line/70 bg-surface px-1.5 py-0.5 font-pixel text-[7px] text-ink/75"
                        >
                          EXTERNAL
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] ${
                          m.role === "captain" ? "bg-amber text-console" : "bg-panel text-ink"
                        }`}
                      >
                        {m.role === "captain" ? "★ CAPTAIN" : "MEMBER"}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs whitespace-nowrap">
                      {m.cfHandle ? (
                        <span className="inline-flex items-center">
                          <span>{m.cfHandle}</span>
                          <CopyTextButton value={m.cfHandle} label="Copy handle" />
                        </span>
                      ) : (
                        <span className="text-ink/50">—</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-ink/50">—</td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-ink/50">—</td>
                    {full && (
                      <>
                        <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-title">
                          {full.studentId ?? <span className="font-normal text-ink/50">—</span>}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-xs text-ink/85">
                          {full.email ?? <span className="text-ink/50">—</span>}
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-ink/50">not on Arena</td>
                      </>
                    )}
                    {team.canManage && (gate.access === "full") && (
                      <td className="py-2.5">
                        <form action={removeExternalMemberAction}>
                          <input type="hidden" name="teamId" value={team.id} />
                          <input type="hidden" name="externalMemberId" value={m.id} />
                          <ConfirmButton
                            message={`Remove ${m.name} (external) from ${team.name}?`}
                            danger
                            className="border-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px] text-signal hover:bg-rose/10"
                          >
                            REMOVE
                          </ConfirmButton>
                        </form>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {team.externalMembers.length > 0 && (
          <p className="mt-3 font-term text-sm text-ink/70">
            External teammates don&apos;t have a PXL Arena account yet — they&apos;ll automatically link to this team once they sign in with their matching email or PSUT student ID.
          </p>
        )}

        {team.viewerRole && (gate.access === "full") && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t-2 border-line/25 pt-3">
            <p className="font-term text-base text-ink/75">
              {team.viewerRole === "captain" && team.members.length > 1
                ? "As captain, transfer captaincy to a teammate above before leaving."
                : team.members.length === 1
                  ? "Leaving as the last member will archive this team."
                  : "Need to step off this team?"}
            </p>
            <LeaveTeamForm teamId={team.id} isLastMember={team.members.length === 1} />
          </div>
        )}
      </Window>

      {/* Shared PXL IDE Rooms (members, assigned coaches, & managers) */}
      {(team.canSeePrivate || isAssignedCoach || isTeamCoachingManager) && (
        <Window title={`SHARED PXL IDE ROOMS (${team.ideRooms.length})`}>
          <p className="mb-3 font-term text-base text-ink/85">
            Spin up a private, team-only PXL IDE room for a practice contest or gym session. Only team members, assigned coaches, and managers can open and edit it from Arena.
          </p>

          {canCreateRoom && (
            <div className="mb-4">
              <CreateIdeRoomForm teamId={team.id} />
            </div>
          )}

          {team.ideRooms.length === 0 ? (
            <p className="font-term text-base text-ink/65">No active IDE rooms yet.</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {team.ideRooms.map((room) => {
                const isActiveParticipant = Boolean(team.viewerRole || isAssignedCoach);
                const canArchiveRoom = Boolean(
                  gate.access === "full" &&
                    (team.canManage ||
                      isAssignedCoach ||
                      isTeamCoachingManager ||
                      (isActiveParticipant && user && room.createdById === user.id)),
                );
                return (
                  <div
                    key={room.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-[3px] border-line bg-surface p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-pixel text-[10px] text-title">{room.title}</p>
                      <p className="mt-0.5 font-term text-sm text-ink/70">
                        Created {fullDateFmt.format(room.createdAt)}
                        {room.createdByName ? ` by ${room.createdByName}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <a
                        href={`/api/ide/launch?room=${encodeURIComponent(room.roomId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-8 items-center justify-center gap-1 border-2 border-control bg-acm px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] transition-transform hover:bg-acm-dark active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                      >
                        Open IDE ↗
                      </a>
                      {canArchiveRoom && (
                        <form action={archiveIdeRoomAction}>
                          <input type="hidden" name="teamId" value={team.id} />
                          <input type="hidden" name="ideRoomId" value={room.id} />
                          <ConfirmButton
                            title="ARCHIVE IDE ROOM"
                            message={`Archive "${room.title}"? It will be hidden from the team's active IDE rooms list.`}
                            confirmLabel="ARCHIVE"
                            danger
                            buttonTitle="Archive room"
                            className="inline-flex min-h-8 cursor-pointer items-center justify-center border-2 border-control bg-signal px-2.5 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
                          >
                            ✕
                          </ConfirmButton>
                        </form>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Window>
      )}

      {/* Invites & Join Link (members see join link; captain/manager can manage) */}
      {team.canSeePrivate && !team.archivedAt && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Window title="SHAREABLE JOIN LINK">
            {isFull ? (
              <div className="space-y-2">
                <p className="font-term text-base text-signal">
                  Team limit reached ({team.members.length}/{team.maxSize}) — join link and code are disabled.
                </p>
                <p className="font-term text-base text-ink/75">
                  Raise Max Size in Team Settings or remove a member to re-enable joining.
                </p>
              </div>
            ) : team.joinCode ? (
              <div className="space-y-3">
                <p className="font-term text-base text-ink/85">
                  Anyone signed in to Arena with this code or link can join while slots are open ({team.members.length}/{team.maxSize}).
                </p>
                <CopyJoinLinkButton joinUrl={joinUrl} code={team.joinCode} />
                {team.canManage && (gate.access === "full") && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <form action={setJoinCodeAction}>
                      <input type="hidden" name="teamId" value={team.id} />
                      <input type="hidden" name="mode" value="rotate" />
                      <ConfirmButton
                        title="ROTATE JOIN CODE"
                        message="Generate a new join code? The previous join link and code will stop working immediately."
                        confirmLabel="ROTATE CODE"
                        danger={false}
                        className="chip"
                      >
                        ↻ Rotate code
                      </ConfirmButton>
                    </form>
                    <form action={setJoinCodeAction}>
                      <input type="hidden" name="teamId" value={team.id} />
                      <input type="hidden" name="mode" value="disable" />
                      <ConfirmButton
                        title="DISABLE JOIN LINK"
                        message="Disable the shareable join link? Teammates will only be able to join via direct invite until you re-enable it."
                        confirmLabel="DISABLE"
                        danger
                        className="inline-flex min-h-8 cursor-pointer items-center justify-center border-2 border-control bg-signal px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
                      >
                        Disable link
                      </ConfirmButton>
                    </form>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="font-term text-base text-ink/75">Join-by-link is currently disabled for this team.</p>
                {team.canManage && (gate.access === "full") && (
                  <form action={setJoinCodeAction}>
                    <input type="hidden" name="teamId" value={team.id} />
                    <input type="hidden" name="mode" value="rotate" />
                    <ConfirmButton
                      title="ENABLE JOIN LINK?"
                      message={`Enable a join-by-link code for "${team.name}"? Anyone with the link will be able to join the team until disabled.`}
                      confirmLabel="ENABLE JOIN LINK"
                      danger={false}
                      className="inline-flex min-h-8 cursor-pointer items-center justify-center border-2 border-control bg-acm px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-acm-dark"
                    >
                      Enable join link
                    </ConfirmButton>
                  </form>
                )}
              </div>
            )}
          </Window>

          {team.canManage && (gate.access === "full") && (
            <Window title={`INVITE TEAMMATES (${team.pendingInvites.length} PENDING)`}>
              {isFull ? (
                <p className="font-term text-base text-signal">
                  Team limit reached ({team.members.length}/{team.maxSize}) — direct invites are disabled. Raise Max Size in settings or remove a member to invite someone new.
                </p>
              ) : (
                <InviteMemberForm teamId={team.id} candidates={inviteCandidates} />
              )}

              {team.pendingInvites.length > 0 && (
                <div className="mt-4 space-y-2 border-t-2 border-line/25 pt-3">
                  <p className="font-pixel text-[9px] text-title">PENDING INVITES</p>
                  {team.pendingInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface px-3 py-2 text-sm"
                    >
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="font-medium">{inv.inviteeName}</span>
                        {inv.inviteeHandle && (
                          <span className="ml-1 inline-flex items-center font-mono text-xs text-acm-dark">
                            @{inv.inviteeHandle}
                            <CopyTextButton value={inv.inviteeHandle} label="Copy handle" />
                          </span>
                        )}
                        <span className="ml-1 font-mono text-xs text-ink/60">{inv.inviteeEmail}</span>
                      </div>
                      <form action={cancelInviteAction}>
                        <input type="hidden" name="teamId" value={team.id} />
                        <input type="hidden" name="inviteId" value={inv.id} />
                        <ConfirmButton
                          title="CANCEL INVITE"
                          message={`Cancel the pending invite for ${inv.inviteeName}?`}
                          confirmLabel="CANCEL INVITE"
                          danger
                          className="inline-flex min-h-8 cursor-pointer items-center justify-center border-2 border-control bg-signal px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
                        >
                          Cancel
                        </ConfirmButton>
                      </form>
                    </div>
                  ))}
                </div>
              )}
            </Window>
          )}
        </div>
      )}

      {/* Team Settings & Archive (captain or manager) */}
      {team.canManage && (gate.access === "full") && (
        <Window title="TEAM SETTINGS">
          <EditTeamForm
            team={{
              id: team.id,
              name: team.name,
              contestLabel: team.contestLabel,
              bio: team.bio,
              maxSize: team.maxSize,
              visibility: team.visibility,
            }}
          />

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t-2 border-line/25 pt-4">
            <div>
              <p className="font-pixel text-[9px] text-title">
                {team.archivedAt ? "RESTORE THIS TEAM" : "ARCHIVE THIS TEAM"}
              </p>
              <p className="mt-0.5 font-term text-base text-ink/75">
                {team.archivedAt
                  ? "Restoring re-opens the team for invites and IDE rooms."
                  : "Archived teams stay in club history and manager exports, but stop accepting new members."}
              </p>
            </div>
            <form action={setTeamArchivedAction}>
              <input type="hidden" name="teamId" value={team.id} />
              <input type="hidden" name="archived" value={team.archivedAt ? "false" : "true"} />
              {team.archivedAt ? (
                <ConfirmButton
                  title="RESTORE TEAM?"
                  message={`Restore "${team.name}"? It will re-open for invites and collaborative IDE rooms.`}
                  confirmLabel="RESTORE TEAM"
                  danger={false}
                  className="btn !px-4 !py-2 !text-[10px]"
                >
                  RESTORE TEAM
                </ConfirmButton>
              ) : (
                <ConfirmButton
                  title="ARCHIVE TEAM"
                  message={`Archive "${team.name}"? It will stop accepting new members and IDE rooms until restored.`}
                  confirmLabel="ARCHIVE TEAM"
                  danger
                  className="inline-flex min-h-8 cursor-pointer items-center justify-center border-2 border-control bg-signal px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
                >
                  Archive team
                </ConfirmButton>
              )}
            </form>
          </div>
        </Window>
      )}
        </>
      )}
    </div>
  );
}
