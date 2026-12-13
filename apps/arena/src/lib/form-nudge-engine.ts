import {
  deriveTeamFinderStatusFromMode,
  resolveTeamPolicy,
  TEAM_FINDER_STATUS_KEY,
  type FormAnswers,
  type FormQuestion,
  type FormSchema,
  type TeamFinderStatus,
} from "./form-schema";

// Pure recommendation, group-pairing, and nudge-message helpers for connecting
// people from form responses (and optionally across the Arena community).
// Shared by the responses UI, server actions, and unit tests (no DB imports).

export type NudgeSource = "auto" | "manual" | "mixed";
export type NudgeMode = "mutual" | "one_way";

export type FormNudgeRecommendedSnapshot = {
  userId: string;
  name: string;
  studentId?: string | null;
  handle: string | null;
  rating: number | null;
  batch: number | null;
  tracks: string[];
  email?: string | null;
  reasons?: string[];
};

export type FormTeamMemberSnapshot = {
  /** Arena user ID, or null for an unlisted pair teammate (Member 2) without an Arena account. */
  userId: string | null;
  name: string;
  studentId?: string | null;
  handle: string | null;
  rating: number | null;
  batch: number | null;
  tracks: string[];
  email?: string | null;
  discordId?: string | null;
};

export type MatchStrategy = "well_rounded" | "similar_rating" | "balanced_mentor" | "same_answers" | "same_batch";

export const MATCH_STRATEGIES: Record<MatchStrategy, { label: string; hint: string }> = {
  well_rounded: {
    label: "Well-Rounded",
    hint: "Balances Codeforces level, training track, shared form answers, batch year, and recent activity.",
  },
  similar_rating: {
    label: "Similar CF Level",
    hint: "Prioritizes members with close Codeforces ratings — ideal for contest teams & study buddies.",
  },
  balanced_mentor: {
    label: "Mentor / Balanced",
    hint: "Pairs experienced members with newcomers or different rating tiers for balanced teams.",
  },
  same_answers: {
    label: "Same Form Answers",
    hint: "Focuses on matching answers from this form (e.g. Solo, language, track, or availability).",
  },
  same_batch: {
    label: "Same Batch Year",
    hint: "Matches students from the same intake year — ideal for newcomers or when Arena/CF data isn't linked yet.",
  },
};

export type NudgeCandidate = {
  userId: string;
  name: string;
  /** PSUT Student ID (extracted from form answer or PSUT email when available). */
  studentId?: string | null;
  handle: string | null;
  rating: number | null;
  maxRating: number | null;
  rank: string | null;
  batch: number | null;
  /** True when batch year was inferred from PSUT email or a Student ID form answer. */
  batchInferred?: boolean;
  email: string | null;
  hasDiscord: boolean;
  tracks: string[];
  /** Whole days since last solved problem on Arena, or null if never synced/solved. */
  lastSolvedDaysAgo: number | null;
  isRespondent: boolean;
  responseId: string | null;
  submittedLabel: string | null;
  answers: FormAnswers;
  /** Number of nudges this user has already received/been part of in this form. */
  nudgeCount: number;
  /** Team Finder / team registration status on team-structured forms. */
  teamStatus?: TeamFinderStatus | null;
  /** Registered party headcount (1 for solo, 2 for a pair, 3 for a full trio). */
  partySize?: number;
  /** False when the respondent already has a full team or opted out of looking for teammates. */
  lookingForTeammates?: boolean;
  /** Official committee-formed team name if this person has already been locked into a team on this form. */
  assignedTeamName?: string | null;
};

export type MatchReason = {
  label: string;
  tone: "good" | "info" | "accent";
};

export type ScoredRecommendation = {
  candidate: NudgeCandidate;
  /** Normalized 0..100 compatibility score. */
  score: number;
  reasons: MatchReason[];
  sharedAnswers: { questionLabel: string; value: string }[];
};

export type SuggestedGroup = {
  id: string;
  members: NudgeCandidate[];
  score: number;
  reasons: MatchReason[];
};

export type AnswerFilterOption = {
  questionId: string;
  questionLabel: string;
  values: { value: string; count: number }[];
};

