import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { Empty } from "@/components/Empty";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Flash } from "@/components/Flash";
import { PlayerPxl } from "@/components/PlayerPxl";
import { Pxl } from "@/components/Pxl";
import { SubmitButton } from "@/components/SubmitButton";
import { Tabs } from "@/components/Tabs";
import { Window } from "@/components/Window";
import { weekdayTimeFmt } from "@/components/format";
import { currentUser } from "@/lib/auth";
import { getNotifyConfig, previewScopeReach } from "@/lib/notify";
import { checkFeature, currentPolicy } from "@/lib/policy";
import {
  canCreateTournament,
  getTournamentCreatorRoles,
  listTournaments,
  processDueTournamentSlots,
} from "@/lib/tournaments";
import { saveCreatorRolesAction } from "./actions";
import { CreateTournamentForm } from "./CreateTournamentForm";

export const metadata: Metadata = { title: "Tournaments · PXL Arena" };

const STATUS_BADGE: Record<string, string> = {
  draft: "bg-beige text-ink",
  registration: "bg-amber text-ink",
  running: "bg-signal text-white",
  finished: "bg-phosphor text-ink",
  cancelled: "bg-beige text-ink/60",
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
  return (
    <div className="flex flex-col justify-between gap-4 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${STATUS_BADGE[t.status]}`}>
                {t.status === "running" ? "● LIVE" : t.status.toUpperCase()}
              </span>
              <span className="border-2 border-line bg-panel px-2 py-0.5 font-pixel text-[8px]">
                {t.format.toUpperCase()} · {t.maxPlayers}P
              </span>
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

        <div className="flex flex-wrap gap-2 text-xs">
          <span className="border border-line/40 bg-panel px-2 py-0.5 font-semibold">{ratingGateLabel(t)}</span>
          <span className="border border-line/40 bg-panel px-2 py-0.5">
            👥 {t.playerCount}/{t.maxPlayers}
          </span>
          <span className="border border-line/40 bg-panel px-2 py-0.5">⏱ {t.matchDurationMin}m duels</span>
        </div>

        {t.startsAt && <div className="text-xs text-ink/70">Kickoff: {weekdayTimeFmt.format(t.startsAt)}</div>}
        {t.winnerHandle && <div className="font-term text-xl text-acm-dark">🏆 Champion: {t.winnerHandle}</div>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/10 pt-3">
        {canManage ? (
          <Link
            href={`/tournaments/${t.id}?tab=bank`}
            className="flex items-center gap-1.5 border border-line/50 bg-panel px-2 py-1 text-[11px] font-semibold hover:bg-amber/30"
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
        <Link
          href={`/tournaments/${t.id}`}
          className={t.status === "registration" || t.status === "running" ? "btn text-xs" : "btn btn-ghost text-xs"}
        >
          {t.status === "registration" ? "JOIN LOBBY ▶" : t.status === "running" ? "LIVE TREE ▶" : "VIEW ▶"}
        </Link>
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
      <div className="flex items-end gap-4">
        <Pxl mood="happy" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">TOURNAMENTS</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; Knockout &amp; Swiss brackets · Kahoot-style PXL lobbies · live animated trees · Arena duels.
          </p>
        </div>
      </div>

      {sp.ok && <Flash kind="ok">{sp.ok}</Flash>}
      {sp.err && <Flash kind="error">{sp.err}</Flash>}

      {canCreate && (
        <Tabs
          label="Tournaments"
          tabs={[
            { icon: "🏆", label: "BRACKETS", href: "/tournaments", current: tab === "brackets", count: active.length },
            { icon: "+", label: "CREATE BRACKET", href: "/tournaments?tab=create", current: tab === "create" },
          ]}
        />
      )}

      {tab === "brackets" && (
        <div className="space-y-6">
          <Window title="ACTIVE_BRACKETS.LOG" tour="tournaments-list">
            {active.length === 0 ? (
              <Empty mood="idle" action={canCreate ? { href: "/tournaments?tab=create", label: "+ CREATE A BRACKET ▶" } : undefined}>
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
            <Window title="HALL_OF_FAME.LOG">
              <div className="grid gap-4 md:grid-cols-2">
                {past.map((t) => (
                  <TournamentCard key={t.id} t={t} canManage={Boolean(me && (canManageAll || t.createdBy === me.id))} />
                ))}
              </div>
            </Window>
          )}

          {canManageAll && (
            <Window title="CREATOR_PERMISSIONS.CFG">
              <form action={saveCreatorRolesAction} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-pixel text-[10px] text-title">WHO CAN CREATE TOURNAMENTS?</div>
                    <p className="text-xs text-ink/75">
                      Choose which groups can create their own brackets and manage their bracket&apos;s problem bank &amp; matches.
                    </p>
                  </div>
                  <SubmitButton pendingText="SAVING…" className="text-xs">
                    SAVE PERMISSIONS
                  </SubmitButton>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <label className="flex items-start gap-2.5 border-2 border-line bg-surface p-3 text-xs">
                    <input type="checkbox" name="roles" value="committee" defaultChecked disabled className="mt-0.5" />
                    <input type="hidden" name="roles" value="committee" />
                    <div>
                      <div className="font-pixel text-[9px] text-title">COMMITTEE / ADMINS</div>
                      <div className="mt-0.5 text-ink/70">Always enabled</div>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 border-2 border-line bg-surface p-3 text-xs hover:bg-panel/60">
                    <input
                      type="checkbox"
                      name="roles"
                      value="training_managers"
                      defaultChecked={creatorRoles.includes("training_managers")}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-pixel text-[9px] text-title">TRAINING MANAGERS</div>
                      <div className="mt-0.5 text-ink/70">Head of Training &amp; track trainers</div>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 border-2 border-line bg-surface p-3 text-xs hover:bg-panel/60">
                    <input
                      type="checkbox"
                      name="roles"
                      value="members"
                      defaultChecked={creatorRoles.includes("members")}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-pixel text-[9px] text-title">ALL MEMBERS</div>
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
        <Window title="NEW_BRACKET_WIZARD.CFG" tour="tournaments-create">
          <CreateTournamentForm
            memberReach={memberReach}
            discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null}
          />
        </Window>
      )}
    </div>
  );
}
