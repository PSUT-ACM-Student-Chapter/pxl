import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFormedTeamBody,
  buildFormedTeamTitle,
  buildNudgeBody,
  buildNudgeTitle,
  cfRatingBadge,
  detectAnswerFilterOptions,
  estimateAnswerPartySize,
  extractCandidateStudentId,
  formatActivityLabel,
  inferBatchYear,
  isEligibleForTeamNudge,
  nextDefaultTeamName,
  pairKey,
  rankRecommendations,
  resolveCandidateTeamStatus,
  scoreRecommendation,
  suggestConnectionGroups,
  type NudgeCandidate,
} from "./form-nudge-engine";
import { TEAM_FINDER_STATUS_KEY, type FormQuestion, type FormSchema } from "./form-schema";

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

  assert.equal(buildNudgeTitle("Cook the Code", "one_way", true), "Committee Note · Cook the Code");
  const directNoteBody = buildNudgeBody({
    formTitle: "Cook the Code",
    mode: "one_way",
    recipientName: "Rose Albawab",
    customNote: "You can tell your team to edit their response to add you.",
    shareEmail: true,
    recommended: [],
  });
  assert.ok(directNoteBody.startsWith("Hey Rose! You can tell your team to edit their response to add you."));
  assert.ok(directNoteBody.includes("update your response"));
  assert.ok(!directNoteBody.includes("view their profile links"));

  const emptyFallbackBody = buildNudgeBody({
    formTitle: "Cook the Code",
    mode: "one_way",
    recipientName: "Rose Albawab",
    customNote: "   ",
    shareEmail: false,
    recommended: [],
  });
  assert.ok(!emptyFallbackBody.includes("0 recommended peers"));
  assert.ok(emptyFallbackBody.includes("Hey Rose!"));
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

test("resolveCandidateTeamStatus excludes full teams and non-seeking registrants", () => {
  const teamFinderSchema: FormSchema = {
    version: 1,
    teamFinder: { enabled: true, teamSize: 3 },
    sections: [{ id: "s1", title: "", afterAction: "submit", questions: QUESTIONS }],
  };
  const contestNoTfSchema: FormSchema = {
    version: 1,
    sections: [{ id: "s1", title: "", afterAction: "submit", questions: QUESTIONS }],
  };

  // Explicit full team
  assert.equal(
    resolveCandidateTeamStatus({
      schema: teamFinderSchema,
      answers: { [TEAM_FINDER_STATUS_KEY]: "full" },
      partySize: 3,
      hasTeamStructure: true,
    }).lookingForTeammates,
    false,
  );

  // Pair looking for a 3rd on a max-3 contest -> eligible
  const pairSeeking = resolveCandidateTeamStatus({
    schema: teamFinderSchema,
    answers: { [TEAM_FINDER_STATUS_KEY]: "need_1" },
    partySize: 2,
    hasTeamStructure: true,
  });
  assert.equal(pairSeeking.lookingForTeammates, true);
  assert.equal(pairSeeking.teamStatus, "need_1");

  // Team Finder enabled but user didn't opt into solo / need_1 -> excluded
  assert.equal(
    resolveCandidateTeamStatus({
      schema: teamFinderSchema,
      answers: { q_mode: "Team (2–3 members)" },
      partySize: 2,
      hasTeamStructure: true,
    }).lookingForTeammates,
    false,
  );

  // Classic contest form without Team Finder: Team registrant excluded, Solo included
  assert.equal(
    resolveCandidateTeamStatus({
      schema: contestNoTfSchema,
      answers: { q_mode: "Team (2–3 members)" },
      partySize: 2,
      hasTeamStructure: true,
    }).lookingForTeammates,
    false,
  );
  assert.equal(
    resolveCandidateTeamStatus({
      schema: contestNoTfSchema,
      answers: { q_mode: "Solo (You will be paired up with a team)" },
      partySize: 1,
      hasTeamStructure: true,
    }).lookingForTeammates,
    true,
  );

  // Non-team form (event RSVP): everyone is eligible
  assert.equal(
    resolveCandidateTeamStatus({
      schema: contestNoTfSchema,
      answers: {},
      partySize: 1,
      hasTeamStructure: false,
    }).lookingForTeammates,
    true,
  );
});

