import { parseTournamentProblemInput, type ParsedTournamentProblem } from "./tournament-engine";

export type ParsedDuelProblem = ParsedTournamentProblem & {
  /** True when the caller explicitly pasted a `/contest/<id>/problem/<idx>` link. */
  explicitContestUrl?: boolean;
};

export type DuelProblemBadge = {
  code: string;
  label: string;
  isGym: boolean;
  isGroup: boolean;
};

const MAX_CONTEST_ID = 10_000_000;
const MIN_GYM_OR_GROUP_CONTEST_ID = 100_000;
const CONTEST_URL_RE = /^(?:https?:\/\/)?(?:[\w-]+\.)?codeforces\.com\/contest\/(\d+)\/problem\/([A-Za-z]\d?)(?:[/?#].*)?$/i;
const VALID_INDEX_RE = /^[A-Za-z]\d?$/;

/**
 * Parse a Codeforces problem ID (`1950C`, `1950-C`, `104114K`) or URL
 * (problemset, contest, public Gym, or private CF Group).
 * Preserves `/contest/<id>/problem/<idx>` for contest URLs (important for recent unrated rounds
 * not yet indexed in `/problemset/`) and rejects spoofed `/group/` URLs with standard contest IDs.
 */
export function parseDuelProblemInput(raw: string): ParsedDuelProblem | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 240) return null;
  const parsed = parseTournamentProblemInput(trimmed);
  if (!parsed) return null;
  if (!Number.isSafeInteger(parsed.contestId) || parsed.contestId <= 0 || parsed.contestId > MAX_CONTEST_ID) {
    return null;
  }
  if (parsed.groupCode && parsed.contestId < MIN_GYM_OR_GROUP_CONTEST_ID) {
    return null;
  }
  if (!parsed.groupCode && !parsed.isGym && CONTEST_URL_RE.test(trimmed)) {
    return {
      ...parsed,
      problemUrl: `https://codeforces.com/contest/${parsed.contestId}/problem/${parsed.problemIndex}`,
      explicitContestUrl: true,
    };
  }
  return parsed;
}

/** Build a strictly validated Codeforces problem URL from a `<contestId>-<index>` key or stored URL. */
export function duelProblemHref(key: string, customUrl?: string | null): string {
  if (customUrl) {
    const validated = parseDuelProblemInput(customUrl);
    if (validated) return validated.problemUrl;
  }
  const [contestIdStr, rawIndex] = key.split("-");
  const contestId = Number(contestIdStr);
  const index = (rawIndex ?? "").toUpperCase();
  if (!Number.isSafeInteger(contestId) || contestId <= 0 || contestId > MAX_CONTEST_ID || !VALID_INDEX_RE.test(index)) {
    return "https://codeforces.com/problemset";
  }
  return contestId >= MIN_GYM_OR_GROUP_CONTEST_ID
    ? `https://codeforces.com/gym/${contestId}/problem/${encodeURIComponent(index)}`
    : `https://codeforces.com/problemset/problem/${contestId}/${encodeURIComponent(index)}`;
}

/** Derive display code & compact badge label (`1400`, `Gym`, `Group`, or `Unrated`). */
export function formatDuelProblemBadge(p: {
  key: string;
  rating: number | null;
  url?: string | null;
  privateGroup?: boolean;
}): DuelProblemBadge {
  const [contestIdStr] = p.key.split("-");
  const contestId = Number(contestIdStr);
  const isGroup = Boolean(p.privateGroup || p.url?.includes("/group/"));
  const isGym = !isGroup && (Boolean(p.url?.includes("/gym/")) || contestId >= MIN_GYM_OR_GROUP_CONTEST_ID);
  const label = p.rating != null ? String(p.rating) : isGroup ? "Group" : isGym ? "Gym" : "Unrated";
  return {
    code: p.key ? p.key.replace("-", "") : isGroup ? "GROUP" : "",
    label,
    isGym,
    isGroup,
  };
}

/**
 * True when `pollDuel` should query `contest.status` instead of `user.status`:
 * private CF Groups and public Gyms are queried per-contest so verdicts are never missed.
 */
export function shouldUseContestStatusPolling(problemKey: string, problemUrl?: string | null): boolean {
  if (problemUrl?.includes("/group/") || problemUrl?.includes("/gym/")) return true;
  const contestId = Number(problemKey.split("-")[0]);
  return Number.isFinite(contestId) && contestId >= MIN_GYM_OR_GROUP_CONTEST_ID;
}

/** Match whether any submission in a CF `contest.status` response targets `<contestId>-<problemIndex>`. */
export function hasProblemAttemptInSubmissions(
  subs: ReadonlyArray<{ contestId?: number; problem: { contestId?: number; index: string } }>,
  contestId: number,
  problemIndex: string,
): boolean {
  const wantIndex = problemIndex.toUpperCase();
  return subs.some(
    (s) => (s.problem.contestId ?? s.contestId) === contestId && s.problem.index.toUpperCase() === wantIndex,
  );
}

