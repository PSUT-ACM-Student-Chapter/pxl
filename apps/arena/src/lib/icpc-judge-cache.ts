import { shouldPreRunVerdict } from "@/lib/icpc-judge-sandbox-policy";

/**
 * Pure, dependency-free helpers shared by the Judge Console client & live API:
 * - Bounded RAM-only LRU (for browser testcase previews and read-only inspection prefetch;
 *   never persists secret testcases to localStorage/IndexedDB).
 * - Sandbox auto-run policy (avoid wasting Piston compiles on already-judged auto submissions).
 * - Auto-advance queue picker for fast triage.
 * - Weak ETag `If-None-Match` matcher for `304 Not Modified` live polling.
 */

export interface MemoryLru<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  delete(key: string): boolean;
  clear(): void;
  readonly size: number;
}

export function createMemoryLru<T>(maxEntries: number): MemoryLru<T> {
  const cap = Math.max(1, Math.floor(maxEntries));
  const map = new Map<string, T>();
  return {
    get(key: string): T | undefined {
      if (!map.has(key)) return undefined;
      const val = map.get(key)!;
      map.delete(key);
      map.set(key, val);
      return val;
    },
    set(key: string, value: T): void {
      if (map.has(key)) {
        map.delete(key);
      } else if (map.size >= cap) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(key, value);
    },
    delete(key: string): boolean {
      return map.delete(key);
    },
    clear(): void {
      map.clear();
    },
    get size(): number {
      return map.size;
    },
  };
}

/**
 * Auto-run Piston sandbox preview only for submissions actively awaiting manual review
 * so judges skimming auto-judged submissions don't trigger unnecessary VPS compiles.
 */
export function shouldAutoRunJudgeSandbox(sub: {
  verdict: string;
  autoVerdict?: string;
  judgingMode?: string;
  manualVerdict?: string | null;
}): boolean {
  const verdict = (sub.verdict ?? "").trim().toUpperCase();
  const autoV = (sub.autoVerdict ?? "").trim().toUpperCase();
  if (autoV && !shouldPreRunVerdict(autoV)) return false;
  if (verdict === "AWAITING_REVIEW") return true;
  if (sub.judgingMode === "auto_manual" && !sub.manualVerdict && shouldPreRunVerdict(verdict)) {
    return true;
  }
  return false;
}

export type TriageQueueCandidate = {
  key: string;
  needsAction: boolean;
};

/**
 * Pick the next item to jump to after completing a manual verdict or clarification reply.
 * Prefers the next item needing action (wrapping around the queue if needed) and returns null
 * if no other needing-action item exists so the judge isn't unexpectedly bounced into history.
 */
export function pickNextAutoAdvanceKey(
  queue: readonly TriageQueueCandidate[],
  completedKey: string,
): string | null {
  if (queue.length <= 1) return null;
  const idx = queue.findIndex((item) => item.key === completedKey);
  if (idx >= 0) {
    for (let i = idx + 1; i < queue.length; i++) {
      if (queue[i].needsAction) return queue[i].key;
    }
    for (let i = 0; i < idx; i++) {
      if (queue[i].needsAction) return queue[i].key;
    }
    return null;
  }
  const first = queue.find((item) => item.key !== completedKey && item.needsAction);
  return first?.key ?? null;
}

/**
 * Weak-comparison `If-None-Match` matcher per RFC 9110 §13.1.2 (strips optional `W/` prefix).
 */
export function matchesIfNoneMatch(headerValue: string | null | undefined, currentEtag: string): boolean {
  if (!headerValue || !currentEtag) return false;
  const trimmed = headerValue.trim();
  if (trimmed === "*") return true;
  const normalize = (tag: string) => {
    const t = tag.trim();
    return t.startsWith("W/") ? t.slice(2).trim() : t;
  };
  const target = normalize(currentEtag);
  if (!target) return false;
  return trimmed.split(",").some((part) => normalize(part) === target);
}

/**
 * True when an extracted testcase preview can safely satisfy a single-ordinal sandbox read
 * without touching `package.zip` on disk (strict UTF-8 byte cap, non-truncated, non-empty `.ans`
 * so missing `.ans` vs empty `.ans` distinction stays exact via `extractTestcaseByOrdinal`).
 */
export function canReuseTestcasePreview(
  preview: {
    inputTruncated: boolean;
    outputTruncated: boolean;
    inputBytes: number;
    outputBytes: number;
  },
  maxBytes: number,
): boolean {
  return (
    !preview.inputTruncated &&
    !preview.outputTruncated &&
    preview.inputBytes <= maxBytes &&
    preview.outputBytes > 0 &&
    preview.outputBytes <= maxBytes
  );
}

/** Null-safe UTF-16 memory estimate for a single cached testcase (input + optional expectedOutput). */
export function estimateSingleTestcaseBytes(
  tc: { input: string; expectedOutput: string | null } | null,
): number {
  if (!tc) return 64;
  return 128 + (tc.input.length + (tc.expectedOutput?.length ?? 0)) * 2;
}

