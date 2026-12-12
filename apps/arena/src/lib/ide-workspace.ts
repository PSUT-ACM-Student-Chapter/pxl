// Pure validation & sanitization for cross-device PXL IDE cloud workspaces.
// Used by /api/ide/workspace (GET / PUT) in PXL Arena.

export const IDE_WORKSPACE_LIMITS = {
  maxFiles: 50,
  maxFolders: 30,
  maxTemplates: 20,
  maxTrash: 30,
  maxCodeChars: 64_000,
  maxIoChars: 16_000,
  maxNameChars: 64,
  maxTotalBytes: 768_000,
  trashTtlMs: 30 * 86_400_000,
} as const;

export type IdeCloudLanguage = "cpp" | "java" | "python";

export type IdeCloudFile = {
  id: string;
  name: string;
  language: IdeCloudLanguage;
  code: string;
  input: string;
  expected: string;
  folder?: string;
};

export type IdeCloudTemplate = {
  id: string;
  name: string;
  language: IdeCloudLanguage;
  code: string;
  isDefault?: boolean;
};

export type IdeCloudTrashFile = IdeCloudFile & {
  kind: "file";
  deletedAt: number;
};

export type IdeCloudTrashFolder = {
  kind: "folder";
  id: string;
  path: string;
  subfolders?: string[];
  files: IdeCloudFile[];
  deletedAt: number;
};

export type IdeCloudTrashTemplate = IdeCloudTemplate & {
  kind: "template";
  deletedAt: number;
};

export type IdeCloudTrashRoom = {
  kind: "room";
  id: string;
  title: string;
  files: IdeCloudFile[];
  deletedAt: number;
};

export type IdeCloudTrashItem =
  | IdeCloudTrashFile
  | IdeCloudTrashFolder
  | IdeCloudTrashTemplate
  | IdeCloudTrashRoom;

export type IdeWorkspacePayload = {
  files: IdeCloudFile[];
  folders: string[];
  templates: IdeCloudTemplate[];
  trash?: IdeCloudTrashItem[];
  expectedVersion?: number;
};

const VALID_LANGS = new Set<string>(["cpp", "java", "python"]);

function isLang(v: unknown): v is IdeCloudLanguage {
  return typeof v === "string" && VALID_LANGS.has(v);
}

export function normalizeFolderPath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const parts = raw
    .split(/[\\/]+/)
    .map((p) => p.trim().replace(/^\.+$/, "").slice(0, 32))
    .filter(Boolean)
    .slice(0, 4);
  return parts.length ? parts.join("/") : undefined;
}

function sanitizeFile(item: unknown, seenIds?: Set<string>): IdeCloudFile | null {
  if (!item || typeof item !== "object") return null;
  const f = item as Record<string, unknown>;
  const id = typeof f.id === "string" ? f.id.trim().slice(0, 64) : "";
  const name = typeof f.name === "string" ? f.name.trim().slice(0, IDE_WORKSPACE_LIMITS.maxNameChars) : "";
  if (!id || !name || seenIds?.has(id)) return null;
  seenIds?.add(id);

  const language: IdeCloudLanguage = isLang(f.language) ? f.language : "cpp";
  const code = typeof f.code === "string" ? f.code.slice(0, IDE_WORKSPACE_LIMITS.maxCodeChars) : "";
  const input = typeof f.input === "string" ? f.input.slice(0, IDE_WORKSPACE_LIMITS.maxIoChars) : "";
  const expected = typeof f.expected === "string" ? f.expected.slice(0, IDE_WORKSPACE_LIMITS.maxIoChars) : "";
  const folder = normalizeFolderPath(f.folder);

  return {
    id,
    name,
    language,
    code,
    input,
    expected,
    ...(folder ? { folder } : {}),
  };
}

