"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SEARCH_OPTIONS,
  type SearchOptions,
  replaceAllInText,
  searchWorkspaceFiles,
} from "@/lib/editor-search";
import type { Language } from "@/lib/ide";
import type { IdeFile } from "@/lib/workspace";
import { captureIdeEvent } from "./PostHogAnalytics";

const langShort = (l: Language) => (l === "cpp" ? "C++" : l === "java" ? "Java" : "Py");

function Snippet({
  lineText,
  start,
  end,
  multiLine,
}: {
  lineText: string;
  start: number;
  end: number;
  multiLine: boolean;
}) {
  // Trim leading indentation and crop long lines around the match so it fits the sidebar cleanly.
  const lead = lineText.length - lineText.trimStart().length;
  const trimmed = lineText.slice(lead);
  const relStart = Math.max(0, start - lead);
  const relEnd = Math.max(relStart, end - lead);

  let windowStart = 0;
  let prefix = "";
  if (relStart > 22) {
    windowStart = relStart - 16;
    prefix = "…";
  }
  const view = trimmed.slice(windowStart, windowStart + 90);
  const s = Math.max(0, relStart - windowStart);
  const e = Math.min(view.length, Math.max(s, relEnd - windowStart));
  const suffix = windowStart + 90 < trimmed.length ? "…" : multiLine ? " ↵" : "";

  return (
    <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
      {prefix}
      {view.slice(0, s)}
      <mark className="bg-amber/45 px-0.5 font-semibold text-ink">{view.slice(s, e) || " "}</mark>
      {view.slice(e)}
      {suffix}
    </span>
  );
}

