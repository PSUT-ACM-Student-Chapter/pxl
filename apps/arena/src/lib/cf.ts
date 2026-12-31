import "server-only";
import { createHash, randomBytes } from "node:crypto";

// Thin Codeforces API client. Docs: https://codeforces.com/apiHelp
// Codeforces asks for at most one call every 2 seconds, so calls made by this
// server instance queue up behind each other.

const BASE = "https://codeforces.com/api";

/** What a Codeforces handle can look like (checked before calling the API). */
export const HANDLE_RE = /^[A-Za-z0-9_.\-]{3,24}$/;
const GAP_MS = 2100;

export type CfUser = {
  handle: string;
  rating?: number;
  maxRating?: number;
  rank?: string;
  maxRank?: string;
  avatar?: string;
  titlePhoto?: string;
  organization?: string;
  lastOnlineTimeSeconds: number;
};

export type CfProblem = {
  contestId?: number;
  index: string;
  name: string;
  type: string;
  rating?: number;
  tags: string[];
};

export type CfSubmission = {
  id: number;
  contestId?: number;
  creationTimeSeconds: number;
  relativeTimeSeconds: number;
  problem: CfProblem;
  author: { participantType: string; members: { handle: string }[]; teamName?: string };
  programmingLanguage?: string;
  verdict?: string;
  passedTestCount: number;
};

export type CfRatingChange = {
  contestId: number;
  contestName: string;
  rank: number;
  ratingUpdateTimeSeconds: number;
  oldRating: number;
  newRating: number;
};

export type CfContest = { id: number; name: string; phase: string; startTimeSeconds?: number; durationSeconds: number };

export class CfError extends Error {
  constructor(
    message: string,
    readonly comment?: string,
  ) {
    super(message);
  }
}

const globalForCf = globalThis as unknown as { cfQueue?: Promise<unknown> };

export type ApiKey = { key: string; secret: string };

/**
 * Sign a request with a member's own API key (https://codeforces.com/apiHelp):
 * apiSig = rand + sha512(`${rand}/${method}?${sorted params}#${secret}`).
 * Signed calls see what that member can see, e.g. their private group submissions.
 */
function signed(method: string, params: Record<string, string>, auth: ApiKey) {
  const all: Record<string, string> = { ...params, apiKey: auth.key, time: String(Math.floor(Date.now() / 1000)) };
  const sorted = Object.entries(all).sort(([a, x], [b, y]) => (a === b ? x.localeCompare(y) : a.localeCompare(b)));
  const qs = sorted.map(([k, v]) => `${k}=${v}`).join("&");
  const rand = randomBytes(3).toString("hex");
  const sig = createHash("sha512").update(`${rand}/${method}?${qs}#${auth.secret}`).digest("hex");
  return new URLSearchParams([...sorted, ["apiSig", rand + sig]]);
}

async function call<T>(method: string, params: Record<string, string | number | boolean> = {}, auth?: ApiKey): Promise<T> {
  const plain = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]));

  const run = async () => {
    for (let attempt = 0; ; attempt++) {
      const query = auth ? signed(method, plain, auth) : new URLSearchParams(plain);
      const url = `${BASE}/${method}${query.size ? `?${query}` : ""}`;
      let res: Response;
      try {
        res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      } catch (e) {
        if (attempt < 1) continue;
        throw new CfError(`Codeforces is unreachable (${(e as Error).message})`);
      }
      // 503 = "Call limit exceeded" or Codeforces is down: wait and retry once.
      if (res.status === 503 && attempt < 1) {
        await sleep(GAP_MS * 2);
        continue;
      }
      let body: { status: string; result?: T; comment?: string };
      try {
        body = await res.json();
      } catch {
        throw new CfError(`Codeforces returned HTTP ${res.status}`);
      }
      if (body.status !== "OK") throw new CfError(body.comment ?? "Codeforces request failed", body.comment);
      return body.result as T;
    }
  };

  const previous = globalForCf.cfQueue ?? Promise.resolve();
  const result = previous.then(run, run);
  // The next caller waits for this call plus the polite gap, whatever its outcome.
  globalForCf.cfQueue = result.then(
    () => sleep(GAP_MS),
    () => sleep(GAP_MS),
  );
  return result;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Handles Codeforces says don't exist (e.g. renamed), parsed from its error message. */
