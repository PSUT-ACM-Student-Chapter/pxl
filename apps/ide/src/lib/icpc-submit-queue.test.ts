import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clearQueuedIcpcSubmissions,
  enqueueIcpcSubmission,
  loadQueuedIcpcSubmissions,
  markQueuedIcpcSubmissionAttempt,
  MAX_QUEUED_ICPC_SUBMISSIONS,
  QUEUED_SUBMISSION_TTL_MS,
  removeQueuedIcpcSubmission,
  saveQueuedIcpcSubmissions,
  type QueuedIcpcSubmission,
} from "./icpc-submit-queue";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeEntry(overrides: Partial<QueuedIcpcSubmission> = {}): QueuedIcpcSubmission {
  return {
    clientDedupKey: "dedup-1",
    problemId: "prob-a",
    problemLetter: "A",
    language: "cpp",
    code: "int main() { return 0; }",
    filename: "A.cpp",
    queuedAtMs: 1_000_000,
    attempts: 1,
    lastError: "Network error",
    ...overrides,
  };
}

describe("icpc-submit-queue", () => {
  it("isolates queues per team token and round-trips through storage", () => {
    const store = createMemoryStorage();
    const list = enqueueIcpcSubmission([], makeEntry());
    saveQueuedIcpcSubmissions("psut-2026", "token-team-1", list, store);

    assert.equal(loadQueuedIcpcSubmissions("psut-2026", "token-team-2", 1_005_000, store).length, 0);
    const loaded = loadQueuedIcpcSubmissions("psut-2026", "token-team-1", 1_005_000, store);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].clientDedupKey, "dedup-1");

    clearQueuedIcpcSubmissions("psut-2026", "token-team-1", store);
    assert.equal(loadQueuedIcpcSubmissions("psut-2026", "token-team-1", 1_005_000, store).length, 0);
  });

  it("preserves original clientDedupKey when identical submission is re-enqueued", () => {
    const first = enqueueIcpcSubmission([], makeEntry({ clientDedupKey: "orig-key", attempts: 1 }));
    const second = enqueueIcpcSubmission(
      first,
      makeEntry({ clientDedupKey: "new-key-ignored", lastError: "HTTP 503" }),
    );
    assert.equal(second.length, 1);
    assert.equal(second[0].clientDedupKey, "orig-key");
    assert.equal(second[0].attempts, 2);
    assert.equal(second[0].lastError, "HTTP 503");
  });

  it("marks failed attempts, removes completed entries, caps queue size, and drops expired entries", () => {
    let q: QueuedIcpcSubmission[] = [];
    for (let i = 0; i < MAX_QUEUED_ICPC_SUBMISSIONS + 2; i++) {
      q = enqueueIcpcSubmission(q, makeEntry({ clientDedupKey: `k-${i}`, code: `code ${i}` }));
    }
    assert.equal(q.length, MAX_QUEUED_ICPC_SUBMISSIONS);
    assert.equal(q[0].clientDedupKey, "k-2");

    q = markQueuedIcpcSubmissionAttempt(q, "k-2", "Still offline");
    assert.equal(q[0].attempts, 2);
    assert.equal(q[0].lastError, "Still offline");

    q = removeQueuedIcpcSubmission(q, "k-2");
    assert.equal(q.length, MAX_QUEUED_ICPC_SUBMISSIONS - 1);

    const store = createMemoryStorage();
    saveQueuedIcpcSubmissions("psut-2026", "tok", q, store);
    const afterTtl = loadQueuedIcpcSubmissions("psut-2026", "tok", 1_000_000 + QUEUED_SUBMISSION_TTL_MS + 1, store);
    assert.equal(afterTtl.length, 0);
  });
});
