import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as Y from "yjs";
import {
  clearCollabRoomSnapshot,
  loadCollabRoomSnapshot,
  MAX_STORED_ROOM_BYTES,
  MAX_STORED_ROOMS,
  ROOM_CACHE_TTL_MS,
  saveCollabRoomSnapshot,
  type CollabSnapshotBackend,
  type StoredCollabRoomSnapshot,
} from "./collab-offline-store";

function createMemoryBackend(): CollabSnapshotBackend & { store: Map<string, StoredCollabRoomSnapshot> } {
  const store = new Map<string, StoredCollabRoomSnapshot>();
  return {
    store,
    async get(roomId) {
      return store.get(roomId) ?? null;
    },
    async put(record) {
      store.set(record.roomId, record);
    },
    async delete(roomId) {
      store.delete(roomId);
    },
    async getAllMeta() {
      return Array.from(store.values()).map((r) => ({ roomId: r.roomId, updatedAt: r.updatedAt }));
    },
  };
}

describe("collab-offline-store", () => {
  it("persists a Y.Doc snapshot and merges offline edits back into another Y.Doc", async () => {
    const backend = createMemoryBackend();
    const doc1 = new Y.Doc();
    doc1.getText("code").insert(0, "int main() { return 0; }");

    const ok = await saveCollabRoomSnapshot(
      {
        roomId: "room-abc",
        update: Y.encodeStateAsUpdate(doc1),
        dirty: true,
        role: "editor",
        updatedAt: 100_000,
      },
      backend,
    );
    assert.equal(ok, true);

    const loaded = await loadCollabRoomSnapshot("room-abc", 105_000, backend);
    assert.ok(loaded);
    assert.equal(loaded.dirty, true);
    assert.equal(loaded.role, "editor");

    const doc2 = new Y.Doc();
    Y.applyUpdate(doc2, loaded.update, "local-cache");
    assert.equal(doc2.getText("code").toString(), "int main() { return 0; }");
  });

  it("evicts expired entries on load and prunes oldest rooms beyond MAX_STORED_ROOMS", async () => {
    const backend = createMemoryBackend();
    const payload = new Uint8Array([1, 2, 3]);
    const base = 1_000_000;

    await saveCollabRoomSnapshot({ roomId: "expired", update: payload, dirty: false, updatedAt: base }, backend);
    const expiredResult = await loadCollabRoomSnapshot("expired", base + ROOM_CACHE_TTL_MS + 1, backend);
    assert.equal(expiredResult, null);
    assert.equal(backend.store.has("expired"), false);

    for (let i = 0; i < MAX_STORED_ROOMS + 3; i++) {
      await saveCollabRoomSnapshot(
        { roomId: `r-${i}`, update: payload, dirty: false, updatedAt: base + i * 1000 },
        backend,
      );
    }
    assert.equal(backend.store.size, MAX_STORED_ROOMS);
    assert.equal(backend.store.has("r-0"), false);
    assert.equal(backend.store.has(`r-${MAX_STORED_ROOMS + 2}`), true);

    await clearCollabRoomSnapshot(`r-${MAX_STORED_ROOMS + 2}`, backend);
    assert.equal(backend.store.has(`r-${MAX_STORED_ROOMS + 2}`), false);
  });

  it("rejects oversized updates beyond MAX_STORED_ROOM_BYTES", async () => {
    const backend = createMemoryBackend();
    const huge = new Uint8Array(MAX_STORED_ROOM_BYTES + 1);
    const ok = await saveCollabRoomSnapshot({ roomId: "huge", update: huge, dirty: true }, backend);
    assert.equal(ok, false);
    assert.equal(backend.store.size, 0);
  });
});