function sanitizeTrashItem(item: unknown, seenIds: Set<string>, now: number): IdeCloudTrashItem | null {
  if (!item || typeof item !== "object") return null;
  const t = item as Record<string, unknown>;
  const deletedAt = typeof t.deletedAt === "number" && Number.isFinite(t.deletedAt) ? t.deletedAt : null;
  if (deletedAt === null || now - deletedAt >= IDE_WORKSPACE_LIMITS.trashTtlMs) return null;

  const rawKind = t.kind;
  const kind = rawKind === undefined ? "file" : rawKind;

  if (kind === "file") {
    const file = sanitizeFile(t, seenIds);
    if (!file) return null;
    return { kind: "file", ...file, deletedAt };
  }

  const id = typeof t.id === "string" ? t.id.trim().slice(0, 80) : "";
  if (!id || seenIds.has(id)) return null;

  if (kind === "template") {
    const name = typeof t.name === "string" ? t.name.trim().slice(0, IDE_WORKSPACE_LIMITS.maxNameChars) : "";
    if (!name) return null;
    seenIds.add(id);
    return {
      kind: "template",
      id,
      name,
      language: isLang(t.language) ? t.language : "cpp",
      code: typeof t.code === "string" ? t.code.slice(0, IDE_WORKSPACE_LIMITS.maxCodeChars) : "",
      ...(t.isDefault === true ? { isDefault: true } : {}),
      deletedAt,
    };
  }

  if (kind === "folder") {
    const path = normalizeFolderPath(t.path);
    if (!path) return null;
    seenIds.add(id);
    const subSet = new Set<string>();
    if (Array.isArray(t.subfolders)) {
      for (const rawSub of t.subfolders) {
        if (subSet.size >= IDE_WORKSPACE_LIMITS.maxFolders) break;
        const clean = normalizeFolderPath(rawSub);
        if (clean && clean.startsWith(`${path}/`)) subSet.add(clean);
      }
    }
    const innerSeen = new Set<string>();
    const files: IdeCloudFile[] = [];
    if (Array.isArray(t.files)) {
      for (const rawFile of t.files) {
        if (files.length >= IDE_WORKSPACE_LIMITS.maxFiles) break;
        const clean = sanitizeFile(rawFile, innerSeen);
        if (clean) files.push(clean);
      }
    }
    return {
      kind: "folder",
      id,
      path,
      ...(subSet.size > 0 ? { subfolders: [...subSet] } : {}),
      files,
      deletedAt,
    };
  }

  if (kind === "room") {
    const title = typeof t.title === "string" ? t.title.trim().slice(0, IDE_WORKSPACE_LIMITS.maxNameChars) || "Shared Workspace" : "Shared Workspace";
    seenIds.add(id);
    const innerSeen = new Set<string>();
    const files: IdeCloudFile[] = [];
    if (Array.isArray(t.files)) {
      for (const rawFile of t.files) {
        if (files.length >= IDE_WORKSPACE_LIMITS.maxFiles) break;
        const clean = sanitizeFile(rawFile, innerSeen);
        if (clean) files.push(clean);
      }
    }
    return {
      kind: "room",
      id,
      title,
      files,
      deletedAt,
    };
  }

  return null;
}

/**
 * Validate and sanitize an untrusted PUT /api/ide/workspace request body.
 * Returns either a normalized payload or a human-readable error message.
 */
export function parseWorkspacePayload(
  raw: unknown,
  now = Date.now(),
): { ok: true; data: IdeWorkspacePayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Invalid workspace payload." };

  const serializedBytes = Buffer.byteLength(JSON.stringify(raw), "utf8");
  if (serializedBytes > IDE_WORKSPACE_LIMITS.maxTotalBytes) {
    return { ok: false, error: "Workspace exceeds the 768 KB cloud sync limit." };
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.files)) return { ok: false, error: "Missing files array." };
  if (obj.files.length > IDE_WORKSPACE_LIMITS.maxFiles) {
    return { ok: false, error: `Cloud sync supports up to ${IDE_WORKSPACE_LIMITS.maxFiles} files.` };
  }

  const seenFileIds = new Set<string>();
  const files: IdeCloudFile[] = [];
  for (const item of obj.files) {
    const clean = sanitizeFile(item, seenFileIds);
    if (clean) files.push(clean);
  }

  const folderSet = new Set<string>();
  if (Array.isArray(obj.folders)) {
    for (const rawFolder of obj.folders) {
      if (folderSet.size >= IDE_WORKSPACE_LIMITS.maxFolders) break;
      const clean = normalizeFolderPath(rawFolder);
      if (clean) folderSet.add(clean);
    }
  }

  const seenTplIds = new Set<string>();
  const templates: IdeCloudTemplate[] = [];
  if (Array.isArray(obj.templates)) {
    for (const item of obj.templates) {
      if (templates.length >= IDE_WORKSPACE_LIMITS.maxTemplates) break;
      if (!item || typeof item !== "object") continue;
      const t = item as Record<string, unknown>;
      const id = typeof t.id === "string" ? t.id.trim().slice(0, 64) : "";
      const name = typeof t.name === "string" ? t.name.trim().slice(0, IDE_WORKSPACE_LIMITS.maxNameChars) : "";
      if (!id || !name || seenTplIds.has(id)) continue;
      seenTplIds.add(id);
      templates.push({
        id,
        name,
        language: isLang(t.language) ? t.language : "cpp",
        code: typeof t.code === "string" ? t.code.slice(0, IDE_WORKSPACE_LIMITS.maxCodeChars) : "",
        ...(t.isDefault === true ? { isDefault: true } : {}),
      });
    }
  }

  let trash: IdeCloudTrashItem[] | undefined;
  if (Array.isArray(obj.trash)) {
    const seenTrashIds = new Set<string>();
    const list: IdeCloudTrashItem[] = [];
    for (const item of obj.trash) {
      if (list.length >= IDE_WORKSPACE_LIMITS.maxTrash) break;
      const clean = sanitizeTrashItem(item, seenTrashIds, now);
      if (clean) list.push(clean);
    }
    list.sort((a, b) => b.deletedAt - a.deletedAt);
    trash = list;
  }

  const expectedVersion =
    typeof obj.expectedVersion === "number" && Number.isInteger(obj.expectedVersion) && obj.expectedVersion >= 0
      ? obj.expectedVersion
      : undefined;

  return {
    ok: true,
    data: {
      files,
      folders: [...folderSet],
      templates,
      ...(trash !== undefined ? { trash } : {}),
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    },
  };
}
