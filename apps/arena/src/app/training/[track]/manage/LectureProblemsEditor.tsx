"use client";

import { useEffect, useState, useTransition } from "react";
import type { TrackProblem } from "@/lib/tracks";
import { deleteProblem, reorderLectureProblems } from "../../actions";
import { AddProblemsForm, ConfirmSubmit, EditProblemForm } from "../../forms";

type ProbSort = "manual" | "added_desc" | "added_asc" | "rating_asc" | "rating_desc" | "role";

function sortProblems(list: TrackProblem[], sortBy: ProbSort): TrackProblem[] {
  if (sortBy === "manual") return list;
  return [...list].sort((a, b) => {
    if (sortBy === "added_desc") return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (sortBy === "added_asc") return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (sortBy === "rating_asc") return (a.rating ?? 9999) - (b.rating ?? 9999);
    if (sortBy === "rating_desc") return (b.rating ?? 0) - (a.rating ?? 0);
    const ra = a.role === "in_class" ? 0 : 1;
    const rb = b.role === "in_class" ? 0 : 1;
    return ra - rb || a.position - b.position;
  });
}

/**
 * Spacious, drag-and-drop lecture problem manager:
 * - Drag rows (⋮⋮) or click ↑/↓ to reorder after adding
 * - Sort by Manual Order, Date Added, Rating, or Section
 * - Clean focused edit panel instead of cramped nested accordions
 */
export function LectureProblemsEditor({
  track,
  semester,
  itemId,
  problems,
}: {
  track: string;
  semester: string;
  itemId: string;
  problems: TrackProblem[];
}) {
  const [list, setList] = useState<TrackProblem[]>(problems);
  const [sortBy, setSortBy] = useState<ProbSort>("manual");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [orderMsg, setOrderMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const t = setTimeout(() => {
      setList(problems);
      setOrderMsg(null);
    }, 0);
    return () => clearTimeout(t);
  }, [problems]);

  const canDrag = sortBy === "manual";
  const shown = sortProblems(list, sortBy);

  const commitReorder = (next: TrackProblem[]) => {
    setList(next);
    setOrderMsg("Saving…");
    startTransition(async () => {
      const res = await reorderLectureProblems(track, semester, itemId, next.map((p) => p.id));
      setOrderMsg(res.ok ? "✓ Order saved" : res.error ?? "Failed to save order");
    });
  };

  const moveBy = (id: string, delta: -1 | 1) => {
    const idx = list.findIndex((p) => p.id === id);
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= list.length) return;
    const next = [...list];
    [next[idx], next[swap]] = [next[swap], next[idx]];
    commitReorder(next);
  };

  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId || !canDrag) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const from = list.findIndex((p) => p.id === dragId);
    const to = list.findIndex((p) => p.id === targetId);
    setDragId(null);
    setOverId(null);
    if (from < 0 || to < 0) return;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    commitReorder(next);
  };

  return (
    <div className="space-y-5 pt-1">
      {list.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-beige/20 px-3 py-2">
            <div className="flex items-center gap-2">
              <label htmlFor={`psort-${itemId}`} className="font-pixel text-[8px] text-ink/70">SORT</label>
              <select
                id={`psort-${itemId}`}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ProbSort)}
                className="field w-auto py-1 text-xs font-semibold"
              >
                <option value="manual">Manual Order</option>
                <option value="added_desc">Date Added (Newest)</option>
                <option value="added_asc">Date Added (Oldest)</option>
                <option value="rating_asc">Rating (Low → High)</option>
                <option value="rating_desc">Rating (High → Low)</option>
                <option value="role">Section (In-Class first)</option>
              </select>
            </div>
            <div className="flex items-center gap-2 text-xs text-ink/70">
              <span>{canDrag ? "⋮⋮ Drag rows (or use ↑/↓) to reorder" : "Switch to Manual Order to drag-reorder"}</span>
              {(pending || orderMsg) && (
                <span className="border border-line bg-phosphor/40 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                  {pending ? "SAVING…" : orderMsg}
                </span>
              )}
            </div>
          </div>

          <ul className="space-y-2.5">
            {shown.map((p, idx) => {
              const isEditing = editingId === p.id;
              const isDragging = dragId === p.id;
              const isOver = overId === p.id && dragId !== p.id;
              return (
                <li
                  key={p.id}
                  draggable={canDrag && !isEditing}
                  onDragStart={() => canDrag && !isEditing && setDragId(p.id)}
                  onDragOver={(e) => {
                    if (!canDrag) return;
                    e.preventDefault();
                    if (overId !== p.id) setOverId(p.id);
                  }}
                  onDragLeave={() => {
                    if (overId === p.id) setOverId(null);
                  }}
                  onDrop={(e) => {
                    if (!canDrag) return;
                    e.preventDefault();
                    handleDrop(p.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverId(null);
                  }}
                  className={`border-2 border-line bg-surface p-3 transition-colors ${
                    isDragging ? "opacity-45" : ""
                  } ${isOver ? "border-t-4 border-t-acm bg-sky/15" : ""}`}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    {canDrag && (
                      <span
                        title="Drag to reorder"
                        aria-hidden
                        className="cursor-grab select-none px-0.5 font-mono text-base text-ink/45 hover:text-ink active:cursor-grabbing"
                      >
                        ⋮⋮
                      </span>
                    )}
                    {canDrag && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0 || pending}
                          onClick={() => moveBy(p.id, -1)}
                          title="Move up"
                          className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          disabled={idx === list.length - 1 || pending}
                          onClick={() => moveBy(p.id, 1)}
                          title="Move down"
                          className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          ↓
                        </button>
                      </div>
                    )}

                    <span className={`inline-block border border-line px-1.5 py-0.5 font-pixel text-[7px] ${p.role === "in_class" ? "bg-sky/70" : "bg-phosphor/70"}`}>
                      {p.role === "in_class" ? "IN-CLASS" : "TRAINING"}
                    </span>
                    <a href={p.url} target="_blank" rel="noreferrer noopener" className="min-w-0 flex-1 font-semibold hover:underline">
                      {p.title} ↗
                    </a>
                    {p.rating && <span className="font-term text-base">*{p.rating}</span>}
                    {p.hints.length > 0 && (
                      <span className="font-term text-base text-ink/70">
                        💡 {p.hints.length} hint{p.hints.length === 1 ? "" : "s"}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => setEditingId(isEditing ? null : p.id)}
                      className={`chip cursor-pointer ${isEditing ? "bg-navy text-paper" : ""}`}
                    >
                      {isEditing ? "✕ CLOSE" : "✎ EDIT & HINTS"}
                    </button>
                    <form action={deleteProblem}>
                      <input type="hidden" name="track" value={track} />
                      <input type="hidden" name="semester" value={semester} />
                      <input type="hidden" name="itemId" value={itemId} />
                      <input type="hidden" name="problemId" value={p.id} />
                      <ConfirmSubmit message={`Remove "${p.title}" from this lecture?`}>REMOVE</ConfirmSubmit>
                    </form>
                  </div>

                  {isEditing && (
                    <div className="mt-4 border-t-2 border-line/15 pt-4">
                      <EditProblemForm track={track} semester={semester} itemId={itemId} problem={p} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="font-term text-lg text-ink/70">&gt; no problems attached yet. Paste CF, Gym, or Private Group links below!</p>
      )}

      <div className="border-t-2 border-line/15 pt-4">
        <AddProblemsForm key={itemId} track={track} semester={semester} itemId={itemId} />
      </div>
    </div>
  );
}
