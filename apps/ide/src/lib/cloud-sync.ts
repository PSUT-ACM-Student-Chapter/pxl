import { TEMPLATES, timerTotal, type TimerState } from "./ide";
import { mergeHistories, normalizeFolder, recordRevision, type IdeFile, type IdeTemplate, type TrashedFile } from "./workspace";

export type CloudSyncStatus = "idle" | "loading" | "saving" | "synced" | "offline";

export const CLOUD_PUT_BUDGET_BYTES = 1_400_000;
const MAX_TRASH = 20;
const TRASH_TTL_MS = 30 * 86_400_000;

export type CloudWorkspaceData = {
  files: IdeFile[];
  folders: string[];
  templates: IdeTemplate[];
  trash?: TrashedFile[];
  version: number;
  updatedAt?: string;
};

export function workspaceEndpointUrl(arenaOrigin: string): string {
  return `${arenaOrigin.replace(/\/+$/, "")}/api/ide/workspace`;
}

function isStarterCode(file: IdeFile): boolean {
  const trimmed = file.code.trim();
  return trimmed === "" || trimmed === TEMPLATES[file.language].trim();
}

/** True when local storage only holds the initial untouched single starter file. */
export function isDefaultBlankWorkspace(
  files: readonly IdeFile[],
  folders: readonly string[],
  templates: readonly IdeTemplate[],
  trash: readonly TrashedFile[] = [],
): boolean {
  if (folders.length > 0 || templates.length > 0 || trash.length > 0) return false;
  if (files.length !== 1) return false;
  const f = files[0];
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

function fileSignature(f: IdeFile): string {
  return `${normalizeFolder(f.folder) ?? ""}::${f.name.toLowerCase()}`;
}

function sameFileContent(a: IdeFile, b: IdeFile): boolean {
  return a.code === b.code && a.language === b.language && a.input === b.input && a.expected === b.expected;
}

function mergeTimers(a: TimerState | undefined, b: TimerState | undefined, now: number): TimerState | undefined {
  if (!a) return b;
  if (!b) return a;
  return timerTotal(b, now) > timerTotal(a, now) ? b : a;
}

function mergeTrashLists(
  cloudTrash: readonly TrashedFile[] | undefined,
  localTrash: readonly TrashedFile[] | undefined,
  activeFileIds: ReadonlySet<string>,
  now: number,
): { trash: TrashedFile[]; changed: boolean } {
  const cutoff = now - TRASH_TTL_MS;
  const byId = new Map<string, TrashedFile>();
  for (const item of [...(cloudTrash ?? []), ...(localTrash ?? [])]) {
    if (!item || !item.id || item.deletedAt < cutoff || activeFileIds.has(item.id)) continue;
    const prev = byId.get(item.id);
    if (!prev || item.deletedAt > prev.deletedAt) byId.set(item.id, item);
  }
  const merged = Array.from(byId.values())
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, MAX_TRASH);
  const changed = JSON.stringify(merged) !== JSON.stringify(cloudTrash ?? []);
  return { trash: merged, changed };
}

/**
 * Merge cloud workspace with local browser workspace without losing local-only or diverged edits:
 * - If cloud is empty, keeps local files and marks `needsUpload: true`.
 * - If local is the untouched starter workspace, adopts cloud cleanly.
 * - For files present on both sides (matched by id or folder+name):
 *   - Identical content: merges revision histories, picks the richer timer, and takes the newest `updatedAt`.
 *   - One side is untouched starter and the other has real code: real code wins.
 *   - Both sides have different real code: newer `updatedAt` wins (cloud wins on tie),
 *     and the losing version is preserved in `history` with `reason: "conflict"`.
 * - Local-only files, folders, templates, and trash are merged and uploaded.
 */
