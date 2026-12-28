"use client";

import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import {
  MSG_AWARENESS,
  MSG_CONTROL,
  MSG_SYNC,
  type ArenaProfile,
  type CollabRole,
  type DefaultRole,
  type JoinMode,
  type PeerPresence,
  type PendingRequest,
  type RoomInfo,
  type RoomMember,
} from "./collab-doc";

export type CollabPhase =
  | "connecting"
  | "auth_required"
  | "pending"
  | "connected"
  | "reconnecting"
  | "denied"
  | "kicked"
  | "closed"
  | "not_found"
  | "error";

export type CollabState = {
  phase: CollabPhase;
  synced: boolean;
  role: CollabRole | null;
  myTokenHash: string | null;
  myColor: string;
  myName: string;
  room: RoomInfo | null;
  members: RoomMember[];
  pending: PendingRequest[];
  peers: PeerPresence[];
  wrongPassword: boolean;
  errorMessage: string | null;
  errorCode?: string | null;
};

type Listener = (state: CollabState) => void;

const TERMINAL_CODES = new Set([4003, 4004, 4008, 4009, 4010, 4403]);

function encodeControl(payload: Record<string, unknown>): Uint8Array {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_CONTROL);
  encoding.writeVarString(enc, JSON.stringify(payload));
  return encoding.toUint8Array(enc);
}

export class CollabClient {
  readonly roomId: string;
  readonly doc: Y.Doc;
  readonly awareness: awarenessProtocol.Awareness;

  private ws: WebSocket | null = null;
  private token: string;
  private name: string;
  private password = "";
  private arena: ArenaProfile | null = null;
  private activeFileId: string | null = null;
  private started = false;
  private destroyed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<Listener>();
  private state: CollabState;

  constructor(roomId: string, token: string, name: string, password = "", arena: ArenaProfile | null = null) {
    this.roomId = roomId;
    this.token = token;
    this.name = name;
    this.password = password;
    this.arena = arena;
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);

    this.state = {
      phase: "connecting",
      synced: false,
      role: null,
      myTokenHash: null,
      myColor: "#2563eb",
      myName: name,
      room: null,
      members: [],
      pending: [],
      peers: [],
      wrongPassword: false,
      errorMessage: null,
    };

