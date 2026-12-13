import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { generateRoomId, generateToken, hashPassword, verifyPassword } from "../../server/crypto.mjs";
import { createRoomHub, MSG_CONTROL, MSG_SYNC } from "../../server/rooms.mjs";
import { createRoomStore } from "../../server/store.mjs";
import {
  addFileToDoc,
  getFileYText,
  readDocFiles,
  removeFileFromDoc,
  setFileRunningInDoc,
  setFileRunResultInDoc,
  updateFileInDoc,
} from "./collab-doc";

class MockSocket extends EventEmitter {
  readyState = 1;
  sent: Uint8Array[] = [];
  closedWith: { code?: number; reason?: string } | null = null;

  send(data: Uint8Array) {
    this.sent.push(data instanceof Uint8Array ? data : new Uint8Array(data));
  }

  close(code?: number, reason?: string) {
    this.readyState = 3;
    this.closedWith = { code, reason };
    this.emit("close");
  }

  sendControl(payload: Record<string, unknown>) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_CONTROL);
    encoding.writeVarString(enc, JSON.stringify(payload));
    this.emit("message", encoding.toUint8Array(enc));
  }

  controlMessages(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const buf of this.sent) {
      const dec = decoding.createDecoder(buf);
      if (decoding.readVarUint(dec) === MSG_CONTROL) {
        out.push(JSON.parse(decoding.readVarString(dec)) as Record<string, unknown>);
      }
    }
    return out;
  }

  requestSync(doc: Y.Doc) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeSyncStep1(enc, doc);
    this.emit("message", encoding.toUint8Array(enc));
  }

  applySyncTo(doc: Y.Doc) {
    this.requestSync(doc);
    for (const buf of this.sent) {
      const dec = decoding.createDecoder(buf);
      if (decoding.readVarUint(dec) === MSG_SYNC) {
        const enc = encoding.createEncoder();
        syncProtocol.readSyncMessage(dec, enc, doc, "remote");
      }
    }
  }
}

const flush = () => new Promise((r) => setTimeout(r, 20));
async function waitFor(cond: () => boolean, timeoutMs = 1500) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) break;
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("collab-doc Yjs helpers", () => {
  it("adds, reads, updates, runs, and removes files cleanly", () => {
    const doc = new Y.Doc();
    addFileToDoc(doc, { id: "a", name: "main", language: "cpp", code: "int main(){}", input: "5\n" });
    addFileToDoc(doc, { id: "b", name: "sol", language: "python", code: "print(1)" });

    let files = readDocFiles(doc);
    assert.equal(files.length, 2);
    assert.equal(files[0].name, "main");
    assert.equal(files[0].code, "int main(){}");
    assert.equal(files[0].input, "5\n");
    assert.equal(files[1].language, "python");

    const yt = getFileYText(doc, "a");
    assert.ok(yt);
    yt.insert(yt.length, "\n// hi");
    assert.equal(readDocFiles(doc)[0].code, "int main(){}\n// hi");

    updateFileInDoc(doc, "a", { name: "dp", expected: "42\n" });
    setFileRunningInDoc(doc, "a", "Ahmad");
    assert.equal(readDocFiles(doc)[0].runningBy, "Ahmad");

    setFileRunResultInDoc(doc, "a", {
      by: "Ahmad",
      at: 1234,
      language: "cpp",
      data: { ok: true, compile: "", runs: [{ verdict: "ok", stdout: "42\n", stderr: "", ms: 12, exitCode: 0, truncated: false }] },
    });
    files = readDocFiles(doc);
    assert.equal(files[0].name, "dp");
    assert.equal(files[0].expected, "42\n");
    assert.equal(files[0].runningBy, null);
    assert.equal(files[0].lastRun?.by, "Ahmad");

    removeFileFromDoc(doc, "a");
    files = readDocFiles(doc);
    assert.equal(files.length, 1);
    assert.equal(files[0].id, "b");
  });

  it("moves files to Room Trash, syncs to peers, restores, purges, and empties", async () => {
    const {
      trashFileInDoc,
      readDocTrash,
      restoreTrashedFileInDoc,
      purgeTrashedFileInDoc,
      emptyDocTrash,
    } = await import("./collab-doc");

    const doc1 = new Y.Doc();
    const doc2 = new Y.Doc();
    const now = 1_750_000_000_000;
    addFileToDoc(doc1, { id: "f1", name: "dp", language: "cpp", code: "// dp", input: "3", expected: "9" });
    addFileToDoc(doc1, { id: "f2", name: "bfs", language: "python", code: "print(1)" });

    const trashed = trashFileInDoc(doc1, "f1", "Ahmad", now);
    assert.ok(trashed);
    assert.equal(trashed.deletedBy, "Ahmad");
    assert.equal(readDocFiles(doc1).length, 1);
    assert.equal(readDocTrash(doc1, now).length, 1);

    // Sync to peer doc2
    Y.applyUpdate(doc2, Y.encodeStateAsUpdate(doc1));
    assert.equal(readDocFiles(doc2).length, 1);
    assert.equal(readDocTrash(doc2, now).length, 1);
    assert.equal(readDocTrash(doc2, now)[0].name, "dp");

    // Restore on peer doc2
    const restoredId = restoreTrashedFileInDoc(doc2, "f1");
    assert.equal(restoredId, "f1");
    assert.equal(readDocFiles(doc2).length, 2);
    assert.equal(readDocTrash(doc2, now).length, 0);

    // Trash both, purge one, empty the rest
    trashFileInDoc(doc2, "f1", "Sara", now + 10);
    trashFileInDoc(doc2, "f2", "Sara", now + 20);
    assert.equal(readDocTrash(doc2, now + 30).length, 2);
    purgeTrashedFileInDoc(doc2, "f1");
    assert.equal(readDocTrash(doc2, now + 30).length, 1);
    emptyDocTrash(doc2);
    assert.equal(readDocTrash(doc2, now + 30).length, 0);
  });
});

