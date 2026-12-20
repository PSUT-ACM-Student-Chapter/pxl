// Bounded in-memory LRU caches and layout helpers for the ICPC statement & PDF viewer.
// Prevents re-fetching or revoking PDF blobs when contestants switch back and forth between problems.

export interface BlobUrlLru {
  get(key: string): string | null;
  set(key: string, url: string): void;
  delete(key: string): void;
  clear(): void;
  size(): number;
}

function normalizeLruLimit(maxEntries: number, fallback: number): number {
  if (!Number.isFinite(maxEntries)) return fallback;
  return Math.max(1, Math.floor(maxEntries));
}

export function createBlobUrlLru(
  maxEntries = 12,
  revoke: (url: string) => void = (u) => {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(u);
    }
  },
): BlobUrlLru {
  const limit = normalizeLruLimit(maxEntries, 12);
  const map = new Map<string, string>();

  return {
    get(key) {
      const val = map.get(key);
      if (val === undefined) return null;
      map.delete(key);
      map.set(key, val);
      return val;
    },
    set(key, url) {
      const prev = map.get(key);
      if (prev !== undefined) {
        map.delete(key);
        if (prev !== url) revoke(prev);
      }
      map.set(key, url);
      while (map.size > limit) {
        const oldest = map.keys().next();
        if (oldest.done) break;
        const oldUrl = map.get(oldest.value);
        map.delete(oldest.value);
        if (oldUrl) revoke(oldUrl);
      }
    },
    delete(key) {
      const prev = map.get(key);
      if (prev === undefined) return;
      map.delete(key);
      revoke(prev);
    },
    clear() {
      for (const url of map.values()) revoke(url);
      map.clear();
    },
    size() {
      return map.size;
    },
  };
}

export interface ValueLru<T> {
  get(key: string): T | null;
  set(key: string, value: T): void;
  clear(): void;
  size(): number;
}

export function createValueLru<T>(maxEntries = 16): ValueLru<T> {
  const limit = normalizeLruLimit(maxEntries, 16);
  const map = new Map<string, T>();
  return {
    get(key) {
      if (!map.has(key)) return null;
      const val = map.get(key) as T;
      map.delete(key);
      map.set(key, val);
      return val;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      while (map.size > limit) {
        const oldest = map.keys().next();
        if (oldest.done) break;
        map.delete(oldest.value);
      }
    },
    clear() {
      map.clear();
    },
    size() {
      return map.size;
    },
  };
}

/**
 * Append browser PDF viewer open parameters so embedded problem PDFs auto-fit
 * the split pane width cleanly without a redundant thumbnails sidebar.
 */
export function buildPdfViewerSrc(
  blobUrl: string,
  opts?: { view?: "FitH" | "Fit"; navpanes?: boolean },
): string {
  const base = blobUrl.split("#")[0] ?? blobUrl;
  const view = opts?.view ?? "FitH";
  const nav = opts?.navpanes ? "1" : "0";
  return `${base}#view=${view}&navpanes=${nav}`;
}

export const PROBLEM_PANE_MIN_WIDTH = 320;
export const PROBLEM_PANE_DEFAULT_WIDTH = 480;
export const PROBLEM_PANE_WIDE_TARGET = 680;

function resolveViewportWidth(viewportWidth?: number): number {
  if (typeof viewportWidth === "number" && Number.isFinite(viewportWidth) && viewportWidth > 0) {
    return viewportWidth;
  }
  if (typeof window !== "undefined" && Number.isFinite(window.innerWidth) && window.innerWidth > 0) {
    return window.innerWidth;
  }
  return 1440;
}

export function clampProblemPaneWidth(width: number, viewportWidth?: number): number {
  const vw = resolveViewportWidth(viewportWidth);
  const maxWidth = Math.max(PROBLEM_PANE_MIN_WIDTH, Math.min(920, Math.round(vw * 0.6)));
  const safeWidth = Number.isFinite(width) ? width : PROBLEM_PANE_DEFAULT_WIDTH;
  return Math.round(Math.min(Math.max(safeWidth, PROBLEM_PANE_MIN_WIDTH), maxWidth));
}

export function nextProblemPanePresetWidth(currentWidth: number, viewportWidth?: number): number {
  const vw = resolveViewportWidth(viewportWidth);
  const wide = clampProblemPaneWidth(
    Math.min(PROBLEM_PANE_WIDE_TARGET, Math.round(vw * 0.5)),
    vw,
  );
  const standard = clampProblemPaneWidth(PROBLEM_PANE_DEFAULT_WIDTH, vw);
  const safeCurrent = Number.isFinite(currentWidth) ? currentWidth : PROBLEM_PANE_DEFAULT_WIDTH;
  return safeCurrent >= wide - 24 ? standard : wide;
}
