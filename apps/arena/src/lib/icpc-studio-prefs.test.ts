import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildQuickJumpItems,
  createPresetWorkspacePrefs,
  DEFAULT_STUDIO_WORKSPACE_PREFS,
  filterQuickJumpItems,
  getAvailableStudioStationIds,
  isStudioStationVisible,
  isStudioWidgetVisible,
  matchesStudioPreset,
  parseStudioWorkspacePrefs,
  resolveStudioContextVisibility,
  toggleStudioStation,
  toggleStudioWidget,
} from "./icpc-studio-prefs";

describe("icpc-studio-prefs", () => {
  it("defaults new users to Simple preset with calm Control Room widgets", () => {
    assert.equal(DEFAULT_STUDIO_WORKSPACE_PREFS.preset, "simple");
    assert.equal(DEFAULT_STUDIO_WORKSPACE_PREFS.compactDensity, false);
    assert.equal(matchesStudioPreset(DEFAULT_STUDIO_WORKSPACE_PREFS), true);
    assert.equal(isStudioWidgetVisible(DEFAULT_STUDIO_WORKSPACE_PREFS, "queues"), true);
    assert.equal(isStudioWidgetVisible(DEFAULT_STUDIO_WORKSPACE_PREFS, "health"), true);
    assert.equal(isStudioWidgetVisible(DEFAULT_STUDIO_WORKSPACE_PREFS, "attendance"), true);
    assert.equal(isStudioWidgetVisible(DEFAULT_STUDIO_WORKSPACE_PREFS, "announcements"), true);
    assert.equal(isStudioWidgetVisible(DEFAULT_STUDIO_WORKSPACE_PREFS, "projector"), true);
    assert.equal(isStudioWidgetVisible(DEFAULT_STUDIO_WORKSPACE_PREFS, "workersSummary"), false);
    assert.equal(isStudioWidgetVisible(DEFAULT_STUDIO_WORKSPACE_PREFS, "safeguards"), false);
  });

  it("supports Infra and Compact presets and validates untrusted localStorage payloads safely", () => {
    const infra = createPresetWorkspacePrefs("infra");
    assert.equal(isStudioWidgetVisible(infra, "workersSummary"), true);
    assert.equal(isStudioWidgetVisible(infra, "safeguards"), true);
    assert.equal(matchesStudioPreset(infra), true);

    const compact = createPresetWorkspacePrefs("compact");
    assert.equal(compact.compactDensity, true);
    assert.equal(isStudioWidgetVisible(compact, "projector"), false);
    assert.equal(isStudioWidgetVisible(compact, "queues"), true);
    assert.equal(matchesStudioPreset(compact), true);

    assert.deepEqual(parseStudioWorkspacePrefs(null), DEFAULT_STUDIO_WORKSPACE_PREFS);
    assert.deepEqual(parseStudioWorkspacePrefs("corrupted"), DEFAULT_STUDIO_WORKSPACE_PREFS);
    assert.deepEqual(parseStudioWorkspacePrefs([]), DEFAULT_STUDIO_WORKSPACE_PREFS);

    const sanitized = parseStudioWorkspacePrefs({
      preset: "infra",
      hiddenWidgets: ["projector", "projector", "bogus_widget", 42],
      hiddenStations: ["seat_map", "evil_station"],
      compactDensity: true,
      showLabToolsOverride: true,
    });
    assert.equal(sanitized.preset, "infra");
    assert.deepEqual(sanitized.hiddenWidgets, ["projector"]);
    assert.deepEqual(sanitized.hiddenStations, ["seat_map"]);
    assert.equal(sanitized.compactDensity, true);
    assert.equal(sanitized.showLabToolsOverride, true);
    assert.equal(matchesStudioPreset(sanitized), false);
  });

  it("toggles widgets and stations idempotently", () => {
    let prefs = createPresetWorkspacePrefs("simple");
    prefs = toggleStudioWidget(prefs, "workersSummary");
    assert.equal(isStudioWidgetVisible(prefs, "workersSummary"), true);
    assert.equal(matchesStudioPreset(prefs), false);
    prefs = toggleStudioWidget(prefs, "workersSummary");
    assert.equal(isStudioWidgetVisible(prefs, "workersSummary"), false);
    assert.equal(matchesStudioPreset(prefs), true);

    prefs = toggleStudioStation(prefs, "balloons");
    assert.equal(isStudioStationVisible(prefs, "balloons", true), false);
    prefs = toggleStudioStation(prefs, "balloons");
    assert.equal(isStudioStationVisible(prefs, "balloons", true), true);
  });

  it("computes context-aware defaults hiding onsite lab tools on solo online contests with explicit override", () => {
    const soloOnline = resolveStudioContextVisibility({
      participantMode: "solo",
      hasAssignedLabsOrSeats: false,
      showLabToolsOverride: null,
    });
    assert.equal(soloOnline.isSoloOnlineDefault, true);
    assert.equal(soloOnline.showLabTools, false);

    const soloOverridden = resolveStudioContextVisibility({
      participantMode: "solo",
      hasAssignedLabsOrSeats: false,
      showLabToolsOverride: true,
    });
    assert.equal(soloOverridden.showLabTools, true);

    const soloWithLabSeats = resolveStudioContextVisibility({
      participantMode: "solo",
      hasAssignedLabsOrSeats: true,
      showLabToolsOverride: null,
    });
    assert.equal(soloWithLabSeats.isSoloOnlineDefault, false);
    assert.equal(soloWithLabSeats.showLabTools, true);

    const prefs = createPresetWorkspacePrefs("simple");
    assert.equal(isStudioStationVisible(prefs, "balloons", false), false);
    assert.equal(isStudioStationVisible(prefs, "seat_map", false), false);
    assert.equal(isStudioStationVisible(prefs, "judge", false), true);

    const nativeProdStations = getAvailableStudioStationIds({
      contestModeSessionId: null,
      canOpenDomjudge: true,
      judgeBackend: "native",
      isNonProd: false,
    });
    assert.equal(nativeProdStations.includes("domjudge"), false);
    assert.equal(nativeProdStations.includes("load_test"), false);
    assert.equal(nativeProdStations.includes("contest_mode"), false);
  });

  it("builds capability- and context-gated Quick Jump items and ranks label matches first", () => {
    const restricted = buildQuickJumpItems({
      slug: "solo-2026",
      shortCode: "SOLO26",
      contestStatus: "running",
      effectiveFrozen: false,
      judgeBackend: "native",
      canGlobalManage: false,
      canOpenDomjudge: false,
      showLabTools: false,
      contestModeSessionId: null,
      isNonProd: false,
    });

    assert.equal(restricted.some((i) => i.id === "tab:infra:safeguards"), false);
    assert.equal(restricted.some((i) => i.id === "station:domjudge"), false);
    assert.equal(restricted.some((i) => i.id === "station:balloons"), false);
    assert.equal(restricted.some((i) => i.id === "tab:teams:checkin"), false);
    assert.equal(restricted.some((i) => i.label.includes("Freeze Scoreboard")), true);
    assert.equal(
      restricted.find((i) => i.id === "action:walk_in")?.label,
      "Quick Add Participant",
    );

    const full = buildQuickJumpItems({
      slug: "psut-2026",
      shortCode: "PSUT26",
      contestStatus: "draft",
      effectiveFrozen: false,
      judgeBackend: "shadow",
      canGlobalManage: true,
      canOpenDomjudge: true,
      showLabTools: true,
      contestModeSessionId: "sess-1",
      isNonProd: true,
    });
    assert.equal(full.some((i) => i.id === "tab:infra:safeguards"), true);
    assert.equal(full.some((i) => i.id === "station:domjudge"), true);
    assert.equal(full.some((i) => i.id === "station:balloons"), true);
    assert.equal(full.some((i) => i.id === "station:load_test"), true);
    assert.equal(
      full.find((i) => i.id === "action:walk_in")?.label,
      "Add Walk-In Team & Print",
    );

    const freezeMatches = filterQuickJumpItems(restricted, "freeze");
    assert.ok(freezeMatches.length >= 1);
    assert.equal(freezeMatches[0]?.id, "action:lifecycle");

    const balloonMatches = filterQuickJumpItems(full, "balloon");
    assert.equal(balloonMatches[0]?.id, "station:balloons");

    const workersMatches = filterQuickJumpItems(full, "workers");
    assert.equal(workersMatches[0]?.id, "tab:infra:engine");

    const emptyMatches = filterQuickJumpItems(restricted, "zzzznonexistent");
    assert.equal(emptyMatches.length, 0);
  });
});