/** Codeforces rating tier badge styling (fits Arena palette). */
export function cfRatingBadge(rating: number | null): { label: string; cls: string } {
  if (rating == null) return { label: "Unrated", cls: "bg-panel text-ink/70" };
  if (rating < 1200) return { label: `${rating} · Newbie`, cls: "bg-beige text-ink" };
  if (rating < 1400) return { label: `${rating} · Pupil`, cls: "bg-phosphor text-ink" };
  if (rating < 1600) return { label: `${rating} · Specialist`, cls: "bg-sky text-ink" };
  if (rating < 1900) return { label: `${rating} · Expert`, cls: "bg-acm text-white" };
  if (rating < 2100) return { label: `${rating} · CM`, cls: "bg-grape text-white" };
  return { label: `${rating} · Master+`, cls: "bg-amber text-ink" };
}

export function formatActivityLabel(daysAgo: number | null): string {
  if (daysAgo == null) return "No recent solves";
  if (daysAgo <= 0) return "Active today";
  if (daysAgo === 1) return "Active yesterday";
  if (daysAgo <= 14) return `Active ${daysAgo}d ago`;
  if (daysAgo <= 45) return `Active ${Math.round(daysAgo / 7)}w ago`;
  return `Last solve ${daysAgo}d ago`;
}

/** Canonical unordered pair key for two user IDs. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function normalizeChoiceList(raw: FormAnswers[string] | undefined): string[] {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw.map((v) => String(v).trim()).filter(Boolean);
  const s = String(raw).trim();
  return s ? [s] : [];
}

function findSharedChoiceAnswers(
  a: NudgeCandidate,
  b: NudgeCandidate,
  questions: FormQuestion[],
): { questionLabel: string; value: string }[] {
  if (!a.isRespondent || !b.isRespondent) return [];
  const shared: { questionLabel: string; value: string }[] = [];
  for (const q of questions) {
    if (q.type !== "single_choice" && q.type !== "dropdown" && q.type !== "multiple_choice") continue;
    const valsA = normalizeChoiceList(a.answers[q.id]);
    const valsB = normalizeChoiceList(b.answers[q.id]);
    if (!valsA.length || !valsB.length) continue;
    const setB = new Set(valsB.map((v) => v.toLowerCase()));
    for (const v of valsA) {
      if (setB.has(v.toLowerCase())) {
        shared.push({ questionLabel: q.label, value: v });
        break;
      }
    }
  }
  return shared;
}

const VALID_BATCH_MIN = 2015;
const VALID_BATCH_MAX = 2035;

/**
 * Extract a student's PSUT Student ID (7–9 digits starting with 201x/202x)
 * from their form answers (preferring primary student-id keys over member 2/3)
 * or from their PSUT email address.
 */
export function extractCandidateStudentId(
  email?: string | null,
  answers?: FormAnswers,
): string | null {
  if (answers) {
    const primaryKeys = ["q_sid", "q_student_id", "student_id", "sid"];
    for (const k of primaryKeys) {
      const raw = answers[k];
      if (typeof raw !== "string" && typeof raw !== "number") continue;
      const s = String(raw).trim();
      if (/^(20[12][0-9])\d{3,5}$/.test(s)) return s;
    }
    for (const [k, raw] of Object.entries(answers)) {
      if (/_m[23]|member[_\s]?[23]|teammate/i.test(k)) continue;
      if (typeof raw !== "string" && typeof raw !== "number") continue;
      const s = String(raw).trim();
      if (/^(20[12][0-9])\d{3,5}$/.test(s)) return s;
    }
  }

  if (email) {
    const local = email.split("@")[0] ?? "";
    const m = local.match(/(?:^|[^0-9])((20[12][0-9])\d{3,5})(?:$|[^0-9])/);
    if (m) return m[1];
  }

  return null;
}

/**
 * Resolve a member's intake batch year: uses their profile `batch` first, and
 * falls back to inferring from their Student ID (PSUT email or primary Student ID answer).
 */
export function inferBatchYear(
  explicitBatch: number | null | undefined,
  email?: string | null,
  answers?: FormAnswers,
): { batch: number | null; inferred: boolean } {
  if (
    typeof explicitBatch === "number" &&
    Number.isInteger(explicitBatch) &&
    explicitBatch >= VALID_BATCH_MIN &&
    explicitBatch <= VALID_BATCH_MAX
  ) {
    return { batch: explicitBatch, inferred: false };
  }

  const sid = extractCandidateStudentId(email, answers);
  if (sid) {
    const y = Number(sid.slice(0, 4));
    if (y >= VALID_BATCH_MIN && y <= VALID_BATCH_MAX) return { batch: y, inferred: true };
  }

  return { batch: null, inferred: false };
}

