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
import { Window } from "@pxl/ui/window";
import { weekdayTimeFmt } from "@/components/format";
import { getArenaRatingConfig, getPublishedSourceRatingChanges } from "@/lib/arena-rating";
import { currentUser } from "@/lib/auth";
import { canManageIdeContest, findSessionForTarget } from "@/lib/ide-contest";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { getTournamentTitle, getTournamentView, listUserTeamsForTournament, processDueTournamentSlots } from "@/lib/tournaments";
import {
  cancelTournamentAction,
  lockBracketAction,
  registerAction,
  registerInlineAction,
  withdrawInlineAction,
} from "../actions";
import { canManageVaultFromPolicy, canUsePolygonFromPolicy } from "@/lib/contest-policy-rules";
import { listVaultProblems } from "@/lib/problem-vault";
import { BracketProblemBank } from "./BracketProblemBank";
import { LiveBracket } from "./LiveBracket";
import { TournamentManageConfig } from "./TournamentManageConfig";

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
  const tierCfg = t.tierConfig;
  const isManager = Boolean(me && (policy.can("tournaments.manage") || t.createdBy === me.id));
  const canAccessVault = Boolean(me && canUsePolygonFromPolicy(policy.can));
  const canManageVault = Boolean(me && canManageVaultFromPolicy(policy.can));
  const canManageRatings = policy.can("ratings.manage");
  const tab = isManager && (sp.tab === "bank" || sp.tab === "manage") ? sp.tab : "bracket";
  const ratingsVisible = arenaRatingsGate.visible;

  const [arenaRatingConfig, publishedRatings, vaultRows, myTeams] = await Promise.all([
    t.arenaRated && ratingsVisible ? getArenaRatingConfig() : Promise.resolve(null),
    t.arenaRated && ratingsVisible ? getPublishedSourceRatingChanges("tournament", t.id) : Promise.resolve(null),
    tab === "bank" && isManager && canAccessVault ? listVaultProblems({ limit: 80 }) : Promise.resolve([]),
    me && t.participantMode === "team" && t.status === "registration" && !view.viewer?.registered
      ? listUserTeamsForTournament(me.id)
      : Promise.resolve([]),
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

  const viewerRegisteredTeamId = me
    ? view.players.find((p) => p.userId === me.id || p.team?.members.some((m) => m.userId === me.id))?.team?.id ?? null
    : null;

  const gateLabel =
    t.minRating != null && t.maxRating != null
      ? `Rating ${t.minRating}–${t.maxRating}`
      : t.maxRating != null
        ? `Rating ≤ ${t.maxRating}`
        : t.minRating != null
          ? `Rating ≥ ${t.minRating}`
          : "Open to all ratings";

  const drawModeLabel =
    t.seedingMode === "random"
      ? "Pure Random draw"
      : t.seedingMode === "pot_balanced"
        ? "Pot-Balanced draw"
        : t.seedBy === "arena"
          ? "Seeded draw (PXL Arena Rating)"
          : "Seeded draw (CF Rating)";

  return (
    <div className="space-y-6">
      <div data-focus-hide="true" className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/contests" className="btn btn-ghost text-xs">
            ◀ ALL CONTESTS
          </Link>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="neutral" className="uppercase">
              {t.format} · {t.participantMode === "team" ? "Teams" : "Solo"} · {t.maxPlayers}
            </Badge>
            {t.deliveryMode !== "online" && (
              <Badge tone="warning" className="uppercase">
                {t.deliveryMode}{t.venue ? ` · ${t.venue}` : ""}
              </Badge>
            )}
            {t.arenaRated && ratingsVisible && <Badge tone="info">Arena Rated</Badge>}
            <Badge tone="neutral">⏱ {t.matchDurationMin}m</Badge>
            {t.ideContestMode && (
              <Badge tone="danger">
                ● IDE MODE{t.ideStrictMode ? " · STRICT" : ""}
              </Badge>
            )}
            <Link href={`/contests/${t.id}/stage`} className="chip">
              🎬 Stage Mode
            </Link>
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
                {t.status === "registration" &&
                  `> LOBBY OPEN · ${view.players.length}/${t.maxPlayers} ${t.participantMode === "team" ? "teams" : "PXLs"} joined`}
                {t.status === "running" && `> ROUND ${t.currentRound}/${t.totalRounds} LIVE · Arena matches active`}
                {t.status === "finished" && `> CHAMPION: ${t.winnerHandle ?? "TBD"} 🏆`}
                {t.status === "cancelled" && "> TOURNAMENT CANCELLED"}
                {t.status === "draft" && "> DRAFT"}
                <span className="blink">_</span>
              </div>
              {t.description && <p className="font-sans text-xs text-glow/85">{t.description}</p>}
            </div>
          </div>

          {/* One-click Student / Team Register / Withdraw + Manager Lock & Shuffle */}
          <div className="relative z-10 flex flex-wrap items-center gap-3">
            {t.status === "registration" &&
              (!me ? (
                <Link href="/login" className="btn text-xs">
                  SIGN IN TO JOIN ▶
                </Link>
              ) : view.viewer?.registered ? (
                <div className="flex items-center gap-2">
                  <span className="border-2 border-phosphor bg-crt px-3 py-2 font-pixel text-[10px] text-phosphor">
                    ✔ {view.viewer.registeredTeamName ? `TEAM: ${view.viewer.registeredTeamName}` : "IN LOBBY"}
                  </span>
                  {view.viewer.canWithdraw && (
                    <UndoForm
                      action={withdrawInlineAction}
                      undoAction={registerInlineAction}
                      undoFields={
                        viewerRegisteredTeamId
                          ? { tournamentId: t.id, teamId: viewerRegisteredTeamId }
                          : { tournamentId: t.id }
                      }
                      undoMessage={`Left "${t.title}" lobby.`}
                      undoLabel="REJOIN"
                    >
                      <input type="hidden" name="tournamentId" value={t.id} />
                      <SubmitButton pendingText="…" className="btn-ghost text-xs">
                        LEAVE
                      </SubmitButton>
                    </UndoForm>
                  )}
                </div>
              ) : !view.viewer?.eligible ? (
                <span className="border-2 border-signal bg-crt px-3 py-2 font-sans text-xs text-amber">
                  {view.viewer?.reason ?? "Not eligible"}
                </span>
              ) : t.participantMode === "team" ? (
                myTeams.length > 0 ? (
                  <form action={registerAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="tournamentId" value={t.id} />
                    <select
                      name="teamId"
                      aria-label="Choose team to register"
                      className="min-h-9 rounded-[2px] border-2 border-control bg-surface px-2.5 py-1 font-sans text-xs font-semibold text-ink [text-shadow:none] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                    >
                      {myTeams.map((tm) => (
                        <option key={tm.id} value={tm.id}>
                          {tm.name} ({tm.memberCount})
                        </option>
                      ))}
                    </select>
                    <SubmitButton pendingText="JOINING…">⚔ REGISTER TEAM</SubmitButton>
                  </form>
                ) : (
                  <Link href="/teams" className="btn text-xs">
                    CREATE OR JOIN A TEAM FIRST ▶
                  </Link>
                )
              ) : (
                <form action={registerAction}>
                  <input type="hidden" name="tournamentId" value={t.id} />
                  <SubmitButton pendingText="JOINING…">⚔ JOIN LOBBY</SubmitButton>
                </form>
              ))}

            {isManager && t.status === "registration" && view.players.length >= 2 && (
              <form action={lockBracketAction}>
                <input type="hidden" name="tournamentId" value={t.id} />
                <ConfirmButton
                  title="LOCK REGISTRATION & BUILD BRACKET?"
                  message={`Lock registration for "${t.title}" with ${view.players.length} participants and seed the live bracket? Registration cannot be reopened once locked.`}
                  confirmLabel="LOCK & BUILD BRACKET"
                  danger={false}
                  pendingText="SEEDING…"
                  className="btn btn-primary"
                >
                  ⚡ LOCK &amp; BUILD BRACKET
                </ConfirmButton>
              </form>
            )}
          </div>
        </div>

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
      </div>

      {sp.ok && <Flash kind="ok">{sp.ok}</Flash>}
      {sp.err && <Flash kind="error">{sp.err}</Flash>}

      {tab === "bracket" && (
        <div className="space-y-6">
          <LiveBracket initial={view} isManager={isManager} />

          <div data-focus-hide="true" className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line/50 bg-panel px-4 py-2.5 text-xs text-ink/80">
              <div className="flex flex-wrap gap-4">
                <span>{drawModeLabel} · {gateLabel}</span>
                {(tierCfg.publicVisible || isManager) && (
                  <span>
                    Tiers: 🟢 {tierCfg.easyLabel} &lt; {t.easyMaxRating} · 🟡 {tierCfg.mediumLabel} &lt; {t.mediumMaxRating} · 🔴 {tierCfg.hardLabel} ≥ {t.mediumMaxRating}
                    {!tierCfg.publicVisible && isManager ? " (organizers only)" : ""}
                  </span>
                )}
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
        </div>
      )}

      {tab === "bank" && isManager && (
        <BracketProblemBank
          view={view}
          vaultProblems={vaultPickerItems}
          canAccessVault={canAccessVault}
          canManageVault={canManageVault}
        />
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
                  <div className="font-pixel text-[9px] text-ink/70">
                    REGISTERED {t.participantMode === "team" ? "TEAMS" : "PXLS"}
                  </div>
                  <div className="mt-1 font-term text-3xl text-title">
                    {view.players.length} / {t.maxPlayers}
                  </div>
                </div>
                <div className="border-2 border-line bg-surface p-3">
                  <div className="font-pixel text-[9px] text-ink/70">BRACKET PROBLEM BANK</div>
                  <div
                    className="mt-1 font-term text-2xl text-title"
                    aria-label={`${tierCfg.easyLabel}: ${view.pool.filter((p) => p.difficulty === "easy" && !p.usedInMatchId).length}, ${tierCfg.mediumLabel}: ${view.pool.filter((p) => p.difficulty === "medium" && !p.usedInMatchId).length}, ${tierCfg.hardLabel}: ${view.pool.filter((p) => p.difficulty === "hard" && !p.usedInMatchId).length}`}
                  >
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
                {t.status === "registration" && view.players.length >= 2 && (
                  <form action={lockBracketAction}>
                    <input type="hidden" name="tournamentId" value={t.id} />
                    <ConfirmButton
                      title="LOCK REGISTRATION & BUILD BRACKET?"
                      message={`Lock registration for "${t.title}" with ${view.players.length} participants and seed the live bracket? Registration cannot be reopened once locked.`}
                      confirmLabel="LOCK & BUILD BRACKET"
                      danger={false}
                      pendingText="SEEDING…"
                      className="btn btn-primary"
                    >
                      ⚡ LOCK &amp; BUILD BRACKET
                    </ConfirmButton>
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
                      message={`Cancel "${t.title}" for all ${view.players.length} registered participants? Active matches will stop and this cannot be undone.`}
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

          <TournamentManageConfig view={view} />
        </div>
      )}
    </div>
  );
}
