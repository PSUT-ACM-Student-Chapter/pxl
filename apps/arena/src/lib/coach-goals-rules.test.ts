import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateSoloGoal,
  evaluateTeamGoal,
  validateUnifiedGoalInput,
  type HiitEditionData,
  type MemberGoalSnapshot,
} from "./coach-goals-rules";

function makeMember(overrides: Partial<MemberGoalSnapshot> = {}): MemberGoalSnapshot {
  return {
    userId: "u1",
    name: "Ali",
    handle: "ali",
    ratingNow: 1300,
    ratingHistory: [],
    solves: [],
    virtualContests: [],
    minidivs: [],
    quests: [],
    dailySolves: [],
    hiitChecks: [],
    trackDoneLectures: [],
    trackSolvedProblems: [],
    sessions: [],
    ...overrides,
  };
}

const hiitEdition: HiitEditionData = {
  id: "ed-1",
  slug: "ramadan-2026",
  name: "Ramadan HIIT",
  days: [
    { id: "d1", dayNumber: 1, day: "2026-03-01", problemKey: "1900-A" },
    { id: "d2", dayNumber: 2, day: "2026-03-02", problemKey: "1900-B" },
    { id: "d3", dayNumber: 3, day: "2026-03-03", problemKey: "1900-C" },
    { id: "d4", dayNumber: 4, day: "2026-03-04", problemKey: "1900-D" },
  ],
};

test("validateUnifiedGoalInput validates HIIT, filtered solves, contests, streaks, gitgud, track, study_time, custom", () => {
  const hiit = validateUnifiedGoalInput({
    kind: "hiit",
    hiitEditionId: "ed-1",
    hiitEditionName: "Ramadan HIIT",
    hiitMetric: "on_time_days",
    target: 20,
  });
  assert.equal(hiit.ok, true);
  if (hiit.ok) {
    assert.equal(hiit.data.title, "Ramadan HIIT: 20 on-time days");
    assert.equal(hiit.data.config?.hiitMetric, "on_time_days");
  }

  const solves = validateUnifiedGoalInput({
    kind: "solves",
    target: 15,
    minRating: 1400,
    tag: "DP",
    soloOnly: "on",
  });
  assert.equal(solves.ok, true);
  if (solves.ok) {
    assert.equal(solves.data.title, "Solve 15 dp 1400+ solo problems");
    assert.equal(solves.data.config?.tag, "dp");
    assert.equal(solves.data.config?.soloOnly, true);
  }

  const badRange = validateUnifiedGoalInput({ kind: "solves", target: 5, minRating: 1800, maxRating: 1200 });
  assert.equal(badRange.ok, false);

  const contests = validateUnifiedGoalInput({ kind: "contests", contestMode: "virtual", target: 4 });
  assert.equal(contests.ok, true);
  if (contests.ok) assert.equal(contests.data.title, "Complete 4 virtual / gym contests");

  const streak = validateUnifiedGoalInput({ kind: "streak", streakMode: "active_days", target: 10, windowDays: 14 });
  assert.equal(streak.ok, true);
  if (streak.ok) assert.equal(streak.data.title, "Solve on 10 of the last 14 days");

  const gitgud = validateUnifiedGoalInput({ kind: "gitgud", gitgudMetric: "gp", target: 500 });
  assert.equal(gitgud.ok, true);
  if (gitgud.ok) assert.equal(gitgud.data.title, "Earn 500 GitGud GP");

  const trackMissing = validateUnifiedGoalInput({ kind: "track", target: 10 });
  assert.equal(trackMissing.ok, false);

  const study = validateUnifiedGoalInput({ kind: "study_time", target: 180 });
  assert.equal(study.ok, true);
  if (study.ok) assert.equal(study.data.title, "Study 3h in timed sessions");
});