/**
 * Score how well `candidate` fits as a recommended connection for `target`.
 * Returns a transparent 0..100 score along with human-readable reasons.
 */
export function scoreRecommendation(
  target: NudgeCandidate,
  candidate: NudgeCandidate,
  questions: FormQuestion[],
  strategy: MatchStrategy = "well_rounded",
  alreadyConnectedIds?: Set<string>,
): ScoredRecommendation {
  let raw = 20; // baseline so valid reachable peers don't show 0%
  const reasons: MatchReason[] = [];

  const targetHasSparseData = target.rating == null && target.tracks.length === 0;
  const candidateHasSparseData = candidate.rating == null && candidate.tracks.length === 0;
  const eitherSparse = targetHasSparseData || candidateHasSparseData;

  // 1. Codeforces rating compatibility
  const ratingWeight =
    strategy === "similar_rating" ? 1.3 : strategy === "same_answers" || strategy === "same_batch" ? 0.55 : 1.0;
  if (strategy === "balanced_mentor") {
    if (target.rating != null && candidate.rating != null) {
      const diff = Math.abs(target.rating - candidate.rating);
      if (diff >= 250 && diff <= 700) {
        raw += 34;
        const higher = candidate.rating > target.rating ? `+${diff}` : `-${diff}`;
        reasons.push({ label: `Balanced CF gap (${higher})`, tone: "good" });
      } else if (diff >= 150 && diff <= 1000) {
        raw += 20;
        reasons.push({ label: `Complementary rating`, tone: "info" });
      } else if (diff < 150) {
        raw += 8;
        reasons.push({ label: `Similar CF rating (±${diff})`, tone: "info" });
      }
    } else if (
      (target.rating != null && target.rating >= 1100 && candidate.rating == null) ||
      (candidate.rating != null && candidate.rating >= 1100 && target.rating == null)
    ) {
      raw += 28;
      reasons.push({ label: "Mentor + newcomer pair", tone: "good" });
    }
  } else {
    if (target.rating != null && candidate.rating != null) {
      const diff = Math.abs(target.rating - candidate.rating);
      if (diff <= 150) {
        raw += Math.round(32 * ratingWeight);
        reasons.push({ label: `Very close CF rating (±${diff})`, tone: "good" });
      } else if (diff <= 300) {
        raw += Math.round(24 * ratingWeight);
        reasons.push({ label: `Similar CF rating (±${diff})`, tone: "good" });
      } else if (diff <= 500) {
        raw += Math.round(13 * ratingWeight);
        reasons.push({ label: `Compatible rating (±${diff})`, tone: "info" });
      }
    } else if (target.rating == null && candidate.rating == null) {
      raw += Math.round(16 * ratingWeight);
      reasons.push({ label: "Both unrated on CF", tone: "info" });
    }
  }

  // 2. Shared training track(s) this semester
  const targetTracks = new Set(target.tracks.map((t) => t.toLowerCase()));
  const sharedTracks = candidate.tracks.filter((t) => targetTracks.has(t.toLowerCase()));
  if (sharedTracks.length > 0) {
    raw += strategy === "same_answers" || strategy === "same_batch" ? 12 : 20;
    reasons.push({ label: `Same track: ${sharedTracks[0]}`, tone: "accent" });
  }

  // 3. Shared form choice answers
  const sharedAnswers = findSharedChoiceAnswers(target, candidate, questions);
  if (sharedAnswers.length > 0) {
    const perAnswer = strategy === "same_answers" ? 18 : 11;
    const cap = strategy === "same_answers" ? 42 : 24;
    raw += Math.min(cap, sharedAnswers.length * perAnswer);
    const top = sharedAnswers[0];
    const shortVal = top.value.length > 28 ? `${top.value.slice(0, 27)}…` : top.value;
    reasons.push({
      label: sharedAnswers.length > 1 ? `Same answers (${sharedAnswers.length})` : `Same: ${shortVal}`,
      tone: "good",
    });
  }

  // 4. Batch / intake year (boosted automatically when either member lacks CF/track data, or in same_batch mode)
  if (target.batch != null && candidate.batch != null) {
    const bDiff = Math.abs(target.batch - candidate.batch);
    const exactPts = strategy === "same_batch" ? 38 : eitherSparse ? 28 : 12;
    const closePts = strategy === "same_batch" ? 20 : eitherSparse ? 14 : 6;
    if (bDiff === 0) {
      raw += exactPts;
      reasons.unshift({
        label: eitherSparse ? `Same batch (${candidate.batch}) · key match` : `Same batch (${candidate.batch})`,
        tone: "good",
      });
    } else if (bDiff === 1) {
      raw += closePts;
      reasons.push({ label: `Close batch (${candidate.batch})`, tone: "info" });
    }
  }

  // 5. Recent activity & reachability
  if (candidate.lastSolvedDaysAgo != null && candidate.lastSolvedDaysAgo <= 14) {
    raw += 6;
    reasons.push({ label: "Active recently", tone: "info" });
  }
  if (candidate.hasDiscord) {
    raw += 4;
  }

  // 6. Respondent bonus (prefer connecting people who both signed up for this form)
  if (candidate.isRespondent) {
    raw += 6;
  }

  // 7. Fairness / dedupe adjustments
  if (alreadyConnectedIds?.has(candidate.userId)) {
    raw -= 45;
    reasons.push({ label: "Already connected", tone: "info" });
  } else if (candidate.nudgeCount > 0) {
    raw -= Math.min(18, candidate.nudgeCount * 9);
  }

  const score = Math.max(5, Math.min(99, Math.round(raw)));
  return { candidate, score, reasons: reasons.slice(0, 4), sharedAnswers };
}

