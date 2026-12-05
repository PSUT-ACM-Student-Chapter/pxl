import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNudgeBody,
  buildNudgeTitle,
  cfRatingBadge,
  detectAnswerFilterOptions,
  formatActivityLabel,
  inferBatchYear,
  pairKey,
  rankRecommendations,
  scoreRecommendation,
  suggestConnectionGroups,
  type NudgeCandidate,
} from "./form-nudge-engine";
import type { FormQuestion, FormSchema } from "./form-schema";

function makeCandidate(overrides: Partial<NudgeCandidate> & { userId: string; name: string }): NudgeCandidate {
  return {
    handle: null,
    rating: null,
    maxRating: null,
    rank: null,
    batch: null,
    email: `${overrides.userId}@psut.edu.jo`,
    hasDiscord: true,
    tracks: [],
    lastSolvedDaysAgo: 2,
    isRespondent: true,
    responseId: `resp_${overrides.userId}`,
    submittedLabel: "Apr 1, 10:00",
    answers: {},
    nudgeCount: 0,
    ...overrides,
  };
}

const QUESTIONS: FormQuestion[] = [
  {
    id: "q_mode",
    type: "single_choice",
    label: "How would you like to register?",
    required: true,
    options: [
      { id: "o1", label: "Solo" },
      { id: "o2", label: "Team" },
    ],
  },
  {
    id: "q_lang",
    type: "multiple_choice",
    label: "Preferred language",
    required: false,
    options: [
      { id: "l1", label: "C++" },
      { id: "l2", label: "Python" },
    ],
  },
];

test("scoreRecommendation rewards similar CF rating, same track, shared answers, and same batch", () => {
  const alice = makeCandidate({
    userId: "u1",
    name: "Alice",
    rating: 1350,
    batch: 2024,
    tracks: ["Intermediate"],
    answers: { q_mode: "Solo", q_lang: ["C++"] },
  });
  const closeMatch = makeCandidate({
    userId: "u2",
    name: "Bob",
    rating: 1410,
    batch: 2024,
    tracks: ["Intermediate"],
    answers: { q_mode: "Solo", q_lang: ["C++"] },
  });
  const distantMatch = makeCandidate({
    userId: "u3",
    name: "Charlie",
    rating: 2100,
    batch: 2021,
    tracks: ["Advanced"],
    answers: { q_mode: "Team", q_lang: ["Python"] },
    hasDiscord: false,
    lastSolvedDaysAgo: 90,
  });

  const sClose = scoreRecommendation(alice, closeMatch, QUESTIONS, "well_rounded");
  const sFar = scoreRecommendation(alice, distantMatch, QUESTIONS, "well_rounded");

  assert.ok(sClose.score > sFar.score + 30, `expected ${sClose.score} >> ${sFar.score}`);
  assert.ok(sClose.reasons.some((r) => r.label.includes("CF rating")));
  assert.ok(sClose.reasons.some((r) => r.label.includes("Same track")));
  assert.equal(sClose.sharedAnswers.length, 2);
});

test("balanced_mentor strategy prefers complementary CF rating gaps over identical ratings", () => {
  const beginner = makeCandidate({ userId: "u1", name: "Newcomer", rating: 950 });
  const peer = makeCandidate({ userId: "u2", name: "Peer", rating: 980 });
  const mentor = makeCandidate({ userId: "u3", name: "Mentor", rating: 1450 });

  const ranked = rankRecommendations(beginner, [peer, mentor], QUESTIONS, "balanced_mentor");
  assert.equal(ranked[0].candidate.userId, "u3");
  assert.ok(ranked[0].reasons.some((r) => r.label.includes("Balanced CF gap")));
});

test("alreadyConnectedIds heavily penalizes duplicate recommendations", () => {
  const target = makeCandidate({ userId: "u1", name: "Target", rating: 1200 });
  const already = makeCandidate({ userId: "u2", name: "Already", rating: 1210 });
  const fresh = makeCandidate({ userId: "u3", name: "Fresh", rating: 1280 });

  const ranked = rankRecommendations(target, [already, fresh], QUESTIONS, "similar_rating", new Set(["u2"]));
  assert.equal(ranked[0].candidate.userId, "u3");
  assert.ok(ranked[1].reasons.some((r) => r.label === "Already connected"));
});

test("suggestConnectionGroups creates disjoint pairs and trios", () => {
  const people = [
    makeCandidate({ userId: "u1", name: "A", rating: 1000, tracks: ["Beginner"] }),
    makeCandidate({ userId: "u2", name: "B", rating: 1050, tracks: ["Beginner"] }),
    makeCandidate({ userId: "u3", name: "C", rating: 1600, tracks: ["Advanced"] }),
    makeCandidate({ userId: "u4", name: "D", rating: 1620, tracks: ["Advanced"] }),
    makeCandidate({ userId: "u5", name: "E", rating: 1020, tracks: ["Beginner"] }),
    makeCandidate({ userId: "u6", name: "F", rating: 1580, tracks: ["Advanced"] }),
  ];

  const pairs = suggestConnectionGroups(people, QUESTIONS, "similar_rating", 2);
  assert.equal(pairs.length, 3);
  const seen = new Set(pairs.flatMap((g) => g.members.map((m) => m.userId)));
  assert.equal(seen.size, 6);

  const trios = suggestConnectionGroups(people, QUESTIONS, "similar_rating", 3);
  assert.equal(trios.length, 2);
  const trioIds = trios.map((g) => g.members.map((m) => m.userId).sort());
  assert.deepEqual(
    trioIds.sort((a, b) => a[0].localeCompare(b[0])),
    [
      ["u1", "u2", "u5"],
      ["u3", "u4", "u6"],
    ],
  );
});