export function missingHandle(err: unknown) {
  const m = err instanceof CfError ? /handles?: User with handle (\S+) not found/i.exec(err.comment ?? "") : null;
  return m?.[1] ?? null;
}

/** Profiles for many handles in one call (Codeforces accepts a few hundred). Resolves historic renamed handles by default. */
export async function userInfo(handles: string[], opts?: { checkHistoricHandles?: boolean }) {
  if (!handles.length) return [];
  return call<CfUser[]>("user.info", {
    handles: handles.join(";"),
    checkHistoricHandles: opts?.checkHistoricHandles ?? true,
  });
}

/** A member's submissions, newest first. Signed with their API key when given (private groups/gyms). */
export async function userStatus(handle: string, from = 1, count?: number, auth?: ApiKey) {
  return call<CfSubmission[]>("user.status", count ? { handle, from, count } : { handle }, auth);
}

/**
 * Submissions in one contest (public, Gym, or private Group/Polygon mashup when
 * signed with a manager's API key).
 */
export async function contestStatus(
  contestId: number,
  opts: { handle?: string; from?: number; count?: number } = {},
  auth?: ApiKey,
) {
  const params: Record<string, string | number | boolean> = { contestId };
  if (opts.handle) params.handle = opts.handle;
  if (opts.from != null) params.from = opts.from;
  if (opts.count != null) params.count = opts.count;
  return call<CfSubmission[]>("contest.status", params, auth);
}

/** Optional committee CF API key (env) for reading private CF Group / Polygon mashup verdicts. */
export function clubCfAuth(): ApiKey | undefined {
  const key = process.env.CF_CLUB_API_KEY?.trim();
  const secret = process.env.CF_CLUB_API_SECRET?.trim();
  return key && secret ? { key, secret } : undefined;
}

/** Every rated contest the handle took part in, oldest first. */
export async function userRating(handle: string) {
  return call<CfRatingChange[]>("user.rating", { handle });
}

export type CfContestRatingChange = Omit<CfRatingChange, "contestName"> & { contestName: string; handle: string };

/** Everyone's rating change in one rated round (empty until Codeforces publishes them). */
export async function contestRatingChanges(contestId: number) {
  return call<CfContestRatingChange[]>("contest.ratingChanges", { contestId });
}

/** The whole Codeforces problemset (a few MB; fetched by the daily sync). */
export async function problemset() {
  return call<{ problems: CfProblem[] }>("problemset.problems");
}

export { isUnrated, UNRATED_ROUND } from "./scoring";

/** All Codeforces contests (not gyms), any phase. */
export async function contestList() {
  return call<CfContest[]>("contest.list", { gym: false });
}

/** Contest metadata and its full official problem list (from=1&count=1 keeps the payload tiny). */
export async function contestStandings(
  contestId: number,
  opts: { from?: number; count?: number; showUnofficial?: boolean } = {},
  auth?: ApiKey,
) {
  // Codeforces refuses a non-gym contest's standings with any other parameter (since late 2026), so this gets every row.
  if (!auth && contestId < 100000) return call<{ contest: CfContest; problems: CfProblem[] }>("contest.standings", { contestId });
  const params: Record<string, string | number | boolean> = {
    contestId,
    from: opts.from ?? 1,
    count: opts.count ?? 1,
  };
  if (opts.showUnofficial != null) params.showUnofficial = opts.showUnofficial;
  return call<{ contest: CfContest; problems: CfProblem[] }>("contest.standings", params, auth);
}

/** Our id for a problem: "<contestId>-<index>", e.g. "1950-A". */
export function problemKey(p: { contestId?: number; index: string }) {
  return `${p.contestId ?? 0}-${p.index}`;
}

/** Problem link from a problemKey; contest ids ≥ 100000 are gyms. */
export function problemUrl(key: string) {
  const [contestId, index] = key.split("-");
  return Number(contestId) >= 100000
    ? `https://codeforces.com/gym/${contestId}/problem/${index}`
    : `https://codeforces.com/problemset/problem/${contestId}/${index}`;
}

export function profileUrl(handle: string) {
  return `https://codeforces.com/profile/${encodeURIComponent(handle)}`;
}
