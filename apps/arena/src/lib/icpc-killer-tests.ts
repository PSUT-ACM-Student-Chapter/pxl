// Pure Smith's Rule Killer-Test Priority Ordering (Max-Heap + EWMA) and
// per-problem canonical testcase order policy helpers.

export const SMITH_EWMA_ALPHA = 0.25;
export const SMITH_MIN_RUNTIME_MS = 1;

export type TestcaseOrderingItem = {
  group: string;
  ordinal: number;
  name: string;
};

export type TestcaseEwmaStats = {
  failRate: number;
  avgRuntimeMs: number;
  observations: number;
  kills: number;
};

/** Binary Max-Heap specialized for Smith's Rule testcase priority extraction. */
export class MaxHeap<T> {
  private readonly items: T[] = [];

  constructor(private readonly compare: (a: T, b: T) => number) {}

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    this.siftUp(this.items.length - 1);
  }

  pop(): T | undefined {
    const n = this.items.length;
    if (n === 0) return undefined;
    const top = this.items[0]!;
    const last = this.items.pop()!;
    if (n > 1) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(idx: number): void {
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.compare(this.items[idx]!, this.items[parent]!) <= 0) break;
      const tmp = this.items[parent]!;
      this.items[parent] = this.items[idx]!;
      this.items[idx] = tmp;
      idx = parent;
    }
  }

  private siftDown(idx: number): void {
    const n = this.items.length;
    while (true) {
      const left = idx * 2 + 1;
      const right = left + 1;
      let largest = idx;
      if (left < n && this.compare(this.items[left]!, this.items[largest]!) > 0) {
        largest = left;
      }
      if (right < n && this.compare(this.items[right]!, this.items[largest]!) > 0) {
        largest = right;
      }
      if (largest === idx) break;
      const tmp = this.items[idx]!;
      this.items[idx] = this.items[largest]!;
      this.items[largest] = tmp;
      idx = largest;
    }
  }
}

/**
 * Smith's Rule EWMA tracker: maintains per-problem, per-testcase exponentially weighted
 * failure probability and average runtime so fail-fast judging orders non-sample tests by
 * `failRate / max(avgRuntimeMs, 1)` (highest probability of killing wrong code per ms of CPU).
 */
export class SmithRuleKillerTracker {
  private readonly byProblem = new Map<string, Map<string, TestcaseEwmaStats>>();

  constructor(
    private readonly alpha = SMITH_EWMA_ALPHA,
    private readonly maxProblems = 128,
  ) {}

  recordOutcome(problemId: string, caseName: string, failed: boolean, runtimeMs: number): void {
    const safeMs = Math.max(SMITH_MIN_RUNTIME_MS, Number.isFinite(runtimeMs) ? runtimeMs : 10);
    let cases = this.byProblem.get(problemId);
    if (!cases) {
      if (this.byProblem.size >= this.maxProblems) {
        const oldest = this.byProblem.keys().next().value;
        if (oldest !== undefined) this.byProblem.delete(oldest);
      }
      cases = new Map();
      this.byProblem.set(problemId, cases);
    }

    const prev = cases.get(caseName);
    const failSample = failed ? 1 : 0;
    if (!prev) {
      cases.set(caseName, {
        failRate: this.alpha * failSample,
        avgRuntimeMs: safeMs,
        observations: 1,
        kills: failed ? 1 : 0,
      });
      return;
    }

    prev.failRate = this.alpha * failSample + (1 - this.alpha) * prev.failRate;
    prev.avgRuntimeMs = this.alpha * safeMs + (1 - this.alpha) * prev.avgRuntimeMs;
    prev.observations += 1;
    if (failed) prev.kills += 1;
  }

  /** Smith's Rule priority score (`failRate / max(avgRuntimeMs, 1)`). Returns 0 if never failed or decayed. */
  score(problemId: string, caseName: string): number {
    const st = this.byProblem.get(problemId)?.get(caseName);
    if (!st || st.kills === 0 || st.failRate < 1e-4) return 0;
    return st.failRate / Math.max(SMITH_MIN_RUNTIME_MS, st.avgRuntimeMs);
  }

  stats(problemId: string, caseName: string): TestcaseEwmaStats | null {
    const st = this.byProblem.get(problemId)?.get(caseName);
    return st ? { ...st } : null;
  }
}

/**
 * Order testcases for execution:
 * - Sample cases ALWAYS run first in canonical ordinal order.
 * - When `canonicalOnly` is true, non-sample cases run in strict canonical ordinal order.
 * - Otherwise, non-sample cases are extracted from a Smith's Rule Max-Heap (`failRate / avgRuntimeMs`),
 *   breaking equal-score ties by canonical `ordinal` ascending so unseen cases keep their natural order.
 */
export function orderCasesBySmithRule<T extends TestcaseOrderingItem>(
  problemId: string,
  cases: readonly T[],
  tracker: SmithRuleKillerTracker,
  opts?: { canonicalOnly?: boolean },
): T[] {
  const samples: T[] = [];
  const secrets: T[] = [];
  for (const tc of cases) {
    if (tc.group.toLowerCase() === "sample") {
      samples.push(tc);
    } else {
      secrets.push(tc);
    }
  }
  samples.sort((a, b) => a.ordinal - b.ordinal || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  if (opts?.canonicalOnly) {
    secrets.sort((a, b) => a.ordinal - b.ordinal || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return [...samples, ...secrets];
  }

  type HeapNode = { tc: T; score: number };
  const heap = new MaxHeap<HeapNode>((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.tc.ordinal !== b.tc.ordinal) return b.tc.ordinal - a.tc.ordinal; // lower ordinal wins
    return a.tc.name < b.tc.name ? 1 : a.tc.name > b.tc.name ? -1 : 0;
  });

  for (const tc of secrets) {
    heap.push({ tc, score: tracker.score(problemId, tc.name) });
  }

  const orderedSecrets: T[] = [];
  while (heap.size > 0) {
    const next = heap.pop();
    if (next) orderedSecrets.push(next.tc);
  }
  return [...samples, ...orderedSecrets];
}

/** KV key storing the JSON array of problem IDs requiring strict canonical testcase order. */
export function canonicalOrderKvKey(contestId: string): string {
  return `icpc:canonical-case-order:${contestId}`;
}

/** Parse a KV JSON payload into a Set of valid problem IDs with strict canonical order enabled. */
export function parseCanonicalOrderIds(raw: string | null | undefined): Set<string> {
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const out = new Set<string>();
    for (const item of parsed) {
      if (typeof item === "string" && item.length > 0 && item.length <= 64) {
        out.add(item);
      }
    }
    return out;
  } catch {
    return new Set();
  }
}
