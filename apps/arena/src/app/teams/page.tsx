import Link from "next/link";
import { Empty } from "@/components/Empty";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Tabs } from "@/components/Tabs";
import { Badge, Button, ButtonLink, FilterBar, PageHeader } from "@/components/ui";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { checkFeature } from "@/lib/policy";
import {
  canManageTeams,
  listMyTeams,
  listPendingInvitesForUser,
  listPublicTeams,
  type TeamSummary,
} from "@/lib/teams";
import { InviteResponseButtons } from "./_components/TeamForms";
import { CreateTeamButton, JoinTeamButton, TeamModals } from "./_components/TeamModals";

export const metadata = {
  title: "Teams · PXL Arena",
  description: "Form PSUT ACM competition teams, track verified rosters, and open shared PXL IDE rooms.",
};

function TeamCard({ team }: { team: TeamSummary }) {
  const totalMembers = team.members.length + team.externalMembers.length;
  const full = totalMembers >= team.maxSize;
  return (
    <Link
      href={`/teams/${team.slug}`}
      className="group block rounded-[2px] border-2 border-line-soft bg-surface p-4 shadow-[var(--shadow-pixel-sm)] transition-[transform,border-color] hover:-translate-y-0.5 hover:border-control"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="font-pixel text-xs text-title group-hover:underline">{team.name}</h3>
            {team.contestLabel && <Badge tone="warning">{team.contestLabel}</Badge>}
            {team.visibility === "private" && <Badge tone="neutral">Private</Badge>}
            {team.archivedAt && <Badge tone="neutral">Archived</Badge>}
          </div>
        </div>
        <Badge tone={full ? "success" : "info"}>
          {totalMembers}/{team.maxSize}
        </Badge>
      </div>

      {team.bio && <p className="mt-2 line-clamp-2 text-sm text-ink/80">{team.bio}</p>}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {team.members.map((m) => (
          <span
            key={m.userId}
            className="inline-flex items-center gap-1 rounded-[2px] border border-line-soft bg-subtle px-2 py-0.5 text-xs text-ink"
          >
            {m.role === "captain" && (
              <span title="Captain" aria-label="Captain">
                ★
              </span>
            )}
            <span className="font-medium">{m.name}</span>
            {m.cfHandle && <span className="font-mono text-[11px] text-acm-dark">@{m.cfHandle}</span>}
          </span>
        ))}
        {team.externalMembers.map((m) => (
          <span
            key={`ext:${m.id}`}
            title="External teammate (not on Arena yet)"
            className="inline-flex items-center gap-1 rounded-[2px] border border-dashed border-line-soft bg-subtle/70 px-2 py-0.5 text-xs text-ink/80"
          >
            {m.role === "captain" && (
              <span title="Captain" aria-label="Captain">
                ★
              </span>
            )}
            <span className="font-medium">{m.name}</span>
            {m.cfHandle && <span className="font-mono text-[11px] text-acm-dark">@{m.cfHandle}</span>}
            <span className="rounded-[2px] border border-line-soft bg-surface px-1 py-px font-mono text-[10px] text-ink/70">
              EXT
            </span>
          </span>
        ))}
      </div>
    </Link>
  );
}

