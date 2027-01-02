// Pure Codeforces key & URL builders safe to import from Client Components.

/** Our id for a problem: "<contestId>-<index>", e.g. "1950-A". */
export function problemKey(p: { contestId?: number; index: string }) {
  return `${p.contestId ?? 0}-${p.index}`;
}

/** Problem link from a problemKey; contest ids ≥ 100000 are gyms. */
export function problemUrl(key: string) {
  const [contestId = "", index = ""] = key.split("-");
  const safeContestId = encodeURIComponent(contestId);
  const safeIndex = encodeURIComponent(index);
  return Number(contestId) >= 100000
    ? `https://codeforces.com/gym/${safeContestId}/problem/${safeIndex}`
    : `https://codeforces.com/problemset/problem/${safeContestId}/${safeIndex}`;
}

export function profileUrl(handle: string) {
  return `https://codeforces.com/profile/${encodeURIComponent(handle)}`;
}
