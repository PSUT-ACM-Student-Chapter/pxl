import {
  allQuestions,
  formatAnswerValue,
  type FormAnswers,
  type FormCategory,
  type FormQuestion,
  type FormSchema,
} from "./form-schema";

// Pure registration & response analytics engine for custom event and contest forms.
// Detects team structures (solo, teams of 2, teams of 3, 4+...), calculates true
// participant headcount, spots duplicate student IDs / team names / accounts,
// summarizes Codeforces rating tiers, and builds registration velocity metrics.

export type AnalyticsResponseInput = {
  id: string;
  submittedIso: string;
  submittedDay: string;
  accountHandle: string | null;
  accountName: string | null;
  accountEmail: string | null;
  userRating: number | null;
  userCreatedAtIso?: string | null;
  userBatch?: number | null;
  userLastSolvedIso?: string | null;
  userDiscordLinked?: boolean | null;
  userKind?: string | null;
  answers: FormAnswers;
  lockedTeam?: { memberCount: number };
  attendanceStatus?: string | null;
  attendanceDeclineScope?: "team" | "member" | null;
};

export type DetectedMember = {
  slot: number;
  name: string | null;
  studentId: string | null;
};

export type ResponseEnrichment = {
  responseId: string;
  partySize: number;
  registeredPartySize: number;
  memberOut: boolean;
  teamName: string | null;
  members: DetectedMember[];
  conflictReasons: string[];
};

export type TeamSizeBucket = {
  size: number;
  label: string;
  shortLabel: string;
  responses: number;
  users: number;
  pctOfResponses: number;
  pctOfUsers: number;
};

export type RegistrationConflict = {
  kind: "student_id" | "team_name" | "account";
  value: string;
  count: number;
  responseIds: string[];
};

export type RatingTierBucket = {
  key: string;
  label: string;
  color: string;
  count: number;
  pct: number;
};

export type RatingSummary = {
  ratedCount: number;
  unratedCount: number;
  average: number | null;
  median: number | null;
  highest: number | null;
  lowest: number | null;
  tiers: RatingTierBucket[];
};

export type InsightBarBucket = {
  key: string;
  label: string;
  color: string;
  count: number;
  pct: number;
};

export type TenureSummary = {
  trackedCount: number;
  newCount: number;
  returningCount: number;
  guestCount: number;
  medianAgeLabel: string | null;
  buckets: InsightBarBucket[];
};

export type BatchSummary = {
  knownCount: number;
  topBatch: string | null;
  distinctCount: number;
  buckets: InsightBarBucket[];
};

export type ReadinessSummary = {
  signedInCount: number;
  cfLinkedCount: number;
  cfLinkedPct: number;
  discordLinkedCount: number;
  discordLinkedPct: number;
  active30dCount: number;
  active30dPct: number;
  activityBuckets: InsightBarBucket[];
};

export type DailyVelocityPoint = {
  day: string;
  responses: number;
  users: number;
};

export type FormRegistrationAnalytics = {
  totalResponses: number;
  totalUsers: number;
  uniqueRespondents: number;
  signedInCount: number;
  publicCount: number;
  hasTeamStructure: boolean;
  /** Maximum team size supported/observed (at least 3 when team slots exist up to 3). */
  targetTeamSize: number;
  soloCount: number;
  teamCount: number;
  usersInTeams: number;
  avgTeamSize: number | null;
  avgPartySize: number | null;
  /** Breakdown by exact party size: 1 (Solo), 2 (Teams of 2), 3 (Teams of 3), ... */
  sizeBuckets: TeamSizeBucket[];
  /** Practical contest planning: how many teams solos can form if paired up. */
  soloPairing: {
    targetSize: number;
    fullTeams: number;
    remainder: number;
    projectedTotalTeams: number;
  } | null;
  /** Duplicate student IDs, duplicate team names, or repeat accounts. */
  conflicts: RegistrationConflict[];
  conflictResponseIds: string[];
  /** Codeforces rating distribution among signed-in rated respondents. */
  ratings: RatingSummary;
  /** Arena account age distribution (new vs returning members). */
  tenure: TenureSummary;
  /** Student intake / batch year distribution (from Arena profile + Student IDs). */
  batches: BatchSummary;
  /** Arena solving activity and Discord/CF link readiness. */
  readiness: ReadinessSummary;
  /** Daily submissions + registered users timeline (last 14 active days). */
  dailyVelocity: DailyVelocityPoint[];
  last24hUsers: number;
  peakDay: DailyVelocityPoint | null;
  avgDailyResponses: number | null;
  /** Average % of questions answered per response (ignoring skipped/hidden via actual answers). */
  avgAnsweredQuestions: number | null;
  /** Per-response enrichment keyed by response ID (plain object for RSC serialization). */
  byResponseId: Record<string, ResponseEnrichment>;
};

