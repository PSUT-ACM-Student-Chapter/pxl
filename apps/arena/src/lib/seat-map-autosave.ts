import {
  ensureCanvasLab,
  normalizeSeatKey,
  validateLabBlueprints,
  type LabBlueprint,
} from "./icpc-seat-map";

export const SEAT_MAP_AUTOSAVE_PREF_KEY = "pxl:seat-map:autosave:v1";
export const SEAT_MAP_DRAFT_KEY_PREFIX = "pxl:seat-map:draft:v1:";
export const LOCAL_DRAFT_DEBOUNCE_MS = 600;
export const SERVER_AUTOSAVE_DEBOUNCE_MS = 2500;
/** Cap serialized local drafts (~1.5 MB) so large floor plans never exhaust localStorage quota. */
export const MAX_LOCAL_DRAFT_CHARS = 1_500_000;
export const FLOOR_PLAN_UNCHANGED_SENTINEL = "__PXL_UNCHANGED_FLOOR_PLAN__";

export type SeatMapAutosaveScope =
  | { kind: "contest"; slug: string }
  | { kind: "template"; id: string };

export type SeatMapDraftMeta = {
  templateName?: string;
  templateDescription?: string;
};

export type SeatMapDraftRecord = {
  v: 1;
  savedAtMs: number;
  baseFingerprint: string;
  blueprints: LabBlueprint[];
  templateName?: string;
  templateDescription?: string;
};

export type RestoredSeatMapDraft = {
  blueprints: LabBlueprint[];
  templateName?: string;
  templateDescription?: string;
  savedAtMs: number;
  /** True when the server version changed after this local draft was created. */
  serverChangedSinceDraft: boolean;
};

export type SeatMapAutosaveStatus =
  | "idle"
  | "saving"
  | "saved"
  | "autosaved"
  | "invalid"
  | "error";

export function seatMapDraftStorageKey(scope: SeatMapAutosaveScope): string {
  return scope.kind === "template"
    ? `${SEAT_MAP_DRAFT_KEY_PREFIX}template:${scope.id}`
    : `${SEAT_MAP_DRAFT_KEY_PREFIX}contest:${scope.slug}`;
}

export function parseAutosavePref(raw: string | null | undefined): boolean {
  if (raw === "0" || raw === "false") return false;
  return true;
}

export function serializeAutosavePref(enabled: boolean): string {
  return enabled ? "1" : "0";
}

/**
 * Deterministic 64-bit FNV-1a (dual 32-bit lanes) hex fingerprint for snapshot equality checks
 * without storing duplicate full copies of large blueprints in browser storage.
 */
