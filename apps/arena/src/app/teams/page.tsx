import Link from "next/link";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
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
import { CreateTeamForm, InviteResponseButtons, JoinByCodeForm } from "./_components/TeamForms";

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
      className="group block border-[3px] border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] transition-transform hover:-translate-y-0.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="font-pixel text-xs text-title group-hover:underline">{team.name}</h3>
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
            {team.archivedAt && (
              <span className="border-2 border-line bg-beige px-1.5 py-0.5 font-pixel text-[8px] text-console">
                ARCHIVED
              </span>
            )}
          </div>
        </div>
        <span
          className={`shrink-0 border-2 border-line px-2 py-0.5 font-pixel text-[9px] ${
            full ? "bg-phosphor text-console" : "bg-acm text-white"
          }`}
        >
          {totalMembers}/{team.maxSize}
        </span>
      </div>

      {team.bio && <p className="mt-2 line-clamp-2 text-sm text-ink/85">{team.bio}</p>}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {team.members.map((m) => (
          <span
            key={m.userId}
            className="inline-flex items-center gap-1 border-2 border-line bg-panel px-2 py-0.5 text-xs text-ink"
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
            className="inline-flex items-center gap-1 border-2 border-dashed border-line/70 bg-panel/70 px-2 py-0.5 text-xs text-ink/85"
          >
            {m.role === "captain" && (
              <span title="Captain" aria-label="Captain">
                ★
              </span>
            )}
            <span className="font-medium">{m.name}</span>
            {m.cfHandle && <span className="font-mono text-[11px] text-acm-dark">@{m.cfHandle}</span>}
            <span className="border border-line/50 bg-surface px-1 py-px font-pixel text-[7px] text-ink/75">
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
  searchParams: Promise<{ q?: string }>;
}) {
  const gate = await checkFeature("teams");
  if (!gate.visible) return <FeatureUnavailable title="Teams" decision={gate} />;

  const sp = await searchParams;
  const query = sp.q?.trim() ?? "";
  const user = await currentUser();
  const isManager = await canManageTeams(user);

  const [myTeams, pendingInvites, publicTeams] = await Promise.all([
    user ? listMyTeams(user.id) : Promise.resolve([]),
    user ? listPendingInvitesForUser(user.id) : Promise.resolve([]),
    listPublicTeams(query || undefined),
  ]);

  const activeMyTeams = myTeams.filter((t) => !t.archivedAt);
  const archivedMyTeams = myTeams.filter((t) => t.archivedAt);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-pixel text-base text-title sm:text-lg">TEAMS</h1>
          <p className="mt-1 font-term text-xl text-acm-dark">
            &gt; form competition teams, keep verified PSUT rosters ready, and practice in shared PXL IDE rooms.
          </p>
        </div>
        {isManager && (
          <Link href="/teams/manage" className="btn">
            TEAMS MANAGER &amp; CSV ↗
          </Link>
        )}
      </div>

      {!(gate.access === "full") && <FeatureReadOnlyBanner title="Teams" decision={gate} />}

      {/* Pending invites */}
      {user && pendingInvites.length > 0 && (
        <Window title={`PENDING TEAM INVITES (${pendingInvites.length})`} barProps={{ className: "bg-amber text-console" }}>
          <div className="space-y-3">
            {pendingInvites.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 border-[3px] border-line bg-surface p-3"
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
                    {inv.visibility === "private" && (
                      <span className="border-2 border-line bg-console px-1.5 py-0.5 font-pixel text-[8px] text-paper">
                        PRIVATE
                      </span>
                    )}
                    {inv.contestLabel && (
                      <span className="border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] text-console">
                        {inv.contestLabel}
                      </span>
                    )}
                    <span className="border-2 border-line bg-panel px-1.5 py-0.5 font-pixel text-[8px] text-ink">
                      {inv.memberCount}/{inv.maxSize} MEMBERS
                    </span>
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

      {/* Signed-in workspace: My Teams + Create / Join */}
      {user ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <Window title={`MY TEAMS (${activeMyTeams.length})`}>
              {activeMyTeams.length === 0 ? (
                <p className="font-term text-lg text-ink/80">
                  You aren&apos;t on any active team yet. Create one on the right or join with a teammate&apos;s code.
                </p>
              ) : (
                <div className="grid gap-3">
                  {activeMyTeams.map((t) => (
                    <TeamCard key={t.id} team={t} />
                  ))}
                </div>
              )}

              {archivedMyTeams.length > 0 && (
                <details className="mt-4 border-t-2 border-line/30 pt-3">
                  <summary className="cursor-pointer font-pixel text-[9px] text-ink/75 hover:text-title">
                    ARCHIVED TEAMS ({archivedMyTeams.length})
                  </summary>
                  <div className="mt-3 grid gap-3 opacity-80">
                    {archivedMyTeams.map((t) => (
                      <TeamCard key={t.id} team={t} />
                    ))}
                  </div>
                </details>
              )}
            </Window>
          </div>

          {(gate.access === "full") && (
            <div className="space-y-6 lg:col-span-5">
              <Window title="JOIN WITH A CODE">
                <JoinByCodeForm />
              </Window>
              <Window title="FORM A NEW TEAM">
                <CreateTeamForm />
              </Window>
            </div>
          )}
        </div>
      ) : (
        <Window title="SIGN IN TO FORM OR JOIN A TEAM">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-term text-lg text-ink">
              Sign in with your PSUT Google account to create teams, accept invites, and launch shared PXL IDE rooms.
            </p>
            <Link href="/login?next=/teams" className="btn !px-4 !py-2.5 !text-[10px]">
              SIGN IN ▶
            </Link>
          </div>
        </Window>
      )}

      {/* Public directory */}
      <Window title={`PUBLIC TEAMS DIRECTORY (${publicTeams.length})`}>
        <form method="GET" action="/teams" className="mb-4 flex flex-wrap items-stretch gap-2">
          <input
            type="search"
            name="q"
            defaultValue={query}
            placeholder="Filter by team name or contest label (e.g. PCPC)..."
            className="field min-w-48 flex-1 text-sm"
          />
          <button type="submit" className="btn !px-4 !py-2 !text-[10px]">
            FILTER
          </button>
          {query && (
            <Link href="/teams" className="chip">
              Clear
            </Link>
          )}
        </form>

        {publicTeams.length === 0 ? (
          <p className="font-term text-lg text-ink/75">
            {query ? `No public teams match "${query}".` : "No public teams yet — be the first to form one!"}
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {publicTeams.map((t) => (
              <TeamCard key={t.id} team={t} />
            ))}
          </div>
        )}
      </Window>
    </div>
  );
}
