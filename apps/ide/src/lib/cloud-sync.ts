import { TEMPLATES, timerTotal, type TimerState } from "./ide";
import {
  MAX_TRASH,
  TRASH_TTL_MS,
  materializeHistory,
  mergeHistories,
  normalizeFolder,
  type IdeFile,
  type IdeFileRevision,
  type IdeTemplate,
  type TrashItem,
  type TrashedRoomItem,
} from "./workspace";

import {
  CLOUD_PUT_BUDGET_BYTES,
  MAX_CLOUD_FILES,
  type CloudWorkspaceData,
  type IdeWorkspaceGetResponse,
  type IdeWorkspacePatchPayload,
  type IdeWorkspacePayload,
  type IdeWorkspaceWriteResponse,
  type WorkspaceSnapshot,
} from "@pxl/ide-protocol/workspace";

export { CLOUD_PUT_BUDGET_BYTES, MAX_CLOUD_FILES };
export type {
  CloudWorkspaceData,
  IdeWorkspaceGetResponse,
  IdeWorkspacePatchPayload,
  IdeWorkspacePayload,
  IdeWorkspaceWriteResponse,
  WorkspaceSnapshot,
};

const TEXT_ENCODER = new TextEncoder();

export type CloudSyncStatus = "idle" | "loading" | "saving" | "synced" | "offline";

export function workspaceEndpointUrl(arenaOrigin: string): string {
  return `${arenaOrigin.replace(/\/+$/, "")}/api/ide/workspace`;
}

export const MAX_TOMBSTONES = 200;

export type DeletedTombstone = {
  kind: "file" | "folder" | "template" | "room";
  id: string;
  /** Folder path (when kind === "folder") so cloud folders + nested files match reliably. */
  path?: string;
  /** IDs of files inside a permanently purged folder. */
  fileIds?: string[];
  /** Nested subfolder paths inside a permanently purged folder. */
  subfolders?: string[];
  deletedAt: number;
};

export type MergeWorkspacesOptions = {
  tombstones?: readonly DeletedTombstone[];
  /** Set false when merging another account's workspace or importing a backup so local deletions don't suppress cloud items. */
  applyLocalDeletions?: boolean;
  /** ID of an auto-spawned starter file created when the user deleted their last local file. */
  autoSpawnedStarterId?: string | null;
};

export type AccountSwitchDecision = "same_or_first" | "clean_switch" | "conflict_prompt";

/** Determine whether incoming Arena sign-in is the same account, a clean switch, or requires user confirmation. */
export function detectAccountSwitch(opts: {
  incomingUserId: string;
  lastUserId: string | null;
  localFp: string;
  lastSyncedFp: string;
  localIsBlank: boolean;
}): AccountSwitchDecision {
  if (!opts.lastUserId || opts.lastUserId === opts.incomingUserId) return "same_or_first";
  if (opts.localIsBlank) return "clean_switch";
  if (opts.lastSyncedFp !== "" && opts.localFp === opts.lastSyncedFp) return "clean_switch";
  return "conflict_prompt";
}

export function normalizeDeletedTombstones(
  items: readonly unknown[] | undefined,
  now = Date.now(),
): DeletedTombstone[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const byKey = new Map<string, DeletedTombstone>();
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const kind = obj.kind;
    if (kind !== "file" && kind !== "folder" && kind !== "template" && kind !== "room") continue;
    const id = typeof obj.id === "string" ? obj.id.trim().slice(0, 80) : "";
    if (!id) continue;
    const deletedAt =
      typeof obj.deletedAt === "number" && Number.isFinite(obj.deletedAt) ? Math.floor(obj.deletedAt) : null;
    if (deletedAt === null || now - deletedAt >= TRASH_TTL_MS) continue;
    const path = kind === "folder" && typeof obj.path === "string" ? normalizeFolder(obj.path) : undefined;
    const fileIds =
      kind === "folder" && Array.isArray(obj.fileIds)
        ? Array.from(
            new Set(obj.fileIds.filter((fid: unknown): fid is string => typeof fid === "string" && fid.length > 0)),
          ).slice(0, MAX_CLOUD_FILES)
        : undefined;
    const subfolders =
      kind === "folder" && path && Array.isArray(obj.subfolders)
        ? Array.from(
            new Set(
              obj.subfolders
                .map((s: unknown) => (typeof s === "string" ? normalizeFolder(s) : undefined))
                .filter((s: string | undefined): s is string => Boolean(s && s.startsWith(`${path}/`))),
            ),
          )
        : undefined;
    const clean: DeletedTombstone = {
      kind,
      id,
      ...(path ? { path } : {}),
      ...(fileIds && fileIds.length > 0 ? { fileIds } : {}),
      ...(subfolders && subfolders.length > 0 ? { subfolders } : {}),
      deletedAt,
    };
    const key = `${kind}:${id}`;
    const existing = byKey.get(key);
    if (!existing || clean.deletedAt > existing.deletedAt) {
      byKey.set(key, clean);
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, MAX_TOMBSTONES);
}

