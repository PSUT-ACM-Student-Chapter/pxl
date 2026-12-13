import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectHubJudgeClarifications,
  detectHubVerdictTransitions,
  formatHubAlertTabTitle,
  formatHubCountdown,
  hubHexToRgba,
  hubToastDurationMs,
  isHubPendingVerdict,
  mergeHubToasts,
  pickPrimaryHubAlert,
} from "./icpc-hub-alerts";

describe("icpc-hub-alerts", () => {
  it("classifies PENDING, QUEUED, RUNNING, and empty as pending", () => {
    assert.equal(isHubPendingVerdict("PENDING"), true);
    assert.equal(isHubPendingVerdict("QUEUED"), true);
    assert.equal(isHubPendingVerdict("running"), true);
    assert.equal(isHubPendingVerdict(""), true);
    assert.equal(isHubPendingVerdict("AC"), false);
  });

  it("detects transitions without re-firing on empty snapshots or repeat ACs", () => {
    const known = new Map<string, string>([["s1", "PENDING"]]);
    const solved = new Set<string>();
    const next = [
      { id: "s1", problemId: "p1", problemLetter: "A", language: "cpp", verdict: "AC", maxRunTimeMs: 25, contestTime: "00:05:00", time: "" },
    ];
    const events = detectHubVerdictTransitions(known, solved, next, new Map([["A", "#3B82F6"]]));
    assert.equal(events.length, 1);
    assert.equal(events[0].isFirstAc, true);

    known.set("s1", "AC");
    solved.add("A");
    assert.equal(detectHubVerdictTransitions(known, solved, [], new Map()).length, 0);
    assert.equal(detectHubVerdictTransitions(known, solved, next, new Map()).length, 0);
  });

  it("detects new judge broadcasts and replies while ignoring team questions", () => {
    const prev = new Set(["c1"]);
    const next = [
      { id: "c1", problemLetter: "A", text: "Old", fromJudge: true, isBroadcast: true, contestTime: "00:00:00" },
      { id: "c2", problemLetter: "B", text: "My question", fromJudge: false, isBroadcast: false, contestTime: "00:01:00" },
      { id: "c3", problemLetter: "B", text: "Check constraints.", fromJudge: true, isBroadcast: false, contestTime: "00:02:00" },
    ];
    const events = detectHubJudgeClarifications(prev, next);
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, "clar");
    assert.ok(events[0].title.includes("Problem B"));
  });

  it("prioritizes First AC > Judge Clarification > AC > Wrong and keeps clarifications sticky", () => {
    assert.equal(pickPrimaryHubAlert([]), null);
    const wrong = { id: "1", kind: "wrong" as const, title: "Problem B — TLE", body: "" };
    const clar = { id: "2", kind: "clar" as const, title: "📢 Judge Broadcast", body: "" };
    const firstAc = { id: "3", kind: "ac" as const, title: "🎉 Problem A — ACCEPTED!", body: "", isFirstAc: true };

    assert.equal(pickPrimaryHubAlert([wrong, clar])?.id, "2");
    assert.equal(pickPrimaryHubAlert([wrong, clar, firstAc])?.id, "3");
    assert.equal(hubToastDurationMs({ kind: "clar" }), null);
    assert.equal(hubToastDurationMs({ kind: "ac", isFirstAc: true }), 12_000);
    assert.equal(hubToastDurationMs({ kind: "wrong" }), 10_000);
    assert.equal(formatHubAlertTabTitle(wrong), "✖ Problem B — TLE");
  });

  it("formats countdown HH:MM:SS and clamps negative values", () => {
    assert.equal(formatHubCountdown(-5000), "00:00:00");
    assert.equal(formatHubCountdown(3661_000), "01:01:01");
  });

  it("converts valid hex to rgba and preserves sticky clarifications when capping toasts", () => {
    assert.equal(hubHexToRgba("#3B82F6", 0.45), "rgba(59, 130, 246, 0.45)");
    assert.equal(hubHexToRgba("#12345", 0.45, "#22C55E"), "rgba(34, 197, 94, 0.45)");
    const sticky = { id: "clar:1", kind: "clar" as const, title: "📢 Broadcast", body: "" };
    const incoming = [1, 2, 3, 4, 5].map((i) => ({
      id: `sub:${i}:WA`,
      kind: "wrong" as const,
      title: `Problem ${i} — WA`,
      body: "",
    }));
    const { next, evictedIds } = mergeHubToasts([sticky], incoming, 5);
    assert.equal(next.length, 5);
    assert.ok(next.some((t) => t.id === "clar:1"));
    assert.deepEqual(evictedIds, ["sub:5:WA"]);
  });
});
