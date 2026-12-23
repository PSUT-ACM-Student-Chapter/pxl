"use client";

import { useRef, useState, useTransition } from "react";
import { ConfirmModal } from "@/components/ConfirmButton";
import { showUndoToast } from "@/components/UndoToast";
import { Window } from "@/components/Window";
import { Button, Card } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import {
  HOME_BLOCK_META,
  type HomeBlockId,
  type HomeLayoutConfig,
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
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pending, startTransition] = useTransition();

  const confirmedLayoutRef = useRef<HomeLayoutConfig>(initialLayout);
  const confirmedCustomizedRef = useRef(initialCustomized);
  const reqSeqRef = useRef(0);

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
        setNotice("Saved your Home layout.");
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (isStaleDeploymentError(err)) {
          if (tryReloadForStaleDeployment()) return;
          setLayout(confirmedLayoutRef.current);
          setCustomized(confirmedCustomizedRef.current);
          setNotice("A new version is live — reload the page to continue.");
          return;
        }
        setLayout(confirmedLayoutRef.current);
        setCustomized(confirmedCustomizedRef.current);
        setNotice("Couldn't save layout — please try again.");
      }
    });
  }

  function handleReorder(id: HomeBlockId, delta: -1 | 1) {
    if (pending) return;
    const available = layout.order.filter((b) => Boolean(blocks[b]));
    const idx = available.indexOf(id);
    const neighbor = available[idx + delta];
    if (!neighbor) return;
    const fromIdx = layout.order.indexOf(id);
    const toIdx = layout.order.indexOf(neighbor);
    if (fromIdx === -1 || toIdx === -1) return;
    const resolved = [...layout.order];
    [resolved[fromIdx], resolved[toIdx]] = [resolved[toIdx]!, resolved[fromIdx]!];
    if (sameHomeOrder(resolved, layout.order)) return;
    persistMine({ ...layout, order: resolved });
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
        setNotice("Reset to the default Home layout.");
        showUndoToast({
          message: "Home layout reset to default.",
          onUndo: async () => {
            const undoSeq = ++reqSeqRef.current;
            const undoRes = await saveMyHomeLayout(prevLayout);
            if (!undoRes.ok) throw new Error(undoRes.error);
            if (undoSeq !== reqSeqRef.current) return;
            confirmedLayoutRef.current = undoRes.layout;
            confirmedCustomizedRef.current = true;
            setLayout(undoRes.layout);
            setCustomized(true);
            setNotice("Restored your custom layout.");
          },
        });
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (isStaleDeploymentError(err)) {
          if (tryReloadForStaleDeployment()) return;
          setNotice("A new version is live — reload the page to continue.");
          return;
        }
        setNotice("Couldn't reset layout — please try again.");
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
        setNotice("Saved as the global default for everyone.");
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (isStaleDeploymentError(err)) {
          if (tryReloadForStaleDeployment()) return;
          setNotice("A new version is live — reload the page to continue.");
          return;
        }
        setNotice("Couldn't save global layout — please try again.");
      }
    });
  }

  const hiddenSet = new Set(layout.hidden);
  const availableIds = layout.order.filter((id) => Boolean(blocks[id]));
  const visibleIds = availableIds.filter((id) => !hiddenSet.has(id));
  const hiddenCount = availableIds.length - visibleIds.length;
  const differsFromDefault = !sameHomeLayout(layout, clubDefault);

  return (
    <div className="space-y-4">
      <ConfirmModal
        open={confirmReset}
        title="Reset Home Layout"
        message="Reset your personal Home blocks and order back to the Arena default?"
        confirmLabel="Reset layout"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          setConfirmReset(false);
          handleReset();
        }}
      />

      <Dialog
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        title="Customize Home"
        icon="⚙"
        description="Choose which cards appear on your Home screen and reorder them. Changes save automatically."
        size="md"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {customized && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => {
                    setCustomizeOpen(false);
                    setConfirmReset(true);
                  }}
                >
                  Reset to default
                </Button>
              )}
              {isAdmin && differsFromDefault && (
                <Button variant="secondary" size="sm" disabled={pending} onClick={handleSetGlobalDefault}>
                  Save as club default
                </Button>
              )}
            </div>
            <Button variant="primary" size="sm" onClick={() => setCustomizeOpen(false)}>
              Done
            </Button>
          </div>
        }
      >
        <div className="space-y-2">
          <p className="min-h-4 text-xs text-ink/70" aria-live="polite">
            {pending ? "Saving…" : notice ?? `${visibleIds.length} of ${availableIds.length} cards shown`}
          </p>
          <ul className="divide-y divide-line-soft border-2 border-line-soft bg-panel">
            {availableIds.map((id, idx) => {
              const meta = HOME_BLOCK_META[id];
              const visible = !hiddenSet.has(id);
              return (
                <li
                  key={id}
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 transition-colors ${
                    visible ? "bg-surface" : "bg-panel"
                  }`}
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={visible}
                      disabled={pending}
                      onChange={() => handleToggleHidden(id)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-acm"
                    />
                    <span className="min-w-0">
                      <span className={`block text-sm font-semibold ${visible ? "text-title" : "text-ink/80"}`}>
                        {meta.label}
                      </span>
                      <span className="block text-xs text-ink/75">{meta.hint}</span>
                    </span>
                  </label>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={idx === 0 || pending}
                      onClick={() => handleReorder(id, -1)}
                      aria-label={`Move ${meta.label} up`}
                      className="px-2"
                    >
                      ↑
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={idx === availableIds.length - 1 || pending}
                      onClick={() => handleReorder(id, 1)}
                      aria-label={`Move ${meta.label} down`}
                      className="px-2"
                    >
                      ↓
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </Dialog>

      {visibleIds.length === 0 ? (
        <Card className="p-6 text-center">
          <p className="text-sm font-medium text-ink/80">All Home cards are currently hidden.</p>
          <div className="mt-3 flex justify-center">
            <Button variant="secondary" size="sm" onClick={() => setCustomizeOpen(true)}>
              <span aria-hidden>⚙</span> Choose cards
            </Button>
          </div>
        </Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
          {visibleIds.map((id) => {
            const block = blocks[id]!;
            const isFull = HOME_BLOCK_META[id].span === "full";
            return (
              <div key={id} className={`min-w-0 ${isFull ? "md:col-span-2 lg:col-span-3" : ""}`}>
                <Window title={block.title} className={`h-full ${block.className ?? ""}`} bodyClassName={block.bodyClassName}>
                  {block.content}
                </Window>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <p className="text-xs text-ink/65" aria-live="polite">
          {pending ? "Saving layout…" : notice ?? ""}
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setNotice(null);
            setCustomizeOpen(true);
          }}
        >
          <span aria-hidden>⚙</span> Customize Home{hiddenCount > 0 ? ` · +${hiddenCount} more` : ""}
        </Button>
      </div>
    </div>
  );
}
