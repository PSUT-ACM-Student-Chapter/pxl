import { TEMPLATES } from "./ide";
import { normalizeFolder, type IdeFile, type IdeTemplate } from "./workspace";

export type CloudSyncStatus = "idle" | "loading" | "saving" | "synced" | "offline";

export type CloudWorkspaceData = {
  files: IdeFile[];
  folders: string[];
  templates: IdeTemplate[];
  version: number;
  updatedAt?: string;
};

export function workspaceEndpointUrl(arenaOrigin: string): string {
  return `${arenaOrigin.replace(/\/+$/, "")}/api/ide/workspace`;
}

/** True when local storage only holds the initial untouched single starter file. */
export function isDefaultBlankWorkspace(files: readonly IdeFile[], folders: readonly string[], templates: readonly IdeTemplate[]): boolean {
  if (folders.length > 0 || templates.length > 0) return false;
  if (files.length !== 1) return false;
  const f = files[0];
  return (
    !f.folder &&
    f.name === "main.cpp" &&
    f.language === "cpp" &&
    f.input === "" &&
    f.expected === "" &&
    f.code.trim() === TEMPLATES.cpp.trim()
  );
}

function fileSignature(f: IdeFile): string {
  return `${normalizeFolder(f.folder) ?? ""}::${f.name.toLowerCase()}`;
}

/**
 * Merge cloud workspace with local browser workspace without losing local-only work:
 * - If cloud is empty, keeps local files and marks `needsUpload: true`.
 * - If cloud has files, starts from cloud (authoritative across devices) and appends
 *   any local-only non-blank files (matching by id or folder+name).
 */
export function mergeWorkspaces(
  local: { files: IdeFile[]; folders: string[]; templates: IdeTemplate[] },
  cloud: CloudWorkspaceData | null,
): { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; needsUpload: boolean } {
  if (!cloud || cloud.files.length === 0) {
    return {
      files: local.files,
      folders: local.folders,
      templates: local.templates,
      needsUpload: !isDefaultBlankWorkspace(local.files, local.folders, local.templates),
    };
  }

  const localIsBlank = isDefaultBlankWorkspace(local.files, local.folders, local.templates);
  if (localIsBlank) {
    return {
      files: cloud.files,
      folders: cloud.folders,
      templates: cloud.templates,
      needsUpload: false,
    };
  }

  const cloudIds = new Set(cloud.files.map((f) => f.id));
  const cloudSigs = new Set(cloud.files.map(fileSignature));
  const extraLocalFiles = local.files.filter((f) => !cloudIds.has(f.id) && !cloudSigs.has(fileSignature(f)));

  const folderSet = new Set<string>(cloud.folders);
  let addedFolder = false;
  for (const folder of local.folders) {
    if (!folderSet.has(folder)) {
      folderSet.add(folder);
      addedFolder = true;
    }
  }

  const tplIds = new Set(cloud.templates.map((t) => t.id));
  const extraTemplates = local.templates.filter((t) => !tplIds.has(t.id));

  return {
    files: [...cloud.files, ...extraLocalFiles],
    folders: [...folderSet],
    templates: [...cloud.templates, ...extraTemplates],
    needsUpload: extraLocalFiles.length > 0 || addedFolder || extraTemplates.length > 0,
  };
}

/** Stable fingerprint to skip redundant PUTs when nothing actually changed. */
export function workspaceFingerprint(files: readonly IdeFile[], folders: readonly string[], templates: readonly IdeTemplate[]): string {
  return JSON.stringify({ files, folders, templates });
}
