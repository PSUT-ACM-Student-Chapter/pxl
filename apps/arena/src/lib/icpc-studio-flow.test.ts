import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildStudioDeepLink,
  evaluateStudioFlow,
  parseInfraSubTab,
  parseProblemsSubTab,
  parseSettingsSubTab,
  parseStudioAnchor,
  parseStudioTab,
  parseTeamsSubTab,
  resolveLegacyStudioTarget,
  type StudioFlowInput,
} from "./icpc-studio-flow";

function makeBaseInput(overrides: Partial<StudioFlowInput> = {}): StudioFlowInput {
  const now = Date.parse("2026-12-12T08:00:00Z");
  return {
    contest: {
      slug: "psut-icpc-2026",
      shortCode: "PSUT26",
      title: "PSUT ICPC 2026",
      status: "draft",
      isFrozen: false,
      idePolicy: "strict_ide",
      submissionCooldownSec: 30,
      freezeMinutesBeforeEnd: 60,
      projectorKey: "secret-proj-key",
      domjudgeContestId: "psut-icpc-2026",
      startsAtIso: "2026-12-12T09:00:00Z",
      endsAtIso: "2026-12-12T14:00:00Z",
    },
    problems: [
      {
        id: "p1",
        letter: "A",
        title: "Hello ICPC",
        domjudgeProblemId: "prob-a",
        hasStatementPdf: true,
        solutions: [
          { id: "s1", name: "main.cpp", expectedVerdict: "AC", lastVerdict: "AC" },
        ],
      },
    ],
    teams: [
      {
        id: "t1",
        name: "Team Alpha",
        lab: "Lab 1",
        seat: "PC-01",
        domjudgeTeamId: "dj-t1",
        lastSeenAt: null,
      },
    ],
    balloonSummary: { unclaimed: 0, claimed: 0, delivered: 0 },
    domjudge: {
      configured: true,
      ok: true,
      activeJudgehosts: 2,
      totalJudgehosts: 2,
      pendingSubmissions: 0,
      oldestPendingSec: 0,
      telemetryError: false,
      pressure: "ok",
      contestLinkStatus: "ok",
      languages: [
        { id: "cpp", name: "C++" },
        { id: "java", name: "Java" },
        { id: "python3", name: "Python 3" },
      ],
      state: { started: null, ended: null, frozen: null, thawed: null },
    },
    serverNowMs: now,
    manualChecks: { packets_printed: true, venue_ready: true },
    ...overrides,
  };
}