function fnv1aDualHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (val === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonicalJson(val)}`);
  }
  return `{${parts.join(",")}}`;
}

export function fingerprintSeatMapSnapshot(
  blueprints: readonly LabBlueprint[],
  meta?: SeatMapDraftMeta,
): string {
  const payload = meta
    ? {
        blueprints,
        templateName: meta.templateName ?? "",
        templateDescription: meta.templateDescription ?? "",
      }
    : { blueprints };
  return fnv1aDualHex(canonicalJson(payload));
}

function normalizeBlueprintsForFingerprint(blueprints: readonly LabBlueprint[]): LabBlueprint[] {
  const validated = validateLabBlueprints(blueprints);
  const source = validated.ok ? validated.blueprints : blueprints;
  return source.map((lab) => {
    const normalized = ensureCanvasLab(lab);
    return { ...normalized, floorPlanDataUrl: normalized.floorPlanDataUrl ?? null };
  });
}

/**
 * Compute the canonical fingerprint for a saved server snapshot (normalized identically to
 * validated drafts so legacy blueprints omitting optional fields like `floorPlanDataUrl` match).
 * Callers can cache this across edits to avoid rehashing large base64 floor plans every 600ms.
 */
export function computeServerDraftFingerprint(
  savedServerBlueprints: readonly LabBlueprint[],
  savedServerMeta?: SeatMapDraftMeta,
): string {
  return fingerprintSeatMapSnapshot(
    normalizeBlueprintsForFingerprint(savedServerBlueprints),
    savedServerMeta,
  );
}

/**
 * Returns true if any lab name or seat label was renamed, added, or removed between snapshots.
 * Used during background server autosave to skip redundant live-team re-fetches when only
 * geometry, desk dimensions, or visual decorations changed.
 */
export function hasLabOrSeatNameChanges(
  prevBlueprints: readonly LabBlueprint[],
  nextBlueprints: readonly LabBlueprint[],
): boolean {
  if (prevBlueprints.length !== nextBlueprints.length) return true;
  const prevById = new Map(prevBlueprints.map((l) => [l.id, l]));
  for (const nextLab of nextBlueprints) {
    const prevLab = prevById.get(nextLab.id);
    if (!prevLab) return true;
    if (normalizeSeatKey(prevLab.name) !== normalizeSeatKey(nextLab.name)) return true;

    const prevSeats = new Map<string, string>();
    for (const s of prevLab.seats) {
      if (s.kind === "seat") prevSeats.set(s.id, normalizeSeatKey(s.label));
    }
    let nextSeatCount = 0;
    for (const s of nextLab.seats) {
      if (s.kind !== "seat") continue;
      nextSeatCount += 1;
      if (prevSeats.get(s.id) !== normalizeSeatKey(s.label)) return true;
    }
    if (nextSeatCount !== prevSeats.size) return true;
  }
  return false;
}

/**
 * Pack unsaved edits into a compact JSON string for local draft recovery.
 * Unchanged `floorPlanDataUrl` strings matching `savedServerBlueprints` are replaced with a tiny
 * sentinel and rehydrated on restore so localStorage stays lean.
 * Returns `null` if the serialized draft exceeds `MAX_LOCAL_DRAFT_CHARS`.
 */
export function packSeatMapDraft(
  blueprints: readonly LabBlueprint[],
  savedServerBlueprints: readonly LabBlueprint[],
  opts: {
    nowMs: number;
    meta?: SeatMapDraftMeta;
    savedServerMeta?: SeatMapDraftMeta;
    /** Optional precomputed `computeServerDraftFingerprint(savedServerBlueprints, savedServerMeta)`. */
    baseFingerprint?: string;
  },
): { json: string; record: SeatMapDraftRecord } | null {
  const savedFloorPlanByLabId = new Map<string, string | null>();
  for (const lab of savedServerBlueprints) {
    savedFloorPlanByLabId.set(lab.id, lab.floorPlanDataUrl ?? null);
  }

  const compactBlueprints: LabBlueprint[] = blueprints.map((lab) => {
    const savedFp = savedFloorPlanByLabId.get(lab.id);
    if (lab.floorPlanDataUrl && savedFp && lab.floorPlanDataUrl === savedFp) {
      return { ...lab, floorPlanDataUrl: FLOOR_PLAN_UNCHANGED_SENTINEL };
    }
    return lab;
  });

  const baseFingerprint =
    opts.baseFingerprint ??
    computeServerDraftFingerprint(savedServerBlueprints, opts.savedServerMeta);
  const record: SeatMapDraftRecord = {
    v: 1,
    savedAtMs: Math.round(opts.nowMs),
    baseFingerprint,
    blueprints: compactBlueprints,
    ...(opts.meta
      ? {
          templateName: (opts.meta.templateName ?? "").slice(0, 80),
          templateDescription: (opts.meta.templateDescription ?? "").slice(0, 240),
        }
      : {}),
  };

  const json = JSON.stringify(record);
  if (json.length > MAX_LOCAL_DRAFT_CHARS) return null;
  return { json, record };
}

/**
 * Parse, rehydrate, and validate a persisted local draft against the current server snapshot.
 * Returns `null` if the draft is missing, corrupted, fails blueprint validation, or matches
 * the current server snapshot identically.
 */
export function unpackSeatMapDraft(
  raw: string | null | undefined,
  savedServerBlueprints: readonly LabBlueprint[],
  savedServerMeta?: SeatMapDraftMeta,
): RestoredSeatMapDraft | null {
  if (!raw || raw.length > MAX_LOCAL_DRAFT_CHARS) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.v !== 1) return null;
  if (typeof obj.savedAtMs !== "number" || !Number.isFinite(obj.savedAtMs) || obj.savedAtMs <= 0) {
    return null;
  }
  if (typeof obj.baseFingerprint !== "string" || obj.baseFingerprint.length === 0) return null;
  if (!Array.isArray(obj.blueprints)) return null;

  const savedFloorPlanByLabId = new Map<string, string | null>();
  for (const lab of savedServerBlueprints) {
    savedFloorPlanByLabId.set(lab.id, lab.floorPlanDataUrl ?? null);
  }

  const rehydratedRaw = obj.blueprints.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
    const rec = entry as Record<string, unknown>;
    if (rec.floorPlanDataUrl === FLOOR_PLAN_UNCHANGED_SENTINEL) {
      const id = typeof rec.id === "string" ? rec.id : "";
      return {
        ...rec,
        floorPlanDataUrl: savedFloorPlanByLabId.get(id) ?? null,
      };
    }
    return entry;
  });

  const validated = validateLabBlueprints(rehydratedRaw);
  if (!validated.ok) return null;

  const normalizedBlueprints = validated.blueprints.map((lab) => {
    const normalized = ensureCanvasLab(lab);
    return { ...normalized, floorPlanDataUrl: normalized.floorPlanDataUrl ?? null };
  });
  const draftMeta: SeatMapDraftMeta | undefined =
    savedServerMeta !== undefined
      ? {
          templateName:
            typeof obj.templateName === "string"
              ? obj.templateName.slice(0, 80)
              : (savedServerMeta.templateName ?? ""),
          templateDescription:
            typeof obj.templateDescription === "string"
              ? obj.templateDescription.slice(0, 240)
              : (savedServerMeta.templateDescription ?? ""),
        }
      : undefined;

  const currentServerFingerprint = computeServerDraftFingerprint(
    savedServerBlueprints,
    savedServerMeta,
  );
  const draftFingerprint = fingerprintSeatMapSnapshot(normalizedBlueprints, draftMeta);

  if (draftFingerprint === currentServerFingerprint) return null;

  return {
    blueprints: normalizedBlueprints,
    ...(draftMeta ? { templateName: draftMeta.templateName, templateDescription: draftMeta.templateDescription } : {}),
    savedAtMs: obj.savedAtMs,
    serverChangedSinceDraft: obj.baseFingerprint !== currentServerFingerprint,
  };
}

export function formatRelativeDraftAge(savedAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - savedAtMs) / 1000));
  if (diffSec < 45) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.round(diffHours / 24);
  return `${diffDays}d ago`;
}

const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "range",
  "file",
  "color",
  "image",
]);

/**
 * True when focus is inside a text/number input or contentEditable element so server autosave
 * waits until the user finishes typing (preventing mid-keystroke lab/seat rename cascades).
 */
export function isTextInputFocused(activeEl: Element | null): boolean {
  if (!activeEl) return false;
  const tag = activeEl.tagName?.toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const inputType = ((activeEl as HTMLInputElement).type || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return Boolean((activeEl as HTMLElement).isContentEditable);
}
