import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { ArenaRatingChangesView } from "@/components/ArenaRatingWidgets";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Flash } from "@/components/Flash";
import { PlayerPxl } from "@/components/PlayerPxl";
import { SourceRatingPublishBox } from "@/components/SourceRatingPublishBox";
import { SubmitButton } from "@/components/SubmitButton";
import { Tabs } from "@/components/Tabs";
import { Badge } from "@/components/ui";
import { UndoForm } from "@/components/UndoToast";
import { Window } from "@/components/Window";
import { weekdayTimeFmt } from "@/components/format";
import { getArenaRatingConfig, getPublishedSourceRatingChanges } from "@/lib/arena-rating";
import { currentUser } from "@/lib/auth";
import { canManageIdeContest, findSessionForTarget } from "@/lib/ide-contest";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { getTournamentTitle, getTournamentView, processDueTournamentSlots } from "@/lib/tournaments";
import {
  cancelTournamentAction,
  lockBracketAction,
  registerAction,
  registerInlineAction,
  withdrawInlineAction,
} from "../actions";
import { listVaultProblems } from "@/lib/problem-vault";
import { BracketProblemBank } from "./BracketProblemBank";
import { LiveBracket } from "./LiveBracket";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return { title: "Tournament · PXL Arena" };
  const title = await getTournamentTitle(id);
  return { title: title ? `${title} · PXL Arena` : "Tournament · PXL Arena" };
}

