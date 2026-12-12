import { isLanguage, LIMITS, TEMPLATES, type Language, type TimerState } from "./ide";

// Flat internal file storage with virtual folder hierarchy, logical ordering,
// open-tab tracking, and multi-template management for PXL IDE.

export const MAX_REVISIONS_PER_FILE = 15;
export const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

export type IdeRevisionReason = "auto" | "run" | "template" | "reset" | "restore" | "conflict";

export type IdeLineDelta = {
  /** 0-based start line index in the newer (base) revision. */
  s: number;
  /** Number of lines to delete starting at `s` in the newer (base) revision. */
  d: number;
  /** Replacement lines to splice in to reconstruct this older revision. */
  i: string[];
};

export type IdeFileRevision = {
  id: string;
  at: number;
  code: string;
  language: Language;
  reason?: IdeRevisionReason;
  /**
   * Optional line-level hunk delta reconstructing this revision from `history[idx - 1].code`.
   * When present, `code` is `""` and `materializeHistory` reconstructs full text on demand.
   * `history[0]` is always stored as a full `code` anchor without `delta`.
   */
  delta?: IdeLineDelta;
};

export type IdeFile = {
  id: string;
  name: string;
  language: Language;
  code: string;
  input: string;
  expected: string;
  /** Optional virtual folder path, e.g. "dp" or "graphs/trees" (flat internally). */
  folder?: string;
  /** Epoch ms of last edit, used for conflict resolution during cloud sync. */
  updatedAt?: number;
  /** Newest-first per-file code snapshots (auto, run, before template/reset/restore, sync conflicts). */
  history?: IdeFileRevision[];
  /** Synced per-file stopwatch state (accumulated ms + running start timestamp). */
  timer?: TimerState;
};

export const MAX_TRASH = 30;
export const TRASH_TTL_DAYS = 30;
export const TRASH_TTL_MS = TRASH_TTL_DAYS * 86_400_000;
export const TRASH_STORAGE_KEY = "pxl-ide:trash";

export type IdeTemplate = {
  id: string;
  name: string;
  language: Language;
  code: string;
  isDefault?: boolean;
};

export type TrashedFileItem = IdeFile & {
  kind: "file";
  deletedAt: number;
};

export type TrashedFolderItem = {
  kind: "folder";
  id: string;
  path: string;
  subfolders?: string[];
  files: IdeFile[];
  deletedAt: number;
};

export type TrashedTemplateItem = IdeTemplate & {
  kind: "template";
  deletedAt: number;
};

export type TrashedRoomItem = {
  kind: "room";
  id: string;
  title: string;
  files: IdeFile[];
  deletedAt: number;
};

export type TrashItem = TrashedFileItem | TrashedFolderItem | TrashedTemplateItem | TrashedRoomItem;
/** Backwards-compatible alias for trashed files. */
export type TrashedFile = TrashedFileItem;

export type FolderNode = {
  path: string;
  name: string;
  depth: number;
  files: IdeFile[];
  children: FolderNode[];
};

/** Normalize a virtual folder path (" /dp//trees/ " -> "dp/trees", "" -> undefined). */
export function normalizeFolder(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(/[\\/]+/)
    .map((p) => p.trim().replace(/^\.+$/, "").slice(0, 32))
    .filter(Boolean)
    .slice(0, 4);
  return parts.length ? parts.join("/") : undefined;
}

/**
 * Build a virtual folder tree from a flat array of files + explicit empty folders.
 * Preserves the exact array order of files within each folder (logical ordering).
 */
