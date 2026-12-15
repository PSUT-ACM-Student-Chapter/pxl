import Link from "next/link";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { checkFeature } from "@/lib/policy";
import { getTeamByJoinCode } from "@/lib/teams";
import { JoinByCodeForm } from "../../_components/TeamForms";

export const metadata = {
  title: "Join Team · PXL Arena",
};

export default async function JoinTeamPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const gate = await checkFeature("teams");
  if (!gate.visible) return <FeatureUnavailable title="Teams" decision={gate} />;

  const { code } = await params;
  const [user, team] = await Promise.all([currentUser(), getTeamByJoinCode(code)]);

  if (!team) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <Window title="INVALID JOIN LINK">
          <p className="font-term text-lg text-ink">
            This join link is invalid, expired, or has been rotated by the team captain.
          </p>
          <div className="mt-4">
            <Link href="/teams" className="btn">
              ← BACK TO TEAMS
            </Link>
          </div>
        </Window>
      </div>
    );
  }

  const alreadyMember = Boolean(user && team.members.some((m) => m.userId === user.id));
  const totalMembers = team.members.length + team.externalMembers.length;
  const isFull = totalMembers >= team.maxSize;
  const showRosterPreview =
    team.visibility === "public" || alreadyMember || (Boolean(user) && !isFull && !team.archivedAt);

  return (
    <div className="mx-auto max-w-xl space-y-6">
      {!(gate.access === "full") && <FeatureReadOnlyBanner title="Teams" decision={gate} />}

      <Window title="TEAM INVITE LINK">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-pixel text-base text-title">{team.name}</h1>
            {team.contestLabel && (
              <span className="border-2 border-line bg-amber px-2 py-0.5 font-pixel text-[9px] text-console">
                {team.contestLabel}
              </span>
            )}
            <span className="border-2 border-line bg-panel px-2 py-0.5 font-pixel text-[9px] text-ink">
              {totalMembers}/{team.maxSize} MEMBERS
            </span>
          </div>

          {showRosterPreview && team.bio && <p className="text-sm text-ink/85">{team.bio}</p>}

          {showRosterPreview && (
            <div>
              <p className="font-pixel text-[9px] text-title">CURRENT ROSTER</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {team.members.map((m) => (
                  <span
                    key={m.userId}
                    className="inline-flex items-center gap-1 border-2 border-line bg-panel px-2 py-0.5 text-xs"
                  >
                    {m.role === "captain" && <span title="Captain">★</span>}
                    <span className="font-medium">{m.name}</span>
                    {m.cfHandle && <span className="font-mono text-acm-dark">@{m.cfHandle}</span>}
                  </span>
                ))}
                {team.externalMembers.map((m) => (
                  <span
                    key={`ext:${m.id}`}
                    className="inline-flex items-center gap-1 border-2 border-dashed border-line/70 bg-panel/70 px-2 py-0.5 text-xs text-ink/85"
                  >
                    {m.role === "captain" && <span title="Captain">★</span>}
                    <span className="font-medium">{m.name}</span>
                    {m.cfHandle && <span className="font-mono text-acm-dark">@{m.cfHandle}</span>}
                    <span className="border border-line/50 bg-surface px-1 py-px font-pixel text-[7px] text-ink/75">
                      EXT
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="border-t-2 border-line/25 pt-4">
            {team.archivedAt ? (
              <p className="font-term text-lg text-signal">This team is archived and no longer accepting members.</p>
            ) : !user ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-term text-lg text-ink">Sign in with your PSUT account to join this team.</p>
                <Link href={`/login?next=${encodeURIComponent(`/teams/join/${code}`)}`} className="btn">
                  SIGN IN TO JOIN ▶
                </Link>
              </div>
            ) : alreadyMember ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-term text-lg text-ink">You&apos;re already a member of this team.</p>
                <Link href={`/teams/${team.slug}`} className="btn">
                  OPEN TEAM PAGE ▶
                </Link>
              </div>
            ) : isFull ? (
              <p className="font-term text-lg text-signal">
                This team is already full ({team.maxSize}/{team.maxSize}).
              </p>
            ) : !(gate.access === "full") ? (
              <p className="font-term text-lg text-ink/75">Teams are currently in read-only mode.</p>
            ) : (
              <JoinByCodeForm initialCode={code.toUpperCase()} />
            )}
          </div>
        </div>
      </Window>
    </div>
  );
}