test("evaluateSoloGoal tracks HIIT solved_days, on_time_days, and streak accurately", () => {
  const ctx = {
    now: new Date("2026-03-05T12:00:00Z"),
    hiitEditions: new Map([["ed-1", hiitEdition]]),
    activeHiit: hiitEdition,
  };
  const member = makeMember({
    solves: [
      // Day 1: on-time (Amman 2026-03-01)
      { problemKey: "1900-A", solvedAt: new Date("2026-03-01T15:00:00Z"), rating: 1000, tags: [], help: false },
      // Day 2: late (upsolved on March 4)
      { problemKey: "1900-B", solvedAt: new Date("2026-03-04T15:00:00Z"), rating: 1200, tags: [], help: false },
    ],
    // Day 3: manual check on-time
    hiitChecks: [{ editionId: "ed-1", dayId: "d3", checkedAt: new Date("2026-03-03T18:00:00Z") }],
  });

  const solvedGoal = evaluateSoloGoal(
    { kind: "hiit", title: "HIIT", target: 3, config: { hiitEditionId: "ed-1", hiitMetric: "solved_days" }, createdAt: new Date("2026-03-01T00:00:00Z"), doneAt: null },
    member,
    ctx,
  );
  assert.equal(solvedGoal.now, 3);
  assert.equal(solvedGoal.done, true);
  assert.equal(solvedGoal.actionHref, "/hiit?edition=ramadan-2026");

  const onTimeGoal = evaluateSoloGoal(
    { kind: "hiit", title: "HIIT On-Time", target: 3, config: { hiitEditionId: "ed-1", hiitMetric: "on_time_days" }, createdAt: new Date("2026-03-01T00:00:00Z"), doneAt: null },
    member,
    ctx,
  );
  assert.equal(onTimeGoal.now, 2);
  assert.equal(onTimeGoal.done, false);

  const streakGoal = evaluateSoloGoal(
    { kind: "hiit", title: "HIIT Streak", target: 3, config: { hiitEditionId: "ed-1", hiitMetric: "streak" }, createdAt: new Date("2026-03-01T00:00:00Z"), doneAt: null },
    member,
    ctx,
  );
  assert.equal(streakGoal.now, 3);
  assert.equal(streakGoal.done, true);
});

test("evaluateSoloGoal filters solves by rating, tag, and soloOnly", () => {
  const ctx = { now: new Date("2026-03-10T12:00:00Z"), hiitEditions: new Map(), activeHiit: null };
  const createdAt = new Date("2026-03-01T00:00:00Z");
  const member = makeMember({
    solves: [
      { problemKey: "1-A", solvedAt: new Date("2026-03-02T00:00:00Z"), rating: 1500, tags: ["dp", "math"], help: false },
      { problemKey: "1-B", solvedAt: new Date("2026-03-03T00:00:00Z"), rating: 1600, tags: ["dp"], help: true }, // needed help
      { problemKey: "1-C", solvedAt: new Date("2026-03-04T00:00:00Z"), rating: 1200, tags: ["dp"], help: false }, // below minRating
      { problemKey: "1-D", solvedAt: new Date("2026-02-20T00:00:00Z"), rating: 1500, tags: ["dp"], help: false }, // before goal
    ],
  });

  const res = evaluateSoloGoal(
    { kind: "solves", title: "Solo DP", target: 2, config: { minRating: 1400, tag: "dp", soloOnly: true }, createdAt, doneAt: null },
    member,
    ctx,
  );
  assert.equal(res.now, 1);
  assert.equal(res.done, false);
  assert.equal(res.detail, "dp · ≥1400 · solo only");
});

