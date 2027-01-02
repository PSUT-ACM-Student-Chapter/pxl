"use client";

import { useEffect, useId, useRef, useState } from "react";
import { captureIdeEvent, redactIdePath } from "@/components/PostHogAnalytics";
import { THEMES, type ThemeId, applyTheme, currentTheme } from "@/lib/themes";
import { useVimMode } from "@/lib/vim-mode";

// Title bar menus split by job so nothing is buried:
//   - FileMenu: file operations (new, upload, share, download, reset, trash)
//   - ThemeMenu: Light / Dark color themes
//   - PrefsMenu: starter template defaults, auto-start timer, and shortcuts

const DROPDOWN_SM_WIDTH = {
  "w-52": "sm:w-52",
  "w-60": "sm:w-60",
  "w-64": "sm:w-64",
  "w-72": "sm:w-72",
} as const;

type DropdownWidth = keyof typeof DROPDOWN_SM_WIDTH;

function Dropdown({
  label,
  ariaLabel,
  align = "left",
  width = "w-60",
  triggerClassName,
  onOpen,
  children,
}: {
  label: React.ReactNode;
  ariaLabel: string;
  align?: "left" | "right";
  width?: DropdownWidth;
  triggerClassName?: string;
  onOpen?: () => void;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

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

  return (
    <div ref={box} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        className={
          triggerClassName ??
          `inline-flex h-8 min-w-7 items-center justify-center gap-1 px-1.5 font-term text-lg hover:text-phosphor pointer-coarse:min-w-9 sm:min-w-0 lg:px-2 ${open ? "text-phosphor" : ""}`
        }
      >
        {label}
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={ariaLabel}
          className={`fixed inset-x-2 top-12 z-50 max-h-[80dvh] overflow-y-auto border-[3px] border-line bg-panel py-1 text-ink shadow-[4px_4px_0_0_var(--color-shadow)] sm:absolute sm:inset-x-auto sm:top-full sm:mt-1 ${align === "right" ? "sm:right-0" : "sm:left-0"} ${DROPDOWN_SM_WIDTH[width]} sm:max-w-[calc(100vw-1rem)]`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const ITEM =
  "flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-sm hover:bg-acm hover:text-white focus-visible:bg-acm focus-visible:text-white focus-visible:outline-none sm:min-h-8";
const KBD = "ml-auto font-mono text-[11px] opacity-60";

export function FileMenu({
  onNew,
  onNewFolder,
  onUpload,
  uploadDisabled = false,
  onDownload,
  downloadDisabled = false,
  onShare,
  shareDisabled = false,
  sharePaused = false,
  sharePausedMessage,
  onExportWorkspace,
  onImportWorkspace,
  onOpenTemplates,
  templatesDisabled = false,
  onOpenHistory,
  historyCount,
  onReset,
  onDelete,
  onOpenTrash,
  trashCount,
}: {
  onNew: () => void;
  onNewFolder: () => void;
  onUpload: () => void;
  uploadDisabled?: boolean;
  onDownload: () => void;
  downloadDisabled?: boolean;
  onShare?: () => void;
  shareDisabled?: boolean;
  sharePaused?: boolean;
  sharePausedMessage?: string;
  onExportWorkspace: () => void;
  onImportWorkspace: () => void;
  onOpenTemplates: () => void;
  templatesDisabled?: boolean;
  onOpenHistory: () => void;
  historyCount: number;
  onReset: () => void;
  onDelete: () => void;
  onOpenTrash: () => void;
  trashCount: number;
}) {
  return (
    <Dropdown
      label={
        <>
          <span className="sm:hidden">File</span>
          <span className="hidden sm:inline">File ▾</span>
        </>
      }
      ariaLabel="File"
    >
      {(close) => {
        const pick = (fn: () => void) => () => {
          fn();
          close();
        };
        return (
          <>
            <button type="button" role="menuitem" onClick={pick(onNew)} className={ITEM}>
              <span className="w-3.5 shrink-0 text-center font-bold">+</span>
              <span>New file</span>
              <span className={KBD}>Alt+N</span>
            </button>
            <button type="button" role="menuitem" onClick={pick(onNewFolder)} className={ITEM}>
              <span className="w-3.5 shrink-0 text-center">📁</span>
              <span>New folder…</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={templatesDisabled}
              onClick={pick(onOpenTemplates)}
              className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-45`}
              title={templatesDisabled ? "Templates are disabled during Contest Mode" : "Manage saved code templates"}
            >
              <span className="w-3.5 shrink-0 text-center">★</span>
              <span>{templatesDisabled ? "Templates (locked)" : "Manage templates"}</span>
            </button>
            {onShare && (
              <button
                type="button"
                role="menuitem"
                disabled={shareDisabled}
                aria-disabled={sharePaused || undefined}
                onClick={pick(onShare)}
                className={`${ITEM} sm:hidden disabled:cursor-not-allowed disabled:opacity-45 ${sharePaused ? "opacity-75" : ""}`}
                title={
                  sharePaused
                    ? sharePausedMessage || "Sharing is currently paused by admins."
                    : "Share a live multi-user room or a static snapshot link"
                }
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                  <path d="M11 5.5L5 8.5M11 10.5L5 7.5" />
                  <circle cx="12" cy="4.5" r="1.75" />
                  <circle cx="4" cy="8" r="1.75" />
                  <circle cx="12" cy="11.5" r="1.75" />
                </svg>
                <span>{sharePaused ? "Share (paused)" : "Share…"}</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              disabled={uploadDisabled}
              onClick={pick(onUpload)}
              className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-45`}
              title={uploadDisabled ? "Uploads are disabled during Contest Mode" : "Upload a .cpp, .java, or .py file from your computer"}
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                <path d="M8 10V2.5M4.5 6L8 2.5 11.5 6M2.5 11.5v2h11v-2" />
              </svg>
              <span>{uploadDisabled ? "Upload (locked)" : "Upload file…"}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={downloadDisabled}
              onClick={pick(onDownload)}
              className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-45`}
              title={downloadDisabled ? "Downloads are disabled during Contest Mode" : "Download this file"}
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                <path d="M8 2.5V10M4.5 6.5L8 10l3.5-3.5M2.5 11.5v2h11v-2" />
              </svg>
              <span>{downloadDisabled ? "Download (locked)" : "Download"}</span>
              <span className={KBD}>Alt+D</span>
            </button>
            <button type="button" role="menuitem" onClick={pick(onOpenHistory)} className={ITEM} title="View and restore previous snapshots of this file">
              <span className="w-3.5 shrink-0 text-center">⏱</span>
              <span>File history{historyCount > 0 ? ` (${historyCount})` : ""}</span>
            </button>
            <div className="my-1 border-t-2 border-line/30" />
            <button
              type="button"
              role="menuitem"
              disabled={downloadDisabled}
              onClick={pick(onExportWorkspace)}
              className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-45`}
              title={downloadDisabled ? "Exports are disabled during Contest Mode" : "Download all files, folders, templates, timers, and trash as a JSON backup"}
            >
              <span className="w-3.5 shrink-0 text-center">⤓</span>
              <span>{downloadDisabled ? "Export backup (locked)" : "Export backup (.json)"}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={uploadDisabled}
              onClick={pick(onImportWorkspace)}
              className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-45`}
              title={uploadDisabled ? "Imports are disabled during Contest Mode" : "Merge a previously exported PXL IDE .json backup into your workspace"}
            >
              <span className="w-3.5 shrink-0 text-center">⤒</span>
              <span>{uploadDisabled ? "Import backup (locked)" : "Import backup…"}</span>
            </button>
            <div className="my-1 border-t-2 border-line/30" />
            <button type="button" role="menuitem" onClick={pick(onReset)} className={ITEM} title="Reset this file back to your starter template">
              <span className="w-3.5 shrink-0 text-center">↺</span>
              <span>Reset to template</span>
            </button>
            <button type="button" role="menuitem" onClick={pick(onDelete)} className={`${ITEM} text-signal`} title="Move the open file to trash">
              <span className="w-3.5 shrink-0 text-center font-bold">×</span>
              <span>Move to trash</span>
            </button>
            <button type="button" role="menuitem" onClick={pick(onOpenTrash)} className={ITEM} title="Restore or clear deleted files">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                <path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9h6.6l.7-9M6.5 7v4M9.5 7v4" />
              </svg>
              <span>Trash{trashCount > 0 ? ` (${trashCount})` : ""}</span>
            </button>
          </>
        );
      }}
    </Dropdown>
  );
}

export function ThemeMenu({
  compact = false,
  align = "left",
}: {
  compact?: boolean;
  align?: "left" | "right";
} = {}) {
  const [theme, setTheme] = useState<ThemeId>("pxl-light");
  const group = (dark: boolean) => (
    <>
      <p className="px-3 pt-2 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">{dark ? "DARK" : "LIGHT"}</p>
      {THEMES.filter((t) => t.dark === dark).map((t) => (
        <button
          key={t.id}
          type="button"
          role="menuitemradio"
          aria-checked={theme === t.id}
          onClick={() => {
            const prevTheme = currentTheme();
            const prevDark = THEMES.find((item) => item.id === prevTheme)?.dark ?? false;
            applyTheme(t.id);
            setTheme(t.id);
            if (prevTheme !== t.id) {
              const resolved = t.dark ? "dark" : "light";
              captureIdeEvent("ide_theme_changed", {
                from_theme: prevTheme,
                to_theme: t.id,
                resolved_theme: resolved,
              });
              if (prevDark !== t.dark) {
                captureIdeEvent("theme_toggled", {
                  from_preference: prevDark ? "dark" : "light",
                  to_preference: resolved,
                  resolved_theme: resolved,
                  pathname: redactIdePath(window.location.pathname),
                });
              }
            }
          }}
          className={ITEM}
        >
          <span className="w-3 shrink-0">{theme === t.id ? "✓" : ""}</span>
          {t.label}
        </button>
      ))}
    </>
  );

  return (
    <Dropdown
      label={
        <>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
            <circle cx="8" cy="8" r="3" />
            <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4" />
          </svg>
          {compact ? <span className="hidden lg:inline">Theme</span> : <span className="hidden lg:inline">Theme ▾</span>}
        </>
      }
      ariaLabel="Theme"
      align={align}
      width="w-52"
      triggerClassName={
        compact
          ? "inline-flex h-8 items-center gap-1.5 border border-paper/30 bg-paper/10 px-2 font-mono text-xs font-medium text-paper transition-colors hover:border-paper/70 hover:bg-paper/20"
          : undefined
      }
      onOpen={() => setTheme(currentTheme())}
    >
      {() => (
        <>
          {group(false)}
          {group(true)}
        </>
      )}
    </Dropdown>
  );
}

export function PrefsMenu({
  onSaveTemplate,
  onResetTemplate,
  hasCustomTemplate,
  templatesDisabled = false,
  languageLabel,
  autoTimer,
  onToggleAutoTimer,
  catsEnabled,
  onToggleCats,
  offlineCppCached = false,
  offlineCppWarmingLabel = null,
  onWarmOfflineCpp,
  preferLocalCpp = false,
  onTogglePreferLocalCpp,
  icpcActive = false,
}: {
  onSaveTemplate: () => void;
  onResetTemplate: () => void;
  hasCustomTemplate: boolean;
  templatesDisabled?: boolean;
  languageLabel: string;
  autoTimer: boolean;
  onToggleAutoTimer: () => void;
  catsEnabled: boolean;
  onToggleCats: () => void;
  offlineCppCached?: boolean;
  offlineCppWarmingLabel?: string | null;
  onWarmOfflineCpp?: () => void;
  preferLocalCpp?: boolean;
  onTogglePreferLocalCpp?: () => void;
  icpcActive?: boolean;
}) {
  const [vimMode, , toggleVim] = useVimMode();
  return (
    <Dropdown
      label={
        <>
          <span aria-hidden="true">⚙</span>
          <span className="hidden lg:inline">Prefs ▾</span>
        </>
      }
      ariaLabel="Preferences and shortcuts"
      width="w-72"
    >
      {(close) => {
        const pick = (fn: () => void) => () => {
          fn();
          close();
        };
        return (
          <>
            <p className="px-3 pt-1.5 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">STARTER TEMPLATE</p>
            <button
              type="button"
              role="menuitem"
              disabled={templatesDisabled}
              onClick={pick(onSaveTemplate)}
              className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-45`}
              title={templatesDisabled ? "Templates are disabled during Contest Mode" : `Use this code whenever you create a new ${languageLabel} file`}
            >
              <span aria-hidden="true" className="w-3.5 shrink-0 text-center">★</span>
              <span>{templatesDisabled ? `Default ${languageLabel} (locked)` : `Set as default ${languageLabel}`}</span>
            </button>
            {hasCustomTemplate && (
              <button
                type="button"
                role="menuitem"
                disabled={templatesDisabled}
                onClick={pick(onResetTemplate)}
                className={`${ITEM} text-xs text-ink/80 disabled:cursor-not-allowed disabled:opacity-45`}
                title={templatesDisabled ? "Templates are disabled during Contest Mode" : `Restore built-in ${languageLabel} starter`}
              >
                <span aria-hidden="true" className="w-3.5 shrink-0 text-center">↺</span>
                <span>Reset default {languageLabel}</span>
              </button>
            )}
            <div className="my-1 border-t-2 border-line/30" />
            <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">TIMER</p>
            <button type="button" role="menuitemcheckbox" aria-checked={autoTimer} onClick={onToggleAutoTimer} className={ITEM} title="Automatically start the timer whenever you create a new file">
              <span aria-hidden="true" className="w-3.5 shrink-0 text-center">{autoTimer ? "✓" : "⏱"}</span>
              <span>Auto-start on new file</span>
            </button>
            <div className="my-1 border-t-2 border-line/30" />
            <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">COMPANIONS</p>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={catsEnabled}
              onClick={pick(onToggleCats)}
              className={ITEM}
              title="Toggle Luna, Whiskers & Socks popping up with tips"
            >
              <span aria-hidden="true" className="w-3.5 shrink-0 text-center">{catsEnabled ? "✓" : "🐾"}</span>
              <span>PXL Cats (Luna, Whiskers, Socks)</span>
            </button>
            <div className="my-1 border-t-2 border-line/30" />
            <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">EDITOR</p>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={vimMode}
              onClick={toggleVim}
              className={ITEM}
              title="Toggle Vim keybindings (Normal, Insert, Visual, Ex commands)"
            >
              <span aria-hidden="true" className="w-3.5 shrink-0 text-center font-bold">{vimMode ? "✓" : ""}</span>
              <span>Vim motions</span>
              <span className={KBD}>VIM</span>
            </button>
            {onWarmOfflineCpp && (
              <>
                <div className="my-1 border-t-2 border-line/30" />
                <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">OFFLINE C++ (CLANG 22)</p>
                <button
                  type="button"
                  role="menuitem"
                  disabled={Boolean(offlineCppWarmingLabel)}
                  onClick={onWarmOfflineCpp}
                  className={`${ITEM} disabled:cursor-wait disabled:opacity-65`}
                  title="Download Clang 22 (~28 MB) and prepare <bits/stdc++.h> in this browser so C++ works completely offline"
                >
                  <span aria-hidden="true" className="w-3.5 shrink-0 text-center font-bold">
                    {offlineCppWarmingLabel ? "⟳" : offlineCppCached ? "✓" : "⤓"}
                  </span>
                  <span className="truncate">
                    {offlineCppWarmingLabel
                      ? offlineCppWarmingLabel
                      : offlineCppCached
                        ? "Offline C++ cached"
                        : "Cache offline C++ (~28 MB)"}
                  </span>
                </button>
                {onTogglePreferLocalCpp && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={preferLocalCpp}
                    disabled={icpcActive}
                    onClick={onTogglePreferLocalCpp}
                    className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-50`}
                    title={
                      icpcActive
                        ? "Online ICPC contests use Arena g++ for judge parity (browser C++ still kicks in offline)"
                        : "Compile and run C++ directly in your browser even while online"
                    }
                  >
                    <span aria-hidden="true" className="w-3.5 shrink-0 text-center font-bold">
                      {preferLocalCpp ? "✓" : ""}
                    </span>
                    <span className="truncate">
                      {icpcActive ? "Run C++ in browser (Arena in ICPC)" : "Run C++ in browser"}
                    </span>
                  </button>
                )}
              </>
            )}

            <div className="my-1 border-t-2 border-line/30" />
            <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">SHORTCUTS</p>
            <div className="space-y-1 px-3 py-1 font-mono text-xs text-ink/80">
              <p className="flex justify-between"><span>Run code</span><span>Ctrl/⌘+↵</span></p>
              <p className="flex justify-between"><span>Snapshot & sync</span><span>Ctrl/⌘+S</span></p>
              <p className="flex justify-between"><span>Find / Replace</span><span>Ctrl/⌘+F / H</span></p>
              <p className="flex justify-between"><span>Search files</span><span>Ctrl/⌘+⇧+F</span></p>
              <p className="flex justify-between"><span>New file</span><span>Alt+N</span></p>
              <p className="flex justify-between"><span>Toggle files</span><span>Alt+B</span></p>
              <p className="flex justify-between"><span>Toggle I/O</span><span>Alt+J</span></p>
              <p className="flex justify-between"><span>Presentation</span><span>Alt+P</span></p>
              <p className="flex justify-between"><span>Share / Download</span><span>Alt+S / D</span></p>
            </div>
          </>
        );
      }}
    </Dropdown>
  );
}

export function ContestMoreMenu({
  // Optional ICPC contest utilities
  hubUrl,
  scoreboardUrl,
  problemsetPdfUrl,
  onPrintCode,
  canPrint = false,
  printing = false,
  printCooldownRemSec = 0,
  soundEnabled,
  onToggleSound,
  notifPerm,
  onRequestNotif,
  upsolveUrl,
  onLeaveContest,
  // Offline C++ caching
  onWarmOfflineCpp,
  offlineCppCached = false,
  offlineCppWarmingLabel = null,
  // File & workspace utilities
  onNewFile,
  onOpenHistory,
  historyCount = 0,
  onResetFile,
  onDownload,
  downloadDisabled = false,
  onSyncNow,
}: {
  hubUrl?: string | null;
  scoreboardUrl?: string | null;
  problemsetPdfUrl?: string | null;
  onPrintCode?: () => void;
  canPrint?: boolean;
  printing?: boolean;
  printCooldownRemSec?: number;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  notifPerm?: NotificationPermission | "unsupported";
  onRequestNotif?: () => void;
  upsolveUrl?: string | null;
  onLeaveContest?: () => void;
  onWarmOfflineCpp?: () => void;
  offlineCppCached?: boolean;
  offlineCppWarmingLabel?: string | null;
  onNewFile?: () => void;
  onOpenHistory?: () => void;
  historyCount?: number;
  onResetFile?: () => void;
  onDownload?: () => void;
  downloadDisabled?: boolean;
  onSyncNow?: () => void;
}) {
  const [vimMode, , toggleVim] = useVimMode();
  const hasContestSection = Boolean(
    hubUrl ||
      scoreboardUrl ||
      problemsetPdfUrl ||
      onPrintCode ||
      onToggleSound ||
      (notifPerm && notifPerm !== "unsupported" && notifPerm !== "denied" && onRequestNotif) ||
      upsolveUrl,
  );
  const hasFileSection = Boolean(onNewFile || onOpenHistory || onResetFile || (onDownload && !downloadDisabled) || onSyncNow);

  return (
    <Dropdown
      label={
        <svg viewBox="0 0 16 16" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
          <circle cx="3.2" cy="8" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="12.8" cy="8" r="1.4" />
        </svg>
      }
      ariaLabel="More contest actions"
      align="right"
      width="w-64"
      triggerClassName="inline-flex h-8 w-8 items-center justify-center border border-paper/30 bg-paper/10 text-paper transition-colors hover:border-paper/70 hover:bg-paper/20"
    >
      {(close) => {
        const pick = (fn?: () => void) => () => {
          fn?.();
          close();
        };
        return (
          <>
            {hasContestSection && (
              <>
                <p className="px-3 pt-1.5 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">CONTEST</p>
                {hubUrl && (
                  <a
                    href={hubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    role="menuitem"
                    onClick={close}
                    className={ITEM}
                  >
                    <span aria-hidden="true" className="w-3.5 shrink-0 text-center">🏆</span>
                    <span>Contest Hub</span>
                    <span className={KBD}>↗</span>
                  </a>
                )}
                {scoreboardUrl && (
                  <a
                    href={scoreboardUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    role="menuitem"
                    onClick={close}
                    className={ITEM}
                  >
                    <span aria-hidden="true" className="w-3.5 shrink-0 text-center">📊</span>
                    <span>Live Scoreboard</span>
                    <span className={KBD}>↗</span>
                  </a>
                )}
                {problemsetPdfUrl && (
                  <a
                    href={problemsetPdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    role="menuitem"
                    onClick={close}
                    className={ITEM}
                  >
                    <span aria-hidden="true" className="w-3.5 shrink-0 text-center">📄</span>
                    <span>Full Problemset PDF</span>
                    <span className={KBD}>↗</span>
                  </a>
                )}
                {onPrintCode && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canPrint || printing || printCooldownRemSec > 0}
                    onClick={pick(onPrintCode)}
                    className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-45`}
                    title={
                      !canPrint
                        ? "Code printing is only available while the contest is running"
                        : "Send current editor code to the lab runner print queue"
                    }
                  >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <path d="M4.5 5.5V2.5h7v3M4.5 11.5H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-1.5" />
                      <rect x="4.5" y="9" width="7" height="4.5" />
                    </svg>
                    <span>
                      {printing
                        ? "Printing…"
                        : printCooldownRemSec > 0
                          ? `Print code (${printCooldownRemSec}s)`
                          : "Print code…"}
                    </span>
                  </button>
                )}
                {onToggleSound && typeof soundEnabled === "boolean" && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={soundEnabled}
                    onClick={onToggleSound}
                    className={ITEM}
                  >
                    <span className="w-3.5 shrink-0 text-center font-bold">{soundEnabled ? "✓" : ""}</span>
                    <span>Sound alerts</span>
                  </button>
                )}
                {notifPerm && notifPerm !== "unsupported" && notifPerm !== "denied" && onRequestNotif && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={notifPerm === "granted"}
                    onClick={pick(onRequestNotif)}
                    className={ITEM}
                  >
                    <span className="w-3.5 shrink-0 text-center font-bold">{notifPerm === "granted" ? "✓" : ""}</span>
                    <span>{notifPerm === "granted" ? "Desktop notifications on" : "Enable desktop alerts"}</span>
                  </button>
                )}
                {upsolveUrl && (
                  <a
                    href={upsolveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    role="menuitem"
                    onClick={close}
                    className={ITEM}
                  >
                    <span className="w-3.5 shrink-0 text-center">↗</span>
                    <span>Codeforces upsolve</span>
                  </a>
                )}
              </>
            )}

            {hasFileSection && (
              <>
                {hasContestSection && <div className="my-1 border-t-2 border-line/30" />}
                <p className="px-3 pt-1.5 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">FILE</p>
                {onNewFile && (
                  <button type="button" role="menuitem" onClick={pick(onNewFile)} className={ITEM}>
                    <span className="w-3.5 shrink-0 text-center font-bold">+</span>
                    <span>New file</span>
                    <span className={KBD}>Alt+N</span>
                  </button>
                )}
                {onOpenHistory && (
                  <button type="button" role="menuitem" onClick={pick(onOpenHistory)} className={ITEM}>
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <circle cx="8" cy="8" r="5.5" />
                      <path d="M8 5v3.2l2.2 1.3" />
                    </svg>
                    <span>File history{historyCount > 0 ? ` (${historyCount})` : ""}</span>
                  </button>
                )}
                {onResetFile && (
                  <button type="button" role="menuitem" onClick={pick(onResetFile)} className={ITEM}>
                    <span className="w-3.5 shrink-0 text-center">↺</span>
                    <span>Reset to template</span>
                  </button>
                )}
                {onDownload && !downloadDisabled && (
                  <button type="button" role="menuitem" onClick={pick(onDownload)} className={ITEM}>
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <path d="M8 2.5V10M4.5 6.5L8 10l3.5-3.5M2.5 11.5v2h11v-2" />
                    </svg>
                    <span>Download file</span>
                    <span className={KBD}>Alt+D</span>
                  </button>
                )}
                {onSyncNow && (
                  <button type="button" role="menuitem" onClick={pick(onSyncNow)} className={ITEM}>
                    <span className="w-3.5 shrink-0 text-center">⟳</span>
                    <span>Sync workspace</span>
                    <span className={KBD}>Ctrl+S</span>
                  </button>
                )}
              </>
            )}

            <div className="my-1 border-t-2 border-line/30" />
            <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">EDITOR</p>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={vimMode}
              onClick={toggleVim}
              className={ITEM}
              title="Toggle Vim keybindings (Normal, Insert, Visual, Ex commands)"
            >
              <span className="w-3.5 shrink-0 text-center font-bold">{vimMode ? "✓" : ""}</span>
              <span>Vim motions</span>
              <span className={KBD}>VIM</span>
            </button>

            {onWarmOfflineCpp && (
              <>
                <div className="my-1 border-t-2 border-line/30" />
                <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">OFFLINE C++ (CLANG 22)</p>
                <button
                  type="button"
                  role="menuitem"
                  disabled={Boolean(offlineCppWarmingLabel)}
                  onClick={onWarmOfflineCpp}
                  className={`${ITEM} disabled:cursor-wait disabled:opacity-65`}
                  title="Download Clang 22 (~28 MB) and prepare <bits/stdc++.h> in this browser so C++ works completely offline"
                >
                  <span aria-hidden="true" className="w-3.5 shrink-0 text-center font-bold">
                    {offlineCppWarmingLabel ? "⟳" : offlineCppCached ? "✓" : "⤓"}
                  </span>
                  <span className="truncate">
                    {offlineCppWarmingLabel
                      ? offlineCppWarmingLabel
                      : offlineCppCached
                        ? "Offline C++ cached"
                        : "Cache offline C++ (~28 MB)"}
                  </span>
                </button>
              </>
            )}

            <div className="my-1 border-t-2 border-line/30" />
            <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">SHORTCUTS</p>
            <div className="space-y-1 px-3 py-1 font-mono text-xs text-ink/80">
              <p className="flex justify-between"><span>Run code</span><span>Ctrl/⌘+↵</span></p>
              <p className="flex justify-between"><span>Find / Replace</span><span>Ctrl/⌘+F / H</span></p>
              <p className="flex justify-between"><span>Toggle I/O</span><span>Alt+J</span></p>
              <p className="flex justify-between"><span>Toggle files</span><span>Alt+B</span></p>
            </div>

            {onLeaveContest && (
              <>
                <div className="my-1 border-t-2 border-line/30" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={pick(onLeaveContest)}
                  className={`${ITEM} text-signal`}
                >
                  <span className="w-3.5 shrink-0 text-center font-bold">×</span>
                  <span>Leave ICPC contest…</span>
                </button>
              </>
            )}
          </>
        );
      }}
    </Dropdown>
  );
}
