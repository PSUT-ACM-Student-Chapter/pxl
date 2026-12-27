import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { Empty } from "@/components/Empty";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Flash } from "@/components/Flash";
import { weekdayTimeFmt } from "@/components/format";
import { PlayerPxl } from "@/components/PlayerPxl";
import { Pxl } from "@/components/Pxl";
import { SubmitButton } from "@/components/SubmitButton";
import { Tabs } from "@/components/Tabs";
import { Badge, ButtonLink, PageHeader, type BadgeTone } from "@/components/ui";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { getNotifyConfig, previewScopeReach } from "@/lib/notify";
import { checkFeature, currentPolicy } from "@/lib/policy";
import {
  canCreateTournament,
  getTournamentCreatorRoles,
  listTournaments,
  processDueTournamentSlots,
} from "@/lib/tournaments";
import { contestMetaBadges } from "@/lib/contests-unified-rules";
import { saveCreatorRolesAction } from "./actions";
import { CreateTournamentForm } from "./CreateTournamentForm";

export const metadata: Metadata = { title: "Tournaments · PXL Arena" };

const STATUS_TONE: Record<string, BadgeTone> = {
  draft: "neutral",
  registration: "warning",
  running: "danger",
  finished: "success",
  cancelled: "neutral",
};

type TournamentRow = Awaited<ReturnType<typeof listTournaments>>[number];

function ratingGateLabel(t: TournamentRow) {
  if (t.minRating != null && t.maxRating != null) return `${t.minRating}–${t.maxRating}`;
  if (t.maxRating != null) return `≤ ${t.maxRating} (Div 2 / Beginners)`;
  if (t.minRating != null) return `≥ ${t.minRating}`;
  return "Open (All Ratings)";
}