test("rankRecommendations and suggestConnectionGroups never recommend full teams or exceed maxTeamSize", () => {
  const soloA = makeCandidate({ userId: "s1", name: "Solo A", rating: 1400, teamStatus: "solo", partySize: 1, lookingForTeammates: true });
  const soloB = makeCandidate({ userId: "s2", name: "Solo B", rating: 1410, teamStatus: "solo", partySize: 1, lookingForTeammates: true });
  const fullTeam = makeCandidate({ userId: "f1", name: "Full Team", rating: 1405, teamStatus: "full", partySize: 3, lookingForTeammates: false });
  const pairA = makeCandidate({ userId: "p1", name: "Pair A", rating: 1405, teamStatus: "need_1", partySize: 2, lookingForTeammates: true });
  const pairB = makeCandidate({ userId: "p2", name: "Pair B", rating: 1408, teamStatus: "need_1", partySize: 2, lookingForTeammates: true });

  // Full team is never recommended to soloA, and fullTeam gets no recommendations
  const forSolo = rankRecommendations(soloA, [fullTeam, soloB, pairA], QUESTIONS, "similar_rating", undefined, 8, 3);
  assert.ok(!forSolo.some((r) => r.candidate.userId === "f1"));
  assert.equal(rankRecommendations(fullTeam, [soloA, soloB], QUESTIONS, "similar_rating", undefined, 8, 3).length, 0);

  // Pair A (size 2) can only match solos (size 1), never Pair B (size 2) when maxTeamSize = 3
  const forPair = rankRecommendations(pairA, [pairB, fullTeam, soloA], QUESTIONS, "similar_rating", undefined, 8, 3);
  assert.deepEqual(
    forPair.map((r) => r.candidate.userId),
    ["s1"],
  );

  // Suggested trios exclude fullTeam, never pair pairA + pairB, and form complete team of 3 from pair + solo
  const groups = suggestConnectionGroups([fullTeam, pairA, pairB, soloA, soloB], QUESTIONS, "similar_rating", 3, undefined, 12, 3);
  assert.equal(groups.length, 2);
  for (const g of groups) {
    assert.ok(!g.members.some((m) => m.userId === "f1"));
    const totalPeople = g.members.reduce((sum, m) => sum + (m.partySize ?? 1), 0);
    assert.ok(totalPeople <= 3, `expected group headcount <= 3, got ${totalPeople}`);
  }
});

test("extractCandidateStudentId prefers primary student ID answer and falls back to PSUT email", () => {
  assert.equal(extractCandidateStudentId("zaid@gmail.com", { q_sid: "20240111", q_m2_sid: "20240222" }), "20240111");
  assert.equal(extractCandidateStudentId("20230555@std.psut.edu.jo", {}), "20230555");
  assert.equal(extractCandidateStudentId("ahm20240888@std.psut.edu.jo"), "20240888");
  assert.equal(extractCandidateStudentId("guest@gmail.com", { q_m2_sid: "20240222" }), null);
});

test("buildNudgeBody generates distinct personalized per-member messages with Student IDs and emails", () => {
  const personX = {
    userId: "u1",
    name: "Zaid Mansour",
    studentId: "20240111",
    handle: "zaid_m",
    rating: 1420,
    batch: 2024,
    tracks: ["Intermediate"],
    email: "20240111@std.psut.edu.jo",
  };
  const personY = {
    userId: "u2",
    name: "Sara Khoury",
    studentId: "20240222",
    handle: "sara_k",
    rating: 1390,
    batch: 2024,
    tracks: ["Intermediate"],
    email: "20240222@std.psut.edu.jo",
  };

  const toX = buildNudgeBody({
    formTitle: "Cook the Code 2026",
    mode: "mutual",
    recipientName: personX.name,
    recommended: [personY],
    shareEmail: true,
    discordInviteUrl: "https://discord.gg/psut-acm",
  });
  const toY = buildNudgeBody({
    formTitle: "Cook the Code 2026",
    mode: "mutual",
    recipientName: personY.name,
    recommended: [personX],
    shareEmail: true,
    discordInviteUrl: "https://discord.gg/psut-acm",
  });

  assert.notEqual(toX, toY);
  assert.ok(toX.includes("Hey Zaid!"));
  assert.ok(toX.includes("Sara Khoury (ID 20240222)"));
  assert.ok(toX.includes("20240222@std.psut.edu.jo"));
  assert.ok(toY.includes("Hey Sara!"));
  assert.ok(toY.includes("Zaid Mansour (ID 20240111)"));
  assert.ok(toY.includes("20240111@std.psut.edu.jo"));
});

