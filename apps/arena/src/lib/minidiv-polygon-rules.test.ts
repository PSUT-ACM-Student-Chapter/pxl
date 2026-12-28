import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canViewMinidivStatement,
  formatPlayerDisplayName,
  isPendingNativeVerdict,
  isValidMinidivLetter,
  normalizeMinidivLanguage,
  normalizeNativeVerdictForStandings,
  parsePolygonVaultIds,
  pickBalancedVaultProblems,
  type MinidivVaultPickerItem,
} from "./minidiv-polygon-rules";
import { isFreeVerdict } from "./scoring";

const UUID1 = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";
const UUID3 = "33333333-3333-4333-8333-333333333333";

describe("Polygon Mini Div pure rules", () => {
  it("validates and deduplicates Vault problem UUIDs within 2–8 range", () => {
    assert.equal(parsePolygonVaultIds([]).ok, false);
    assert.equal(parsePolygonVaultIds([UUID1]).ok, false);
    assert.equal(parsePolygonVaultIds([UUID1, UUID1]).ok, false, "dedupes before checking minimum");
    assert.equal(parsePolygonVaultIds([UUID1, "not-a-uuid"]).ok, false);

    const ok = parsePolygonVaultIds([UUID1, UUID2, UUID1, UUID3]);
    assert.equal(ok.ok, true);
    if (ok.ok) assert.deepEqual(ok.ids, [UUID1, UUID2, UUID3]);

    const nine = Array.from({ length: 9 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
    assert.equal(parsePolygonVaultIds(nine).ok, false);
  });

  it("picks balanced Easy -> Medium -> Hard vault problems preferring unused ones", () => {
    const items: MinidivVaultPickerItem[] = [
      { id: "h-used", title: "Hard Used", difficulty: "hard", topics: [], usageCount: 2, timeLimitMs: 2000, memoryLimitMb: 256, hasStatementPdf: true },
      { id: "h-fresh", title: "Hard Fresh", difficulty: "hard", topics: [], usageCount: 0, timeLimitMs: 2000, memoryLimitMb: 256, hasStatementPdf: true },
      { id: "e-used", title: "Easy Used", difficulty: "easy", topics: [], usageCount: 1, timeLimitMs: 1000, memoryLimitMb: 256, hasStatementPdf: true },
      { id: "e-fresh", title: "Easy Fresh", difficulty: "easy", topics: [], usageCount: 0, timeLimitMs: 1000, memoryLimitMb: 256, hasStatementPdf: true },
      { id: "m-fresh", title: "Medium Fresh", difficulty: "medium", topics: [], usageCount: 0, timeLimitMs: 2000, memoryLimitMb: 256, hasStatementPdf: true },
    ];
    const picked = pickBalancedVaultProblems(items, 4);
    assert.deepEqual(
      picked.map((p) => p.id),
      ["e-fresh", "e-used", "m-fresh", "h-fresh"],
    );
  });

  it("maps native pxl-worker verdicts cleanly into ICPC standings semantics", () => {
    assert.equal(isPendingNativeVerdict("PENDING"), true);
    assert.equal(isPendingNativeVerdict("QUEUED"), true);
    assert.equal(isPendingNativeVerdict("JUDGING"), true);
    assert.equal(isPendingNativeVerdict("RUNNING"), true);
    assert.equal(isPendingNativeVerdict("TESTING"), true);
    assert.equal(isPendingNativeVerdict("AC"), false);

    assert.equal(normalizeNativeVerdictForStandings("AC"), "OK");
    assert.equal(normalizeNativeVerdictForStandings("PENDING"), "TESTING");
    assert.equal(normalizeNativeVerdictForStandings("RUNNING"), "TESTING");
    assert.equal(normalizeNativeVerdictForStandings("WA"), "WRONG_ANSWER");
    assert.equal(normalizeNativeVerdictForStandings("TLE"), "TIME_LIMIT_EXCEEDED");
    assert.equal(normalizeNativeVerdictForStandings("MLE"), "MEMORY_LIMIT_EXCEEDED");
    assert.equal(normalizeNativeVerdictForStandings("RE"), "RUNTIME_ERROR");
    assert.equal(normalizeNativeVerdictForStandings("JUDGE_ERROR"), "JUDGE_ERROR");
    assert.equal(normalizeNativeVerdictForStandings("IE"), "JUDGE_ERROR");

    // CE is free via isFreeVerdict; WA incurs +20 penalty
    assert.equal(isFreeVerdict(normalizeNativeVerdictForStandings("CE")), true);
    assert.equal(isFreeVerdict(normalizeNativeVerdictForStandings("WA")), false);
  });

  it("blocks statement PDF access before start for regular contestants and allows once running", () => {
    assert.equal(canViewMinidivStatement({ signedIn: false, status: "running", isHost: false, canUsePolygon: false }), false);
    assert.equal(canViewMinidivStatement({ signedIn: true, status: "lobby", isHost: false, canUsePolygon: false }), false);
    assert.equal(canViewMinidivStatement({ signedIn: true, status: "lobby", isHost: true, canUsePolygon: false }), true);
    assert.equal(canViewMinidivStatement({ signedIn: true, status: "lobby", isHost: false, canUsePolygon: true }), true);
    assert.equal(canViewMinidivStatement({ signedIn: true, status: "running", isHost: false, canUsePolygon: false }), true);
    assert.equal(canViewMinidivStatement({ signedIn: true, status: "finished", isHost: false, canUsePolygon: false }), true);
  });

  it("validates letters, languages, and handleless display names safely", () => {
    assert.equal(isValidMinidivLetter("A"), true);
    assert.equal(isValidMinidivLetter("C1"), true);
    assert.equal(isValidMinidivLetter("../A"), false);
    assert.equal(normalizeMinidivLanguage("CPP"), "cpp");
    assert.equal(normalizeMinidivLanguage("python"), "python");
    assert.equal(normalizeMinidivLanguage("bash"), null);
    assert.equal(formatPlayerDisplayName({ cfHandle: "tourist", name: "Gennady" }), "tourist");
    assert.equal(formatPlayerDisplayName({ cfHandle: null, name: "Sara" }), "Sara");
    assert.equal(formatPlayerDisplayName({ cfHandle: null, name: null }), "Player");
  });
});
