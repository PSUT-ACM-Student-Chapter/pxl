"use client";

import { useState } from "react";
import type { CollabState } from "@/lib/collab-client";
import { isStaff, type ArenaProfile, type CollabRole, type DefaultRole, type JoinMode, type RoomInfo } from "@/lib/collab-doc";

function ArenaTag({ arena }: { arena?: ArenaProfile | null }) {
  if (!arena?.handle && !arena?.kind) return null;
  return (
    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink/70">
      {arena.handle &&
        (arena.profileUrl ? (
          <a
            href={arena.profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-acm hover:underline"
            title="Open PXL Arena profile"
          >
            @{arena.handle} ↗
          </a>
        ) : (
          <span className="text-acm">@{arena.handle}</span>
        ))}
      {arena.kind && <span className="border border-line/30 bg-panel px-1 text-[10px] capitalize">{arena.kind}</span>}
    </span>
  );
}

export type CreateRoomOptions = {
  seedCurrentTabs: boolean;
  title: string;
  ownerName: string;
  joinMode: JoinMode;
  defaultRole: DefaultRole;
  password: string;
};

/**
 * Unified Share modal for solo mode:
 * - "Live room": real-time multi-user workspace (all tabs, cursors, shared runs)
 * - "Snapshot link": static one-time link to the current file only (#c=…)
 */
export function ShareModal({
  fileName,
  fileLangLabel,
  fileCount,
  defaultName,
  arenaName,
  busy,
  error,
  collabAccess = "full",
  collabMessage = null,
  shareLinksAccess = "full",
  shareLinksMessage = null,
  onClose,
  onCopySnapshot,
  onCreateRoom,
}: {
  fileName: string;
  fileLangLabel: string;
  fileCount: number;
  defaultName: string;
  arenaName: string | null;
  busy: boolean;
  error: string | null;
  collabAccess?: "full" | "read_only" | "hidden";
  collabMessage?: string | null;
  shareLinksAccess?: "full" | "hidden";
  shareLinksMessage?: string | null;
  onClose: () => void;
  onCopySnapshot: () => Promise<void>;
  onCreateRoom: (opts: CreateRoomOptions) => void;
}) {
  const collabCanCreate = collabAccess === "full";
  const shareLinksAllowed = shareLinksAccess === "full";
  const [tab, setTab] = useState<"live" | "snapshot">(!collabCanCreate && shareLinksAllowed ? "snapshot" : "live");
  const [seedCurrentTabs, setSeedCurrentTabs] = useState(true);
  const [title, setTitle] = useState("Shared Workspace");
  const [ownerName, setOwnerName] = useState(arenaName || defaultName || "");
  const [joinMode, setJoinMode] = useState<JoinMode>("open");
  const [defaultRole, setDefaultRole] = useState<DefaultRole>("editor");
  const [usePasscode, setUsePasscode] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [copiedSnapshot, setCopiedSnapshot] = useState(false);

  const submitLive = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !collabCanCreate) return;
    onCreateRoom({
      seedCurrentTabs,
      title: title.trim() || "Shared Workspace",
      ownerName: ownerName.trim() || "Host",
      joinMode,
      defaultRole,
      password: usePasscode ? passcode : "",
    });
  };

  const handleCopySnapshot = async () => {
    if (!shareLinksAllowed) return;
    await onCopySnapshot();
    setCopiedSnapshot(true);
    setTimeout(() => setCopiedSnapshot(false), 2000);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Share workspace" className="fixed inset-0 z-50 grid place-items-center bg-navy/65 p-4 backdrop-blur-[1px]" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md border-[3px] border-line bg-panel p-5 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]"
      >
        <div className="flex items-center justify-between border-b-2 border-line/25 pb-2.5">
          <h2 className="font-pixel text-[10px] tracking-widest text-title">SHARE</h2>
          <button type="button" onClick={onClose} className="px-1.5 py-0.5 font-mono text-xs text-ink/70 hover:text-ink hover:underline">
            close
          </button>
        </div>

        {/* Mode switch */}
        <div
          role="tablist"
          aria-label="Share type"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              setTab((cur) => (cur === "live" ? "snapshot" : "live"));
            }
          }}
          className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs"
        >
          <button
            id="share-tab-live"
            type="button"
            role="tab"
            aria-selected={tab === "live"}
            aria-controls="share-panel-live"
            onClick={() => setTab("live")}
            className={`border-2 px-3 py-2 text-left transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${tab === "live" ? "border-acm bg-acm/15 font-semibold text-title" : "border-line/40 bg-surface hover:border-line"} ${!collabCanCreate ? "opacity-75" : ""}`}
          >
            <div className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${collabCanCreate ? "bg-phosphor" : "bg-amber"}`} />
              <span>Live room</span>
            </div>
            <div className="mt-0.5 text-[11px] font-normal text-ink/70">
              {collabAccess === "read_only" ? "Read-only right now" : collabAccess === "hidden" ? "Currently paused" : "Code together in real time"}
            </div>
          </button>
          <button
            id="share-tab-snapshot"
            type="button"
            role="tab"
            aria-selected={tab === "snapshot"}
            aria-controls="share-panel-snapshot"
            onClick={() => setTab("snapshot")}
            className={`border-2 px-3 py-2 text-left transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${tab === "snapshot" ? "border-acm bg-acm/15 font-semibold text-title" : "border-line/40 bg-surface hover:border-line"} ${!shareLinksAllowed ? "opacity-75" : ""}`}
          >
            <div>Snapshot link</div>
            <div className="mt-0.5 text-[11px] font-normal text-ink/70">
              {shareLinksAllowed ? "Static copy of this file" : "Currently paused"}
            </div>
          </button>
        </div>

        {tab === "snapshot" ? (
          <div id="share-panel-snapshot" role="tabpanel" aria-labelledby="share-tab-snapshot" className="mt-4 space-y-3.5 text-sm">
            {!shareLinksAllowed ? (
              <div className="border-2 border-amber bg-amber/15 p-3 font-mono text-xs text-title">
                <p className="font-semibold">Snapshot links are currently paused</p>
                <p className="mt-1 text-ink">
                  {shareLinksMessage || "Snapshot links are temporarily paused."}
                </p>
              </div>
            ) : (
              <div className="border-2 border-line/40 bg-surface p-3 font-mono text-xs">
                <div className="font-semibold text-ink">
                  {fileName || "untitled"} <span className="font-normal text-acm">({fileLangLabel})</span>
                </div>
                <p className="mt-1.5 leading-relaxed text-ink/75">
                  Packs this file&apos;s code and input directly into the URL. Anyone who opens the link gets their own local copy — nothing is saved on a server, and future edits won&apos;t sync.
                </p>
              </div>
            )}
            <div className="flex items-center justify-end gap-2 font-mono text-xs">
              <button
                type="button"
                onClick={onClose}
                className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                Close
              </button>
              {shareLinksAllowed ? (
                <button
                  type="button"
                  onClick={() => void handleCopySnapshot()}
                  aria-live="polite"
                  className="border-2 border-line bg-acm px-3.5 py-1.5 font-semibold text-white hover:brightness-110 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  {copiedSnapshot ? "✓ Link copied" : "Copy snapshot link"}
                </button>
              ) : collabCanCreate ? (
                <button
                  type="button"
                  onClick={() => setTab("live")}
                  className="border-2 border-line bg-acm px-3.5 py-1.5 font-semibold text-white hover:brightness-110 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  Start a live room instead
                </button>
              ) : null}
            </div>
          </div>
        ) : !collabCanCreate ? (
          <div id="share-panel-live" role="tabpanel" aria-labelledby="share-tab-live" className="mt-4 space-y-3.5 text-sm">
            <div className="border-2 border-amber bg-amber/15 p-3 font-mono text-xs text-title">
              <p className="font-semibold">
                {collabAccess === "read_only"
                  ? "Live rooms are read-only"
                  : "Live rooms are currently paused"}
              </p>
              <p className="mt-1 text-ink">
                {collabMessage ||
                  (collabAccess === "read_only"
                    ? "Existing rooms remain viewable, but creating new live rooms is temporarily paused."
                    : "Live rooms are temporarily paused.")}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 font-mono text-xs">
              <button
                type="button"
                onClick={onClose}
                className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                Close
              </button>
              {shareLinksAllowed && (
                <button
                  type="button"
                  onClick={() => setTab("snapshot")}
                  className="border-2 border-line bg-acm px-3.5 py-1.5 font-semibold text-white hover:brightness-110 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  Use snapshot link instead
                </button>
              )}
            </div>
          </div>
        ) : (
          <form id="share-panel-live" role="tabpanel" aria-labelledby="share-tab-live" onSubmit={submitLive} className="mt-4 space-y-3.5 text-sm">
            {/* Seed choice */}
            <fieldset className="space-y-1.5">
              <legend className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">Start with</legend>
              <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => setSeedCurrentTabs(true)}
                  className={`border-2 px-3 py-2 text-left transition-colors ${seedCurrentTabs ? "border-acm bg-acm/15 font-semibold" : "border-line/40 bg-surface hover:border-line"}`}
                >
                  <div>Current tabs</div>
                  <div className="mt-0.5 text-[11px] font-normal text-ink/65">{fileCount} open file{fileCount === 1 ? "" : "s"}</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSeedCurrentTabs(false)}
                  className={`border-2 px-3 py-2 text-left transition-colors ${!seedCurrentTabs ? "border-acm bg-acm/15 font-semibold" : "border-line/40 bg-surface hover:border-line"}`}
                >
                  <div>Fresh workspace</div>
                  <div className="mt-0.5 text-[11px] font-normal text-ink/65">Single blank file</div>
                </button>
              </div>
            </fieldset>

            {/* Display Name & Room Title */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="flex items-center justify-between font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">
                  <span>Display name</span>
                  {arenaName && ownerName === arenaName && <span className="font-normal normal-case text-acm">Arena</span>}
                </span>
                <input
                  type="text"
                  required
                  autoComplete="nickname"
                  value={ownerName}
                  maxLength={32}
                  placeholder="Shown on your cursor"
                  onChange={(e) => setOwnerName(e.target.value)}
                  className="w-full border-2 border-line bg-surface px-2.5 py-1.5 font-mono text-sm outline-none focus:border-acm"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">Room title</span>
                <input
                  type="text"
                  autoComplete="off"
                  value={title}
                  maxLength={60}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full border-2 border-line bg-surface px-2.5 py-1.5 font-mono text-sm outline-none focus:border-acm"
                />
              </label>
            </div>

            {/* Join policy */}
            <fieldset className="space-y-1.5">
              <legend className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">Who can enter</legend>
              <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => setJoinMode("open")}
                  className={`border-2 px-3 py-2 text-left transition-colors ${joinMode === "open" ? "border-acm bg-acm/15 font-semibold" : "border-line/40 bg-surface hover:border-line"}`}
                >
                  Anyone with link
                </button>
                <button
                  type="button"
                  onClick={() => setJoinMode("approval")}
                  className={`border-2 px-3 py-2 text-left transition-colors ${joinMode === "approval" ? "border-acm bg-acm/15 font-semibold" : "border-line/40 bg-surface hover:border-line"}`}
                >
                  Host approves
                </button>
              </div>
            </fieldset>

            {/* Default permission */}
            <fieldset className="space-y-1.5">
              <legend className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">New joiners can</legend>
              <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => setDefaultRole("editor")}
                  className={`border-2 px-3 py-2 text-left transition-colors ${defaultRole === "editor" ? "border-acm bg-acm/15 font-semibold" : "border-line/40 bg-surface hover:border-line"}`}
                >
                  Edit &amp; run code
                </button>
                <button
                  type="button"
                  onClick={() => setDefaultRole("viewer")}
                  className={`border-2 px-3 py-2 text-left transition-colors ${defaultRole === "viewer" ? "border-acm bg-acm/15 font-semibold" : "border-line/40 bg-surface hover:border-line"}`}
                >
                  View only
                </button>
              </div>
            </fieldset>

            {/* Optional room passcode (hidden until opted in so it never looks like a login form) */}
            <div className="border-t-2 border-line/20 pt-2.5">
              <label className="flex cursor-pointer items-center gap-2 font-mono text-xs">
                <input
                  type="checkbox"
                  checked={usePasscode}
                  onChange={(e) => {
                    setUsePasscode(e.target.checked);
                    if (!e.target.checked) setPasscode("");
                  }}
                />
                <span>Require a room passcode to join</span>
              </label>
              {usePasscode && (
                <div className="mt-2">
                  <input
                    type="text"
                    required
                    autoComplete="off"
                    value={passcode}
                    maxLength={128}
                    placeholder="Choose a room passcode (e.g. psut2026)"
                    onChange={(e) => setPasscode(e.target.value)}
                    className="w-full border-2 border-line bg-surface px-2.5 py-1.5 font-mono text-sm outline-none focus:border-acm"
                  />
                  <p className="mt-1 font-mono text-[11px] text-ink/65">Share this passcode with teammates so they can unlock the room.</p>
                </div>
              )}
            </div>

            {error && <p className="border-2 border-line bg-signal/15 px-3 py-2 font-mono text-xs text-signal">{error}</p>}

            <div className="flex items-center justify-end gap-2 pt-1 font-mono text-xs">
              <button type="button" onClick={onClose} className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="border-2 border-line bg-acm px-3.5 py-1.5 font-semibold text-white hover:brightness-110 disabled:opacity-60"
              >
                {busy ? "Creating…" : "Start live room & copy link"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function RoomGate({
  state,
  previewRoom,
  needsNamePrompt,
  initialName,
  arenaName,
  arenaProfile,
  canSaveCopy,
  policyReadOnly = false,
  policyMessage = null,
  onJoin,
  onSaveLocalCopy,
  onLeave,
}: {
  state: CollabState;
  previewRoom: RoomInfo | null;
  needsNamePrompt: boolean;
  initialName: string;
  arenaName: string | null;
  arenaProfile: ArenaProfile | null;
  canSaveCopy: boolean;
  policyReadOnly?: boolean;
  policyMessage?: string | null;
  onJoin: (name: string, password: string) => void;
  onSaveLocalCopy: () => void;
  onLeave: () => void;
}) {
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [passcode, setPasscode] = useState("");
  const room = state.room ?? previewRoom;
  const name = nameDraft ?? (arenaName || initialName || "");
  const showJoinForm = needsNamePrompt || state.phase === "auth_required";
  const requiresPasscode = state.phase === "auth_required" || Boolean(room?.hasPassword);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    onJoin(clean, passcode);
  };

  return (
    <div className="grid min-h-dvh place-items-center bg-[var(--code-bg)] p-4 text-ink">
      <div className="w-full max-w-sm border-[3px] border-line bg-panel p-5 shadow-[6px_6px_0_0_var(--color-shadow)]">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-pixel text-[8px] tracking-widest text-acm">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${policyReadOnly ? "bg-amber" : "bg-phosphor"}`} />
            PXL LIVE ROOM
          </span>
          {room && room.onlineCount > 0 && (
            <span className="font-mono text-[11px] text-ink/65">{room.onlineCount} online</span>
          )}
        </div>
        <h1 className="mt-1.5 font-mono text-lg font-bold text-title">{room?.title || "Shared Workspace"}</h1>

        {room && showJoinForm && (
          <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px] text-ink/75">
            <span className="border border-line/40 bg-surface px-2 py-0.5">
              {room.joinMode === "approval" ? "Host approves" : "Open link"}
            </span>
            <span className={`border px-2 py-0.5 ${policyReadOnly ? "border-amber bg-amber/15 font-semibold text-title" : "border-line/40 bg-surface"}`}>
              {policyReadOnly ? "Read-only" : room.defaultRole === "viewer" ? "View only" : "Can edit"}
            </span>
            {room.hasPassword && <span className="border border-line/40 bg-surface px-2 py-0.5">Passcode locked</span>}
          </div>
        )}

        {policyReadOnly && showJoinForm && (
          <div className="mt-3 border-2 border-amber bg-amber/15 px-2.5 py-2 font-mono text-xs text-title">
            {policyMessage || "Live rooms are currently read-only — you can view and copy files, but editing is paused."}
          </div>
        )}

        {arenaProfile && showJoinForm && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border border-acm/40 bg-acm/10 px-2.5 py-1.5 font-mono text-[11px]">
            <span className="text-ink/75">Arena:</span>
            <ArenaTag arena={arenaProfile} />
          </div>
        )}

        {!showJoinForm && state.phase === "connecting" && (
          <p className="mt-4 font-mono text-sm text-ink/75">Connecting to workspace…</p>
        )}

        {state.phase === "pending" && (
          <div className="mt-4 space-y-2">
            <p className="border-2 border-line bg-amber/25 px-3 py-2.5 font-mono text-sm">
              Waiting for the host or an admin to accept you…
            </p>
            <p className="text-xs text-ink/70">Keep this tab open — you&apos;ll enter automatically once approved.</p>
          </div>
        )}

        {showJoinForm && state.phase !== "pending" && state.phase !== "denied" && state.phase !== "kicked" && state.phase !== "closed" && state.phase !== "not_found" && (
          <form onSubmit={submit} className="mt-4 space-y-3.5">
            <label className="block space-y-1">
              <span className="flex items-center justify-between font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">
                <span>Your display name</span>
                {arenaName && name === arenaName && <span className="font-normal normal-case text-acm">from Arena</span>}
              </span>
              <input
                type="text"
                autoFocus={!requiresPasscode}
                required
                autoComplete="nickname"
                value={name}
                maxLength={32}
                placeholder="e.g. Sara"
                onChange={(e) => setNameDraft(e.target.value)}
                className="w-full border-2 border-line bg-surface px-2.5 py-2 font-mono text-sm outline-none focus:border-acm"
              />
              <span className="block font-mono text-[11px] text-ink/60">Shown on your cursor so teammates know who&apos;s typing. No account needed.</span>
            </label>

            {requiresPasscode && (
              <label className="block space-y-1 border-t-2 border-line/20 pt-3">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">Room passcode</span>
                <input
                  type="password"
                  autoFocus={requiresPasscode}
                  required
                  value={passcode}
                  maxLength={128}
                  autoComplete="off"
                  placeholder="Enter the room passcode"
                  onChange={(e) => setPasscode(e.target.value)}
                  className="w-full border-2 border-line bg-surface px-2.5 py-2 font-mono text-sm outline-none focus:border-acm"
                />
                <span className="block font-mono text-[11px] text-ink/60">This room is locked — ask the host for the passcode.</span>
              </label>
            )}

            {state.errorMessage && (
              <p className="border-2 border-line bg-signal/15 px-3 py-2 font-mono text-xs text-signal">{state.errorMessage}</p>
            )}
            <button
              type="submit"
              className="w-full border-2 border-line bg-acm px-3 py-2 font-mono text-sm font-semibold text-white hover:brightness-110"
            >
              {room?.joinMode === "approval" ? "Ask to join room" : "Join room"}
            </button>
          </form>
        )}

        {(state.phase === "denied" || state.phase === "kicked" || state.phase === "closed" || state.phase === "not_found" || state.phase === "error") && (
          <div className="mt-4 space-y-3">
            <p className="border-2 border-line bg-signal/15 px-3 py-2.5 font-mono text-sm text-signal">
              {state.errorMessage || "Unable to open this workspace."}
            </p>
            {state.phase === "closed" && canSaveCopy && (
              <button
                type="button"
                onClick={onSaveLocalCopy}
                className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-xs font-semibold hover:bg-acm hover:text-white"
              >
                Save a copy of the files to my local IDE
              </button>
            )}
          </div>
        )}

        <div className="mt-5 border-t-2 border-line/20 pt-3">
          <button type="button" onClick={onLeave} className="font-mono text-xs text-ink/75 hover:text-acm hover:underline">
            ← Back to my local IDE
          </button>
        </div>
      </div>
    </div>
  );
}