test("resolveCandidateTeamStatus ignores free-text team names, estimateAnswerPartySize reads custom labels, and inferBatchYear skips teammate IDs", () => {
  const contestSchema: FormSchema = {
    version: 1,
    sections: [
      {
        id: "s1",
        title: "Team",
        afterAction: "submit",
        questions: [
          { id: "q_team_name", type: "short_text", label: "Team Name", required: true },
          { id: "q_custom_a", type: "short_text", label: "Member 2 Name", required: false },
          { id: "q_custom_b", type: "number", label: "Member 3 Student ID", required: false },
        ],
      },
    ],
    teamFinder: { enabled: false, teamSize: 3 },
  };
  const res = resolveCandidateTeamStatus({
    schema: contestSchema,
    answers: { q_team_name: "Solo Leveling" },
    partySize: 2,
    hasTeamStructure: true,
  });
  assert.equal(res.lookingForTeammates, false);
  assert.equal(res.teamStatus, "full");

  assert.equal(
    estimateAnswerPartySize({ q_custom_a: "Lina", q_custom_b: 20240999 }, contestSchema),
    3,
  );

  assert.deepEqual(inferBatchYear(null, "guest@gmail.com", { q_m2_sid: "20240222" }), {
    batch: null,
    inferred: false,
  });
});

test("isEligibleForTeamNudge and resolveCandidateTeamStatus exclude full and maxed-out teams", () => {
  const solo = makeCandidate({ userId: "s1", name: "Solo", teamStatus: "solo", partySize: 1, lookingForTeammates: true });
  const openPair = makeCandidate({ userId: "p1", name: "Open Pair", teamStatus: "need_1", partySize: 2, lookingForTeammates: true });
  const fullTrio = makeCandidate({ userId: "f3", name: "Full Trio", teamStatus: "full", partySize: 3, lookingForTeammates: false });
  const maxedWithoutFlag = makeCandidate({ userId: "m3", name: "Maxed Trio", teamStatus: "need_1", partySize: 3, lookingForTeammates: true });
  const notLooking = makeCandidate({ userId: "nl", name: "Not Looking", teamStatus: "solo", partySize: 1, lookingForTeammates: false });
  const lockedTeam = makeCandidate({ userId: "lk", name: "Locked", teamStatus: "solo", partySize: 1, lookingForTeammates: true, assignedTeamName: "Team #1" });

  // Max team size 3: solo and open pair are eligible; full, maxed-out, non-seeking, and locked are excluded
  assert.equal(isEligibleForTeamNudge(solo, 3), true);
  assert.equal(isEligibleForTeamNudge(openPair, 3), true);
  assert.equal(isEligibleForTeamNudge(fullTrio, 3), false);
  assert.equal(isEligibleForTeamNudge(maxedWithoutFlag, 3), false);
  assert.equal(isEligibleForTeamNudge(notLooking, 3), false);
  assert.equal(isEligibleForTeamNudge(lockedTeam, 3), false);

  // Max team size 2: pair of 2 is maxed out and excluded
  assert.equal(isEligibleForTeamNudge(solo, 2), true);
  assert.equal(isEligibleForTeamNudge(openPair, 2), false);

  // Pair (need_1) on a max-2 team form is treated as full even if member 2 fields weren't counted
  const maxTwoSchema: FormSchema = {
    version: 1,
    teamFinder: { enabled: true, teamSize: 2, allowedSizes: [1, 2] },
    sections: [{ id: "s1", title: "", afterAction: "submit", questions: QUESTIONS }],
  };
  const pairOnMaxTwo = resolveCandidateTeamStatus({
    schema: maxTwoSchema,
    answers: { [TEAM_FINDER_STATUS_KEY]: "need_1" },
    partySize: 1,
    hasTeamStructure: true,
  });
  assert.equal(pairOnMaxTwo.lookingForTeammates, false);
  assert.equal(pairOnMaxTwo.teamStatus, "full");
  assert.equal(pairOnMaxTwo.partySize, 2);

  // Maxed-out candidates are never returned by rankRecommendations or suggestConnectionGroups
  const solo2 = makeCandidate({ userId: "s2", name: "Solo 2", teamStatus: "solo", partySize: 1, lookingForTeammates: true });
  const ranked = rankRecommendations(solo, [solo2, openPair, maxedWithoutFlag, lockedTeam], QUESTIONS, "well_rounded", undefined, 8, 2);
  assert.deepEqual(
    ranked.map((r) => r.candidate.userId),
    ["s2"],
  );
  const groups = suggestConnectionGroups([solo, solo2, openPair, maxedWithoutFlag, lockedTeam], QUESTIONS, "well_rounded", 2, undefined, 12, 2);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].members.map((m) => m.userId).sort(),
    ["s1", "s2"],
  );
});