export function mergeWorkspaces(
  local: { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash?: TrashedFile[] },
  cloud: CloudWorkspaceData | null,
  now = Date.now(),
): {
  files: IdeFile[];
  folders: string[];
  templates: IdeTemplate[];
  trash: TrashedFile[];
  needsUpload: boolean;
  conflictCount: number;
} {
  const localTrash = local.trash ?? [];
  if (!cloud || cloud.files.length === 0) {
    const activeIds = new Set(local.files.map((f) => f.id));
    const { trash } = mergeTrashLists(cloud?.trash, localTrash, activeIds, now);
    return {
      files: local.files,
      folders: local.folders,
      templates: local.templates,
      trash,
      needsUpload: !isDefaultBlankWorkspace(local.files, local.folders, local.templates, trash),
      conflictCount: 0,
    };
  }

  const localIsBlank = isDefaultBlankWorkspace(local.files, local.folders, local.templates, localTrash);
  if (localIsBlank) {
    return {
      files: cloud.files,
      folders: cloud.folders,
      templates: cloud.templates,
      trash: cloud.trash ?? [],
      needsUpload: false,
      conflictCount: 0,
    };
  }

  const mergedFiles: IdeFile[] = cloud.files.map((f) => ({ ...f }));
  const indexById = new Map<string, number>();
  const indexBySig = new Map<string, number>();
  mergedFiles.forEach((f, idx) => {
    indexById.set(f.id, idx);
    indexBySig.set(fileSignature(f), idx);
  });

  let needsUpload = false;
  let conflictCount = 0;

  for (const localFile of local.files) {
    const matchIdx = indexById.get(localFile.id) ?? indexBySig.get(fileSignature(localFile));
    if (matchIdx === undefined) {
      mergedFiles.push(localFile);
      indexById.set(localFile.id, mergedFiles.length - 1);
      indexBySig.set(fileSignature(localFile), mergedFiles.length - 1);
      needsUpload = true;
      continue;
    }

    const cloudFile = mergedFiles[matchIdx];
    const combinedHistory = mergeHistories(cloudFile.history, localFile.history);
    const historyChanged = JSON.stringify(combinedHistory ?? []) !== JSON.stringify(cloudFile.history ?? []);

    if (sameFileContent(cloudFile, localFile)) {
      const updatedAt = Math.max(cloudFile.updatedAt ?? 0, localFile.updatedAt ?? 0) || undefined;
      const mergedTimer = mergeTimers(cloudFile.timer, localFile.timer, now);
      const timerChanged = JSON.stringify(mergedTimer ?? null) !== JSON.stringify(cloudFile.timer ?? null);
      mergedFiles[matchIdx] = {
        ...cloudFile,
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        ...(combinedHistory ? { history: combinedHistory } : {}),
        ...(mergedTimer ? { timer: mergedTimer } : {}),
      };
      if (historyChanged || timerChanged) needsUpload = true;
      continue;
    }

    // Content differs: if one side is just the untouched starter template, keep the side with real code.
    const cloudStarter = isStarterCode(cloudFile);
    const localStarter = isStarterCode(localFile);
    if (cloudStarter && !localStarter) {
      const mergedTimer = mergeTimers(cloudFile.timer, localFile.timer, now);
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
      const mergedTimer = mergeTimers(cloudFile.timer, localFile.timer, now);
      const timerChanged = JSON.stringify(mergedTimer ?? null) !== JSON.stringify(cloudFile.timer ?? null);
      mergedFiles[matchIdx] = {
        ...cloudFile,
        ...(combinedHistory ? { history: combinedHistory } : {}),
        ...(mergedTimer ? { timer: mergedTimer } : {}),
      };
      if (historyChanged || timerChanged) needsUpload = true;
      continue;
    }

    // Both sides have real, diverged code: newer timestamp wins, and the other version is preserved in history.
    const localTime = localFile.updatedAt ?? 0;
    const cloudTime = cloudFile.updatedAt ?? 0;
    const localWins = localTime > cloudTime;
    const winner = localWins ? { ...localFile, id: cloudFile.id } : { ...cloudFile };
    const loser = localWins ? cloudFile : localFile;
    const mergedTimer = winner.timer ?? loser.timer;

    const withMergedHistory: IdeFile = {
      ...winner,
      updatedAt: Math.max(localTime, cloudTime, now),
      ...(combinedHistory ? { history: combinedHistory } : {}),
      ...(mergedTimer ? { timer: mergedTimer } : {}),
    };

    const loserSnapshotAt = loser.updatedAt ?? Math.max(1, now - 1);
    const preserved =
      loser.code !== winner.code || loser.language !== winner.language
        ? recordRevision(
            { ...withMergedHistory, code: loser.code, language: loser.language },
            "conflict",
            loserSnapshotAt,
            `conflict-${loserSnapshotAt.toString(36)}-${loser.id.slice(0, 6)}`,
          )
        : withMergedHistory;

    mergedFiles[matchIdx] = {
      ...withMergedHistory,
      ...(preserved.history ? { history: preserved.history } : {}),
    };
    needsUpload = true;
    if (loser.code !== winner.code || loser.language !== winner.language) {
      conflictCount++;
    }
  }

  const folderSet = new Set<string>(cloud.folders);
  for (const folder of local.folders) {
    if (!folderSet.has(folder)) {
      folderSet.add(folder);
      needsUpload = true;
    }
  }

  const tplIds = new Set(cloud.templates.map((t) => t.id));
  const extraTemplates = local.templates.filter((t) => !tplIds.has(t.id));
  if (extraTemplates.length > 0) needsUpload = true;

  const activeIds = new Set(mergedFiles.map((f) => f.id));
  const mergedTrash = mergeTrashLists(cloud.trash, localTrash, activeIds, now);
  if (mergedTrash.changed) needsUpload = true;

  return {
    files: mergedFiles,
    folders: [...folderSet],
    templates: [...cloud.templates, ...extraTemplates],
    trash: mergedTrash.trash,
    needsUpload,
    conflictCount,
  };
}

/**
 * Trim oldest per-file history snapshots (and oldest trash entries if still needed)
 * so a workspace payload never exceeds the cloud sync byte budget.
 * Never drops active file code.
 */
export function pruneWorkspaceToBudget(
  snapshot: { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash?: TrashedFile[] },
  maxBytes = CLOUD_PUT_BUDGET_BYTES,
): { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash: TrashedFile[] } {
  const byteSize = (data: unknown) => new TextEncoder().encode(JSON.stringify(data)).length;
  const base = {
    files: snapshot.files,
    folders: snapshot.folders,
    templates: snapshot.templates,
    trash: snapshot.trash ?? [],
  };
  if (byteSize(base) <= maxBytes) return base;

  const files = base.files.map((f) => ({
    ...f,
    ...(f.history ? { history: [...f.history] } : {}),
  }));
  const trash = [...base.trash];

  // 1. Repeatedly drop the oldest history revision across all files.
  while (byteSize({ files, folders: base.folders, templates: base.templates, trash }) > maxBytes) {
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
    h.pop();
    if (h.length === 0) delete files[oldestFileIdx].history;
  }

  // 2. If still over budget, drop oldest trash entries.
  while (trash.length > 0 && byteSize({ files, folders: base.folders, templates: base.templates, trash }) > maxBytes) {
    trash.pop();
  }

  return { files, folders: base.folders, templates: base.templates, trash };
}

/** Stable fingerprint to skip redundant PUTs when nothing actually changed. */
export function workspaceFingerprint(
  files: readonly IdeFile[],
  folders: readonly string[],
  templates: readonly IdeTemplate[],
  trash: readonly TrashedFile[] = [],
): string {
  return JSON.stringify({ files, folders, templates, trash });
}
