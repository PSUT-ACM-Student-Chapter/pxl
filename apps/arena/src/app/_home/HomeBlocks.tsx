"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { ConfirmModal } from "@/components/ConfirmButton";
import { showUndoToast } from "@/components/UndoToast";
import { Window } from "@/components/Window";
import {
  HOME_BLOCK_META,
  type HomeBlockId,
  type HomeLayoutConfig,
  moveHomeBlock,
  sameHomeLayout,
  sameHomeOrder,
  toggleHomeBlock,
} from "@/lib/home-blocks";
import { isStaleDeploymentError, tryReloadForStaleDeployment } from "@/lib/stale-action";
import { resetMyHomeLayout, saveMyHomeLayout, setGlobalHomeLayout } from "./actions";

export type HomeBlockEntry = {
  title: string;
  content: React.ReactNode;
  bodyClassName?: string;
  className?: string;
};

export function HomeBlocks({
  blocks,
  initialLayout,
  globalLayout,
  initialCustomized,
  isAdmin,
}: {
  blocks: Partial<Record<HomeBlockId, HomeBlockEntry>>;
  initialLayout: HomeLayoutConfig;
  globalLayout: HomeLayoutConfig;
  initialCustomized: boolean;
  isAdmin: boolean;
}) {
  const [layout, setLayout] = useState<HomeLayoutConfig>(initialLayout);
  const [clubDefault, setClubDefault] = useState<HomeLayoutConfig>(globalLayout);
  const [customized, setCustomized] = useState(initialCustomized);
  const [editing, setEditing] = useState(false);
  const [handleArmed, setHandleArmed] = useState<HomeBlockId | null>(null);
  const [dragging, setDragging] = useState<HomeBlockId | null>(null);
  const [over, setOver] = useState<HomeBlockId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pending, startTransition] = useTransition();

  const confirmedLayoutRef = useRef<HomeLayoutConfig>(initialLayout);
  const confirmedCustomizedRef = useRef(initialCustomized);
  const reqSeqRef = useRef(0);

  // Release armed title-bar drag state even if the pointer is released outside the card.
  useEffect(() => {
    if (!handleArmed) return;
    const clear = () => setHandleArmed(null);
    window.addEventListener("mouseup", clear);
    window.addEventListener("pointerup", clear);
    return () => {
      window.removeEventListener("mouseup", clear);
      window.removeEventListener("pointerup", clear);
    };
  }, [handleArmed]);

  function persistMine(next: HomeLayoutConfig) {
    const seq = ++reqSeqRef.current;
    setLayout(next);
    setCustomized(true);
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await saveMyHomeLayout(next);
        if (seq !== reqSeqRef.current) return;
        if (!res.ok) {
          setLayout(confirmedLayoutRef.current);
          setCustomized(confirmedCustomizedRef.current);
          setNotice(res.error);
          return;
        }
        confirmedLayoutRef.current = res.layout;
        confirmedCustomizedRef.current = true;
        setNotice("saved your layout.");
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (isStaleDeploymentError(err)) {
          if (tryReloadForStaleDeployment()) return;
          setLayout(confirmedLayoutRef.current);
          setCustomized(confirmedCustomizedRef.current);
          setNotice("a new version is live — reload the page to continue.");
          return;
        }
        setLayout(confirmedLayoutRef.current);
        setCustomized(confirmedCustomizedRef.current);
        setNotice("couldn't save layout — please try again.");
      }
    });
  }

  function handleShift(id: HomeBlockId, delta: -1 | 1) {
    if (pending) return;
    const visible = layout.order.filter((b) => blocks[b] && !layout.hidden.includes(b));
    const idx = visible.indexOf(id);
    const neighbor = visible[idx + delta];
    if (!neighbor) return;
    const nextOrder = moveHomeBlock(layout.order, id, neighbor);
    if (sameHomeOrder(nextOrder, layout.order)) return;
    persistMine({ ...layout, order: nextOrder });
  }

  function handleToggleHidden(id: HomeBlockId) {
    if (pending) return;
    persistMine({ ...layout, hidden: toggleHomeBlock(layout.hidden, id) });
  }

  function handleReset() {
    const prevLayout = layout;
    const seq = ++reqSeqRef.current;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await resetMyHomeLayout();
        if (seq !== reqSeqRef.current) return;
        if (!res.ok) {
          setNotice(res.error);
          return;
        }
        confirmedLayoutRef.current = res.layout;
        confirmedCustomizedRef.current = false;
        setLayout(res.layout);
        setClubDefault(res.layout);
        setCustomized(false);
        setNotice("reset to the global default.");
        showUndoToast({
          message: "Home layout reset to global default.",
          onUndo: async () => {
            const undoRes = await saveMyHomeLayout(prevLayout);
            if (!undoRes.ok) throw new Error(undoRes.error);
            confirmedLayoutRef.current = undoRes.layout;
            confirmedCustomizedRef.current = true;
            setLayout(undoRes.layout);
            setCustomized(true);
            setNotice("restored your custom layout.");
          },
        });
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (isStaleDeploymentError(err)) {
          if (tryReloadForStaleDeployment()) return;
          setNotice("a new version is live — reload the page to continue.");
          return;
        }
        setNotice("couldn't reset layout — please try again.");
      }
    });
  }

  function handleSetGlobalDefault() {
    const seq = ++reqSeqRef.current;
    const next = layout;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await setGlobalHomeLayout(next);
        if (seq !== reqSeqRef.current) return;
        if (!res.ok) {
          setNotice(res.error);
          return;
        }
        confirmedLayoutRef.current = res.layout;
        confirmedCustomizedRef.current = false;
        setLayout(res.layout);
        setClubDefault(res.layout);
        setCustomized(false);
        setNotice("saved as the global default for everyone.");
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (isStaleDeploymentError(err)) {
          if (tryReloadForStaleDeployment()) return;
          setNotice("a new version is live — reload the page to continue.");
          return;
        }
        setNotice("couldn't save global layout — please try again.");
      }
    });
  }

  const hiddenSet = new Set(layout.hidden);
  const availableIds = layout.order.filter((id) => Boolean(blocks[id]));
  const visibleIds = availableIds.filter((id) => !hiddenSet.has(id));
  const hiddenIds = availableIds.filter((id) => hiddenSet.has(id));
  const differsFromDefault = !sameHomeLayout(layout, clubDefault);

  return (
    <div className="space-y-4">
      <ConfirmModal
        open={confirmReset}
        title="RESET HOME LAYOUT"
        message="Reset your personal home block order and hidden blocks back to the global default?"
        confirmLabel="RESET LAYOUT"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          setConfirmReset(false);
          handleReset();
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink/65" aria-live="polite">
          {pending
            ? "Saving layout…"
            : notice
              ? notice
              : editing
                ? "Drag cards, use ◀ ▶ to reorder, or hide/show blocks below."
                : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && differsFromDefault && (
            <button type="button" onClick={handleSetGlobalDefault} disabled={pending} className="chip">
              ★ SET AS GLOBAL DEFAULT
            </button>
          )}
          {customized && (
            <button type="button" onClick={() => setConfirmReset(true)} disabled={pending} className="chip">
              ↺ RESET
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setEditing((e) => !e);
              setNotice(null);
            }}
            aria-pressed={editing}
            className="chip"
          >
            {editing ? "✓ DONE" : `⚙ CUSTOMIZE${hiddenIds.length ? ` (${hiddenIds.length} hidden)` : ""}`}
          </button>
        </div>
      </div>

      {editing && hiddenIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-2 border-dashed border-line bg-panel/80 p-3">
          <span className="font-pixel text-[8px] text-ink/70">HIDDEN BLOCKS:</span>
          {hiddenIds.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => handleToggleHidden(id)}
              disabled={pending}
              className="chip"
            >
              + {HOME_BLOCK_META[id].label.toUpperCase()}
            </button>
          ))}
        </div>
      )}

      {visibleIds.length === 0 ? (
        <div className="border-2 border-dashed border-line bg-panel p-6 text-center">
          <p className="font-term text-xl text-ink/80">&gt; all home blocks are hidden.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {hiddenIds.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => handleToggleHidden(id)}
                disabled={pending}
                className="chip"
              >
                + SHOW {HOME_BLOCK_META[id].label.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
          {visibleIds.map((id, idx) => {
            const block = blocks[id]!;
            const isFull = HOME_BLOCK_META[id].span === "full";
            const isDragged = dragging === id;
            const isDropTarget = dragging !== null && over === id && dragging !== id;

            return (
              <div
                key={id}
                draggable={!pending && (editing || handleArmed === id)}
                onDragStart={(e) => {
                  if (pending || (!editing && handleArmed !== id)) {
                    e.preventDefault();
                    return;
                  }
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", id);
                  setDragging(id);
                  setNotice(null);
                }}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (over !== id) setOver(id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!dragging || dragging === id) return;
                  const nextOrder = moveHomeBlock(layout.order, dragging, id);
                  setDragging(null);
                  setOver(null);
                  setHandleArmed(null);
                  if (!sameHomeOrder(nextOrder, layout.order)) {
                    persistMine({ ...layout, order: nextOrder });
                  }
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                  setHandleArmed(null);
                }}
                className={`min-w-0 transition-opacity ${isFull ? "md:col-span-2 lg:col-span-3" : ""} ${
                  isDragged ? "opacity-45" : ""
                } ${isDropTarget ? "outline-3 outline-dashed outline-amber outline-offset-2" : ""} ${
                  editing ? "cursor-grab active:cursor-grabbing" : ""
                }`}
              >
                <Window
                  title={block.title}
                  className={`h-full ${block.className ?? ""}`}
                  bodyClassName={block.bodyClassName}
                  barProps={{
                    className: "cursor-grab select-none active:cursor-grabbing",
                    title: "Drag to reorder",
                    onMouseDown: (e) => {
                      if (pending || (e.target as HTMLElement).closest("button")) return;
                      setHandleArmed(id);
                    },
                  }}
                  barRight={
                    editing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleShift(id, -1)}
                          disabled={idx === 0 || pending}
                          aria-label={`Move ${block.title} earlier`}
                          className="border-2 border-control bg-surface px-1.5 py-0.5 font-sans text-xs font-bold leading-none text-ink hover:bg-amber disabled:opacity-35"
                        >
                          ◀
                        </button>
                        <button
                          type="button"
                          onClick={() => handleShift(id, 1)}
                          disabled={idx === visibleIds.length - 1 || pending}
                          aria-label={`Move ${block.title} later`}
                          className="border-2 border-control bg-surface px-1.5 py-0.5 font-sans text-xs font-bold leading-none text-ink hover:bg-amber disabled:opacity-35"
                        >
                          ▶
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleHidden(id)}
                          disabled={pending}
                          aria-label={`Hide ${block.title}`}
                          title="Hide block"
                          className="border-2 border-control bg-surface px-1.5 py-0.5 font-sans text-xs font-bold leading-none text-signal hover:bg-signal hover:text-white disabled:opacity-35"
                        >
                          ✕
                        </button>
                      </>
                    ) : (
                      <span className="font-sans text-sm leading-none tracking-tighter text-ink/45" aria-hidden>
                        ⋮⋮
                      </span>
                    )
                  }
                >
                  {block.content}
                </Window>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
