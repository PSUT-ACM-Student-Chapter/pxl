import type { FormAnswers, FormQuestion, FormSchema } from "./form-schema";

// Pure recommendation, group-pairing, and nudge-message helpers for connecting
// people from form responses (and optionally across the Arena community).
// Shared by the responses UI, server actions, and unit tests (no DB imports).

export type NudgeSource = "auto" | "manual" | "mixed";
export type NudgeMode = "mutual" | "one_way";

export type FormNudgeRecommendedSnapshot = {
  userId: string;
  name: string;
  handle: string | null;
  rating: number | null;
  batch: number | null;
  tracks: string[];
  email?: string | null;
  reasons?: string[];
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
 * Resolve a member's intake batch year: uses their profile `batch` first, and
 * falls back to inferring from a PSUT student email (e.g. `20240123@std.psut.edu.jo`)
 * or a Student ID answer on the form (e.g. `20240123`) when profile data is empty.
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

  // Try PSUT student email local part (e.g. ahm20240123@std.psut.edu.jo or 20240123@...)
  if (email) {
    const local = email.split("@")[0] ?? "";
    const m = local.match(/(?:^|[^0-9])(20[12][0-9])\d{3,5}(?:$|[^0-9])/);
    if (m) {
      const y = Number(m[1]);
      if (y >= VALID_BATCH_MIN && y <= VALID_BATCH_MAX) return { batch: y, inferred: true };
    }
  }

  // Try Student ID answers on the form (7–9 digit numeric strings starting with 201x/202x)
  if (answers) {
    for (const raw of Object.values(answers)) {
      if (typeof raw !== "string" && typeof raw !== "number") continue;
      const s = String(raw).trim();
      const m = s.match(/^(20[12][0-9])\d{3,5}$/);
      if (m) {
        const y = Number(m[1]);
        if (y >= VALID_BATCH_MIN && y <= VALID_BATCH_MAX) return { batch: y, inferred: true };
      }
    }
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

/** Rank candidate matches for a single target user. */
export function rankRecommendations(
  target: NudgeCandidate,
  pool: NudgeCandidate[],
  questions: FormQuestion[],
  strategy: MatchStrategy = "well_rounded",
  alreadyConnectedIds?: Set<string>,
  limit = 8,
): ScoredRecommendation[] {
  return pool
    .filter((c) => c.userId !== target.userId)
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
 * Greedily form disjoint suggested pairs or trios from a pool of respondents
 * so managers can connect whole batches of solo registrants in a few clicks.
 */
export function suggestConnectionGroups(
  respondents: NudgeCandidate[],
  questions: FormQuestion[],
  strategy: MatchStrategy = "well_rounded",
  groupSize: 2 | 3 = 2,
  alreadyConnectedPairs?: Set<string>,
  maxGroups = 12,
): SuggestedGroup[] {
  if (respondents.length < 2) return [];

  // Precompute pairwise scores (symmetric average of A→B and B→A).
  const pairScore = new Map<string, { score: number; reasons: MatchReason[] }>();
  for (let i = 0; i < respondents.length; i++) {
    for (let j = i + 1; j < respondents.length; j++) {
      const a = respondents[i];
      const b = respondents[j];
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
      pairScore.set(k, { score: avg, reasons: mergedReasons.slice(0, 4) });
    }
  }

  const used = new Set<string>();
  const groups: SuggestedGroup[] = [];

  if (groupSize === 2) {
    // Sort all candidate pairs by score desc, pick greedily.
    const allPairs: { a: NudgeCandidate; b: NudgeCandidate; score: number; reasons: MatchReason[] }[] = [];
    for (let i = 0; i < respondents.length; i++) {
      for (let j = i + 1; j < respondents.length; j++) {
        const a = respondents[i];
        const b = respondents[j];
        const info = pairScore.get(pairKey(a.userId, b.userId))!;
        allPairs.push({ a, b, score: info.score, reasons: info.reasons });
      }
    }
    allPairs.sort((x, y) => y.score - x.score);

    for (const p of allPairs) {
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

  // Group size 3: seed from best unused pair, then pick the best 3rd unused member.
  const sortedPairs: { a: NudgeCandidate; b: NudgeCandidate; score: number }[] = [];
  for (let i = 0; i < respondents.length; i++) {
    for (let j = i + 1; j < respondents.length; j++) {
      const a = respondents[i];
      const b = respondents[j];
      const info = pairScore.get(pairKey(a.userId, b.userId))!;
      sortedPairs.push({ a, b, score: info.score });
    }
  }
  sortedPairs.sort((x, y) => y.score - x.score);

  for (const seed of sortedPairs) {
    if (groups.length >= maxGroups) break;
    if (used.has(seed.a.userId) || used.has(seed.b.userId)) continue;

    let bestThird: NudgeCandidate | null = null;
    let bestAvg = -1;
    let bestReasons: MatchReason[] = [];
    for (const c of respondents) {
      if (used.has(c.userId) || c.userId === seed.a.userId || c.userId === seed.b.userId) continue;
      const ac = pairScore.get(pairKey(seed.a.userId, c.userId))!;
      const bc = pairScore.get(pairKey(seed.b.userId, c.userId))!;
      const ab = pairScore.get(pairKey(seed.a.userId, seed.b.userId))!;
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

export function buildNudgeTitle(formTitle: string, mode: NudgeMode): string {
  const clean = formTitle.trim().slice(0, 120);
  return mode === "mutual" ? `Connection Match · ${clean}` : `Recommended Connection · ${clean}`;
}

export function buildNudgeBody(opts: {
  formTitle: string;
  mode: NudgeMode;
  recommended: FormNudgeRecommendedSnapshot[];
  customNote?: string | null;
  shareEmail: boolean;
}): string {
  const lines: string[] = [];
  const note = opts.customNote?.trim();
  if (note) {
    lines.push(note);
  } else if (opts.mode === "mutual") {
    lines.push(`You've been connected with ${opts.recommended.length === 1 ? "a peer" : "peers"} from "${opts.formTitle}"!`);
  } else {
    lines.push(`Here ${opts.recommended.length === 1 ? "is a recommended person" : "are recommended people"} to connect with for "${opts.formTitle}":`);
  }

  lines.push("");
  for (const p of opts.recommended) {
    const parts: string[] = [p.name];
    if (p.handle) parts.push(`@${p.handle}`);
    const meta: string[] = [];
    if (p.rating != null) meta.push(`CF ${p.rating}`);
    if (p.tracks.length > 0) meta.push(p.tracks[0]);
    if (p.batch != null) meta.push(`Batch ${p.batch}`);
    const metaStr = meta.length ? ` (${meta.join(" · ")})` : "";
    const emailStr = opts.shareEmail && p.email ? ` — ${p.email}` : "";
    lines.push(`• ${parts.join(" ")}${metaStr}${emailStr}`);
  }

  lines.push("");
  lines.push("Open the form page on PXL Arena to view their profile links and connect!");
  return lines.join("\n");
}
