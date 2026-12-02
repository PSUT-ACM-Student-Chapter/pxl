import * as Y from "yjs";
import { isLanguage, LIMITS, type Language, type RunResult } from "./ide";

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_CONTROL = 2;

export type CollabRole = "owner" | "admin" | "editor" | "viewer";
export type JoinMode = "open" | "approval";
export type DefaultRole = "editor" | "viewer";

export type RoomInfo = {
  id: string;
  title: string;
  hasPassword: boolean;
  joinMode: JoinMode;
  defaultRole: DefaultRole;
  onlineCount: number;
};

export type ArenaProfile = {
  handle: string | null;
  kind: string | null;
  profileUrl: string | null;
};

export type RoomMember = {
  id: string;
  tokenHash?: string;
  name: string;
  role: CollabRole;
  online: boolean;
  color: string;
  arena?: ArenaProfile | null;
};

export type PendingRequest = {
  tokenHash: string;
  name: string;
  color: string;
  requestedAt: number;
  arena?: ArenaProfile | null;
};

export type SharedRun = {
  by: string;
  at: number;
  language: Language;
  data: RunResult;
};

export type CollabFile = {
  id: string;
  name: string;
  language: Language;
  code: string;
  input: string;
  expected: string;
  lastRun: SharedRun | null;
  runningBy: string | null;
};

export type PeerPresence = {
  clientId: number;
  name: string;
  color: string;
  activeFileId: string | null;
};

export const canEdit = (role: CollabRole | null) => role === "owner" || role === "admin" || role === "editor";
export const isStaff = (role: CollabRole | null) => role === "owner" || role === "admin";

const RUNNING_TTL_MS = 15_000;

function parseSharedRun(raw: unknown): SharedRun | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.by !== "string" || typeof r.at !== "number" || !isLanguage(r.language)) return null;
  if (!r.data || typeof r.data !== "object") return null;
  const d = r.data as Record<string, unknown>;
  if (typeof d.ok !== "boolean") return null;
  if (d.ok && !Array.isArray(d.runs)) return null;
  if (!d.ok && typeof d.error !== "string" && typeof d.compile !== "string") return null;
  return { by: r.by.slice(0, 32), at: r.at, language: r.language, data: r.data as RunResult };
}

function parseRunningBy(raw: unknown): string | null {
  if (typeof raw === "string") return raw.slice(0, 32) || null;
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (typeof o.by === "string" && typeof o.at === "number" && Date.now() - o.at < RUNNING_TTL_MS) {
      return o.by.slice(0, 32) || null;
    }
  }
  return null;
}

/** Read the ordered list of files from a room's Y.Doc. */
export function readDocFiles(doc: Y.Doc): CollabFile[] {
  const order = doc.getArray<string>("fileOrder").toArray();
  const map = doc.getMap<Y.Map<unknown>>("files");
  const out: CollabFile[] = [];
  const seen = new Set<string>();

  for (const id of order) {
    if (seen.has(id)) continue;
    const ym = map.get(id);
    if (!ym) continue;
    seen.add(id);
    const rawLang = ym.get("language");
    const language: Language = isLanguage(rawLang) ? rawLang : "cpp";
    const yCode = ym.get("code");
    const code = yCode instanceof Y.Text ? yCode.toString() : typeof yCode === "string" ? yCode : "";
    const name = typeof ym.get("name") === "string" ? (ym.get("name") as string) : "main";
    const input = typeof ym.get("input") === "string" ? (ym.get("input") as string) : "";
    const expected = typeof ym.get("expected") === "string" ? (ym.get("expected") as string) : "";
    const lastRun = parseSharedRun(ym.get("lastRun"));
    const runningBy = parseRunningBy(ym.get("runningBy"));
    out.push({ id, name, language, code, input, expected, lastRun, runningBy });
  }
  return out;
}

/** Get the collaborative Y.Text for a file's code buffer, if present. */
export function getFileYText(doc: Y.Doc, fileId: string): Y.Text | null {
  const ym = doc.getMap<Y.Map<unknown>>("files").get(fileId);
  if (!ym) return null;
  const code = ym.get("code");
  return code instanceof Y.Text ? code : null;
}