export function buildFileTree(files: readonly IdeFile[], extraFolders: readonly string[] = []): { rootFiles: IdeFile[]; folders: FolderNode[] } {
  const rootFiles: IdeFile[] = [];
  const folderMap = new Map<string, FolderNode>();

  const ensureFolder = (rawPath: string): FolderNode | null => {
    const clean = normalizeFolder(rawPath);
    if (!clean) return null;
    const parts = clean.split("/");
    let currentPath = "";
    let parent: FolderNode | null = null;
    for (let i = 0; i < parts.length; i++) {
      currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
      let node = folderMap.get(currentPath);
      if (!node) {
        node = { path: currentPath, name: parts[i], depth: i, files: [], children: [] };
        folderMap.set(currentPath, node);
        if (parent) parent.children.push(node);
      }
      parent = node;
    }
    return parent;
  };

  for (const f of extraFolders) ensureFolder(f);

  for (const file of files) {
    const folder = normalizeFolder(file.folder);
    if (!folder) {
      rootFiles.push(file);
    } else {
      const node = ensureFolder(folder);
      if (node) node.files.push(file);
      else rootFiles.push(file);
    }
  }

  const topLevel = Array.from(folderMap.values())
    .filter((n) => n.depth === 0)
    .sort((a, b) => a.name.localeCompare(b.name));

  const sortChildren = (node: FolderNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name));
    node.children.forEach(sortChildren);
  };
  topLevel.forEach(sortChildren);

  return { rootFiles, folders: topLevel };
}

/**
 * Move a file into a target folder (undefined = root) and optionally place it
 * right before `beforeFileId` for drag-and-drop logical reordering.
 */
export function moveFileInList(
  files: readonly IdeFile[],
  fileId: string,
  targetFolder: string | undefined,
  beforeFileId?: string | null,
): IdeFile[] {
  const idx = files.findIndex((f) => f.id === fileId);
  if (idx === -1) return [...files];
  if (beforeFileId && beforeFileId === fileId) return [...files];

  const cleanFolder = normalizeFolder(targetFolder);
  const moving: IdeFile = { ...files[idx], ...(cleanFolder ? { folder: cleanFolder } : { folder: undefined }) };
  const without = files.filter((f) => f.id !== fileId);

  if (beforeFileId) {
    const targetIdx = without.findIndex((f) => f.id === beforeFileId);
    if (targetIdx !== -1) {
      const next = [...without];
      next.splice(targetIdx, 0, moving);
      return next;
    }
  }

  return [...without, moving];
}

/** Rename a folder path (and all nested subfolders + files inside it). */
export function renameFolderPath(
  files: readonly IdeFile[],
  folders: readonly string[],
  oldPath: string,
  newPathRaw: string,
): { files: IdeFile[]; folders: string[] } {
  const from = normalizeFolder(oldPath);
  const to = normalizeFolder(newPathRaw);
  if (!from || !to || from === to) return { files: [...files], folders: [...folders] };

  const rewrite = (p: string | undefined): string | undefined => {
    const n = normalizeFolder(p);
    if (!n) return undefined;
    if (n === from) return to;
    if (n.startsWith(`${from}/`)) return `${to}${n.slice(from.length)}`;
    return n;
  };

  return {
    files: files.map((f) => ({ ...f, folder: rewrite(f.folder) })),
    folders: Array.from(new Set(folders.map((p) => rewrite(p)).filter((x): x is string => Boolean(x)))),
  };
}

/**
 * Parse stored templates from localStorage, supporting both the new multi-template
 * array format and the legacy `{ cpp?: string, java?: string, python?: string }` map.
 */
export function parseStoredTemplates(raw: string | null): IdeTemplate[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .filter(
          (t): t is IdeTemplate =>
            Boolean(t) &&
            typeof (t as IdeTemplate).id === "string" &&
            typeof (t as IdeTemplate).name === "string" &&
            isLanguage((t as IdeTemplate).language) &&
            typeof (t as IdeTemplate).code === "string",
        )
        .map((t) => ({
          id: t.id,
          name: t.name.trim().slice(0, 40) || "Template",
          language: t.language,
          code: t.code.slice(0, LIMITS.codeChars),
          isDefault: Boolean(t.isDefault),
        }))
        .slice(0, 40);
    }
    // Legacy format: Partial<Record<Language, string>>
    if (parsed && typeof parsed === "object") {
      const out: IdeTemplate[] = [];
      for (const [lang, code] of Object.entries(parsed as Record<string, unknown>)) {
        if (isLanguage(lang) && typeof code === "string" && code.trim()) {
          out.push({
            id: `legacy-${lang}`,
            name: `Default ${lang.toUpperCase()}`,
            language: lang,
            code: code.slice(0, LIMITS.codeChars),
            isDefault: true,
          });
        }
      }
      return out;
    }
  } catch {}
  return [];
}