export function WorkspaceSearch({
  files,
  focusSignal = 0,
  onOpenMatch,
  onReplaceInFiles,
}: {
  files: IdeFile[];
  focusSignal?: number;
  onOpenMatch: (fileId: string, line: number, col: number) => void;
  onReplaceInFiles: (updates: { fileId: string; code: string; count: number }[], replacement: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [opts, setOpts] = useState<SearchOptions>(DEFAULT_SEARCH_OPTIONS);
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({});
  const [debounced, setDebounced] = useState<{ files: IdeFile[]; query: string; opts: SearchOptions }>({
    files,
    query: "",
    opts: DEFAULT_SEARCH_OPTIONS,
  });

  useEffect(() => {
    if (!focusSignal) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusSignal]);

  useEffect(() => {
    const delay = query ? 120 : 0;
    const t = setTimeout(() => setDebounced({ files, query, opts }), delay);
    return () => clearTimeout(t);
  }, [files, query, opts]);

  const { results, totalMatches, error } = useMemo(
    () => searchWorkspaceFiles(debounced.files, debounced.query, debounced.opts),
    [debounced],
  );

  const toggleBtn = (active: boolean) =>
    `h-6 min-w-6 border-2 px-1.5 font-mono text-[11px] font-bold transition ${
      active
        ? "border-acm bg-acm text-white"
        : "border-line/40 bg-surface text-ink/70 hover:border-line hover:text-ink"
    }`;

  const handleReplaceFile = (fileId: string) => {
    const f = files.find((item) => item.id === fileId);
    if (!f || !query) return;
    const res = replaceAllInText(f.code, query, replacement, opts);
    if (res.count > 0) {
      captureIdeEvent("ide_workspace_search_used", {
        action: "replace_file",
        regex: Boolean(opts.regexp),
        match_count: res.count,
      });
      onReplaceInFiles([{ fileId: f.id, code: res.next, count: res.count }], replacement);
    }
  };

  const handleReplaceAll = () => {
    if (!query || results.length === 0) return;
    const updates: { fileId: string; code: string; count: number }[] = [];
    for (const group of results) {
      const f = files.find((item) => item.id === group.fileId);
      if (!f) continue;
      const res = replaceAllInText(f.code, query, replacement, opts);
      if (res.count > 0) updates.push({ fileId: f.id, code: res.next, count: res.count });
    }
    if (updates.length > 0) {
      captureIdeEvent("ide_workspace_search_used", {
        action: "replace_all",
        regex: Boolean(opts.regexp),
        match_count: updates.reduce((sum, u) => sum + u.count, 0),
      });
      onReplaceInFiles(updates, replacement);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-1.5 border-b-2 border-line/30 p-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowReplace((v) => !v)}
            aria-expanded={showReplace}
            aria-label="Toggle replace in files"
            title="Toggle replace in files"
            className="flex h-7 w-6 shrink-0 items-center justify-center border-2 border-line/40 bg-surface font-mono text-xs text-ink hover:border-acm hover:text-acm"
          >
            {showReplace ? "▾" : "▸"}
          </button>
          <div className="relative flex min-w-0 flex-1 items-center">
            <input
              ref={inputRef}
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search all files…"
              aria-label="Search across all files"
              spellCheck={false}
              className="h-7 min-w-0 flex-1 border-2 border-line bg-[var(--code-bg)] pl-2 pr-6 font-mono text-xs outline-none focus:border-acm"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                title="Clear search"
                className="absolute right-1 flex h-5 w-5 items-center justify-center font-mono text-xs text-ink/55 hover:text-ink"
              >
                ×
              </button>
            )}
          </div>
        </div>

        {showReplace && (
          <div className="flex items-center gap-1 pl-7">
            <input
              type="text"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  handleReplaceAll();
                }
              }}
              placeholder="Replace with…"
              aria-label="Replace across all files"
              spellCheck={false}
              className="h-7 min-w-0 flex-1 border-2 border-line bg-[var(--code-bg)] px-2 font-mono text-xs outline-none focus:border-acm"
            />
            <button
              type="button"
              disabled={!query || totalMatches === 0}
              onClick={handleReplaceAll}
              title="Replace all matches across all files (Ctrl/⌘+Enter)"
              className="h-7 shrink-0 border-2 border-line bg-surface px-2 font-mono text-[11px] font-semibold hover:border-acm hover:bg-acm hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {totalMatches > 0 ? `All (${totalMatches})` : "All"}
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 pl-7" role="group" aria-label="Search options">
          <button
            type="button"
            aria-pressed={opts.caseSensitive}
            onClick={() => setOpts((o) => ({ ...o, caseSensitive: !o.caseSensitive }))}
            title="Match case"
            className={toggleBtn(opts.caseSensitive)}
          >
            Aa
          </button>
          <button
            type="button"
            aria-pressed={opts.wholeWord}
            onClick={() => setOpts((o) => ({ ...o, wholeWord: !o.wholeWord }))}
            title="Match whole word"
            className={toggleBtn(opts.wholeWord)}
          >
            W
          </button>
          <button
            type="button"
            aria-pressed={opts.regexp}
            onClick={() =>
              setOpts((o) => ({
                ...o,
                regexp: !o.regexp,
                ignoreWhitespace: !o.regexp ? false : o.ignoreWhitespace,
              }))
            }
            title="Use regular expression"
            className={toggleBtn(opts.regexp)}
          >
            .*
          </button>
          <button
            type="button"
            aria-pressed={opts.ignoreWhitespace}
            onClick={() =>
              setOpts((o) => ({
                ...o,
                ignoreWhitespace: !o.ignoreWhitespace,
                regexp: !o.ignoreWhitespace ? false : o.regexp,
              }))
            }
            title="Ignore whitespace differences (e.g. for(int i=0) matches for (int i = 0))"
            className={toggleBtn(opts.ignoreWhitespace)}
          >
            ␣
          </button>
        </div>

        {error ? (
          <p className="pl-7 font-mono text-[11px] font-semibold text-signal">{error}</p>
        ) : query ? (
          <p className="pl-7 font-mono text-[11px] text-ink/65">
            {totalMatches === 0
              ? "No matches found."
              : `${totalMatches} match${totalMatches === 1 ? "" : "es"} in ${results.length} file${results.length === 1 ? "" : "s"}`}
          </p>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {!query ? (
          <p className="px-3 py-6 text-center font-mono text-xs text-ink/60">
            Type to search across all {files.length} file{files.length === 1 ? "" : "s"}.
            <br />
            <span className="text-[11px] opacity-80">Ctrl/⌘+F searches the open file.</span>
          </p>
        ) : (
          <ul className="space-y-1">
            {results.map((group) => {
              const isCollapsed = Boolean(collapsedFiles[group.fileId]);
              return (
                <li key={group.fileId}>
                  <div className="group flex items-center gap-1 bg-ink/5 px-2 py-1 font-mono text-xs">
                    <button
                      type="button"
                      onClick={() => setCollapsedFiles((c) => ({ ...c, [group.fileId]: !c[group.fileId] }))}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      <span className="w-3 shrink-0 text-[10px] text-ink/60">{isCollapsed ? "▸" : "▾"}</span>
                      <span className="shrink-0 font-term text-sm text-acm">{langShort(group.language)}</span>
                      <span className="min-w-0 flex-1 truncate font-semibold">
                        {group.folder ? `${group.folder}/${group.fileName}` : group.fileName}
                      </span>
                      <span className="shrink-0 rounded-xs bg-acm/15 px-1 text-[10px] font-bold text-acm tabular-nums">
                        {group.totalInFile}
                      </span>
                    </button>
                    {showReplace && (
                      <button
                        type="button"
                        onClick={() => handleReplaceFile(group.fileId)}
                        title={`Replace all ${group.totalInFile} match${group.totalInFile === 1 ? "" : "es"} in ${group.fileName}`}
                        className="shrink-0 border border-line/50 bg-surface px-1.5 py-0.5 text-[10px] hover:border-acm hover:bg-acm hover:text-white"
                      >
                        replace
                      </button>
                    )}
                  </div>
                  {!isCollapsed && (
                    <ul>
                      {group.matches.map((m, idx) => (
                        <li key={`${m.line}:${m.col}:${idx}`}>
                          <button
                            type="button"
                            onClick={() => {
                              captureIdeEvent("ide_workspace_search_used", {
                                action: "jump",
                                regex: Boolean(opts.regexp),
                                match_count: totalMatches,
                              });
                              onOpenMatch(group.fileId, m.line, m.col);
                            }}
                            className="flex w-full items-baseline gap-2 px-3 py-1 text-left hover:bg-acm/15"
                          >
                            <span className="w-7 shrink-0 text-right font-mono text-[10px] text-ink/50 tabular-nums">
                              {m.line}
                            </span>
                            <Snippet
                              lineText={m.lineText}
                              start={m.highlightStart}
                              end={m.highlightEnd}
                              multiLine={m.multiLine}
                            />
                          </button>
                        </li>
                      ))}
                      {group.totalInFile > group.matches.length && (
                        <li className="px-3 py-1 font-mono text-[10px] text-ink/55">
                          +{group.totalInFile - group.matches.length} more in this file
                        </li>
                      )}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