/** Insert a new file tab into the room's Y.Doc. */
export function addFileToDoc(doc: Y.Doc, file: { id: string; name: string; language: Language; code: string; input?: string; expected?: string }) {
  doc.transact(() => {
    const map = doc.getMap<Y.Map<unknown>>("files");
    const order = doc.getArray<string>("fileOrder");
    if (map.has(file.id)) return;
    const ym = new Y.Map<unknown>();
    ym.set("id", file.id);
    ym.set("name", file.name.slice(0, 40) || "untitled");
    ym.set("language", file.language);
    const yCode = new Y.Text();
    if (file.code) yCode.insert(0, file.code.slice(0, LIMITS.codeChars));
    ym.set("code", yCode);
    ym.set("input", (file.input ?? "").slice(0, LIMITS.inputChars));
    ym.set("expected", (file.expected ?? "").slice(0, LIMITS.inputChars));
    ym.set("lastRun", null);
    ym.set("runningBy", null);
    map.set(file.id, ym);
    order.push([file.id]);
  });
}

/** Remove a file tab from the room's Y.Doc. */
export function removeFileFromDoc(doc: Y.Doc, fileId: string) {
  doc.transact(() => {
    const map = doc.getMap<Y.Map<unknown>>("files");
    const order = doc.getArray<string>("fileOrder");
    map.delete(fileId);
    const arr = order.toArray();
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i] === fileId) order.delete(i, 1);
    }
  });
}

/** Update file metadata (name, language, stdin, expected) or replace code (e.g. template reset). */
export function updateFileInDoc(
  doc: Y.Doc,
  fileId: string,
  patch: Partial<Pick<CollabFile, "name" | "language" | "code" | "input" | "expected">>,
) {
  doc.transact(() => {
    const ym = doc.getMap<Y.Map<unknown>>("files").get(fileId);
    if (!ym) return;
    if (patch.name !== undefined) ym.set("name", patch.name.slice(0, 40) || "untitled");
    if (patch.language !== undefined) ym.set("language", patch.language);
    if (patch.input !== undefined) ym.set("input", patch.input.slice(0, LIMITS.inputChars));
    if (patch.expected !== undefined) ym.set("expected", patch.expected.slice(0, LIMITS.inputChars));
    if (patch.code !== undefined) {
      let yCode = ym.get("code");
      if (!(yCode instanceof Y.Text)) {
        yCode = new Y.Text();
        ym.set("code", yCode);
      }
      const next = patch.code.slice(0, LIMITS.codeChars);
      if ((yCode as Y.Text).toString() !== next) {
        (yCode as Y.Text).delete(0, (yCode as Y.Text).length);
        if (next) (yCode as Y.Text).insert(0, next);
      }
    }
  });
}

/** Broadcast that someone is running a file (auto-expires after 15s if they disconnect mid-run). */
export function setFileRunningInDoc(doc: Y.Doc, fileId: string, runningBy: string | null) {
  doc.transact(() => {
    const ym = doc.getMap<Y.Map<unknown>>("files").get(fileId);
    if (!ym) return;
    ym.set("runningBy", runningBy ? { by: runningBy.slice(0, 32), at: Date.now() } : null);
  });
}

/** Store the latest run result on a file so everyone in the room sees it. */
export function setFileRunResultInDoc(doc: Y.Doc, fileId: string, lastRun: SharedRun | null) {
  doc.transact(() => {
    const ym = doc.getMap<Y.Map<unknown>>("files").get(fileId);
    if (!ym) return;
    ym.set("lastRun", lastRun);
    ym.set("runningBy", null);
  });
}

/** Client-side storage keys for room identity & display name. */
export const COLLAB_NAME_KEY = "pxl-ide:collab-name";
export const roomTokenKey = (roomId: string) => `pxl-ide:room-token:${roomId}`;

function randomCryptoToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function getOrCreateRoomToken(roomId: string): string {
  try {
    const existing = localStorage.getItem(roomTokenKey(roomId));
    if (existing && existing.length >= 16) return existing;
  } catch {}
  const token = randomCryptoToken();
  try {
    localStorage.setItem(roomTokenKey(roomId), token);
  } catch {}
  return token;
}

export function getSavedDisplayName(): string {
  try {
    return localStorage.getItem(COLLAB_NAME_KEY)?.trim().slice(0, 32) || "";
  } catch {
    return "";
  }
}

export function saveDisplayName(name: string) {
  try {
    const clean = name.trim().slice(0, 32);
    if (clean) localStorage.setItem(COLLAB_NAME_KEY, clean);
  } catch {}
}