export function parseStoredTombstones(raw: string | null, now = Date.now()): DeletedTombstone[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return normalizeDeletedTombstones(parsed, now);
  } catch {
    return [];
  }
}

export function tombstoneFromTrashItem(item: TrashItem, now = Date.now()): DeletedTombstone {
  const deletedAt = Math.max(Math.floor(now), Math.floor(item.deletedAt));
  if (item.kind === "folder") {
    const fileIds = item.files.map((f) => f.id).filter(Boolean);
    return {
      kind: "folder",
      id: item.id,
      path: item.path,
      ...(fileIds.length > 0 ? { fileIds } : {}),
      ...(item.subfolders && item.subfolders.length > 0 ? { subfolders: item.subfolders } : {}),
      deletedAt,
    };
  }
  return {
    kind: item.kind,
    id: item.id,
    deletedAt,
  };
}

export function clearMatchingTombstones(
  tombstones: readonly DeletedTombstone[],
  restored: TrashItem,
): DeletedTombstone[] {
  if (tombstones.length === 0) return [];
  if (restored.kind === "folder") {
    const restoredFileIds = new Set(restored.files.map((f) => f.id));
    return tombstones.filter((t) => {
      if (t.kind === "folder" && (t.id === restored.id || t.path === restored.path)) return false;
      if (t.kind === "file" && restoredFileIds.has(t.id)) return false;
      return true;
    });
  }
  return tombstones.filter((t) => !(t.kind === restored.kind && t.id === restored.id));
}

function isStarterCode(file: IdeFile): boolean {
  const trimmed = file.code.trim();
  return trimmed === "" || trimmed === TEMPLATES[file.language].trim();
}

export function isUntouchedStarterFile(f: IdeFile): boolean {
  return (
    !f.folder &&
    (f.name === "main" || f.name === "main.cpp") &&
    f.language === "cpp" &&
    f.input === "" &&
    f.expected === "" &&
    !f.history?.length &&
    !f.timer &&
    f.code.trim() === TEMPLATES.cpp.trim()
  );
}

/** True when local storage only holds the initial untouched single starter file and no folders/templates/trash/tombstones. */
export function isDefaultBlankWorkspace(
  files: readonly IdeFile[],
  folders: readonly string[],
  templates: readonly IdeTemplate[],
  trash: readonly TrashItem[] = [],
  tombstones: readonly DeletedTombstone[] = [],
): boolean {
  if (folders.length > 0 || templates.length > 0 || trash.length > 0 || tombstones.length > 0) return false;
  if (files.length !== 1) return false;
  return isUntouchedStarterFile(files[0]);
}

function fileSignature(f: IdeFile): string {
  return `${normalizeFolder(f.folder) ?? ""}::${f.name.toLowerCase()}`;
}

function sameFileContent(a: IdeFile, b: IdeFile): boolean {
  return a.code === b.code && a.language === b.language && a.input === b.input && a.expected === b.expected;
}

function historiesEqual(a?: readonly IdeFileRevision[], b?: readonly IdeFileRevision[]): boolean {
  const ma = materializeHistory(a);
  const mb = materializeHistory(b);
  if (ma.length !== mb.length) return false;
  for (let i = 0; i < ma.length; i++) {
    if (
      ma[i].id !== mb[i].id ||
      ma[i].at !== mb[i].at ||
      ma[i].code !== mb[i].code ||
      ma[i].language !== mb[i].language ||
      ma[i].reason !== mb[i].reason
    ) {
      return false;
    }
  }
  return true;
}

