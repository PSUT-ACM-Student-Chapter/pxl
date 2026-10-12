import "server-only";

// Thin Codeforces API client. Docs: https://codeforces.com/apiHelp
// Codeforces asks for at most one call every 2 seconds, so calls made by this
// server instance queue up behind each other.

const BASE = "https://codeforces.com/api";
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
  author: { participantType: string; members: { handle: string }[] };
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

async function call<T>(method: string, params: Record<string, string | number | boolean> = {}): Promise<T> {
  const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const url = `${BASE}/${method}${query.size ? `?${query}` : ""}`;

  const run = async () => {
    for (let attempt = 0; ; attempt++) {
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

export async function userInfo(handles: string[]) {
  if (!handles.length) return [];
  return call<CfUser[]>("user.info", { handles: handles.join(";") });
}

export async function userStatus(handle: string, from = 1, count?: number) {
  return call<CfSubmission[]>("user.status", count ? { handle, from, count } : { handle });
}

export async function userRating(handle: string) {
  return call<CfRatingChange[]>("user.rating", { handle });
}

export async function problemset() {
  return call<{ problems: CfProblem[] }>("problemset.problems");
}

export async function contestList() {
  return call<CfContest[]>("contest.list", { gym: false });
}

export function problemKey(p: { contestId?: number; index: string }) {
  return `${p.contestId ?? 0}-${p.index}`;
}

export function problemUrl(key: string) {
  const [contestId, index] = key.split("-");
  return Number(contestId) >= 100000
    ? `https://codeforces.com/gym/${contestId}/problem/${index}`
    : `https://codeforces.com/problemset/problem/${contestId}/${index}`;
}

export function profileUrl(handle: string) {
  return `https://codeforces.com/profile/${encodeURIComponent(handle)}`;
}