describe("crypto helpers", () => {
  it("hashes and verifies passwords with salted scrypt", async () => {
    const hash = await hashPassword("secret-123");
    assert.ok(hash.includes(":"));
    assert.equal(await verifyPassword("secret-123", hash), true);
    assert.equal(await verifyPassword("wrong", hash), false);
    assert.equal(await verifyPassword("secret-123", "malformed"), false);
    assert.match(generateRoomId(), /^[A-Za-z0-9_-]{12}$/);
    assert.ok(generateToken().length >= 32);
  });
});

describe("room hub access control, waiting room, RBAC, and persistence", () => {
  it("enforces password protection and open joining", async () => {
    const store = createRoomStore("");
    await store.init();
    const hub = createRoomHub(store);

    const created = await hub.createRoom({
      title: "Team Practice",
      ownerName: "Host",
      joinMode: "open",
      defaultRole: "editor",
      password: "psut",
      files: [{ id: "f1", name: "A", language: "cpp", code: "// A", input: "", expected: "" }],
    });

    const info = await hub.getRoomPublicInfo(created.id);
    assert.equal(info?.title, "Team Practice");
    assert.equal(info?.hasPassword, true);

    const guest = new MockSocket();
    hub.handleConnection(guest, created.id, "1.2.3.4");
    const guestToken = generateToken();

    // Missing password -> auth_required
    guest.sendControl({ type: "join", token: guestToken, name: "Sara" });
    await waitFor(() => guest.controlMessages().length >= 1);
    assert.equal(guest.controlMessages().at(-1)?.type, "auth_required");
    assert.equal(guest.controlMessages().at(-1)?.wrongPassword, false);

    // Wrong password -> auth_required with wrongPassword: true
    guest.sendControl({ type: "join", token: guestToken, name: "Sara", password: "nope" });
    await waitFor(() => guest.controlMessages().length >= 2);
    assert.equal(guest.controlMessages().at(-1)?.wrongPassword, true);

    // Correct password -> admitted with editor role + synced files
    guest.sendControl({ type: "join", token: guestToken, name: "Sara", password: "psut" });
    await waitFor(() => guest.controlMessages().some((m) => m.type === "welcome"));
    const welcome = guest.controlMessages().find((m) => m.type === "welcome");
    assert.equal(welcome?.role, "editor");

    const clientDoc = new Y.Doc();
    guest.applySyncTo(clientDoc);
    assert.equal(readDocFiles(clientDoc)[0]?.code, "// A");

    await hub.shutdown();
  });

  it("handles approval waiting room, viewer write-blocking, role changes, and persistence", async () => {
    const store = createRoomStore("");
    await store.init();
    const hub = createRoomHub(store);

    const created = await hub.createRoom({
      title: "Lecture",
      ownerName: "Trainer",
      joinMode: "approval",
      defaultRole: "viewer",
    });

    // Owner connects
    const owner = new MockSocket();
    hub.handleConnection(owner, created.id, "10.0.0.1");
    owner.sendControl({ type: "join", token: created.ownerToken, name: "Trainer" });
    await flush();
    assert.equal(owner.controlMessages().find((m) => m.type === "welcome")?.role, "owner");

    // Student requests to join -> pending
    const student = new MockSocket();
    const studentToken = generateToken();
    hub.handleConnection(student, created.id, "10.0.0.2");
    student.sendControl({ type: "join", token: studentToken, name: "Omar" });
    await flush();
    assert.equal(student.controlMessages().at(-1)?.type, "pending");

    const pendingMsg = owner.controlMessages().filter((m) => m.type === "pending_list").at(-1);
    const pendingList = (pendingMsg?.pending as { tokenHash: string; name: string }[]) ?? [];
    assert.equal(pendingList.length, 1);
    assert.equal(pendingList[0].name, "Omar");

    // Owner approves Omar as viewer
    owner.sendControl({ type: "approve", tokenHash: pendingList[0].tokenHash, role: "viewer" });
    await flush();
    assert.equal(student.controlMessages().find((m) => m.type === "welcome")?.role, "viewer");

    // Viewer tries to push a Yjs document edit -> server MUST drop it
    const viewerDoc = new Y.Doc();
    student.applySyncTo(viewerDoc);
    const yt = getFileYText(viewerDoc, "main");
    assert.ok(yt);
    const before = yt.toString();

    viewerDoc.on("update", (u) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, u);
      student.emit("message", encoding.toUint8Array(enc));
    });
    yt.insert(0, "// HACKED\n");
    await flush();

    // Owner edits the doc -> server applies it and persists on shutdown
    const ownerDoc = new Y.Doc();
    owner.applySyncTo(ownerDoc);
    ownerDoc.on("update", (u) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, u);
      owner.emit("message", encoding.toUint8Array(enc));
    });
    const ownerYt = getFileYText(ownerDoc, "main");
    assert.ok(ownerYt);
    assert.equal(ownerYt.toString(), before); // Viewer edit was blocked!
    ownerYt.insert(0, "// TRAINER EDIT\n");
    await flush();

    // Owner promotes Omar to admin, then kicks Omar
    owner.sendControl({ type: "set_role", tokenHash: pendingList[0].tokenHash, role: "admin" });
    await flush();
    assert.equal(student.controlMessages().filter((m) => m.type === "role_changed").at(-1)?.role, "admin");

    owner.sendControl({ type: "kick", tokenHash: pendingList[0].tokenHash });
    await flush();
    assert.equal(student.controlMessages().at(-1)?.type, "kicked");
    assert.equal(student.closedWith?.code, 4003);

    // Shutdown flushes to store; reloading from a fresh hub restores trainer's edit
    await hub.shutdown();

    const hub2 = createRoomHub(store);
    const owner2 = new MockSocket();
    hub2.handleConnection(owner2, created.id, "10.0.0.1");
    owner2.sendControl({ type: "join", token: created.ownerToken, name: "Trainer" });
    await flush();
    const reloadedDoc = new Y.Doc();
    owner2.applySyncTo(reloadedDoc);
    assert.ok(readDocFiles(reloadedDoc)[0].code.startsWith("// TRAINER EDIT\n"));

    await hub2.shutdown();
    await store.close();
  });

  it("supports live rename_self and owner-only close/delete workspace", async () => {
    const store = createRoomStore("");
    await store.init();
    const hub = createRoomHub(store);

    const created = await hub.createRoom({ title: "Temp Room", ownerName: "Host", joinMode: "open", defaultRole: "editor" });

    const owner = new MockSocket();
    hub.handleConnection(owner, created.id, "10.0.0.1");
    owner.sendControl({ type: "join", token: created.ownerToken, name: "Host" });
    await flush();

    const guest = new MockSocket();
    hub.handleConnection(guest, created.id, "10.0.0.2");
    guest.sendControl({ type: "join", token: generateToken(), name: "Guest" });
    await flush();

    // Guest renames themselves
    guest.sendControl({ type: "rename_self", name: "Lina" });
    await flush();
    const latestMembers = (owner.controlMessages().filter((m) => m.type === "members").at(-1)?.members as { name: string }[]) ?? [];
    assert.ok(latestMembers.some((m) => m.name === "Lina"));

    // Guest cannot delete room
    guest.sendControl({ type: "delete_room" });
    await flush();
    assert.ok(await hub.getRoomPublicInfo(created.id));

    // Owner closes & deletes room -> both get room_closed + 4010 and room is gone
    owner.sendControl({ type: "delete_room" });
    await flush();
    assert.equal(owner.controlMessages().at(-1)?.type, "room_closed");
    assert.equal(guest.controlMessages().at(-1)?.type, "room_closed");
    assert.equal(guest.closedWith?.code, 4010);
    assert.equal(await hub.getRoomPublicInfo(created.id), null);

    await hub.shutdown();
    await store.close();
  });
});
