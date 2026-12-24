"use client";

import { useMemo, useState } from "react";
import { Badge, Button } from "@pxl/ui";
import { Dialog } from "@pxl/ui/Dialog";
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

  const selected = history.find((r) => r.id === selectedId) ?? history[0] ?? null;
  const currentLines = file.code.split("\n").length;

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`File History — ${file.name || "untitled"} (${history.length})`}
      description="Snapshots are saved automatically on runs, every 5 min of editing, before template/reset/restore, and on sync conflicts."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onSaveSnapshotNow}
            title="Save a manual snapshot of the current code"
          >
            + Snapshot now
          </Button>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {history.length === 0 ? (
        <div className="py-8 text-center font-mono text-sm text-ink/70">
          <p>No previous snapshots for this file yet.</p>
          <p className="mt-2 text-xs text-ink/60">
            Run your code, edit for a few minutes, or click <strong>+ Snapshot now</strong> below to save a checkpoint.
          </p>
        </div>
      ) : (
        <div className="grid min-h-0 grid-cols-1 overflow-hidden rounded-[2px] border-[1.5px] border-line-soft bg-surface md:grid-cols-[240px_1fr]">
          {/* Revision list */}
          <ul className="max-h-56 divide-y divide-line-soft overflow-y-auto border-b border-line-soft md:max-h-[55dvh] md:border-r md:border-b-0">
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
                    className={`flex w-full cursor-pointer flex-col gap-1 px-3 py-2 text-left font-mono text-xs transition focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
                      isSelected ? "bg-sky/50 font-semibold" : "hover:bg-subtle/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate">{formatRevisionTime(rev.at)}</span>
                      <span className="shrink-0 font-term text-sm text-acm-dark">{langShort(rev.language)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-normal text-ink/70">
                      {rev.reason && (
                        <Badge tone={rev.reason === "conflict" ? "danger" : "neutral"}>
                          {REASON_LABEL[rev.reason]}
                        </Badge>
                      )}
                      <span>{lines} lines</span>
                      {sameAsCurrent && <Badge tone="info">current</Badge>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Selected revision preview */}
          {selected && (
            <div className="flex min-h-0 flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft bg-subtle/60 px-3 py-2 font-mono text-xs">
                <span className="text-ink/75">
                  {formatRevisionTime(selected.at)} · {selected.code.split("\n").length} lines (current: {currentLines})
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenAsNewFile(selected)}
                    title="Create a new file from this snapshot without touching the current file"
                  >
                    Open as new file
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onRestore(selected)}
                    title="Replace the current file with this snapshot (your current code is saved to history first)"
                  >
                    Restore version
                  </Button>
                </div>
              </div>
              <pre className="min-h-48 max-h-[50dvh] flex-1 overflow-auto bg-[var(--code-bg)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                {selected.code}
              </pre>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