    this.doc.on("update", this.onDocUpdate);
    this.awareness.on("update", this.onAwarenessUpdate);
  }

  getState(): CollabState {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private setState(patch: Partial<CollabState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  connect() {
    if (this.destroyed) return;
    this.started = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close(1000, "reconnect");
      } catch {}
    }
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/ws/rooms/${encodeURIComponent(this.roomId)}`;
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws || this.destroyed) return;
      this.reconnectAttempts = 0;
      this.sendJoin();
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws || this.destroyed) return;
      if (!(ev.data instanceof ArrayBuffer)) return;
      this.handleMessage(new Uint8Array(ev.data));
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws || this.destroyed) return;
      this.ws = null;
      if (ev.code === 4009) {
        this.setState({ phase: "error", synced: false, errorMessage: "This join request was replaced by another tab." });
        return;
      }
      if (TERMINAL_CODES.has(ev.code)) return;
      if (this.state.phase === "denied" || this.state.phase === "kicked" || this.state.phase === "closed" || this.state.phase === "not_found") return;
      this.setState({ phase: this.state.phase === "connected" ? "reconnecting" : "connecting", synced: false });
      const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 8000);
      this.reconnectAttempts++;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  /** Immediately attempt to reconnect (e.g., when browser `online` fires) without waiting for backoff. */
  reconnectNow() {
    if (this.destroyed || !this.started) return;
    if (this.state.phase === "connected" || this.state.phase === "error") return;
    if (
      this.state.phase === "denied" ||
      this.state.phase === "kicked" ||
      this.state.phase === "closed" ||
      this.state.phase === "not_found"
    ) {
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.reconnectAttempts = 0;
    this.connect();
  }

  submitCredentials(name: string, password: string, arena?: ArenaProfile | null) {
    this.name = name.trim().slice(0, 32) || "Guest";
    this.password = password;
    if (arena !== undefined) this.arena = arena;
    this.setState({ myName: this.name, wrongPassword: false, errorMessage: null });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendJoin();
    } else {
      this.connect();
    }
  }

  updateArena(arena: ArenaProfile | null) {
    this.arena = arena;
    if (arena && this.state.phase === "connected") {
      this.sendControl({ type: "update_arena", arena });
    }
  }

  renameSelf(name: string) {
    const clean = name.trim().slice(0, 32);
    if (!clean) return;
    this.name = clean;
    this.setState({ myName: clean });
    if (this.state.phase === "connected") {
      this.awareness.setLocalStateField("user", {
        name: clean,
        color: this.state.myColor,
        activeFileId: this.activeFileId,
      });
      this.sendControl({ type: "rename_self", name: clean });
    }
  }

  setActiveFile(fileId: string | null) {
    this.activeFileId = fileId;
    if (this.state.phase !== "connected") return;
    this.awareness.setLocalStateField("user", {
      name: this.state.myName,
      color: this.state.myColor,
      activeFileId: fileId,
    });
  }

  approve(tokenHash: string, role: "editor" | "viewer") {
    this.sendControl({ type: "approve", tokenHash, role });
  }

  deny(tokenHash: string) {
    this.sendControl({ type: "deny", tokenHash });
  }

  setRole(tokenHash: string, role: "admin" | "editor" | "viewer") {
    this.sendControl({ type: "set_role", tokenHash, role });
  }

  kick(tokenHash: string) {
    this.sendControl({ type: "kick", tokenHash });
  }

  updateSettings(patch: { title?: string; joinMode?: JoinMode; defaultRole?: DefaultRole; password?: string | null }) {
    this.sendControl({ type: "update_settings", ...patch });
  }

  deleteRoom() {
    this.sendControl({ type: "delete_room" });
  }

  destroy() {
    this.destroyed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.doc.off("update", this.onDocUpdate);
    this.awareness.off("update", this.onAwarenessUpdate);
    if (this.ws) {
      try {
        this.ws.close(1000, "leave");
      } catch {}
      this.ws = null;
    }
    this.awareness.destroy();
    this.doc.destroy();
    this.listeners.clear();
  }

  private sendRaw(data: Uint8Array) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    }
  }

  private sendControl(payload: Record<string, unknown>) {
    this.sendRaw(encodeControl(payload));
  }

  private sendJoin() {
    this.sendControl({
      type: "join",
      token: this.token,
      name: this.name,
      password: this.password || undefined,
      arena: this.arena || undefined,
    });
  }

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === "remote" || origin === "local-cache") return;
    if (this.state.phase !== "connected" || this.state.role === "viewer") return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeUpdate(enc, update);
    this.sendRaw(encoding.toUint8Array(enc));
  };

  private onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    this.refreshPeers();
    if (origin !== "local" || this.state.phase !== "connected") return;
    const changed = added.concat(updated, removed);
    if (!changed.length) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
    this.sendRaw(encoding.toUint8Array(enc));
  };

  private refreshPeers() {
    const peers: PeerPresence[] = [];
    const myId = this.doc.clientID;
    for (const [clientId, st] of this.awareness.getStates()) {
      if (clientId === myId) continue;
      const u = (st as { user?: { name?: string; color?: string; activeFileId?: string | null } } | null)?.user;
      if (!u?.name) continue;
      peers.push({
        clientId,
        name: u.name,
        color: u.color || "#2563eb",
        activeFileId: u.activeFileId ?? null,
      });
    }
    const prev = this.state.peers;
    if (
      prev.length === peers.length &&
      prev.every(
        (p, i) =>
          p.clientId === peers[i].clientId &&
          p.name === peers[i].name &&
          p.color === peers[i].color &&
          p.activeFileId === peers[i].activeFileId,
      )
    ) {
      return;
    }
    this.setState({ peers });
  }

  private handleMessage(buf: Uint8Array) {
    let decoder: decoding.Decoder;
    let msgType: number;
    try {
      decoder = decoding.createDecoder(buf);
      msgType = decoding.readVarUint(decoder);
    } catch {
      return;
    }

    if (msgType === MSG_SYNC) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      let syncMsgType: number;
      try {
        syncMsgType = syncProtocol.readSyncMessage(decoder, enc, this.doc, "remote");
      } catch {
        return;
      }
      if (encoding.length(enc) > 1 && this.state.role !== "viewer") {
        this.sendRaw(encoding.toUint8Array(enc));
      }
      if (syncMsgType === syncProtocol.messageYjsSyncStep2 && !this.state.synced) {
        this.setState({ synced: true });
      }
      return;
    }

    if (msgType === MSG_AWARENESS) {
      try {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(this.awareness, update, "remote");
      } catch {}
      return;
    }

    if (msgType === MSG_CONTROL) {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(decoding.readVarString(decoder)) as Record<string, unknown>;
      } catch {
        return;
      }
      this.handleControl(msg);
    }
  }

  private handleControl(msg: Record<string, unknown>) {
    switch (msg.type) {
      case "welcome": {
        const role = msg.role as CollabRole;
        const myColor = (msg.color as string) || "#2563eb";
        const myTokenHash = (msg.tokenHash as string) || null;
        this.setState({
          phase: "connected",
          synced: false,
          role,
          myTokenHash,
          myColor,
          room: (msg.room as RoomInfo) ?? this.state.room,
          members: (msg.members as RoomMember[]) ?? [],
          pending: (msg.pending as PendingRequest[]) ?? [],
          wrongPassword: false,
          errorMessage: null,
        });
        this.awareness.setLocalStateField("user", {
          name: this.state.myName,
          color: myColor,
          activeFileId: this.activeFileId,
        });
        // Request sync from server
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        syncProtocol.writeSyncStep1(enc, this.doc);
        this.sendRaw(encoding.toUint8Array(enc));
        break;
      }
      case "auth_required":
        this.setState({
          phase: "auth_required",
          room: (msg.room as RoomInfo) ?? this.state.room,
          wrongPassword: Boolean(msg.wrongPassword),
          errorMessage: msg.wrongPassword ? "Incorrect room passcode. Try again." : null,
        });
        break;
      case "pending":
        this.setState({
          phase: "pending",
          room: (msg.room as RoomInfo) ?? this.state.room,
          wrongPassword: false,
          errorMessage: null,
        });
        break;
      case "members":
        this.setState({ members: (msg.members as RoomMember[]) ?? [] });
        break;
      case "pending_list":
        this.setState({ pending: (msg.pending as PendingRequest[]) ?? [] });
        break;
      case "role_changed":
        this.setState({
          role: msg.role as CollabRole,
          pending: Array.isArray(msg.pending) ? (msg.pending as PendingRequest[]) : this.state.pending,
        });
        break;
      case "settings_updated":
        this.setState({ room: (msg.room as RoomInfo) ?? this.state.room });
        break;
      case "denied":
        this.setState({ phase: "denied", errorMessage: (msg.message as string) || "Request declined." });
        break;
      case "kicked":
        this.setState({ phase: "kicked", errorMessage: (msg.message as string) || "Removed from workspace." });
        break;
      case "room_closed":
        this.setState({ phase: "closed", errorMessage: (msg.message as string) || "This workspace was closed by the host." });
        break;
      case "error": {
        const code = msg.code as string;
        const text = (msg.message as string) || "Connection error.";
        if (code === "not_found") {
          this.setState({ phase: "not_found", errorMessage: text });
        } else if (
          code === "rate_limited" ||
          code === "room_limit" ||
          code === "queue_full" ||
          (code === "policy_read_only" && this.state.phase === "connected")
        ) {
          this.setState({ errorMessage: text });
        } else {
          this.setState({ phase: "error", errorMessage: text, errorCode: code });
        }
        break;
      }
    }
  }
}
