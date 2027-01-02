import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { generateRoomId, generateToken, hashPassword, hashToken, verifyPassword } from "./crypto.mjs";

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_CONTROL = 2;

const MAX_FILES = 30;
const MAX_CODE_CHARS = 100_000;
const MAX_ROOM_BYTES = 512 * 1024;
const MAX_FRAME_BYTES = 128 * 1024;
const MAX_CLIENTS_PER_ROOM = 50;
const MAX_PENDING_PER_ROOM = 30;
const MAX_ACTIVE_ROOMS = (() => {
  const n = Number.parseInt(process.env.IDE_MAX_ACTIVE_ROOMS ?? "", 10);
  return Number.isFinite(n) && n >= 20 && n <= 5_000 ? n : 500;
})();
const MAX_PERSISTED_MEMBERS = 100;
const SAVE_DEBOUNCE_MS = 2500;
const IDLE_EVICT_MS = 60_000;
const HANDSHAKE_TIMEOUT_MS = 15_000;
const HEARTBEAT_MS = 30_000;
const PW_WINDOW_MS = 30_000;
const PW_MAX_ATTEMPTS = 6;
const VALID_LANGUAGES = new Set(["cpp", "java", "python"]);
const VALID_JOIN_MODES = new Set(["open", "approval"]);
const VALID_DEFAULT_ROLES = new Set(["editor", "viewer"]);
const VALID_ASSIGNABLE_ROLES = new Set(["admin", "editor", "viewer"]);

const DEFAULT_CPP = `#include <iostream>
using namespace std;

int main() {
    cout << "Hello, PXL!\\n";
    return 0;
}
`;

const USER_COLORS = [
  "#e11d48",
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#0891b2",
  "#c026d3",
  "#ea580c",
];

function pickColor(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return USER_COLORS[Math.abs(h) % USER_COLORS.length];
}

function sanitizeText(raw, maxLen, fallback) {
  if (typeof raw !== "string") return fallback;
  const clean = raw.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
  return clean || fallback;
}

function sanitizeArena(raw) {
  if (!raw || typeof raw !== "object") return null;
  const handle = typeof raw.handle === "string" && /^[A-Za-z0-9_.-]{1,32}$/.test(raw.handle.trim()) ? raw.handle.trim() : null;
  const kind = typeof raw.kind === "string" ? sanitizeText(raw.kind, 24, "") || null : null;
  let profileUrl = null;
  if (typeof raw.profileUrl === "string") {
    try {
      const u = new URL(raw.profileUrl);
      const okProto = u.protocol === "https:" || (process.env.NODE_ENV !== "production" && u.protocol === "http:");
      const okOrigin =
        u.origin === "https://arena.psutacm.com" ||
        u.origin === "https://dev.arena.psutacm.com" ||
        (process.env.NODE_ENV !== "production" && u.hostname === "localhost");
      if (okProto && okOrigin && u.pathname.startsWith("/u/")) profileUrl = u.toString();
    } catch {}
  }
  if (!handle && !kind) return null;
  return { handle, kind, profileUrl };
}

export function isValidRoomId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{8,32}$/.test(id);
}

function encodeControl(payload) {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_CONTROL);
  encoding.writeVarString(enc, JSON.stringify(payload));
  return encoding.toUint8Array(enc);
}

function sendRaw(ws, data) {
  if (ws.readyState === 1) {
    try {
      ws.send(data);
    } catch {
      // Socket closed mid-send; close handler cleans up.
    }
  }
}

function sendControl(ws, payload) {
  sendRaw(ws, encodeControl(payload));
}

function seedDoc(doc, rawFiles) {
  const list = Array.isArray(rawFiles) && rawFiles.length > 0 ? rawFiles.slice(0, MAX_FILES) : [];
  doc.transact(() => {
    const order = doc.getArray("fileOrder");
    const map = doc.getMap("files");
    const seen = new Set();

    const insert = (f) => {
      const candidate = typeof f.id === "string" ? f.id.trim().slice(0, 32) : "";
      const id = candidate && !seen.has(candidate) ? candidate : `f_${seen.size + 1}`;
      seen.add(id);
      const lang = VALID_LANGUAGES.has(f.language) ? f.language : "cpp";
      const ym = new Y.Map();
      ym.set("id", id);
      ym.set("name", sanitizeText(f.name, 40, "main"));
      ym.set("language", lang);
      const yCode = new Y.Text();
      if (typeof f.code === "string" && f.code.length > 0) {
        yCode.insert(0, f.code.slice(0, MAX_CODE_CHARS));
      }
      ym.set("code", yCode);
      ym.set("input", typeof f.input === "string" ? f.input.slice(0, MAX_CODE_CHARS) : "");
      ym.set("expected", typeof f.expected === "string" ? f.expected.slice(0, MAX_CODE_CHARS) : "");
      ym.set("lastRun", null);
      ym.set("runningBy", null);
      map.set(id, ym);
      order.push([id]);
    };

    for (const f of list) {
      if (f && typeof f === "object") insert(f);
    }
    if (seen.size === 0) {
      insert({ id: "main", name: "main", language: "cpp", code: DEFAULT_CPP, input: "", expected: "" });
    }
  });
}