test("buildFormedTeamTitle and buildFormedTeamBody format official locked team notifications", () => {
  assert.equal(buildFormedTeamTitle("PSUT ICPC Qualifiers", "Team Alpha"), "Team Assigned: Team Alpha · PSUT ICPC Qualifiers");
  assert.equal(buildFormedTeamTitle("PSUT ICPC Qualifiers", ""), "Team Assigned · PSUT ICPC Qualifiers");

  const body = buildFormedTeamBody({
    formTitle: "PSUT ICPC Qualifiers",
    teamName: "Team Alpha",
    recipientName: "Zaid Mansour",
    teammates: [
      {
        userId: "u2",
        name: "Sara Khoury",
        studentId: "20240222",
        handle: "sara_cf",
        rating: 1350,
        batch: 2024,
        tracks: ["Intermediate"],
        email: "20240222@std.psut.edu.jo",
      },
      {
        userId: null,
        name: "Omar Ali",
        studentId: "20240333",
        handle: null,
        rating: null,
        batch: 2024,
        tracks: [],
      },
    ],
    customNote: "Meet in Lab 3 at 10 AM.",
    shareEmail: true,
  });

  assert.ok(body.includes('Hey Zaid! You have been officially assigned to team "Team Alpha" for "PSUT ICPC Qualifiers"'));
  assert.ok(body.includes("Sara Khoury (ID 20240222) @sara_cf · CF 1350 · Intermediate · Batch 2024 — 20240222@std.psut.edu.jo"));
  assert.ok(body.includes("Omar Ali (ID 20240333) · Batch 2024"));
  assert.ok(body.includes("Committee note: Meet in Lab 3 at 10 AM."));

  const withoutEmail = buildFormedTeamBody({
    formTitle: "PSUT ICPC Qualifiers",
    teamName: "Team Alpha",
    recipientName: "Zaid Mansour",
    teammates: [
      {
        userId: "u2",
        name: "Sara Khoury",
        handle: "sara_cf",
        rating: 1350,
        batch: 2024,
        tracks: [],
        email: "20240222@std.psut.edu.jo",
      },
    ],
    shareEmail: false,
  });
  assert.ok(!withoutEmail.includes("20240222@std.psut.edu.jo"));

  assert.equal(nextDefaultTeamName([]), "Team #1");
  assert.equal(nextDefaultTeamName(["Team #1", "Team #2"]), "Team #3");
  assert.equal(nextDefaultTeamName(["Team #2"]), "Team #3");
  assert.equal(nextDefaultTeamName(["Alpha", "Beta"]), "Team #3");
});

