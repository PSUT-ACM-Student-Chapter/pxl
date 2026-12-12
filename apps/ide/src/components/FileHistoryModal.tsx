"use client";

import { useEffect, useMemo, useState } from "react";
import type { Language } from "@/lib/ide";
import { materializeHistory, type IdeFile, type IdeFileRevision, type IdeRevisionReason } from "@/lib/workspace";

const langShort = (l: Language) => (l === "cpp" ? "C++" : l === "java" ? "Java" : "Py");

const REASON_LABEL: Record<IdeRevisionReason, string> = {
  auto: "auto-save",
  run: "on run",
  template: "before template",
  reset: "before reset",
  restore: "before restore",
  conflict: "sync conflict",
};

function formatRevisionTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function FileHistoryModal({
  file,
  onClose,
  onSaveSnapshotNow,
  onRestore,
  onOpenAsNewFile,
}: {
  file: IdeFile;
  onClose: () => void;
  onSaveSnapshotNow: () => void;
  onRestore: (rev: IdeFileRevision) => void;
  onOpenAsNewFile: (rev: IdeFileRevision) => void;
}) {
  const history = useMemo(() => materializeHistory(file.history), [file.history]);
  const [selectedId, setSelectedId] = useState<string | null>(() => history[0]?.id ?? null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const selected = history.find((r) => r.id === selectedId) ?? history[0] ?? null;
  const currentLines = file.code.split("\n").length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`History for ${file.name || "untitled"}`}
      className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-3xl flex-col border-[3px] border-line bg-panel text-ink shadow-[6px_6px_0_0_var(--color-shadow)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/30 px-4 py-3">
          <div className="min-w-0">
            <h2 className="font-pixel text-[10px] tracking-widest">
              FILE HISTORY — <span className="text-acm">{file.name || "untitled"}</span> ({history.length})
            </h2>
            <p className="mt-1 font-mono text-[11px] text-ink/70">
              Snapshots are saved automatically on runs, every 5 min of editing, before template/reset/restore, and on sync conflicts.
            </p>
          </div>
          <div className="flex items-center gap-2 font-mono text-xs">
            <button
              type="button"
              onClick={onSaveSnapshotNow}
              className="border-2 border-line bg-surface px-2.5 py-1 hover:border-acm hover:text-acm"
              title="Save a manual snapshot of the current code"
            >
              + Snapshot now
            </button>
            <button type="button" onClick={onClose} className="px-1.5 py-1 font-semibold hover:underline">
              close
            </button>
          </div>
        </div>

        {/* Body */}
        {history.length === 0 ? (
          <div className="px-6 py-10 text-center font-mono text-sm text-ink/70">
            <p>No previous snapshots for this file yet.</p>
            <p className="mt-2 text-xs text-ink/60">
              Run your code, edit for a few minutes, or click <strong>+ Snapshot now</strong> above to save a checkpoint.
            </p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[240px_1fr]">
            {/* Revision list */}
            <ul className="max-h-56 divide-y divide-line/20 overflow-y-auto border-b-2 border-line/30 md:max-h-none md:border-r-2 md:border-b-0">
              {history.map((rev) => {
                const isSelected = selected?.id === rev.id;
                const lines = rev.code.split("\n").length;
                const sameAsCurrent = rev.code === file.code && rev.language === file.language;
                return (
                  <li key={rev.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(rev.id)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`flex w-full flex-col gap-1 px-3 py-2 text-left font-mono text-xs transition ${
                        isSelected ? "bg-acm/20 font-semibold" : "hover:bg-ink/5"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate">{formatRevisionTime(rev.at)}</span>
                        <span className="shrink-0 font-term text-sm text-acm">{langShort(rev.language)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-normal text-ink/70">
                        {rev.reason && (
                          <span
                            className={`border px-1 py-0.5 ${
                              rev.reason === "conflict"
                                ? "border-signal/60 bg-signal/10 text-signal"
                                : "border-line/30 bg-surface text-ink/80"
                            }`}
                          >
                            {REASON_LABEL[rev.reason]}
                          </span>
                        )}
                        <span>{lines} lines</span>
                        {sameAsCurrent && <span className="text-acm">current</span>}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>

            {/* Selected revision preview */}
            {selected && (
              <div className="flex min-h-0 flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/20 bg-surface/60 px-3 py-2 font-mono text-xs">
                  <span className="text-ink/75">
                    {formatRevisionTime(selected.at)} · {selected.code.split("\n").length} lines (current: {currentLines})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenAsNewFile(selected)}
                      className="border-2 border-line bg-surface px-2 py-1 hover:border-acm hover:text-acm"
                      title="Create a new file from this snapshot without touching the current file"
                    >
                      Open as new file
                    </button>
                    <button
                      type="button"
                      onClick={() => onRestore(selected)}
                      className="border-2 border-line bg-acm px-2.5 py-1 font-semibold text-white hover:brightness-110"
                      title="Replace the current file with this snapshot (your current code is saved to history first)"
                    >
                      Restore version
                    </button>
                  </div>
                </div>
                <pre className="min-h-48 flex-1 overflow-auto bg-[var(--code-bg)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                  {selected.code}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