function publicRoomInfo(room) {
  return {
    id: room.id,
    title: room.meta.title,
    hasPassword: Boolean(room.meta.password_hash),
    joinMode: room.meta.join_mode,
    defaultRole: room.meta.default_role,
    onlineCount: room.clients.size,
  };
}

function serializeMembers(room, includeTokenHash) {
  const onlineByHash = new Map();
  for (const c of room.clients) {
    onlineByHash.set(c.tokenHash, { color: c.color, name: c.name, arena: c.arena ?? null });
  }
  const list = [];
  for (const [tokenHash, m] of Object.entries(room.meta.members)) {
    const live = onlineByHash.get(tokenHash);
    list.push({
      id: tokenHash.slice(0, 16),
      ...(includeTokenHash ? { tokenHash } : {}),
      name: live?.name ?? m.name,
      role: m.role,
      online: Boolean(live),
      color: live?.color ?? pickColor(tokenHash),
      arena: live?.arena ?? m.arena ?? null,
    });
  }
  const rank = { owner: 0, admin: 1, editor: 2, viewer: 3 };
  list.sort((a, b) => Number(b.online) - Number(a.online) || (rank[a.role] ?? 9) - (rank[b.role] ?? 9) || a.name.localeCompare(b.name));
  return list;
}

function serializePending(room) {
  const out = [];
  for (const p of room.pending.values()) {
    out.push({ tokenHash: p.tokenHash, name: p.name, color: p.color, requestedAt: p.requestedAt, arena: p.arena ?? null });
  }
  return out;
}

function pruneOfflineMembers(room) {
  const entries = Object.entries(room.meta.members);
  if (entries.length <= MAX_PERSISTED_MEMBERS) return;
  const onlineHashes = new Set();
  for (const c of room.clients) onlineHashes.add(c.tokenHash);
  let excess = entries.length - MAX_PERSISTED_MEMBERS;
  for (const [hash, m] of entries) {
    if (excess <= 0) break;
    if (m.role === "owner" || m.role === "admin" || onlineHashes.has(hash)) continue;
    delete room.meta.members[hash];
    excess--;
  }
}

const DEFAULT_COLLAB_GATE = {
  access: "full",
  mode: "enabled",
  visible: true,
  canWrite: true,
  readOnly: false,
  message: null,
};

