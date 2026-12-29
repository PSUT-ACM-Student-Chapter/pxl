import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatDuelRaceBadge,
  formatMinidivRaceBadge,
  formatMinidivRaceStatus,
  formatTournamentBracketFocus,
} from "./race-focus";

describe("race-focus pure badge & status helpers", () => {
  it("formats duel countdown, urgent threshold, winner/draw, and terminal states", () => {
    assert.deepEqual(
      formatDuelRaceBadge({ status: "pending", started: false, startsInSec: null, remainingSec: 0, winnerHandle: null }),
      { text: "Waiting…", tone: "neutral" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "active", started: false, startsInSec: 4.2, remainingSec: 900, winnerHandle: null }),
      { text: "Starts in 5s", tone: "info" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "active", started: true, startsInSec: null, remainingSec: 120.1, winnerHandle: null }),
      { text: "⏱ 02:01", tone: "info" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "active", started: true, startsInSec: null, remainingSec: 120, winnerHandle: null }),
      { text: "⏱ 02:00", tone: "danger" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "active", started: true, startsInSec: null, remainingSec: 0.4, winnerHandle: null }),
      { text: "⏱ 00:01", tone: "danger" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "active", started: true, startsInSec: null, remainingSec: 0, winnerHandle: null }),
      { text: "⏱ Time up", tone: "warning" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "finished", started: true, startsInSec: null, remainingSec: 0, winnerHandle: "tourist" }),
      { text: "🏆 tourist", tone: "success" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "finished", started: true, startsInSec: null, remainingSec: 0, winnerHandle: null }),
      { text: "Draw", tone: "success" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "cancelled", started: false, startsInSec: null, remainingSec: 0, winnerHandle: null }),
      { text: "Cancelled", tone: "neutral" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "declined", started: false, startsInSec: null, remainingSec: 0, winnerHandle: null }),
      { text: "Declined", tone: "neutral" },
    );
    assert.deepEqual(
      formatDuelRaceBadge({ status: "expired", started: false, startsInSec: null, remainingSec: 0, winnerHandle: null }),
      { text: "Expired", tone: "neutral" },
    );
  });

  it("formats Mini Div timer & compact mobile standings status", () => {
    assert.deepEqual(
      formatMinidivRaceBadge({ status: "lobby", startsInSec: 0.4, remainingSec: null }),
      { text: "Starts in 00:01", tone: "info" },
    );
    assert.deepEqual(
      formatMinidivRaceBadge({ status: "running", startsInSec: null, remainingSec: 120.1 }),
      { text: "⏱ 02:01", tone: "info" },
    );
    assert.deepEqual(
      formatMinidivRaceBadge({ status: "running", startsInSec: null, remainingSec: 0.4 }),
      { text: "⏱ 00:01", tone: "danger" },
    );
    assert.deepEqual(
      formatMinidivRaceBadge({ status: "running", startsInSec: null, remainingSec: 0 }),
      { text: "⏱ Final judging…", tone: "warning" },
    );
    assert.deepEqual(
      formatMinidivRaceBadge({ status: "cancelled", startsInSec: null, remainingSec: null }),
      { text: "Cancelled", tone: "neutral" },
    );

    assert.deepEqual(
      formatMinidivRaceStatus({
        status: "running",
        problemTotal: 5,
        standingsCount: 12,
        myRankIndex: 1,
        mySolved: 3,
        leaderHandle: "alice",
        leaderSolved: 4,
      }),
      { compact: "#2 · 3/5", full: "Rank #2/12 · 3/5 solved" },
    );
    assert.deepEqual(
      formatMinidivRaceStatus({
        status: "running",
        problemTotal: 5,
        standingsCount: 12,
        myRankIndex: -1,
        mySolved: null,
        leaderHandle: "alice",
        leaderSolved: 4,
      }),
      { compact: "🏆 alice (4/5)", full: "Leader: alice (4/5)" },
    );
    assert.deepEqual(
      formatMinidivRaceStatus({
        status: "running",
        problemTotal: 5,
        standingsCount: 1,
        myRankIndex: -1,
        mySolved: null,
        leaderHandle: "alice",
        leaderSolved: 0,
      }),
      { compact: "1 player", full: "1 player" },
    );
    assert.deepEqual(
      formatMinidivRaceStatus({
        status: "running",
        problemTotal: 5,
        standingsCount: 4,
        myRankIndex: -1,
        mySolved: null,
        leaderHandle: null,
        leaderSolved: 0,
      }),
      { compact: "4 players", full: "4 players" },
    );
    assert.deepEqual(
      formatMinidivRaceStatus({
        status: "lobby",
        problemTotal: 5,
        standingsCount: 6,
        myRankIndex: 0,
        mySolved: 0,
        leaderHandle: null,
        leaderSolved: 0,
      }),
      { compact: "6 in lobby", full: "6 in lobby" },
    );
  });

  it("formats live tournament bracket focus status", () => {
    assert.deepEqual(
      formatTournamentBracketFocus({
        status: "running",
        currentRound: 2,
        totalRounds: 4,
        winnerHandle: null,
        playerCount: 16,
        maxPlayers: 16,
      }),
      { subtitle: "Round 2/4 live", badge: { text: "● R2/4", tone: "live" } },
    );
    assert.deepEqual(
      formatTournamentBracketFocus({
        status: "finished",
        currentRound: 4,
        totalRounds: 4,
        winnerHandle: "champ",
        playerCount: 16,
        maxPlayers: 16,
      }),
      { subtitle: "Champion: champ", badge: { text: "Finished", tone: "success" } },
    );
    assert.deepEqual(
      formatTournamentBracketFocus({
        status: "registration",
        currentRound: 0,
        totalRounds: 4,
        winnerHandle: null,
        playerCount: 5,
        maxPlayers: 16,
      }),
      { subtitle: "5/16 joined", badge: { text: "Lobby", tone: "neutral" } },
    );
    assert.deepEqual(
      formatTournamentBracketFocus({
        status: "cancelled",
        currentRound: 1,
        totalRounds: 4,
        winnerHandle: null,
        playerCount: 8,
        maxPlayers: 16,
      }),
      { subtitle: "8/16 joined", badge: { text: "Cancelled", tone: "neutral" } },
    );
  });
});
