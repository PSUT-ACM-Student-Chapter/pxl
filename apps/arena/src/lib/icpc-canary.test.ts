import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateContestSafeguards,
  evaluateDomjudgeLanguages,
  evaluateIntegrationSubmission,
  evaluateRosterReadiness,
} from "./icpc-canary";

describe("icpc-canary evaluators", () => {
  it("evaluates roster readiness for full pass vs missing links/seats", () => {
    const ok = evaluateRosterReadiness({
      problemsTotal: 10,
      problemsLinked: 10,
      problemsWithStatement: 10,
      teamsTotal: 40,
      teamsLinked: 40,
      teamsSeated: 40,
    });
    assert.equal(ok.status, "pass");

    const warn = evaluateRosterReadiness({
      problemsTotal: 10,
      problemsLinked: 9,
      problemsWithStatement: 10,
      teamsTotal: 40,
      teamsLinked: 38,
      teamsSeated: 35,
    });
    assert.equal(warn.status, "warn");
    assert.match(warn.detail, /1 problem\(s\) not synced/);
    assert.match(warn.detail, /2 team\(s\) not synced/);
    assert.match(warn.detail, /5 team\(s\) missing lab\/seat/);

    const nativeOk = evaluateRosterReadiness({
      problemsTotal: 13,
      problemsLinked: 0,
      problemsWithStatement: 13,
      teamsTotal: 40,
      teamsLinked: 0,
      teamsSeated: 40,
      requireDomjudgeSync: false,
    });
    assert.equal(nativeOk.status, "pass");
    assert.doesNotMatch(nativeOk.detail, /DOMjudge|synced/i);
  });

  it("evaluates DOMjudge enabled languages", () => {
    assert.equal(evaluateDomjudgeLanguages([]).status, "fail");
    assert.equal(
      evaluateDomjudgeLanguages([
        { id: "cpp", allow_submit: true },
        { id: "java", allow_submit: true },
        { id: "python3", allow_submit: false },
      ]).status,
      "warn",
    );
    assert.equal(
      evaluateDomjudgeLanguages([
        { id: "cpp", allow_submit: true },
        { id: "java", allow_submit: true },
        { id: "python3", allow_submit: true },
      ]).status,
      "pass",
    );
  });

  it("evaluates end-to-end integration submission outcomes", () => {
    assert.equal(
      evaluateIntegrationSubmission({
        usedModelSolution: false,
        problemLetter: "A",
        submissionId: "42",
        verdict: null,
        maxRunTimeMs: null,
      }).status,
      "fail",
    );
    assert.equal(
      evaluateIntegrationSubmission({
        usedModelSolution: false,
        problemLetter: "A",
        submissionId: "42",
        verdict: "CE",
        maxRunTimeMs: null,
      }).status,
      "fail",
    );
    assert.equal(
      evaluateIntegrationSubmission({
        usedModelSolution: false,
        problemLetter: "A",
        submissionId: "42",
        verdict: "WA",
        maxRunTimeMs: 12,
      }).status,
      "pass",
    );
    assert.equal(
      evaluateIntegrationSubmission({
        usedModelSolution: true,
        problemLetter: "A",
        submissionId: "43",
        verdict: "WA",
        maxRunTimeMs: 15,
      }).status,
      "fail",
    );
    assert.equal(
      evaluateIntegrationSubmission({
        usedModelSolution: true,
        problemLetter: "A",
        submissionId: "44",
        verdict: "AC",
        maxRunTimeMs: 18,
      }).status,
      "pass",
    );
  });

  it("evaluates contest-day safeguards", () => {
    assert.equal(
      evaluateContestSafeguards({
        contestStatus: "scheduled",
        startsAtMs: 2_000,
        endsAtMs: 1_000,
        prodDeployPaused: true,
        ideOriginsConfigured: true,
      }).status,
      "fail",
    );
    assert.equal(
      evaluateContestSafeguards({
        contestStatus: "scheduled",
        startsAtMs: 1_000,
        endsAtMs: 5_000,
        prodDeployPaused: false,
        ideOriginsConfigured: true,
      }).status,
      "warn",
    );
    assert.equal(
      evaluateContestSafeguards({
        contestStatus: "running",
        startsAtMs: 1_000,
        endsAtMs: 5_000,
        prodDeployPaused: true,
        ideOriginsConfigured: true,
      }).status,
      "pass",
    );
  });
});