describe("evaluateStudioFlow", () => {
  it("reports readyToLaunch when all pre-launch requirements pass", () => {
    const report = evaluateStudioFlow(makeBaseInput());
    assert.equal(report.stage, "setup");
    assert.equal(report.readyToLaunch, true);
    assert.equal(report.launchBlockers.length, 0);
    assert.equal(report.launchWarnings.length, 0);
    assert.equal(report.nextStep?.id, "launch-contest");
    assert.equal(report.phases.length, 4);
  });

  it("flags all critical blockers on a brand new empty contest", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: { ...base.contest, domjudgeContestId: null, projectorKey: null },
      problems: [],
      teams: [],
      domjudge: {
        ...base.domjudge,
        activeJudgehosts: 0,
        totalJudgehosts: 0,
        contestLinkStatus: "unlinked",
      },
      manualChecks: {},
    });

    assert.equal(report.readyToLaunch, false);
    const blockerIds = report.launchBlockers.map((b) => b.id);
    assert.deepEqual(blockerIds, [
      "domjudge-health",
      "domjudge-link",
      "problems-sync",
      "teams-sync",
    ]);
    assert.equal(report.nextStep?.id, "domjudge-health");
  });

  it("flags unsynced problems and teams as blockers with clear details", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      problems: [
        ...base.problems,
        {
          id: "p2",
          letter: "B",
          title: "Graph Walk",
          domjudgeProblemId: null,
          hasStatementPdf: true,
          solutions: [],
        },
      ],
      teams: [
        ...base.teams,
        {
          id: "t2",
          name: "Team Beta",
          lab: null,
          seat: null,
          domjudgeTeamId: null,
          lastSeenAt: null,
        },
      ],
    });

    assert.equal(report.readyToLaunch, false);
    assert.deepEqual(
      report.launchBlockers.map((b) => b.id),
      ["problems-sync", "teams-sync"],
    );
    const probStep = report.steps.find((s) => s.id === "problems-sync");
    assert.match(probStep?.detail ?? "", /1 of 2 problem\(s\) not synced.*\(B\)/);
  });

  it("warns on model solution verdict mismatch and missing Arena languages", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      problems: [
        {
          id: "p1",
          letter: "A",
          title: "Slow Solution",
          domjudgeProblemId: "prob-a",
          hasStatementPdf: true,
          solutions: [
            { id: "s1", name: "main.cpp", expectedVerdict: "AC", lastVerdict: "TLE" },
          ],
        },
      ],
      domjudge: {
        ...base.domjudge,
        languages: [{ id: "cpp", name: "C++" }],
      },
    });

    assert.equal(report.readyToLaunch, true); // warnings do not hard-block
    assert.deepEqual(
      report.launchWarnings.map((w) => w.id),
      ["domjudge-health", "problems-verify"],
    );
    assert.equal(report.nextStep?.id, "domjudge-health");
  });

  it("reminds admins to freeze scoreboard inside freeze window while running", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: { ...base.contest, status: "running", isFrozen: false },
      serverNowMs: Date.parse("2026-12-12T13:15:00Z"), // 45m before 14:00 end (freeze is 60m)
    });

    assert.equal(report.stage, "live");
    const liveStep = report.steps.find((s) => s.id === "live-ops");
    assert.equal(liveStep?.status, "warning");
    assert.match(liveStep?.detail ?? "", /freeze/i);
    assert.equal(report.nextStep?.id, "live-ops");
  });

  it("reminds admins to unfreeze scoreboard after contest ends", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: { ...base.contest, status: "ended", isFrozen: true },
      serverNowMs: Date.parse("2026-12-12T14:10:00Z"),
    });

    assert.equal(report.stage, "wrapup");
    const wrapStep = report.steps.find((s) => s.id === "wrap-up");
    assert.equal(wrapStep?.status, "warning");
    assert.match(wrapStep?.detail ?? "", /FROZEN/);
    assert.equal(report.nextStep?.id, "wrap-up");
    assert.equal(wrapStep?.primaryAction.label, "UNFREEZE SCOREBOARD →");
  });

  it("marks wrap-up done when archived and unfrozen", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: { ...base.contest, status: "archived", isFrozen: false },
      serverNowMs: Date.parse("2026-12-12T15:00:00Z"),
    });

    assert.equal(report.stage, "archived");
    assert.equal(report.nextStep, null);
    assert.equal(report.percent, 100);
  });

  it("respects manual check-offs for printed packets and venue prep", () => {
    const base = makeBaseInput();
    const unchecked = evaluateStudioFlow({
      ...base,
      contest: { ...base.contest, projectorKey: null },
      manualChecks: {},
    });
    assert.equal(unchecked.steps.find((s) => s.id === "seats-packets")?.status, "todo");
    assert.equal(unchecked.steps.find((s) => s.id === "venue-ops")?.status, "todo");

    const checked = evaluateStudioFlow({
      ...base,
      contest: { ...base.contest, projectorKey: null },
      manualChecks: { packets_printed: true, venue_ready: true },
    });
    assert.equal(checked.steps.find((s) => s.id === "seats-packets")?.status, "done");
    assert.equal(checked.steps.find((s) => s.id === "venue-ops")?.status, "done");
  });

  it("classifies judgehost telemetry timeout as warning rather than 0-host blocker", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      domjudge: {
        ...base.domjudge,
        activeJudgehosts: 0,
        totalJudgehosts: 0,
        telemetryError: true,
      },
    });
    const djHealth = report.steps.find((s) => s.id === "domjudge-health");
    assert.equal(djHealth?.status, "warning");
    assert.equal(djHealth?.launchBlocker, false);
    assert.match(djHealth?.detail ?? "", /telemetry timed out/i);
  });

  it("avoids broken studio-domjudge-ops jump when DOMjudge is unconfigured", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      domjudge: { ...base.domjudge, configured: false, ok: false },
    });
    const djHealth = report.steps.find((s) => s.id === "domjudge-health");
    assert.equal(djHealth?.status, "blocker");
    assert.equal(djHealth?.primaryAction.kind, "health");
    assert.equal(djHealth?.secondaryAction, undefined);
  });

  it("routes overdue running contest directly to wrap-up END / WRAP UP", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: { ...base.contest, status: "running", isFrozen: false },
      serverNowMs: Date.parse("2026-12-12T14:15:00Z"),
    });
    assert.equal(report.nextStep?.id, "wrap-up");
    assert.equal(report.nextStep?.primaryAction.kind, "tab");
    if (report.nextStep?.primaryAction.kind === "tab") {
      assert.equal(report.nextStep.primaryAction.anchorId, "studio-live-controls");
    }
  });

  it("points ended contest with undelivered balloons to the balloons queue", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: { ...base.contest, status: "ended", isFrozen: false },
      balloonSummary: { unclaimed: 2, claimed: 1, delivered: 5 },
      serverNowMs: Date.parse("2026-12-12T14:20:00Z"),
    });
    const wrapStep = report.steps.find((s) => s.id === "wrap-up");
    assert.equal(wrapStep?.status, "warning");
    assert.equal(wrapStep?.primaryAction.kind, "link");
    if (wrapStep?.primaryAction.kind === "link") {
      assert.equal(wrapStep.primaryAction.href, "/icpc/psut-icpc-2026/balloons");
    }
  });

  it("keeps problems-verify as todo when only some model solutions have been run", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      problems: [
        {
          id: "p1",
          letter: "A",
          title: "Partial",
          domjudgeProblemId: "prob-a",
          hasStatementPdf: true,
          solutions: [
            { id: "s1", name: "fast.cpp", expectedVerdict: "AC", lastVerdict: "AC" },
            { id: "s2", name: "slow.cpp", expectedVerdict: "TLE", lastVerdict: null },
          ],
        },
      ],
    });
    const verify = report.steps.find((s) => s.id === "problems-verify");
    assert.equal(verify?.status, "todo");
    assert.match(verify?.detail ?? "", /1\/2 model solution/);
    assert.equal(verify?.primaryAction.kind, "run-models");
    assert.equal(verify?.secondaryAction?.kind, "tab");
  });

  it("blocks invalid schedule or empty shortCode and omits studio-checkin when 0 teams", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: {
        ...base.contest,
        status: "scheduled",
        shortCode: "   ",
        endsAtIso: base.contest.startsAtIso,
      },
      teams: [],
    });
    assert.equal(report.steps.find((s) => s.id === "schedule-policy")?.status, "blocker");
    assert.equal(report.steps.find((s) => s.id === "launch-contest")?.secondaryAction, undefined);
  });
});