test("detectAnswerFilterOptions extracts choice question answer counts", () => {
  const schema: FormSchema = {
    version: 1,
    sections: [{ id: "s1", title: "", afterAction: "submit", questions: QUESTIONS }],
  };
  const respondents = [
    makeCandidate({ userId: "u1", name: "A", answers: { q_mode: "Solo", q_lang: ["C++", "Python"] } }),
    makeCandidate({ userId: "u2", name: "B", answers: { q_mode: "Solo", q_lang: ["C++"] } }),
    makeCandidate({ userId: "u3", name: "C", answers: { q_mode: "Team" } }),
  ];

  const opts = detectAnswerFilterOptions(schema, respondents);
  assert.equal(opts.length, 2);
  assert.equal(opts[0].questionId, "q_mode");
  assert.deepEqual(opts[0].values, [
    { value: "Solo", count: 2 },
    { value: "Team", count: 1 },
  ]);
});

test("buildNudgeTitle and buildNudgeBody respect shareEmail and custom notes", () => {
  assert.equal(buildNudgeTitle("Cook the Code", "mutual"), "Connection Match · Cook the Code");
  assert.equal(buildNudgeTitle("Cook the Code", "one_way"), "Recommended Connection · Cook the Code");

  const withEmail = buildNudgeBody({
    formTitle: "Cook the Code",
    mode: "mutual",
    customNote: "Say hi and form your team!",
    shareEmail: true,
    recommended: [
      { userId: "u2", name: "Bob", handle: "bob_cf", rating: 1400, batch: 2024, tracks: ["Intermediate"], email: "bob@psut.edu.jo" },
    ],
  });
  assert.ok(withEmail.includes("Say hi and form your team!"));
  assert.ok(withEmail.includes("@bob_cf"));
  assert.ok(withEmail.includes("CF 1400"));
  assert.ok(withEmail.includes("bob@psut.edu.jo"));

  const withoutEmail = buildNudgeBody({
    formTitle: "Cook the Code",
    mode: "one_way",
    shareEmail: false,
    recommended: [
      { userId: "u2", name: "Bob", handle: "bob_cf", rating: 1400, batch: 2024, tracks: [], email: "bob@psut.edu.jo" },
    ],
  });
  assert.ok(!withoutEmail.includes("bob@psut.edu.jo"));
});

test("helper formatters produce clean labels", () => {
  assert.equal(pairKey("b", "a"), "a:b");
  assert.equal(cfRatingBadge(null).label, "Unrated");
  assert.equal(cfRatingBadge(1450).label, "1450 · Specialist");
  assert.equal(formatActivityLabel(0), "Active today");
  assert.equal(formatActivityLabel(1), "Active yesterday");
  assert.equal(formatActivityLabel(null), "No recent solves");
});

test("inferBatchYear uses explicit batch first, then PSUT email or Student ID answer", () => {
  assert.deepEqual(inferBatchYear(2023, "20240123@std.psut.edu.jo"), { batch: 2023, inferred: false });
  assert.deepEqual(inferBatchYear(null, "ahm20240123@std.psut.edu.jo"), { batch: 2024, inferred: true });
  assert.deepEqual(inferBatchYear(null, "student@gmail.com", { q_sid: "20250456" }), { batch: 2025, inferred: true });
  assert.deepEqual(inferBatchYear(null, "student@gmail.com", { q_name: "Ali" }), { batch: null, inferred: false });
});

test("users with no CF/track data get strongly matched by batch year", () => {
  const newcomer = makeCandidate({ userId: "u1", name: "Newcomer", rating: null, tracks: [], batch: 2025, lastSolvedDaysAgo: null });
  const sameBatch = makeCandidate({ userId: "u2", name: "Same Year", rating: null, tracks: [], batch: 2025, lastSolvedDaysAgo: null });
  const diffBatch = makeCandidate({ userId: "u3", name: "Other Year", rating: null, tracks: [], batch: 2021, lastSolvedDaysAgo: null });

  const ranked = rankRecommendations(newcomer, [diffBatch, sameBatch], QUESTIONS, "well_rounded");
  assert.equal(ranked[0].candidate.userId, "u2");
  assert.ok(ranked[0].score >= ranked[1].score + 20);
  assert.ok(ranked[0].reasons[0].label.includes("Same batch (2025)"));

  const rankedBatchMode = rankRecommendations(newcomer, [diffBatch, sameBatch], QUESTIONS, "same_batch");
  assert.equal(rankedBatchMode[0].candidate.userId, "u2");
  assert.ok(rankedBatchMode[0].score >= rankedBatchMode[1].score + 30);
});
