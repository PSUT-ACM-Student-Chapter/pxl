import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatCountdownMs, parseIcpcHash, problemVerdictMap } from "./icpc-cockpit";

describe("parseIcpcHash", () => {
  it("extracts icpc slug and token from combined Arena hash", () => {
    const parsed = parseIcpcHash("#icpc=psut-2026&icpc-token=abc.def&arena-auth=xyz");
    assert.deepEqual(parsed, { slug: "psut-2026", token: "abc.def" });
    assert.equal(parseIcpcHash("#arena-auth=xyz"), null);
    assert.equal(parseIcpcHash("#share=something"), null);
  });
});

describe("problemVerdictMap", () => {
  it("prioritizes AC over PENDING and ATTEMPTED", () => {
    const map = problemVerdictMap([
      { problemId: "pA", verdict: "WA" },
      { problemId: "pA", verdict: "AC" },
      { problemId: "pB", verdict: "WA" },
      { problemId: "pB", verdict: "PENDING" },
      { problemId: "pC", verdict: "TLE" },
    ]);
    assert.equal(map.get("pA"), "AC");
    assert.equal(map.get("pB"), "PENDING");
    assert.equal(map.get("pC"), "ATTEMPTED");
  });
});

describe("formatCountdownMs", () => {
  it("formats HH:MM:SS and clamps negatives to 00:00:00", () => {
    assert.equal(formatCountdownMs(5 * 3600_000 + 4 * 60_000 + 9_000), "05:04:09");
    assert.equal(formatCountdownMs(-1000), "00:00:00");
  });
});
