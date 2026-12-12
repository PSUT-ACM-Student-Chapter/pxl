// Pure validation & sanitization for cross-device PXL IDE cloud workspaces.
// Used by /api/ide/workspace (GET / PUT) in PXL Arena.

export const IDE_WORKSPACE_LIMITS = {
  maxFiles: 50,
  maxFolders: 30,
  maxTemplates: 20,
  maxTrash: 30,
  maxRevisionsPerFile: 15,
  maxCodeChars: 64_000,
  maxIoChars: 16_000,
  maxNameChars: 64,
  maxTotalBytes: 1_536_000,
  trashTtlMs: 30 * 86_400_000,
  maxGetsPerMinute: 20,
  maxPutsPerMinute: 15,
} as const;

export const LEGACY_ARCHIVE_FOLDER = "Arena Archive";

export type IdeCloudLanguage = "cpp" | "java" | "python";

export type IdeCloudRevisionReason = "auto" | "run" | "template" | "reset" | "restore" | "conflict";

export type IdeCloudLineDelta = {
  s: number;
  d: number;
  i: string[];
};

export type IdeCloudFileRevision = {
  id: string;
  at: number;
  code: string;
  language: IdeCloudLanguage;
  reason?: IdeCloudRevisionReason;
  delta?: IdeCloudLineDelta;
};

export type IdeCloudTimer = {
  ms: number;
  since: number | null;
};

export type IdeCloudFile = {
  id: string;
  name: string;
  language: IdeCloudLanguage;
  code: string;
  input: string;
  expected: string;
  folder?: string;
  updatedAt?: number;
  history?: IdeCloudFileRevision[];
  timer?: IdeCloudTimer;
};