export default async function TournamentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; ok?: string; err?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();

  const me = await currentUser();
  after(() => processDueTournamentSlots(id).catch((e) => console.error("[tournaments] tick failed", e)));

  const [view, canProctor, contestSession, policy, arenaRatingsGate] = await Promise.all([
    getTournamentView(id, me),
    canManageIdeContest(me),
    findSessionForTarget({ tournamentId: id }),
    currentPolicy(),
    checkFeature("arena_ratings"),
  ]);
  if (!view) notFound();

  const t = view.tournament;
  const isManager = Boolean(me && (policy.can("tournaments.manage") || t.createdBy === me.id));
  const canAccessVault = Boolean(
    me && (policy.can("icpc.manage") || policy.can("icpc.problems.edit") || policy.can("tournaments.manage")),
  );
  const canManageRatings = policy.can("ratings.manage");
  const tab = isManager && (sp.tab === "bank" || sp.tab === "manage") ? sp.tab : "bracket";
  const ratingsVisible = arenaRatingsGate.visible;

  const [arenaRatingConfig, publishedRatings, vaultRows] = await Promise.all([
    t.arenaRated && ratingsVisible ? getArenaRatingConfig() : Promise.resolve(null),
    t.arenaRated && ratingsVisible ? getPublishedSourceRatingChanges("tournament", t.id) : Promise.resolve(null),
    tab === "bank" && isManager && canAccessVault ? listVaultProblems({ limit: 80 }) : Promise.resolve([]),
  ]);
  const vaultPickerItems = vaultRows.map((v) => ({
    id: v.id,
    title: v.title,
    sourceKind: v.sourceKind,
    judgingMode: v.judgingMode,
    difficulty: v.difficulty,
    topics: v.topics,
    usageCount: v.usages.length,
  }));

  const gateLabel =
    t.minRating != null && t.maxRating != null
      ? `Rating ${t.minRating}–${t.maxRating}`
      : t.maxRating != null
        ? `Rating ≤ ${t.maxRating}`
        : t.minRating != null
          ? `Rating ≥ ${t.minRating}`
          : "Open to all ratings";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/tournaments" className="btn btn-ghost text-xs">
          ◀ ALL TOURNAMENTS
        </Link>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="border-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px]">
            {t.format.toUpperCase()} · {t.maxPlayers}P
          </span>
          {t.arenaRated && ratingsVisible && <Badge tone="info">ARENA RATED</Badge>}
          <span className="border-2 border-line bg-panel px-2 py-0.5 font-semibold">{gateLabel}</span>
          <span className="border-2 border-line bg-panel px-2 py-0.5">⏱ {t.matchDurationMin}m duels</span>
          {t.ideContestMode && (
            <span className="border-2 border-signal bg-signal/10 px-2 py-0.5 font-mono font-bold text-signal">
              ● IDE CONTEST MODE {t.ideStrictMode ? "· STRICT" : ""}
            </span>
          )}
          {me && (
            <a href="/api/ide/launch" target="_blank" rel="noreferrer" className="chip">
              Open PXL IDE (Verified) ↗
            </a>
          )}
          {contestSession && canProctor && (
            <Link href={`/contest-mode/${contestSession.id}`} className="chip">
              ● Contest Audit &amp; Replay
            </Link>
          )}
        </div>
      </div>

      {/* Hero CRT Stage Banner with Direct Registration CTA */}
      <div className="crt flex flex-wrap items-center justify-between gap-4 px-5 py-4">
        <div className="flex items-center gap-4">
          <PlayerPxl
            seed={t.winnerHandle ?? t.title}
            size={56}
            crown={t.status === "finished"}
            mood={t.status === "finished" ? "happy" : t.status === "running" ? "wow" : "idle"}
          />
          <div className="space-y-1">
            <div className="font-pixel text-base text-phosphor sm:text-lg">🏆 {t.title}</div>
            <div className="text-xl opacity-95">
              {t.status === "registration" && `> LOBBY OPEN · ${view.players.length}/${t.maxPlayers} PXLs joined`}
              {t.status === "running" && `> ROUND ${t.currentRound}/${t.totalRounds} LIVE · Arena duels active`}
              {t.status === "finished" && `> CHAMPION: ${t.winnerHandle ?? "TBD"} 🏆`}
              {t.status === "cancelled" && "> TOURNAMENT CANCELLED"}
              {t.status === "draft" && "> DRAFT"}
              <span className="blink">_</span>
            </div>
            {t.description && <p className="font-sans text-xs text-glow/85">{t.description}</p>}
          </div>
        </div>

        {/* One-click Student Register / Withdraw + Manager Lock & Shuffle */}
        <div className="relative z-10 flex flex-wrap items-center gap-3">
          {t.status === "registration" &&
            (!me ? (
              <Link href="/login" className="btn text-xs">
                SIGN IN TO JOIN ▶
              </Link>
            ) : view.viewer?.registered ? (
              <div className="flex items-center gap-2">
                <span className="border-2 border-phosphor bg-crt px-3 py-2 font-pixel text-[10px] text-phosphor">
                  ✔ IN LOBBY
                </span>
                <UndoForm
                  action={withdrawInlineAction}
                  undoAction={registerInlineAction}
                  undoFields={{ tournamentId: t.id }}
                  undoMessage={`Left "${t.title}" lobby.`}
                  undoLabel="REJOIN"
                >
                  <input type="hidden" name="tournamentId" value={t.id} />
                  <SubmitButton pendingText="…" className="btn-ghost text-xs">
                    LEAVE
                  </SubmitButton>
                </UndoForm>
              </div>
            ) : view.viewer?.eligible ? (
              <form action={registerAction}>
                <input type="hidden" name="tournamentId" value={t.id} />
                <SubmitButton pendingText="JOINING…">⚔ JOIN LOBBY</SubmitButton>
              </form>
            ) : (
              <span className="border-2 border-signal bg-crt px-3 py-2 font-sans text-xs text-amber">
                {view.viewer?.reason ?? "Not eligible"}
              </span>
            ))}

          {isManager && t.status === "registration" && view.players.length >= 2 && (
            <form action={lockBracketAction}>
              <input type="hidden" name="tournamentId" value={t.id} />
              <SubmitButton pendingText="SHUFFLING…">⚡ LOCK, SHUFFLE &amp; BUILD TREE</SubmitButton>
            </form>
          )}
        </div>
      </div>

      {sp.ok && <Flash kind="ok">{sp.ok}</Flash>}
      {sp.err && <Flash kind="error">{sp.err}</Flash>}

      {isManager && (
        <Tabs
          label="Bracket Sections"
          tabs={[
            { icon: "🏆", label: "BRACKET & LOBBY", href: `/tournaments/${t.id}`, current: tab === "bracket" },
            { icon: "📚", label: "PROBLEM BANK", href: `/tournaments/${t.id}?tab=bank`, current: tab === "bank", count: view.pool.length },
            { icon: "⚙", label: "MANAGE", href: `/tournaments/${t.id}?tab=manage`, current: tab === "manage" },
          ]}
        />
      )}

      {tab === "bracket" && (
        <div className="space-y-6">
          <LiveBracket initial={view} isManager={isManager} />

          <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line/50 bg-panel px-4 py-2.5 text-xs text-ink/80">
            <div className="flex flex-wrap gap-4">
              <span>
                Adaptive tiers: 🟢 Easy &lt; {t.easyMaxRating} · 🟡 Med &lt; {t.mediumMaxRating} · 🔴 Hard ≥ {t.mediumMaxRating}
              </span>
              {t.regClosesAt && <span>Reg closes: {weekdayTimeFmt.format(new Date(t.regClosesAt))}</span>}
              {t.startsAt && <span>Kickoff: {weekdayTimeFmt.format(new Date(t.startsAt))}</span>}
            </div>
            <span>
              {t.arenaRated ? "PXL Arena Rated" : "Unrated for Arena Rating"} · {t.ratedDuels ? "Rated Duels" : "Unrated Duels"}
            </span>
          </div>

          {t.arenaRated && t.status === "finished" && (isManager || canManageRatings) && arenaRatingConfig && (
            <SourceRatingPublishBox
              sourceType="tournament"
              sourceId={t.id}
              revalidateHref={`/tournaments/${t.id}`}
              canPublish={canManageRatings}
              isPublished={publishedRatings?.event?.status === "finalized"}
              existingStatus={publishedRatings?.event?.status ?? null}
              publishedAtIso={publishedRatings?.event?.publishedAt?.toISOString() ?? null}
              rankLadder={arenaRatingConfig.rankLadder}
              provisionalCount={arenaRatingConfig.provisionalCount}
            />
          )}

          {publishedRatings?.event?.status === "finalized" && arenaRatingConfig && (
            <Window title="ARENA RATING CHANGES">
              <ArenaRatingChangesView
                sourceType="tournament"
                semesterName={publishedRatings.semesterName}
                rankLadder={arenaRatingConfig.rankLadder}
                provisionalCount={arenaRatingConfig.provisionalCount}
                allTime={publishedRatings.allTime}
                semester={publishedRatings.semester}
              />
            </Window>
          )}
        </div>
      )}

      {tab === "bank" && isManager && (
        <BracketProblemBank view={view} vaultProblems={vaultPickerItems} canAccessVault={canAccessVault} />
      )}

      {tab === "manage" && isManager && (
        <div className="space-y-6">
          {t.arenaRated && arenaRatingConfig && (
            <SourceRatingPublishBox
              sourceType="tournament"
              sourceId={t.id}
              revalidateHref={`/tournaments/${t.id}`}
              canPublish={canManageRatings}
              isPublished={publishedRatings?.event?.status === "finalized"}
              existingStatus={publishedRatings?.event?.status ?? null}
              publishedAtIso={publishedRatings?.event?.publishedAt?.toISOString() ?? null}
              rankLadder={arenaRatingConfig.rankLadder}
              provisionalCount={arenaRatingConfig.provisionalCount}
            />
          )}
          <Window title="BRACKET_CONTROLS.CFG">
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="border-2 border-line bg-surface p-3">
                  <div className="font-pixel text-[9px] text-ink/70">REGISTERED PXLS</div>
                  <div className="mt-1 font-term text-3xl text-title">
                    {view.players.length} / {t.maxPlayers}
                  </div>
                </div>
                <div className="border-2 border-line bg-surface p-3">
                  <div className="font-pixel text-[9px] text-ink/70">BRACKET PROBLEM BANK</div>
                  <div className="mt-1 font-term text-2xl text-title">
                    🟢 {view.pool.filter((p) => p.difficulty === "easy" && !p.usedInMatchId).length} · 🟡{" "}
                    {view.pool.filter((p) => p.difficulty === "medium" && !p.usedInMatchId).length} · 🔴{" "}
                    {view.pool.filter((p) => p.difficulty === "hard" && !p.usedInMatchId).length}
                  </div>
                </div>
                <div className="border-2 border-line bg-surface p-3">
                  <div className="font-pixel text-[9px] text-ink/70">STATUS</div>
                  <div className="mt-1 font-term text-3xl uppercase text-acm-dark">{t.status}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t-2 border-ink/10 pt-4">
                {t.status === "registration" && (
                  <form action={lockBracketAction}>
                    <input type="hidden" name="tournamentId" value={t.id} />
                    <SubmitButton pendingText="SEEDING…">⚡ LOCK, SHUFFLE &amp; BUILD TREE</SubmitButton>
                  </form>
                )}
                <Link href={`/tournaments/${t.id}?tab=bank`} className="btn btn-ghost text-xs">
                  📚 EDIT THIS BRACKET&apos;S PROBLEM BANK
                </Link>
                {t.status !== "finished" && t.status !== "cancelled" && (
                  <form action={cancelTournamentAction}>
                    <input type="hidden" name="tournamentId" value={t.id} />
                    <ConfirmButton
                      title="CANCEL TOURNAMENT BRACKET"
                      message={`Cancel "${t.title}" for all ${view.players.length} registered players? Active matches will stop and this cannot be undone.`}
                      confirmLabel="CANCEL BRACKET"
                      className="btn btn-danger text-xs"
                    >
                      ✕ CANCEL BRACKET
                    </ConfirmButton>
                  </form>
                )}
              </div>
            </div>
          </Window>
        </div>
      )}
    </div>
  );
}
