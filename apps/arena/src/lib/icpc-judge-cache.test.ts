import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canReuseTestcasePreview,
  createMemoryLru,
  estimateSingleTestcaseBytes,
  matchesIfNoneMatch,
  pickNextAutoAdvanceKey,
  shouldAutoRunJudgeSandbox,
} from "./icpc-judge-cache";
import { TtlSingleflightCache } from "./icpc-runtime-cache";

describe("icpc-judge-cache helpers", () => {
  it("enforces bounded LRU eviction and refreshes recency on get", () => {
    const lru = createMemoryLru<string>(2);
    lru.set("a", "1");
    lru.set("b", "2");
    assert.equal(lru.get("a"), "1"); // refreshes "a", so "b" is oldest
    lru.set("c", "3");
    assert.equal(lru.size, 2);
    assert.equal(lru.get("b"), undefined);
    assert.equal(lru.get("a"), "1");
    assert.equal(lru.get("c"), "3");

    lru.clear();
    assert.equal(lru.size, 0);
    assert.equal(lru.get("a"), undefined);
  });

  it("auto-runs Piston sandbox only for unreviewed manual-review submissions", () => {
    assert.equal(shouldAutoRunJudgeSandbox({ verdict: "AWAITING_REVIEW", judgingMode: "auto_manual" }), true);
    assert.equal(
      shouldAutoRunJudgeSandbox({ verdict: "WA", judgingMode: "auto_manual", manualVerdict: null }),
      true,
    );
    assert.equal(
      shouldAutoRunJudgeSandbox({ verdict: "PENDING", judgingMode: "auto_manual", manualVerdict: null }),
      false,
    );
    assert.equal(
      shouldAutoRunJudgeSandbox({ verdict: "WA", judgingMode: "auto_manual", manualVerdict: "WA" }),
      false,
    );
    assert.equal(shouldAutoRunJudgeSandbox({ verdict: "WA", judgingMode: "auto" }), false);
    assert.equal(shouldAutoRunJudgeSandbox({ verdict: "AC", judgingMode: "auto" }), false);
    assert.equal(
      shouldAutoRunJudgeSandbox({ verdict: "AWAITING_REVIEW", autoVerdict: "TLE", judgingMode: "auto_manual" }),
      false,
    );
    assert.equal(
      shouldAutoRunJudgeSandbox({ verdict: "AWAITING_REVIEW", autoVerdict: "AC", judgingMode: "auto_manual" }),
      false,
    );
    assert.equal(
      shouldAutoRunJudgeSandbox({ verdict: "AC", judgingMode: "auto_manual", manualVerdict: null }),
      false,
    );
    assert.equal(
      shouldAutoRunJudgeSandbox({ verdict: "AWAITING_REVIEW", autoVerdict: "PENDING", judgingMode: "auto_manual" }),
      false,
    );
    assert.equal(
      shouldAutoRunJudgeSandbox({ verdict: "AWAITING_REVIEW", autoVerdict: "JUDGING", judgingMode: "auto_manual" }),
      false,
    );
  });

  it("picks the next needing-action queue item with wrap-around", () => {
    const queue = [
      { key: "sub:1", needsAction: true },
      { key: "sub:2", needsAction: false },
      { key: "clar:3", needsAction: true },
      { key: "sub:4", needsAction: true },
    ];
    assert.equal(pickNextAutoAdvanceKey(queue, "sub:1"), "clar:3");
    assert.equal(pickNextAutoAdvanceKey(queue, "clar:3"), "sub:4");
    assert.equal(pickNextAutoAdvanceKey(queue, "sub:4"), "sub:1");
    assert.equal(
      pickNextAutoAdvanceKey([{ key: "sub:1", needsAction: true }, { key: "sub:2", needsAction: false }], "sub:1"),
      null,
    );
  });

  it("matches weak and comma-separated If-None-Match ETags per RFC 9110", () => {
    const tag = 'W/"abc123def456"';
    assert.equal(matchesIfNoneMatch(tag, tag), true);
    assert.equal(matchesIfNoneMatch('"abc123def456"', tag), true);
    assert.equal(matchesIfNoneMatch('"other", W/"abc123def456"', tag), true);
    assert.equal(matchesIfNoneMatch("*", tag), true);
    assert.equal(matchesIfNoneMatch('"different"', tag), false);
    assert.equal(matchesIfNoneMatch(null, tag), false);
  });

  it("validates UTF-8 byte limits and non-empty output before reusing testcase previews", () => {
    assert.equal(
      canReuseTestcasePreview(
        { inputTruncated: false, outputTruncated: false, inputBytes: 1_000, outputBytes: 42 },
        256 * 1024,
      ),
      true,
    );
    // Rejects when multi-byte UTF-8 input exceeds maxBytes even if char count wasn't truncated
    assert.equal(
      canReuseTestcasePreview(
        { inputTruncated: false, outputTruncated: false, inputBytes: 18_000, outputBytes: 42 },
        16_000,
      ),
      false,
    );
    // Rejects when outputBytes is 0 (preserves missing-.ans null vs empty-.ans distinction)
    assert.equal(
      canReuseTestcasePreview(
        { inputTruncated: false, outputTruncated: false, inputBytes: 100, outputBytes: 0 },
        256 * 1024,
      ),
      false,
    );
    // Rejects truncated previews
    assert.equal(
      canReuseTestcasePreview(
        { inputTruncated: true, outputTruncated: false, inputBytes: 20_000, outputBytes: 42 },
        256 * 1024,
      ),
      false,
    );
  });

  it("sizes single cached testcases safely when expectedOutput is null", () => {
    assert.equal(estimateSingleTestcaseBytes(null), 64);
    assert.equal(estimateSingleTestcaseBytes({ input: "abc", expectedOutput: null }), 128 + 6);
    assert.equal(estimateSingleTestcaseBytes({ input: "abc", expectedOutput: "xy" }), 128 + 10);
  });

  it("coalesces concurrent callers and skips caching in TtlSingleflightCache when shouldCache is false", async () => {
    const cache = new TtlSingleflightCache<{ ok: boolean; n: number }>();
    let calls = 0;
    const loader = async (ok: boolean) => {
      const n = ++calls;
      await new Promise((r) => setTimeout(r, 15));
      return { ok, n };
    };

    const [a, b] = await Promise.all([
      cache.getOrLoad("k1", 60_000, () => loader(false), (v) => v.ok),
      cache.getOrLoad("k1", 60_000, () => loader(false), (v) => v.ok),
    ]);
    assert.equal(calls, 1); // singleflight coalesced concurrent callers
    assert.equal(a.n, 1);
    assert.equal(b.n, 1);
    assert.equal(cache.get("k1"), undefined); // not cached because ok === false

    const second = await cache.getOrLoad("k1", 60_000, () => loader(true), (v) => v.ok);
    const third = await cache.getOrLoad("k1", 60_000, () => loader(true), (v) => v.ok);
    assert.equal(calls, 2);
    assert.equal(second.n, 2);
    assert.equal(third.n, 2);
  });
});
