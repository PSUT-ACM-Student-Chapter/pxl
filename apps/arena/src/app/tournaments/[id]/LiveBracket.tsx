"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { PlayerPxl, playerPxlAccent } from "@/components/PlayerPxl";
import { Window } from "@pxl/ui/window";
import { Badge, FocusModeShell } from "@/components/ui";
import { formatTournamentBracketFocus } from "@/lib/race-focus";
import { tierLabelFor, type TournamentTierConfig } from "@/lib/tournament-engine";
import type { TournamentView } from "@/lib/tournaments";
import { forceWinnerAction, respawnMatchAction, spawnMatchAction, spawnRoundAction } from "../actions";

const DIFF_STYLE: Record<string, string> = {
  easy: "bg-phosphor/30 text-ink",
  medium: "bg-amber/40 text-ink",
  hard: "bg-signal/25 text-ink",
};

// Theme-reactive stage accents for each seasonal/holiday look (and default).
type StageTheme = {
  badge: string;
  lineColor: string;
  liveColor: string;
  winnerColor: string;
  stageBg: string;
  bannerText: string;
};

const LOOK_THEMES: Record<string, StageTheme> = {
  winter: {
    badge: "❄ WINTER ARENA",
    lineColor: "#7fb8e0",
    liveColor: "#38bdf8",
    winnerColor: "#0085ca",
    stageBg: "radial-gradient(circle at 20% 0%, rgba(127,184,224,0.22), transparent 60%)",
    bannerText: "Frosty Bracket Stage",
  },
  christmas: {
    badge: "🎄 FESTIVE CUP",
    lineColor: "#2f9e44",
    liveColor: "#d7263d",
    winnerColor: "#f2b134",
    stageBg: "radial-gradient(circle at 80% 0%, rgba(196,48,43,0.16), transparent 60%)",
    bannerText: "Holiday Clash Stage",
  },
  halloween: {
    badge: "🎃 SPOOKY BRACKET",
    lineColor: "#e07b24",
    liveColor: "#a855f7",
    winnerColor: "#f97316",
    stageBg: "radial-gradient(circle at 50% 0%, rgba(224,123,36,0.2), transparent 60%)",
    bannerText: "Haunted Tree Stage",
  },
  ramadan: {
    badge: "☾ RAMADAN NIGHTS",
    lineColor: "#8b7ad6",
    liveColor: "#f2b134",
    winnerColor: "#f2b134",
    stageBg: "radial-gradient(circle at 50% 0%, rgba(91,75,154,0.22), transparent 65%)",
    bannerText: "Lantern Night Stage",
  },
  "eid-al-fitr": {
    badge: "✨ EID MUBARAK",
    lineColor: "#3ddc5f",
    liveColor: "#f2b134",
    winnerColor: "#3ddc5f",
    stageBg: "radial-gradient(circle at 50% 0%, rgba(61,220,95,0.18), transparent 65%)",
    bannerText: "Celebration Stage",
  },
  "eid-al-adha": {
    badge: "✨ EID MUBARAK",
    lineColor: "#3ddc5f",
    liveColor: "#f2b134",
    winnerColor: "#3ddc5f",
    stageBg: "radial-gradient(circle at 50% 0%, rgba(61,220,95,0.18), transparent 65%)",
    bannerText: "Celebration Stage",
  },
  spring: {
    badge: "🌸 SAKURA CUP",
    lineColor: "#e889a9",
    liveColor: "#ec4899",
    winnerColor: "#3ddc5f",
    stageBg: "radial-gradient(circle at 20% 10%, rgba(232,137,169,0.22), transparent 60%)",
    bannerText: "Blossom Tree Stage",
  },
  summer: {
    badge: "☀ SUMMER CLASH",
    lineColor: "#f2b134",
    liveColor: "#d7263d",
    winnerColor: "#f2b134",
    stageBg: "radial-gradient(circle at 80% 0%, rgba(242,177,52,0.22), transparent 60%)",
    bannerText: "Sunlit Arena Stage",
  },
  fall: {
    badge: "🍂 AUTUMN BRACKET",
    lineColor: "#d9772b",
    liveColor: "#d7263d",
    winnerColor: "#f2b134",
    stageBg: "radial-gradient(circle at 20% 0%, rgba(217,119,43,0.2), transparent 60%)",
    bannerText: "Harvest Tree Stage",
  },
};