function TournamentCard({ t, canManage }: { t: TournamentRow; canManage: boolean }) {
  const totalBank = t.pool.easy + t.pool.medium + t.pool.hard;
  const metaBadges = contestMetaBadges("tournament", t.deliveryMode, t.venue, t.problemSource);
  return (
    <div className="flex flex-col justify-between gap-4 rounded-[2px] border-2 border-line-soft bg-surface p-4 shadow-[var(--shadow-pixel-sm)] transition-colors hover:border-control">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={STATUS_TONE[t.status] ?? "neutral"} className="uppercase">
                {t.status === "running" ? "● LIVE" : t.status}
              </Badge>
              <Badge tone="neutral" className="uppercase">
                {t.format} · {t.maxPlayers}P
              </Badge>
              {metaBadges.map((b) => (
                <Badge key={b.label} tone={b.tone}>
                  {b.label}
                </Badge>
              ))}
              {t.arenaRated && <Badge tone="info">ARENA RATED</Badge>}
            </div>
            <Link href={`/tournaments/${t.id}`} className="block font-pixel text-sm leading-snug text-title hover:underline">
              {t.title}
            </Link>
          </div>
          <PlayerPxl
            seed={t.winnerHandle ?? t.title}
            size={44}
            crown={t.status === "finished"}
            mood={t.status === "finished" ? "happy" : t.status === "running" ? "wow" : "idle"}
          />
        </div>

        {t.description && <p className="text-xs text-ink/80">{t.description}</p>}

        <div className="flex flex-wrap gap-1.5 text-xs">
          <Badge tone="info">{ratingGateLabel(t)}</Badge>
          <Badge tone="neutral">
            👥 {t.playerCount}/{t.maxPlayers}
          </Badge>
          <Badge tone="neutral">⏱ {t.matchDurationMin}m duels</Badge>
        </div>

        {t.startsAt && <div className="text-xs text-ink/70">Kickoff: {weekdayTimeFmt.format(t.startsAt)}</div>}
        {t.winnerHandle && <div className="font-mono text-sm font-semibold text-title">🏆 Champion: {t.winnerHandle}</div>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
        {canManage ? (
          <Link
            href={`/tournaments/${t.id}?tab=bank`}
            className="flex items-center gap-1.5 rounded-[2px] border border-line-soft bg-subtle px-2 py-1 text-xs font-semibold text-ink hover:border-control"
            title="Manage this bracket's Easy / Medium / Hard problem bank"
          >
            <span>📚 Bank ({totalBank})</span>
            <span className="text-ink/70">
              🟢{t.pool.easy} 🟡{t.pool.medium} 🔴{t.pool.hard}
            </span>
          </Link>
        ) : (
          <span className="text-xs text-ink/65">Auto-seeded by CF rating</span>
        )}
        <ButtonLink
          href={`/tournaments/${t.id}`}
          variant={t.status === "registration" || t.status === "running" ? "primary" : "secondary"}
          size="sm"
        >
          {t.status === "registration" ? "Join lobby ▶" : t.status === "running" ? "Live tree ▶" : "View"}
        </ButtonLink>
      </div>
    </div>
  );
}

export default async function TournamentsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; ok?: string; err?: string }>;
}) {
  const gate = await checkFeature("tournaments");
  if (!gate.visible) return <FeatureUnavailable title="Tournaments" decision={gate} />;
  const sp = await searchParams;
  const [me, policy] = await Promise.all([currentUser(), currentPolicy()]);
  const canManageAll = policy.can("tournaments.manage");
  const [canCreate, creatorRoles, all] = await Promise.all([
    canManageAll ? Promise.resolve(true) : canCreateTournament(me),
    canManageAll ? getTournamentCreatorRoles() : Promise.resolve([]),
    listTournaments(),
  ]);

  const tab = canCreate && gate.writable && sp.tab === "create" ? "create" : "brackets";
  const [memberReach, notifyGlobal] =
    tab === "create"
      ? await Promise.all([previewScopeReach("all", { category: "events" }), getNotifyConfig()])
      : [null, null];
  after(() => processDueTournamentSlots().catch((e) => console.error("[tournaments] tick failed", e)));

  const active = all.filter((t) => t.status === "registration" || t.status === "running" || t.status === "draft");
  const past = all.filter((t) => t.status === "finished" || t.status === "cancelled");

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="Tournaments" decision={gate} />
      <PageHeader
        icon={<Pxl mood="happy" size={56} />}
        title="Tournaments"
        subtitle="Knockout & Swiss brackets, Kahoot-style PXL lobbies, live trees, and Arena duels."
        actions={
          <>
            <ButtonLink href="/contests?tab=club&kind=tournament" variant="ghost" size="sm">
              ← All Contests
            </ButtonLink>
            {canCreate && gate.writable && tab === "brackets" && (
              <ButtonLink href="/tournaments?tab=create" variant="primary" size="sm">
                + Create bracket
              </ButtonLink>
            )}
          </>
        }
      />

      {sp.ok && <Flash kind="ok">{sp.ok}</Flash>}
      {sp.err && <Flash kind="error">{sp.err}</Flash>}

      {canCreate && gate.writable && (
        <Tabs
          label="Tournaments"
          tabs={[
            { icon: "🏆", label: "Brackets", href: "/tournaments", current: tab === "brackets", count: active.length },
            { icon: "+", label: "Create Bracket", href: "/tournaments?tab=create", current: tab === "create" },
          ]}
        />
      )}

      {tab === "brackets" && (
        <div className="space-y-6">
          <Window title={`Active Brackets (${active.length})`} tour="tournaments-list">
            {active.length === 0 ? (
              <Empty
                mood="idle"
                action={canCreate && gate.writable ? { href: "/tournaments?tab=create", label: "+ Create a bracket" } : undefined}
              >
                No active tournaments right now. Watch #contest-announcements on Discord!
              </Empty>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {active.map((t) => (
                  <TournamentCard key={t.id} t={t} canManage={Boolean(me && (canManageAll || t.createdBy === me.id))} />
                ))}
              </div>
            )}
          </Window>

          {past.length > 0 && (
            <Window title={`Hall of Fame (${past.length})`}>
              <div className="grid gap-4 md:grid-cols-2">
                {past.map((t) => (
                  <TournamentCard key={t.id} t={t} canManage={Boolean(me && (canManageAll || t.createdBy === me.id))} />
                ))}
              </div>
            </Window>
          )}

          {canManageAll && gate.writable && (
            <Window title="Creator Permissions">
              <form action={saveCreatorRolesAction} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-pixel text-[10px] text-title">WHO CAN CREATE TOURNAMENTS?</div>
                    <p className="text-xs text-ink/75">
                      Choose which groups can create their own brackets and manage their bracket&apos;s problem bank &amp; matches.
                    </p>
                  </div>
                  <SubmitButton pendingText="SAVING…" className="text-xs">
                    Save permissions
                  </SubmitButton>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <label className="flex items-start gap-2.5 rounded-[2px] border-2 border-line-soft bg-surface p-3 text-xs">
                    <input type="checkbox" name="roles" value="committee" defaultChecked disabled className="mt-0.5" />
                    <input type="hidden" name="roles" value="committee" />
                    <div>
                      <div className="font-mono text-xs font-semibold text-title">Committee / Admins</div>
                      <div className="mt-0.5 text-ink/70">Always enabled</div>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-[2px] border-2 border-line-soft bg-surface p-3 text-xs hover:border-control">
                    <input
                      type="checkbox"
                      name="roles"
                      value="training_managers"
                      defaultChecked={creatorRoles.includes("training_managers")}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-mono text-xs font-semibold text-title">Training Managers</div>
                      <div className="mt-0.5 text-ink/70">Head of Training &amp; track trainers</div>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-[2px] border-2 border-line-soft bg-surface p-3 text-xs hover:border-control">
                    <input
                      type="checkbox"
                      name="roles"
                      value="members"
                      defaultChecked={creatorRoles.includes("members")}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-mono text-xs font-semibold text-title">All Members</div>
                      <div className="mt-0.5 text-ink/70">Any verified Arena member</div>
                    </div>
                  </label>
                </div>
              </form>
            </Window>
          )}
        </div>
      )}

      {tab === "create" && canCreate && (
        <Window title="New Bracket Wizard" tour="tournaments-create">
          <CreateTournamentForm
            memberReach={memberReach}
            discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null}
          />
        </Window>
      )}
    </div>
  );
}