test("evaluateTeamGoal aggregates team_total, all_members, and any_member cleanly", () => {
  const ctx = {
    now: new Date("2026-03-05T12:00:00Z"),
    hiitEditions: new Map([["ed-1", hiitEdition]]),
    activeHiit: hiitEdition,
  };
  const m1 = makeMember({
    userId: "u1",
    name: "Ali",
    handle: "ali",
    solves: [
      { problemKey: "1900-A", solvedAt: new Date("2026-03-01T15:00:00Z"), rating: 1400, tags: ["dp"], help: false },
      { problemKey: "1900-B", solvedAt: new Date("2026-03-02T15:00:00Z"), rating: 1500, tags: ["dp"], help: false },
    ],
  });
  const m2 = makeMember({
    userId: "u2",
    name: "Sara",
    handle: "sara",
    solves: [
      { problemKey: "1900-A", solvedAt: new Date("2026-03-01T15:00:00Z"), rating: 1400, tags: ["dp"], help: false },
    ],
  });

  const allRes = evaluateTeamGoal(
    {
      kind: "hiit",
      title: "Everyone 2 HIIT days",
      target: 2,
      teamRule: "all_members",
      config: { hiitEditionId: "ed-1", hiitMetric: "solved_days" },
      createdAt: new Date("2026-03-01T00:00:00Z"),
      doneAt: null,
    },
    [m1, m2],
    ctx,
  );
  assert.equal(allRes.done, false);
  assert.equal(allRes.now, 1);
  assert.equal(allRes.target, 2);
  assert.equal(allRes.members?.length, 2);
  assert.equal(allRes.members?.[0].done, true);
  assert.equal(allRes.members?.[1].done, false);

  const totalRes = evaluateTeamGoal(
    {
      kind: "solves",
      title: "3 combined DP",
      target: 3,
      teamRule: "team_total",
      config: { tag: "dp" },
      createdAt: new Date("2026-03-01T00:00:00Z"),
      doneAt: null,
    },
    [m1, m2],
    ctx,
  );
  assert.equal(totalRes.done, true);
  assert.equal(totalRes.now, 3);

  const anyRes = evaluateTeamGoal(
    {
      kind: "hiit",
      title: "Any member 2 days",
      target: 2,
      teamRule: "any_member",
      config: { hiitEditionId: "ed-1", hiitMetric: "solved_days" },
      createdAt: new Date("2026-03-01T00:00:00Z"),
      doneAt: null,
    },
    [m1, m2],
    ctx,
  );
  assert.equal(anyRes.done, true);
  assert.equal(anyRes.now, 2);

  // Team study_time formats durations cleanly per member and overall
  const s1 = makeMember({
    userId: "u1",
    name: "Ali",
    handle: "ali",
    sessions: [
      { startedAt: new Date("2026-03-02T10:00:00Z"), endedAt: new Date("2026-03-02T12:00:00Z") }, // 120 min (2h)
    ],
  });
  const s2 = makeMember({
    userId: "u2",
    name: "Sara",
    handle: "sara",
    sessions: [
      { startedAt: new Date("2026-03-02T10:00:00Z"), endedAt: new Date("2026-03-02T11:30:00Z") }, // 90 min (1h 30m)
    ],
  });
  const studyAll = evaluateTeamGoal(
    {
      kind: "study_time",
      title: "Study 2h each",
      target: 120,
      teamRule: "all_members",
      config: null,
      createdAt: new Date("2026-03-01T00:00:00Z"),
      doneAt: null,
    },
    [s1, s2],
    ctx,
  );
  assert.equal(studyAll.done, false);
  assert.equal(studyAll.now, 1);
  assert.equal(studyAll.label, "1/2 members done (target: 2h)");
  assert.equal(studyAll.members?.[0].done, true);
  assert.equal(studyAll.members?.[1].done, false);
});

