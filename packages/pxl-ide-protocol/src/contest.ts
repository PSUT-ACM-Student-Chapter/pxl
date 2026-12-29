// Shared wire contracts and deterministic restriction helpers for PXL IDE Contest Mode
// (`/api/ide/contest/active`, `/api/ide/contest/events`). Zero runtime dependencies.

export const IDE_CONTEST_EVENT_TYPES = [
  "external_paste",
  "cross_tab_ide_paste",
  "internal_paste",
  "code_burst",
  "tab_switch",
  "window_blur",
  "upload_attempt",
  "share_import",
  "devtools_open",
  "template_insert",
  "code_run",
  "session_join",
] as const;

export type IdeContestEventType = (typeof IDE_CONTEST_EVENT_TYPES)[number];

export type IdeContestScope = "global" | "users" | "track" | "minidiv" | "duel" | "tournament" | "icpc";

export const IDE_SNAPSHOT_REASONS = ["periodic", "run", "paste", "final"] as const;
export type IdeSnapshotReason = (typeof IDE_SNAPSHOT_REASONS)[number];

/** Configurable PXL IDE features that admins or judges can disable during Contest Mode. */
export type IdeContestRestrictions = {
  disableShare: boolean;
  disableUpload: boolean;
  disableDownload: boolean;
  disableTemplates: boolean;
  disableExternalPaste: boolean;
  disablePresent: boolean;
};

/** Default restrictions applied when creating a new Contest Mode session in Arena. */
export const DEFAULT_IDE_CONTEST_RESTRICTIONS: IdeContestRestrictions = {
  disableShare: true,
  disableUpload: true,
  disableDownload: false,
  disableTemplates: false,
  disableExternalPaste: false,
  disablePresent: false,
};

/** Fully unrestricted IDE baseline (used when no contest restriction applies). */
export const NO_IDE_RESTRICTIONS: IdeContestRestrictions = {
  disableShare: false,
  disableUpload: false,
  disableDownload: false,
  disableTemplates: false,
  disableExternalPaste: false,
  disablePresent: false,
};

export const IDE_RESTRICTION_OPTIONS: ReadonlyArray<{
  key: keyof IdeContestRestrictions;
  label: string;
  hint: string;
}> = [
  { key: "disableShare", label: "Disable Share & Live Rooms", hint: "Hides Share button, Alt+S, snapshot links & multi-user rooms" },
  { key: "disableUpload", label: "Disable File Upload", hint: "Blocks uploading local .cpp/.java/.py files and drag-and-drop" },
  { key: "disableDownload", label: "Disable File Download", hint: "Blocks downloading source files from the IDE" },
  { key: "disableTemplates", label: "Disable Templates", hint: "Locks custom templates tab & template save/reset" },
  { key: "disableExternalPaste", label: "Block External Paste", hint: "Prevents pasting code copied outside PXL IDE (internal copy/paste still works)" },
  { key: "disablePresent", label: "Disable Presentation Mode", hint: "Hides Presentation Mode button & Alt+P" },
];

/** Fill missing restriction flags with Arena's contest defaults. */
export function normalizeIdeRestrictions(raw: Partial<IdeContestRestrictions> | null | undefined): IdeContestRestrictions {
  return {
    disableShare: typeof raw?.disableShare === "boolean" ? raw.disableShare : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableShare,
    disableUpload: typeof raw?.disableUpload === "boolean" ? raw.disableUpload : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableUpload,
    disableDownload: typeof raw?.disableDownload === "boolean" ? raw.disableDownload : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableDownload,
    disableTemplates: typeof raw?.disableTemplates === "boolean" ? raw.disableTemplates : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableTemplates,
    disableExternalPaste:
      typeof raw?.disableExternalPaste === "boolean"
        ? raw.disableExternalPaste
        : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableExternalPaste,
    disablePresent: typeof raw?.disablePresent === "boolean" ? raw.disablePresent : DEFAULT_IDE_CONTEST_RESTRICTIONS.disablePresent,
  };
}

/** Combine zero or more active restriction sets (logical OR: if any active contest locks a feature, it is locked). */
export function mergeIdeRestrictions(
  ...sources: Array<Partial<IdeContestRestrictions> | null | undefined>
): IdeContestRestrictions {
  const out: IdeContestRestrictions = { ...NO_IDE_RESTRICTIONS };
  for (const s of sources) {
    if (!s) continue;
    if (s.disableShare) out.disableShare = true;
    if (s.disableUpload) out.disableUpload = true;
    if (s.disableDownload) out.disableDownload = true;
    if (s.disableTemplates) out.disableTemplates = true;
    if (s.disableExternalPaste) out.disableExternalPaste = true;
    if (s.disablePresent) out.disablePresent = true;
  }
  return out;
}

export type ArenaUser = {
  id: string;
  handle: string | null;
  name: string;
};

export type ActiveContestSession = {
  id: string;
  title: string;
  scope: IdeContestScope;
  joinCode: string;
  startsAt: string;
  endsAt: string;
  strictMode?: boolean;
  disableUpload: boolean;
  restrictions?: Partial<IdeContestRestrictions>;
};

export type IdePolicyFeatureWire = {
  access?: "full" | "read_only" | "hidden";
  mode?: "enabled" | "targeted" | "read_only" | "disabled";
  visible?: boolean;
  canWrite?: boolean;
  readOnly?: boolean;
  message?: string | null;
};

export type IdePolicyWirePayload = {
  features?: Record<string, IdePolicyFeatureWire>;
  caps?: string[];
};

export type ContestPollResult = {
  ok: boolean;
  authenticated: boolean;
  user: ArenaUser | null;
  activeSession: ActiveContestSession | null;
  globalContestOpen: boolean;
  idePolicy?: IdePolicyWirePayload;
};

export type IdeSessionResponse =
  | {
      ok: true;
      authenticated: true;
      token: string;
      expiresAt: string;
      user: ArenaUser;
    }
  | {
      ok: true;
      authenticated: false;
      token: null;
      expiresAt: null;
      user: null;
    }
  | {
      ok: false;
      error: string;
    };

export type IdeContestEventMeta = {
  chars?: number;
  lines?: number;
  snippet?: string;
  blurGapMs?: number;
  awayMs?: number;
  fileName?: string;
  language?: string;
  templateName?: string;
  reason?: string;
};

export type ContestEventPayload = {
  type: IdeContestEventType;
  at: string;
  meta?: IdeContestEventMeta;
};

export type ContestSnapshotPayload = {
  fileName: string;
  language: string;
  code: string;
  reason: IdeSnapshotReason;
  at: string;
};

export type ContestEventsBatchRequest = {
  sessionId: string;
  clientInstanceId: string;
  events: ContestEventPayload[];
  snapshots?: ContestSnapshotPayload[];
};

export type ContestEventsBatchResponse =
  | { ok: true; active: boolean; endsAt?: string | null }
  | { ok: false; active?: false; error: string };
