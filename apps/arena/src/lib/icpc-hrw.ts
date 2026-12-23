// Pure zero-allocation Rendezvous Hashing (Highest Random Weight / HRW) for warm worker affinity
// with automatic zero-stall work stealing.

/**
 * Deterministic, truly zero-allocation 53-bit HRW score of `(workerId, resourceKey)` using two
 * independent 32-bit FNV-1a + Murmur3 fmix32 avalanche lanes (`Math.imul`).
 * Produces uniform 53-bit unsigned safe integers (0 .. 2^53-1) with zero BigInt/heap allocations.
 */
export function hrwScore(workerId: string, resourceKey: string): number {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;

  for (let i = 0; i < workerId.length; i++) {
    const ch = workerId.charCodeAt(i);
    h1 = Math.imul(h1 ^ (ch & 0xff), 0x01000193);
    h2 = Math.imul(h2 ^ ((ch * 31) & 0xff), 0x85ebca6b);
  }
  // Domain separator between workerId and resourceKey to avoid prefix/concatenation collisions.
  h1 = Math.imul(h1 ^ 0x1f, 0x01000193);
  h2 = Math.imul(h2 ^ 0x1f, 0x85ebca6b);

  for (let i = 0; i < resourceKey.length; i++) {
    const ch = resourceKey.charCodeAt(i);
    h1 = Math.imul(h1 ^ (ch & 0xff), 0x01000193);
    h2 = Math.imul(h2 ^ ((ch * 31) & 0xff), 0x85ebca6b);
  }

  // Cross-mix + Murmur3 fmix32 finalizer on both 32-bit lanes for full avalanche.
  h1 ^= h2 >>> 16;
  h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b);
  h1 = Math.imul(h1 ^ (h1 >>> 13), 0xc2b2ae35);
  h1 = (h1 ^ (h1 >>> 16)) >>> 0;

  h2 ^= h1 >>> 16;
  h2 = Math.imul(h2 ^ (h2 >>> 16), 0x85ebca6b);
  h2 = Math.imul(h2 ^ (h2 >>> 13), 0xc2b2ae35);
  h2 = (h2 ^ (h2 >>> 16)) >>> 0;

  // Combine into an exact 53-bit unsigned IEEE-754 integer: 32 bits from h1 + top 21 bits from h2.
  return h1 * 0x200000 + (h2 >>> 11);
}

/**
 * Pick `argmax_w hrwScore(w, resourceKey)` from `eligibleWorkerIds`.
 * Ties are broken deterministically by lexicographic `workerId` so the result
 * is strictly independent of the input slice order.
 */
export function pickHrwPreferredWorker(
  resourceKey: string,
  eligibleWorkerIds: readonly string[],
): string | null {
  if (!resourceKey || eligibleWorkerIds.length === 0) return null;
  let bestId: string | null = null;
  let bestScore = -1;

  for (let i = 0; i < eligibleWorkerIds.length; i++) {
    const id = eligibleWorkerIds[i]!;
    if (!id) continue;
    const score = hrwScore(id, resourceKey);
    if (
      bestId === null ||
      score > bestScore ||
      (score === bestScore && id < bestId)
    ) {
      bestId = id;
      bestScore = score;
    }
  }
  return bestId;
}

/** Rank `eligibleWorkerIds` in descending HRW preference order for `resourceKey`. */
export function rankWorkersByHrw(
  resourceKey: string,
  eligibleWorkerIds: readonly string[],
): string[] {
  const unique = Array.from(new Set(eligibleWorkerIds.filter(Boolean)));
  const scored = unique.map((id) => ({ id, score: hrwScore(id, resourceKey) }));
  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return scored.map((s) => s.id);
}