/** Get the starter code for a language: user's default template if set, else built-in TEMPLATES[lang]. */
export function defaultStarterFor(templates: readonly IdeTemplate[], language: Language): string {
  return templates.find((t) => t.language === language && t.isDefault)?.code ?? TEMPLATES[language];
}

const VALID_REASONS = new Set<string>(["auto", "run", "template", "reset", "restore", "conflict"]);
const DELTA_SAVINGS_RATIO = 0.75;

/** Compute a minimal single-hunk line delta transforming `baseCode` into `targetCode`. */
export function computeLineDelta(baseCode: string, targetCode: string): IdeLineDelta {
  const baseLines = baseCode.split("\n");
  const targetLines = targetCode.split("\n");
  let s = 0;
  const minLen = Math.min(baseLines.length, targetLines.length);
  while (s < minLen && baseLines[s] === targetLines[s]) s++;

  let baseEnd = baseLines.length;
  let targetEnd = targetLines.length;
  while (baseEnd > s && targetEnd > s && baseLines[baseEnd - 1] === targetLines[targetEnd - 1]) {
    baseEnd--;
    targetEnd--;
  }
  return {
    s,
    d: baseEnd - s,
    i: targetLines.slice(s, targetEnd),
  };
}

/** Reconstruct `targetCode` by applying `delta` to `baseCode`. */
export function applyLineDelta(baseCode: string, delta: IdeLineDelta): string {
  const lines = baseCode.split("\n");
  const start = Math.max(0, Math.min(delta.s, lines.length));
  const del = Math.max(0, Math.min(delta.d, lines.length - start));
  return lines.slice(0, start).concat(delta.i, lines.slice(start + del)).join("\n");
}

function encodeRevisionAgainstBase(rev: IdeFileRevision, baseCode: string): IdeFileRevision {
  if (rev.delta) return rev;
  if (rev.code.length > 0) {
    const delta = computeLineDelta(baseCode, rev.code);
    if (JSON.stringify(delta).length < rev.code.length * DELTA_SAVINGS_RATIO) {
      return {
        id: rev.id,
        at: rev.at,
        code: "",
        delta,
        language: rev.language,
        ...(rev.reason ? { reason: rev.reason } : {}),
      };
    }
  }
  return rev;
}

/** Reconstruct full `code` strings for every revision in a newest-first history list. */
export function materializeHistory(history?: readonly IdeFileRevision[]): IdeFileRevision[] {
  if (!history || history.length === 0) return [];
  const out: IdeFileRevision[] = [];
  let prevCode: string | null = null;
  for (const rev of history) {
    const code: string = rev.delta && prevCode !== null ? applyLineDelta(prevCode, rev.delta) : rev.code;
    prevCode = code;
    out.push({
      id: rev.id,
      at: rev.at,
      code,
      language: rev.language,
      ...(rev.reason ? { reason: rev.reason } : {}),
    });
  }
  return out;
}

/**
 * Compact a newest-first history list in place: `history[0]` stays a full `code` anchor,
 * while older revisions are stored as reverse line deltas when smaller than 75% of full code.
 */
export function compactHistory(history?: readonly IdeFileRevision[]): IdeFileRevision[] | undefined {
  const full = materializeHistory(history);
  if (full.length === 0) return undefined;
  const out: IdeFileRevision[] = [full[0]];
  for (let i = 1; i < full.length; i++) {
    out.push(encodeRevisionAgainstBase(full[i], full[i - 1].code));
  }
  return out;
}