function mergeTimers(a: TimerState | undefined, b: TimerState | undefined, now: number): TimerState | undefined {
  if (!a) return b;
  if (!b) return a;
  return timerTotal(b, now) > timerTotal(a, now) ? b : a;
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

function recordMaxTimestamp(map: Map<string, number>, key: string, ts: number): void {
  const prev = map.get(key);
  if (prev === undefined || ts > prev) map.set(key, ts);
}

function lookupFolderDeletionAt(map: Map<string, number>, folderPath: string | undefined): number | undefined {
  const clean = normalizeFolder(folderPath);
  if (!clean) return undefined;
  const parts = clean.split("/");
  let maxAt: number | undefined;
  let cur = "";
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    const at = map.get(cur);
    if (at !== undefined && (maxAt === undefined || at > maxAt)) maxAt = at;
  }
  return maxAt;
}

/**
 * Merge cloud workspace with local browser workspace without losing local-only or diverged edits:
 * - If cloud is empty, keeps local files/folders/templates/trash and marks `needsUpload: true`.
 * - If local is the untouched starter workspace (with no trash or purge tombstones), adopts cloud cleanly.
 * - Symmetric timestamp-wins tombstones: items moved to Trash or permanently purged locally before sign-in
 *   suppress older cloud copies (and purged items are removed from cloud Trash), while newer remote edits
 *   or restores still win over older deletions.
 * - Auto-spawned untouched starter `main.cpp` created after deleting the last file is not uploaded into
 *   a non-empty cloud workspace.
 * - For files present on both sides (matched by id or folder+name):
 *   - Identical content: merges histories, picks richer timer, keeps name/folder from newer `updatedAt`.
 *   - One side is untouched starter and the other has real code: real code wins.
 *   - Both sides have different real code: newer `updatedAt` wins (cloud wins on tie),
 *     and the losing version is preserved chronologically in `history` with `reason: "conflict"`.
 * - Caps merged files to `MAX_CLOUD_FILES` so sync can never fail with HTTP 400.
 */