test("evaluateSoloGoal evaluates contests, streak, gitgud, track, study_time, tle, rating, and custom", () => {
  const now = new Date("2026-03-10T12:00:00Z");
  const createdAt = new Date("2026-03-01T00:00:00Z");
  const ctx = { now, hiitEditions: new Map(), activeHiit: null };

  const member = makeMember({
    ratingNow: 1450,
    ratingHistory: [
      { at: new Date("2026-02-20T00:00:00Z"), newRating: 1200 },
      { at: new Date("2026-03-05T00:00:00Z"), newRating: 1450 },
    ],
    solves: [
      { problemKey: "1-A", solvedAt: new Date("2026-03-08T10:00:00Z"), rating: 1200, tags: [], help: false },
      { problemKey: "1-B", solvedAt: new Date("2026-03-09T10:00:00Z"), rating: 1200, tags: [], help: false },
      { problemKey: "1-C", solvedAt: new Date("2026-03-10T10:00:00Z"), rating: 1200, tags: [], help: false },
    ],
    virtualContests: [
      { contestId: 100, at: new Date("2026-03-03T10:00:00Z") },
      { contestId: 101, at: new Date("2026-03-06T10:00:00Z") },
    ],
    minidivs: [{ minidivId: "md1", at: new Date("2026-03-07T10:00:00Z") }],
    quests: [
      { solvedAt: new Date("2026-03-04T10:00:00Z"), gp: 150 },
      { solvedAt: new Date("2026-03-05T10:00:00Z"), gp: 200 },
    ],
    dailySolves: [{ solvedAt: new Date("2026-03-06T10:00:00Z") }],
    trackDoneLectures: [{ trackId: "tr1", itemId: "l1" }, { trackId: "tr1", itemId: "l2" }],
    trackSolvedProblems: [{ trackId: "tr1", problemId: "p1" }],
    sessions: [
      { startedAt: new Date("2026-03-04T10:00:00Z"), endedAt: new Date("2026-03-04T11:30:00Z") }, // 90 min
      { startedAt: new Date("2026-03-05T10:00:00Z"), endedAt: new Date("2026-03-05T10:45:00Z") }, // 45 min
    ],
    tleSolvedByRating: new Map([[800, 15], [900, 10]]),
  });

  // Contests (any = 1 rated + 2 virtual + 1 minidiv = 4)
  const contestsAny = evaluateSoloGoal(
    { kind: "contests", title: "Contests", target: 4, config: { contestMode: "any" }, createdAt, doneAt: null },
    member,
    ctx,
  );
  assert.equal(contestsAny.now, 4);
  assert.equal(contestsAny.done, true);

  // Streak (3 consecutive days: Mar 8, 9, 10)
  const streak = evaluateSoloGoal(
    { kind: "streak", title: "3-day streak", target: 3, config: { streakMode: "consecutive_days" }, createdAt, doneAt: null },
    member,
    ctx,
  );
  assert.equal(streak.now, 3);
  assert.equal(streak.done, true);

  // GitGud GP (150 + 200 = 350)
  const gp = evaluateSoloGoal(
    { kind: "gitgud", title: "300 GP", target: 300, config: { gitgudMetric: "gp" }, createdAt, doneAt: null },
    member,
    ctx,
  );
  assert.equal(gp.now, 350);
  assert.equal(gp.done, true);

  // Track lectures
  const tr = evaluateSoloGoal(
    { kind: "track", title: "Track", target: 3, config: { trackId: "tr1", trackMetric: "lectures" }, createdAt, doneAt: null },
    member,
    ctx,
  );
  assert.equal(tr.now, 2);
  assert.equal(tr.done, false);

  // Study time (135 min)
  const study = evaluateSoloGoal(
    { kind: "study_time", title: "Study 2h", target: 120, config: null, createdAt, doneAt: null },
    member,
    ctx,
  );
  assert.equal(study.now, 135);
  assert.equal(study.done, true);

  // TLE (800-900 -> 25 solved)
  const tle = evaluateSoloGoal(
    { kind: "tle", title: "TLE 800-900", target: 30, tleFrom: 800, tleTo: 900, config: { tleFrom: 800, tleTo: 900 }, createdAt, doneAt: null },
    member,
    ctx,
  );
  assert.equal(tle.now, 25);
  assert.equal(tle.done, false);

  // Rating (1200 -> 1450 / 1400)
  const rating = evaluateSoloGoal(
    { kind: "rating", title: "Specialist", target: 1400, config: null, createdAt, doneAt: null },
    member,
    ctx,
  );
  assert.equal(rating.done, true);
  assert.equal(rating.now, 1450);

  // Custom
  const custom = evaluateSoloGoal(
    { kind: "custom", title: "Read CP-Algorithms DP", target: null, config: null, createdAt, doneAt: new Date("2026-03-08T00:00:00Z") },
    member,
    ctx,
  );
  assert.equal(custom.done, true);
  assert.equal(custom.fraction, 1);
});