function sanitizeLineDelta(raw: unknown): IdeLineDelta | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const d = raw as Record<string, unknown>;
  const s = typeof d.s === "number" && Number.isInteger(d.s) && d.s >= 0 ? d.s : -1;
  const del = typeof d.d === "number" && Number.isInteger(d.d) && d.d >= 0 ? d.d : -1;
  if (s < 0 || del < 0 || !Array.isArray(d.i)) return undefined;
  const lines: string[] = [];
  let totalChars = 0;
  for (const line of d.i) {
    if (typeof line !== "string") return undefined;
    totalChars += line.length + 1;
    if (totalChars > LIMITS.codeChars) return undefined;
    lines.push(line);
  }
  return { s, d: del, i: lines };
}

export function sanitizeFileHistory(raw: unknown, fallbackLang: Language): IdeFileRevision[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const out: IdeFileRevision[] = [];
  let chainBroken = false;
  for (const item of raw) {
    if (out.length >= MAX_REVISIONS_PER_FILE) break;
    if (!item || typeof item !== "object") {
      chainBroken = true;
      continue;
    }
    const r = item as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim().slice(0, 64) : "";
    const at = typeof r.at === "number" && Number.isFinite(r.at) && r.at > 0 ? Math.floor(r.at) : 0;
    const hasDeltaField = r.delta !== undefined;
    const delta = sanitizeLineDelta(r.delta);
    const code = typeof r.code === "string" ? r.code.slice(0, LIMITS.codeChars) : null;
    if (!id || !at || seen.has(id)) {
      chainBroken = true;
      continue;
    }
    if (hasDeltaField) {
      // history[0] must be a full anchor and deltas require an unbroken preceding chain.
      if (!delta || out.length === 0 || chainBroken) {
        chainBroken = true;
        continue;
      }
      seen.add(id);
      const language = isLanguage(r.language) ? r.language : fallbackLang;
      const reason = typeof r.reason === "string" && VALID_REASONS.has(r.reason) ? (r.reason as IdeRevisionReason) : undefined;
      out.push({ id, at, code: "", delta, language, ...(reason ? { reason } : {}) });
      continue;
    }
    if (code === null) {
      chainBroken = true;
      continue;
    }
    seen.add(id);
    chainBroken = false;
    const language = isLanguage(r.language) ? r.language : fallbackLang;
    const reason = typeof r.reason === "string" && VALID_REASONS.has(r.reason) ? (r.reason as IdeRevisionReason) : undefined;
    out.push({ id, at, code, language, ...(reason ? { reason } : {}) });
  }
  return out.length ? out : undefined;
}

export function sanitizeFileTimer(raw: unknown): TimerState | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const t = raw as Record<string, unknown>;
  const ms = typeof t.ms === "number" && Number.isFinite(t.ms) && t.ms >= 0 ? Math.floor(t.ms) : null;
  if (ms === null) return undefined;
  const since =
    t.since === null
      ? null
      : typeof t.since === "number" && Number.isFinite(t.since) && t.since > 0
        ? Math.floor(t.since)
        : null;
  if (ms === 0 && since === null) return undefined;
  return { ms, since };
}

/**
 * Snapshot a file's current code into its newest-first `history` array.
 * Keeps `history[0]` as a full `code` anchor and delta-encodes the previous anchor against it.
 * Skips if code is blank or identical to the most recent snapshot.
 */