const DEFAULT_THEME: StageTheme = {
  badge: "⚔ PXL ARENA",
  lineColor: "var(--color-acm)",
  liveColor: "var(--color-signal)",
  winnerColor: "var(--color-phosphor)",
  stageBg: "radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--color-acm) 14%, transparent), transparent 65%)",
  bannerText: "Classic CRT Stage",
};

function fmtSlot(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Amman",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function fmtPoints(halfPoints: number) {
  return halfPoints % 2 === 0 ? String(halfPoints / 2) : `${Math.floor(halfPoints / 2)}.5`;
}

type MatchItem = TournamentView["matches"][number];
type PlayerItem = TournamentView["players"][number];

// Exact geometry for the connected Knockout tree
const CARD_W = 248;
const CARD_H = 114;
const UNIT_H = 140; // vertical slot height in Round 1
const CONN_W = 48; // horizontal SVG connector width between rounds

function centerY(roundIndex: number, slot: number) {
  return (slot + 0.5) * UNIT_H * 2 ** roundIndex;
}

function TreeMatchNode({
  match,
  tournamentId,
  tierConfig,
  isManager,
  isChampionMatch,
  revealDelayMs,
}: {
  match: MatchItem;
  tournamentId: string;
  tierConfig: TournamentTierConfig;
  isManager: boolean;
  isChampionMatch: boolean;
  revealDelayMs: number;
}) {
  const aWon = match.status === "finished" && match.winnerId != null && match.winnerId === match.playerA?.userId;
  const bWon = match.status === "finished" && match.winnerId != null && match.winnerId === match.playerB?.userId;
  const isLive = match.status === "live";

  const moodOf = (won: boolean, lost: boolean) => {
    if (won) return "happy" as const;
    if (lost) return "sleep" as const;
    if (isLive) return "wow" as const;
    return "idle" as const;
  };

  return (
    <div
      style={{ width: CARD_W, minHeight: CARD_H, animationDelay: `${revealDelayMs}ms` }}
      className={`tree-node-in flex flex-col justify-between border-2 bg-surface shadow-[3px_3px_0_0_var(--color-shadow)] ${
        isLive ? "border-signal ring-2 ring-signal/40" : isChampionMatch ? "border-amber" : "border-line"
      }`}
    >
      {/* Header strip */}
      <div className="flex items-center justify-between gap-1 border-b-2 border-line/80 bg-panel px-2 py-1 text-[10px]">
        <div className="flex min-w-0 items-center gap-1">
          <span
            className={`shrink-0 border border-line px-1.5 py-0.5 font-pixel text-[7px] ${
              isLive
                ? "bg-signal text-white"
                : match.status === "finished"
                  ? "bg-phosphor/35 text-ink"
                  : match.status === "scheduled"
                    ? "bg-amber/40 text-ink"
                    : "bg-beige text-ink/70"
            }`}
          >
            {isLive ? "● LIVE" : match.status.toUpperCase()}
          </span>
          {match.difficulty && (
            <span
              title={tierLabelFor(match.difficulty, tierConfig)}
              className={`max-w-[92px] truncate border border-line/60 px-1 py-0.5 font-pixel text-[7px] uppercase ${DIFF_STYLE[match.difficulty]}`}
            >
              {tierLabelFor(match.difficulty, tierConfig)}
            </span>
          )}
        </div>
        {match.duel ? (
          <Link
            href={`/duels/${match.duel.id}`}
            className="shrink-0 whitespace-nowrap font-pixel text-[8px] text-acm-dark hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
          >
            {isLive ? "⚔ WATCH ▶" : "DUEL ▶"}
          </Link>
        ) : isLive || (match.status === "finished" && (match.judgingMode !== "cf_poll" || Boolean(match.tournamentProblemId))) ? (
          <Link
            href={`/tournaments/${tournamentId}/match/${match.id}`}
            className="shrink-0 whitespace-nowrap font-pixel text-[8px] text-acm-dark hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
          >
            {isLive ? "⚔ ROOM ▶" : "MATCH ▶"}
          </Link>
        ) : match.scheduledAt && match.status !== "bye" ? (
          <span className="shrink-0 text-[10px] text-ink/70">{fmtSlot(match.scheduledAt)}</span>
        ) : null}
      </div>

      {/* Two PXL player / team rows */}
      <div className="divide-y divide-ink/15">
        {[
          { p: match.playerA, seat: match.seatA, won: aWon, lost: bWon, solved: match.duel?.challengerSolved },
          { p: match.playerB, seat: match.seatB, won: bWon, lost: aWon, solved: match.duel?.opponentSolved },
        ].map((side, idx) => (
          <div
            key={idx}
            className={`flex items-center justify-between gap-2 px-2 py-1.5 text-xs ${
              side.won ? "bg-phosphor/20 font-bold" : side.lost ? "opacity-55" : ""
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {side.p ? (
                <PlayerPxl
                  seed={side.p.handle}
                  size={24}
                  mood={moodOf(side.won, side.lost)}
                  crown={(isChampionMatch && side.won) || side.p.seed === 1}
                  animate={isLive || side.won}
                />
              ) : (
                <span className="inline-flex h-6 w-6 items-center justify-center border border-dashed border-line/40 text-[10px] text-ink/40">
                  ?
                </span>
              )}
              <span
                className="truncate"
                title={
                  side.p?.team
                    ? `${side.p.team.name} (${side.p.team.members.map((m) => m.handle).join(", ")})`
                    : side.p?.handle
                }
              >
                {side.p ? (
                  <>
                    {side.p.seed != null && <span className="mr-1 font-pixel text-[8px] text-ink/60">#{side.p.seed}</span>}
                    <Link
                      href={side.p.team ? `/teams/${side.p.team.slug}` : `/u/${side.p.cfHandle ?? side.p.handle}`}
                      className="hover:underline"
                    >
                      {side.p.handle}
                    </Link>
                  </>
                ) : (
                  <span className="italic text-ink/50">{match.status === "bye" ? "BYE" : "TBD"}</span>
                )}
              </span>
            </div>
            <span
              className="max-w-[76px] shrink-0 truncate font-mono text-[10px] text-ink/75"
              title={side.seat ? `Seat ${side.seat}` : undefined}
            >
              {side.solved ? "✔" : side.seat ? `🪑${side.seat}` : side.p?.rating ? side.p.rating : ""}
            </span>
          </div>
        ))}
      </div>

      {/* Inline Manager Overrides */}
      {isManager && match.playerA && match.playerB && match.status !== "finished" && match.status !== "bye" && (
        <div className="flex flex-wrap items-center justify-end gap-1 border-t border-ink/15 bg-panel/70 px-1.5 py-1 text-[10px]">
          {!match.duel && !isLive ? (
            <form action={spawnMatchAction}>
              <input type="hidden" name="tournamentId" value={tournamentId} />
              <input type="hidden" name="matchId" value={match.id} />
              <ConfirmButton
                title="SPAWN LIVE MATCH?"
                message={`Start the live timed match between ${match.playerA.handle} and ${match.playerB.handle} right now?`}
                confirmLabel="SPAWN MATCH"
                danger={false}
                className="border border-line bg-surface px-1.5 py-0.5 hover:bg-amber/30 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
              >
                SPAWN
              </ConfirmButton>
            </form>
          ) : (
            <form action={respawnMatchAction}>
              <input type="hidden" name="tournamentId" value={tournamentId} />
              <input type="hidden" name="matchId" value={match.id} />
              <ConfirmButton
                title="REROLL MATCH PROBLEM"
                message={`Cancel the current match between ${match.playerA.handle} and ${match.playerB.handle} and spawn a fresh problem? This cannot be undone.`}
                confirmLabel="REROLL MATCH"
                className="border border-line bg-surface px-1.5 py-0.5 hover:bg-amber/30 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
              >
                REROLL
              </ConfirmButton>
            </form>
          )}
          <form action={forceWinnerAction}>
            <input type="hidden" name="tournamentId" value={tournamentId} />
            <input type="hidden" name="matchId" value={match.id} />
            <input type="hidden" name="winnerId" value={match.playerA.userId} />
            <ConfirmButton
              title="FORCE MATCH WINNER"
              message={`Advance ${match.playerA.handle} as the winner over ${match.playerB.handle}? This immediately updates the bracket and cannot be undone.`}
              confirmLabel={`ADVANCE ${match.playerA.handle}`}
              buttonTitle={`Advance ${match.playerA.handle}`}
              className="border border-line bg-surface px-1.5 py-0.5 hover:bg-phosphor/30 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
            >
              W:P1
            </ConfirmButton>
          </form>
          <form action={forceWinnerAction}>
            <input type="hidden" name="tournamentId" value={tournamentId} />
            <input type="hidden" name="matchId" value={match.id} />
            <input type="hidden" name="winnerId" value={match.playerB.userId} />
            <ConfirmButton
              title="FORCE MATCH WINNER"
              message={`Advance ${match.playerB.handle} as the winner over ${match.playerA.handle}? This immediately updates the bracket and cannot be undone.`}
              confirmLabel={`ADVANCE ${match.playerB.handle}`}
              buttonTitle={`Advance ${match.playerB.handle}`}
              className="border border-line bg-surface px-1.5 py-0.5 hover:bg-phosphor/30 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
            >
              W:P2
            </ConfirmButton>
          </form>
        </div>
      )}
    </div>
  );
}

export function LiveBracket({
  initial,
  isManager,
}: {
  initial: TournamentView;
  isManager: boolean;
}) {
  const [view, setView] = useState(initial);
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setView(initial);
  }

  // Theme / seasonal look observer so the bracket reacts live when the user toggles dark mode or a look.
  const [look, setLook] = useState<string>("default");
  useEffect(() => {
    const read = () => {
      const ds = document.documentElement.dataset;
      setLook(ds.look || "default");
    };
    const init = setTimeout(read, 0);
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-look", "data-theme"] });
    return () => {
      clearTimeout(init);
      mo.disconnect();
    };
  }, []);

  const stageTheme = LOOK_THEMES[look] ?? DEFAULT_THEME;

  // Kahoot-style Shuffle -> Build Tree animation state (timers tracked for clean unmount/re-run)
  const [phase, setPhase] = useState<"idle" | "shuffling" | "building">("idle");
  const [shuffledOrder, setShuffledOrder] = useState<PlayerItem[]>(initial.players);
  const prevStatus = useRef(initial.tournament.status);
  const shuffleIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const shuffleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearShuffleTimers = () => {
    if (shuffleIntervalRef.current) {
      clearInterval(shuffleIntervalRef.current);
      shuffleIntervalRef.current = null;
    }
    if (shuffleTimeoutRef.current) {
      clearTimeout(shuffleTimeoutRef.current);
      shuffleTimeoutRef.current = null;
    }
  };

  useEffect(() => clearShuffleTimers, []);

  const runShuffleShow = (playersList: PlayerItem[], thenBuildTree: boolean) => {
    if (playersList.length < 2) return;
    clearShuffleTimers();
    setPhase("shuffling");
    let ticks = 0;
    shuffleIntervalRef.current = setInterval(() => {
      ticks++;
      setShuffledOrder(() => {
        const copy = [...playersList];
        for (let i = copy.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
      });
      if (ticks >= 10) {
        if (shuffleIntervalRef.current) {
          clearInterval(shuffleIntervalRef.current);
          shuffleIntervalRef.current = null;
        }
        setShuffledOrder([...playersList].sort((a, b) => (a.seed ?? 999) - (b.seed ?? 999)));
        if (thenBuildTree) {
          setPhase("building");
          shuffleTimeoutRef.current = setTimeout(() => setPhase("idle"), 1100);
        } else {
          shuffleTimeoutRef.current = setTimeout(() => setPhase("idle"), 600);
        }
      }
    }, 180);
  };

  // Auto-trigger shuffle animation if the tournament transitions from registration -> running while watching!
  useEffect(() => {
    if (prevStatus.current === "registration" && view.tournament.status === "running" && view.players.length >= 2) {
      const t = setTimeout(() => runShuffleShow(view.players, true), 0);
      prevStatus.current = view.tournament.status;
      return () => clearTimeout(t);
    }
    prevStatus.current = view.tournament.status;
  }, [view.tournament.status, view.players]);

  const shouldPoll = view.tournament.status === "running" || view.tournament.status === "registration";
  useEffect(() => {
    if (!shouldPoll) return;
    let stopped = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/tournaments/${view.tournament.id}`, { cache: "no-store" });
        if (res.ok && !stopped) {
          setView((await res.json()) as TournamentView);
        }
      } catch {
        // retry next tick
      }
    };
    const t = setInterval(poll, 8000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [shouldPoll, view.tournament.id]);

  const rounds = [...new Set(view.matches.map((m) => m.round))].sort((a, b) => a - b);
  const byRound = new Map<number, MatchItem[]>();
  for (const r of rounds) byRound.set(r, view.matches.filter((m) => m.round === r));

  const lobbyPlayers = phase === "shuffling" ? shuffledOrder : view.players;
  const bracketFocus = formatTournamentBracketFocus({
    status: view.tournament.status,
    currentRound: view.tournament.currentRound,
    totalRounds: view.tournament.totalRounds,
    winnerHandle: view.tournament.winnerHandle,
    playerCount: view.players.length,
    maxPlayers: view.tournament.maxPlayers,
  });

  return (
    <FocusModeShell
      title={view.tournament.title}
      subtitle={bracketFocus.subtitle}
      mode="race"
      triggerLabel="Bracket Focus"
      showTimer={false}
      wide
      statusSlot={
        <Badge tone={bracketFocus.badge.tone} className="uppercase">
          {bracketFocus.badge.text}
        </Badge>
      }
    >
      <div className="space-y-6">
      <style>{`
@keyframes pxl-pop { 0% { opacity: 0; transform: scale(0.75) translateY(10px); } 70% { transform: scale(1.04) translateY(-2px); } 100% { opacity: 1; transform: scale(1) translateY(0); } }
@keyframes pxl-shake { 0%, 100% { transform: rotate(0deg) scale(1); } 25% { transform: rotate(-2.5deg) scale(1.04); } 75% { transform: rotate(2.5deg) scale(1.04); } }
@keyframes tree-node-in { 0% { opacity: 0; transform: translateX(-14px) scale(0.95); } 100% { opacity: 1; transform: translateX(0) scale(1); } }
@keyframes dash-flow { to { stroke-dashoffset: -24; } }
.lobby-card { animation: pxl-pop 0.35s cubic-bezier(.2,.8,.3,1) both; }
.lobby-shuffling { animation: pxl-shake 0.22s ease-in-out infinite; }
.tree-node-in { animation: tree-node-in 0.45s cubic-bezier(.2,.8,.3,1) both; }
.branch-live { stroke-dasharray: 6 6; animation: dash-flow 0.9s linear infinite; }
@media (prefers-reduced-motion: reduce) { .lobby-card, .lobby-shuffling, .tree-node-in, .branch-live { animation: none !important; } }
`}</style>

      {/* Stage 1: Kahoot-Style PXL Lobby (shown before tree is built, or while shuffling!) */}
      {(view.matches.length === 0 || phase === "shuffling") && (
        <Window
          title={phase === "shuffling" ? "SHUFFLING_PXLS.EXE" : `KAHOOT_LOBBY.STAGE (${view.players.length}/${view.tournament.maxPlayers})`}
        >
          <div className="space-y-4 p-1" style={{ background: stageTheme.stageBg }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[9px] text-title">
                  {stageTheme.badge}
                </span>
                <span className="font-term text-xl text-acm-dark">
                  {phase === "shuffling"
                    ? view.tournament.seedingMode === "random"
                      ? `> SHUFFLING ${view.tournament.participantMode === "team" ? "TEAMS" : "PLAYERS"} & DRAWING RANDOM BRACKET…`
                      : view.tournament.seedingMode === "pot_balanced"
                        ? `> SHUFFLING TIERED POTS & BALANCING BRACKET…`
                        : `> SHUFFLING ${view.tournament.participantMode === "team" ? "TEAMS" : "PLAYERS"} & SEEDING BY ${view.tournament.seedBy === "arena" ? "ARENA" : "CF"} RATING…`
                    : view.players.length === 0
                      ? `> waiting for ${view.tournament.participantMode === "team" ? "teams" : "players"} to hop into the lobby…`
                      : view.tournament.participantMode === "team"
                        ? `> ${view.players.length} team${view.players.length === 1 ? "" : "s"} ready in the lobby!`
                        : `> ${view.players.length} PXL${view.players.length === 1 ? "" : "s"} ready in the lobby!`}
                </span>
              </div>

              {view.players.length >= 2 && phase === "idle" && (
                <button
                  type="button"
                  onClick={() => runShuffleShow(view.players, false)}
                  className="btn btn-ghost text-xs"
                >
                  🎲 PREVIEW SHUFFLE
                </button>
              )}
            </div>

            {lobbyPlayers.length === 0 ? (
              <div className="flex flex-col items-center gap-3 border-2 border-dashed border-line/40 bg-surface/60 py-10 text-center">
                <PlayerPxl seed="empty-lobby" size={64} mood="idle" />
                <p className="font-term text-2xl text-ink/75">
                  Lobby is empty — be the first {view.tournament.participantMode === "team" ? "team" : "PXL"} to register!
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {lobbyPlayers.map((p, idx) => (
                  <div
                    key={p.userId}
                    title={
                      p.team && p.team.members.length > 0
                        ? `Roster: ${p.team.members.map((m) => m.handle).join(", ")}`
                        : undefined
                    }
                    style={{
                      borderTopColor: playerPxlAccent(p.handle),
                      animationDelay: phase === "shuffling" ? "0ms" : `${Math.min(idx * 45, 400)}ms`,
                    }}
                    className={`flex flex-col items-center gap-1.5 border-2 border-t-4 border-line bg-surface p-3 text-center shadow-[3px_3px_0_0_var(--color-shadow)] ${
                      phase === "shuffling" ? "lobby-shuffling" : "lobby-card"
                    }`}
                  >
                    <PlayerPxl
                      seed={p.handle}
                      size={48}
                      mood={phase === "shuffling" ? "wow" : "happy"}
                      crown={p.seed === 1}
                    />
                    <Link
                      href={p.team ? `/teams/${p.team.slug}` : `/u/${p.cfHandle ?? p.handle}`}
                      className="max-w-full truncate text-xs font-bold hover:underline"
                    >
                      {p.handle}
                    </Link>
                    {p.team && (
                      <span className="text-[10px] text-ink/65">
                        {p.team.members.length} member{p.team.members.length === 1 ? "" : "s"}
                      </span>
                    )}
                    <div className="flex flex-wrap items-center justify-center gap-1">
                      <span className="border border-line/40 bg-panel px-2 py-0.5 font-mono text-[10px]">
                        {p.rating ? `CF ${p.rating}` : "Unrated"}
                      </span>
                      {p.tier && (
                        <span className={`border border-line/50 px-1.5 py-0.5 font-pixel text-[7px] uppercase ${DIFF_STYLE[p.tier]}`}>
                          {tierLabelFor(p.tier, view.tournament.tierConfig)}
                        </span>
                      )}
                      {p.seatLabel && (
                        <span className="border border-line/40 bg-subtle px-1.5 py-0.5 font-mono text-[10px]">
                          🪑 {p.seatLabel}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Window>
      )}

      {/* Swiss Standings Table (with unique PXLs!) */}
      {view.matches.length > 0 && phase !== "shuffling" && view.tournament.format === "swiss" && view.standings.length > 0 && (
        <Window title="SWISS_STANDINGS.TBL" bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b-2 border-line bg-panel font-pixel text-[9px]">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">{view.tournament.participantMode === "team" ? "TEAM" : "PXL PLAYER"}</th>
                  <th className="px-3 py-2">SEED</th>
                  <th className="px-3 py-2">RATING</th>
                  <th className="px-3 py-2">W-D-L</th>
                  <th className="px-3 py-2">PTS</th>
                  <th className="px-3 py-2">BUCHHOLZ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/10 bg-surface">
                {(() => {
                  const playerById = new Map(view.players.map((pl) => [pl.userId, pl]));
                  return view.standings.map((s) => {
                    const playerEntry = playerById.get(s.userId);
                    return (
                      <tr key={s.userId} className={s.rank === 1 && view.tournament.status === "finished" ? "bg-phosphor/20 font-semibold" : ""}>
                        <td className="px-3 py-2 font-pixel text-xs">{s.rank}</td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <PlayerPxl
                              seed={s.handle}
                              size={28}
                              crown={s.rank === 1}
                              mood={s.rank === 1 ? "happy" : "idle"}
                              animate={false}
                            />
                            <Link
                              href={playerEntry?.team ? `/teams/${playerEntry.team.slug}` : `/u/${playerEntry?.cfHandle ?? s.handle}`}
                              className="font-semibold hover:underline"
                            >
                              {s.handle}
                            </Link>
                            {s.tier && (
                              <span className={`border border-line/50 px-1 py-0.5 font-pixel text-[7px] uppercase ${DIFF_STYLE[s.tier]}`}>
                                {tierLabelFor(s.tier, view.tournament.tierConfig)}
                              </span>
                            )}
                            {s.seatLabel && (
                              <span className="font-mono text-[10px] text-ink/70">🪑 {s.seatLabel}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-xs text-ink/70">#{s.seed}</td>
                        <td className="px-3 py-2 font-mono text-xs">{s.rating || "unrated"}</td>
                        <td className="px-3 py-2 font-mono text-xs">
                          {s.wins}-{s.draws}-{s.losses}
                        </td>
                        <td className="px-3 py-2 font-pixel text-xs text-acm-dark">{fmtPoints(s.points)}</td>
                        <td className="px-3 py-2 font-mono text-xs text-ink/70">{fmtPoints(s.buchholz)}</td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </Window>
      )}

      {/* Stage 2: Actual Connected PXL Tree (Knockout) or Swiss Rounds */}
      {view.matches.length > 0 && phase !== "shuffling" && (
        <Window
          title={view.tournament.format === "knockout" ? `PXL_BRACKET_TREE · ${stageTheme.badge}` : `SWISS_ROUNDS · ${stageTheme.badge}`}
        >
          <div className="space-y-4" style={{ background: stageTheme.stageBg }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-ink/80">
                <span className="border-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px]">{stageTheme.badge}</span>
                <span>
                  {stageTheme.bannerText} · each PXL avatar is unique to its{" "}
                  {view.tournament.participantMode === "team" ? "team" : "player"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => runShuffleShow(view.players, true)}
                className="btn btn-ghost text-xs"
              >
                ↻ REPLAY SHUFFLE → TREE
              </button>
            </div>

            {view.tournament.format === "knockout" ? (
              <div className="overflow-x-auto pb-4">
                {(() => {
                  const r1Count = (byRound.get(rounds[0]) ?? []).length || 1;
                  const treeH = r1Count * UNIT_H;
                  const totalW = rounds.length * CARD_W + Math.max(0, rounds.length - 1) * CONN_W;
                  return (
                    <div style={{ width: totalW + 16 }} className="relative px-2">
                      {/* Round Headers */}
                      <div className="mb-3 flex items-center" style={{ gap: CONN_W }}>
                        {rounds.map((r) => {
                          const list = byRound.get(r) ?? [];
                          const label = list[0]?.roundLabel ?? `Round ${r}`;
                          const hasSpawnable = list.some(
                            (m) => (m.status === "scheduled" || m.status === "pending") && m.playerA && m.playerB && !m.duel,
                          );
                          return (
                            <div
                              key={r}
                              style={{ width: CARD_W }}
                              className="flex shrink-0 items-center justify-between border-b-2 border-line pb-1.5"
                            >
                              <span className="font-pixel text-[10px] text-title">{label.toUpperCase()}</span>
                              {isManager && hasSpawnable && (
                                <form action={spawnRoundAction}>
                                  <input type="hidden" name="tournamentId" value={view.tournament.id} />
                                  <input type="hidden" name="round" value={r} />
                                  <ConfirmButton
                                    title={`SPAWN ${label.toUpperCase()}?`}
                                    message={`Start all ready matches in ${label} right now? Players will immediately enter live timed matches.`}
                                    confirmLabel="SPAWN ROUND"
                                    danger={false}
                                    className="border-2 border-line bg-amber/60 px-2 py-0.5 font-pixel text-[8px] text-[#13162b] hover:bg-amber focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                                  >
                                    ▶ SPAWN
                                  </ConfirmButton>
                                </form>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Connected Tree Canvas: SVG Branches + Positioned Match Nodes */}
                      <div className="relative" style={{ width: totalW, height: treeH }}>
                        <svg
                          width={totalW}
                          height={treeH}
                          className="pointer-events-none absolute inset-0"
                          aria-hidden
                        >
                          {rounds.slice(0, -1).map((r, rIdx) => {
                            const list = byRound.get(r) ?? [];
                            const x1 = rIdx * (CARD_W + CONN_W) + CARD_W;
                            const midX = x1 + CONN_W / 2;
                            const x2 = x1 + CONN_W;
                            return list.map((m, slot) => {
                              const y1 = centerY(rIdx, slot);
                              const yNext = centerY(rIdx + 1, Math.floor(slot / 2));
                              const isLive = m.status === "live";
                              const isDone = m.status === "finished" || m.status === "bye";
                              const stroke = isLive
                                ? stageTheme.liveColor
                                : isDone
                                  ? stageTheme.winnerColor
                                  : stageTheme.lineColor;
                              return (
                                <path
                                  key={`${r}-${slot}`}
                                  d={`M ${x1} ${y1} H ${midX} V ${yNext} H ${x2}`}
                                  fill="none"
                                  stroke={stroke}
                                  strokeWidth={isLive || isDone ? 3 : 2}
                                  strokeOpacity={isLive || isDone ? 0.95 : 0.45}
                                  className={isLive ? "branch-live" : ""}
                                />
                              );
                            });
                          })}
                        </svg>

                        {rounds.map((r, rIdx) => {
                          const list = byRound.get(r) ?? [];
                          const left = rIdx * (CARD_W + CONN_W);
                          const isFinal = rIdx === rounds.length - 1;
                          return list.map((m, slot) => {
                            const top = centerY(rIdx, slot) - CARD_H / 2;
                            return (
                              <div key={m.id} style={{ position: "absolute", left, top }}>
                                <TreeMatchNode
                                  match={m}
                                  tournamentId={view.tournament.id}
                                  tierConfig={view.tournament.tierConfig}
                                  isManager={isManager}
                                  isChampionMatch={isFinal}
                                  revealDelayMs={phase === "building" ? rIdx * 240 + slot * 40 : 0}
                                />
                              </div>
                            );
                          });
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            ) : (
              /* Swiss Rounds Grid */
              <div className="space-y-5">
                {rounds.map((r) => {
                  const list = byRound.get(r) ?? [];
                  const hasSpawnable = list.some(
                    (m) => (m.status === "scheduled" || m.status === "pending") && m.playerA && m.playerB && !m.duel,
                  );
                  return (
                    <div key={r} className="space-y-3">
                      <div className="flex items-center justify-between border-b-2 border-line pb-1.5">
                        <span className="font-pixel text-xs text-title">ROUND {r}</span>
                        {isManager && hasSpawnable && (
                          <form action={spawnRoundAction}>
                            <input type="hidden" name="tournamentId" value={view.tournament.id} />
                            <input type="hidden" name="round" value={r} />
                            <ConfirmButton
                              title={`SPAWN ROUND ${r}?`}
                              message={`Start all ready matches in Round ${r} right now? Players will immediately enter live timed matches.`}
                              confirmLabel={`SPAWN ROUND ${r}`}
                              danger={false}
                              className="border-2 border-line bg-amber/60 px-2.5 py-1 font-pixel text-[8px] text-[#13162b] hover:bg-amber focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                            >
                              ▶ SPAWN ROUND {r}
                            </ConfirmButton>
                          </form>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-4">
                        {list.map((m, idx) => (
                          <TreeMatchNode
                            key={m.id}
                            match={m}
                            tournamentId={view.tournament.id}
                            tierConfig={view.tournament.tierConfig}
                            isManager={isManager}
                            isChampionMatch={false}
                            revealDelayMs={phase === "building" ? idx * 50 : 0}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Window>
      )}
      </div>
    </FocusModeShell>
  );
}