/**
 * Canonical check for whether a form has team registration structure
 * (Team Finder enabled, a `q_mode` question, or explicit Member 2/3 teammate fields).
 * Shared by server actions and client UI so both enforce identical team caps.
 */
export function formHasTeamStructure(schema: FormSchema): boolean {
  if (schema.teamFinder?.enabled) return true;
  for (const sec of schema.sections) {
    for (const q of sec.questions) {
      if (q.id === "q_mode" || /^q_m[23]_/i.test(q.id) || /\bmember\s*[23]\b/i.test(q.label)) {
        return true;
      }
    }
  }
  return false;
}

/** Estimate a single submission's party headcount from its answers (1 for solo, 2 for pair, 3 for trio). */
export function estimateAnswerPartySize(answers: FormAnswers, schema?: FormSchema): number {
  const isFilled = (v: unknown) =>
    (typeof v === "string" && v.trim().length > 0) ||
    (typeof v === "number" && Number.isFinite(v));

  let hasM2 = Object.entries(answers).some(
    ([k, v]) => /^q_m2_|member[_\s]?2/i.test(k) && isFilled(v),
  );
  let hasM3 = Object.entries(answers).some(
    ([k, v]) => /^q_m3_|member[_\s]?3/i.test(k) && isFilled(v),
  );

  if (schema && (!hasM2 || !hasM3)) {
    for (const sec of schema.sections) {
      const blockTitleById = new Map((sec.blocks ?? []).map((b) => [b.id, b.title]));
      for (const q of sec.questions) {
        if (!isFilled(answers[q.id])) continue;
        const blockTitle = q.blockId ? (blockTitleById.get(q.blockId) ?? "") : "";
        const hay = `${q.label} ${blockTitle}`;
        if (!hasM2 && /\bmember\s*2\b/i.test(hay)) hasM2 = true;
        if (!hasM3 && /\bmember\s*3\b/i.test(hay)) hasM3 = true;
      }
    }
  }

  let count = 1;
  if (hasM2) count++;
  if (hasM3) count++;
  if (count === 1 && answers[TEAM_FINDER_STATUS_KEY] === "need_1") return 2;
  return count;
}

/**
 * Determine whether a respondent is looking for teammates or already on a full /
 * non-seeking team, using Team Finder status, choice-based registration-mode answers,
 * and computed party headcount.
 */
