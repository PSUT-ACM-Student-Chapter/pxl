"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { ConfirmModal } from "@/components/ConfirmButton";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { showUndoToast } from "@/components/UndoToast";
import { Window } from "@/components/Window";
import { Button, Card } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import {
  HOME_BLOCK_META,
  HOME_LAYOUT_PRESETS,
  type HomeBlockId,
  type HomeLayoutConfig,
  type HomePresetId,
  matchHomePreset,
  presetHomeLayout,
  sameHomeLayout,
  sameHomeOrder,
  toggleHomeBlock,
} from "@/lib/home-blocks";
import { toggleQuickPin } from "@/lib/home-popular-model";
import {
  EMPTY_NAV_PREFS,
  MAX_PINNED_FAVORITES,
  type StoredNavPrefs,
} from "@/lib/nav-quick-access";
import { isStaleDeploymentError, tryReloadForStaleDeployment } from "@/lib/stale-action";
import { resetMyHomeLayout, saveMyHomeLayout, setGlobalHomeLayout } from "./actions";
import {
  HOME_FOCUS_RING as FOCUS_RING,
  OPEN_HOME_CUSTOMIZE_EVENT,
  QUICK_ACCESS_VISIBILITY_EVENT,
  readScopedNavPrefsFromStorage,
  setQuickAccessVisibility,
  writeScopedNavPrefsAndNotify,
} from "./home-customize-events";

export type HomeBlockEntry = {
  title: string;
  content: React.ReactNode;
  bodyClassName?: string;
  className?: string;
};

export type HomeQuickAccessConfig = {
  viewerScope: string;
  initialPrefs: StoredNavPrefs | null;
  initialHidden: boolean;
  allowedPages: { href: string; label: string }[];
};

