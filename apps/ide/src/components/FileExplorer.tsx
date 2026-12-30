"use client";

import { useMemo, useState } from "react";
import { WorkspaceSearch } from "@/components/WorkspaceSearch";
import { LANGUAGES, type Language } from "@/lib/ide";
import { buildFileTree, type FolderNode, type IdeFile, type IdeTemplate } from "@/lib/workspace";

const langShort = (l: Language) => (l === "cpp" ? "C++" : l === "java" ? "Java" : "Py");

export type ExplorerTab = "files" | "search" | "templates";

export function FileExplorer({
  files,
  folders,
  activeFileId,
  width,
  trashCount,
  renamingFileId,
  renameDraft,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onStartRename,
  onSelectFile,
  onNewFile,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveFile,
  onDeleteFile,
  onUpload,
  uploadDisabled,
  onResetFile,
  onOpenHistory,
  onOpenTrash,
  onCollapse,
  // Search tab
  searchFocusSignal,
  onOpenMatch,
  onReplaceInFiles,
  // Templates tab
  explorerTab,
  onExplorerTabChange,
  templates,
  currentLanguage,
  onSaveAsTemplate,
  onInsertTemplate,
  onNewFileFromTemplate,
  onSetDefaultTemplate,
  onDeleteTemplate,
  onResetBuiltInDefault,
  mobileDrawer = false,
}: {
  files: IdeFile[];
  folders: string[];
  activeFileId: string | null;
  width: number;
  trashCount: number;
  renamingFileId: string | null;
  renameDraft: string;
  onRenameDraftChange: (v: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onStartRename: (f: IdeFile) => void;
  onSelectFile: (id: string) => void;
  onNewFile: (folder?: string) => void;
  onCreateFolder: (path: string) => void;
  onRenameFolder: (oldPath: string, newPath: string) => void;
  onDeleteFolder: (path: string) => void;
  onMoveFile: (fileId: string, targetFolder: string | undefined, beforeFileId?: string | null) => void;
  onDeleteFile: (f: IdeFile) => void;
  onUpload: () => void;
  uploadDisabled: boolean;
  onResetFile: () => void;
  onOpenHistory: () => void;
  onOpenTrash: () => void;
  onCollapse: () => void;
  searchFocusSignal?: number;
  onOpenMatch: (fileId: string, line: number, col: number) => void;
  onReplaceInFiles: (updates: { fileId: string; code: string; count: number }[], replacement: string) => void;
  explorerTab: ExplorerTab;
  onExplorerTabChange: (t: ExplorerTab) => void;
  templates: IdeTemplate[];
  currentLanguage: Language;
  onSaveAsTemplate: (name: string, setAsDefault: boolean) => void;
  onInsertTemplate: (t: IdeTemplate) => void;
  onNewFileFromTemplate: (t: IdeTemplate) => void;
  onSetDefaultTemplate: (id: string) => void;
  onDeleteTemplate: (id: string) => void;
  onResetBuiltInDefault: (lang: Language) => void;
  mobileDrawer?: boolean;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [folderDraft, setFolderDraft] = useState("");

  // Drag-and-drop state
  const [dragFileId, setDragFileId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null); // "root" | "trash" | `folder:${path}` | `file:${id}`

  // Templates creation state
  const [tplName, setTplName] = useState("");
  const [tplDefault, setTplDefault] = useState(false);
  const [tplFilter, setTplFilter] = useState<"all" | Language>("all");

  const tree = useMemo(() => buildFileTree(files, folders), [files, folders]);

  const sortedTemplates = useMemo(() => {
    const filtered = tplFilter === "all" ? templates : templates.filter((t) => t.language === tplFilter);
    return [...filtered].sort((a, b) => {
      if (a.language === currentLanguage && b.language !== currentLanguage) return -1;
      if (b.language === currentLanguage && a.language !== currentLanguage) return 1;
      if (a.isDefault && !b.isDefault) return -1;
      if (b.isDefault && !a.isDefault) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [templates, tplFilter, currentLanguage]);

  const toggleFolder = (path: string) => setCollapsed((c) => ({ ...c, [path]: !c[path] }));

  const commitNewFolder = () => {
    const clean = newFolderName.trim();
    setAddingFolder(false);
    setNewFolderName("");
    if (clean) onCreateFolder(clean);
  };

  const commitFolderRename = () => {
    if (renamingFolder && folderDraft.trim()) {
      onRenameFolder(renamingFolder, folderDraft.trim());
    }
    setRenamingFolder(null);
    setFolderDraft("");
  };

  const onDragStartFile = (e: React.DragEvent, f: IdeFile) => {
    setDragFileId(f.id);
    e.dataTransfer.setData("text/x-pxl-file", f.id);
    e.dataTransfer.effectAllowed = "move";
  };

  const onDragEnd = () => {
    setDragFileId(null);
    setDropTarget(null);
  };

  const isInternalDrag = (e: React.DragEvent) => e.dataTransfer.types.includes("text/x-pxl-file");

  const renderFileRow = (f: IdeFile, depth: number) => {
    const isActive = f.id === activeFileId;
    const isRenaming = f.id === renamingFileId;
    const isOver = dropTarget === `file:${f.id}`;
    return (
      <li
        key={f.id}
        className={`group relative ${isOver ? "border-t-2 border-acm" : ""}`}
        onDragOver={(e) => {
          if (!isInternalDrag(e) || dragFileId === f.id) return;
          e.preventDefault();
          e.stopPropagation();
          setDropTarget(`file:${f.id}`);
        }}
        onDragLeave={() => setDropTarget((cur) => (cur === `file:${f.id}` ? null : cur))}
        onDrop={(e) => {
          const movedId = e.dataTransfer.getData("text/x-pxl-file");
          if (!movedId || movedId === f.id) return;
          e.preventDefault();
          e.stopPropagation();
          onMoveFile(movedId, f.folder, f.id);
          onDragEnd();
        }}
      >
        {isRenaming ? (
          <input
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            value={renameDraft}
            maxLength={40}
            onChange={(e) => onRenameDraftChange(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") onCommitRename();
              if (e.key === "Escape") onCancelRename();
            }}
            aria-label="File name"
            className="w-full border-y-2 border-acm bg-[var(--code-bg)] px-3 py-1 font-mono text-sm outline-none"
          />
        ) : (
          <div
            draggable
            onDragStart={(e) => onDragStartFile(e, f)}
            onDragEnd={onDragEnd}
            style={{ paddingLeft: `${10 + depth * 14}px` }}
            className={`flex cursor-grab items-center active:cursor-grabbing ${
              isActive ? "bg-acm/20 font-semibold" : "hover:bg-ink/5"
            } ${dragFileId === f.id ? "opacity-45" : ""}`}
          >
            <button
              type="button"
              onClick={() => onSelectFile(f.id)}
              onDoubleClick={() => {
                onSelectFile(f.id);
                onStartRename(f);
              }}
              aria-current={isActive ? "true" : undefined}
              title="Click to open · Double-click to rename · Drag to reorder, move to folder, or drop on Trash"
              className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pr-1 text-left font-mono text-sm"
            >
              <span className="w-7 shrink-0 font-term text-base text-acm">{langShort(f.language)}</span>
              <span className="truncate">{f.name || "untitled"}</span>
            </button>
            <button
              type="button"
              onClick={() => onDeleteFile(f)}
              aria-label={`Move ${f.name || "untitled"} to trash`}
              title="Move to trash"
              className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center font-mono text-sm text-ink/45 opacity-70 hover:bg-signal/15 hover:text-signal hover:opacity-100 group-hover:opacity-100"
            >
              ×
            </button>
          </div>
        )}
      </li>
    );
  };

  const countFolderFiles = (node: FolderNode): number =>
    node.files.length + node.children.reduce((acc, c) => acc + countFolderFiles(c), 0);

  const renderFolder = (node: FolderNode) => {
    const isCollapsed = Boolean(collapsed[node.path]);
    const isOver = dropTarget === `folder:${node.path}`;
    const isRenaming = renamingFolder === node.path;
    const totalCount = countFolderFiles(node);

    return (
      <li key={node.path}>
        {isRenaming ? (
          <input
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            value={folderDraft}
            maxLength={60}
            onChange={(e) => setFolderDraft(e.target.value)}
            onBlur={commitFolderRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitFolderRename();
              if (e.key === "Escape") setRenamingFolder(null);
            }}
            aria-label="Folder path"
            className="w-full border-y-2 border-acm bg-[var(--code-bg)] px-3 py-1 font-mono text-xs outline-none"
          />
        ) : (
          <div
            style={{ paddingLeft: `${8 + node.depth * 14}px` }}
            onDragOver={(e) => {
              if (!isInternalDrag(e)) return;
              e.preventDefault();
              e.stopPropagation();
              setDropTarget(`folder:${node.path}`);
            }}
            onDragLeave={() => setDropTarget((cur) => (cur === `folder:${node.path}` ? null : cur))}
            onDrop={(e) => {
              const movedId = e.dataTransfer.getData("text/x-pxl-file");
              if (!movedId) return;
              e.preventDefault();
              e.stopPropagation();
              onMoveFile(movedId, node.path);
              setCollapsed((c) => ({ ...c, [node.path]: false }));
              onDragEnd();
            }}
            className={`group flex items-center py-1 pr-1 font-mono text-xs select-none ${
              isOver ? "bg-acm/25 ring-2 ring-inset ring-acm" : "hover:bg-ink/5"
            }`}
          >
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              onDoubleClick={() => {
                setRenamingFolder(node.path);
                setFolderDraft(node.path);
              }}
              title="Click to expand/collapse · Double-click to rename · Drop files here"
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold text-ink/85"
            >
              <span className="w-3 text-center text-[10px] text-ink/60">{isCollapsed ? "▸" : "▾"}</span>
              <span aria-hidden>📁</span>
              <span className="truncate">{node.name}</span>
              <span className="ml-auto pr-1 text-[10px] font-normal text-ink/50">{totalCount}</span>
            </button>
            <button
              type="button"
              onClick={() => onNewFile(node.path)}
              title={`New file inside ${node.name}`}
              aria-label={`New file inside ${node.name}`}
              className="hidden h-5 w-5 items-center justify-center text-ink/60 hover:text-acm group-hover:inline-flex"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => onDeleteFolder(node.path)}
              title="Move folder and its files to trash"
              aria-label={`Move folder ${node.name} to trash`}
              className="hidden h-5 w-5 items-center justify-center text-ink/50 hover:text-signal group-hover:inline-flex"
            >
              ×
            </button>
          </div>
        )}
        {!isCollapsed && (
          <ul>
            {node.children.map((child) => renderFolder(child))}
            {node.files.map((f) => renderFileRow(f, node.depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  const activeFile = files.find((f) => f.id === activeFileId) ?? files[0];

  return (
    <aside
      aria-label="Explorer and templates"
      className={
        mobileDrawer
          ? "flex h-full w-[min(18rem,85vw)] shrink-0 flex-col border-r-[3px] border-line bg-panel shadow-[6px_0_0_0_var(--color-shadow)]"
          : "hidden shrink-0 flex-col bg-panel md:flex md:w-[min(var(--explorer),28vw)] lg:w-[var(--explorer)]"
      }
      style={mobileDrawer ? undefined : ({ "--explorer": `${width}px` } as React.CSSProperties)}
    >
      {/* Segmented header: FILES | SEARCH | TEMPLATES */}
      <div className="flex items-center gap-1.5 border-b-2 border-line/35 bg-panel px-2 py-1.5">
        <div role="tablist" aria-label="Explorer sections" className="grid min-w-0 flex-1 grid-cols-3 border-2 border-line bg-surface">
          <button
            type="button"
            role="tab"
            aria-selected={explorerTab === "files"}
            onClick={() => onExplorerTabChange("files")}
            title="Files"
            className={`inline-flex items-center justify-center gap-1 px-1 py-1 font-mono text-[11px] transition ${
              explorerTab === "files"
                ? "bg-acm font-bold text-white shadow-inner"
                : "text-ink/60 hover:bg-ink/5 hover:text-ink"
            }`}
          >
            <span aria-hidden>📁</span>
            <span className="truncate">Files</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={explorerTab === "search"}
            onClick={() => onExplorerTabChange("search")}
            title="Search across all files (Ctrl/⌘+Shift+F)"
            className={`inline-flex items-center justify-center gap-1 border-l-2 border-line px-1 py-1 font-mono text-[11px] transition ${
              explorerTab === "search"
                ? "bg-acm font-bold text-white shadow-inner"
                : "text-ink/60 hover:bg-ink/5 hover:text-ink"
            }`}
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3 w-3 shrink-0" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5L14 14" strokeLinecap="square" />
            </svg>
            <span className="truncate">Search</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={explorerTab === "templates"}
            onClick={() => onExplorerTabChange("templates")}
            title="Templates"
            className={`inline-flex items-center justify-center gap-1 border-l-2 border-line px-1 py-1 font-mono text-[11px] transition ${
              explorerTab === "templates"
                ? "bg-acm font-bold text-white shadow-inner"
                : "text-ink/60 hover:bg-ink/5 hover:text-ink"
            }`}
          >
            <span aria-hidden>★</span>
            <span className="truncate">Tpls</span>
          </button>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center font-mono text-base text-ink/60 hover:text-acm ${
            mobileDrawer ? "pointer-coarse:min-h-11 pointer-coarse:min-w-11" : ""
          }`}
          aria-label={mobileDrawer ? "Close sidebar" : "Collapse sidebar"}
          title={mobileDrawer ? "Close sidebar" : "Collapse sidebar (Alt+B)"}
        >
          {mobileDrawer ? "×" : "‹"}
        </button>
      </div>

      {explorerTab === "search" ? (
        <WorkspaceSearch
          files={files}
          focusSignal={searchFocusSignal}
          onOpenMatch={onOpenMatch}
          onReplaceInFiles={onReplaceInFiles}
        />
      ) : explorerTab === "files" ? (
        <>
          {/* Quick actions strip */}
          <div className="flex items-center justify-between gap-1 border-b border-line/20 px-2.5 py-1.5">
            <span className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onNewFile()}
                className="inline-flex h-6 items-center gap-1 border border-line/50 bg-surface px-1.5 font-mono text-[11px] hover:border-acm hover:text-acm"
                title="New file (Alt+N)"
              >
                <span>+</span>
                <span>file</span>
              </button>
              <button
                type="button"
                onClick={() => setAddingFolder((v) => !v)}
                className="inline-flex h-6 items-center gap-1 border border-line/50 bg-surface px-1.5 font-mono text-[11px] hover:border-acm hover:text-acm"
                title="Create a virtual folder (stored flat internally)"
              >
                <span>📁+</span>
              </button>
            </span>
            <button
              type="button"
              disabled={uploadDisabled}
              onClick={onUpload}
              className="inline-flex h-6 items-center gap-1 border border-line/50 bg-surface px-1.5 font-mono text-[11px] hover:border-acm hover:text-acm disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Upload file"
              title={uploadDisabled ? "Uploads are locked during Contest Mode" : "Upload a file from your computer"}
            >
              <span>{uploadDisabled ? "🔒" : "↑"}</span>
              <span>upload</span>
            </button>
          </div>

          {addingFolder && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitNewFolder();
              }}
              className="flex items-center gap-1 border-b border-line/25 bg-surface px-2 py-1.5"
            >
              <input
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setAddingFolder(false)}
                placeholder="folder or dp/trees"
                maxLength={50}
                className="min-w-0 flex-1 border border-line bg-[var(--code-bg)] px-1.5 py-0.5 font-mono text-xs outline-none focus:border-acm"
              />
              <button type="submit" className="border border-line bg-acm px-1.5 py-0.5 font-mono text-[11px] text-white">
                Add
              </button>
            </form>
          )}

          {/* File tree (root drop zone) */}
          <div
            className={`min-h-0 flex-1 overflow-y-auto py-1 ${dropTarget === "root" ? "bg-acm/10 ring-2 ring-inset ring-acm" : ""}`}
            onDragOver={(e) => {
              if (!isInternalDrag(e)) return;
              e.preventDefault();
              setDropTarget("root");
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropTarget((cur) => (cur === "root" ? null : cur));
              }
            }}
            onDrop={(e) => {
              const movedId = e.dataTransfer.getData("text/x-pxl-file");
              if (!movedId) return;
              e.preventDefault();
              onMoveFile(movedId, undefined);
              onDragEnd();
            }}
          >
            <ul>
              {tree.folders.map((folder) => renderFolder(folder))}
              {tree.rootFiles.map((f) => renderFileRow(f, 0))}
            </ul>
            {dragFileId && (
              <p className="px-3 pt-2 font-mono text-[10px] text-ink/60">
                Drop on a folder, another file to reorder, empty area for root, or Trash below.
              </p>
            )}
          </div>

          {/* Bottom bar: rename, history, reset, and Trash drop zone */}
          <div className="flex items-center justify-between gap-1 border-t-2 border-line/30 px-2.5 py-2 font-mono text-xs">
            <span className="flex flex-wrap items-center gap-2">
              {activeFile && (
                <button type="button" onClick={() => onStartRename(activeFile)} className="hover:text-acm hover:underline">
                  rename
                </button>
              )}
              {activeFile && (
                <button
                  type="button"
                  onClick={onOpenHistory}
                  className="hover:text-acm hover:underline"
                  title="View and restore previous snapshots of this file"
                >
                  history{(activeFile.history?.length ?? 0) > 0 ? ` (${activeFile.history!.length})` : ""}
                </button>
              )}
              <button type="button" onClick={onResetFile} className="hover:text-acm hover:underline" title="Reset current file to starter template">
                reset
              </button>
            </span>
            <button
              type="button"
              onClick={onOpenTrash}
              onDragOver={(e) => {
                if (!isInternalDrag(e)) return;
                e.preventDefault();
                e.stopPropagation();
                setDropTarget("trash");
              }}
              onDragLeave={() => setDropTarget((cur) => (cur === "trash" ? null : cur))}
              onDrop={(e) => {
                const movedId = e.dataTransfer.getData("text/x-pxl-file");
                const target = files.find((x) => x.id === movedId);
                if (target) {
                  e.preventDefault();
                  e.stopPropagation();
                  onDeleteFile(target);
                }
                onDragEnd();
              }}
              className={`inline-flex items-center gap-1.5 border px-2 py-1 transition ${
                dropTarget === "trash"
                  ? "border-signal bg-signal text-white ring-2 ring-signal/50"
                  : "border-line/40 bg-surface text-ink/85 hover:border-acm hover:text-acm"
              }`}
              aria-label={`Open trash (${trashCount} deleted item${trashCount === 1 ? "" : "s"})`}
              title="View trash, or drag any file here to move it to trash"
            >
              <span>🗑</span>
              <span>{dropTarget === "trash" ? "Drop!" : "Trash"}</span>
              {trashCount > 0 && <span className="bg-acm px-1 text-[10px] font-bold text-white">{trashCount}</span>}
            </button>
          </div>
        </>
      ) : (
        /* TEMPLATES MANAGER TAB */
        <div className="flex min-h-0 flex-1 flex-col">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = tplName.trim() || `${langShort(currentLanguage)} Template`;
              onSaveAsTemplate(clean, tplDefault);
              setTplName("");
              setTplDefault(false);
            }}
            className="space-y-1.5 border-b-2 border-line/25 bg-surface/60 p-2.5"
          >
            <p className="font-pixel text-[7px] tracking-widest text-ink/70">SAVE CURRENT FILE AS TEMPLATE</p>
            <input
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder={`e.g. ${langShort(currentLanguage)} Fast IO / DSU`}
              maxLength={40}
              className="w-full border border-line bg-[var(--code-bg)] px-2 py-1 font-mono text-xs outline-none focus:border-acm"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1 font-mono text-[11px] text-ink/80">
                <input type="checkbox" checked={tplDefault} onChange={(e) => setTplDefault(e.target.checked)} />
                Default {langShort(currentLanguage)}
              </label>
              <button type="submit" className="border-2 border-line bg-acm px-2 py-0.5 font-mono text-[11px] font-semibold text-white hover:brightness-110">
                + Save
              </button>
            </div>
          </form>

          {/* Language filter pills */}
          <div className="flex items-center gap-1 border-b border-line/20 px-2.5 py-1.5 font-mono text-[11px]">
            {(["all", "cpp", "java", "python"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTplFilter(k)}
                className={`border px-1.5 py-0.5 ${
                  tplFilter === k ? "border-line bg-navy text-paper" : "border-line/30 bg-surface text-ink/75 hover:text-ink"
                }`}
              >
                {k === "all" ? "All" : langShort(k)}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
            {sortedTemplates.length === 0 ? (
              <p className="py-4 text-center font-mono text-xs text-ink/65">
                No saved templates yet. Save your current file above to reuse starters, DSU, Segment Tree, etc.
              </p>
            ) : (
              sortedTemplates.map((t) => (
                <div key={t.id} className="border-2 border-line/40 bg-surface p-2 font-mono text-xs">
                  <div className="flex items-center justify-between gap-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="bg-acm/15 px-1 text-[10px] font-bold text-acm">{langShort(t.language)}</span>
                      <span className="truncate font-semibold">{t.name}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onSetDefaultTemplate(t.id)}
                      title={t.isDefault ? `Default starter for ${LANGUAGES[t.language].label}` : `Set as default ${LANGUAGES[t.language].label} starter`}
                      className={`px-1 text-sm ${t.isDefault ? "text-amber" : "text-ink/35 hover:text-amber"}`}
                    >
                      ★
                    </button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onInsertTemplate(t)}
                      className="border border-line/50 bg-panel px-1.5 py-0.5 hover:border-acm hover:text-acm"
                      title="Replace active file code with this template"
                    >
                      Use
                    </button>
                    <button
                      type="button"
                      onClick={() => onNewFileFromTemplate(t)}
                      className="border border-line/50 bg-panel px-1.5 py-0.5 hover:border-acm hover:text-acm"
                      title="Create a new file using this template"
                    >
                      + New file
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteTemplate(t.id)}
                      className="ml-auto px-1 text-ink/50 hover:text-signal"
                      aria-label={`Move template ${t.name} to trash`}
                      title="Move template to trash"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="border-t-2 border-line/30 px-2.5 py-2 font-mono text-[11px] text-ink/75">
            <button
              type="button"
              onClick={() => onResetBuiltInDefault(currentLanguage)}
              className="hover:text-acm hover:underline"
            >
              ↺ Restore built-in {langShort(currentLanguage)} default
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