describe("studio deep-link helpers", () => {
  it("validates known studio tabs and rejects unknown values", () => {
    assert.equal(parseStudioTab("overview"), "overview");
    assert.equal(parseStudioTab("problems"), "problems");
    assert.equal(parseStudioTab("teams"), "teams");
    assert.equal(parseStudioTab("roles"), "roles");
    assert.equal(parseStudioTab("ceremony"), "ceremony");
    assert.equal(parseStudioTab("settings"), "settings");
    assert.equal(parseStudioTab("unknown"), null);
    assert.equal(parseStudioTab(""), null);
    assert.equal(parseStudioTab(undefined), null);
  });

  it("validates studio-* anchors and rejects unsafe strings", () => {
    assert.equal(parseStudioAnchor("studio-teams-import"), "studio-teams-import");
    assert.equal(parseStudioAnchor("  studio-schedule  "), "studio-schedule");
    assert.equal(parseStudioAnchor("studio-"), null);
    assert.equal(parseStudioAnchor("studio-UPPER"), null);
    assert.equal(parseStudioAnchor("studio-../etc"), null);
    assert.equal(parseStudioAnchor("not-a-studio-anchor"), null);
    assert.equal(parseStudioAnchor("studio-bad<script>"), null);
    assert.equal(parseStudioAnchor(""), null);
  });

  it("builds safe deep-link URLs with slug encoding, trimmed anchor, and fromFlow flag", () => {
    assert.equal(
      buildStudioDeepLink("psut-2026", "teams", "  studio-teams-import  ", { fromFlow: true }),
      "/icpc/psut-2026/admin?tab=teams&anchor=studio-teams-import&from=flow",
    );
    assert.equal(
      buildStudioDeepLink("psut 2026/a", "overview"),
      "/icpc/psut%202026%2Fa/admin?tab=overview",
    );
    assert.equal(
      buildStudioDeepLink("psut-2026", "settings", "invalid-anchor", { fromFlow: true }),
      "/icpc/psut-2026/admin?tab=settings&from=flow",
    );
  });

  it("supports the infra tab, sub-tabs, and redirects legacy Control Room infra anchors", () => {
    assert.equal(parseStudioTab("infra"), "infra");
    assert.equal(parseInfraSubTab("engine"), "engine");
    assert.equal(parseInfraSubTab("topology"), "topology");
    assert.equal(parseInfraSubTab("ops"), "ops");
    assert.equal(parseInfraSubTab("safeguards"), "safeguards");
    assert.equal(parseInfraSubTab("invalid"), null);

    assert.deepEqual(resolveLegacyStudioTarget("overview", "studio-workers-section"), {
      tab: "infra",
      infraSub: "engine",
      anchorId: "studio-workers-section",
    });
    assert.deepEqual(resolveLegacyStudioTarget("overview", "studio-domjudge-ops"), {
      tab: "infra",
      infraSub: "safeguards",
      anchorId: "studio-domjudge-ops",
    });
    assert.equal(
      buildStudioDeepLink("psut-2026", "overview", "studio-domjudge-ops", { fromFlow: true }),
      "/icpc/psut-2026/admin?tab=infra&sub=safeguards&anchor=studio-domjudge-ops&from=flow",
    );
    assert.equal(
      buildStudioDeepLink("psut-2026", "infra", undefined, { sub: "topology" }),
      "/icpc/psut-2026/admin?tab=infra&sub=topology",
    );
    assert.equal(
      buildStudioDeepLink("psut-2026", "infra", undefined, { sub: "bogus" }),
      "/icpc/psut-2026/admin?tab=infra",
    );
    assert.equal(
      buildStudioDeepLink("psut-2026", "overview", undefined, { sub: "topology" }),
      "/icpc/psut-2026/admin?tab=overview",
    );
    assert.deepEqual(resolveLegacyStudioTarget("infra", "studio-domjudge-ops", "engine"), {
      tab: "infra",
      infraSub: "safeguards",
      anchorId: "studio-domjudge-ops",
    });
    assert.deepEqual(resolveLegacyStudioTarget("settings", "studio-domjudge-ops"), {
      tab: "settings",
      infraSub: null,
      anchorId: "studio-domjudge-ops",
    });
  });

  it("redirects legacy #studio-balloon-rules to Settings -> Policy and parses Problems/Teams/Settings sub-tabs", () => {
    assert.deepEqual(resolveLegacyStudioTarget("ceremony", "studio-balloon-rules"), {
      tab: "settings",
      infraSub: null,
      settingsSub: "policy",
      anchorId: "studio-balloon-rules",
    });
    assert.equal(
      buildStudioDeepLink("psut-2026", "ceremony", "studio-balloon-rules"),
      "/icpc/psut-2026/admin?tab=settings&sub=policy&anchor=studio-balloon-rules",
    );
    assert.deepEqual(resolveLegacyStudioTarget("settings", "studio-format-registration"), {
      tab: "settings",
      infraSub: null,
      settingsSub: "registration",
      anchorId: "studio-format-registration",
    });
    assert.equal(parseSettingsSubTab("schedule"), "general");
    assert.equal(parseSettingsSubTab("adjustments"), "policy");
    assert.equal(parseSettingsSubTab("audit"), "audit");
    assert.equal(parseSettingsSubTab("invalid"), null);
    assert.equal(parseProblemsSubTab("import"), "import");
    assert.equal(parseTeamsSubTab("checkin"), "checkin");
  });

  it("does not raise DOMjudge launch blockers on pure native contests with skipped DOMjudge health", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: {
        ...base.contest,
        judgeBackend: "native",
        domjudgeContestId: null,
      },
      domjudge: {
        ...base.domjudge,
        configured: true,
        ok: false,
        skipped: true,
        activeJudgehosts: 0,
        totalJudgehosts: 0,
        contestLinkStatus: "unlinked",
        languages: [],
        state: null,
      },
    });
    assert.equal(report.steps.find((s) => s.id === "domjudge-health")?.status, "done");
    assert.equal(report.steps.find((s) => s.id === "domjudge-link")?.status, "done");
    assert.equal(
      report.launchBlockers.some((b) => b.id === "domjudge-health" || b.id === "domjudge-link"),
      false,
    );
  });

  it("still avoids DOMjudge launch blockers on pure native contests after on-demand DOMjudge probe fails", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: {
        ...base.contest,
        judgeBackend: "native",
        domjudgeContestId: null,
      },
      domjudge: {
        ...base.domjudge,
        configured: true,
        ok: false,
        skipped: false,
        activeJudgehosts: 0,
        totalJudgehosts: 0,
        contestLinkStatus: "unlinked",
        languages: [],
        state: null,
      },
    });
    assert.equal(report.steps.find((s) => s.id === "domjudge-health")?.status, "done");
    assert.equal(report.steps.find((s) => s.id === "domjudge-link")?.status, "done");
    assert.equal(
      report.launchBlockers.some((b) => b.id === "domjudge-health" || b.id === "domjudge-link"),
      false,
    );
  });

  it("is ready to launch on pure native contests when problems and teams have no DOMjudge IDs", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: {
        ...base.contest,
        judgeBackend: "native",
        domjudgeContestId: null,
      },
      problems: [
        {
          id: "p1",
          letter: "A",
          title: "Native Problem A",
          domjudgeProblemId: null,
          casReady: true,
          hasStatementPdf: true,
          solutions: [
            { id: "s1", name: "main.cpp", expectedVerdict: "AC", lastVerdict: null },
          ],
        },
        {
          id: "p2",
          letter: "B",
          title: "Native Problem B",
          domjudgeProblemId: null,
          casReady: true,
          hasStatementPdf: true,
          solutions: [],
        },
      ],
      teams: [
        {
          id: "t1",
          name: "Team Alpha",
          lab: "Lab 1",
          seat: "PC-01",
          domjudgeTeamId: null,
          lastSeenAt: null,
        },
      ],
      domjudge: {
        ...base.domjudge,
        configured: false,
        ok: false,
        skipped: true,
        activeJudgehosts: 0,
        totalJudgehosts: 0,
        pressure: "critical",
        contestLinkStatus: "unlinked",
        languages: [],
        state: null,
      },
    });

    assert.equal(report.readyToLaunch, true);
    assert.equal(report.launchBlockers.length, 0);
    assert.equal(report.steps.find((s) => s.id === "problems-sync")?.status, "done");
    assert.equal(report.steps.find((s) => s.id === "teams-sync")?.status, "done");
    assert.equal(report.steps.find((s) => s.id === "problems-verify")?.status, "done");
    assert.doesNotMatch(report.steps.find((s) => s.id === "problems-sync")?.detail ?? "", /DOMjudge/i);
    assert.doesNotMatch(report.steps.find((s) => s.id === "teams-sync")?.detail ?? "", /DOMjudge/i);
    assert.doesNotMatch(report.steps.find((s) => s.id === "problems-verify")?.detail ?? "", /DOMjudge|0\/1.*verified/i);
    assert.match(report.steps.find((s) => s.id === "problems-verify")?.detail ?? "", /1 model solution\(s\) attached/);
  });

  it("does not mislabel skipped DOMjudge health as Native PXL on domjudge/shadow contests", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: {
        ...base.contest,
        judgeBackend: "shadow",
      },
      domjudge: {
        ...base.domjudge,
        ok: false,
        skipped: true,
      },
    });
    const djHealth = report.steps.find((s) => s.id === "domjudge-health");
    assert.equal(djHealth?.status, "todo");
    assert.doesNotMatch(djHealth?.detail ?? "", /Native PXL/i);
  });

  it("warns without blocking when a pure native problem is not indexed into CAS yet", () => {
    const base = makeBaseInput();
    const report = evaluateStudioFlow({
      ...base,
      contest: {
        ...base.contest,
        judgeBackend: "native",
        domjudgeContestId: null,
      },
      problems: [
        {
          id: "p1",
          letter: "A",
          title: "Unindexed Problem",
          domjudgeProblemId: null,
          casReady: false,
          hasStatementPdf: true,
          solutions: [],
        },
      ],
      teams: [
        {
          id: "t1",
          name: "Team Alpha",
          lab: "Lab 1",
          seat: "PC-01",
          domjudgeTeamId: null,
          lastSeenAt: null,
        },
      ],
      domjudge: { ...base.domjudge, ok: false, skipped: true },
    });

    assert.equal(report.readyToLaunch, true);
    const probStep = report.steps.find((s) => s.id === "problems-sync");
    assert.equal(probStep?.status, "warning");
    assert.match(probStep?.detail ?? "", /not indexed for Native PXL/i);
    assert.equal(probStep?.primaryAction.kind, "tab");
    if (probStep?.primaryAction.kind === "tab") {
      assert.equal(probStep.primaryAction.tab, "infra");
    }
  });

  it("ignores DOMjudge pressure and DOMjudge frozen state during live/wrapup on pure native contests", () => {
    const base = makeBaseInput();
    const running = evaluateStudioFlow({
      ...base,
      contest: {
        ...base.contest,
        status: "running",
        judgeBackend: "native",
        domjudgeContestId: null,
        isFrozen: false,
      },
      domjudge: {
        ...base.domjudge,
        ok: false,
        skipped: true,
        pressure: "critical",
        state: { started: null, ended: null, frozen: "2026-12-12T13:00:00Z", thawed: null },
      },
    });
    const liveStep = running.steps.find((s) => s.id === "live-ops");
    assert.equal(liveStep?.status, "done");
    assert.match(liveStep?.detail ?? "", /Native PXL/);

    const archived = evaluateStudioFlow({
      ...base,
      contest: {
        ...base.contest,
        status: "archived",
        judgeBackend: "native",
        domjudgeContestId: null,
        isFrozen: false,
      },
      domjudge: {
        ...base.domjudge,
        ok: false,
        skipped: true,
        state: { started: null, ended: null, frozen: "2026-12-12T13:00:00Z", thawed: null },
      },
    });
    assert.equal(archived.steps.find((s) => s.id === "wrap-up")?.status, "done");
  });
});