export type LegacyCodeFileRow = {
  id: string;
  title: string;
  language: IdeCloudLanguage;
  code: string;
  stdin: string;
  tests: { input: string; expected: string }[];
  updatedAt: Date;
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
const VALID_REASONS = new Set<string>(["auto", "run", "template", "reset", "restore", "conflict"]);

function isLang(v: unknown): v is IdeCloudLanguage {
  return typeof v === "string" && VALID_LANGS.has(v);
}

function isReason(v: unknown): v is IdeCloudRevisionReason {
  return typeof v === "string" && VALID_REASONS.has(v);
}

function sanitizeTimestamp(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return undefined;
  return Math.floor(raw);
}

function sanitizeTimer(raw: unknown): IdeCloudTimer | undefined {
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

function sanitizeLineDelta(raw: unknown): IdeCloudLineDelta | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const d = raw as Record<string, unknown>;
  if (
    typeof d.s !== "number" ||
    !Number.isInteger(d.s) ||
    d.s < 0 ||
    typeof d.d !== "number" ||
    !Number.isInteger(d.d) ||
    d.d < 0 ||
    !Array.isArray(d.i)
  ) {
    return undefined;
  }
  const lines: string[] = [];
  let chars = 0;
  for (const line of d.i) {
    if (typeof line !== "string") return undefined;
    chars += line.length + 1;
    if (chars > IDE_WORKSPACE_LIMITS.maxCodeChars) return undefined;
    lines.push(line);
  }
  return { s: d.s, d: d.d, i: lines };
}

function sanitizeHistory(raw: unknown, fallbackLang: IdeCloudLanguage): IdeCloudFileRevision[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const out: IdeCloudFileRevision[] = [];
  let chainBroken = false;
  for (const item of raw) {
    if (out.length >= IDE_WORKSPACE_LIMITS.maxRevisionsPerFile) break;
    if (!item || typeof item !== "object") {
      chainBroken = true;
      continue;
    }
    const r = item as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim().slice(0, 64) : "";
    const at = sanitizeTimestamp(r.at);
    const hasDeltaField = r.delta !== undefined;
    const delta = sanitizeLineDelta(r.delta);
    const code = typeof r.code === "string" ? r.code.slice(0, IDE_WORKSPACE_LIMITS.maxCodeChars) : null;
    if (!id || at === undefined || seen.has(id)) {
      chainBroken = true;
      continue;
    }
    if (hasDeltaField) {
      // Delta entries require a valid unbroken preceding anchor in `out`.
      if (!delta || out.length === 0 || chainBroken) {
        chainBroken = true;
        continue;
      }
      seen.add(id);
      const language: IdeCloudLanguage = isLang(r.language) ? r.language : fallbackLang;
      const reason = isReason(r.reason) ? r.reason : undefined;
      out.push({
        id,
        at,
        code: "",
        language,
        ...(reason ? { reason } : {}),
        delta,
      });
      continue;
    }
    if (code === null) {
      chainBroken = true;
      continue;
    }
    seen.add(id);
    chainBroken = false;
    const language: IdeCloudLanguage = isLang(r.language) ? r.language : fallbackLang;
    const reason = isReason(r.reason) ? r.reason : undefined;
    out.push({
      id,
      at,
      code,
      language,
      ...(reason ? { reason } : {}),
    });
  }
  return out.length ? out : undefined;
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
  const updatedAt = sanitizeTimestamp(f.updatedAt);
  const history = sanitizeHistory(f.history, language);
  const timer = sanitizeTimer(f.timer);

  return {
    id,
    name,
    language,
    code,
    input,
    expected,
    ...(folder ? { folder } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(history ? { history } : {}),
    ...(timer ? { timer } : {}),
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
    return { ok: false, error: "Workspace exceeds the 1.5 MB cloud sync limit." };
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

/**
 * Merge legacy built-in Arena IDE rows (`code_files` + `users.ide_templates`) into a member's
 * cloud workspace without overwriting any existing files or exceeding workspace limits.
 */
export function mergeLegacyArenaData(
  existing: { files: IdeCloudFile[]; folders: string[]; templates: IdeCloudTemplate[]; trash?: IdeCloudTrashItem[] } | null,
  legacyFiles: readonly LegacyCodeFileRow[],
  legacyTemplates: Partial<Record<IdeCloudLanguage, string>> | null | undefined,
): {
  files: IdeCloudFile[];
  folders: string[];
  templates: IdeCloudTemplate[];
  importedFilesCount: number;
  importedTemplatesCount: number;
} {
  const files: IdeCloudFile[] = existing ? [...existing.files] : [];
  const folderSet = new Set<string>(existing?.folders ?? []);
  const templates: IdeCloudTemplate[] = existing ? [...existing.templates] : [];
  const trash = existing?.trash ?? [];

  let currentBytes = Buffer.byteLength(JSON.stringify({ files, folders: [...folderSet, LEGACY_ARCHIVE_FOLDER], templates, trash }), "utf8");
  const existingIds = new Set(files.map((f) => f.id));
  let importedFilesCount = 0;

  for (const row of legacyFiles) {
    if (files.length >= IDE_WORKSPACE_LIMITS.maxFiles) break;
    const id = `legacy-${row.id}`.slice(0, 64);
    if (existingIds.has(id)) continue;

    const language: IdeCloudLanguage = isLang(row.language) ? row.language : "cpp";
    const name = row.title.trim().slice(0, IDE_WORKSPACE_LIMITS.maxNameChars) || "Untitled";
    const firstTest = Array.isArray(row.tests) && row.tests.length > 0 ? row.tests[0] : undefined;
    const input = (row.stdin || firstTest?.input || "").slice(0, IDE_WORKSPACE_LIMITS.maxIoChars);
    const expected = (firstTest?.expected || "").slice(0, IDE_WORKSPACE_LIMITS.maxIoChars);
    const candidate: IdeCloudFile = {
      id,
      name,
      language,
      code: (row.code ?? "").slice(0, IDE_WORKSPACE_LIMITS.maxCodeChars),
      input,
      expected,
      folder: LEGACY_ARCHIVE_FOLDER,
      updatedAt: row.updatedAt.getTime(),
    };

    const candidateBytes = Buffer.byteLength(JSON.stringify(candidate), "utf8") + 1;
    if (currentBytes + candidateBytes > IDE_WORKSPACE_LIMITS.maxTotalBytes) continue;

    files.push(candidate);
    existingIds.add(id);
    currentBytes += candidateBytes;
    importedFilesCount++;
  }

  if (importedFilesCount > 0 && folderSet.size < IDE_WORKSPACE_LIMITS.maxFolders) {
    folderSet.add(LEGACY_ARCHIVE_FOLDER);
  }

  const existingTplIds = new Set(templates.map((t) => t.id));
  let importedTemplatesCount = 0;
  if (legacyTemplates && typeof legacyTemplates === "object") {
    for (const [lang, code] of Object.entries(legacyTemplates)) {
      if (templates.length >= IDE_WORKSPACE_LIMITS.maxTemplates) break;
      if (!isLang(lang) || typeof code !== "string" || !code.trim()) continue;
      const id = `legacy-arena-${lang}`;
      if (existingTplIds.has(id)) continue;
      const hasDefaultForLang = templates.some((t) => t.language === lang && t.isDefault);
      const tpl: IdeCloudTemplate = {
        id,
        name: `Arena ${lang.toUpperCase()}`,
        language: lang,
        code: code.slice(0, IDE_WORKSPACE_LIMITS.maxCodeChars),
        ...(!hasDefaultForLang ? { isDefault: true } : {}),
      };
      const tplBytes = Buffer.byteLength(JSON.stringify(tpl), "utf8") + 1;
      if (currentBytes + tplBytes > IDE_WORKSPACE_LIMITS.maxTotalBytes) continue;
      templates.push(tpl);
      existingTplIds.add(id);
      currentBytes += tplBytes;
      importedTemplatesCount++;
    }
  }

  return {
    files,
    folders: [...folderSet],
    templates,
    importedFilesCount,
    importedTemplatesCount,
  };
}

/**
 * Lightweight bounded in-memory sliding-window rate limiter per user+method.
 * Prevents sync spam / abusive polling without touching Postgres.
 */
export function createWorkspaceRateLimiter(maxEntries = 2_000) {
  const buckets = new Map<string, number[]>();

  return function check(
    key: string,
    limit: number,
    windowMs = 60_000,
    now = Date.now(),
  ): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const cutoff = now - windowMs;
    const prev = buckets.get(key);
    const active = prev ? prev.filter((t) => t > cutoff) : [];

    if (active.length >= limit) {
      buckets.set(key, active);
      const retryAfterSeconds = Math.max(1, Math.ceil((active[0] + windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }

    active.push(now);
    buckets.set(key, active);

    if (buckets.size > maxEntries) {
      for (const [k, times] of buckets) {
        if (times.length === 0 || times[times.length - 1] <= cutoff) {
          buckets.delete(k);
        }
        if (buckets.size <= maxEntries) break;
      }
      if (buckets.size > maxEntries) {
        const firstKey = buckets.keys().next().value;
        if (firstKey !== undefined) buckets.delete(firstKey);
      }
    }

    return { allowed: true };
  };
}

export type IdeWorkspacePatchPayload = {
  upsertFiles: IdeCloudFile[];
  expectedVersion: number;
};

/** Validate and sanitize an untrusted PATCH /api/ide/workspace request body (per-file incremental upsert). */
export function parseWorkspacePatchPayload(
  raw: unknown,
): { ok: true; data: IdeWorkspacePatchPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Invalid patch payload." };

  const serializedBytes = Buffer.byteLength(JSON.stringify(raw), "utf8");
  if (serializedBytes > IDE_WORKSPACE_LIMITS.maxTotalBytes) {
    return { ok: false, error: "Patch exceeds the 1.5 MB cloud sync limit." };
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.upsertFiles) || obj.upsertFiles.length === 0) {
    return { ok: false, error: "Missing upsertFiles array." };
  }
  if (obj.upsertFiles.length > IDE_WORKSPACE_LIMITS.maxFiles) {
    return { ok: false, error: `Cloud sync supports up to ${IDE_WORKSPACE_LIMITS.maxFiles} files.` };
  }

  const expectedVersion =
    typeof obj.expectedVersion === "number" && Number.isInteger(obj.expectedVersion) && obj.expectedVersion >= 0
      ? obj.expectedVersion
      : undefined;
  if (expectedVersion === undefined) {
    return { ok: false, error: "Missing expectedVersion." };
  }

  const seenIds = new Set<string>();
  const upsertFiles: IdeCloudFile[] = [];
  for (const item of obj.upsertFiles) {
    const clean = sanitizeFile(item, seenIds);
    if (clean) upsertFiles.push(clean);
  }
  if (upsertFiles.length === 0) {
    return { ok: false, error: "No valid files in patch." };
  }

  return {
    ok: true,
    data: {
      upsertFiles,
      expectedVersion,
    },
  };
}

/** Apply incremental file upserts onto an existing workspace file list, preserving order and file count cap. */
export function applyWorkspaceFilePatch(
  existingFiles: readonly IdeCloudFile[],
  upsertFiles: readonly IdeCloudFile[],
): { ok: true; files: IdeCloudFile[] } | { ok: false; error: string } {
  const next = existingFiles.map((f) => ({ ...f }));
  const indexById = new Map<string, number>();
  next.forEach((f, idx) => indexById.set(f.id, idx));

  for (const file of upsertFiles) {
    const idx = indexById.get(file.id);
    if (idx !== undefined) {
      next[idx] = file;
    } else {
      if (next.length >= IDE_WORKSPACE_LIMITS.maxFiles) {
        return { ok: false, error: `Cloud sync supports up to ${IDE_WORKSPACE_LIMITS.maxFiles} files.` };
      }
      indexById.set(file.id, next.length);
      next.push(file);
    }
  }

  return { ok: true, files: next };
}