export function recordRevision(
  file: IdeFile,
  reason: IdeRevisionReason,
  now = Date.now(),
  id = `rev-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
): IdeFile {
  if (!file.code.trim()) return file;
  const prev = file.history ?? [];
  const latest = prev[0];
  if (latest && !latest.delta && latest.code === file.code && latest.language === file.language) {
    return file;
  }
  const entry: IdeFileRevision = {
    id,
    at: Math.floor(now),
    code: file.code,
    language: file.language,
    reason,
  };
  const nextTail = latest
    ? [encodeRevisionAgainstBase(latest, entry.code), ...prev.slice(1)]
    : [];
  return {
    ...file,
    history: [entry, ...nextTail].slice(0, MAX_REVISIONS_PER_FILE),
  };
}

/** True when a file has unsaved-in-history edits and enough time has elapsed for a periodic auto-snapshot. */
export function shouldAutoSnapshot(file: IdeFile, now = Date.now()): boolean {
  if (!file.code.trim()) return false;
  const latest = file.history?.[0];
  if (!latest) {
    return file.code.trim() !== TEMPLATES[file.language].trim();
  }
  if (!latest.delta && latest.code === file.code && latest.language === file.language) return false;
  return now - latest.at >= AUTO_SNAPSHOT_INTERVAL_MS;
}

/**
 * Merge two revision lists (e.g. local + cloud), keeping newest-first order,
 * deduplicating by id, collapsing consecutive identical snapshots, and re-compacting deltas.
 */
export function mergeHistories(
  a?: readonly IdeFileRevision[],
  b?: readonly IdeFileRevision[],
): IdeFileRevision[] | undefined {
  const combined = [...materializeHistory(a), ...materializeHistory(b)];
  if (combined.length === 0) return undefined;

  const byId = new Map<string, IdeFileRevision>();
  for (const rev of combined) {
    if (!byId.has(rev.id)) byId.set(rev.id, rev);
  }
  const sorted = Array.from(byId.values()).sort((x, y) => y.at - x.at);

  const deduped: IdeFileRevision[] = [];
  for (const rev of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.code === rev.code && prev.language === rev.language) continue;
    deduped.push(rev);
    if (deduped.length >= MAX_REVISIONS_PER_FILE) break;
  }
  return compactHistory(deduped);
}

function parseIdeFileEntry(raw: unknown): IdeFile | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.id !== "string" || !f.id || !isLanguage(f.language)) return null;
  const folder = normalizeFolder(typeof f.folder === "string" ? f.folder : undefined);
  const updatedAt = typeof f.updatedAt === "number" && Number.isFinite(f.updatedAt) && f.updatedAt > 0 ? Math.floor(f.updatedAt) : undefined;
  const history = sanitizeFileHistory(f.history, f.language);
  const timer = sanitizeFileTimer(f.timer);
  return {
    id: f.id,
    name: typeof f.name === "string" ? f.name.slice(0, 64) || "untitled" : "untitled",
    language: f.language,
    code: typeof f.code === "string" ? f.code.slice(0, LIMITS.codeChars) : "",
    input: typeof f.input === "string" ? f.input.slice(0, LIMITS.inputChars) : "",
    expected: typeof f.expected === "string" ? f.expected.slice(0, LIMITS.inputChars) : "",
    ...(folder ? { folder } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(history ? { history } : {}),
    ...(timer ? { timer } : {}),
  };
}

/**
 * Parse stored Trash items from localStorage, supporting both the unified TrashItem
 * format (`file` | `folder` | `template` | `room`) and legacy TrashedFile entries without `kind`.
 */
export function parseStoredTrash(raw: string | null, now = Date.now()): TrashItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: TrashItem[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const t = entry as Record<string, unknown>;
      if (typeof t.deletedAt !== "number" || !Number.isFinite(t.deletedAt) || now - t.deletedAt >= TRASH_TTL_MS) {
        continue;
      }
      const kind = t.kind === undefined ? "file" : t.kind;
      if (kind === "file") {
        const file = parseIdeFileEntry(t);
        if (!file || seen.has(file.id)) continue;
        seen.add(file.id);
        out.push({ kind: "file", ...file, deletedAt: t.deletedAt });
      } else if (kind === "template") {
        if (typeof t.id !== "string" || !t.id || seen.has(t.id) || !isLanguage(t.language) || typeof t.name !== "string") continue;
        seen.add(t.id);
        out.push({
          kind: "template",
          id: t.id,
          name: t.name.trim().slice(0, 40) || "Template",
          language: t.language,
          code: typeof t.code === "string" ? t.code.slice(0, LIMITS.codeChars) : "",
          ...(t.isDefault === true ? { isDefault: true } : {}),
          deletedAt: t.deletedAt,
        });
      } else if (kind === "folder") {
        const path = normalizeFolder(typeof t.path === "string" ? t.path : undefined);
        if (typeof t.id !== "string" || !t.id || !path || seen.has(t.id)) continue;
        seen.add(t.id);
        const subfolders = Array.isArray(t.subfolders)
          ? Array.from(
              new Set(
                t.subfolders
                  .map((s) => (typeof s === "string" ? normalizeFolder(s) : undefined))
                  .filter((s): s is string => Boolean(s && s.startsWith(`${path}/`))),
              ),
            )
          : [];
        const files = Array.isArray(t.files)
          ? t.files.map(parseIdeFileEntry).filter((f): f is IdeFile => Boolean(f))
          : [];
        out.push({
          kind: "folder",
          id: t.id,
          path,
          ...(subfolders.length > 0 ? { subfolders } : {}),
          files,
          deletedAt: t.deletedAt,
        });
      } else if (kind === "room") {
        if (typeof t.id !== "string" || !t.id || seen.has(t.id)) continue;
        seen.add(t.id);
        const title = typeof t.title === "string" ? t.title.trim().slice(0, 60) || "Shared Workspace" : "Shared Workspace";
        const files = Array.isArray(t.files)
          ? t.files.map(parseIdeFileEntry).filter((f): f is IdeFile => Boolean(f))
          : [];
        out.push({
          kind: "room",
          id: t.id,
          title,
          files,
          deletedAt: t.deletedAt,
        });
      }
    }
    out.sort((a, b) => b.deletedAt - a.deletedAt);
    return out.slice(0, MAX_TRASH);
  } catch {
    return [];
  }
}

/** Prepend a TrashItem into browser localStorage (`pxl-ide:trash`) and return the updated list. */
export function appendTrashItemToLocalStorage(item: TrashItem, now = Date.now()): TrashItem[] {
  try {
    const existing = parseStoredTrash(localStorage.getItem(TRASH_STORAGE_KEY), now);
    const next = [item, ...existing.filter((x) => x.id !== item.id)].slice(0, MAX_TRASH);
    localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [item];
  }
}

export type WorkspaceBackupData = {
  files: IdeFile[];
  folders: string[];
  templates: IdeTemplate[];
  trash: TrashItem[];
};

/** Serialize the full IDE workspace into a portable JSON backup string. */
export function exportWorkspaceBackup(data: WorkspaceBackupData, now = Date.now()): string {
  return JSON.stringify(
    {
      format: "pxl-ide-workspace",
      version: 1,
      exportedAt: new Date(now).toISOString(),
      files: data.files,
      folders: data.folders,
      templates: data.templates,
      trash: data.trash,
    },
    null,
    2,
  );
}

/** Parse and sanitize an imported workspace JSON backup file. */
export function parseWorkspaceBackup(
  rawText: string,
  now = Date.now(),
): { ok: true; data: WorkspaceBackupData } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "File is not valid JSON." };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, error: "Invalid workspace backup file." };
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.files)) return { ok: false, error: "Backup file is missing a files list." };

  const seenIds = new Set<string>();
  const files: IdeFile[] = [];
  for (const item of obj.files) {
    if (files.length >= 50) break;
    const f = parseIdeFileEntry(item);
    if (!f || seenIds.has(f.id)) continue;
    seenIds.add(f.id);
    files.push(f);
  }

  const folders = Array.isArray(obj.folders)
    ? Array.from(new Set(obj.folders.map((p) => normalizeFolder(typeof p === "string" ? p : "")).filter((x): x is string => Boolean(x)))).slice(0, 30)
    : [];
  const templates = Array.isArray(obj.templates) ? parseStoredTemplates(JSON.stringify(obj.templates)).slice(0, 20) : [];
  const trash = Array.isArray(obj.trash) ? parseStoredTrash(JSON.stringify(obj.trash), now) : [];

  if (files.length === 0 && templates.length === 0 && trash.length === 0) {
    return { ok: false, error: "Backup file contains no valid files or templates." };
  }
  return { ok: true, data: { files, folders, templates, trash } };
}