export function mergeWorkspaces(
  local: { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash?: TrashItem[] },
  cloud: CloudWorkspaceData | null,
  now = Date.now(),
  options?: MergeWorkspacesOptions,
): WorkspaceSnapshot & { needsUpload: boolean; conflictCount: number } {
  const applyLocalDeletions = options?.applyLocalDeletions !== false;
  const localTrash = normalizeTrashList(local.trash, now);
  const cloudTrash = normalizeTrashList(cloud?.trash, now);
  const activeTombstones = applyLocalDeletions ? normalizeDeletedTombstones(options?.tombstones, now) : [];
  const effectiveLocalTrash = applyLocalDeletions ? localTrash : [];

  const cloudHasContent = Boolean(
    cloud && (cloud.files.length > 0 || cloud.folders.length > 0 || cloud.templates.length > 0 || cloudTrash.length > 0),
  );

  if (!cloud || !cloudHasContent) {
    return {
      files: local.files.slice(0, MAX_CLOUD_FILES),
      folders: local.folders,
      templates: local.templates,
      trash: localTrash,
      needsUpload: !isDefaultBlankWorkspace(local.files, local.folders, local.templates, localTrash, activeTombstones),
      conflictCount: 0,
    };
  }

  const localIsBlank = isDefaultBlankWorkspace(local.files, local.folders, local.templates, localTrash, activeTombstones);
  if (localIsBlank && cloud.files.length > 0) {
    return {
      files: cloud.files,
      folders: cloud.folders,
      templates: cloud.templates,
      trash: cloudTrash,
      needsUpload: false,
      conflictCount: 0,
    };
  }

  const parsedCloudUpdatedAt = cloud.updatedAt ? Date.parse(cloud.updatedAt) : NaN;
  const cloudFallbackUpdatedAt = Number.isFinite(parsedCloudUpdatedAt) && parsedCloudUpdatedAt > 0 ? parsedCloudUpdatedAt : 0;

  // Build local deletion maps (Trash + 30-day permanent-delete tombstones) for symmetric suppression.
  const localDeletedFileAt = new Map<string, number>();
  const localDeletedFolderAt = new Map<string, number>();
  const localDeletedTemplateAt = new Map<string, number>();
  const purgedTrashAt = new Map<string, number>();

  for (const item of effectiveLocalTrash) {
    if (item.kind === "file") {
      recordMaxTimestamp(localDeletedFileAt, item.id, item.deletedAt);
    } else if (item.kind === "template") {
      recordMaxTimestamp(localDeletedTemplateAt, item.id, item.deletedAt);
    } else if (item.kind === "folder") {
      recordMaxTimestamp(localDeletedFolderAt, item.path, item.deletedAt);
      for (const sub of item.subfolders ?? []) recordMaxTimestamp(localDeletedFolderAt, sub, item.deletedAt);
      for (const f of item.files) recordMaxTimestamp(localDeletedFileAt, f.id, item.deletedAt);
    }
  }

  for (const tomb of activeTombstones) {
    recordMaxTimestamp(purgedTrashAt, `${tomb.kind}:${tomb.id}`, tomb.deletedAt);
    if (tomb.kind === "file") {
      recordMaxTimestamp(localDeletedFileAt, tomb.id, tomb.deletedAt);
    } else if (tomb.kind === "template") {
      recordMaxTimestamp(localDeletedTemplateAt, tomb.id, tomb.deletedAt);
    } else if (tomb.kind === "folder") {
      if (tomb.path) {
        recordMaxTimestamp(localDeletedFolderAt, tomb.path, tomb.deletedAt);
        recordMaxTimestamp(purgedTrashAt, `folder-path:${tomb.path}`, tomb.deletedAt);
      }
      for (const sub of tomb.subfolders ?? []) recordMaxTimestamp(localDeletedFolderAt, sub, tomb.deletedAt);
      for (const fid of tomb.fileIds ?? []) recordMaxTimestamp(localDeletedFileAt, fid, tomb.deletedAt);
    }
  }

  const cloudTrashedFileDeletedAt = new Map<string, number>();
  const cloudTrashedTemplateDeletedAt = new Map<string, number>();
  const cloudTrashedFolderDeletedAt = new Map<string, number>();
  for (const item of cloudTrash) {
    if (item.kind === "file") {
      recordMaxTimestamp(cloudTrashedFileDeletedAt, item.id, item.deletedAt);
    } else if (item.kind === "template") {
      recordMaxTimestamp(cloudTrashedTemplateDeletedAt, item.id, item.deletedAt);
    } else if (item.kind === "folder") {
      recordMaxTimestamp(cloudTrashedFolderDeletedAt, item.path, item.deletedAt);
      for (const sub of item.subfolders ?? []) recordMaxTimestamp(cloudTrashedFolderDeletedAt, sub, item.deletedAt);
      for (const f of item.files) recordMaxTimestamp(cloudTrashedFileDeletedAt, f.id, item.deletedAt);
    }
  }

  let needsUpload = false;
  let conflictCount = 0;

  // Suppress cloud files matched by local Trash / purge tombstones using timestamp-wins semantics.
  const mergedFiles: IdeFile[] = [];
  for (const cf of cloud.files) {
    const fileDel = localDeletedFileAt.get(cf.id);
    const folderDel = lookupFolderDeletionAt(localDeletedFolderAt, cf.folder);
    const delAt =
      fileDel !== undefined && folderDel !== undefined ? Math.max(fileDel, folderDel) : (fileDel ?? folderDel);
    const itemUpdatedAt = cf.updatedAt ?? cloudFallbackUpdatedAt;
    if (delAt !== undefined && delAt >= itemUpdatedAt) {
      needsUpload = true;
      continue;
    }
    mergedFiles.push({ ...cf });
  }

  const survivingCloudFilesCount = mergedFiles.length;
  const indexById = new Map<string, number>();
  const indexBySig = new Map<string, number>();
  mergedFiles.forEach((f, idx) => {
    indexById.set(f.id, idx);
    indexBySig.set(fileSignature(f), idx);
  });

  const hasLocalDeletionContext = effectiveLocalTrash.length > 0 || activeTombstones.length > 0;

  if (!localIsBlank) {
    for (const localFile of local.files) {
      const matchIdx = indexById.get(localFile.id) ?? indexBySig.get(fileSignature(localFile));
      if (matchIdx === undefined) {
        // Starter placeholder guard: never upload an untouched starter file auto-spawned by deleting
        // the last local file when the cloud workspace still has surviving files.
        // (`autoSpawnedStarterId` is cleared by Compiler on first user edit, so it also covers custom default templates.)
        const isAutoSpawnedPlaceholder =
          (Boolean(options?.autoSpawnedStarterId) &&
            localFile.id === options?.autoSpawnedStarterId &&
            !localFile.folder &&
            localFile.input === "" &&
            localFile.expected === "" &&
            !localFile.history?.length &&
            !localFile.timer) ||
          (local.files.length === 1 && hasLocalDeletionContext && isUntouchedStarterFile(localFile));
        if (isAutoSpawnedPlaceholder && survivingCloudFilesCount > 0) {
          continue;
        }

        // Don't resurrect a file that another device deleted more recently than our last local edit.
        const cloudFileDel = cloudTrashedFileDeletedAt.get(localFile.id);
        const cloudFolderDel = lookupFolderDeletionAt(cloudTrashedFolderDeletedAt, localFile.folder);
        const trashedAt =
          cloudFileDel !== undefined && cloudFolderDel !== undefined
            ? Math.max(cloudFileDel, cloudFolderDel)
            : (cloudFileDel ?? cloudFolderDel);
        if (trashedAt !== undefined && trashedAt >= (localFile.updatedAt ?? 0)) {
          continue;
        }
        mergedFiles.push(localFile);
        indexById.set(localFile.id, mergedFiles.length - 1);
        indexBySig.set(fileSignature(localFile), mergedFiles.length - 1);
        needsUpload = true;
        continue;
      }

      const cloudFile = mergedFiles[matchIdx];
      const combinedHistory = mergeHistories(cloudFile.history, localFile.history);
      const historyChanged = !historiesEqual(combinedHistory, cloudFile.history);
      const mergedTimer = mergeTimers(cloudFile.timer, localFile.timer, now);
      const timerChanged = JSON.stringify(mergedTimer ?? null) !== JSON.stringify(cloudFile.timer ?? null);

      if (sameFileContent(cloudFile, localFile)) {
        const localTime = localFile.updatedAt ?? 0;
        const cloudTime = cloudFile.updatedAt ?? 0;
        const localNewerMeta = localTime > cloudTime;
        const nextName = localNewerMeta ? localFile.name : cloudFile.name;
        const nextFolder = localNewerMeta ? localFile.folder : cloudFile.folder;
        const metaChanged = nextName !== cloudFile.name || nextFolder !== cloudFile.folder;
        const updatedAt = Math.max(cloudTime, localTime) || undefined;
        mergedFiles[matchIdx] = {
          ...cloudFile,
          name: nextName,
          ...(nextFolder ? { folder: nextFolder } : { folder: undefined }),
          ...(updatedAt !== undefined ? { updatedAt } : {}),
          ...(combinedHistory ? { history: combinedHistory } : {}),
          ...(mergedTimer ? { timer: mergedTimer } : {}),
        };
        if (historyChanged || timerChanged || metaChanged) needsUpload = true;
        continue;
      }

      // Content differs: if one side is just the untouched starter template, keep the side with real code.
      const cloudStarter = isStarterCode(cloudFile);
      const localStarter = isStarterCode(localFile);
      if (cloudStarter && !localStarter) {
        mergedFiles[matchIdx] = {
          ...localFile,
          id: cloudFile.id,
          updatedAt: Math.max(localFile.updatedAt ?? now, cloudFile.updatedAt ?? 0),
          ...(combinedHistory ? { history: combinedHistory } : {}),
          ...(mergedTimer ? { timer: mergedTimer } : {}),
        };
        needsUpload = true;
        continue;
      }
      if (!cloudStarter && localStarter) {
        mergedFiles[matchIdx] = {
          ...cloudFile,
          ...(combinedHistory ? { history: combinedHistory } : {}),
          ...(mergedTimer ? { timer: mergedTimer } : {}),
        };
        if (historyChanged || timerChanged) needsUpload = true;
        continue;
      }

      // Both sides have real, diverged code: newer timestamp wins, and the other version is preserved chronologically in history.
      const localTime = localFile.updatedAt ?? 0;
      const cloudTime = cloudFile.updatedAt ?? 0;
      const localWins = localTime > cloudTime;
      const winner = localWins ? { ...localFile, id: cloudFile.id } : { ...cloudFile };
      const loser = localWins ? cloudFile : localFile;

      let finalHistory = combinedHistory;
      const codeDiverged = loser.code !== winner.code || loser.language !== winner.language;
      if (codeDiverged && loser.code.trim()) {
        const loserSnapshotAt = loser.updatedAt ?? Math.max(1, now - 1);
        const conflictEntry: IdeFileRevision = {
          id: `conflict-${loserSnapshotAt.toString(36)}-${loser.id.slice(0, 6)}`,
          at: Math.floor(loserSnapshotAt),
          code: loser.code,
          language: loser.language,
          reason: "conflict",
        };
        finalHistory = mergeHistories(combinedHistory, [conflictEntry]);
        conflictCount++;
      }

      mergedFiles[matchIdx] = {
        ...winner,
        updatedAt: Math.max(localTime, cloudTime, now),
        ...(finalHistory ? { history: finalHistory } : {}),
        ...(mergedTimer ? { timer: mergedTimer } : {}),
      };
      needsUpload = true;
    }
  }

  // Cap merged files to MAX_CLOUD_FILES (keeping most-recently-updated files) so cloud PUT never fails with HTTP 400.
  const finalFiles =
    mergedFiles.length <= MAX_CLOUD_FILES
      ? mergedFiles
      : [...mergedFiles]
          .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
          .slice(0, MAX_CLOUD_FILES);

  // Track folders that still hold surviving files (including ancestors) so we never orphan active files.
  const foldersWithSurvivingFiles = new Set<string>();
  for (const f of finalFiles) {
    const clean = normalizeFolder(f.folder);
    if (!clean) continue;
    const parts = clean.split("/");
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      foldersWithSurvivingFiles.add(cur);
    }
  }

  const folderSet = new Set<string>();
  for (const folder of cloud.folders) {
    const clean = normalizeFolder(folder);
    if (!clean) continue;
    const delAt = lookupFolderDeletionAt(localDeletedFolderAt, clean);
    // Empty folders hold no per-folder updatedAt; suppress when locally deleted unless a surviving file lives inside.
    if (delAt !== undefined && !foldersWithSurvivingFiles.has(clean)) {
      needsUpload = true;
      continue;
    }
    folderSet.add(clean);
  }
  for (const folder of local.folders) {
    const clean = normalizeFolder(folder);
    if (!clean) continue;
    // Symmetric guard: do not resurrect an empty folder that another device moved to cloud Trash.
    const cloudDelAt = lookupFolderDeletionAt(cloudTrashedFolderDeletedAt, clean);
    if (cloudDelAt !== undefined && !foldersWithSurvivingFiles.has(clean)) {
      continue;
    }
    if (!folderSet.has(clean)) {
      folderSet.add(clean);
      needsUpload = true;
    }
  }

  const mergedTemplates: IdeTemplate[] = [];
  const tplIdxById = new Map<string, number>();
  for (const ct of cloud.templates) {
    const delAt = localDeletedTemplateAt.get(ct.id);
    const tplUpdatedAt = ct.updatedAt ?? cloudFallbackUpdatedAt;
    if (delAt !== undefined && delAt >= tplUpdatedAt) {
      needsUpload = true;
      continue;
    }
    tplIdxById.set(ct.id, mergedTemplates.length);
    mergedTemplates.push({ ...ct });
  }

  for (const lt of local.templates) {
    const existingIdx = tplIdxById.get(lt.id);
    if (existingIdx !== undefined) {
      const ct = mergedTemplates[existingIdx];
      const localTime = lt.updatedAt ?? 0;
      const cloudTime = ct.updatedAt ?? cloudFallbackUpdatedAt;
      if (
        localTime > cloudTime &&
        (lt.name !== ct.name || lt.code !== ct.code || lt.language !== ct.language || Boolean(lt.isDefault) !== Boolean(ct.isDefault))
      ) {
        mergedTemplates[existingIdx] = { ...lt };
        needsUpload = true;
      }
      continue;
    }
    const cloudTrashedAt = cloudTrashedTemplateDeletedAt.get(lt.id);
    if (cloudTrashedAt !== undefined && cloudTrashedAt >= (lt.updatedAt ?? 0)) {
      continue;
    }
    tplIdxById.set(lt.id, mergedTemplates.length);
    mergedTemplates.push({ ...lt });
    needsUpload = true;
  }

  const mergedFolders = [...folderSet];
  const activeFileById = new Map(finalFiles.map((f) => [f.id, f]));
  const activeTplById = new Map(mergedTemplates.map((t) => [t.id, t]));
  const activeFolderSet = new Set(mergedFolders);

  // Filter cloud Trash against permanent-delete tombstones and locally restored items.
  const survivingCloudTrash: TrashItem[] = [];
  for (const ct of cloudTrash) {
    const purgedAt =
      purgedTrashAt.get(`${ct.kind}:${ct.id}`) ??
      (ct.kind === "folder" ? purgedTrashAt.get(`folder-path:${ct.path}`) : undefined);
    if (purgedAt !== undefined && purgedAt >= ct.deletedAt) {
      needsUpload = true;
      continue;
    }
    if (ct.kind === "file") {
      const activeFile = activeFileById.get(ct.id);
      if (activeFile && (activeFile.updatedAt ?? 0) > ct.deletedAt) {
        needsUpload = true;
        continue;
      }
    } else if (ct.kind === "template") {
      const activeTpl = activeTplById.get(ct.id);
      if (activeTpl && (activeTpl.updatedAt ?? 0) > ct.deletedAt) {
        needsUpload = true;
        continue;
      }
    } else if (ct.kind === "folder") {
      if (activeFolderSet.has(ct.path)) {
        const hasNewerFileInFolder =
          ct.files.length === 0 ||
          finalFiles.some((f) => {
            const nf = normalizeFolder(f.folder);
            return (nf === ct.path || Boolean(nf?.startsWith(`${ct.path}/`))) && (f.updatedAt ?? 0) > ct.deletedAt;
          });
        if (hasNewerFileInFolder) {
          needsUpload = true;
          continue;
        }
      }
    }
    survivingCloudTrash.push(ct);
  }

  const cloudTrashIds = new Set(survivingCloudTrash.map((t) => t.id));
  const extraTrash = localTrash.filter((t) => {
    if (cloudTrashIds.has(t.id)) return false;
    // If a newer remote edit/restore kept this item active, don't keep it in Trash.
    if (t.kind === "file" && activeFileById.has(t.id)) return false;
    if (t.kind === "template" && activeTplById.has(t.id)) return false;
    if (t.kind === "folder" && activeFolderSet.has(t.path)) return false;
    return true;
  });
  if (extraTrash.length > 0) needsUpload = true;

  const mergedTrash = [...survivingCloudTrash, ...extraTrash]
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, MAX_TRASH);

  return {
    files: finalFiles,
    folders: mergedFolders,
    templates: mergedTemplates,
    trash: mergedTrash,
    needsUpload,
    conflictCount,
  };
}

