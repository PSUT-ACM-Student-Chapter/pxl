"use client";

import { useEffect, useRef, useState } from "react";
import { THEMES, type ThemeId, applyTheme, currentTheme } from "@/lib/themes";

// Title bar menus split by job so nothing is buried:
//   - FileMenu: file operations (new, upload, share, download, reset, trash)
//   - ThemeMenu: Light / Dark color themes
//   - PrefsMenu: starter template defaults, auto-start timer, and shortcuts

function Dropdown({
  label,
  ariaLabel,
  align = "left",
  width = "w-60",
  onOpen,
  children,
}: {
  label: React.ReactNode;
  ariaLabel: string;
  align?: "left" | "right";
  width?: string;
  onOpen?: () => void;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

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

  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`inline-flex h-8 items-center gap-1 px-2 font-term text-lg hover:text-phosphor ${open ? "text-phosphor" : ""}`}
      >
        {label}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={ariaLabel}
          className={`absolute top-full ${align === "right" ? "right-0" : "left-0"} z-50 mt-1 max-h-[80dvh] ${width} overflow-y-auto border-[3px] border-line bg-panel py-1 text-ink shadow-[4px_4px_0_0_var(--color-shadow)]`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const ITEM = "flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-sm hover:bg-acm hover:text-white";
const KBD = "ml-auto font-mono text-[11px] opacity-60";

export function FileMenu({
  onNew,
  onNewFolder,
  onUpload,
  uploadDisabled = false,
  onDownload,
  downloadDisabled = false,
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
    <Dropdown label="File ▾" ariaLabel="File">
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

export function ThemeMenu() {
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
            applyTheme(t.id);
            setTheme(t.id);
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
          <span>Theme ▾</span>
        </>
      }
      ariaLabel="Theme"
      width="w-52"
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
}) {
  return (
    <Dropdown
      label={
        <>
          <span aria-hidden="true">⚙</span>
          <span className="hidden sm:inline">Prefs ▾</span>
        </>
      }
      ariaLabel="Preferences and shortcuts"
      width="w-64"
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
              <span className="w-3.5 shrink-0 text-center">★</span>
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
                <span className="w-3.5 shrink-0 text-center">↺</span>
                <span>Reset default {languageLabel}</span>
              </button>
            )}
            <div className="my-1 border-t-2 border-line/30" />
            <p className="px-3 pt-1 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">TIMER</p>
            <button type="button" role="menuitemcheckbox" aria-checked={autoTimer} onClick={onToggleAutoTimer} className={ITEM} title="Automatically start the timer whenever you create a new file">
              <span className="w-3.5 shrink-0 text-center">{autoTimer ? "✓" : "⏱"}</span>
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
              <span className="w-3.5 shrink-0 text-center">{catsEnabled ? "✓" : "🐾"}</span>
              <span>PXL Cats (Luna, Whiskers, Socks)</span>
            </button>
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
