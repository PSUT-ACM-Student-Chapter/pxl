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

function isStarterCode(file: IdeFile): boolean {
  const trimmed = file.code.trim();
  return trimmed === "" || trimmed === TEMPLATES[file.language].trim();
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

/**
 * Merge cloud workspace with local browser workspace without losing local-only or diverged edits:
 * - If cloud is empty, keeps local files/folders/templates/trash and marks `needsUpload: true`.
 * - If local is the untouched starter workspace, adopts cloud cleanly.
 * - For files present on both sides (matched by id or folder+name):
 *   - Identical content: merges histories, picks richer timer, keeps name/folder from newer `updatedAt`.
 *   - One side is untouched starter and the other has real code: real code wins.
 *   - Both sides have different real code: newer `updatedAt` wins (cloud wins on tie),
 *     and the losing version is preserved chronologically in `history` with `reason: "conflict"`.
 * - Files deleted on another device (`cloudTrash` newer than `localFile.updatedAt`) are not resurrected.
 * - Caps merged files to `MAX_CLOUD_FILES` so sync can never fail with HTTP 400.
 */
export function mergeWorkspaces(
  local: { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash?: TrashItem[] },
  cloud: CloudWorkspaceData | null,
  now = Date.now(),
): WorkspaceSnapshot & { needsUpload: boolean; conflictCount: number } {
  const localTrash = normalizeTrashList(local.trash, now);
  const cloudTrash = normalizeTrashList(cloud?.trash, now);
  const cloudHasContent = Boolean(
    cloud && (cloud.files.length > 0 || cloud.folders.length > 0 || cloud.templates.length > 0 || cloudTrash.length > 0),
  );

  if (!cloud || !cloudHasContent) {
    return {
      files: local.files.slice(0, MAX_CLOUD_FILES),
      folders: local.folders,
      templates: local.templates,
      trash: localTrash,
      needsUpload: !isDefaultBlankWorkspace(local.files, local.folders, local.templates, localTrash),
      conflictCount: 0,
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
      conflictCount: 0,
    };
  }

  const cloudTrashedFileDeletedAt = new Map<string, number>();
  for (const item of cloudTrash) {
    if (item.kind === "file") cloudTrashedFileDeletedAt.set(item.id, item.deletedAt);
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

  if (!localIsBlank) {
    for (const localFile of local.files) {
      const matchIdx = indexById.get(localFile.id) ?? indexBySig.get(fileSignature(localFile));
      if (matchIdx === undefined) {
        // Don't resurrect a file that another device deleted more recently than our last local edit.
        const trashedAt = cloudTrashedFileDeletedAt.get(localFile.id);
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

  const mergedFolders = [...folderSet];
  const mergedTemplates = [...cloud.templates, ...extraTemplates];

  const activeFileIds = new Set(finalFiles.map((f) => f.id));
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
  if (extraTrash.length > 0) needsUpload = true;

  const mergedTrash = [...cloudTrash, ...extraTrash]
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
