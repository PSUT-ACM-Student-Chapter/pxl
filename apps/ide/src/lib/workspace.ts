import { isLanguage, LIMITS, TEMPLATES, type Language } from "./ide";

// Flat internal file storage with virtual folder hierarchy, logical ordering,
// open-tab tracking, and multi-template management for PXL IDE.

export type IdeFile = {
  id: string;
  name: string;
  language: Language;
  code: string;
  input: string;
  expected: string;
  /** Optional virtual folder path, e.g. "dp" or "graphs/trees" (flat internally). */
  folder?: string;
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

function parseIdeFileEntry(raw: unknown): IdeFile | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.id !== "string" || !f.id || !isLanguage(f.language)) return null;
  const folder = normalizeFolder(typeof f.folder === "string" ? f.folder : undefined);
  return {
    id: f.id,
    name: typeof f.name === "string" ? f.name.slice(0, 64) || "untitled" : "untitled",
    language: f.language,
    code: typeof f.code === "string" ? f.code.slice(0, LIMITS.codeChars) : "",
    input: typeof f.input === "string" ? f.input.slice(0, LIMITS.inputChars) : "",
    expected: typeof f.expected === "string" ? f.expected.slice(0, LIMITS.inputChars) : "",
    ...(folder ? { folder } : {}),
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
