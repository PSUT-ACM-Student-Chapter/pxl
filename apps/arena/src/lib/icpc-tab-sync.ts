/**
 * Safe browser-only helpers for same-origin tab poll sharing (`BroadcastChannel`),
 * `sessionStorage` boot snapshots, and bounded `localStorage` statement caching.
 */

export type TabSyncChannel<T> = {
  publish: (payload: T) => void;
  subscribe: (handler: (payload: T) => void) => () => void;
  close: () => void;
};

export function createTabSyncChannel<T>(channelName: string): TabSyncChannel<T> {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return {
      publish: () => {},
      subscribe: () => () => {},
      close: () => {},
    };
  }

  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel(channelName);
  } catch {
    bc = null;
  }

  return {
    publish: (payload: T) => {
      try {
        bc?.postMessage(payload);
      } catch {
        // Ignore closed/unsupported channel errors
      }
    },
    subscribe: (handler: (payload: T) => void) => {
      if (!bc) return () => {};
      const onMsg = (ev: MessageEvent) => {
        if (ev.data !== undefined && ev.data !== null) {
          handler(ev.data as T);
        }
      };
      bc.addEventListener("message", onMsg);
      return () => bc?.removeEventListener("message", onMsg);
    },
    close: () => {
      try {
        bc?.close();
      } catch {}
    },
  };
}

export function readSessionSnapshot<T>(key: string, maxAgeMs: number): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: T };
    if (typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > maxAgeMs) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

export function writeSessionSnapshot<T>(key: string, data: T): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function removeSessionSnapshot(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

/** Fast non-cryptographic FNV-1a 32-bit hex tag for scoping client storage/channel keys without storing raw secrets. */
export function hashClientScope(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const STMT_CACHE_PREFIX = "pxl:icpc:stmt:";
const MAX_STMT_CACHE_ENTRIES = 20;
const MAX_STMT_CACHE_CHARS = 250_000;

export function readLocalStatement<T>(slug: string, problemId: string, version: number): T | null {
  if (typeof window === "undefined") return null;
  try {
    const key = `${STMT_CACHE_PREFIX}${slug}:${problemId}:v${version}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: T };
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

export function writeLocalStatement<T>(slug: string, problemId: string, version: number, data: T): void {
  if (typeof window === "undefined") return;
  try {
    const key = `${STMT_CACHE_PREFIX}${slug}:${problemId}:v${version}`;
    const serialized = JSON.stringify({ savedAt: Date.now(), data });
    if (serialized.length > MAX_STMT_CACHE_CHARS) return;

    // Snapshot all matching keys first so removeItem never shifts indices during iteration.
    const allStmtKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(STMT_CACHE_PREFIX)) allStmtKeys.push(k);
    }

    const problemPrefix = `${STMT_CACHE_PREFIX}${slug}:${problemId}:v`;
    const otherEntries: Array<{ key: string; savedAt: number }> = [];
    for (const k of allStmtKeys) {
      if (k === key) continue;
      if (k.startsWith(problemPrefix)) {
        window.localStorage.removeItem(k);
        continue;
      }
      try {
        const meta = JSON.parse(window.localStorage.getItem(k) ?? "{}") as { savedAt?: number };
        otherEntries.push({ key: k, savedAt: typeof meta.savedAt === "number" ? meta.savedAt : 0 });
      } catch {
        window.localStorage.removeItem(k);
      }
    }

    otherEntries.sort((a, b) => a.savedAt - b.savedAt);
    while (otherEntries.length >= MAX_STMT_CACHE_ENTRIES) {
      const oldest = otherEntries.shift();
      if (oldest) window.localStorage.removeItem(oldest.key);
    }

    try {
      window.localStorage.setItem(key, serialized);
    } catch {
      // On QuotaExceededError, evict half of remaining cached statements and retry once.
      const toDrop = Math.max(1, Math.ceil(otherEntries.length / 2));
      for (let i = 0; i < toDrop && otherEntries.length > 0; i++) {
        const oldest = otherEntries.shift();
        if (oldest) window.localStorage.removeItem(oldest.key);
      }
      window.localStorage.setItem(key, serialized);
    }
  } catch {
    // Ignore storage quota errors
  }
}
