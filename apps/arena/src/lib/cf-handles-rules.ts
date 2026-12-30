/**
 * Pure Codeforces handle-change helpers (no DB or server-only imports so unit tests stay fast).
 */

export type HandleAliasEntry = {
  handleLower: string;
  handle: string;
};

/**
 * Pair a requested batch of members with the `CfUser[]` returned by `cf.userInfo`.
 * Codeforces preserves positional order (including when `checkHistoricHandles=true`
 * resolves an old handle to a new one); if lengths ever differ, fall back to
 * case-insensitive handle matching so two members are never cross-paired.
 */
export function pairBatchUserInfo<M extends { cfHandle: string }, U extends { handle: string }>(
  batch: readonly M[],
  infos: readonly U[],
): { member: M; info: U }[] {
  if (batch.length === 0 || infos.length === 0) return [];
  if (infos.length === batch.length) {
    return batch.map((member, i) => ({ member, info: infos[i] }));
  }
  const byLower = new Map<string, M>();
  for (const m of batch) {
    const key = m.cfHandle.toLowerCase();
    if (!byLower.has(key)) byLower.set(key, m);
  }
  const paired: { member: M; info: U }[] = [];
  for (const info of infos) {
    const member = byLower.get(info.handle.toLowerCase());
    if (member) paired.push({ member, info });
  }
  return paired;
}

/**
 * Collect prior handle aliases to persist when a member's CF handle resolves to `newHandle`.
 * Handles both normal renames (`oldHandle -> newHandle`) and previously drifted rows
 * (`cfHandle` already updated while `cfHandleLower` still held the old handle).
 */
export function collectAliasesToRecord(
  oldHandle: string | null | undefined,
  oldHandleLower: string | null | undefined,
  newHandle: string,
): HandleAliasEntry[] {
  const newLower = newHandle.toLowerCase();
  const out = new Map<string, HandleAliasEntry>();
  if (oldHandle) {
    const lower = oldHandle.toLowerCase();
    if (lower !== newLower) out.set(lower, { handleLower: lower, handle: oldHandle });
  }
  if (oldHandleLower) {
    const lower = oldHandleLower.toLowerCase();
    if (lower !== newLower && !out.has(lower)) {
      out.set(lower, { handleLower: lower, handle: oldHandleLower });
    }
  }
  return [...out.values()];
}

/**
 * Build a strictly relative canonical redirect URL for a handle route (e.g. `/coach`, `/u`, `/wrapped/2026`),
 * preserving any query parameters from the original request.
 */
export function buildCanonicalHandleRedirect(
  basePath: string,
  canonicalHandle: string,
  searchParams?: Record<string, string | string[] | undefined>,
): string {
  const segments = basePath.replace(/\\/g, "/").split("/").filter(Boolean);
  const cleanBase = segments.length ? `/${segments.join("/")}` : "";
  const path = `${cleanBase}/${encodeURIComponent(canonicalHandle)}`;
  if (!searchParams) return path;
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === "string") qs.append(key, value);
    else if (Array.isArray(value)) {
      for (const item of value) qs.append(key, item);
    }
  }
  const query = qs.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * Decide inside the verification transaction whether claiming `targetHandle`
 * should preserve existing solves/ratings/aliases rather than wiping them:
 * - True when the user's current DB handle already matches `targetHandle`
 *   (e.g. capitalization change OR background sync auto-migrated the rename while verify was in flight).
 * - True when `cf.userInfo` confirmed the previous handle renamed to `targetHandle`
 *   AND the DB row still holds that same previous handle (rejects concurrent admin unlink where `currentHandle` is null).
 */
export function isSameAccountHandleVerification(params: {
  prevHandle: string | null | undefined;
  currentHandle: string | null | undefined;
  targetHandle: string;
  verifiedSameAccountRename: boolean;
}): boolean {
  if (!params.currentHandle) return false;
  const targetLower = params.targetHandle.toLowerCase();
  if (params.currentHandle.toLowerCase() === targetLower) return true;
  return Boolean(
    params.verifiedSameAccountRename &&
      params.prevHandle &&
      params.currentHandle === params.prevHandle,
  );
}
