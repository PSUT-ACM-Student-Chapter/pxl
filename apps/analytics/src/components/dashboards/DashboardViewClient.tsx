"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { WidgetCard } from "@/components/charts/WidgetCard";
import type { DashboardDetail, DashboardDigestConfig, DashboardWidgetRecord } from "@/lib/dashboards";
import {
  APP_FILTERS,
  DATE_RANGES,
  RATING_TIERS,
  type AppFilter,
  type DateRangeId,
  type GlobalDashboardFilters,
  type RatingTierFilter,
} from "@/lib/datasets";
import type { WidgetExecutionResult } from "@/lib/widget-executor";
import { DigestSettingsModal } from "./DigestSettingsModal";
import { VisualBuilderModal, type WidgetDraft } from "./VisualBuilderModal";

export function DashboardViewClient({
  dashboard,
  initialRange,
  initialFilters,
  initialResults,
  canCreateDashboards,
  canConfigureDigest = false,
}: {
  dashboard: DashboardDetail;
  initialRange: DateRangeId;
  initialFilters: GlobalDashboardFilters;
  initialResults: WidgetExecutionResult[];
  canCreateDashboards: boolean;
  canConfigureDigest?: boolean;
}) {
  const router = useRouter();
  const abortRef = useRef<AbortController | null>(null);
  const [range, setRange] = useState<DateRangeId>(initialRange);
  const [filters, setFilters] = useState<GlobalDashboardFilters>(initialFilters);
  const [visibility, setVisibility] = useState<"private" | "shared">(dashboard.visibility);
  const [widgets, setWidgets] = useState<DashboardWidgetRecord[]>(dashboard.widgets);
  const [digestConfig, setDigestConfig] = useState<DashboardDigestConfig>(dashboard.digest);
  const [digestModalOpen, setDigestModalOpen] = useState(false);
  const [resultsMap, setResultsMap] = useState<Record<string, WidgetExecutionResult>>(() =>
    Object.fromEntries(initialResults.map((r) => [r.widgetId, r])),
  );
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingWidget, setEditingWidget] = useState<WidgetDraft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const runDashboardQueries = useCallback(
    async (nextRange: DateRangeId, nextFilters: GlobalDashboardFilters, bypassCache = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setStatusMsg(null);
      try {
        const res = await fetch("/api/widgets/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slug: dashboard.slug,
            range: nextRange,
            filters: nextFilters,
            bypassCache,
          }),
          signal: controller.signal,
        });
        const json = (await res.json()) as { results?: WidgetExecutionResult[]; error?: string };
        if (controller.signal.aborted) return;
        if (!res.ok || !json.results) {
          setStatusMsg(json.error ?? "Failed to refresh dashboard data.");
          return;
        }
        setResultsMap(Object.fromEntries(json.results.map((r) => [r.widgetId, r])));
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setStatusMsg("Network error while refreshing dashboard.");
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [dashboard.slug],
  );

  const handleRangeChange = (next: DateRangeId) => {
    setRange(next);
    void runDashboardQueries(next, filters, false);
  };

  const handleAppFilter = (app: AppFilter) => {
    const next = { ...filters, app };
    setFilters(next);
    void runDashboardQueries(range, next, false);
  };

  const handleTierFilter = (ratingTier: RatingTierFilter) => {
    const next = { ...filters, ratingTier };
    setFilters(next);
    void runDashboardQueries(range, next, false);
  };

  const handleCloneStarter = async () => {
    setBusyAction(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/dashboards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `${dashboard.title} (Custom)`,
          cloneFromStarterSlug: dashboard.slug,
          visibility: "private",
          defaultRange: range,
        }),
      });
      const json = (await res.json()) as { slug?: string; error?: string };
      if (!res.ok || !json.slug) {
        setStatusMsg(json.error ?? "Could not clone starter dashboard.");
        return;
      }
      router.push(`/d/${json.slug}`);
    } catch {
      setStatusMsg("Network error while cloning starter dashboard.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleVisibility = async () => {
    const next = visibility === "shared" ? "private" : "shared";
    setBusyAction(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/dashboards/${encodeURIComponent(dashboard.slug)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visibility: next }),
      });
      if (res.ok) {
        setVisibility(next);
        setStatusMsg(next === "shared" ? "Dashboard is now shared with all staff." : "Dashboard is now private to you.");
      } else {
        setStatusMsg("Could not update dashboard visibility.");
      }
    } catch {
      setStatusMsg("Network error while updating visibility.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteDashboard = async () => {
    setBusyAction(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/dashboards/${encodeURIComponent(dashboard.slug)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        router.push("/");
        router.refresh();
      } else {
        setStatusMsg("Failed to delete dashboard.");
      }
    } catch {
      setStatusMsg("Network error while deleting dashboard.");
    } finally {
      setBusyAction(false);
      setConfirmDelete(false);
    }
  };

  const handleSaveWidget = async (draft: WidgetDraft) => {
    if (draft.id) {
      const res = await fetch(
        `/api/dashboards/${encodeURIComponent(dashboard.slug)}/widgets/${encodeURIComponent(draft.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: draft.title,
            subtitle: draft.subtitle || null,
            vizType: draft.vizType,
            span: draft.span,
            querySpec: draft.querySpec,
          }),
        },
      );
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? "Failed to update widget.");
      }
      setWidgets((prev) =>
        prev.map((w) =>
          w.id === draft.id
            ? {
                ...w,
                title: draft.title,
                vizType: draft.vizType,
                span: draft.span,
                querySpec: draft.querySpec,
                displayOpts: draft.subtitle ? { subtitle: draft.subtitle } : {},
              }
            : w,
        ),
      );
    } else {
      const res = await fetch(`/api/dashboards/${encodeURIComponent(dashboard.slug)}/widgets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title,
          subtitle: draft.subtitle || undefined,
          vizType: draft.vizType,
          span: draft.span,
          querySpec: draft.querySpec,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !j.id) {
        throw new Error(j.error ?? "Failed to add widget.");
      }
      setWidgets((prev) => [
        ...prev,
        {
          id: j.id!,
          position: prev.length,
          span: draft.span,
          title: draft.title,
          vizType: draft.vizType,
          querySpec: draft.querySpec,
          displayOpts: draft.subtitle ? { subtitle: draft.subtitle } : {},
        },
      ]);
    }
    await runDashboardQueries(range, filters, false);
  };

  const handleDeleteWidget = async (widgetId: string) => {
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/dashboards/${encodeURIComponent(dashboard.slug)}/widgets/${encodeURIComponent(widgetId)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        setWidgets((prev) => prev.filter((w) => w.id !== widgetId));
        setResultsMap((prev) => {
          const next = { ...prev };
          delete next[widgetId];
          return next;
        });
      } else {
        setStatusMsg("Could not remove widget.");
      }
    } catch {
      setStatusMsg("Network error while removing widget.");
    }
  };

  const handleMoveWidget = async (widgetId: string, dir: "up" | "down") => {
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/dashboards/${encodeURIComponent(dashboard.slug)}/widgets/${encodeURIComponent(widgetId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ move: dir }),
        },
      );
      if (res.ok) {
        setWidgets((prev) => {
          const idx = prev.findIndex((w) => w.id === widgetId);
          if (idx < 0) return prev;
          const swapIdx = dir === "up" ? idx - 1 : idx + 1;
          if (swapIdx < 0 || swapIdx >= prev.length) return prev;
          const next = [...prev];
          const [moved] = next.splice(idx, 1);
          next.splice(swapIdx, 0, moved);
          return next;
        });
      } else {
        setStatusMsg("Could not reorder widget.");
      }
    } catch {
      setStatusMsg("Network error while reordering widget.");
    }
  };

  const openEditModal = (w: DashboardWidgetRecord) => {
    setEditingWidget({
      id: w.id,
      title: w.title,
      subtitle: typeof w.displayOpts.subtitle === "string" ? w.displayOpts.subtitle : "",
      vizType: w.vizType,
      span: w.span,
      querySpec: w.querySpec,
    });
    setModalOpen(true);
  };

  return (
    <div className="space-y-5">
      {/* Header & contextual actions */}
      <section className="panel p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink/70">
              <Link href="/" className="font-medium text-acm-dark hover:underline">
                ← Dashboards
              </Link>
              <span aria-hidden="true">/</span>
              <span className="chip text-[10px]">
                {dashboard.isStarter ? "Built-in Starter" : visibility === "shared" ? "Shared with Staff" : "Private"}
              </span>
              {dashboard.ownerHandle && !dashboard.isStarter && (
                <span className="text-[11px] text-ink/65">by @{dashboard.ownerHandle}</span>
              )}
            </div>
            <h1 className="break-words text-2xl font-bold tracking-tight text-title">{dashboard.title}</h1>
            {dashboard.description && (
              <p className="max-w-3xl text-sm text-ink/80">{dashboard.description}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dashboard.isStarter && canCreateDashboards && (
              <button
                type="button"
                onClick={handleCloneStarter}
                disabled={busyAction}
                className="btn text-xs"
              >
                {busyAction ? "Cloning…" : "Clone & Customize"}
              </button>
            )}
            {dashboard.canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditingWidget(null);
                    setModalOpen(true);
                  }}
                  className="btn text-xs"
                >
                  + Add Widget
                </button>
                {canConfigureDigest && (
                  <button
                    type="button"
                    onClick={() => setDigestModalOpen(true)}
                    className="btn btn-ghost text-xs"
                  >
                    {digestConfig.digestEnabled ? "Discord Digest (On)" : "Discord Digest"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleToggleVisibility}
                  disabled={busyAction}
                  className="btn btn-ghost text-xs"
                >
                  {visibility === "shared" ? "Make Private" : "Share with Staff"}
                </button>
                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="btn btn-ghost text-xs"
                  >
                    Delete
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5 border border-signal bg-signal/10 px-2 py-1">
                    <span className="text-xs font-semibold text-title">Confirm?</span>
                    <button
                      type="button"
                      onClick={handleDeleteDashboard}
                      disabled={busyAction}
                      className="btn btn-danger min-h-8 px-2.5 py-1 text-xs"
                    >
                      Yes, delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="btn btn-ghost min-h-8 px-2.5 py-1 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Global date & cohort filter bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-4">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Date range">
            {DATE_RANGES.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleRangeChange(opt.id)}
                aria-pressed={range === opt.id}
                className={`min-h-9 cursor-pointer border-2 px-3 py-1 text-xs font-semibold transition-colors ${
                  range === opt.id
                    ? "border-line bg-acm-hover text-white"
                    : "border-line-soft bg-surface text-ink hover:bg-subtle"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="filter-app">
              Filter by app
            </label>
            <select
              id="filter-app"
              value={filters.app ?? "all"}
              onChange={(e) => handleAppFilter(e.target.value as AppFilter)}
              className="field min-h-9 w-auto py-1 text-xs"
            >
              {APP_FILTERS.map((a) => (
                <option key={a} value={a}>
                  {a === "all" ? "All Apps" : `App: ${a.toUpperCase()}`}
                </option>
              ))}
            </select>

            <label className="sr-only" htmlFor="filter-tier">
              Filter by rating tier
            </label>
            <select
              id="filter-tier"
              value={filters.ratingTier ?? "all"}
              onChange={(e) => handleTierFilter(e.target.value as RatingTierFilter)}
              className="field min-h-9 w-auto py-1 text-xs"
            >
              {RATING_TIERS.map((t) => (
                <option key={t} value={t}>
                  {t === "all" ? "All Rating Tiers" : `Tier: ${t}`}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void runDashboardQueries(range, filters, true)}
              disabled={loading}
              className="btn btn-ghost min-h-9 px-3 py-1 text-xs"
              title="Bypass 5-minute cache and fetch fresh data"
            >
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>
      </section>

      {statusMsg && (
        <div role="status" className="border-2 border-line bg-panel px-4 py-2.5 text-xs font-medium text-title">
          {statusMsg}
        </div>
      )}

      {/* Widget grid */}
      {widgets.length === 0 ? (
        <section className="panel py-14 text-center">
          <p className="text-base font-bold text-title">This dashboard has no widgets yet</p>
          <p className="mt-1.5 text-xs text-ink/75">
            Add your first chart, KPI card, funnel, or dual-source join using the Visual Builder.
          </p>
          {dashboard.canEdit && (
            <button
              type="button"
              onClick={() => {
                setEditingWidget(null);
                setModalOpen(true);
              }}
              className="btn mt-5 text-xs"
            >
              + Add Your First Widget
            </button>
          )}
        </section>
      ) : (
        <section aria-label="Dashboard widgets" className="grid gap-5 lg:grid-cols-2">
          {widgets.map((widget, idx) => (
            <WidgetCard
              key={widget.id}
              title={widget.title}
              subtitle={typeof widget.displayOpts.subtitle === "string" ? widget.displayOpts.subtitle : undefined}
              vizType={widget.vizType}
              span={widget.span}
              result={resultsMap[widget.id]}
              loading={loading}
              editable={dashboard.canEdit}
              canMoveUp={idx > 0}
              canMoveDown={idx < widgets.length - 1}
              onEdit={() => openEditModal(widget)}
              onDelete={() => handleDeleteWidget(widget.id)}
              onMove={(dir) => void handleMoveWidget(widget.id, dir)}
            />
          ))}
        </section>
      )}

      {dashboard.canEdit && modalOpen && (
        <VisualBuilderModal
          key={editingWidget?.id ?? "new"}
          open={modalOpen}
          initial={editingWidget}
          range={range}
          filters={filters}
          onClose={() => setModalOpen(false)}
          onSave={handleSaveWidget}
        />
      )}

      {canConfigureDigest && digestModalOpen && (
        <DigestSettingsModal
          open={digestModalOpen}
          slug={dashboard.slug}
          initial={digestConfig}
          onClose={() => setDigestModalOpen(false)}
          onUpdated={setDigestConfig}
        />
      )}
    </div>
  );
}
