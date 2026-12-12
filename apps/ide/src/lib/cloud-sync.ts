import { TEMPLATES } from "./ide";
import {
  MAX_TRASH,
  TRASH_TTL_MS,
  normalizeFolder,
  type IdeFile,
  type IdeTemplate,
  type TrashItem,
  type TrashedRoomItem,
} from "./workspace";

export type CloudSyncStatus = "idle" | "loading" | "saving" | "synced" | "offline";

export type WorkspaceSnapshot = {
  files: IdeFile[];
  folders: string[];
  templates: IdeTemplate[];
  trash: TrashItem[];
};

export type CloudWorkspaceData = {
  files: IdeFile[];
  folders: string[];
  templates: IdeTemplate[];
  trash?: TrashItem[];
  version: number;
  updatedAt?: string;
};

export function workspaceEndpointUrl(arenaOrigin: string): string {
  return `${arenaOrigin.replace(/\/+$/, "")}/api/ide/workspace`;
}

/** True when local storage only holds the initial untouched single starter file and no folders/templates/trash. */
export function isDefaultBlankWorkspace(
  files: readonly IdeFile[],
  folders: readonly string[],
  templates: readonly IdeTemplate[],
  trash: readonly TrashItem[] = [],
): boolean {
  if (folders.length > 0 || templates.length > 0 || trash.length > 0) return false;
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

function normalizeTrashList(items: readonly TrashItem[] | undefined, now: number): TrashItem[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: TrashItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    if (typeof raw.deletedAt !== "number" || now - raw.deletedAt >= TRASH_TTL_MS) continue;
    // Upgrade legacy file trash items without `kind`
    const item: TrashItem = "kind" in raw && raw.kind ? raw : { ...(raw as IdeFile), kind: "file", deletedAt: raw.deletedAt };
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  out.sort((a, b) => b.deletedAt - a.deletedAt);
  return out.slice(0, MAX_TRASH);
}

/**
 * Merge cloud workspace with local browser workspace without losing local-only work:
 * - If cloud is empty, keeps local files/folders/templates/trash and marks `needsUpload: true`.
 * - If cloud has data, starts from cloud (authoritative across devices) and appends
 *   any local-only non-blank files, folders, templates, and non-conflicting trash items.
 */
export function mergeWorkspaces(
  local: { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash?: TrashItem[] },
  cloud: CloudWorkspaceData | null,
  now = Date.now(),
): WorkspaceSnapshot & { needsUpload: boolean } {
  const localTrash = normalizeTrashList(local.trash, now);
  const cloudTrash = normalizeTrashList(cloud?.trash, now);
  const cloudHasContent = Boolean(
    cloud && (cloud.files.length > 0 || cloud.folders.length > 0 || cloud.templates.length > 0 || cloudTrash.length > 0),
  );

  if (!cloud || !cloudHasContent) {
    return {
      files: local.files,
      folders: local.folders,
      templates: local.templates,
      trash: localTrash,
      needsUpload: !isDefaultBlankWorkspace(local.files, local.folders, local.templates, localTrash),
    };
  }

  const localIsBlank = isDefaultBlankWorkspace(local.files, local.folders, local.templates, localTrash);
  if (localIsBlank && cloud.files.length > 0) {
    return {
      files: cloud.files,
      folders: cloud.folders,
      templates: cloud.templates,
      trash: cloudTrash,
      needsUpload: false,
    };
  }

  const cloudIds = new Set(cloud.files.map((f) => f.id));
  const cloudSigs = new Set(cloud.files.map(fileSignature));
  const extraLocalFiles = localIsBlank
    ? []
    : local.files.filter((f) => !cloudIds.has(f.id) && !cloudSigs.has(fileSignature(f)));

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

  const mergedFiles = cloud.files.length > 0 ? [...cloud.files, ...extraLocalFiles] : local.files;
  const mergedFolders = [...folderSet];
  const mergedTemplates = [...cloud.templates, ...extraTemplates];

  const activeFileIds = new Set(mergedFiles.map((f) => f.id));
  const activeTplIds = new Set(mergedTemplates.map((t) => t.id));
  const activeFolderSet = new Set(mergedFolders);
  const cloudTrashIds = new Set(cloudTrash.map((t) => t.id));

  const extraTrash = localTrash.filter((t) => {
    if (cloudTrashIds.has(t.id)) return false;
    // If another device already restored this item, don't resurrect it into trash.
    if (t.kind === "file" && activeFileIds.has(t.id)) return false;
    if (t.kind === "template" && activeTplIds.has(t.id)) return false;
    if (t.kind === "folder" && activeFolderSet.has(t.path)) return false;
    return true;
  });

  const mergedTrash = [...cloudTrash, ...extraTrash]
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, MAX_TRASH);

  return {
    files: mergedFiles,
    folders: mergedFolders,
    templates: mergedTemplates,
    trash: mergedTrash,
    needsUpload: extraLocalFiles.length > 0 || addedFolder || extraTemplates.length > 0 || extraTrash.length > 0,
  };
}

/** Stable fingerprint to skip redundant PUTs when nothing actually changed. */
export function workspaceFingerprint(
  files: readonly IdeFile[],
  folders: readonly string[],
  templates: readonly IdeTemplate[],
  trash: readonly TrashItem[] = [],
): string {
  return JSON.stringify({ files, folders, templates, trash });
}

/**
 * Best-effort sync of a newly closed/deleted Live Room snapshot into the signed-in user's Arena cloud Trash.
 * Runs from CollabRoom so closing a room backs up to cloud Trash even if the user never returns to `/`.
 */
export async function syncTrashedRoomToCloud(
  arenaOrigin: string,
  token: string,
  roomItem: TrashedRoomItem,
): Promise<boolean> {
  try {
    const url = workspaceEndpointUrl(arenaOrigin);
    const getRes = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!getRes.ok) return false;
    const data = (await getRes.json()) as { ok?: boolean; workspace?: CloudWorkspaceData | null };
    let cloud = data.workspace ?? null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const baseFiles = cloud?.files ?? [];
      const baseFolders = cloud?.folders ?? [];
      const baseTemplates = cloud?.templates ?? [];
      const existingTrash = normalizeTrashList(cloud?.trash, Date.now());
      const nextTrash = [roomItem, ...existingTrash.filter((t) => t.id !== roomItem.id)].slice(0, MAX_TRASH);

      const body = JSON.stringify({
        files: baseFiles,
        folders: baseFolders,
        templates: baseTemplates,
        trash: nextTrash,
        ...(cloud?.version !== undefined ? { expectedVersion: cloud.version } : {}),
      });
      const putRes = await fetch(url, {
        method: "PUT",
        ...(body.length <= 60_000 ? { keepalive: true } : {}),
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body,
      });
      if (putRes.ok) return true;
      if (putRes.status === 409 && attempt === 0) {
        const conflict = (await putRes.json().catch(() => null)) as { workspace?: CloudWorkspaceData | null } | null;
        if (conflict?.workspace) {
          cloud = conflict.workspace;
          continue;
        }
      }
      return false;
    }
    return false;
  } catch {
    return false;
  }
}
