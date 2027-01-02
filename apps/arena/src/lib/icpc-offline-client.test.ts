import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  computeClockSkewMs,
  enqueueRunnerAction,
  enqueueSubmissionOutbox,
  generateClientDedupKey,
  getCompensatedNowMs,
  readRunnerQueue,
  readSubmissionOutbox,
  removeRunnerAction,
  removeSubmissionOutboxItem,
  RUNNER_ACTION_TTL_MS,
} from "./icpc-offline-client";

function installMockStorage() {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  (globalThis as unknown as { window?: unknown }).window = { localStorage: mockLocalStorage };
  return store;
}

describe("icpc-offline-client", () => {
  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it("generates unique non-empty deduplication keys", () => {
    const a = generateClientDedupKey();
    const b = generateClientDedupKey();
    assert.ok(a.length >= 16);
    assert.notEqual(a, b);
  });

  it("compensates drifted client clocks using serverNowMs", () => {
    const clientNow = 1_700_000_000_000;
    const serverNow = clientNow + 42_500;
    const skew = computeClockSkewMs(serverNow, clientNow);
    assert.equal(skew, 42_500);
    assert.equal(getCompensatedNowMs(skew, clientNow + 1_000), serverNow + 1_000);
    assert.equal(computeClockSkewMs(Number.NaN, clientNow), 0);
  });

  it("persists, deduplicates, and removes offline submission outbox entries", () => {
    installMockStorage();
    const res1 = enqueueSubmissionOutbox({
      clientDedupKey: "k1",
      slug: "psut-2026",
      problemId: "p1",
      problemLetter: "A",
      language: "cpp",
      code: "int main(){}",
      queuedAtMs: 1000,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.items.length, 1);

    const res2 = enqueueSubmissionOutbox({
      clientDedupKey: "k1",
      slug: "psut-2026",
      problemId: "p1",
      problemLetter: "A",
      language: "cpp",
      code: "int main(){return 0;}",
      queuedAtMs: 2000,
    });
    assert.equal(res2.items.length, 1);
    assert.equal(readSubmissionOutbox("psut-2026")[0]?.code, "int main(){return 0;}");

    const afterRemove = removeSubmissionOutboxItem("psut-2026", "k1");
    assert.equal(afterRemove.length, 0);
    assert.equal(readSubmissionOutbox("psut-2026").length, 0);
  });

  it("isolates offline submission outbox per team scopeId on shared lab PCs", () => {
    installMockStorage();
    enqueueSubmissionOutbox(
      {
        clientDedupKey: "k-team1",
        slug: "psut-2026",
        problemId: "p1",
        problemLetter: "A",
        language: "cpp",
        code: "// team 1",
        queuedAtMs: 1000,
      },
      "team-1",
    );
    enqueueSubmissionOutbox(
      {
        clientDedupKey: "k-team2",
        slug: "psut-2026",
        problemId: "p1",
        problemLetter: "A",
        language: "cpp",
        code: "// team 2",
        queuedAtMs: 2000,
      },
      "team-2",
    );

    assert.equal(readSubmissionOutbox("psut-2026", "team-1").length, 1);
    assert.equal(readSubmissionOutbox("psut-2026", "team-1")[0]?.code, "// team 1");
    assert.equal(readSubmissionOutbox("psut-2026", "team-2").length, 1);
    assert.equal(readSubmissionOutbox("psut-2026", "team-2")[0]?.code, "// team 2");
    assert.equal(readSubmissionOutbox("psut-2026").length, 0);
  });

  it("validates runner queue entries, deduplicates by (kind, targetId), and prunes stale items", () => {
    const store = installMockStorage();
    const now = 10_000_000;
    // Inject corrupt + expired entries alongside a valid one
    store.set(
      "pxl:icpc:runner-q:balloons:psut",
      JSON.stringify([
        { bogus: true },
        { id: "old", kind: "balloon_claim", targetId: "b0", queuedAtMs: now - RUNNER_ACTION_TTL_MS - 5000 },
        { id: "ok1", kind: "balloon_claim", targetId: "b1", queuedAtMs: now - 1000 },
      ]),
    );
    const cleaned = readRunnerQueue("balloons:psut", now);
    assert.equal(cleaned.length, 1);
    assert.equal(cleaned[0]?.id, "ok1");

    // Duplicate tap on same (balloon_claim, b1) updates in place instead of appending
    const dedup = enqueueRunnerAction("balloons:psut", {
      id: "ok2",
      kind: "balloon_claim",
      targetId: "b1",
      queuedAtMs: Date.now(),
    });
    assert.equal(dedup.ok, true);
    assert.equal(dedup.items.length, 1);
    assert.equal(dedup.items[0]?.targetId, "b1");

    const afterDel = removeRunnerAction("balloons:psut", dedup.items[0]!.id);
    assert.equal(afterDel.length, 0);
  });
});
