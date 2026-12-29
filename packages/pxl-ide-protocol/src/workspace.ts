// Shared wire limits and payload types for PXL IDE cloud workspace sync (`/api/ide/workspace`).
// Zero runtime dependencies.

import type { Language, TimerState } from "./ide";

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

/** Client-side PUT payload budget (stays safely under Arena's `maxTotalBytes` 1.5 MB cap). */
export const CLOUD_PUT_BUDGET_BYTES = 1_400_000;
export const MAX_CLOUD_FILES = IDE_WORKSPACE_LIMITS.maxFiles;
export const LEGACY_ARCHIVE_FOLDER = "Arena Archive";

export const IDE_REVISION_REASONS = ["auto", "run", "template", "reset", "restore", "conflict"] as const;
export type IdeRevisionReason = (typeof IDE_REVISION_REASONS)[number];
const IDE_REVISION_REASON_SET = new Set<string>(IDE_REVISION_REASONS);
export const isIdeRevisionReason = (v: unknown): v is IdeRevisionReason =>
  typeof v === "string" && IDE_REVISION_REASON_SET.has(v);

/** Normalize a virtual folder path (" /dp//trees/ " -> "dp/trees", "" or non-string -> undefined). */
export function normalizeFolderPath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const parts = raw
    .split(/[\\/]+/)
    .map((p) => p.trim().replace(/^\.+$/, "").slice(0, 32))
    .filter(Boolean)
    .slice(0, 4);
  return parts.length ? parts.join("/") : undefined;
}

export type IdeLineDelta = {
  /** 0-based start line index in the newer (base) revision. */
  s: number;
  /** Number of lines to delete starting at `s` in the newer (base) revision. */
  d: number;
  /** Replacement lines to splice in to reconstruct this older revision. */
  i: string[];
};

export type IdeFileRevision = {
  id: string;
  at: number;
  code: string;
  language: Language;
  reason?: IdeRevisionReason;
  /**
   * Optional line-level hunk delta reconstructing this revision from `history[idx - 1].code`.
   * When present, `code` is `""` and callers reconstruct full text on demand.
   * `history[0]` is always stored as a full `code` anchor without `delta`.
   */
  delta?: IdeLineDelta;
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
  /** Synced per-file stopwatch state (accumulated ms + running start timestamp). */
  timer?: TimerState;
};

export type IdeTemplate = {
  id: string;
  name: string;
  language: Language;
  code: string;
  isDefault?: boolean;
  /** Epoch ms of last edit/restore, used for timestamp-wins trash/sync resolution. */
  updatedAt?: number;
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

export type IdeWorkspacePayload = {
  files: IdeFile[];
  folders: string[];
  templates: IdeTemplate[];
  trash?: TrashItem[];
  expectedVersion?: number;
};

export type IdeWorkspacePatchPayload = {
  upsertFiles: IdeFile[];
  expectedVersion: number;
};

export type IdeWorkspaceGetResponse =
  | {
      ok: true;
      unchanged: true;
      version: number;
      readOnly?: boolean;
      policyMessage?: string | null;
    }
  | {
      ok: true;
      unchanged?: false;
      workspace: CloudWorkspaceData | null;
      legacyImported?: number;
      readOnly?: boolean;
      policyMessage?: string | null;
    }
  | { ok: false; error: string };

export type IdeWorkspaceWriteResponse =
  | {
      ok: true;
      version: number;
      updatedAt: string;
    }
  | {
      ok: false;
      conflict: true;
      workspace: CloudWorkspaceData | null;
      error?: string;
    }
  | {
      ok: false;
      error: string;
      readOnly?: boolean;
      conflict?: false;
    };
