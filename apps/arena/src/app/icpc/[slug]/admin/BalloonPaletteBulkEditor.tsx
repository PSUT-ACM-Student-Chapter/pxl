"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useTransition } from "react";
import { bulkUpdateIcpcProblemBalloonsAction } from "@/app/icpc/actions";
import { Badge, Button } from "@/components/ui";
import {
  buildDistinctBalloonAssignments,
  findDuplicateBalloons,
  isLightBalloonHex,
  normalizeBalloonHex,
  normalizeBalloonLabel,
  VALID_BALLOON_HEX_RE,
  type BalloonEditableProblem,
} from "@/lib/icpc-balloon-palette";

type BalloonEdit = {
  balloonColor?: string;
  balloonLabel?: string;
  committed?: boolean;
  prevColor?: string;
  prevLabel?: string;
};

type DraftBalloon = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  balloonLabel: string;
};

export function BalloonPaletteBulkEditor({
  slug,
  problems,
  onNotify,
}: {
  slug: string;
  problems: ReadonlyArray<BalloonEditableProblem & { title: string }>;
  onNotify?: (res: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const router = useRouter();
  const bodyId = useId();
  const [, startTransition] = useTransition();
  // Store only explicit user overrides by problem ID so external server prop updates
  // (problem added/deleted/reordered or edited individually) always stay in sync cleanly.
  const [editsById, setEditsById] = useState<Record<string, BalloonEdit>>({});
  const [saving, setSaving] = useState(false);

  const [open, setOpen] = useState(() => {
    const init = findDuplicateBalloons(problems);
    return init.duplicateColors.size > 0 || init.duplicateLabels.size > 0;
  });

  const drafts = useMemo<DraftBalloon[]>(
    () =>
      problems.map((p) => {
        const edit = editsById[p.id];
        const serverColor = normalizeBalloonHex(p.balloonColor || "#EF4444");
        const serverLabel = p.balloonLabel || "";
        // Committed edits hold the saved values only while router.refresh() is still in flight
        // (i.e. server props still match the pre-save snapshot); once refreshed, fresh server props win.
        const useEdit =
          edit &&
          (!edit.committed ||
            (serverColor === edit.prevColor && serverLabel.trim() === edit.prevLabel));
        return {
          id: p.id,
          letter: p.letter,
          title: p.title,
          balloonColor:
            useEdit && edit.balloonColor !== undefined ? edit.balloonColor : serverColor,
          balloonLabel:
            useEdit && edit.balloonLabel !== undefined ? edit.balloonLabel : serverLabel,
        };
      }),
    [problems, editsById],
  );

  const changedItems = useMemo(
    () =>
      problems.flatMap((p) => {
        const edit = editsById[p.id];
        if (!edit || edit.committed) return [];
        const serverColor = normalizeBalloonHex(p.balloonColor || "#EF4444");
        const serverLabel = p.balloonLabel.trim();
        const nextColor =
          edit.balloonColor !== undefined ? normalizeBalloonHex(edit.balloonColor) : serverColor;
        const nextLabel =
          edit.balloonLabel !== undefined ? edit.balloonLabel.trim() : serverLabel;
        if (nextColor === serverColor && nextLabel === serverLabel) return [];
        return [
          {
            problemId: p.id,
            balloonColor: nextColor,
            balloonLabel: nextLabel,
            prevColor: serverColor,
            prevLabel: serverLabel,
          },
        ];
      }),
    [problems, editsById],
  );

  const isDirty = changedItems.length > 0;

  const duplicates = useMemo(() => findDuplicateBalloons(drafts), [drafts]);
  const invalidCount = useMemo(
    () =>
      drafts.filter(
        (d) =>
          !VALID_BALLOON_HEX_RE.test(normalizeBalloonHex(d.balloonColor)) ||
          d.balloonLabel.trim().length === 0,
      ).length,
    [drafts],
  );

  if (problems.length === 0) return null;

  const hasInvalid = invalidCount > 0;
  const duplicateCount = duplicates.colorGroups.length + duplicates.labelGroups.length;

  const updateProblemEdit = (id: string, patch: BalloonEdit) => {
    setEditsById((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch, committed: false },
    }));
  };

  const handleAssignDistinct = () => {
    const assignments = buildDistinctBalloonAssignments(problems);
    const nextEdits: Record<string, BalloonEdit> = {};
    for (const a of assignments) {
      nextEdits[a.problemId] = {
        balloonColor: a.balloonColor,
        balloonLabel: a.balloonLabel,
        committed: false,
      };
    }
    setEditsById(nextEdits);
    setOpen(true);
  };

  const handleSave = () => {
    if (saving || hasInvalid || changedItems.length === 0) return;
    const itemsToSave = changedItems;
    const payload = itemsToSave.map(({ problemId, balloonColor, balloonLabel }) => ({
      problemId,
      balloonColor,
      balloonLabel,
    }));
    setSaving(true);
    startTransition(async () => {
      try {
        const res = await bulkUpdateIcpcProblemBalloonsAction(slug, payload);
        onNotify?.(res);
        if (res.ok) {
          const savedMap: Record<string, BalloonEdit> = {};
          for (const item of itemsToSave) {
            savedMap[item.problemId] = {
              balloonColor: item.balloonColor,
              balloonLabel: item.balloonLabel,
              committed: true,
              prevColor: item.prevColor,
              prevLabel: item.prevLabel,
            };
          }
          setEditsById(savedMap);
          router.refresh();
        }
      } catch {
        onNotify?.({
          ok: false,
          error: "Failed to save balloon colors. Check your connection and try again.",
        });
      } finally {
        setSaving(false);
      }
    });
  };

  return (
    <section
      aria-label="Bulk balloon color and name editor"
      className="border-2 border-line bg-panel px-4 py-3 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-pixel text-xs text-title">🎈 BALLOON COLORS &amp; NAMES</span>
          {hasInvalid ? (
            <Badge tone="danger">
              {invalidCount} invalid {invalidCount === 1 ? "entry" : "entries"}
            </Badge>
          ) : duplicateCount > 0 ? (
            <Badge tone="warning">
              {duplicateCount} duplicate{duplicateCount === 1 ? "" : "s"}
            </Badge>
          ) : (
            <Badge tone="success">All {drafts.length} distinct</Badge>
          )}
          {isDirty && <Badge tone="info">Unsaved</Badge>}
          {!open && (
            <div className="hidden sm:flex items-center gap-1 ml-1">
              {drafts.slice(0, 20).map((d) => {
                const normHex = normalizeBalloonHex(d.balloonColor);
                const hexValid = VALID_BALLOON_HEX_RE.test(normHex);
                const bg = hexValid ? normHex : "#EF4444";
                return (
                  <span
                    key={d.id}
                    title={`Problem ${d.letter}: ${d.balloonLabel || "Unnamed"} (${normHex || "invalid"})`}
                    className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-line/50 font-mono text-[9px] font-bold"
                    style={{
                      backgroundColor: bg,
                      color: isLightBalloonHex(bg) ? "#111827" : "#FFFFFF",
                    }}
                  >
                    {d.letter}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={saving}
            onClick={handleAssignDistinct}
          >
            Assign Distinct Colors
          </Button>
          {isDirty && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={saving || hasInvalid}
              onClick={handleSave}
            >
              {saving ? "Saving…" : "Save All Colors"}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Collapse" : "Edit All"}
          </Button>
        </div>
      </div>

      {open && (
        <div id={bodyId} className="space-y-3 border-t border-line/25 pt-3">
          {duplicateCount > 0 && (
            <div
              role="status"
              className="border border-amber-500/70 bg-amber-500/15 px-3 py-2 font-mono text-xs text-amber-950 dark:text-amber-200"
            >
              <strong>Duplicate balloon warning:</strong>{" "}
              {[
                ...duplicates.colorGroups.map(
                  (g) => `Color ${g.color} shared by ${g.letters.join(", ")}`,
                ),
                ...duplicates.labelGroups.map(
                  (g) => `Name "${g.label}" shared by ${g.letters.join(", ")}`,
                ),
              ].join(" · ")}
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {drafts.map((d) => {
              const normHex = normalizeBalloonHex(d.balloonColor);
              const hexValid = VALID_BALLOON_HEX_RE.test(normHex);
              const labelEmpty = d.balloonLabel.trim().length === 0;
              const isDupColor = hexValid && duplicates.duplicateColors.has(normHex);
              const isDupLabel =
                !labelEmpty &&
                duplicates.duplicateLabels.has(normalizeBalloonLabel(d.balloonLabel));
              const hasError = !hexValid || labelEmpty;
              const hasIssue = hasError || isDupColor || isDupLabel;
              return (
                <div
                  key={d.id}
                  className={`flex items-center gap-2 border bg-surface px-2.5 py-2 ${
                    hasError
                      ? "border-rose-500"
                      : hasIssue
                        ? "border-amber-500"
                        : "border-line/35"
                  }`}
                >
                  <span
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center border border-line/50 font-mono text-xs font-black text-title bg-panel"
                    title={`${d.letter}. ${d.title}`}
                  >
                    {d.letter}
                  </span>
                  <input
                    type="color"
                    aria-label={`Problem ${d.letter} balloon color`}
                    value={hexValid ? normHex : "#EF4444"}
                    disabled={saving}
                    onChange={(e) => {
                      updateProblemEdit(d.id, {
                        balloonColor: e.target.value.toUpperCase(),
                      });
                    }}
                    className="h-7 w-7 shrink-0 cursor-pointer border border-control bg-transparent p-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <input
                      type="text"
                      aria-label={`Problem ${d.letter} balloon name`}
                      aria-invalid={labelEmpty || undefined}
                      placeholder="Color name"
                      maxLength={40}
                      disabled={saving}
                      value={d.balloonLabel}
                      onChange={(e) => {
                        updateProblemEdit(d.id, { balloonLabel: e.target.value });
                      }}
                      className={`w-full border bg-panel px-2 py-0.5 font-mono text-xs text-ink ${
                        labelEmpty
                          ? "border-rose-500"
                          : isDupLabel
                            ? "border-amber-500"
                            : "border-control"
                      }`}
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        aria-label={`Problem ${d.letter} balloon hex`}
                        aria-invalid={!hexValid || undefined}
                        maxLength={7}
                        disabled={saving}
                        value={d.balloonColor}
                        onChange={(e) => {
                          updateProblemEdit(d.id, {
                            balloonColor: e.target.value.toUpperCase(),
                          });
                        }}
                        className={`w-20 border bg-panel px-1.5 py-0.5 font-mono text-[11px] uppercase text-ink tabular-nums ${
                          !hexValid
                            ? "border-rose-500"
                            : isDupColor
                              ? "border-amber-500"
                              : "border-control"
                        }`}
                      />
                      {labelEmpty && (
                        <span className="font-mono text-[10px] font-bold text-rose-700 dark:text-rose-300">
                          Required
                        </span>
                      )}
                      {!hexValid && (
                        <span className="font-mono text-[10px] font-bold text-rose-700 dark:text-rose-300">
                          Invalid hex
                        </span>
                      )}
                      {(isDupColor || isDupLabel) && (
                        <span className="font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300">
                          DUP
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="font-mono text-[11px] text-ink/70">
              Changes update the Scoreboard, Balloon Runner queue, Contest Hub, and Print Packets together.
            </p>
            <div className="flex items-center gap-2">
              {isDirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={() => setEditsById({})}
                >
                  Reset
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving || hasInvalid || !isDirty}
                onClick={handleSave}
              >
                {saving ? "Saving…" : "Save All Colors"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
