"use client";

import { useEffect, useRef, useState } from "react";
import type { CloudSyncStatus } from "@/lib/cloud-sync";
import { arenaLaunchUrl, formatRemaining, type ActiveContestSession, type ArenaUser } from "@/lib/contest-mode";

const SYNC_LABEL: Partial<Record<CloudSyncStatus, { text: string; cls: string; title: string }>> = {
  loading: { text: "☁ …", cls: "text-paper/70", title: "Loading your Arena cloud workspace…" },
  saving: { text: "☁ …", cls: "text-amber", title: "Syncing files to your Arena account…" },
  synced: { text: "☁", cls: "text-phosphor", title: "Files synced with your Arena account across devices" },
  offline: { text: "☁ !", cls: "text-signal", title: "Cloud sync offline — changes are saved locally" },
};

export function ContestModeBadge({
  arenaOrigin,
  returnOrigin,
  user,
  syncStatus = "idle",
  activeSession,
  globalContestOpen,
  onJoinWithCode,
  onDisconnectArena,
}: {
  arenaOrigin: string;
  returnOrigin?: string | null;
  user: ArenaUser | null;
  syncStatus?: CloudSyncStatus;
  activeSession: ActiveContestSession | null;
  globalContestOpen: boolean;
  onJoinWithCode: (code: string) => void;
  onDisconnectArena: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [codeDraft, setCodeDraft] = useState("");
  const [nowMs, setNowMs] = useState(0);
  const box = useRef<HTMLDivElement>(null);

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
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const launchUrl = arenaLaunchUrl(arenaOrigin, returnOrigin);
  const syncBadge = SYNC_LABEL[syncStatus];

  return (
    <div ref={box} className="relative flex shrink-0 items-center gap-1.5">
      {/* Pulsing REC pill when Contest Mode is active */}
      {activeSession ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex h-8 items-center gap-1.5 border-2 border-signal bg-signal/25 px-2 font-mono text-xs font-bold text-paper hover:bg-signal/40"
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
          className="inline-flex h-8 items-center gap-1.5 border-2 border-amber bg-amber/20 px-2 font-mono text-xs font-bold text-amber hover:bg-amber hover:text-navy"
          title="An ACM Contest Mode session is active — sign in with Arena to join"
        >
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-amber" aria-hidden />
          <span>Join Contest</span>
        </a>
      ) : null}

      {/* Verified Arena identity pill */}
      {user ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex h-8 items-center gap-1.5 border-2 border-phosphor/60 bg-phosphor/10 px-2 font-mono text-xs text-paper hover:border-phosphor"
          title={syncBadge ? `${user.handle ?? user.name} — ${syncBadge.title}` : `Verified Arena account: ${user.handle ?? user.name}`}
        >
          <span className="inline-block h-2 w-2 rounded-full bg-phosphor" aria-hidden />
          <span className="max-w-28 truncate">{user.handle ? `@${user.handle}` : user.name}</span>
          {syncBadge && <span className={`text-[10px] ${syncBadge.cls}`}>{syncBadge.text}</span>}
        </button>
      ) : (
        <a
          href={launchUrl}
          className="inline-flex h-8 items-center gap-1.5 border-2 border-paper/40 px-2 font-mono text-xs text-paper/85 hover:border-phosphor hover:text-phosphor"
          title="Sign in with your PXL Arena account to sync your files across devices"
        >
          <span className="sm:hidden">Sign In</span>
          <span className="hidden sm:inline">Arena Sign-In</span>
        </a>
      )}

      {open && (
        <div className="absolute top-full right-0 z-50 mt-1 w-72 border-[3px] border-line bg-panel p-3 font-mono text-xs text-ink shadow-[4px_4px_0_0_var(--color-shadow)]">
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
              <p className="font-semibold text-title">
                Connected as {user?.handle ? `@${user.handle}` : user?.name}
              </p>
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
                <button type="button" onClick={onDisconnectArena} className="text-[11px] text-signal hover:underline">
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
