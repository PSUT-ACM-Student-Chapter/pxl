import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeLoadedSectionsAfterRefresh,
  effectiveDomjudgeContestId,
  getInitialSectionsForStudioTab,
  parseStudioSectionKey,
  shouldPollDomjudgeForBackend,
} from "./icpc-studio-sections";
import { createIdleDomjudgeHealth } from "../app/icpc/[slug]/admin/domjudge-health";

describe("parseStudioSectionKey", () => {
  it("accepts all allowlisted studio section keys", () => {
    assert.equal(parseStudioSectionKey("forms"), "forms");
    assert.equal(parseStudioSectionKey("AUDIT"), "audit");
    assert.equal(parseStudioSectionKey(" ceremony "), "ceremony");
    assert.equal(parseStudioSectionKey("roles"), "roles");
    assert.equal(parseStudioSectionKey("infra"), "infra");
    assert.equal(parseStudioSectionKey("domjudge"), "domjudge");
  });

  it("rejects unknown or empty section names", () => {
    assert.equal(parseStudioSectionKey(null), null);
    assert.equal(parseStudioSectionKey(undefined), null);
    assert.equal(parseStudioSectionKey(""), null);
    assert.equal(parseStudioSectionKey("secrets"), null);
    assert.equal(parseStudioSectionKey("../audit"), null);
  });
});

describe("shouldPollDomjudgeForBackend", () => {
  it("skips DOMjudge polling for pure native contests", () => {
    assert.equal(shouldPollDomjudgeForBackend("native"), false);
  });

  it("continues polling DOMjudge for domjudge and shadow contests", () => {
    assert.equal(shouldPollDomjudgeForBackend("domjudge"), true);
    assert.equal(shouldPollDomjudgeForBackend("shadow"), true);
    assert.equal(shouldPollDomjudgeForBackend(null), true);
    assert.equal(shouldPollDomjudgeForBackend(undefined), true);
  });
});

describe("effectiveDomjudgeContestId", () => {
  it("returns null for pure native contests even if a legacy backup ID exists", () => {
    assert.equal(effectiveDomjudgeContestId({ judgeBackend: "native", domjudgeContestId: "dj-1" }), null);
    assert.equal(effectiveDomjudgeContestId({ judgeBackend: "native", domjudgeContestId: null }), null);
  });

  it("returns trimmed DOMjudge contest ID for domjudge and shadow contests", () => {
    assert.equal(effectiveDomjudgeContestId({ judgeBackend: "domjudge", domjudgeContestId: "  dj-1  " }), "dj-1");
    assert.equal(effectiveDomjudgeContestId({ judgeBackend: "shadow", domjudgeContestId: "dj-2" }), "dj-2");
    assert.equal(effectiveDomjudgeContestId({ judgeBackend: "domjudge", domjudgeContestId: "   " }), null);
  });
});

describe("getInitialSectionsForStudioTab", () => {
  it("loads zero optional sections on overview and problems", () => {
    assert.deepEqual(
      getInitialSectionsForStudioTab("overview", {
        canManageForms: true,
        hasLinkedForm: false,
      }),
      [],
    );
    assert.deepEqual(
      getInitialSectionsForStudioTab("problems", {
        canManageForms: true,
        hasLinkedForm: false,
      }),
      [],
    );
  });

  it("loads forms on teams only when deep-linked to import and allowed", () => {
    assert.deepEqual(
      getInitialSectionsForStudioTab("teams", {
        initialAnchor: null,
        canManageForms: true,
        hasLinkedForm: false,
      }),
      [],
    );
    assert.deepEqual(
      getInitialSectionsForStudioTab("teams", {
        initialAnchor: "studio-teams-import",
        canManageForms: true,
        hasLinkedForm: false,
      }),
      ["forms"],
    );
    assert.deepEqual(
      getInitialSectionsForStudioTab("teams", {
        initialAnchor: "studio-teams-import",
        canManageForms: false,
        hasLinkedForm: false,
      }),
      [],
    );
  });

  it("loads settings sections strictly based on anchor and form link status", () => {
    assert.deepEqual(
      getInitialSectionsForStudioTab("settings", {
        initialAnchor: null,
        canManageForms: true,
        hasLinkedForm: false,
      }),
      ["forms"],
    );
    assert.deepEqual(
      getInitialSectionsForStudioTab("settings", {
        initialAnchor: null,
        canManageForms: true,
        hasLinkedForm: true,
      }),
      [],
    );
    assert.deepEqual(
      getInitialSectionsForStudioTab("settings", {
        initialAnchor: "studio-audit-log",
        canManageForms: false,
        hasLinkedForm: true,
      }),
      ["audit"],
    );
  });

  it("loads tab-specific sections for ceremony, roles, and infra", () => {
    assert.deepEqual(
      getInitialSectionsForStudioTab("ceremony", {
        canManageForms: true,
        hasLinkedForm: false,
      }),
      ["ceremony"],
    );
    assert.deepEqual(
      getInitialSectionsForStudioTab("roles", {
        canManageForms: true,
        hasLinkedForm: false,
      }),
      ["roles"],
    );
    assert.deepEqual(
      getInitialSectionsForStudioTab("infra", {
        canManageForms: true,
        hasLinkedForm: false,
      }),
      ["infra"],
    );
  });
});

describe("createIdleDomjudgeHealth", () => {
  it("returns a zero-HTTP skipped standby snapshot", () => {
    const snap = createIdleDomjudgeHealth(true, null);
    assert.equal(snap.configured, true);
    assert.equal(snap.ok, false);
    assert.equal(snap.skipped, true);
    assert.equal(snap.pressure, "ok");
    assert.equal(snap.contestLinkStatus, "unlinked");
    assert.deepEqual(snap.judgehosts, []);
  });

  it("preserves linked contest status when a domjudgeContestId is set", () => {
    const snap = createIdleDomjudgeHealth(true, "  contest-1  ");
    assert.equal(snap.contestLinkStatus, "ok");
    assert.equal(snap.skipped, true);
  });
});

describe("computeLoadedSectionsAfterRefresh", () => {
  it("retains only SSR-hydrated sections and evicts stale lazy sections", () => {
    const afterOverviewRefresh = computeLoadedSectionsAfterRefresh(["domjudge"]);
    assert.equal(afterOverviewRefresh.audit, undefined);
    assert.equal(afterOverviewRefresh.forms, undefined);
    assert.equal(afterOverviewRefresh.infra, undefined);
    assert.deepEqual(afterOverviewRefresh, { domjudge: true });

    const afterNativeOverviewRefresh = computeLoadedSectionsAfterRefresh([]);
    assert.deepEqual(afterNativeOverviewRefresh, {});
  });
});
