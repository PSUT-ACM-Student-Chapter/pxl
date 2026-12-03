import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBlockUnsolvedMessage,
  buildCoachInactiveMessage,
  buildFormDeadlineNudgeMessage,
  buildHiitStreakRiskMessage,
  buildTournamentUnregisteredMessage,
  buildTrackLectureIncompleteMessage,
} from "./reminder-messages";

test("buildBlockUnsolvedMessage adapts urgency for 1 problem left, last day, and mid-block", () => {
  const oneLeft = buildBlockUnsolvedMessage({
    blockName: "Graphs W1",
    remaining: 1,
    total: 5,
    daysLeft: 3,
    coachHandle: "alice",
    customNote: "Ask me if stuck!",
  });
  assert.ok(oneLeft.title.includes("1 problem away"));
  assert.ok(oneLeft.body.includes("4/5"));
  assert.ok(oneLeft.body.includes("Note: Ask me if stuck!"));

  const lastDay = buildBlockUnsolvedMessage({
    blockName: "Graphs W1",
    remaining: 3,
    total: 5,
    daysLeft: 1,
    coachHandle: "alice",
  });
  assert.ok(lastDay.title.includes("Final stretch"));
  assert.ok(lastDay.body.includes("tomorrow"));

  const mid = buildBlockUnsolvedMessage({
    blockName: "Graphs W1",
    remaining: 4,
    total: 6,
    daysLeft: 4,
    coachHandle: "alice",
  });
  assert.ok(mid.title.includes("4 days left"));
  assert.ok(mid.body.includes("2/6"));
});

test("buildTrackLectureIncompleteMessage handles 0 solved, 1 remaining, and partial progress", () => {
  const zero = buildTrackLectureIncompleteMessage({ trackName: "Level 1", lectureTitle: "DP", solved: 0, total: 5 });
  assert.ok(zero.title.includes("Ready to start"));

  const one = buildTrackLectureIncompleteMessage({ trackName: "Level 1", lectureTitle: "DP", solved: 4, total: 5 });
  assert.ok(one.title.includes("1 problem left"));

  const mid = buildTrackLectureIncompleteMessage({ trackName: "Level 1", lectureTitle: "DP", solved: 2, total: 6 });
  assert.ok(mid.title.includes("2/6"));
  assert.ok(mid.body.includes("4 problems left"));
});

test("buildCoachInactiveMessage, buildTournamentUnregisteredMessage, and buildHiitStreakRiskMessage include key context", () => {
  const inactive = buildCoachInactiveMessage({ daysSinceSolve: 7, coachHandle: "bob" });
  assert.ok(inactive.title.includes("7d"));

  const tourney = buildTournamentUnregisteredMessage({
    title: "Spring Open",
    hoursLeft: 4,
    registeredCount: 12,
    maxPlayers: 16,
  });
  assert.ok(tourney.title.includes("Last call"));
  assert.ok(tourney.body.includes("4 spots left"));

  const hiit = buildHiitStreakRiskMessage({
    editionName: "HIIT Fall",
    dayNumber: 6,
    dayTitle: "Binary Search",
    streak: 5,
  });
  assert.ok(hiit.title.includes("5-day HIIT streak"));
  assert.ok(hiit.body.includes("6 days in a row"));
});

test("buildFormDeadlineNudgeMessage adapts urgency and includes event context", () => {
  const urgent = buildFormDeadlineNudgeMessage({
    title: "Cook the Code",
    hoursLeft: 3.2,
    spotsLeft: 5,
    eventWhen: "Sat, 5 Dec, 14:00 (Amman)",
    eventLocation: "Lab 204",
    customNote: "Bring your student ID",
  });
  assert.ok(urgent.title.includes("Last call (3h left)"));
  assert.ok(urgent.body.includes("When: Sat, 5 Dec, 14:00 (Amman)"));
  assert.ok(urgent.body.includes("Where: Lab 204"));
  assert.ok(urgent.body.includes("5 spots left"));
  assert.ok(urgent.body.includes("Note: Bring your student ID"));

  const normal = buildFormDeadlineNudgeMessage({
    title: "Workshop RSVP",
    hoursLeft: 20,
  });
  assert.ok(normal.title.includes("Closes in 20h"));

  const startedContest = buildFormDeadlineNudgeMessage({
    title: "Spring Contest",
    hoursLeft: 14,
    engagement: "started",
    category: "contest",
  });
  assert.ok(startedContest.title.includes("partway through"));
  assert.ok(startedContest.body.includes("progress is saved"));
  assert.ok(startedContest.body.includes("Looking for a team"));

  const openedContest = buildFormDeadlineNudgeMessage({
    title: "Spring Contest",
    hoursLeft: 14,
    engagement: "opened",
    category: "contest",
  });
  assert.ok(openedContest.title.includes("Still thinking"));
  assert.ok(openedContest.body.includes("Looking for a team"));
});