export default async function TeamsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tab?: string }>;
}) {
  const gate = await checkFeature("teams");
  if (!gate.visible) return <FeatureUnavailable title="Teams" decision={gate} />;

  const sp = await searchParams;
  const query = sp.q?.trim() ?? "";
  const user = await currentUser();
  const isManager = await canManageTeams(user);
  const activeTab: "mine" | "directory" =
    !user || sp.tab === "directory" || (query.length > 0 && sp.tab !== "mine") ? "directory" : "mine";

  const [myTeams, pendingInvites, publicTeams] = await Promise.all([
    user && activeTab === "mine" ? listMyTeams(user.id) : Promise.resolve([]),
    user ? listPendingInvitesForUser(user.id) : Promise.resolve([]),
    activeTab === "directory" ? listPublicTeams(query || undefined) : Promise.resolve([]),
  ]);

  const activeMyTeams = myTeams.filter((t) => !t.archivedAt);
  const archivedMyTeams = myTeams.filter((t) => t.archivedAt);

  const directorySection = (
    <Window title={`Public Teams Directory (${publicTeams.length})`}>
      <form method="GET" action="/teams" className="mb-4">
        <input type="hidden" name="tab" value="directory" />
        <FilterBar>
          <input
            type="search"
            name="q"
            defaultValue={query}
            aria-label="Filter public teams"
            placeholder="Filter by team name or contest label (e.g. PCPC)..."
            className="field min-w-48 flex-1 text-sm"
          />
          <Button type="submit" variant="secondary" size="sm">
            Filter
          </Button>
          {query && (
            <ButtonLink href="/teams?tab=directory" variant="ghost" size="sm">
              Clear
            </ButtonLink>
          )}
        </FilterBar>
      </form>

      {publicTeams.length === 0 ? (
        <Empty
          action={
            query
              ? { href: "/teams?tab=directory", label: "Clear filter", variant: "secondary" }
              : !user
                ? { href: "/login?next=/teams", label: "Sign in to form a team" }
                : undefined
          }
          actionNode={!query && user && gate.access === "full" ? <CreateTeamButton label="+ Form the first team" /> : undefined}
        >
          {query ? `No public teams match "${query}".` : "No public teams yet — be the first to form one!"}
        </Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {publicTeams.map((t) => (
            <TeamCard key={t.id} team={t} />
          ))}
        </div>
      )}
    </Window>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teams"
        subtitle="Form competition teams, keep verified PSUT rosters ready, and practice in shared PXL IDE rooms."
        actions={
          <>
            {isManager && (
              <ButtonLink href="/teams/manage" variant="ghost" size="sm">
                Manage &amp; CSV ↗
              </ButtonLink>
            )}
            {user ? (
              gate.access === "full" && <TeamModals />
            ) : (
              <ButtonLink href="/login?next=/teams" variant="primary" size="sm">
                Sign in
              </ButtonLink>
            )}
          </>
        }
      />

      {gate.access !== "full" && <FeatureReadOnlyBanner title="Teams" decision={gate} />}

      {user && pendingInvites.length > 0 && (
        <Window title={`Pending Team Invites (${pendingInvites.length})`} barProps={{ className: "bg-amber text-console" }}>
          <div className="space-y-3">
            {pendingInvites.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-line-soft bg-surface p-3"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    {inv.visibility === "private" ? (
                      <span className="font-pixel text-xs text-title">{inv.teamName}</span>
                    ) : (
                      <Link href={`/teams/${inv.teamSlug}`} className="font-pixel text-xs text-title hover:underline">
                        {inv.teamName}
                      </Link>
                    )}
                    {inv.visibility === "private" && <Badge tone="neutral">Private</Badge>}
                    {inv.contestLabel && <Badge tone="warning">{inv.contestLabel}</Badge>}
                    <Badge tone="info">
                      {inv.memberCount}/{inv.maxSize} members
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-ink/80">
                    Invited by{" "}
                    <span className="font-medium">
                      {inv.invitedByName ?? "a teammate"}
                      {inv.invitedByHandle ? ` (@${inv.invitedByHandle})` : ""}
                    </span>
                  </p>
                </div>
                {gate.access === "full" && <InviteResponseButtons inviteId={inv.id} />}
              </div>
            ))}
          </div>
        </Window>
      )}

      {user ? (
        <div className="space-y-4">
          <Tabs
            label="Team views"
            tabs={[
              {
                icon: "👥",
                label: "My Teams",
                href: "/teams",
                current: activeTab === "mine",
                count: activeTab === "mine" ? activeMyTeams.length : undefined,
              },
              {
                icon: "🌐",
                label: "Public Directory",
                href: query ? `/teams?tab=directory&q=${encodeURIComponent(query)}` : "/teams?tab=directory",
                current: activeTab === "directory",
                count: activeTab === "directory" ? publicTeams.length : undefined,
              },
            ]}
          />

          {activeTab === "mine" ? (
            <Window title={`My Teams (${activeMyTeams.length})`}>
              {activeMyTeams.length === 0 ? (
                <Empty
                  actionNode={
                    gate.access === "full" ? (
                      <>
                        <CreateTeamButton />
                        <JoinTeamButton />
                      </>
                    ) : undefined
                  }
                  action={gate.access !== "full" ? { href: "/teams?tab=directory", label: "Browse public teams" } : undefined}
                >
                  You aren&apos;t on any active team yet. Form a team or join one with an invite code.
                </Empty>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {activeMyTeams.map((t) => (
                    <TeamCard key={t.id} team={t} />
                  ))}
                </div>
              )}

              {archivedMyTeams.length > 0 && (
                <details className="mt-4 border-t border-line-soft pt-3">
                  <summary className="cursor-pointer font-mono text-xs font-semibold text-ink/75 hover:text-title">
                    Archived teams ({archivedMyTeams.length})
                  </summary>
                  <div className="mt-3 grid gap-3 opacity-80 md:grid-cols-2">
                    {archivedMyTeams.map((t) => (
                      <TeamCard key={t.id} team={t} />
                    ))}
                  </div>
                </details>
              )}
            </Window>
          ) : (
            directorySection
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <Window title="Form or Join a Team">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink/85">
                Sign in with your PSUT Google account to create teams, accept invites, and launch shared PXL IDE rooms.
              </p>
              <ButtonLink href="/login?next=/teams" variant="primary" size="sm">
                Sign in
              </ButtonLink>
            </div>
          </Window>
          {directorySection}
        </div>
      )}
    </div>
  );
}
