import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeInfraHealthSummary, type InfraHealthInput } from "./icpc-infra-health";

function makeInput(overrides: Partial<InfraHealthInput> = {}): InfraHealthInput {
  return {
    contestStatus: "running",
    judgeBackend: "native",
    nativeEngineLoaded: true,
    workerFleet: { onlineCount: 2, totalCount: 2, queuedCount: 0 },
    domjudge: {
      configured: true,
      ok: false,
      activeJudgehosts: 0,
      totalJudgehosts: 0,
      pendingSubmissions: 0,
      pressure: "critical",
    },
    ...overrides,
  };
}

describe("computeInfraHealthSummary", () => {
  it("reports healthy on pure native contests even when optional DOMjudge is offline", () => {
    const res = computeInfraHealthSummary(makeInput());
    assert.equal(res.tone, "ok");
    assert.equal(res.isPureNative, true);
    assert.equal(res.alertText, null);
    assert.equal(res.onlineWorkers, 2);
  });

  it("warns when nativeEngine or workerFleet telemetry fails to load", () => {
    const noEngine = computeInfraHealthSummary(makeInput({ nativeEngineLoaded: false }));
    assert.equal(noEngine.tone, "warn");
    assert.equal(noEngine.inspectAnchorId, "studio-native-engine");

    const noWorkers = computeInfraHealthSummary(makeInput({ workerFleet: null }));
    assert.equal(noWorkers.tone, "warn");
    assert.equal(noWorkers.inspectAnchorId, "studio-workers-section");
  });

  it("flags danger when 0 workers are online during a running or scheduled native contest", () => {
    const res = computeInfraHealthSummary(
      makeInput({ workerFleet: { onlineCount: 0, totalCount: 2, queuedCount: 0 } }),
    );
    assert.equal(res.tone, "danger");
    assert.equal(res.inspectTarget, "engine");
    assert.equal(res.inspectAnchorId, "studio-workers-section");
  });

  it("does not flag danger for 0 workers online on draft or ended contests", () => {
    const draftRes = computeInfraHealthSummary(
      makeInput({
        contestStatus: "draft",
        workerFleet: { onlineCount: 0, totalCount: 0, queuedCount: 0 },
      }),
    );
    assert.equal(draftRes.tone, "ok");

    const endedRes = computeInfraHealthSummary(
      makeInput({
        contestStatus: "ended",
        workerFleet: { onlineCount: 0, totalCount: 2, queuedCount: 0 },
      }),
    );
    assert.equal(endedRes.tone, "warn");
  });

  it("evaluates danger outages before warn telemetry degradation", () => {
    const res = computeInfraHealthSummary(
      makeInput({
        nativeEngineLoaded: false,
        workerFleet: { onlineCount: 0, totalCount: 2, queuedCount: 0 },
      }),
    );
    assert.equal(res.tone, "danger");
    assert.equal(res.inspectAnchorId, "studio-workers-section");

    const shadowRes = computeInfraHealthSummary(
      makeInput({
        judgeBackend: "shadow",
        nativeEngineLoaded: false,
        workerFleet: { onlineCount: 0, totalCount: 1, queuedCount: 0 },
        domjudge: {
          configured: true,
          ok: true,
          activeJudgehosts: 2,
          totalJudgehosts: 2,
          pendingSubmissions: 10,
          pressure: "tight",
        },
      }),
    );
    assert.equal(shadowRes.tone, "danger");
  });

  it("flags danger when DOMjudge or Shadow backend has DOMjudge unconfigured", () => {
    for (const judgeBackend of ["domjudge", "shadow"] as const) {
      const res = computeInfraHealthSummary(
        makeInput({
          judgeBackend,
          domjudge: {
            configured: false,
            ok: false,
            activeJudgehosts: 0,
            totalJudgehosts: 0,
            pendingSubmissions: 0,
            pressure: "ok",
          },
        }),
      );
      assert.equal(res.tone, "danger");
      assert.equal(res.inspectTarget, "safeguards");
    }
  });

  it("warns on partial worker degradation or high native queue", () => {
    const partial = computeInfraHealthSummary(
      makeInput({ workerFleet: { onlineCount: 1, totalCount: 3, queuedCount: 0 } }),
    );
    assert.equal(partial.tone, "warn");
    assert.match(partial.alertText ?? "", /1\/3 workers/);

    const queued = computeInfraHealthSummary(
      makeInput({ workerFleet: { onlineCount: 2, totalCount: 2, queuedCount: 18 } }),
    );
    assert.equal(queued.tone, "warn");
    assert.match(queued.alertText ?? "", /18 native submissions/);
  });

  it("flags danger and routes to safeguards/#studio-domjudge-ops on shadow/domjudge outage", () => {
    const res = computeInfraHealthSummary(makeInput({ judgeBackend: "shadow" }));
    assert.equal(res.tone, "danger");
    assert.equal(res.inspectTarget, "safeguards");
    assert.equal(res.inspectAnchorId, "studio-domjudge-ops");
  });

  it("does not warn about missing workerFleet on pure DOMjudge contests", () => {
    const res = computeInfraHealthSummary(
      makeInput({
        judgeBackend: "domjudge",
        workerFleet: null,
        domjudge: {
          configured: true,
          ok: true,
          activeJudgehosts: 2,
          totalJudgehosts: 2,
          pendingSubmissions: 0,
          pressure: "ok",
        },
      }),
    );
    assert.equal(res.tone, "ok");
  });
});
