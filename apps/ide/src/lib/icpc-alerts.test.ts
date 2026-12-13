import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectNewJudgeClarifications,
  detectVerdictTransitions,
  formatAlertTabTitle,
  hexToRgba,
  isPendingVerdict,
  mergeAlertToasts,
  pickPrimaryAlertEvent,
  toastDurationMs,
} from "./icpc-alerts";

describe("icpc-alerts", () => {
  it("treats PENDING, QUEUED, RUNNING, and empty verdicts as pending", () => {
    assert.equal(isPendingVerdict("PENDING"), true);
    assert.equal(isPendingVerdict("QUEUED"), true);
    assert.equal(isPendingVerdict("running"), true);
    assert.equal(isPendingVerdict(""), true);
    assert.equal(isPendingVerdict("AC"), false);
    assert.equal(isPendingVerdict("WA"), false);
  });

  it("detects PENDING/QUEUED -> AC transition, flags first AC, and ignores subsequent AC on same problem", () => {
    const known = new Map<string, string>([
      ["s1", "PENDING"],
      ["s2", "QUEUED"],
    ]);
    const solved = new Set<string>();
    const next = [
      { id: "s1", problemId: "p1", problemLetter: "A", language: "cpp", verdict: "AC", maxRunTimeMs: 42, contestTime: "00:12:00", time: "" },
      { id: "s2", problemId: "p2", problemLetter: "B", language: "cpp", verdict: "RUNNING", maxRunTimeMs: null, contestTime: "00:13:00", time: "" },
    ];
    const events = detectVerdictTransitions(known, solved, next, new Map([["A", "#EF4444"]]));
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, "ac");
    assert.equal(events[0].isFirstAc, true);
    assert.equal(events[0].balloonColor, "#EF4444");

    known.set("s1", "AC");
    solved.add("A");
    const events2 = detectVerdictTransitions(
      known,
      solved,
      [
        ...next,
        { id: "s3", problemId: "p1", problemLetter: "A", language: "cpp", verdict: "AC", maxRunTimeMs: 30, contestTime: "00:15:00", time: "" },
      ],
      new Map([["A", "#EF4444"]]),
    );
    assert.equal(events2.length, 1);
    assert.equal(events2[0].isFirstAc, false);
  });

  it("does not re-fire alerts after an empty snapshot recovery when knownVerdicts is monotonic", () => {
    const known = new Map<string, string>([["s1", "WA"]]);
    const solved = new Set<string>();
    const same = [
      { id: "s1", problemId: "p1", problemLetter: "A", language: "cpp", verdict: "WA", maxRunTimeMs: 12, contestTime: "00:10:00", time: "" },
    ];
    assert.equal(detectVerdictTransitions(known, solved, [], new Map()).length, 0);
    assert.equal(detectVerdictTransitions(known, solved, same, new Map()).length, 0);
  });

  it("detects new judge broadcasts and replies while ignoring team questions", () => {
    const prev = new Set(["c1"]);
    const next = [
      { id: "c1", problemLetter: "A", text: "Old", fromJudge: true, isBroadcast: true, contestTime: "00:00:00", time: "2026-01-01T00:00:00Z", replyToId: null },
      { id: "c2", problemLetter: "B", text: "My question", fromJudge: false, isBroadcast: false, contestTime: "00:01:00", time: "2026-01-01T00:01:00Z", replyToId: null },
      { id: "c3", problemLetter: "B", text: "Read statement carefully.", fromJudge: true, isBroadcast: false, contestTime: "00:02:00", time: "2026-01-01T00:02:00Z", replyToId: "c2" },
    ];
    const events = detectNewJudgeClarifications(prev, next);
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, "clar");
    assert.ok(events[0].title.includes("Problem B"));
  });

  it("prioritizes First AC > Judge Clarification > AC > Wrong for primary alert", () => {
    assert.equal(pickPrimaryAlertEvent([]), null);
    const wrong = { id: "1", kind: "wrong" as const, title: "Problem B — WA", body: "" };
    const repeatAc = { id: "2", kind: "ac" as const, title: "Problem A — Accepted", body: "", isFirstAc: false };
    const clar = { id: "3", kind: "clar" as const, title: "📢 Judge Broadcast", body: "" };
    const firstAc = { id: "4", kind: "ac" as const, title: "🎉 Problem C — ACCEPTED!", body: "", isFirstAc: true };

    assert.equal(pickPrimaryAlertEvent([wrong, repeatAc])?.id, "2");
    assert.equal(pickPrimaryAlertEvent([wrong, repeatAc, clar])?.id, "3");
    assert.equal(pickPrimaryAlertEvent([wrong, clar, firstAc])?.id, "4");
  });

  it("keeps judge clarifications sticky and gives verdicts generous durations", () => {
    assert.equal(toastDurationMs({ kind: "clar" }), null);
    assert.equal(toastDurationMs({ kind: "ac", isFirstAc: true }), 12_000);
    assert.equal(toastDurationMs({ kind: "ac", isFirstAc: false }), 9_000);
    assert.equal(toastDurationMs({ kind: "wrong" }), 10_000);
  });

  it("formats concise browser tab alert titles with truncation", () => {
    assert.equal(formatAlertTabTitle({ kind: "wrong", title: "Problem B — WA" }), "✖ Problem B — WA");
    assert.equal(formatAlertTabTitle({ kind: "ac", title: "🎉 Problem A — ACCEPTED!" }), "🎉 Problem A — ACCEPTED!");
    const longTitle = "📢 Judge Broadcast: " + "x".repeat(60);
    const formatted = formatAlertTabTitle({ kind: "clar", title: longTitle });
    assert.equal(formatted.length, 48);
    assert.ok(formatted.endsWith("…"));
  });

  it("converts valid 3/6-char hex to rgba and falls back on invalid 5/7-char hex", () => {
    assert.equal(hexToRgba("#f0a", 0.45), "rgba(255, 0, 170, 0.45)");
    assert.equal(hexToRgba("#22C55E", 0.45), "rgba(34, 197, 94, 0.45)");
    assert.equal(hexToRgba("#12345", 0.45, "#EF4444"), "rgba(239, 68, 68, 0.45)");
    assert.equal(hexToRgba("#1234567", 0.45, "#EF4444"), "rgba(239, 68, 68, 0.45)");
  });

  it("preserves sticky judge clarifications when capping toasts and reports evicted IDs", () => {
    const sticky = { id: "clar:1", kind: "clar" as const, title: "📢 Broadcast", body: "" };
    const incoming = [1, 2, 3, 4, 5].map((i) => ({
      id: `sub:${i}:WA`,
      kind: "wrong" as const,
      title: `Problem ${i} — WA`,
      body: "",
    }));
    const { next, evictedIds } = mergeAlertToasts([sticky], incoming, 5);
    assert.equal(next.length, 5);
    assert.ok(next.some((t) => t.id === "clar:1"));
    assert.deepEqual(evictedIds, ["sub:5:WA"]);
  });

  it("treats AWAITING_REVIEW as pending and fires toast once judge issues final verdict", () => {
    const known = new Map<string, string>([["s1", "PENDING"]]);
    const solved = new Set<string>();
    const balloons = new Map([["L", "#3B82F6"]]);

    const awaiting = detectVerdictTransitions(
      known,
      solved,
      [
        {
          id: "s1",
          problemId: "pL",
          problemLetter: "L",
          language: "cpp",
          verdict: "AWAITING_REVIEW",
          maxRunTimeMs: null,
          contestTime: "00:10:00",
          time: "2026-12-11T10:10:00Z",
        },
      ],
      balloons,
    );
    assert.equal(awaiting.length, 0);
    known.set("s1", "AWAITING_REVIEW");

    const finalized = detectVerdictTransitions(
      known,
      solved,
      [
        {
          id: "s1",
          problemId: "pL",
          problemLetter: "L",
          language: "cpp",
          verdict: "AC",
          maxRunTimeMs: 42,
          contestTime: "00:10:00",
          time: "2026-12-11T10:10:00Z",
        },
      ],
      balloons,
    );
    assert.equal(finalized.length, 1);
    assert.equal(finalized[0].kind, "ac");
    assert.equal(finalized[0].isFirstAc, true);
  });
});