// ---------------------------------------------------------------------------
// Schema structure detection (works for built-in templates & custom forms)
// ---------------------------------------------------------------------------

type MemberSlotQuestions = {
  slot: number;
  allIds: string[];
  nameId: string | null;
  studentIdId: string | null;
};

type DetectedFormStructure = {
  hasTeamStructure: boolean;
  maxSlot: number;
  primaryNameId: string | null;
  primaryStudentIdId: string | null;
  teamNameId: string | null;
  teamSizeQuestion: FormQuestion | null;
  modeQuestion: FormQuestion | null;
  memberSlots: MemberSlotQuestions[];
  allStudentIdQuestionIds: string[];
};

const MEMBER_SLOT_NUM_RE =
  /(?:team\s*)?(?:member|teammate|partner|player|participant)\s*#?\s*(\d+)\b/i;
const MEMBER_SLOT_ORD_RE =
  /\b(\d+)(?:st|nd|rd|th)\s*(?:team\s*)?(?:member|teammate|partner|player|participant)\b/i;
const PARTNER_GENERIC_RE = /\b(?:teammate|partner)\b/i;
const TEAM_NAME_RE = /\bteam\s*name\b/i;
const TEAM_SIZE_LABEL_RE =
  /\b(?:team\s*size|party\s*size|number\s+of\s+(?:team\s*)?members|how\s+many\s+(?:team\s*)?members|members\s+in\s+(?:your\s+)?team)\b/i;
const STUDENT_ID_RE = /\b(?:student\s*id|university\s*id|uni\s*id|academic\s*id|sid)\b/i;
const NAME_LABEL_RE = /\b(?:full\s*name|student\s*name|your\s*name|name)\b/i;
const SOLO_RE = /\b(?:solo|individual|single|alone|by\s+myself|1\s*member)\b/i;
const TEAM_RE = /\b(?:team|group|pair|duo|trio|squad)\b/i;

function extractSlotNumber(label: string): number | null {
  const m1 = label.match(MEMBER_SLOT_NUM_RE);
  if (m1) {
    const n = Number(m1[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 20) return n;
  }
  const m2 = label.match(MEMBER_SLOT_ORD_RE);
  if (m2) {
    const n = Number(m2[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 20) return n;
  }
  return null;
}

/** Parse a team size integer from a choice label or number answer (e.g. "Team of 3" -> 3, "Solo" -> 1). */
export function parsePartySizeHint(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 20) {
    return raw;
  }
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;

  // Exact integer string ("2", "3")
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n >= 1 && n <= 20 ? n : null;
  }
  // Explicit "team of N", "N members", "N players", "N people", "size N"
  const explicit =
    s.match(/\b(?:team\s*of|group\s*of|size\s*of?|party\s*of)\s*(\d{1,2})\b/i) ??
    s.match(/\b(\d{1,2})\s*(?:members?|players?|people|students?|persons?|teammates?)\b/i);
  if (explicit) {
    const n = Number(explicit[1]);
    if (n >= 1 && n <= 20) return n;
  }
  if (SOLO_RE.test(s) && !/\b[2-9]\b/.test(s)) return 1;
  if (/\b(?:pair|duo|twosome)\b/i.test(s)) return 2;
  if (/\b(?:trio|triple)\b/i.test(s)) return 3;
  if (/\b(?:quad|quartet)\b/i.test(s)) return 4;
  return null;
}

