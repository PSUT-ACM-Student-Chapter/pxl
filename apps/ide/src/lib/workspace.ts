import { isLanguage, LIMITS, TEMPLATES, type Language } from "./ide";

// Flat internal file storage with virtual folder hierarchy, logical ordering,
// open-tab tracking, and multi-template management for PXL IDE.

export const MAX_REVISIONS_PER_FILE = 15;
export const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

export type IdeRevisionReason = "auto" | "run" | "template" | "reset" | "restore" | "conflict";

export type IdeFileRevision = {
  id: string;
  at: number;
  code: string;
  language: Language;
  reason?: IdeRevisionReason;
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
};

export type TrashedFile = IdeFile & { deletedAt: number };

export type IdeTemplate = {
  id: string;
  name: string;
  language: Language;
  code: string;
  isDefault?: boolean;
};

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

export function sanitizeFileHistory(raw: unknown, fallbackLang: Language): IdeFileRevision[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const out: IdeFileRevision[] = [];
  for (const item of raw) {
    if (out.length >= MAX_REVISIONS_PER_FILE) break;
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim().slice(0, 64) : "";
    const at = typeof r.at === "number" && Number.isFinite(r.at) && r.at > 0 ? Math.floor(r.at) : 0;
    const code = typeof r.code === "string" ? r.code.slice(0, LIMITS.codeChars) : null;
    if (!id || !at || code === null || seen.has(id)) continue;
    seen.add(id);
    const language = isLanguage(r.language) ? r.language : fallbackLang;
    const reason = typeof r.reason === "string" && VALID_REASONS.has(r.reason) ? (r.reason as IdeRevisionReason) : undefined;
    out.push({ id, at, code, language, ...(reason ? { reason } : {}) });
  }
  return out.length ? out : undefined;
}

/**
 * Snapshot a file's current code into its newest-first `history` array.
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
  if (latest && latest.code === file.code && latest.language === file.language) {
    return file;
  }
  const entry: IdeFileRevision = {
    id,
    at: Math.floor(now),
    code: file.code,
    language: file.language,
    reason,
  };
  return {
    ...file,
    history: [entry, ...prev].slice(0, MAX_REVISIONS_PER_FILE),
  };
}

/** True when a file has unsaved-in-history edits and enough time has elapsed for a periodic auto-snapshot. */
export function shouldAutoSnapshot(file: IdeFile, now = Date.now()): boolean {
  if (!file.code.trim()) return false;
  const latest = file.history?.[0];
  if (!latest) {
    return file.code.trim() !== TEMPLATES[file.language].trim();
  }
  if (latest.code === file.code && latest.language === file.language) return false;
  return now - latest.at >= AUTO_SNAPSHOT_INTERVAL_MS;
}

/**
 * Merge two revision lists (e.g. local + cloud), keeping newest-first order,
 * deduplicating by id and collapsing consecutive identical snapshots.
 */
export function mergeHistories(
  a?: readonly IdeFileRevision[],
  b?: readonly IdeFileRevision[],
): IdeFileRevision[] | undefined {
  const combined = [...(a ?? []), ...(b ?? [])];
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
  return deduped.length ? deduped : undefined;
}
