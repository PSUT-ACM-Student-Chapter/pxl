// Pure validation & sanitization for cross-device PXL IDE cloud workspaces.
// Used by /api/ide/workspace (GET / PUT) in PXL Arena.

export const IDE_WORKSPACE_LIMITS = {
  maxFiles: 50,
  maxFolders: 30,
  maxTemplates: 20,
  maxCodeChars: 64_000,
  maxIoChars: 16_000,
  maxNameChars: 64,
  maxTotalBytes: 512_000,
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

export type IdeWorkspacePayload = {
  files: IdeCloudFile[];
  folders: string[];
  templates: IdeCloudTemplate[];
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

/**
 * Validate and sanitize an untrusted PUT /api/ide/workspace request body.
 * Returns either a normalized payload or a human-readable error message.
 */
export function parseWorkspacePayload(
  raw: unknown,
): { ok: true; data: IdeWorkspacePayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Invalid workspace payload." };

  const serializedBytes = Buffer.byteLength(JSON.stringify(raw), "utf8");
  if (serializedBytes > IDE_WORKSPACE_LIMITS.maxTotalBytes) {
    return { ok: false, error: "Workspace exceeds the 512 KB cloud sync limit." };
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.files)) return { ok: false, error: "Missing files array." };
  if (obj.files.length > IDE_WORKSPACE_LIMITS.maxFiles) {
    return { ok: false, error: `Cloud sync supports up to ${IDE_WORKSPACE_LIMITS.maxFiles} files.` };
  }

  const seenFileIds = new Set<string>();
  const files: IdeCloudFile[] = [];
  for (const item of obj.files) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    const id = typeof f.id === "string" ? f.id.trim().slice(0, 64) : "";
    const name = typeof f.name === "string" ? f.name.trim().slice(0, IDE_WORKSPACE_LIMITS.maxNameChars) : "";
    if (!id || !name || seenFileIds.has(id)) continue;
    seenFileIds.add(id);

    const language: IdeCloudLanguage = isLang(f.language) ? f.language : "cpp";
    const code = typeof f.code === "string" ? f.code.slice(0, IDE_WORKSPACE_LIMITS.maxCodeChars) : "";
    const input = typeof f.input === "string" ? f.input.slice(0, IDE_WORKSPACE_LIMITS.maxIoChars) : "";
    const expected = typeof f.expected === "string" ? f.expected.slice(0, IDE_WORKSPACE_LIMITS.maxIoChars) : "";
    const folder = normalizeFolderPath(f.folder);

    files.push({
      id,
      name,
      language,
      code,
      input,
      expected,
      ...(folder ? { folder } : {}),
    });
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
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    },
  };
}