/** Build a clear user-facing error explicitly identifying who already attempted a picked problem. */
export function formatPriorAttemptError(
  attemptors: ReadonlyArray<{ handle: string; isViewer?: boolean }>,
): string {
  if (attemptors.length === 0) return "";
  if (attemptors.length >= 2) {
    const names = attemptors.map((a) => (a.isViewer ? `you (@${a.handle})` : `@${a.handle}`));
    return `Both ${names[0]} and ${names[1]} have already attempted this problem. Pick a fresh problem neither of you has tried.`;
  }
  const only = attemptors[0];
  if (only.isViewer) {
    return `You (@${only.handle}) have already attempted this problem. Pick a fresh problem neither of you has tried.`;
  }
  return `@${only.handle} has already attempted this problem. Pick a fresh problem neither of you has tried.`;
}

/**
 * Redact private CF Group URLs, contest keys, and problem titles from non-participants in `duelView`,
 * upholding Arena's private-group privacy invariant.
 */
export function redactDuelProblemForViewer(
  problem: { key: string; name: string | null; rating: number | null; url: string | null },
  isParticipant: boolean,
): { key: string; name: string | null; rating: number | null; url: string | null; privateGroup?: boolean } {
  const isPrivateGroup = Boolean(problem.url?.includes("/group/"));
  if (!isPrivateGroup || isParticipant) {
    return {
      key: problem.key,
      name: problem.name,
      rating: problem.rating,
      url: duelProblemHref(problem.key, problem.url),
      privateGroup: isPrivateGroup,
    };
  }
  return {
    key: "",
    name: "Private Group Problem",
    rating: problem.rating,
    url: null,
    privateGroup: true,
  };
}

/** True when a 3rd-party host created this blind duel for two other players. */
export function isHostBlindDuel(duel: { createdById?: string | null }): boolean {
  return Boolean(duel.createdById);
}

/**
 * Strict visibility invariant for duel problems:
 * - Once `startsAt <= now` and the duel is active/finished, everyone can see the problem.
 * - For host-set blind duels (`createdById != null`), while `pending` OR before `startsAt`,
 *   ONLY the host (`viewerId === createdById`) may see the problem — both players and
 *   spectators receive `false` (stripped completely from UI, API, and notifications).
 * - For normal 2-player duels, player-picked problems are visible while `pending` so the
 *   opponent knows what they are agreeing to before accepting.
 */
export function canViewDuelProblem(
  duel: {
    status: string;
    problemKey: string | null;
    startsAt: Date | null;
    createdById?: string | null;
  },
  viewerId: string | null | undefined,
  now: Date,
): boolean {
  if (!duel.problemKey) return false;
  const revealed =
    duel.startsAt != null &&
    duel.startsAt <= now &&
    (duel.status === "active" || duel.status === "finished");
  if (revealed) return true;
  if (isHostBlindDuel(duel)) {
    return viewerId != null && viewerId === duel.createdById;
  }
  return duel.status === "pending";
}

/** Enforce that a host-set blind duel has 3 distinct users: host !== p1, host !== p2, p1 !== p2. */
export function validateHostDuelParticipants({
  hostId,
  player1Id,
  player2Id,
}: {
  hostId: string;
  player1Id: string;
  player2Id: string;
}): { ok: true } | { ok: false; error: string } {
  if (player1Id === player2Id) {
    return { ok: false, error: "Pick two different players for a hosted duel." };
  }
  if (hostId === player1Id || hostId === player2Id) {
    return {
      ok: false,
      error: "You can't host a blind duel that you're playing in. Use 'Challenge a player' to duel someone directly.",
    };
  }
  return { ok: true };
}

/** Capabilities that allow optionally marking a host-set blind duel as Rated. */
export const HOST_RATED_BLIND_CAPABILITIES = [
  "club.games",
  "coaching.manage",
  "team_coaching.coach",
  "tournaments.manage",
] as const;

export function canHostRatedBlindDuel(can: (cap: (typeof HOST_RATED_BLIND_CAPABILITIES)[number]) => boolean): boolean {
  return HOST_RATED_BLIND_CAPABILITIES.some((cap) => can(cap));
}

/** Tiny bounded in-memory sliding-window rate limiter (O(1) RAM cap). */
export function createBoundedRateLimiter({
  maxPerWindow,
  windowMs,
  maxTracked = 512,
}: {
  maxPerWindow: number;
  windowMs: number;
  maxTracked?: number;
}) {
  const buckets = new Map<string, number[]>();
  return function allow(key: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - windowMs;
    const prev = buckets.get(key);
    const recent = prev ? prev.filter((ts) => ts > cutoff) : [];
    if (recent.length >= maxPerWindow) {
      buckets.set(key, recent);
      return false;
    }
    recent.push(nowMs);
    // Refresh insertion order for FIFO/LRU eviction
    if (buckets.has(key)) buckets.delete(key);
    buckets.set(key, recent);
    if (buckets.size > maxTracked) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) buckets.delete(oldestKey);
    }
    return true;
  };
}