function detectFormStructure(schema: FormSchema, category?: FormCategory): DetectedFormStructure {
  const questions = allQuestions(schema);
  const blockTitleById = new Map<string, string>();
  for (const sec of schema.sections) {
    for (const blk of sec.blocks ?? []) {
      blockTitleById.set(blk.id, blk.title.trim());
    }
  }

  const slotMap = new Map<number, MemberSlotQuestions>();
  let primaryNameId: string | null = null;
  let primaryStudentIdId: string | null = null;
  let teamNameId: string | null = null;
  let teamSizeQuestion: FormQuestion | null = null;
  let modeQuestion: FormQuestion | null = null;
  const allStudentIdQuestionIds: string[] = [];

  for (const q of questions) {
    const label = q.label.trim();
    const blockTitle = q.blockId ? (blockTitleById.get(q.blockId) ?? "") : "";
    const slotNum = extractSlotNumber(label) ?? (blockTitle ? extractSlotNumber(blockTitle) : null);
    const isStudentId = STUDENT_ID_RE.test(label);
    const isTeamName = TEAM_NAME_RE.test(label);

    if (isStudentId) {
      allStudentIdQuestionIds.push(q.id);
    }

    if (slotNum != null && slotNum >= 2) {
      let entry = slotMap.get(slotNum);
      if (!entry) {
        entry = { slot: slotNum, allIds: [], nameId: null, studentIdId: null };
        slotMap.set(slotNum, entry);
      }
      entry.allIds.push(q.id);
      if (isStudentId && !entry.studentIdId) {
        entry.studentIdId = q.id;
      } else if (!isStudentId && NAME_LABEL_RE.test(label) && !entry.nameId) {
        entry.nameId = q.id;
      }
      continue;
    }

    if (isTeamName && !teamNameId) {
      teamNameId = q.id;
      continue;
    }

    if (
      !teamSizeQuestion &&
      (q.type === "number" || q.type === "single_choice" || q.type === "dropdown") &&
      TEAM_SIZE_LABEL_RE.test(label)
    ) {
      teamSizeQuestion = q;
      continue;
    }

    if (
      !modeQuestion &&
      (q.type === "single_choice" || q.type === "dropdown") &&
      q.options &&
      q.options.length >= 2
    ) {
      const hasSolo = q.options.some((o) => SOLO_RE.test(o.label));
      const hasTeam = q.options.some((o) => TEAM_RE.test(o.label) || parsePartySizeHint(o.label) != null);
      if (hasSolo && hasTeam) {
        modeQuestion = q;
      }
    }

    if (!primaryStudentIdId && isStudentId && (slotNum == null || slotNum === 1)) {
      primaryStudentIdId = q.id;
    }
    if (!primaryNameId && !isTeamName && !isStudentId && NAME_LABEL_RE.test(label) && (slotNum == null || slotNum === 1)) {
      primaryNameId = q.id;
    }
  }

  // Fallback for forms with an unnumbered "Partner / Teammate" field (slot 2)
  if (slotMap.size === 0) {
    const partnerIds: string[] = [];
    let partnerNameId: string | null = null;
    let partnerSidId: string | null = null;
    for (const q of questions) {
      if (q.id === teamNameId || q.id === primaryNameId || q.id === primaryStudentIdId) continue;
      if (PARTNER_GENERIC_RE.test(q.label)) {
        partnerIds.push(q.id);
        if (STUDENT_ID_RE.test(q.label) && !partnerSidId) partnerSidId = q.id;
        else if (!STUDENT_ID_RE.test(q.label) && !partnerNameId) partnerNameId = q.id;
      }
    }
    if (partnerIds.length > 0) {
      slotMap.set(2, { slot: 2, allIds: partnerIds, nameId: partnerNameId, studentIdId: partnerSidId });
    }
  }

  const memberSlots = [...slotMap.values()].sort((a, b) => a.slot - b.slot);
  const maxSlot = memberSlots.length > 0 ? Math.max(...memberSlots.map((s) => s.slot)) : 1;

  // Determine whether the form supports teams
  const hasTeamStructure =
    memberSlots.length > 0 ||
    teamSizeQuestion !== null ||
    modeQuestion !== null ||
    teamNameId !== null ||
    (category === "contest" &&
      schema.sections.some((s) => /\bteam\b/i.test(s.title)));

  return {
    hasTeamStructure,
    maxSlot,
    primaryNameId,
    primaryStudentIdId,
    teamNameId,
    teamSizeQuestion,
    modeQuestion,
    memberSlots,
    allStudentIdQuestionIds,
  };
}

function cleanText(raw: unknown): string | null {
  const s = formatAnswerValue(raw as FormAnswers[string] | undefined).trim();
  return s ? s : null;
}

function computePartySizeForAnswers(structure: DetectedFormStructure, answers: FormAnswers): number {
  let filledSlots = 1; // Primary respondent (slot 1)
  for (const slot of structure.memberSlots) {
    if (slot.allIds.some((id) => cleanText(answers[id]) !== null)) {
      filledSlots++;
    }
  }

  let partySize = filledSlots;
  if (structure.teamSizeQuestion) {
    const hinted = parsePartySizeHint(answers[structure.teamSizeQuestion.id]);
    if (hinted != null) {
      partySize = Math.max(partySize, hinted);
    }
  } else if (partySize === 1 && structure.modeQuestion) {
    // Only use mode question hint when no member slots were filled
    const modeHint = parsePartySizeHint(answers[structure.modeQuestion.id]);
    if (modeHint != null && structure.memberSlots.length === 0) {
      partySize = modeHint;
    }
  }

  return Math.max(1, partySize);
}

