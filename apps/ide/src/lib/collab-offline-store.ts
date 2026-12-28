import type { CollabRole } from "./collab-doc";

// Zero-dependency IndexedDB snapshot store for PXL IDE Live Rooms (/r/[id]).
// Persists encoded Yjs document updates locally so closing or refreshing a Live Room
// while offline does not lose unsynced edits; Yjs merges them automatically on reconnect.

export const COLLAB_IDB_NAME = "pxl-ide-collab-v1";
export const COLLAB_IDB_STORE = "rooms";
export const MAX_STORED_ROOM_BYTES = 512 * 1024;
export const MAX_STORED_ROOMS = 20;
export const ROOM_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export type StoredCollabRoomSnapshot = {
  roomId: string;
  update: Uint8Array;
  updatedAt: number;
  dirty: boolean;
  role?: CollabRole | null;
};

export interface CollabSnapshotBackend {
  get(roomId: string): Promise<StoredCollabRoomSnapshot | null>;
  put(record: StoredCollabRoomSnapshot): Promise<void>;
  delete(roomId: string): Promise<void>;
  getAllMeta(): Promise<Array<{ roomId: string; updatedAt: number }>>;
}

function openCollabDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(COLLAB_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(COLLAB_IDB_STORE)) {
          db.createObjectStore(COLLAB_IDB_STORE, { keyPath: "roomId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
const knownPersistedRooms = new Set<string>();

function getDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = openCollabDb().then((db) => {
      if (!db) {
        dbPromise = null;
        return null;
      }
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        try {
          db.close();
        } catch {}
        dbPromise = null;
      };
      return db;
    });
  }
  return dbPromise;
}

function normalizeRecord(raw: unknown): StoredCollabRoomSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.roomId !== "string" || !r.roomId) return null;
  if (typeof r.updatedAt !== "number" || !Number.isFinite(r.updatedAt)) return null;
  let update: Uint8Array | null = null;
  if (r.update instanceof Uint8Array) {
    update = r.update;
  } else if (r.update instanceof ArrayBuffer) {
    update = new Uint8Array(r.update);
  } else if (ArrayBuffer.isView(r.update)) {
    update = new Uint8Array(r.update.buffer, r.update.byteOffset, r.update.byteLength);
  }
  if (!update || update.byteLength === 0 || update.byteLength > MAX_STORED_ROOM_BYTES) return null;
  const role =
    r.role === "owner" || r.role === "admin" || r.role === "editor" || r.role === "viewer"
      ? r.role
      : null;
  return {
    roomId: r.roomId,
    update,
    updatedAt: r.updatedAt,
    dirty: Boolean(r.dirty),
    role,
  };
}

const idbBackend: CollabSnapshotBackend = {
  async get(roomId) {
    const db = await getDb();
    if (!db) return null;
    return new Promise((resolve) => {
      let done = false;
      const finish = (val: StoredCollabRoomSnapshot | null) => {
        if (done) return;
        done = true;
        resolve(val);
      };
      try {
        const tx = db.transaction(COLLAB_IDB_STORE, "readonly");
        const req = tx.objectStore(COLLAB_IDB_STORE).get(roomId);
        req.onsuccess = () => finish(normalizeRecord(req.result));
        req.onerror = () => finish(null);
        tx.onabort = () => finish(null);
        tx.onerror = () => finish(null);
      } catch {
        finish(null);
      }
    });
  },
  async put(record) {
    const db = await getDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(COLLAB_IDB_STORE, "readwrite");
        tx.objectStore(COLLAB_IDB_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  },
  async delete(roomId) {
    const db = await getDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(COLLAB_IDB_STORE, "readwrite");
        tx.objectStore(COLLAB_IDB_STORE).delete(roomId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  },
  async getAllMeta() {
    const db = await getDb();
    if (!db) return [];
    return new Promise((resolve) => {
      let done = false;
      const out: Array<{ roomId: string; updatedAt: number }> = [];
      const finish = (val: Array<{ roomId: string; updatedAt: number }>) => {
        if (done) return;
        done = true;
        resolve(val);
      };
      try {
        const tx = db.transaction(COLLAB_IDB_STORE, "readonly");
        const req = tx.objectStore(COLLAB_IDB_STORE).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            finish(out);
            return;
          }
          const item = cursor.value as { roomId?: unknown; updatedAt?: unknown } | null;
          if (item && typeof item.roomId === "string" && typeof item.updatedAt === "number") {
            out.push({ roomId: item.roomId, updatedAt: item.updatedAt });
          }
          cursor.continue();
        };
        req.onerror = () => finish(out);
        tx.onabort = () => finish(out);
        tx.onerror = () => finish(out);
      } catch {
        finish([]);
      }
    });
  },
};

export async function loadCollabRoomSnapshot(
  roomId: string,
  nowMs = Date.now(),
  backend: CollabSnapshotBackend = idbBackend,
): Promise<StoredCollabRoomSnapshot | null> {
  if (!roomId) return null;
  try {
    const rec = await backend.get(roomId);
    if (!rec) return null;
    if (nowMs - rec.updatedAt > ROOM_CACHE_TTL_MS) {
      await backend.delete(roomId).catch(() => {});
      knownPersistedRooms.delete(roomId);
      return null;
    }
    return rec;
  } catch {
    return null;
  }
}

export async function saveCollabRoomSnapshot(
  record: {
    roomId: string;
    update: Uint8Array;
    dirty: boolean;
    role?: CollabRole | null;
    updatedAt?: number;
  },
  backend: CollabSnapshotBackend = idbBackend,
): Promise<boolean> {
  if (!record.roomId || record.update.byteLength === 0 || record.update.byteLength > MAX_STORED_ROOM_BYTES) {
    return false;
  }
  const nowMs = record.updatedAt ?? Date.now();
  try {
    await backend.put({
      roomId: record.roomId,
      update: new Uint8Array(record.update),
      updatedAt: nowMs,
      dirty: record.dirty,
      role: record.role ?? null,
    });

    // Only scan/prune when saving a room for the first time in this tab session (or on custom test backends)
    // instead of scanning all stored snapshots on every 400 ms keystroke autosave.
    const shouldPrune = backend !== idbBackend || !knownPersistedRooms.has(record.roomId);
    if (backend === idbBackend) knownPersistedRooms.add(record.roomId);
    if (shouldPrune) {
      const all = await backend.getAllMeta();
      const expired = all.filter((m) => m.roomId !== record.roomId && nowMs - m.updatedAt > ROOM_CACHE_TTL_MS);
      const active = all.filter((m) => m.roomId === record.roomId || nowMs - m.updatedAt <= ROOM_CACHE_TTL_MS);
      const toDelete = new Set<string>(expired.map((m) => m.roomId));
      if (active.length > MAX_STORED_ROOMS) {
        const sorted = [...active].sort((a, b) => b.updatedAt - a.updatedAt);
        for (const extra of sorted.slice(MAX_STORED_ROOMS)) {
          if (extra.roomId !== record.roomId) toDelete.add(extra.roomId);
        }
      }
      for (const id of toDelete) {
        await backend.delete(id).catch(() => {});
        knownPersistedRooms.delete(id);
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function clearCollabRoomSnapshot(
  roomId: string,
  backend: CollabSnapshotBackend = idbBackend,
): Promise<void> {
  if (!roomId) return;
  knownPersistedRooms.delete(roomId);
  try {
    await backend.delete(roomId);
  } catch {
    // ignore storage errors
  }
}