export function resolveCandidateTeamStatus(opts: {
  schema: FormSchema;
  answers: FormAnswers;
  partySize: number;
  hasTeamStructure: boolean;
}): {
  teamStatus: TeamFinderStatus | null;
  partySize: number;
  lookingForTeammates: boolean;
} {
  const { schema, answers, hasTeamStructure } = opts;
  const teamFinderEnabled = Boolean(schema.teamFinder?.enabled);
  const policy = resolveTeamPolicy(schema.teamFinder);
  const maxTeamSize = policy.maxTeamSize;
  const partySize = Math.max(1, opts.partySize);

  // Non-team forms (no Team Finder and no team structure): everyone is eligible to connect.
  if (!teamFinderEnabled && !hasTeamStructure) {
    return { teamStatus: null, partySize: 1, lookingForTeammates: true };
  }

  // 1. Explicit Team Finder status takes top precedence.
  const rawTf = answers[TEAM_FINDER_STATUS_KEY];
  if (rawTf === "full") {
    return { teamStatus: "full", partySize, lookingForTeammates: false };
  }
  if (rawTf === "solo" || rawTf === "need_1") {
    const effectiveSize = rawTf === "need_1" ? Math.max(partySize, 2) : partySize;
    if (effectiveSize >= maxTeamSize) {
      return { teamStatus: "full", partySize: effectiveSize, lookingForTeammates: false };
    }
    return { teamStatus: rawTf, partySize: effectiveSize, lookingForTeammates: true };
  }

  // 2. Infer from registration-mode choice questions ONLY (never free-text team names or notes).
  const modeValues: string[] = [];
  if (typeof answers.q_mode === "string") modeValues.push(answers.q_mode);
  for (const sec of schema.sections) {
    for (const q of sec.questions) {
      if (q.id === "q_mode") continue;
      if (q.type !== "single_choice" && q.type !== "dropdown") continue;
      const v = answers[q.id];
      if (typeof v === "string") modeValues.push(v);
    }
  }
  for (const val of modeValues) {
    const derived = deriveTeamFinderStatusFromMode(val);
    if (derived === "full") {
      return { teamStatus: "full", partySize, lookingForTeammates: false };
    }
    if (derived === "solo" || derived === "need_1") {
      const effectiveSize = derived === "need_1" ? Math.max(partySize, 2) : partySize;
      if (effectiveSize >= maxTeamSize) {
        return { teamStatus: "full", partySize: effectiveSize, lookingForTeammates: false };
      }
      return { teamStatus: derived, partySize: effectiveSize, lookingForTeammates: true };
    }
  }

  // 3. Fallback: already at max capacity, registered a team of 2+ without asking for more,
  //    or Team Finder is enabled and they didn't opt into solo / need_1.
  if (partySize >= maxTeamSize || partySize >= 2 || teamFinderEnabled) {
    return { teamStatus: "full", partySize, lookingForTeammates: false };
  }

  return { teamStatus: "solo", partySize: 1, lookingForTeammates: true };
}

/** True when a candidate is open to teammates and not already on a full or maxed-out team. */
export function isEligibleForTeamNudge(c: NudgeCandidate, maxTeamSize?: number): boolean {
  if (c.assignedTeamName) return false;
  if (c.lookingForTeammates === false) return false;
  if (c.teamStatus === "full") return false;
  if (maxTeamSize != null && partyHeadcount(c) >= maxTeamSize) return false;
  return true;
}

export function partyHeadcount(c: NudgeCandidate): number {
  if (typeof c.partySize === "number" && c.partySize >= 1) return c.partySize;
  return c.teamStatus === "need_1" ? 2 : 1;
}

/** Rank candidate matches for a single target user (skips full / non-seeking teams & over-capacity pairs). */
export function rankRecommendations(
  target: NudgeCandidate,
  pool: NudgeCandidate[],
  questions: FormQuestion[],
  strategy: MatchStrategy = "well_rounded",
  alreadyConnectedIds?: Set<string>,
  limit = 8,
  maxTeamSize = 3,
): ScoredRecommendation[] {
  if (maxTeamSize < 2 || !isEligibleForTeamNudge(target, maxTeamSize)) return [];
  const targetSize = partyHeadcount(target);

  return pool
    .filter((c) => {
      if (c.userId === target.userId) return false;
      if (!isEligibleForTeamNudge(c, maxTeamSize)) return false;
      const candSize = partyHeadcount(c);
      // Never pair two parties whose combined size exceeds the form's max team size (e.g. 2 + 2 > 3).
      if (targetSize + candSize > maxTeamSize) return false;
      return true;
    })
    .map((c) => scoreRecommendation(target, c, questions, strategy, alreadyConnectedIds))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.candidate.isRespondent !== b.candidate.isRespondent) return a.candidate.isRespondent ? -1 : 1;
      if (a.candidate.nudgeCount !== b.candidate.nudgeCount) return a.candidate.nudgeCount - b.candidate.nudgeCount;
      if (a.candidate.hasDiscord !== b.candidate.hasDiscord) return a.candidate.hasDiscord ? -1 : 1;
      return a.candidate.name.localeCompare(b.candidate.name);
    })
    .slice(0, limit);
}

