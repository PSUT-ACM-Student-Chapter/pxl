"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CloudSyncStatus } from "@/lib/cloud-sync";
import { arenaLaunchUrl, formatRemaining, type ActiveContestSession, type ArenaUser } from "@/lib/contest-mode";

const SYNC_META: Partial<Record<CloudSyncStatus, { cls: string; title: string; pulse?: boolean }>> = {
  loading: { cls: "text-paper/80", title: "Loading your Arena cloud workspace…", pulse: true },
  saving: { cls: "text-amber", title: "Syncing files to your Arena account…", pulse: true },
  synced: { cls: "text-phosphor", title: "Files synced with your Arena account across devices" },
  offline: { cls: "text-[#ff707f]", title: "Cloud sync offline — changes are saved locally" },
};

function CloudSyncIcon({ status, className }: { status: CloudSyncStatus; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
      {status === "synced" && <path d="m8.5 13 2 2 4-4" strokeWidth="1.75" />}
      {status === "saving" && <path d="M11 15.5V10m-2.25 2.25L11 10l2.25 2.25" strokeWidth="1.75" />}
      {status === "offline" && <path d="M11 9.5v3.5m0 2.75h.01" strokeWidth="1.75" />}
    </svg>
  );
}

export function ContestModeBadge({
  arenaOrigin,
  returnOrigin,
  user,
  authPending = false,
  syncStatus = "idle",
  lastSyncedAt,
  workspaceAccess = "full",
  workspaceMessage = null,
  onSyncNow,
  activeSession,
  globalContestOpen,
  onJoinWithCode,
  onDisconnectArena,
  onBeforeSignIn,
}: {
  arenaOrigin: string;
  returnOrigin?: string | null;
  user: ArenaUser | null;
  authPending?: boolean;
  syncStatus?: CloudSyncStatus;
  lastSyncedAt?: number | null;
  workspaceAccess?: "full" | "read_only" | "hidden";
  workspaceMessage?: string | null;
  onSyncNow?: () => void;
  activeSession: ActiveContestSession | null;
  globalContestOpen: boolean;
  onJoinWithCode: (code: string) => void;
  onDisconnectArena: () => void;
  onBeforeSignIn?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [codeDraft, setCodeDraft] = useState("");
  const [nowMs, setNowMs] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!activeSession) return;
    const t0 = setTimeout(() => setNowMs(Date.now()), 0);
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      clearTimeout(t0);
      clearInterval(id);
    };
  }, [activeSession]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const launchUrl = arenaLaunchUrl(arenaOrigin, returnOrigin);
  const syncBadge =
    workspaceAccess === "hidden"
      ? { cls: "text-amber", title: workspaceMessage || "Cloud sync paused — files stay saved locally" }
      : workspaceAccess === "read_only"
        ? { cls: "text-amber", title: workspaceMessage || "Cloud sync read-only — edits stay saved locally" }
        : SYNC_META[syncStatus];
  const arenaProfileHref = user?.handle
    ? `${arenaOrigin.replace(/\/+$/, "")}/u/${encodeURIComponent(user.handle)}`
    : `${arenaOrigin.replace(/\/+$/, "")}/me`;
  const syncButtonLabel = syncBadge
    ? `Arena cloud sync and account options — ${syncBadge.title}`
    : "Arena cloud sync and account options";

  return (
    <div ref={box} className="relative flex shrink-0 items-center gap-1.5">
      {/* Pulsing REC pill when Contest Mode is active */}
      {activeSession ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex h-8 items-center gap-1.5 border-2 border-signal bg-signal/25 px-2 font-mono text-xs font-bold text-paper hover:bg-signal/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
          title={`Contest Mode active: ${activeSession.title}`}
        >
          <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-signal ring-2 ring-white/60" aria-hidden />
          <span>REC</span>
          <span className="hidden md:inline">· {activeSession.strictMode ? "STRICT CONTEST" : "CONTEST"}</span>
          {nowMs > 0 && <span className="tabular-nums opacity-90">{formatRemaining(activeSession.endsAt, nowMs)}</span>}
        </button>
      ) : globalContestOpen && !user ? (
        <a
          href={launchUrl}
          onClick={onBeforeSignIn}
          className="inline-flex h-8 items-center gap-1.5 border-2 border-amber bg-amber/20 px-2 font-mono text-xs font-bold text-amber hover:bg-amber hover:text-navy"
          title="An ACM Contest Mode session is active — sign in with Arena to join"
        >
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-amber" aria-hidden />
          <span>Join Contest</span>
        </a>
      ) : null}

      {/* Verified Arena identity pill */}
      {user ? (
        activeSession ? (
          <button
            ref={triggerRef}
            type="button"
            aria-expanded={open}
            aria-controls={open ? popoverId : undefined}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1 border-2 border-phosphor/60 bg-phosphor/10 px-1.5 font-mono text-xs text-paper hover:border-phosphor focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber sm:gap-1.5 sm:px-2"
            title={syncBadge ? `${user.handle ?? user.name} — ${syncBadge.title}` : `Verified Arena account: ${user.handle ?? user.name}`}
          >
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-phosphor" aria-hidden />
            <span className="hidden truncate sm:inline sm:max-w-20 lg:max-w-28">{user.handle ? `@${user.handle}` : user.name}</span>
            <span className="sr-only sm:hidden">{user.handle ? `@${user.handle}` : user.name}</span>
            {syncBadge && (
              <>
                <CloudSyncIcon
                  status={workspaceAccess === "full" ? syncStatus : "idle"}
                  className={`h-4 w-4 shrink-0 ${syncBadge.cls}${workspaceAccess === "full" && "pulse" in syncBadge && syncBadge.pulse ? " motion-safe:animate-pulse" : ""}`}
                />
                <span className="sr-only"> ({syncBadge.title})</span>
              </>
            )}
          </button>
        ) : (
          <div className="inline-flex h-8 items-stretch border-2 border-phosphor/60 bg-phosphor/10 font-mono text-xs text-paper hover:border-phosphor">
            <a
              href={arenaProfileHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${user.handle ? `@${user.handle}` : user.name} on PXL Arena (opens in new tab)`}
              className="hidden items-center gap-1.5 px-2 hover:text-phosphor focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-amber sm:inline-flex"
              title={`Open ${user.handle ? `@${user.handle}` : user.name} on PXL Arena`}
            >
              <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-phosphor" aria-hidden />
              <span className="max-w-20 truncate lg:max-w-28">{user.handle ? `@${user.handle}` : user.name}</span>
              <span aria-hidden className="text-[10px] opacity-75">↗</span>
            </a>
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls={open ? popoverId : undefined}
              aria-label={syncButtonLabel}
              className="inline-flex min-w-8 items-center justify-center gap-1 px-1.5 hover:bg-phosphor/20 pointer-coarse:min-w-9 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-amber sm:min-w-7 sm:border-l sm:border-phosphor/40"
              title={syncBadge ? `${user.handle ? `@${user.handle}` : user.name} — ${syncBadge.title}` : "Cloud sync & Arena account options"}
            >
              <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-phosphor sm:hidden" aria-hidden />
              {syncBadge && (
                <CloudSyncIcon
                  status={workspaceAccess === "full" ? syncStatus : "idle"}
                  className={`h-4 w-4 shrink-0 ${syncBadge.cls}${workspaceAccess === "full" && "pulse" in syncBadge && syncBadge.pulse ? " motion-safe:animate-pulse" : ""}`}
                />
              )}
              <span aria-hidden className="text-[10px] leading-none opacity-80">▾</span>
            </button>
          </div>
        )
      ) : authPending ? (
        <span
          aria-hidden="true"
          className="inline-flex h-8 w-[4.25rem] shrink-0 border-2 border-paper/20 bg-paper/5 lg:w-[7.5rem]"
        />
      ) : (
        <a
          href={launchUrl}
          onClick={onBeforeSignIn}
          className="inline-flex h-8 items-center gap-1.5 border-2 border-paper/40 px-1.5 font-mono text-xs text-paper/85 hover:border-phosphor hover:text-phosphor lg:px-2"
          title="Sign in with your PXL Arena account to sync your files across devices"
        >
          <span className="lg:hidden">Sign In</span>
          <span className="hidden lg:inline">Arena Sign-In</span>
        </a>
      )}

      {open && (
        <div
          id={popoverId}
          className="absolute top-full right-0 z-50 mt-1 w-72 max-w-[calc(100vw-1.5rem)] border-[3px] border-line bg-panel p-3 font-mono text-xs text-ink shadow-[4px_4px_0_0_var(--color-shadow)]"
        >
          {user && onSyncNow && (
            <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-line/20 pb-2.5">
              <div className="min-w-0">
                <p className="font-semibold text-title">
                  {workspaceAccess === "hidden"
                    ? "Cloud sync paused"
                    : workspaceAccess === "read_only"
                      ? "Cloud read-only"
                      : syncStatus === "loading" || syncStatus === "saving"
                        ? "Syncing…"
                        : syncStatus === "offline"
                          ? "Sync offline"
                          : "Cloud synced"}
                </p>
                <p className="text-[10px] text-ink/70">
                  {workspaceAccess === "hidden"
                    ? workspaceMessage || "Files stay saved locally in this browser"
                    : workspaceAccess === "read_only"
                      ? workspaceMessage || "Pull cloud files; edits stay local"
                      : lastSyncedAt
                        ? `Last synced ${new Date(lastSyncedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`
                        : "Ctrl/⌘+S to sync anytime"}
                </p>
              </div>
              <button
                type="button"
                disabled={workspaceAccess === "hidden" || syncStatus === "loading" || syncStatus === "saving"}
                onClick={onSyncNow}
                className="shrink-0 border-2 border-line bg-surface px-2 py-1 text-[11px] font-semibold hover:border-acm hover:text-acm focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-50"
                title={
                  workspaceAccess === "hidden"
                    ? workspaceMessage || "Cloud sync is currently paused"
                    : workspaceAccess === "read_only"
                      ? "Pull the latest workspace from your Arena account"
                      : "Pull & push your workspace now (Ctrl/⌘+S)"
                }
              >
                {workspaceAccess === "hidden"
                  ? "Paused"
                  : syncStatus === "loading" || syncStatus === "saving"
                    ? "Syncing…"
                    : workspaceAccess === "read_only"
                      ? "Pull cloud"
                      : "Sync now"}
              </button>
            </div>
          )}
          {activeSession ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-signal" />
                <strong className="text-signal">CONTEST MODE ACTIVE</strong>
              </div>
              <p className="font-semibold text-title">{activeSession.title}</p>
              <p className="text-[11px] leading-relaxed text-ink/80">
                Your verified Arena identity (<strong>{user?.handle ? `@${user.handle}` : user?.name}</strong>) is enrolled. File uploads are locked, and external pastes, cross-tab IDE copies, code bursts, and tab switches are audited.
              </p>
              {nowMs > 0 && (
                <p className="border border-line/30 bg-surface px-2 py-1 text-[11px]">
                  Time left: <strong className="tabular-nums">{formatRemaining(activeSession.endsAt, nowMs)}</strong>
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate font-semibold text-title">
                  Connected as {user?.handle ? `@${user.handle}` : user?.name}
                </p>
                <a
                  href={arenaProfileHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open PXL Arena profile (opens in new tab)"
                  className="shrink-0 text-[11px] font-semibold text-acm-dark hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  Arena ↗
                </a>
              </div>
              <p className="text-[11px] text-ink/75">
                No active Contest Mode session is targeting your account right now. Have a proctor join code?
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (codeDraft.trim()) {
                    onJoinWithCode(codeDraft.trim().toUpperCase());
                    setCodeDraft("");
                    setOpen(false);
                  }
                }}
                className="flex items-center gap-1"
              >
                <input
                  value={codeDraft}
                  onChange={(e) => setCodeDraft(e.target.value.toUpperCase())}
                  placeholder="6-char code"
                  maxLength={10}
                  className="min-w-0 flex-1 border-2 border-line bg-surface px-2 py-1 uppercase"
                />
                <button type="submit" className="border-2 border-line bg-acm px-2 py-1 font-bold text-white">
                  Join
                </button>
              </form>
              <div className="border-t border-line/20 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onDisconnectArena();
                  }}
                  className="text-[11px] text-signal hover:underline"
                >
                  Disconnect Arena account
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
