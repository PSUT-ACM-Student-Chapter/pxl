// Client-side Contest Mode state, Arena identity handoff, and rock-solid
// copy/paste + cross-tab PXL IDE paste classification.
// Shared wire types & restriction helpers live in `@pxl/ide-protocol/contest`.

export {
  DEFAULT_IDE_CONTEST_RESTRICTIONS,
  IDE_CONTEST_EVENT_TYPES,
  mergeIdeRestrictions,
  NO_IDE_RESTRICTIONS,
  normalizeIdeRestrictions,
  type ActiveContestSession,
  type ArenaUser,
  type ContestEventPayload,
  type ContestEventsBatchRequest,
  type ContestEventsBatchResponse,
  type ContestPollResult,
  type ContestSnapshotPayload,
  type IdeContestEventMeta,
  type IdeContestEventType,
  type IdeContestRestrictions,
  type IdeContestScope,
  type IdePolicyFeatureWire,
  type IdePolicyWirePayload,
  type IdeSnapshotReason,
} from "@pxl/ide-protocol/contest";

export const ARENA_TOKEN_KEY = "pxl-ide:arena-token";
export const CLIENT_INSTANCE_KEY = "pxl-ide:client-instance";
export const CROSS_TAB_COPY_KEY = "pxl-ide:last-copy";

/** Derive the Arena origin from NEXT_PUBLIC_RUN_URL (default https://arena.psutacm.com). */
export function arenaOriginFromRunUrl(runUrl: string): string {
  try {
    return new URL(runUrl).origin;
  } catch {
    return "https://arena.psutacm.com";
  }
}

/** Build the Arena -> IDE sign-in launch URL, preserving return_to when provided. */
export function arenaLaunchUrl(arenaOrigin: string, returnTo?: string | null): string {
  const base = `${arenaOrigin.replace(/\/+$/, "")}/api/ide/launch`;
  if (!returnTo) return base;
  try {
    const parsed = new URL(returnTo);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return base;
    return `${base}?return_to=${encodeURIComponent(parsed.origin)}`;
  } catch {
    return base;
  }
}

/** Parse `#arena-auth=<token>&contest=<code?>` from location.hash if present. */
export function parseArenaAuthHash(hash: string): { token: string; joinCode?: string } | null {
  const clean = hash.replace(/^#/, "");
  if (!clean.includes("arena-auth=")) return null;
  const params = new URLSearchParams(clean);
  const token = params.get("arena-auth")?.trim();
  if (!token) return null;
  const joinCode = params.get("contest")?.trim().toUpperCase() || undefined;
  return { token, joinCode };
}

/** Fast deterministic FNV-1a 32-bit hash of normalized clipboard text. */
export function hashClipboardText(text: string): string {
  const norm = text.replace(/\r\n/g, "\n").trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}:${norm.length}`;
}

export type CrossTabCopyRecord = {
  hash: string;
  tabId: string;
  at: number;
};

const CROSS_TAB_TTL_MS = 10 * 60_000;

/**
 * Pure paste classifier:
 * 1. If the text hash was copied in THIS tab (`ownHashes`), it's `"internal_paste"`.
 * 2. Else if it matches a copy made in ANOTHER PXL IDE tab within 10 min, it's `"cross_tab_ide_paste"`.
 * 3. Else it's `"external_paste"` (from outside PXL IDE: browser, AI, another editor, etc.).
 */
export function classifyPasteSource(
  text: string,
  opts: {
    tabId: string;
    ownHashes: ReadonlySet<string>;
    crossTabRecords: readonly CrossTabCopyRecord[];
    now: number;
  },
): "internal_paste" | "cross_tab_ide_paste" | "external_paste" {
  const h = hashClipboardText(text);
  if (opts.ownHashes.has(h)) return "internal_paste";
  const fromOtherTab = opts.crossTabRecords.some(
    (r) => r.hash === h && r.tabId !== opts.tabId && opts.now - r.at <= CROSS_TAB_TTL_MS,
  );
  if (fromOtherTab) return "cross_tab_ide_paste";
  return "external_paste";
}

/** Cryptographically random 12-char lowercase hex identifier (48 bits). */
export function randomId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function getOrCreateClientInstanceId(): string {
  try {
    let id = localStorage.getItem(CLIENT_INSTANCE_KEY);
    if (!id) {
      id = `ide-${randomId()}${Date.now().toString(36)}`;
      localStorage.setItem(CLIENT_INSTANCE_KEY, id);
    }
    return id;
  } catch {
    return `ephemeral-${randomId()}`;
  }
}

export function readCrossTabCopyRecords(): CrossTabCopyRecord[] {
  try {
    const raw = localStorage.getItem(CROSS_TAB_COPY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (r): r is CrossTabCopyRecord =>
        Boolean(r) &&
        typeof (r as CrossTabCopyRecord).hash === "string" &&
        typeof (r as CrossTabCopyRecord).tabId === "string" &&
        typeof (r as CrossTabCopyRecord).at === "number" &&
        now - (r as CrossTabCopyRecord).at <= CROSS_TAB_TTL_MS,
    );
  } catch {
    return [];
  }
}

export function recordCrossTabCopy(hash: string, tabId: string) {
  try {
    const existing = readCrossTabCopyRecords().filter((r) => !(r.hash === hash && r.tabId === tabId));
    const next = [{ hash, tabId, at: Date.now() }, ...existing].slice(0, 20);
    localStorage.setItem(CROSS_TAB_COPY_KEY, JSON.stringify(next));
  } catch {}
}

export function formatRemaining(endsAtIso: string, nowMs: number): string {
  const diff = Math.max(0, Math.floor((Date.parse(endsAtIso) - nowMs) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}