/**
 * Greedily form disjoint suggested pairs or trios from eligible (team-seeking)
 * respondents so managers can connect solo/open registrants without ever
 * recommending full or non-seeking teams.
 */
export function suggestConnectionGroups(
  respondents: NudgeCandidate[],
  questions: FormQuestion[],
  strategy: MatchStrategy = "well_rounded",
  groupSize: 2 | 3 = 2,
  alreadyConnectedPairs?: Set<string>,
  maxGroups = 12,
  maxTeamSize = 3,
): SuggestedGroup[] {
  const eligible = respondents.filter((c) => isEligibleForTeamNudge(c, maxTeamSize));
  const targetHeadcount = Math.min(groupSize, maxTeamSize);
  if (eligible.length < 2 || targetHeadcount < 2) return [];

  // Single O(N^2) pass: score only pairs whose combined headcount fits within targetHeadcount.
  const pairScore = new Map<string, { score: number; reasons: MatchReason[] }>();
  const sortedPairs: { a: NudgeCandidate; b: NudgeCandidate; score: number; reasons: MatchReason[] }[] = [];
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      const a = eligible[i];
      const b = eligible[j];
      if (partyHeadcount(a) + partyHeadcount(b) > targetHeadcount) continue;
      const k = pairKey(a.userId, b.userId);
      const connectedA = alreadyConnectedPairs?.has(k) ? new Set([b.userId]) : undefined;
      const connectedB = alreadyConnectedPairs?.has(k) ? new Set([a.userId]) : undefined;
      const ab = scoreRecommendation(a, b, questions, strategy, connectedA);
      const ba = scoreRecommendation(b, a, questions, strategy, connectedB);
      const avg = Math.round((ab.score + ba.score) / 2);
      const seen = new Set<string>();
      const mergedReasons: MatchReason[] = [];
      for (const r of [...ab.reasons, ...ba.reasons]) {
        if (!seen.has(r.label)) {
          seen.add(r.label);
          mergedReasons.push(r);
        }
      }
      const entry = { score: avg, reasons: mergedReasons.slice(0, 4) };
      pairScore.set(k, entry);
      sortedPairs.push({ a, b, ...entry });
    }
  }
  sortedPairs.sort((x, y) => y.score - x.score);

  const used = new Set<string>();
  const groups: SuggestedGroup[] = [];

  if (targetHeadcount <= 2) {
    for (const p of sortedPairs) {
      if (groups.length >= maxGroups) break;
      if (used.has(p.a.userId) || used.has(p.b.userId)) continue;
      used.add(p.a.userId);
      used.add(p.b.userId);
      groups.push({
        id: `grp_${p.a.userId.slice(0, 6)}_${p.b.userId.slice(0, 6)}`,
        members: [p.a, p.b],
        score: p.score,
        reasons: p.reasons,
      });
    }
    return groups;
  }

  // Group size 3: seed from best unused compatible pair.
  // If a pair of 2 (`need_1`) + a solo (1) already equals 3 people, form that complete trio directly;
  // otherwise pick the best 3rd unused solo member.
  for (const seed of sortedPairs) {
    if (groups.length >= maxGroups) break;
    if (used.has(seed.a.userId) || used.has(seed.b.userId)) continue;

    const seedHeadcount = partyHeadcount(seed.a) + partyHeadcount(seed.b);
    if (seedHeadcount === targetHeadcount) {
      // e.g. a pair of 2 (`need_1`) + 1 solo already makes a complete team of 3!
      used.add(seed.a.userId);
      used.add(seed.b.userId);
      groups.push({
        id: `grp_${seed.a.userId.slice(0, 6)}_${seed.b.userId.slice(0, 6)}`,
        members: [seed.a, seed.b],
        score: seed.score,
        reasons: seed.reasons,
      });
      continue;
    }

    let bestThird: NudgeCandidate | null = null;
    let bestAvg = -1;
    let bestReasons: MatchReason[] = [];
    for (const c of eligible) {
      if (used.has(c.userId) || c.userId === seed.a.userId || c.userId === seed.b.userId) continue;
      if (seedHeadcount + partyHeadcount(c) > targetHeadcount) continue;
      const ac = pairScore.get(pairKey(seed.a.userId, c.userId));
      const bc = pairScore.get(pairKey(seed.b.userId, c.userId));
      const ab = pairScore.get(pairKey(seed.a.userId, seed.b.userId));
      if (!ac || !bc || !ab) continue;
      const avg = Math.round((ab.score + ac.score + bc.score) / 3);
      if (avg > bestAvg) {
        bestAvg = avg;
        bestThird = c;
        const seen = new Set<string>();
        bestReasons = [...ab.reasons, ...ac.reasons, ...bc.reasons]
          .filter((r) => {
            if (seen.has(r.label)) return false;
            seen.add(r.label);
            return true;
          })
          .slice(0, 4);
      }
    }

    if (bestThird) {
      used.add(seed.a.userId);
      used.add(seed.b.userId);
      used.add(bestThird.userId);
      groups.push({
        id: `grp_${seed.a.userId.slice(0, 5)}_${seed.b.userId.slice(0, 5)}_${bestThird.userId.slice(0, 5)}`,
        members: [seed.a, seed.b, bestThird],
        score: bestAvg,
        reasons: bestReasons,
      });
    }
  }

  return groups;
}