export function createRoomHub(store, opts = {}) {
  const getCollabPolicy = typeof opts.getCollabPolicy === "function" ? opts.getCollabPolicy : () => DEFAULT_COLLAB_GATE;
  const collabGate = () => getCollabPolicy() || DEFAULT_COLLAB_GATE;
  /** @type {Map<string, any>} */
  const rooms = new Map();
  /** @type {Map<string, Promise<any>>} */
  const loading = new Map();
  /** @type {Set<string>} */
  const deleting = new Set();
  /** @type {Map<string, { count: number; resetAt: number }>} */
  const pwAttempts = new Map();

  // Periodic WebSocket ping/pong liveness & live policy sweep.
  const heartbeat = setInterval(() => {
    const gate = collabGate();
    if (!gate.visible) {
      const pausedMsg = encodeControl({
        type: "error",
        code: "policy_disabled",
        message: gate.message || "Live rooms are temporarily paused.",
      });
      for (const room of rooms.values()) {
        for (const c of Array.from(room.clients)) {
          sendRaw(c.ws, pausedMsg);
          try {
            c.ws.close(4403, "policy_disabled");
          } catch {}
        }
        for (const p of Array.from(room.pending.values())) {
          sendRaw(p.ws, pausedMsg);
          try {
            p.ws.close(4403, "policy_disabled");
          } catch {}
        }
      }
      return;
    }
    for (const room of rooms.values()) {
      for (const c of Array.from(room.clients)) {
        if (!c.alive) {
          c.ws.terminate?.();
          continue;
        }
        c.alive = false;
        try {
          c.ws.ping?.();
        } catch {}
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  function checkPwRateLimit(key) {
    const now = Date.now();
    if (pwAttempts.size > 1000) {
      for (const [k, v] of pwAttempts) {
        if (now > v.resetAt) pwAttempts.delete(k);
      }
    }
    const rec = pwAttempts.get(key);
    if (!rec || now > rec.resetAt) {
      pwAttempts.set(key, { count: 1, resetAt: now + PW_WINDOW_MS });
      return true;
    }
    if (rec.count >= PW_MAX_ATTEMPTS) return false;
    rec.count++;
    return true;
  }

  function scheduleSave(room) {
    if (room.deleted) return;
    room.dirty = true;
    if (room.saveTimer) return;
    room.saveTimer = setTimeout(() => {
      room.saveTimer = null;
      void flushRoom(room);
    }, SAVE_DEBOUNCE_MS);
  }

  async function flushRoom(room) {
    if (room.deleted || !room.dirty) return;
    room.dirty = false;
    const state = Y.encodeStateAsUpdate(room.doc);
    room.lastEncodedBytes = state.byteLength;
    if (state.byteLength > MAX_ROOM_BYTES) {
      console.warn(`[collab] skipping persist for oversized room ${room.id} (${state.byteLength} bytes)`);
      return;
    }
    try {
      if (!room.deleted) await store.saveRoomState(room.id, state);
    } catch (err) {
      if (!room.deleted) room.dirty = true;
      console.error(`[collab] failed to save room ${room.id}:`, err);
    }
  }

  async function persistMeta(room) {
    if (room.deleted) return;
    pruneOfflineMembers(room);
    try {
      if (!room.deleted) await store.saveRoomMeta(room.id, room.meta);
    } catch (err) {
      console.error(`[collab] failed to save meta for room ${room.id}:`, err);
    }
  }

  function scheduleIdleEvict(room) {
    if (room.deleted) return;
    if (room.idleTimer) clearTimeout(room.idleTimer);
    if (room.clients.size > 0 || room.pending.size > 0) return;
    room.idleTimer = setTimeout(async () => {
      room.idleTimer = null;
      if (room.deleted || room.clients.size > 0 || room.pending.size > 0) return;
      if (room.saveTimer) {
        clearTimeout(room.saveTimer);
        room.saveTimer = null;
      }
      await flushRoom(room);
      // Re-check after async flush in case someone joined while Postgres was saving.
      if (room.deleted || room.clients.size > 0 || room.pending.size > 0) return;
      room.awareness.destroy();
      room.doc.destroy();
      rooms.delete(room.id);
    }, IDLE_EVICT_MS);
  }

  function hydrateRoom(row) {
    const doc = new Y.Doc();
    if (row.state && row.state.byteLength > 0) {
      Y.applyUpdate(doc, row.state);
    }
    const awareness = new awarenessProtocol.Awareness(doc);
    const room = {
      id: row.id,
      doc,
      awareness,
      meta: {
        title: row.title,
        owner_token_hash: row.owner_token_hash,
        password_hash: row.password_hash,
        join_mode: row.join_mode,
        default_role: row.default_role,
        members: row.members && typeof row.members === "object" ? { ...row.members } : {},
      },
      clients: new Set(),
      pending: new Map(),
      dirty: false,
      deleted: false,
      lastEncodedBytes: row.state?.byteLength ?? 0,
      saveTimer: null,
      idleTimer: null,
    };

    doc.on("update", (update, origin) => {
      if (room.deleted) return;
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      const msg = encoding.toUint8Array(enc);
      for (const c of room.clients) {
        if (c !== origin) sendRaw(c.ws, msg);
      }
      scheduleSave(room);
    });

    awareness.on("update", ({ added, updated, removed }, origin) => {
      if (room.deleted) return;
      const changed = added.concat(updated, removed);
      if (!changed.length) return;
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
      const msg = encoding.toUint8Array(enc);
      for (const c of room.clients) {
        if (c !== origin) sendRaw(c.ws, msg);
      }
    });

    return room;
  }

  async function getOrLoadRoom(id) {
    if (!isValidRoomId(id) || deleting.has(id)) return null;
    if (rooms.has(id)) return rooms.get(id);
    if (loading.has(id)) return loading.get(id);
    if (rooms.size >= MAX_ACTIVE_ROOMS) {
      for (const [candidateId, candidate] of rooms) {
        if (
          candidate.clients.size === 0 &&
          candidate.pending.size === 0 &&
          !candidate.dirty &&
          !candidate.saveTimer
        ) {
          if (candidate.idleTimer) clearTimeout(candidate.idleTimer);
          rooms.delete(candidateId);
          candidate.awareness.destroy();
          candidate.doc.destroy();
          if (rooms.size < MAX_ACTIVE_ROOMS) break;
        }
      }
      if (rooms.size >= MAX_ACTIVE_ROOMS) return null;
    }
    const p = (async () => {
      try {
        const row = await store.getRoom(id);
        if (!row || deleting.has(id)) return null;
        const room = hydrateRoom(row);
        rooms.set(id, room);
        return room;
      } finally {
        loading.delete(id);
      }
    })();
    loading.set(id, p);
    return p;
  }

  function broadcastMembers(room) {
    if (room.deleted) return;
    const staffMsg = encodeControl({ type: "members", members: serializeMembers(room, true) });
    const publicMsg = encodeControl({ type: "members", members: serializeMembers(room, false) });
    for (const c of room.clients) {
      sendRaw(c.ws, c.role === "owner" || c.role === "admin" ? staffMsg : publicMsg);
    }
  }

  function broadcastPending(room) {
    if (room.deleted) return;
    const pending = serializePending(room);
    const msg = encodeControl({ type: "pending_list", pending });
    for (const c of room.clients) {
      if (c.role === "owner" || c.role === "admin") sendRaw(c.ws, msg);
    }
  }

  function admitClient(room, client) {
    if (room.deleted || client.closed || client.ws.readyState !== 1) return;
    if (room.idleTimer) {
      clearTimeout(room.idleTimer);
      room.idleTimer = null;
    }
    if (client.handshakeTimer) {
      clearTimeout(client.handshakeTimer);
      client.handshakeTimer = null;
    }
    client.admitted = true;
    room.clients.add(client);

    const isStaffRole = client.role === "owner" || client.role === "admin";
    sendControl(client.ws, {
      type: "welcome",
      role: client.role,
      tokenHash: client.tokenHash,
      color: client.color,
      room: publicRoomInfo(room),
      members: serializeMembers(room, isStaffRole),
      pending: isStaffRole ? serializePending(room) : [],
    });

    // Send Yjs Sync Step 1 (client's SyncStep1 on welcome triggers SyncStep2 — no duplicate doc push).
    const syncEnc = encoding.createEncoder();
    encoding.writeVarUint(syncEnc, MSG_SYNC);
    syncProtocol.writeSyncStep1(syncEnc, room.doc);
    sendRaw(client.ws, encoding.toUint8Array(syncEnc));

    // Send existing awareness states
    const states = room.awareness.getStates();
    if (states.size > 0) {
      const awEnc = encoding.createEncoder();
      encoding.writeVarUint(awEnc, MSG_AWARENESS);
      encoding.writeVarUint8Array(awEnc, awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(states.keys())));
      sendRaw(client.ws, encoding.toUint8Array(awEnc));
    }

    broadcastMembers(room);
  }

  /** HTTP POST /api/rooms */
  async function createRoom(body = {}) {
    const id = generateRoomId();
    const ownerToken = generateToken();
    const ownerTokenHash = hashToken(ownerToken);
    const ownerName = sanitizeText(body.ownerName, 32, "Owner");
    const title = sanitizeText(body.title, 60, "Shared Workspace");
    const joinMode = VALID_JOIN_MODES.has(body.joinMode) ? body.joinMode : "open";
    const defaultRole = VALID_DEFAULT_ROLES.has(body.defaultRole) ? body.defaultRole : "editor";
    const password = typeof body.password === "string" && body.password.trim() ? body.password.trim().slice(0, 128) : "";
    const passwordHash = password ? await hashPassword(password) : null;

    const doc = new Y.Doc();
    seedDoc(doc, body.files);
    const state = Y.encodeStateAsUpdate(doc);
    doc.destroy();

    if (state.byteLength > MAX_ROOM_BYTES) {
      const err = new Error("Workspace is too large to share (max 512 KB).");
      err.status = 413;
      throw err;
    }

    const ownerArena = sanitizeArena(body.ownerArena);
    const members = {
      [ownerTokenHash]: { name: ownerName, role: "owner", ...(ownerArena ? { arena: ownerArena } : {}) },
    };

    await store.createRoom({
      id,
      title,
      owner_token_hash: ownerTokenHash,
      password_hash: passwordHash,
      join_mode: joinMode,
      default_role: defaultRole,
      state,
      members,
    });

    return {
      id,
      ownerToken,
      room: {
        id,
        title,
        hasPassword: Boolean(passwordHash),
        joinMode,
        defaultRole,
        onlineCount: 0,
      },
    };
  }

  /** HTTP GET /api/rooms/:id */
  async function getRoomPublicInfo(id) {
    const room = await getOrLoadRoom(id);
    if (!room) return null;
    scheduleIdleEvict(room);
    return publicRoomInfo(room);
  }

  /** WebSocket connection handler for /ws/rooms/:id */
  function handleConnection(ws, roomId, remoteIp = "unknown") {
    if (!isValidRoomId(roomId)) {
      sendControl(ws, { type: "error", code: "not_found", message: "Room not found." });
      ws.close(4004, "not_found");
      return;
    }

    const client = {
      ws,
      room: null,
      admitted: false,
      joining: false,
      closed: false,
      alive: true,
      tokenHash: null,
      name: "Guest",
      arena: null,
      color: "#2563eb",
      role: null,
      controlledIds: new Set(),
      handshakeTimer: null,
    };

    // Close idle unauthenticated sockets that never send a join handshake.
    client.handshakeTimer = setTimeout(() => {
      client.handshakeTimer = null;
      if (!client.admitted && !client.closed) {
        ws.close(4008, "handshake_timeout");
      }
    }, HANDSHAKE_TIMEOUT_MS);
    client.handshakeTimer.unref?.();

    ws.on("pong", () => {
      client.alive = true;
    });

    const cleanup = () => {
      client.closed = true;
      if (client.handshakeTimer) {
        clearTimeout(client.handshakeTimer);
        client.handshakeTimer = null;
      }
      const room = client.room;
      if (!room || room.deleted) return;
      client.room = null;

      if (client.tokenHash && room.pending.get(client.tokenHash)?.ws === ws) {
        room.pending.delete(client.tokenHash);
        broadcastPending(room);
      }

      if (room.clients.delete(client)) {
        if (client.controlledIds.size > 0) {
          awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(client.controlledIds), null);
          client.controlledIds.clear();
        }
        broadcastMembers(room);
      }

      if (room.clients.size === 0 && room.dirty) {
        if (room.saveTimer) {
          clearTimeout(room.saveTimer);
          room.saveTimer = null;
        }
        void flushRoom(room);
      }
      scheduleIdleEvict(room);
    };

    ws.on("close", cleanup);
    ws.on("error", cleanup);

    ws.on("message", async (raw) => {
      client.alive = true;
      const buf = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      if (buf.byteLength === 0 || buf.byteLength > MAX_FRAME_BYTES) return;

      let decoder;
      let msgType;
      try {
        decoder = decoding.createDecoder(buf);
        msgType = decoding.readVarUint(decoder);
      } catch {
        return;
      }

      if (msgType === MSG_CONTROL) {
        let payload;
        try {
          payload = JSON.parse(decoding.readVarString(decoder));
        } catch {
          return;
        }
        if (!payload || typeof payload !== "object") return;

        // 1. Join handshake (allowed before admission)
        if (payload.type === "join") {
          if (client.admitted || client.joining || client.closed) return;
          const joinGate = collabGate();
          if (!joinGate.visible) {
            sendControl(ws, {
              type: "error",
              code: "policy_disabled",
              message: joinGate.message || "Live rooms are temporarily paused.",
            });
            ws.close(4403, "policy_disabled");
            return;
          }
          client.joining = true;
          try {
            const room = await getOrLoadRoom(roomId);
            if (client.closed || ws.readyState !== 1) return;
            if (!room || room.deleted) {
              sendControl(ws, { type: "error", code: "not_found", message: "Workspace not found." });
              ws.close(4004, "not_found");
              return;
            }

            const token = typeof payload.token === "string" && payload.token.length >= 16 && payload.token.length <= 128 ? payload.token : null;
            if (!token) {
              sendControl(ws, { type: "error", code: "bad_token", message: "Invalid session token." });
              return;
            }

            const tokenHash = hashToken(token);
            const isOwnerToken = tokenHash === room.meta.owner_token_hash;

            // Owner is always exempt from MAX_CLIENTS_PER_ROOM so they can manage/close a full room.
            if (!isOwnerToken && room.clients.size >= MAX_CLIENTS_PER_ROOM) {
              sendControl(ws, { type: "error", code: "room_full", message: "This workspace is full." });
              ws.close(4008, "room_full");
              return;
            }

            const name = sanitizeText(payload.name, 32, "Guest");
            const arena = sanitizeArena(payload.arena);
            client.room = room;
            client.tokenHash = tokenHash;
            client.name = name;
            client.arena = arena ?? room.meta.members[tokenHash]?.arena ?? null;
            client.color = pickColor(tokenHash);

            const liveGate = collabGate();
            if (!liveGate.visible) {
              sendControl(ws, {
                type: "error",
                code: "policy_disabled",
                message: liveGate.message || "Live rooms are temporarily paused.",
              });
              ws.close(4403, "policy_disabled");
              return;
            }

            if (isOwnerToken) {
              client.role = "owner";
              if (liveGate.canWrite) {
                room.meta.members[tokenHash] = { name, role: "owner", ...(client.arena ? { arena: client.arena } : {}) };
                void persistMeta(room);
              }
              admitClient(room, client);
              return;
            }

            const existing = room.meta.members[tokenHash];
            if (existing) {
              client.role = existing.role;
              if (liveGate.canWrite && (existing.name !== name || (arena && JSON.stringify(existing.arena ?? null) !== JSON.stringify(arena)))) {
                room.meta.members[tokenHash] = { ...existing, name, ...(client.arena ? { arena: client.arena } : {}) };
                void persistMeta(room);
              }
              admitClient(room, client);
              return;
            }

            // New visitor: check passcode if set
            if (room.meta.password_hash) {
              const pw = typeof payload.password === "string" ? payload.password : "";
              if (!pw) {
                sendControl(ws, { type: "auth_required", hasPassword: true, wrongPassword: false, room: publicRoomInfo(room) });
                return;
              }
              if (!checkPwRateLimit(`${room.id}:${remoteIp}`)) {
                sendControl(ws, { type: "error", code: "rate_limited", message: "Too many passcode attempts. Try again in 30 seconds." });
                return;
              }
              const ok = await verifyPassword(pw, room.meta.password_hash);
              if (client.closed || ws.readyState !== 1 || room.deleted) return;
              if (!ok) {
                sendControl(ws, { type: "auth_required", hasPassword: true, wrongPassword: true, room: publicRoomInfo(room) });
                return;
              }
            }

            // Approval mode: place in waiting room
            if (room.meta.join_mode === "approval") {
              if (!collabGate().canWrite) {
                sendControl(ws, {
                  type: "error",
                  code: "policy_read_only",
                  message: collabGate().message || "Live rooms are currently read-only.",
                });
                return;
              }
              if (room.pending.size >= MAX_PENDING_PER_ROOM && !room.pending.has(tokenHash)) {
                sendControl(ws, { type: "error", code: "queue_full", message: "Too many pending join requests." });
                return;
              }
              if (client.handshakeTimer) {
                clearTimeout(client.handshakeTimer);
                client.handshakeTimer = null;
              }
              const prev = room.pending.get(tokenHash);
              if (prev && prev.ws !== ws) prev.ws.close(4009, "replaced");
              room.pending.set(tokenHash, { ws, client, tokenHash, name, color: client.color, arena: client.arena, requestedAt: Date.now() });
              sendControl(ws, { type: "pending", room: publicRoomInfo(room) });
              broadcastPending(room);
              return;
            }

            // Open mode: admit immediately with default role (in-memory viewer without persisting during read-only)
            const openGate = collabGate();
            client.role = openGate.canWrite ? room.meta.default_role : "viewer";
            if (openGate.canWrite) {
              room.meta.members[tokenHash] = { name, role: client.role, ...(client.arena ? { arena: client.arena } : {}) };
              void persistMeta(room);
            }
            admitClient(room, client);
          } finally {
            client.joining = false;
          }
          return;
        }

        // All other control messages require admission
        if (!client.admitted || !client.room || client.room.deleted) return;
        const ctrlGate = collabGate();
        if (!ctrlGate.visible) {
          sendControl(ws, {
            type: "error",
            code: "policy_disabled",
            message: ctrlGate.message || "Live rooms are temporarily paused.",
          });
          ws.close(4403, "policy_disabled");
          return;
        }
        if (!ctrlGate.canWrite) {
          sendControl(ws, {
            type: "error",
            code: "policy_read_only",
            message: ctrlGate.message || "Live rooms are currently read-only.",
          });
          return;
        }
        const room = client.room;
        const isOwner = client.role === "owner";
        const isStaff = isOwner || client.role === "admin";

        if (payload.type === "approve" && isStaff) {
          if (room.clients.size >= MAX_CLIENTS_PER_ROOM) {
            sendControl(ws, { type: "error", code: "room_limit", message: "Workspace is full (max 50 people)." });
            return;
          }
          const targetHash = typeof payload.tokenHash === "string" ? payload.tokenHash : "";
          const entry = room.pending.get(targetHash);
          if (!entry) return;
          const grantedRole = payload.role === "viewer" ? "viewer" : "editor";
          room.pending.delete(targetHash);
          entry.client.role = grantedRole;
          room.meta.members[targetHash] = { name: entry.name, role: grantedRole, ...(entry.arena ? { arena: entry.arena } : {}) };
          void persistMeta(room);
          admitClient(room, entry.client);
          broadcastPending(room);
          return;
        }

        if (payload.type === "deny" && isStaff) {
          const targetHash = typeof payload.tokenHash === "string" ? payload.tokenHash : "";
          const entry = room.pending.get(targetHash);
          if (!entry) return;
          room.pending.delete(targetHash);
          sendControl(entry.ws, { type: "denied", message: "Your request to join was declined." });
          entry.ws.close(4003, "denied");
          broadcastPending(room);
          return;
        }

        if (payload.type === "set_role" && isStaff) {
          const targetHash = typeof payload.tokenHash === "string" ? payload.tokenHash : "";
          const nextRole = payload.role;
          if (!VALID_ASSIGNABLE_ROLES.has(nextRole)) return;
          if (targetHash === room.meta.owner_token_hash) return;
          const targetMember = room.meta.members[targetHash];
          if (!targetMember) return;
          if (!isOwner && (nextRole === "admin" || targetMember.role === "admin")) return;

          room.meta.members[targetHash] = { ...targetMember, role: nextRole };
          void persistMeta(room);
          for (const c of room.clients) {
            if (c.tokenHash === targetHash) {
              c.role = nextRole;
              sendControl(c.ws, {
                type: "role_changed",
                role: nextRole,
                pending: nextRole === "admin" ? serializePending(room) : [],
              });
            }
          }
          broadcastMembers(room);
          return;
        }

        if (payload.type === "kick" && isStaff) {
          const targetHash = typeof payload.tokenHash === "string" ? payload.tokenHash : "";
          if (targetHash === room.meta.owner_token_hash) return;
          const targetMember = room.meta.members[targetHash];
          if (!targetMember) return;
          if (!isOwner && targetMember.role === "admin") return;

          delete room.meta.members[targetHash];
          void persistMeta(room);
          for (const c of Array.from(room.clients)) {
            if (c.tokenHash === targetHash) {
              sendControl(c.ws, { type: "kicked", message: "You were removed from this workspace." });
              c.ws.close(4003, "kicked");
            }
          }
          broadcastMembers(room);
          return;
        }

        if (payload.type === "update_settings" && isStaff) {
          let changed = false;
          if (typeof payload.title === "string") {
            room.meta.title = sanitizeText(payload.title, 60, room.meta.title);
            changed = true;
          }
          if (VALID_DEFAULT_ROLES.has(payload.defaultRole)) {
            room.meta.default_role = payload.defaultRole;
            changed = true;
          }
          if (isOwner && VALID_JOIN_MODES.has(payload.joinMode)) {
            room.meta.join_mode = payload.joinMode;
            changed = true;
          }
          if (isOwner && payload.password !== undefined) {
            if (payload.password === null || payload.password === "") {
              room.meta.password_hash = null;
              changed = true;
            } else if (typeof payload.password === "string" && payload.password.trim()) {
              room.meta.password_hash = await hashPassword(payload.password.trim().slice(0, 128));
              if (room.deleted) return;
              changed = true;
            }
          }
          if (changed) {
            void persistMeta(room);
            const msg = encodeControl({ type: "settings_updated", room: publicRoomInfo(room) });
            for (const c of room.clients) sendRaw(c.ws, msg);
          }
          return;
        }

        if (payload.type === "rename_self") {
          const nextName = sanitizeText(payload.name, 32, "");
          if (!nextName || nextName === client.name) return;
          client.name = nextName;
          if (room.meta.members[client.tokenHash]) {
            room.meta.members[client.tokenHash] = { ...room.meta.members[client.tokenHash], name: nextName };
            void persistMeta(room);
          }
          broadcastMembers(room);
          return;
        }

        if (payload.type === "update_arena") {
          const nextArena = sanitizeArena(payload.arena);
          if (!nextArena) return;
          client.arena = nextArena;
          if (room.meta.members[client.tokenHash]) {
            room.meta.members[client.tokenHash] = { ...room.meta.members[client.tokenHash], arena: nextArena };
            void persistMeta(room);
          }
          broadcastMembers(room);
          return;
        }

        if (payload.type === "delete_room" && isOwner) {
          deleting.add(room.id);
          room.deleted = true;
          room.dirty = false;
          if (room.saveTimer) {
            clearTimeout(room.saveTimer);
            room.saveTimer = null;
          }
          if (room.idleTimer) {
            clearTimeout(room.idleTimer);
            room.idleTimer = null;
          }
          rooms.delete(room.id);
          const closedMsg = encodeControl({ type: "room_closed", message: "This workspace was closed by the host." });
          for (const c of Array.from(room.clients)) {
            c.room = null;
            sendRaw(c.ws, closedMsg);
            c.ws.close(4010, "room_closed");
          }
          for (const p of Array.from(room.pending.values())) {
            p.client.room = null;
            sendRaw(p.ws, closedMsg);
            p.ws.close(4010, "room_closed");
          }
          room.clients.clear();
          room.pending.clear();
          room.awareness.destroy();
          room.doc.destroy();
          try {
            await store.deleteRoom(room.id);
          } catch (err) {
            console.error(`[collab] failed to delete room ${room.id}:`, err);
          } finally {
            deleting.delete(room.id);
          }
          return;
        }

        return;
      }

      // Non-control messages strictly require admission
      if (!client.admitted || !client.room || client.room.deleted) return;
      const room = client.room;

      if (msgType === MSG_SYNC) {
        const syncGate = collabGate();
        if (!syncGate.visible) {
          sendControl(ws, {
            type: "error",
            code: "policy_disabled",
            message: syncGate.message || "Live rooms are temporarily paused.",
          });
          ws.close(4403, "policy_disabled");
          return;
        }
        const peek = decoding.clone(decoder);
        let syncType;
        try {
          syncType = decoding.readVarUint(peek);
        } catch {
          return;
        }

        // Viewers (and everyone during policy read-only mode) may only request state (SyncStep1 = 0), never push updates
        if ((client.role === "viewer" || !syncGate.canWrite) && syncType !== syncProtocol.messageYjsSyncStep1) {
          return;
        }

        // Guard room size incrementally before applying updates (reconciled on flushRoom)
        if (syncType !== syncProtocol.messageYjsSyncStep1 && room.lastEncodedBytes + buf.byteLength > MAX_ROOM_BYTES) {
          const exact = Y.encodeStateAsUpdate(room.doc).byteLength;
          room.lastEncodedBytes = exact;
          if (exact + buf.byteLength > MAX_ROOM_BYTES) {
            sendControl(ws, { type: "error", code: "room_limit", message: "Workspace size limit (512 KB) reached." });
            return;
          }
        }

        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        try {
          syncProtocol.readSyncMessage(decoder, enc, room.doc, client);
        } catch {
          return;
        }
        if (syncType !== syncProtocol.messageYjsSyncStep1) {
          room.lastEncodedBytes += buf.byteLength;
        }
        if (encoding.length(enc) > 1) {
          sendRaw(ws, encoding.toUint8Array(enc));
        }
        return;
      }

      if (msgType === MSG_AWARENESS) {
        let update;
        try {
          update = decoding.readVarUint8Array(decoder);
        } catch {
          return;
        }
        // Reject awareness amplification or spoofing another peer's clientId
        try {
          const awDec = decoding.createDecoder(update);
          const len = decoding.readVarUint(awDec);
          if (len > 2) return;
          const touched = [];
          for (let i = 0; i < len; i++) {
            const clientId = decoding.readVarUint(awDec);
            decoding.readVarUint(awDec); // clock
            const stateStr = decoding.readVarString(awDec);
            // Check no other admitted client already owns this clientId
            for (const other of room.clients) {
              if (other !== client && other.controlledIds.has(clientId)) return;
            }
            touched.push([clientId, stateStr]);
          }
          for (const [clientId, stateStr] of touched) {
            if (stateStr === "null") client.controlledIds.delete(clientId);
            else client.controlledIds.add(clientId);
          }
        } catch {
          return;
        }
        awarenessProtocol.applyAwarenessUpdate(room.awareness, update, client);
      }
    });
  }

  async function shutdown() {
    clearInterval(heartbeat);
    const saves = [];
    for (const room of rooms.values()) {
      if (room.saveTimer) clearTimeout(room.saveTimer);
      if (room.idleTimer) clearTimeout(room.idleTimer);
      saves.push(flushRoom(room));
      for (const c of room.clients) c.ws.close(1001, "shutdown");
      for (const p of room.pending.values()) p.ws.close(1001, "shutdown");
    }
    await Promise.allSettled(saves);
    rooms.clear();
  }

  return {
    createRoom,
    getRoomPublicInfo,
    handleConnection,
    shutdown,
  };
}