export function HomeBlocks({
  blocks,
  initialLayout,
  globalLayout,
  initialCustomized,
  isAdmin,
  quickAccessConfig,
}: {
  blocks: Partial<Record<HomeBlockId, HomeBlockEntry>>;
  initialLayout: HomeLayoutConfig;
  globalLayout: HomeLayoutConfig;
  initialCustomized: boolean;
  isAdmin: boolean;
  quickAccessConfig?: HomeQuickAccessConfig;
}) {
  const [layout, setLayout] = useState<HomeLayoutConfig>(initialLayout);
  const [clubDefault, setClubDefault] = useState<HomeLayoutConfig>(globalLayout);
  const [customized, setCustomized] = useState(initialCustomized);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [pinsExpanded, setPinsExpanded] = useState(false);
  const [quickHidden, setQuickHidden] = useState(quickAccessConfig?.initialHidden ?? false);
  const [navPrefs, setNavPrefs] = useState<StoredNavPrefs>(() => quickAccessConfig?.initialPrefs ?? EMPTY_NAV_PREFS);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pending, startTransition] = useTransition();

  const pinsPanelId = useId();
  const confirmedLayoutRef = useRef<HomeLayoutConfig>(initialLayout);
  const confirmedCustomizedRef = useRef(initialCustomized);
  const reqSeqRef = useRef(0);
  const selfNavDispatchRef = useRef(false);
  const hasQuickAccess = Boolean(quickAccessConfig);
  const viewerScope = quickAccessConfig?.viewerScope ?? "anon";
  const initialNavFallbackRef = useRef<StoredNavPrefs>(quickAccessConfig?.initialPrefs ?? EMPTY_NAV_PREFS);

  useEffect(() => {
    initialNavFallbackRef.current = quickAccessConfig?.initialPrefs ?? EMPTY_NAV_PREFS;
  }, [quickAccessConfig?.initialPrefs]);

  // Open dialog when top-header "Customize home screen" button is clicked.
  useEffect(() => {
    const onOpen = () => {
      setNotice(null);
      setCustomizeOpen(true);
    };
    window.addEventListener(OPEN_HOME_CUSTOMIZE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_HOME_CUSTOMIZE_EVENT, onOpen);
  }, []);

  // Stay synced if user toggles Quick Access directly on QuickAccessStrip.
  useEffect(() => {
    if (!hasQuickAccess) return;
    const onVisibility = (e: Event) => {
      const detail = (e as CustomEvent<{ viewerScope?: string; hidden?: boolean }>).detail;
      if (!detail || detail.viewerScope !== viewerScope || typeof detail.hidden !== "boolean") return;
      setQuickHidden(detail.hidden);
    };
    window.addEventListener(QUICK_ACCESS_VISIBILITY_EVENT, onVisibility);
    return () => window.removeEventListener(QUICK_ACCESS_VISIBILITY_EVENT, onVisibility);
  }, [hasQuickAccess, viewerScope]);

  // Sync with sidebar / QuickAccessStrip pin changes only while Customize dialog is open.
  useEffect(() => {
    if (!hasQuickAccess || !customizeOpen) return;
    const applyIfPinsChanged = (candidate: StoredNavPrefs) => {
      setNavPrefs((prev) =>
        prev.pins.length === candidate.pins.length &&
        prev.pins.every((pin, i) => pin === candidate.pins[i])
          ? prev
          : candidate,
      );
    };
    const syncPrefs = () => {
      if (selfNavDispatchRef.current) return;
      const { prefs: stored } = readScopedNavPrefsFromStorage(
        viewerScope,
        initialNavFallbackRef.current,
      );
      applyIfPinsChanged(stored);
    };
    const t = window.setTimeout(syncPrefs, 0);
    window.addEventListener("pxl:nav-prefs-updated", syncPrefs);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pxl:nav-prefs-updated", syncPrefs);
    };
  }, [hasQuickAccess, customizeOpen, viewerScope]);

  const allowedPages = useMemo(() => quickAccessConfig?.allowedPages ?? [], [quickAccessConfig?.allowedPages]);
  const allowedPageSet = useMemo(() => new Set(allowedPages.map((p) => p.href)), [allowedPages]);
  const visiblePinCount = useMemo(
    () => navPrefs.pins.filter((href) => allowedPageSet.has(href)).length,
    [navPrefs.pins, allowedPageSet],
  );
  const sidebarOnlyPinCount = Math.max(0, navPrefs.pins.length - visiblePinCount);

  const hiddenSet = new Set(layout.hidden);
  const availableIds = layout.order.filter((id) => Boolean(blocks[id]));
  const visibleIds = availableIds.filter((id) => !hiddenSet.has(id));
  const differsFromDefault = !sameHomeLayout(layout, clubDefault);
  const activePreset = matchHomePreset(layout, availableIds);

  function persistMine(next: HomeLayoutConfig, successMessage = "Saved your home screen.") {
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
        setNotice(successMessage);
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

  function handlePreset(presetId: HomePresetId) {
    if (pending || activePreset === presetId) return;
    const next = presetHomeLayout(presetId);
    const label = HOME_LAYOUT_PRESETS.find((p) => p.id === presetId)?.label ?? presetId;
    persistMine(next, `Applied "${label}" preset.`);
  }

  function handleReorder(id: HomeBlockId, delta: -1 | 1) {
    if (pending) return;
    const idx = availableIds.indexOf(id);
    const neighbor = availableIds[idx + delta];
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

  function handleToggleQuickAccess(show: boolean) {
    const nextHidden = !show;
    setQuickHidden(nextHidden);
    setQuickAccessVisibility(viewerScope, nextHidden);
    setNotice(show ? "Quick Access bar shown." : "Quick Access bar hidden.");
  }

  function handleTogglePin(href: string) {
    const latest = readScopedNavPrefsFromStorage(viewerScope, navPrefs).prefs;
    const nextPins = toggleQuickPin(latest.pins, href, allowedPageSet, MAX_PINNED_FAVORITES);
    if (nextPins.length === latest.pins.length && nextPins.every((p, i) => p === latest.pins[i])) return;
    const next: StoredNavPrefs = { ...latest, pins: nextPins };
    const result = writeScopedNavPrefsAndNotify(viewerScope, next, selfNavDispatchRef);
    if (!result.ok) {
      setNotice("Couldn't save pinned shortcuts in this browser.");
      return;
    }
    setNavPrefs(next);
    setNotice("Updated pinned shortcuts.");
  }

  function handleReset() {
    const prevLayout = layout;
    const prevCustomized = customized;
    const prevQuickHidden = quickHidden;
    setNotice(null);

    // If only Quick Access was hidden (no custom card layout in DB), restore locally with 0 DB writes.
    if (!prevCustomized) {
      if (hasQuickAccess && prevQuickHidden) {
        setQuickHidden(false);
        setQuickAccessVisibility(viewerScope, false);
        setNotice("Reset to the default home screen.");
        showUndoToast({
          message: "Home screen reset to default.",
          onUndo: () => {
            setQuickHidden(true);
            setQuickAccessVisibility(viewerScope, true);
            setNotice("Restored your home screen preference.");
          },
        });
      }
      return;
    }

    const seq = ++reqSeqRef.current;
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
        if (hasQuickAccess && prevQuickHidden) {
          setQuickHidden(false);
          setQuickAccessVisibility(viewerScope, false);
        }
        setNotice("Reset to the default home screen.");
        showUndoToast({
          message: "Home screen reset to default.",
          onUndo: async () => {
            const undoSeq = ++reqSeqRef.current;
            const undoRes = await saveMyHomeLayout(prevLayout);
            if (!undoRes.ok) throw new Error(undoRes.error);
            if (undoSeq !== reqSeqRef.current) return;
            confirmedLayoutRef.current = undoRes.layout;
            confirmedCustomizedRef.current = true;
            setLayout(undoRes.layout);
            setCustomized(true);
            if (hasQuickAccess && prevQuickHidden) {
              setQuickHidden(true);
              setQuickAccessVisibility(viewerScope, true);
            }
            setNotice("Restored your custom home screen.");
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
        setNotice("Saved as the club default for everyone.");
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

  return (
    <div className="space-y-4">
      <ConfirmModal
        open={confirmReset}
        title="Reset home screen"
        message="Reset your home screen cards and order back to the Arena default?"
        confirmLabel="Reset"
        onCancel={() => {
          setConfirmReset(false);
          setCustomizeOpen(true);
        }}
        onConfirm={() => {
          setConfirmReset(false);
          handleReset();
        }}
      />

      <Dialog
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        title="Customize home screen"
        icon="⚙"
        description="Pick a preset or choose which cards appear on your home screen. Changes save automatically."
        size="md"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {(customized || quickHidden) && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => {
                    if (!customized) {
                      handleReset();
                      return;
                    }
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
        <div className="space-y-3">
          {/* 1-line Quick Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-mono text-xs text-ink/70">Presets:</span>
            {HOME_LAYOUT_PRESETS.map((preset) => {
              const isOn = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={pending}
                  aria-pressed={isOn}
                  onClick={() => handlePreset(preset.id)}
                  className={`inline-flex min-h-8 cursor-pointer items-center rounded-[2px] border px-2.5 py-1 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                    isOn
                      ? "border-line bg-acm-hover text-white"
                      : "border-line-soft bg-panel text-title hover:border-line hover:bg-subtle"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 text-xs text-ink/70" aria-live="polite">
            <span>{pending ? "Saving…" : notice ?? "Choose what appears on your home screen."}</span>
            <span className="shrink-0 font-mono tabular-nums">
              {visibleIds.length} / {availableIds.length}
            </span>
          </div>

          {/* Quick Access bar row + optional Pins picker */}
          {hasQuickAccess && (
            <div className="space-y-2 rounded-[2px] border-2 border-line-soft bg-panel px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    checked={!quickHidden}
                    onChange={(e) => handleToggleQuickAccess(e.target.checked)}
                    className={`h-4 w-4 shrink-0 accent-acm ${FOCUS_RING}`}
                  />
                  <span className="truncate text-sm font-semibold text-title">Quick Access bar</span>
                </label>
                {allowedPages.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={pinsExpanded}
                    aria-controls={pinsExpanded ? pinsPanelId : undefined}
                    onClick={() => setPinsExpanded((v) => !v)}
                    className={`inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-[2px] border border-line-soft bg-surface px-2 font-mono text-xs font-semibold text-title hover:border-line hover:bg-subtle pointer-coarse:min-h-11 ${FOCUS_RING}`}
                  >
                    <span aria-hidden>{pinsExpanded ? "▾" : "▸"}</span>
                    <span>
                      Pins ({navPrefs.pins.length}/{MAX_PINNED_FAVORITES})
                    </span>
                  </button>
                )}
              </div>
              {pinsExpanded && allowedPages.length > 0 && (
                <div id={pinsPanelId} className="space-y-1.5 border-t border-line-soft pt-2">
                  {sidebarOnlyPinCount > 0 && (
                    <p className="text-[11px] text-ink/70">
                      Includes {sidebarOnlyPinCount} sidebar-only pin{sidebarOnlyPinCount === 1 ? "" : "s"}.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {allowedPages.map((page) => {
                      const isPinned = navPrefs.pins.includes(page.href);
                      const pinsFull = !isPinned && navPrefs.pins.length >= MAX_PINNED_FAVORITES;
                      return (
                        <button
                          key={page.href}
                          type="button"
                          disabled={pinsFull}
                          aria-pressed={isPinned}
                          title={
                            isPinned
                              ? "Unpin shortcut"
                              : pinsFull
                                ? `Max ${MAX_PINNED_FAVORITES} pinned favorites (unpin one first)`
                                : `Pin favorite (up to ${MAX_PINNED_FAVORITES})`
                          }
                          onClick={() => handleTogglePin(page.href)}
                          className={`inline-flex min-h-8 items-center gap-1 rounded-[2px] border px-2 py-1 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                            isPinned
                              ? "cursor-pointer border-line bg-acm-hover text-white"
                              : pinsFull
                                ? "cursor-not-allowed border-line-soft bg-surface text-ink/40"
                                : "cursor-pointer border-line-soft bg-surface text-title hover:border-line hover:bg-subtle"
                          }`}
                        >
                          <span aria-hidden>{isPinned ? "★" : "☆"}</span>
                          <span>{page.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Home cards checklist */}
          <ul className="divide-y divide-line-soft border-2 border-line-soft bg-panel">
            {availableIds.map((id, idx) => {
              const meta = HOME_BLOCK_META[id];
              const visible = !hiddenSet.has(id);
              return (
                <li
                  key={id}
                  className={`flex items-center justify-between gap-3 px-3 py-2 transition-colors ${
                    visible ? "bg-surface" : "bg-panel"
                  }`}
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 pointer-coarse:min-h-11">
                    <input
                      type="checkbox"
                      checked={visible}
                      disabled={pending}
                      onChange={() => handleToggleHidden(id)}
                      className={`h-4 w-4 shrink-0 accent-acm ${FOCUS_RING}`}
                    />
                    <span className={`truncate text-sm font-semibold ${visible ? "text-title" : "text-ink/75"}`}>
                      {meta.label}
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
          <p className="text-sm font-medium text-ink/80">All home screen cards are currently hidden.</p>
          <div className="mt-3 flex justify-center">
            <Button variant="secondary" size="sm" onClick={() => setCustomizeOpen(true)}>
              <span aria-hidden>⚙</span> Customize home screen
            </Button>
          </div>
        </Card>
      ) : (
        <div
          className="grid gap-5 md:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0"
          onClick={(e) => {
            const target = e.target instanceof Element ? e.target.closest("a, button") : null;
            if (!target) return;
            if (
              target.matches(":disabled") ||
              target.getAttribute("aria-disabled") === "true" ||
              target.closest("[data-home-non-cta]")
            ) {
              return;
            }
            const container = target.closest("[data-home-block]");
            const blockId = container?.getAttribute("data-home-block");
            if (blockId) {
              captureArenaEvent("home_cta_clicked", {
                block: blockId,
                element: target.tagName.toLowerCase(),
              });
            }
          }}
        >
          {visibleIds.map((id) => {
            const block = blocks[id]!;
            const isFull = HOME_BLOCK_META[id].span === "full";
            return (
              <div
                key={id}
                data-home-block={id}
                className={`min-w-0 ${isFull ? "md:col-span-2 lg:col-span-3" : ""}`}
              >
                <Window title={block.title} className={`h-full ${block.className ?? ""}`} bodyClassName={block.bodyClassName}>
                  {block.content}
                </Window>
              </div>
            );
          })}
        </div>
      )}

      {(pending || notice) && !customizeOpen && (
        <p className="text-xs text-ink/65" aria-live="polite">
          {pending ? "Saving layout…" : notice}
        </p>
      )}
    </div>
  );
}