/** Extract choice questions that actually have respondent answers for quick filtering (e.g. Solo vs Team). */
export function detectAnswerFilterOptions(
  schema: FormSchema,
  respondents: NudgeCandidate[],
): AnswerFilterOption[] {
  const result: AnswerFilterOption[] = [];
  for (const sec of schema.sections) {
    for (const q of sec.questions) {
      if (q.type !== "single_choice" && q.type !== "dropdown" && q.type !== "multiple_choice") continue;
      const counts = new Map<string, number>();
      for (const r of respondents) {
        for (const val of normalizeChoiceList(r.answers[q.id])) {
          counts.set(val, (counts.get(val) ?? 0) + 1);
        }
      }
      if (counts.size > 0) {
        result.push({
          questionId: q.id,
          questionLabel: q.label,
          values: [...counts.entries()]
            .map(([value, count]) => ({ value, count }))
            .sort((a, b) => b.count - a.count),
        });
      }
    }
  }
  return result;
}

export function buildNudgeTitle(formTitle: string, mode: NudgeMode, isDirectNote = false): string {
  const clean = formTitle.trim().slice(0, 120);
  if (isDirectNote) return `Committee Note · ${clean}`;
  return mode === "mutual" ? `Connection Match · ${clean}` : `Recommended Connection · ${clean}`;
}

function firstNameOf(fullName?: string | null): string | null {
  const clean = fullName?.trim();
  if (!clean) return null;
  return clean.split(/\s+/)[0] || null;
}

function formatPeerInline(
  p: Pick<FormTeamMemberSnapshot, "name" | "studentId" | "handle" | "rating" | "tracks" | "batch" | "email">,
  shareEmail: boolean,
): string {
  const idPart = p.studentId ? ` (ID ${p.studentId})` : "";
  const handlePart = p.handle ? ` @${p.handle}` : "";
  const meta: string[] = [];
  if (p.rating != null) meta.push(`CF ${p.rating}`);
  if (p.tracks.length > 0) meta.push(p.tracks[0]);
  if (p.batch != null) meta.push(`Batch ${p.batch}`);
  const metaPart = meta.length ? ` · ${meta.join(" · ")}` : "";
  const emailPart = shareEmail && p.email ? ` — ${p.email}` : "";
  return `${p.name}${idPart}${handlePart}${metaPart}${emailPart}`;
}