/**
 * Build a reusable party-size counter for a form schema so callers processing
 * multiple responses only run `detectFormStructure` once.
 */
export function createPartySizeCounter(
  schema: FormSchema,
  category?: FormCategory,
): (answers: FormAnswers) => number {
  const structure = detectFormStructure(schema, category);
  return (answers: FormAnswers) => computePartySizeForAnswers(structure, answers);
}

/**
 * Count how many participants/users a single form submission represents
 * (1 for an individual/solo response, 2+ for team submissions).
 * Uses the exact same structure detection as `computeFormAnalytics`.
 */
export function computeResponsePartySize(
  schema: FormSchema,
  answers: FormAnswers,
  category?: FormCategory,
): number {
  return createPartySizeCounter(schema, category)(answers);
}

function normalizeKey(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

function sizeBucketLabels(size: number): { label: string; shortLabel: string } {
  if (size === 1) return { label: "Solo (1)", shortLabel: "Solo" };
  return { label: `Teams of ${size}`, shortLabel: `${size}s` };
}

// ---------------------------------------------------------------------------
// Codeforces rating tier helpers
// ---------------------------------------------------------------------------

const RATING_TIERS = [
  { key: "newbie", label: "< 1200", color: "bg-beige-dark", test: (r: number) => r < 1200 },
  { key: "pupil", label: "1200–1399", color: "bg-phosphor", test: (r: number) => r >= 1200 && r < 1400 },
  { key: "specialist", label: "1400–1599", color: "bg-acm", test: (r: number) => r >= 1400 && r < 1600 },
  { key: "expert", label: "1600–1899", color: "bg-navy", test: (r: number) => r >= 1600 && r < 1900 },
  { key: "cm_plus", label: "1900+", color: "bg-grape", test: (r: number) => r >= 1900 },
] as const;

function computeRatings(responses: AnalyticsResponseInput[]): RatingSummary {
  const rated: number[] = [];
  let unratedCount = 0;
  for (const r of responses) {
    if (typeof r.userRating === "number" && Number.isFinite(r.userRating) && r.userRating > 0) {
      rated.push(r.userRating);
    } else {
      unratedCount++;
    }
  }
  if (rated.length === 0) {
    return {
      ratedCount: 0,
      unratedCount,
      average: null,
      median: null,
      highest: null,
      lowest: null,
      tiers: [],
    };
  }

  rated.sort((a, b) => a - b);
  const sum = rated.reduce((acc, v) => acc + v, 0);
  const mid = Math.floor(rated.length / 2);
  const median = rated.length % 2 === 1 ? rated[mid] : Math.round((rated[mid - 1] + rated[mid]) / 2);

  const tiers: RatingTierBucket[] = RATING_TIERS.map((t) => {
    const count = rated.filter(t.test).length;
    return {
      key: t.key,
      label: t.label,
      color: t.color,
      count,
      pct: Math.round((count / rated.length) * 100),
    };
  });

  return {
    ratedCount: rated.length,
    unratedCount,
    average: Math.round(sum / rated.length),
    median,
    highest: rated[rated.length - 1],
    lowest: rated[0],
    tiers,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function formatAgeDays(days: number): string {
  if (days < 1) return "< 1d";
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  const yrs = Math.round((days / 365) * 10) / 10;
  return `${yrs}y`;
}

function computeTenure(responses: AnalyticsResponseInput[], nowMs: number): TenureSummary {
  const ageDays: number[] = [];
  let guestCount = 0;

  for (const r of responses) {
    if (!r.userCreatedAtIso) {
      guestCount++;
      continue;
    }
    const createdMs = Date.parse(r.userCreatedAtIso);
    if (!Number.isFinite(createdMs)) {
      guestCount++;
      continue;
    }
    ageDays.push(Math.max(0, (nowMs - createdMs) / DAY_MS));
  }

  const trackedCount = ageDays.length;
  if (trackedCount === 0) {
    return {
      trackedCount: 0,
      newCount: 0,
      returningCount: 0,
      guestCount,
      medianAgeLabel: null,
      buckets: [],
    };
  }

  ageDays.sort((a, b) => a - b);
  const mid = Math.floor(trackedCount / 2);
  const medianDays =
    trackedCount % 2 === 1 ? ageDays[mid] : (ageDays[mid - 1] + ageDays[mid]) / 2;

  const tiers = [
    { key: "brand_new", label: "Brand new (< 7d)", color: "bg-phosphor", test: (d: number) => d < 7 },
    { key: "new_month", label: "New (7–30d)", color: "bg-acm", test: (d: number) => d >= 7 && d < 30 },
    { key: "regular", label: "Regular (1–6mo)", color: "bg-amber", test: (d: number) => d >= 30 && d < 180 },
    { key: "veteran", label: "Veteran (6mo+)", color: "bg-grape", test: (d: number) => d >= 180 },
  ];

  const buckets: InsightBarBucket[] = tiers.map((t) => {
    const count = ageDays.filter(t.test).length;
    return {
      key: t.key,
      label: t.label,
      color: t.color,
      count,
      pct: Math.round((count / trackedCount) * 100),
    };
  });

  const newCount = ageDays.filter((d) => d < 30).length;

  return {
    trackedCount,
    newCount,
    returningCount: trackedCount - newCount,
    guestCount,
    medianAgeLabel: formatAgeDays(medianDays),
    buckets,
  };
}

/** Extract a 4-digit university intake year (e.g. "20240123" -> 2024). */
export function extractBatchFromStudentId(sid: string | null | undefined): number | null {
  if (!sid) return null;
  const m = sid.trim().match(/^(20[12]\d)\d{3,6}$/);
  if (!m) return null;
  const yr = Number(m[1]);
  return yr >= 2015 && yr <= 2035 ? yr : null;
}

const BATCH_COLORS = ["bg-phosphor", "bg-acm", "bg-grape", "bg-amber", "bg-navy", "bg-beige-dark"];

function computeBatches(
  responses: AnalyticsResponseInput[],
  byResponseId: Record<string, ResponseEnrichment>,
): BatchSummary {
  const counts = new Map<number, number>();
  let knownCount = 0;

  for (const r of responses) {
    const enrich = byResponseId[r.id];
    const members = enrich?.members ?? [];

    if (members.length === 0) {
      if (r.userBatch != null && r.userBatch >= 2015 && r.userBatch <= 2035) {
        counts.set(r.userBatch, (counts.get(r.userBatch) ?? 0) + 1);
        knownCount++;
      }
      continue;
    }

    for (const m of members) {
      const yr =
        extractBatchFromStudentId(m.studentId) ??
        (m.slot === 1 && r.userBatch != null && r.userBatch >= 2015 && r.userBatch <= 2035
          ? r.userBatch
          : null);
      if (yr != null) {
        counts.set(yr, (counts.get(yr) ?? 0) + 1);
        knownCount++;
      }
    }
  }

  if (knownCount === 0) {
    return { knownCount: 0, topBatch: null, distinctCount: 0, buckets: [] };
  }

  const sorted = [...counts.entries()].sort(([a], [b]) => b - a);
  let topYear = sorted[0][0];
  let topCount = sorted[0][1];
  for (const [yr, cnt] of sorted) {
    if (cnt > topCount) {
      topYear = yr;
      topCount = cnt;
    }
  }

  const buckets: InsightBarBucket[] = sorted.slice(0, 6).map(([yr, count], idx) => ({
    key: String(yr),
    label: `Batch ${yr}`,
    color: BATCH_COLORS[idx % BATCH_COLORS.length],
    count,
    pct: Math.round((count / knownCount) * 100),
  }));

  return {
    knownCount,
    topBatch: String(topYear),
    distinctCount: counts.size,
    buckets,
  };
}

function computeReadiness(responses: AnalyticsResponseInput[], nowMs: number): ReadinessSummary {
  const signedIn = responses.filter((r) => {
    if (r.userCreatedAtIso !== undefined) {
      return Boolean(r.userCreatedAtIso || r.accountHandle);
    }
    return Boolean(r.accountEmail || r.accountHandle);
  });
  const signedInCount = signedIn.length;

  if (signedInCount === 0) {
    return {
      signedInCount: 0,
      cfLinkedCount: 0,
      cfLinkedPct: 0,
      discordLinkedCount: 0,
      discordLinkedPct: 0,
      active30dCount: 0,
      active30dPct: 0,
      activityBuckets: [],
    };
  }

  let cfLinkedCount = 0;
  let discordLinkedCount = 0;
  let active7d = 0;
  let active30dOnly = 0;
  let quiet = 0;
  let neverSolved = 0;

  for (const r of signedIn) {
    if (r.accountHandle) cfLinkedCount++;
    if (r.userDiscordLinked) discordLinkedCount++;

    if (!r.userLastSolvedIso) {
      neverSolved++;
      continue;
    }
    const solvedMs = Date.parse(r.userLastSolvedIso);
    if (!Number.isFinite(solvedMs)) {
      neverSolved++;
      continue;
    }
    const daysAgo = Math.max(0, (nowMs - solvedMs) / DAY_MS);
    if (daysAgo <= 7) active7d++;
    else if (daysAgo <= 30) active30dOnly++;
    else quiet++;
  }

  const active30dCount = active7d + active30dOnly;
  const pct = (n: number) => Math.round((n / signedInCount) * 100);

  const activityBuckets: InsightBarBucket[] = [
    { key: "week", label: "Solved this week", color: "bg-phosphor", count: active7d, pct: pct(active7d) },
    { key: "month", label: "Solved this month", color: "bg-acm", count: active30dOnly, pct: pct(active30dOnly) },
    { key: "quiet", label: "Quiet (30d+)", color: "bg-amber", count: quiet, pct: pct(quiet) },
    { key: "none", label: "No solves yet", color: "bg-beige-dark", count: neverSolved, pct: pct(neverSolved) },
  ];

  return {
    signedInCount,
    cfLinkedCount,
    cfLinkedPct: pct(cfLinkedCount),
    discordLinkedCount,
    discordLinkedPct: pct(discordLinkedCount),
    active30dCount,
    active30dPct: pct(active30dCount),
    activityBuckets,
  };
}

// ---------------------------------------------------------------------------
// Main analytics entrypoint
// ---------------------------------------------------------------------------

export function computeFormAnalytics(
  schema: FormSchema,
  responses: AnalyticsResponseInput[],
  options?: { category?: FormCategory; nowMs?: number },
): FormRegistrationAnalytics {
  const structure = detectFormStructure(schema, options?.category);
  const totalResponses = responses.length;
  const dayAgoMs = (options?.nowMs ?? 0) - 24 * 60 * 60 * 1000;

  const byResponseId: Record<string, ResponseEnrichment> = {};
  const sizeCounts = new Map<number, { responses: number; users: number }>();
  const dailyMap = new Map<string, { responses: number; users: number }>();

  // Duplicate trackers
  const studentIdRefs = new Map<string, { display: string; responseIds: Set<string>; occurrences: number }>();
  const teamNameRefs = new Map<string, { display: string; responseIds: Set<string> }>();
  const accountRefs = new Map<string, { display: string; responseIds: Set<string> }>();

  let totalUsers = 0;
  let signedInCount = 0;
  let last24hUsers = 0;
  let totalAnsweredCount = 0;
  let maxObservedSize = structure.maxSlot;

  for (const r of responses) {
    const isSignedIn = Boolean(r.accountEmail || r.accountHandle);
    if (isSignedIn) signedInCount++;

    // Count answered questions in this submission
    for (const val of Object.values(r.answers)) {
      if (val !== undefined && val !== null && val !== "" && (!Array.isArray(val) || val.length > 0)) {
        totalAnsweredCount++;
      }
    }

    const teamName = structure.teamNameId ? cleanText(r.answers[structure.teamNameId]) : null;
    const primaryName =
      (structure.primaryNameId ? cleanText(r.answers[structure.primaryNameId]) : null) ??
      r.accountName ??
      (r.accountHandle ? `@${r.accountHandle}` : null);
    const primaryStudentId = structure.primaryStudentIdId
      ? cleanText(r.answers[structure.primaryStudentIdId])
      : null;

    const members: DetectedMember[] = [{ slot: 1, name: primaryName, studentId: primaryStudentId }];

    // Inspect numbered member slots (Member 2, Member 3, ...)
    for (const slot of structure.memberSlots) {
      const hasAny = slot.allIds.some((id) => cleanText(r.answers[id]) !== null);
      if (!hasAny) continue;
      const mName = slot.nameId ? cleanText(r.answers[slot.nameId]) : cleanText(r.answers[slot.allIds[0]]);
      const mSid = slot.studentIdId ? cleanText(r.answers[slot.studentIdId]) : null;
      members.push({ slot: slot.slot, name: mName, studentId: mSid });
    }

    // Determine party size (drop by 1 when a single teammate marked themselves out)
    let registeredPartySize = computePartySizeForAnswers(structure, r.answers);
    if (r.lockedTeam?.memberCount) {
      registeredPartySize = Math.max(registeredPartySize, r.lockedTeam.memberCount);
    }
    const memberOut =
      r.attendanceDeclineScope === "member" && r.attendanceStatus !== "declined" && registeredPartySize > 1;
    const partySize = memberOut ? Math.max(1, registeredPartySize - 1) : registeredPartySize;

    if (partySize > maxObservedSize) maxObservedSize = partySize;
    totalUsers += partySize;

    // Daily velocity
    if (r.submittedDay) {
      const cur = dailyMap.get(r.submittedDay) ?? { responses: 0, users: 0 };
      cur.responses += 1;
      cur.users += partySize;
      dailyMap.set(r.submittedDay, cur);
    }

    if (options?.nowMs != null) {
      const ts = Date.parse(r.submittedIso);
      if (Number.isFinite(ts) && ts >= dayAgoMs) {
        last24hUsers += partySize;
      }
    }

    // Size bucket count
    const bucket = sizeCounts.get(partySize) ?? { responses: 0, users: 0 };
    bucket.responses += 1;
    bucket.users += partySize;
    sizeCounts.set(partySize, bucket);

    // Track Student IDs (across all detected student ID fields in this response)
    for (const sidQid of structure.allStudentIdQuestionIds) {
      const rawSid = cleanText(r.answers[sidQid]);
      if (!rawSid) continue;
      const key = normalizeKey(rawSid);
      let ref = studentIdRefs.get(key);
      if (!ref) {
        ref = { display: rawSid, responseIds: new Set(), occurrences: 0 };
        studentIdRefs.set(key, ref);
      }
      ref.responseIds.add(r.id);
      ref.occurrences += 1;
    }

    // Track Team Names
    if (teamName) {
      const key = normalizeKey(teamName);
      let ref = teamNameRefs.get(key);
      if (!ref) {
        ref = { display: teamName, responseIds: new Set() };
        teamNameRefs.set(key, ref);
      }
      ref.responseIds.add(r.id);
    }

    // Track Accounts (email or handle)
    const acctRaw = r.accountEmail ?? r.accountHandle;
    if (acctRaw) {
      const key = normalizeKey(acctRaw);
      let ref = accountRefs.get(key);
      if (!ref) {
        ref = { display: acctRaw, responseIds: new Set() };
        accountRefs.set(key, ref);
      }
      ref.responseIds.add(r.id);
    }

    byResponseId[r.id] = {
      responseId: r.id,
      partySize,
      registeredPartySize,
      memberOut,
      teamName,
      members,
      conflictReasons: [],
    };
  }

  // Collect conflicts
  const conflicts: RegistrationConflict[] = [];
  const conflictResponseIdSet = new Set<string>();

  for (const ref of studentIdRefs.values()) {
    if (ref.occurrences > 1) {
      const ids = [...ref.responseIds];
      conflicts.push({
        kind: "student_id",
        value: ref.display,
        count: ref.occurrences,
        responseIds: ids,
      });
      for (const id of ids) {
        conflictResponseIdSet.add(id);
        byResponseId[id]?.conflictReasons.push(`Duplicate Student ID: ${ref.display}`);
      }
    }
  }

  for (const ref of teamNameRefs.values()) {
    if (ref.responseIds.size > 1) {
      const ids = [...ref.responseIds];
      conflicts.push({
        kind: "team_name",
        value: ref.display,
        count: ids.length,
        responseIds: ids,
      });
      for (const id of ids) {
        conflictResponseIdSet.add(id);
        byResponseId[id]?.conflictReasons.push(`Duplicate Team Name: ${ref.display}`);
      }
    }
  }

  for (const ref of accountRefs.values()) {
    if (ref.responseIds.size > 1) {
      const ids = [...ref.responseIds];
      conflicts.push({
        kind: "account",
        value: ref.display,
        count: ids.length,
        responseIds: ids,
      });
      for (const id of ids) {
        conflictResponseIdSet.add(id);
        byResponseId[id]?.conflictReasons.push(`Multiple submissions: ${ref.display}`);
      }
    }
  }

  // Build ordered size buckets
  const sizesToShow = new Set<number>(sizeCounts.keys());
  if (structure.hasTeamStructure) {
    const upper = Math.max(3, maxObservedSize);
    for (let s = 1; s <= upper; s++) sizesToShow.add(s);
  }
  const sortedSizes = [...sizesToShow].sort((a, b) => a - b);

  const sizeBuckets: TeamSizeBucket[] = sortedSizes.map((size) => {
    const b = sizeCounts.get(size) ?? { responses: 0, users: 0 };
    const { label, shortLabel } = sizeBucketLabels(size);
    return {
      size,
      label,
      shortLabel,
      responses: b.responses,
      users: b.users,
      pctOfResponses: totalResponses > 0 ? Math.round((b.responses / totalResponses) * 100) : 0,
      pctOfUsers: totalUsers > 0 ? Math.round((b.users / totalUsers) * 100) : 0,
    };
  });

  const soloCount = sizeCounts.get(1)?.responses ?? 0;
  let teamCount = 0;
  let usersInTeams = 0;
  for (const [size, b] of sizeCounts.entries()) {
    if (size >= 2) {
      teamCount += b.responses;
      usersInTeams += b.users;
    }
  }

  const targetTeamSize = structure.hasTeamStructure ? Math.max(2, maxObservedSize) : 1;
  const soloPairing =
    structure.hasTeamStructure && soloCount > 0
      ? {
          targetSize: targetTeamSize,
          fullTeams: Math.floor(soloCount / targetTeamSize),
          remainder: soloCount % targetTeamSize,
          projectedTotalTeams: teamCount + Math.ceil(soloCount / targetTeamSize),
        }
      : null;

  // Daily velocity (last 14 active days)
  const dailyVelocity: DailyVelocityPoint[] = [...dailyMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
    .map(([day, v]) => ({ day, responses: v.responses, users: v.users }));

  let peakDay: DailyVelocityPoint | null = null;
  for (const pt of dailyVelocity) {
    if (!peakDay || pt.users > peakDay.users || (pt.users === peakDay.users && pt.responses > peakDay.responses)) {
      peakDay = pt;
    }
  }

  const uniqueRespondents =
    accountRefs.size > 0
      ? accountRefs.size + (totalResponses - signedInCount)
      : totalResponses;

  const effectiveNowMs = options?.nowMs ?? Date.now();

  return {
    totalResponses,
    totalUsers,
    uniqueRespondents,
    signedInCount,
    publicCount: totalResponses - signedInCount,
    hasTeamStructure: structure.hasTeamStructure,
    targetTeamSize,
    soloCount,
    teamCount,
    usersInTeams,
    avgTeamSize: teamCount > 0 ? Math.round((usersInTeams / teamCount) * 100) / 100 : null,
    avgPartySize: totalResponses > 0 ? Math.round((totalUsers / totalResponses) * 100) / 100 : null,
    sizeBuckets,
    soloPairing,
    conflicts,
    conflictResponseIds: [...conflictResponseIdSet],
    ratings: computeRatings(responses),
    tenure: computeTenure(responses, effectiveNowMs),
    batches: computeBatches(responses, byResponseId),
    readiness: computeReadiness(responses, effectiveNowMs),
    dailyVelocity,
    last24hUsers,
    peakDay,
    avgDailyResponses:
      dailyMap.size > 0 ? Math.round((totalResponses / dailyMap.size) * 10) / 10 : null,
    avgAnsweredQuestions:
      totalResponses > 0 ? Math.round((totalAnsweredCount / totalResponses) * 10) / 10 : null,
    byResponseId,
  };
}

/** Build a concise plain-text / Discord-ready registration summary for organizers. */
export function buildAnalyticsClipboardSummary(
  formTitle: string,
  analytics: FormRegistrationAnalytics,
): string {
  const lines: string[] = [
    `**${formTitle} — Registration Summary**`,
    `• Registered Users: **${analytics.totalUsers}** (${analytics.totalResponses} submission${analytics.totalResponses === 1 ? "" : "s"})`,
  ];

  if (analytics.hasTeamStructure) {
    const parts = analytics.sizeBuckets
      .filter((b) => b.responses > 0 || b.size <= 3)
      .map((b) => `${b.label}: **${b.responses}** (${b.users} user${b.users === 1 ? "" : "s"})`);
    lines.push(`• Breakdown: ${parts.join(" · ")}`);
    lines.push(`• Formed Teams: **${analytics.teamCount}** (${analytics.usersInTeams} users)`);
    if (analytics.soloPairing) {
      const { fullTeams, remainder, targetSize, projectedTotalTeams } = analytics.soloPairing;
      const rem = remainder > 0 ? ` + ${remainder} unassigned` : "";
      lines.push(
        `• Solo Pairing (teams of ${targetSize}): ${fullTeams} team${fullTeams === 1 ? "" : "s"}${rem} → **${projectedTotalTeams}** est. total teams`,
      );
    }
  }

  if (analytics.ratings.ratedCount > 0 && analytics.ratings.average != null) {
    lines.push(
      `• CF Ratings: ${analytics.ratings.ratedCount} rated · avg **${analytics.ratings.average}** · median **${analytics.ratings.median}** · peak **${analytics.ratings.highest}**`,
    );
  }

  if (analytics.conflicts.length > 0) {
    lines.push(`• ⚠️ Conflicts to review: **${analytics.conflicts.length}**`);
  }

  return lines.join("\n");
}