const ROLE_BADGE: Record<CollabRole, { label: string; cls: string }> = {
  owner: { label: "Owner", cls: "border-acm/60 bg-acm/15 text-acm" },
  admin: { label: "Admin", cls: "border-phosphor/70 bg-phosphor/20 text-ink" },
  editor: { label: "Editor", cls: "border-line/40 bg-panel text-ink/85" },
  viewer: { label: "Viewer", cls: "border-amber/60 bg-amber/20 text-ink/85" },
};

export function RoomPanelModal({
  state,
  roomUrl,
  policyReadOnly = false,
  policyMessage = null,
  onClose,
  onCopyLink,
  onRenameSelf,
  onApprove,
  onDeny,
  onSetRole,
  onKick,
  onUpdateSettings,
  onDeleteRoom,
  onSaveLocalCopy,
  onLeave,
}: {
  state: CollabState;
  roomUrl: string;
  policyReadOnly?: boolean;
  policyMessage?: string | null;
  onClose: () => void;
  onCopyLink: () => void;
  onRenameSelf: (name: string) => void;
  onApprove: (tokenHash: string, role: "editor" | "viewer") => void;
  onDeny: (tokenHash: string) => void;
  onSetRole: (tokenHash: string, role: "admin" | "editor" | "viewer") => void;
  onKick: (tokenHash: string) => void;
  onUpdateSettings: (patch: { title?: string; joinMode?: JoinMode; defaultRole?: DefaultRole; password?: string | null }) => void;
  onDeleteRoom: () => void;
  onSaveLocalCopy: () => void;
  onLeave: () => void;
}) {
  const isOwner = !policyReadOnly && state.role === "owner";
  const staff = !policyReadOnly && isStaff(state.role);
  const [showSettings, setShowSettings] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(state.myName);
  const [titleDraft, setTitleDraft] = useState(state.room?.title || "Shared Workspace");
  const [newPasscode, setNewPasscode] = useState("");
  const [confirmDenyHash, setConfirmDenyHash] = useState<string | null>(null);
  const [confirmKickHash, setConfirmKickHash] = useState<string | null>(null);
  const [confirmClearPasscode, setConfirmClearPasscode] = useState(false);

  const saveTitle = () => {
    if (policyReadOnly) return;
    const clean = titleDraft.trim();
    if (clean && clean !== state.room?.title) onUpdateSettings({ title: clean });
  };

  const commitSelfName = () => {
    setEditingName(false);
    if (policyReadOnly) return;
    const clean = nameDraft.trim();
    if (clean && clean !== state.myName) onRenameSelf(clean);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Live workspace settings and people" className="fixed inset-0 z-50 grid place-items-center bg-navy/65 p-4 backdrop-blur-[1px]" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[86dvh] w-full max-w-lg overflow-y-auto border-[3px] border-line bg-panel p-5 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]"
      >
        <div className="flex items-center justify-between gap-2 border-b-2 border-line/25 pb-2.5">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 font-pixel text-[8px] tracking-widest text-acm">
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${policyReadOnly ? "bg-amber" : "bg-phosphor"}`} />
              LIVE ROOM
            </p>
            <h2 className="mt-0.5 truncate font-mono text-base font-bold text-title">{state.room?.title || "Shared Workspace"}</h2>
          </div>
          <button type="button" onClick={onClose} className="shrink-0 font-mono text-xs text-ink/70 hover:text-ink hover:underline">
            close
          </button>
        </div>

        {policyReadOnly && (
          <div className="mt-3 border-2 border-amber bg-amber/15 p-2.5 font-mono text-xs text-title">
            <p className="font-semibold">Live rooms are currently read-only</p>
            <p className="mt-0.5 text-ink">
              {policyMessage || "Room edits, role changes, and settings are temporarily paused. You can still copy the invite link or save a local copy."}
            </p>
          </div>
        )}

        {/* Invite Link */}
        <div className="mt-3.5 flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={roomUrl}
            aria-label="Workspace invite link"
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 border-2 border-line bg-surface px-2.5 py-1.5 font-mono text-xs"
          />
          <button
            type="button"
            onClick={onCopyLink}
            className="shrink-0 border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-semibold text-white hover:brightness-110"
          >
            Copy link
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px] text-ink/75">
          <span className="border border-line/35 bg-surface px-2 py-0.5">
            {state.room?.joinMode === "approval"
              ? "Host approves"
              : state.room?.hasPassword
                ? "Team / passcode only"
                : "Anyone with link"}
          </span>
          <span className="border border-line/35 bg-surface px-2 py-0.5">
            Default: {policyReadOnly ? "Read-only" : state.room?.defaultRole === "viewer" ? "View only" : "Can edit"}
          </span>
          {state.room?.hasPassword && <span className="border border-line/35 bg-surface px-2 py-0.5">Passcode locked</span>}
        </div>

        {/* Pending Requests (Owner/Admin) */}
        {staff && state.pending.length > 0 && (
          <section className="mt-4 border-2 border-amber bg-amber/15 p-3">
            <h3 className="font-pixel text-[8px] tracking-widest text-ink">WAITING TO JOIN ({state.pending.length})</h3>
            <ul className="mt-2 space-y-2">
              {state.pending.map((p) => (
                <li key={p.tokenHash} className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <span className="truncate font-semibold">{p.name}</span>
                    <ArenaTag arena={p.arena} />
                  </span>
                  <button
                    type="button"
                    onClick={() => onApprove(p.tokenHash, "editor")}
                    className="border-2 border-line bg-phosphor px-2 py-0.5 font-semibold text-navy hover:brightness-95"
                  >
                    Accept (Editor)
                  </button>
                  <button
                    type="button"
                    onClick={() => onApprove(p.tokenHash, "viewer")}
                    className="border-2 border-line bg-surface px-2 py-0.5 hover:bg-ink/5"
                  >
                    Viewer
                  </button>
                  {confirmDenyHash === p.tokenHash ? (
                    <span className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDenyHash(null);
                          onDeny(p.tokenHash);
                        }}
                        className="border-2 border-line bg-signal px-2 py-0.5 font-semibold text-white hover:brightness-110"
                      >
                        Confirm deny
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDenyHash(null)}
                        className="border border-line bg-surface px-1.5 py-0.5 hover:bg-ink/5"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDenyHash(p.tokenHash)}
                      className="border-2 border-line bg-signal px-2 py-0.5 text-white hover:brightness-110"
                    >
                      Deny
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Members List */}
        <section className="mt-4">
          <h3 className="font-pixel text-[8px] tracking-widest text-ink/70">
            PEOPLE ({state.members.filter((m) => m.online).length} ONLINE)
          </h3>
          <ul className="mt-2 divide-y divide-line/20 border-2 border-line/40 bg-surface">
            {state.members.map((m) => {
              const isSelf = Boolean(state.myTokenHash && m.id === state.myTokenHash.slice(0, 16));
              const canManage = Boolean(staff && m.tokenHash && !isSelf && m.role !== "owner" && (isOwner || m.role !== "admin"));
              const badge = ROLE_BADGE[m.role];
              return (
                <li key={m.id} className="flex items-center gap-2 px-3 py-2 font-mono text-xs">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${m.online ? "" : "opacity-30"}`}
                    style={{ backgroundColor: m.color }}
                    title={m.online ? "Online" : "Offline"}
                  />
                  {isSelf && editingName && !policyReadOnly ? (
                    <input
                      autoFocus
                      value={nameDraft}
                      maxLength={32}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onBlur={commitSelfName}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitSelfName();
                        if (e.key === "Escape") setEditingName(false);
                      }}
                      aria-label="Your display name"
                      className="min-w-0 flex-1 border border-acm bg-panel px-1.5 py-0.5 text-xs outline-none"
                    />
                  ) : (
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium">{m.name}</span>
                      <ArenaTag arena={m.arena} />
                      {isSelf && (
                        <>
                          <span className="text-ink/55">(you)</span>
                          {!policyReadOnly && (
                            <button
                              type="button"
                              onClick={() => {
                                setNameDraft(state.myName);
                                setEditingName(true);
                              }}
                              className="text-[11px] text-acm hover:underline"
                            >
                              edit
                            </button>
                          )}
                        </>
                      )}
                    </span>
                  )}
                  {canManage && m.tokenHash ? (
                    <>
                      <select
                        aria-label={`Role for ${m.name}`}
                        value={m.role}
                        onChange={(e) => onSetRole(m.tokenHash!, e.target.value as "admin" | "editor" | "viewer")}
                        className="border border-line bg-panel px-1.5 py-0.5 text-xs"
                      >
                        {isOwner && <option value="admin">Admin</option>}
                        <option value="editor">Editor</option>
                        <option value="viewer">Viewer</option>
                      </select>
                      {confirmKickHash === m.tokenHash ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmKickHash(null);
                              onKick(m.tokenHash!);
                            }}
                            className="border border-line bg-signal px-1.5 py-0.5 font-semibold text-white hover:brightness-110"
                          >
                            Kick?
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKickHash(null)}
                            className="px-1 text-ink/70 hover:underline"
                          >
                            cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmKickHash(m.tokenHash!)}
                          className="px-1 text-signal hover:underline"
                          title={`Remove ${m.name}`}
                        >
                          remove
                        </button>
                      )}
                    </>
                  ) : (
                    <span className={`border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>{badge.label}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {/* Room Settings (Owner/Admin) */}
        {staff && state.room && (
          <section className="mt-4 border-t-2 border-line/20 pt-3">
            <button
              type="button"
              onClick={() => {
                setShowSettings((v) => {
                  if (!v && state.room?.title) setTitleDraft(state.room.title);
                  return !v;
                });
              }}
              className="font-mono text-xs font-semibold text-acm hover:underline"
            >
              {showSettings ? "▾ Hide access & passcode settings" : "▸ Access & passcode settings"}
            </button>
            {showSettings && (
              <div className="mt-3 space-y-3 border-2 border-line/40 bg-surface p-3 font-mono text-xs">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={titleDraft}
                    maxLength={60}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={saveTitle}
                    aria-label="Room title"
                    className="min-w-0 flex-1 border-2 border-line bg-panel px-2 py-1"
                  />
                  <button type="button" onClick={saveTitle} className="border-2 border-line bg-panel px-2.5 py-1 hover:bg-acm hover:text-white">
                    Save title
                  </button>
                </div>

                {isOwner && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Entry access</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ joinMode: "open" })}
                        className={`border-2 px-2 py-0.5 ${state.room.joinMode === "open" ? "border-acm bg-acm text-white" : "border-line/50 bg-panel"}`}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ joinMode: "approval" })}
                        className={`border-2 px-2 py-0.5 ${state.room.joinMode === "approval" ? "border-acm bg-acm text-white" : "border-line/50 bg-panel"}`}
                      >
                        Host approves
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Default role</span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ defaultRole: "editor" })}
                      className={`border-2 px-2 py-0.5 ${state.room.defaultRole === "editor" ? "border-acm bg-acm text-white" : "border-line/50 bg-panel"}`}
                    >
                      Editor
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ defaultRole: "viewer" })}
                      className={`border-2 px-2 py-0.5 ${state.room.defaultRole === "viewer" ? "border-acm bg-acm text-white" : "border-line/50 bg-panel"}`}
                    >
                      Viewer
                    </button>
                  </div>
                </div>

                {isOwner && (
                  <div className="space-y-1.5 border-t border-line/20 pt-2">
                    <div className="flex items-center justify-between">
                      <span>Room passcode: {state.room.hasPassword ? "Enabled" : "None"}</span>
                      {state.room.hasPassword &&
                        (confirmClearPasscode ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmClearPasscode(false);
                                onUpdateSettings({ password: null });
                              }}
                              className="border border-line bg-signal px-1.5 py-0.5 font-semibold text-white hover:brightness-110"
                            >
                              Confirm remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClearPasscode(false)}
                              className="text-ink/70 hover:underline"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmClearPasscode(true)}
                            className="text-signal hover:underline"
                          >
                            Remove passcode
                          </button>
                        ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newPasscode}
                        maxLength={128}
                        autoComplete="off"
                        placeholder={state.room.hasPassword ? "Set a new passcode" : "Add a room passcode"}
                        onChange={(e) => setNewPasscode(e.target.value)}
                        className="min-w-0 flex-1 border-2 border-line bg-panel px-2 py-1"
                      />
                      <button
                        type="button"
                        disabled={!newPasscode.trim()}
                        onClick={() => {
                          onUpdateSettings({ password: newPasscode.trim() });
                          setNewPasscode("");
                        }}
                        className="border-2 border-line bg-panel px-2.5 py-1 hover:bg-acm hover:text-white disabled:opacity-40"
                      >
                        Set
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Footer actions */}
        <div className="mt-5 space-y-2.5 border-t-2 border-line/25 pt-3 font-mono text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={onSaveLocalCopy}
              className="border-2 border-line bg-surface px-2.5 py-1.5 hover:bg-acm hover:text-white"
            >
              Save copy to local IDE
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onLeave}
                className="border-2 border-line bg-surface px-2.5 py-1.5 hover:bg-ink/5"
              >
                Leave room
              </button>
              {isOwner && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="border-2 border-line bg-signal px-2.5 py-1.5 font-semibold text-white hover:brightness-110"
                >
                  Close workspace
                </button>
              )}
            </div>
          </div>

          {isOwner && confirmDelete && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/10 p-2.5">
              <span className="text-signal">Close for everyone? (A snapshot is saved to your Trash.)</span>
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="border-2 border-line bg-surface px-2 py-1 hover:bg-ink/5"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={onDeleteRoom}
                  className="border-2 border-line bg-signal px-2.5 py-1 font-semibold text-white hover:brightness-110"
                >
                  Yes, close &amp; delete
                </button>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
