import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDefaultTemplateBlueprints, ensureCanvasLab, type LabBlueprint } from "./icpc-seat-map";
import {
  computeServerDraftFingerprint,
  fingerprintSeatMapSnapshot,
  FLOOR_PLAN_UNCHANGED_SENTINEL,
  formatRelativeDraftAge,
  hasLabOrSeatNameChanges,
  isTextInputFocused,
  MAX_LOCAL_DRAFT_CHARS,
  packSeatMapDraft,
  parseAutosavePref,
  seatMapDraftStorageKey,
  serializeAutosavePref,
  unpackSeatMapDraft,
} from "./seat-map-autosave";

const SAFE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const SAFE_WEBP_DATA_URL =
  "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

function makeSampleBlueprints(floorPlanDataUrl: string | null = null): LabBlueprint[] {
  return buildDefaultTemplateBlueprints("Lab 301").map((lab) =>
    ensureCanvasLab({
      ...lab,
      floorPlanDataUrl,
    }),
  );
}

describe("seat-map-autosave", () => {
  it("scopes draft storage keys distinctly for contests and templates", () => {
    const contestKey = seatMapDraftStorageKey({ kind: "contest", slug: "psut-2026" });
    const templateKey = seatMapDraftStorageKey({ kind: "template", id: "psut-2026" });
    assert.notEqual(contestKey, templateKey);
    assert.match(contestKey, /contest:psut-2026$/);
    assert.match(templateKey, /template:psut-2026$/);
  });

  it("parses and serializes the autosave preference with ON as default", () => {
    assert.equal(parseAutosavePref(null), true);
    assert.equal(parseAutosavePref(undefined), true);
    assert.equal(parseAutosavePref(""), true);
    assert.equal(parseAutosavePref("1"), true);
    assert.equal(parseAutosavePref("0"), false);
    assert.equal(parseAutosavePref("false"), false);
    assert.equal(serializeAutosavePref(true), "1");
    assert.equal(serializeAutosavePref(false), "0");
  });

  it("detects lab and seat label changes while ignoring geometry and decoration edits", () => {
    const base = makeSampleBlueprints();
    const moved = base.map((lab) => ({
      ...lab,
      canvasWidth: 1600,
      seats: [
        ...lab.seats.map((s, idx) => (idx === 0 ? { ...s, x: (s.x ?? 0) + 40, blocked: true } : s)),
        { id: "desk-1", label: "Bench", kind: "desk" as const, row: 0, col: 0, xPct: 50, yPct: 50, x: 400, y: 400, w: 200, h: 60 },
      ],
    }));
    assert.equal(hasLabOrSeatNameChanges(base, moved), false);

    const renamedLab = base.map((lab) => ({ ...lab, name: "Lab 302" }));
    assert.equal(hasLabOrSeatNameChanges(base, renamedLab), true);

    const renamedSeat = base.map((lab) => ({
      ...lab,
      seats: lab.seats.map((s, idx) => (idx === 0 ? { ...s, label: "301-99" } : s)),
    }));
    assert.equal(hasLabOrSeatNameChanges(base, renamedSeat), true);

    const removedSeat = base.map((lab) => ({
      ...lab,
      seats: lab.seats.slice(1),
    }));
    assert.equal(hasLabOrSeatNameChanges(base, removedSeat), true);

    const addedSeat = base.map((lab) => ({
      ...lab,
      seats: [
        ...lab.seats,
        { id: "seat-extra", label: "301-99", kind: "seat" as const, row: 0, col: 0, xPct: 80, yPct: 80, x: 900, y: 600, w: 100, h: 72 },
      ],
    }));
    assert.equal(hasLabOrSeatNameChanges(base, addedSeat), true);

    const addedLab = [
      ...base,
      ...buildDefaultTemplateBlueprints("Lab 302").map((lab) => ({ ...ensureCanvasLab(lab), id: "lab-302" })),
    ];
    assert.equal(hasLabOrSeatNameChanges(base, addedLab), true);
    assert.equal(hasLabOrSeatNameChanges(addedLab, base), true);
  });

  it("deduplicates unchanged floorPlanDataUrl on pack and rehydrates it on unpack", () => {
    const server = makeSampleBlueprints(SAFE_PNG_DATA_URL);
    const edited = server.map((lab) => ({
      ...lab,
      canvasWidth: 1400,
    }));

    const cachedFp = computeServerDraftFingerprint(server);
    const packed = packSeatMapDraft(edited, server, { nowMs: 1_700_000_000_000, baseFingerprint: cachedFp });
    assert.ok(packed);
    assert.equal(packed.record.baseFingerprint, cachedFp);
    assert.equal(packed.record.blueprints[0].floorPlanDataUrl, FLOOR_PLAN_UNCHANGED_SENTINEL);
    assert.ok(!packed.json.includes(SAFE_PNG_DATA_URL));

    const unpacked = unpackSeatMapDraft(packed.json, server);
    assert.ok(unpacked);
    assert.equal(unpacked.blueprints[0].canvasWidth, 1400);
    assert.equal(unpacked.blueprints[0].floorPlanDataUrl, SAFE_PNG_DATA_URL);
    assert.equal(unpacked.serverChangedSinceDraft, false);
    assert.equal(unpacked.savedAtMs, 1_700_000_000_000);
  });

  it("preserves newly uploaded floor plans and drops sentinel if server removed the floor plan", () => {
    const server = makeSampleBlueprints(SAFE_PNG_DATA_URL);
    const withNewFloorPlan = server.map((lab) => ({
      ...lab,
      floorPlanDataUrl: SAFE_WEBP_DATA_URL,
    }));

    const packedNew = packSeatMapDraft(withNewFloorPlan, server, { nowMs: 1000 });
    assert.ok(packedNew);
    assert.equal(packedNew.record.blueprints[0].floorPlanDataUrl, SAFE_WEBP_DATA_URL);
    const restoredNew = unpackSeatMapDraft(packedNew.json, server);
    assert.ok(restoredNew);
    assert.equal(restoredNew.blueprints[0].floorPlanDataUrl, SAFE_WEBP_DATA_URL);

    // If server later removed the floor plan, sentinel must resolve to null instead of leaking sentinel string
    const edited = server.map((lab) => ({ ...lab, canvasHeight: 900 }));
    const packedUnchanged = packSeatMapDraft(edited, server, { nowMs: 2000 });
    assert.ok(packedUnchanged);
    const serverWithoutFp = makeSampleBlueprints(null);
    const restoredAfterServerChange = unpackSeatMapDraft(packedUnchanged.json, serverWithoutFp);
    assert.ok(restoredAfterServerChange);
    assert.equal(restoredAfterServerChange.blueprints[0].floorPlanDataUrl, null);
    assert.equal(restoredAfterServerChange.serverChangedSinceDraft, true);
  });

  it("ignores drafts that match the current server snapshot and detects template metadata-only edits", () => {
    const server = makeSampleBlueprints();
    const identical = packSeatMapDraft(server, server, { nowMs: 5000 });
    assert.ok(identical);
    assert.equal(unpackSeatMapDraft(identical.json, server), null);

    // Legacy server blueprint omitting floorPlanDataUrl must not trigger phantom recovery banner
    const legacyServer = buildDefaultTemplateBlueprints("Lab 301").map((lab) => {
      const copy = { ...lab } as Record<string, unknown>;
      delete copy.floorPlanDataUrl;
      return copy as unknown as LabBlueprint;
    });
    const identicalLegacy = packSeatMapDraft(legacyServer, legacyServer, { nowMs: 5500 });
    assert.ok(identicalLegacy);
    assert.equal(unpackSeatMapDraft(identicalLegacy.json, legacyServer), null);

    const serverMeta = { templateName: "PSUT Lab 301", templateDescription: "Default" };
    const editedMeta = { templateName: "PSUT Lab 301 (Updated)", templateDescription: "3-chair pods" };
    const metaDraft = packSeatMapDraft(server, server, {
      nowMs: 6000,
      meta: editedMeta,
      savedServerMeta: serverMeta,
    });
    assert.ok(metaDraft);
    const restoredMeta = unpackSeatMapDraft(metaDraft.json, server, serverMeta);
    assert.ok(restoredMeta);
    assert.equal(restoredMeta.templateName, "PSUT Lab 301 (Updated)");
    assert.equal(restoredMeta.templateDescription, "3-chair pods");
    assert.equal(restoredMeta.serverChangedSinceDraft, false);
    assert.notEqual(
      fingerprintSeatMapSnapshot(server, serverMeta),
      fingerprintSeatMapSnapshot(server, editedMeta),
    );
  });

  it("rejects corrupt, wrong-version, unsafe, and oversized draft payloads safely", () => {
    const server = makeSampleBlueprints();
    assert.equal(unpackSeatMapDraft(null, server), null);
    assert.equal(unpackSeatMapDraft("not-json", server), null);
    assert.equal(unpackSeatMapDraft(JSON.stringify({ v: 2, savedAtMs: 1, baseFingerprint: "a", blueprints: server }), server), null);
    assert.equal(unpackSeatMapDraft("x".repeat(MAX_LOCAL_DRAFT_CHARS + 1), server), null);

    // Unsafe SVG floorPlanDataUrl must fail validation
    const unsafeDraft = JSON.stringify({
      v: 1,
      savedAtMs: 1234,
      baseFingerprint: "abc",
      blueprints: server.map((lab) => ({
        ...lab,
        floorPlanDataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      })),
    });
    assert.equal(unpackSeatMapDraft(unsafeDraft, server), null);

    // Oversized draft returns null from packSeatMapDraft instead of throwing
    const huge = server.map((lab) => ({
      ...lab,
      floorPlanDataUrl: `data:image/png;base64,${"A".repeat(MAX_LOCAL_DRAFT_CHARS + 100)}`,
    }));
    assert.equal(packSeatMapDraft(huge, server, { nowMs: 1000 }), null);
    // Extraneous templateName in an untrusted contest draft must not force a false mismatch
    const contestDraftWithExtraMeta = JSON.stringify({
      v: 1,
      savedAtMs: 7000,
      baseFingerprint: computeServerDraftFingerprint(server),
      blueprints: server,
      templateName: "Injected",
    });
    assert.equal(unpackSeatMapDraft(contestDraftWithExtraMeta, server), null);

    // Unnormalized legacy server blueprints should still match baseFingerprint without false serverChangedSinceDraft
    const rawLegacyServer = buildDefaultTemplateBlueprints("Lab 301");
    const editedFromRaw = rawLegacyServer.map((lab) => ({ ...lab, canvasWidth: 1440 }));
    const packedFromRaw = packSeatMapDraft(editedFromRaw, rawLegacyServer, { nowMs: 8000 });
    assert.ok(packedFromRaw);
    const unpackedFromRaw = unpackSeatMapDraft(packedFromRaw.json, rawLegacyServer);
    assert.ok(unpackedFromRaw);
    assert.equal(unpackedFromRaw.serverChangedSinceDraft, false);
  });

  it("formats relative draft age cleanly across seconds, minutes, hours, and days", () => {
    const base = 1_700_000_000_000;
    assert.equal(formatRelativeDraftAge(base, base + 10_000), "just now");
    assert.equal(formatRelativeDraftAge(base + 5_000, base), "just now");
    assert.equal(formatRelativeDraftAge(base, base + 90_000), "2m ago");
    assert.equal(formatRelativeDraftAge(base, base + 2 * 3600_000), "2h ago");
    assert.equal(formatRelativeDraftAge(base, base + 3 * 86400_000), "3d ago");
  });

  it("identifies text-editable elements accurately for autosave focus pausing", () => {
    assert.equal(isTextInputFocused(null), false);
    assert.equal(isTextInputFocused({ tagName: "TEXTAREA" } as unknown as Element), true);
    assert.equal(isTextInputFocused({ tagName: "INPUT", type: "text" } as unknown as Element), true);
    assert.equal(isTextInputFocused({ tagName: "INPUT", type: "number" } as unknown as Element), true);
    assert.equal(isTextInputFocused({ tagName: "INPUT", type: "checkbox" } as unknown as Element), false);
    assert.equal(isTextInputFocused({ tagName: "INPUT", type: "range" } as unknown as Element), false);
    assert.equal(isTextInputFocused({ tagName: "DIV", isContentEditable: true } as unknown as Element), true);
    assert.equal(isTextInputFocused({ tagName: "BUTTON" } as unknown as Element), false);
  });
});
