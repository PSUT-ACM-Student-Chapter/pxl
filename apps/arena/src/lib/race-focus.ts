import type { BadgeTone } from "@/components/ui";
import { formatClock } from "./focus-timer";

export type RaceBadge = {
  text: string;
  tone: BadgeTone;
};

function formatStatusLabel(status: string): string {
  const s = status.trim().toLowerCase();
  if (s === "cancelled") return "Cancelled";
  if (s === "declined") return "Declined";
  if (s === "expired") return "Expired";
  if (s === "finished") return "Finished";
  if (s === "draft") return "Draft";
  if (s === "registration") return "Lobby";
  if (s === "running" || s === "live" || s === "active") return "Live";
  return s ? s[0].toUpperCase() + s.slice(1) : "Status";
}

/** Derive compact Race Focus timer/status badge for a 1v1 Duel. */
export function formatDuelRaceBadge(input: {
  status: string;
  started: boolean;
  startsInSec: number | null;
  remainingSec: number;
  winnerHandle: string | null;
}): RaceBadge {
  if (input.status === "pending") {
    return { text: "Waiting…", tone: "neutral" };
  }
  if (input.status === "active") {
    if (!input.started && input.startsInSec != null) {
      return { text: `Starts in ${Math.max(0, Math.ceil(input.startsInSec))}s`, tone: "info" };
    }
    const remainingSecs = Math.ceil(input.remainingSec);
    if (remainingSecs > 0) {
      return {
        text: `⏱ ${formatClock(remainingSecs)}`,
        tone: remainingSecs <= 120 ? "danger" : "info",
      };
    }
    return { text: "⏱ Time up", tone: "warning" };
  }
  if (input.status === "finished") {
    return {
      text: input.winnerHandle ? `🏆 ${input.winnerHandle}` : "Draw",
      tone: "success",
    };
  }
  return { text: formatStatusLabel(input.status), tone: "neutral" };
}

/** Derive compact Race Focus timer badge for a Mini Div room. */
export function formatMinidivRaceBadge(input: {
  status: string;
  startsInSec: number | null;
  remainingSec: number | null;
}): RaceBadge {
  if (input.status === "lobby") {
    const startsSecs = input.startsInSec != null ? Math.max(0, Math.ceil(input.startsInSec)) : null;
    return {
      text: startsSecs != null ? `Starts in ${formatClock(startsSecs)}` : "Lobby",
      tone: "info",
    };
  }
  if (input.status === "running") {
    const remainingSecs = input.remainingSec != null ? Math.ceil(input.remainingSec) : 0;
    if (remainingSecs > 0) {
      return {
        text: `⏱ ${formatClock(remainingSecs)}`,
        tone: remainingSecs <= 120 ? "danger" : "info",
      };
    }
    return { text: "⏱ Final judging…", tone: "warning" };
  }
  if (input.status === "finished") {
    return { text: "Finished", tone: "success" };
  }
  return { text: formatStatusLabel(input.status), tone: "neutral" };
}

/** Derive concise mobile-safe status pill for a Mini Div room. */
export function formatMinidivRaceStatus(input: {
  status: string;
  problemTotal: number;
  standingsCount: number;
  myRankIndex: number;
  mySolved: number | null;
  leaderHandle: string | null;
  leaderSolved: number;
}): { compact: string; full: string } {
  if (input.status === "running" || input.status === "finished") {
    if (input.myRankIndex >= 0 && input.mySolved != null) {
      const rank = input.myRankIndex + 1;
      return {
        compact: `#${rank} · ${input.mySolved}/${input.problemTotal}`,
        full: `Rank #${rank}/${input.standingsCount} · ${input.mySolved}/${input.problemTotal} solved`,
      };
    }
    if (input.leaderHandle && input.leaderSolved > 0) {
      return {
        compact: `🏆 ${input.leaderHandle} (${input.leaderSolved}/${input.problemTotal})`,
        full: `Leader: ${input.leaderHandle} (${input.leaderSolved}/${input.problemTotal})`,
      };
    }
    const label = `${input.standingsCount} player${input.standingsCount === 1 ? "" : "s"}`;
    return { compact: label, full: label };
  }
  const lobbyLabel = `${input.standingsCount} in lobby`;
  return { compact: lobbyLabel, full: lobbyLabel };
}

/** Derive live subtitle & badge for Tournament Bracket Focus Mode. */
export function formatTournamentBracketFocus(input: {
  status: string;
  currentRound: number;
  totalRounds: number;
  winnerHandle: string | null;
  playerCount: number;
  maxPlayers: number;
}): { subtitle: string; badge: RaceBadge } {
  if (input.status === "running") {
    return {
      subtitle: `Round ${input.currentRound}/${input.totalRounds} live`,
      badge: { text: `● R${input.currentRound}/${input.totalRounds}`, tone: "live" },
    };
  }
  if (input.status === "finished") {
    return {
      subtitle: `Champion: ${input.winnerHandle ?? "TBD"}`,
      badge: { text: "Finished", tone: "success" },
    };
  }
  return {
    subtitle: `${input.playerCount}/${input.maxPlayers} joined`,
    badge: { text: formatStatusLabel(input.status), tone: "neutral" },
  };
}