/**
 * Trim oldest per-file history snapshots (and oldest trash entries if still needed)
 * in O(R) time so a workspace payload never exceeds the cloud sync byte budget.
 * Never drops active file code.
 */
export function pruneWorkspaceToBudget(
  snapshot: WorkspaceSnapshot,
  maxBytes = CLOUD_PUT_BUDGET_BYTES,
): WorkspaceSnapshot {
  const byteSize = (data: unknown) => TEXT_ENCODER.encode(JSON.stringify(data)).length;
  let currentBytes = byteSize(snapshot);
  if (currentBytes <= maxBytes) return snapshot;

  const files = snapshot.files.map((f) => ({
    ...f,
    ...(f.history ? { history: [...f.history] } : {}),
  }));
  const trash = [...snapshot.trash];

  // 1. Repeatedly drop the oldest history revision across all files using incremental byte accounting.
  while (currentBytes > maxBytes) {
    let oldestFileIdx = -1;
    let oldestAt = Infinity;
    for (let i = 0; i < files.length; i++) {
      const h = files[i].history;
      if (!h || h.length === 0) continue;
      const tail = h[h.length - 1];
      if (tail.at < oldestAt) {
        oldestAt = tail.at;
        oldestFileIdx = i;
      }
    }
    if (oldestFileIdx === -1) break;
    const h = files[oldestFileIdx].history!;
    const popped = h.pop()!;
    currentBytes -= byteSize(popped) + 1;
    if (h.length === 0) {
      delete files[oldestFileIdx].history;
      currentBytes -= 12;
    }
  }

  // Re-verify exact serialized size before deciding whether to trim trash.
  currentBytes = byteSize({ files, folders: snapshot.folders, templates: snapshot.templates, trash });

  // 2. If still over budget, drop oldest trash entries.
  while (trash.length > 0 && currentBytes > maxBytes) {
    const popped = trash.pop()!;
    currentBytes -= byteSize(popped) + 1;
  }

  return { files, folders: snapshot.folders, templates: snapshot.templates, trash };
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

export type SyncedWorkspaceIndex = {
  filesById: Map<string, string>;
  fileOrder: string[];
  metaFp: string;
};

export function indexSyncedWorkspace(snapshot: WorkspaceSnapshot): SyncedWorkspaceIndex {
  const filesById = new Map<string, string>();
  const fileOrder: string[] = [];
  for (const f of snapshot.files) {
    filesById.set(f.id, JSON.stringify(f));
    fileOrder.push(f.id);
  }
  const metaFp = JSON.stringify({
    folders: snapshot.folders,
    templates: snapshot.templates,
    trash: snapshot.trash,
  });
  return { filesById, fileOrder, metaFp };
}

/**
 * Determine whether `next` can be synced via an incremental `PATCH /api/ide/workspace`
 * (only file edits and/or appended new files; no deletions, reorders, or folder/template/trash changes).
 * Returns the changed/added `IdeFile[]` to upsert, or `null` if a full `PUT` is required.
 */
export function computeWorkspacePatch(
  prev: SyncedWorkspaceIndex | null,
  next: WorkspaceSnapshot,
  nextIndex: SyncedWorkspaceIndex = indexSyncedWorkspace(next),
): IdeFile[] | null {
  if (!prev) return null;
  if (nextIndex.metaFp !== prev.metaFp) return null;
  if (next.files.length < prev.fileOrder.length) return null;

  // Existing files must remain in the same prefix order so PATCH's in-place update + append is exact.
  for (let i = 0; i < prev.fileOrder.length; i++) {
    if (next.files[i].id !== prev.fileOrder[i]) return null;
  }

  const upsertFiles: IdeFile[] = [];
  for (const f of next.files) {
    if (prev.filesById.get(f.id) !== nextIndex.filesById.get(f.id)) {
      upsertFiles.push(f);
    }
  }
  return upsertFiles.length > 0 ? upsertFiles : null;
}

export const GZIP_MIN_BYTES = 2048;

export type EncodedJsonBody = {
  body: string | Uint8Array<ArrayBuffer>;
  contentEncoding?: "gzip";
  byteLength: number;
};

/**
 * Serialize a JSON payload and gzip-compress it via `CompressionStream("gzip")`
 * when >= `GZIP_MIN_BYTES` and compression saves bytes. Falls back to plain JSON string.
 */
export async function buildEncodedJsonBody(payload: unknown): Promise<EncodedJsonBody> {
  const json = JSON.stringify(payload);
  const rawBytes = TEXT_ENCODER.encode(json);
  if (rawBytes.byteLength < GZIP_MIN_BYTES || typeof CompressionStream === "undefined") {
    return { body: json, byteLength: rawBytes.byteLength };
  }
  try {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    const [compressed] = await Promise.all([
      new Response(cs.readable).arrayBuffer().then((buf) => new Uint8Array(buf)),
      writer.write(rawBytes).then(() => writer.close()),
    ]);
    if (compressed.byteLength > 0 && compressed.byteLength < rawBytes.byteLength) {
      return { body: compressed, contentEncoding: "gzip", byteLength: compressed.byteLength };
    }
  } catch {
    // Fall back to uncompressed JSON on any stream error.
  }
  return { body: json, byteLength: rawBytes.byteLength };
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
    const data = (await getRes.json()) as IdeWorkspaceGetResponse;
    if (!data.ok || data.unchanged) return false;
    let cloud = data.workspace ?? null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const baseFiles = cloud?.files ?? [];
      const baseFolders = cloud?.folders ?? [];
      const baseTemplates = cloud?.templates ?? [];
      const existingTrash = normalizeTrashList(cloud?.trash, Date.now());
      const nextTrash = [roomItem, ...existingTrash.filter((t) => t.id !== roomItem.id)].slice(0, MAX_TRASH);

      const encoded = await buildEncodedJsonBody({
        files: baseFiles,
        folders: baseFolders,
        templates: baseTemplates,
        trash: nextTrash,
        ...(cloud?.version !== undefined ? { expectedVersion: cloud.version } : {}),
      } satisfies IdeWorkspacePayload);
      const putRes = await fetch(url, {
        method: "PUT",
        ...(encoded.byteLength <= 60_000 ? { keepalive: true } : {}),
        headers: {
          "content-type": "application/json",
          ...(encoded.contentEncoding ? { "content-encoding": encoded.contentEncoding } : {}),
          authorization: `Bearer ${token}`,
        },
        body: encoded.body,
      });
      if (putRes.ok) return true;
      if (putRes.status === 409 && attempt === 0) {
        const conflict = (await putRes.json().catch(() => null)) as IdeWorkspaceWriteResponse | null;
        if (conflict && !conflict.ok && conflict.conflict && conflict.workspace) {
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