export function buildNudgeBody(opts: {
  formTitle: string;
  mode: NudgeMode;
  recommended: FormNudgeRecommendedSnapshot[];
  recipientName?: string | null;
  customNote?: string | null;
  shareEmail: boolean;
  discordInviteUrl?: string | null;
}): string {
  const lines: string[] = [];
  const first = firstNameOf(opts.recipientName);
  const greeting = first ? `Hey ${first}! ` : "";
  const note = opts.customNote?.trim();

  if (opts.recommended.length === 0) {
    lines.push(note ? `${greeting}${note}` : `${greeting}You have an update from the committee for "${opts.formTitle}".`);
    lines.push("");
    lines.push("Open the form page on PXL Arena for full details or to update your response.");
    return lines.join("\n");
  }

  if (note) {
    lines.push(`${greeting}${note}`);
    lines.push("");
    for (const p of opts.recommended) {
      lines.push(`• ${formatPeerInline(p, opts.shareEmail)}`);
    }
  } else if (opts.recommended.length === 1) {
    const p = opts.recommended[0];
    const idPhrase = p.studentId ? ` (ID ${p.studentId})` : "";
    const emailPhrase = opts.shareEmail && p.email ? ` — ${p.email}` : "";
    if (opts.mode === "mutual") {
      lines.push(
        `${greeting}We think ${p.name}${idPhrase}${emailPhrase} is a great fit for you for "${opts.formTitle}" — maybe shoot them a message and say hi!`,
      );
    } else {
      lines.push(
        `${greeting}We think ${p.name}${idPhrase}${emailPhrase} could be a great connection for "${opts.formTitle}" — reach out and say hi!`,
      );
    }
    const meta: string[] = [];
    if (p.handle) meta.push(`@${p.handle}`);
    if (p.rating != null) meta.push(`CF ${p.rating}`);
    if (p.tracks.length > 0) meta.push(p.tracks[0]);
    if (p.batch != null) meta.push(`Batch ${p.batch}`);
    if (meta.length > 0) {
      lines.push(`• ${meta.join(" · ")}`);
    }
  } else {
    if (opts.mode === "mutual") {
      lines.push(
        `${greeting}We think you'd be a great fit with these ${opts.recommended.length} teammates for "${opts.formTitle}" — maybe shoot them a message to connect:`,
      );
    } else {
      lines.push(
        `${greeting}Here are ${opts.recommended.length} recommended peers for "${opts.formTitle}" — reach out and say hi:`,
      );
    }
    lines.push("");
    for (const p of opts.recommended) {
      lines.push(`• ${formatPeerInline(p, opts.shareEmail)}`);
    }
  }

  lines.push("");
  lines.push("Open the form page on PXL Arena to view their profile links and connect!");
  return lines.join("\n");
}

export function buildFormedTeamTitle(formTitle: string, teamName?: string | null): string {
  const cleanForm = formTitle.trim().slice(0, 90);
  const cleanTeam = teamName?.trim().slice(0, 50);
  return cleanTeam ? `Team Assigned: ${cleanTeam} · ${cleanForm}` : `Team Assigned · ${cleanForm}`;
}

export function buildFormedTeamBody(opts: {
  formTitle: string;
  teamName: string;
  teammates: FormTeamMemberSnapshot[];
  recipientName?: string | null;
  customNote?: string | null;
  shareEmail: boolean;
}): string {
  const lines: string[] = [];
  const first = firstNameOf(opts.recipientName);
  const greeting = first ? `Hey ${first}! ` : "";
  const cleanTeam = opts.teamName.trim();
  const note = opts.customNote?.trim();

  lines.push(
    `${greeting}You have been officially assigned to team "${cleanTeam}" for "${opts.formTitle}" by the committee. Your team is now locked in — reach out to your teammates below to coordinate:`,
  );
  lines.push("");
  for (const m of opts.teammates) {
    lines.push(`• ${formatPeerInline(m, opts.shareEmail)}`);
  }

  if (note) {
    lines.push("");
    lines.push(`Committee note: ${note}`);
  }

  lines.push("");
  lines.push("Open the form page on PXL Arena to view your official team card and contact details.");
  return lines.join("\n");
}

/** Pick the next non-colliding default team name ("Team #N") based on existing team names. */
export function nextDefaultTeamName(existingNames: string[]): string {
  let maxNum = 0;
  for (const name of existingNames) {
    const m = name.trim().match(/^team\s*#(\d+)$/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > maxNum) maxNum = n;
    }
  }
  return `Team #${Math.max(maxNum, existingNames.length) + 1}`;
}
