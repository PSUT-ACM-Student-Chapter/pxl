"use client";

import { useId, useState } from "react";
import { PXL_EVENT_CATALOG } from "@pxl/analytics/events";
import { EXPERIMENT_CATALOG, activeExperiments, retiredExperiments } from "@pxl/experiments";
import { Dialog } from "@pxl/ui/Dialog";
import { WidgetCard } from "@/components/charts/WidgetCard";
import {
  DATASET_CATALOG,
  VIZ_TYPES,
  getDatasetMeta,
  type DatasetId,
  type DateRangeId,
  type GlobalDashboardFilters,
  type VizType,
  type WidgetQuerySpec,
} from "@/lib/datasets";
import type { WidgetExecutionResult } from "@/lib/widget-executor";

export type WidgetDraft = {
  id?: string;
  title: string;
  subtitle: string;
  vizType: VizType;
  span: 1 | 2;
  querySpec: WidgetQuerySpec;
};

const DAILY_DATASETS = DATASET_CATALOG.filter((d) => d.joinKey === "day");

export function VisualBuilderModal({
  open,
  initial,
  range,
  filters,
  onClose,
  onSave,
}: {
  open: boolean;
  initial?: WidgetDraft | null;
  range: DateRangeId;
  filters: GlobalDashboardFilters;
  onClose: () => void;
  onSave: (draft: WidgetDraft) => Promise<void>;
}) {
  const formId = useId();

  const initDual = initial?.querySpec.kind === "dual_join" ? initial.querySpec : null;
  const initSingle = initial?.querySpec.kind === "dataset" ? initial.querySpec : null;

  const [mode, setMode] = useState<"single" | "dual">(initDual ? "dual" : "single");
  const [title, setTitle] = useState(initial?.title ?? "Daily Problem Solves");
  const [subtitle, setSubtitle] = useState(initial?.subtitle ?? "");
  const [vizType, setVizType] = useState<VizType>(initial?.vizType ?? "area");
  const [span, setSpan] = useState<1 | 2>(initial?.span ?? 1);

  // Single dataset state
  const [datasetId, setDatasetId] = useState<DatasetId>(initSingle?.datasetId ?? "pg_arena_solves_daily");
  const [eventName, setEventName] = useState<string>(initSingle?.event ?? "nav_clicked");
  const [experimentKey, setExperimentKey] = useState<string>(
    initSingle?.experimentKey ?? activeExperiments()[0]?.key ?? EXPERIMENT_CATALOG[0]?.key ?? "arena_nav_layout",
  );
  const [funnelStep1, setFunnelStep1] = useState<string>(initSingle?.funnelSteps?.[0] ?? "account_created");
  const [funnelStep2, setFunnelStep2] = useState<string>(
    initSingle?.funnelSteps?.[1] ?? "handle_verification_started",
  );
  const [funnelStep3, setFunnelStep3] = useState<string>(
    initSingle?.funnelSteps?.[2] ?? (initSingle?.funnelSteps ? "" : "first_post_onboarding_action"),
  );

  // Dual-source join state
  const [leftDatasetId, setLeftDatasetId] = useState<DatasetId>(
    initDual?.left.datasetId ?? "ph_active_users_daily",
  );
  const [leftLabel, setLeftLabel] = useState(initDual?.leftLabel ?? "Active Users (PostHog)");
  const [rightDatasetId, setRightDatasetId] = useState<DatasetId>(
    initDual?.right.datasetId ?? "pg_arena_solves_daily",
  );
  const [rightLabel, setRightLabel] = useState(initDual?.rightLabel ?? "Solves (Arena DB)");

  const [preview, setPreview] = useState<WidgetExecutionResult | undefined>(undefined);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const selectedMeta = getDatasetMeta(datasetId);
  const isEditingRaw = initial?.querySpec.kind === "raw";

  const clearPreview = () => setPreview(undefined);

  const buildSpec = (): WidgetQuerySpec => {
    if (isEditingRaw && initial?.querySpec.kind === "raw") {
      return initial.querySpec;
    }
    if (mode === "dual") {
      const initDual = initial?.querySpec.kind === "dual_join" ? initial.querySpec : null;
      const preservedLeft =
        initDual && initDual.left.datasetId === leftDatasetId
          ? {
              ...(initDual.left.event ? { event: initDual.left.event } : {}),
              ...(initDual.left.metricColumn ? { metricColumn: initDual.left.metricColumn } : {}),
            }
          : {};
      const preservedRight =
        initDual && initDual.right.datasetId === rightDatasetId
          ? {
              ...(initDual.right.event ? { event: initDual.right.event } : {}),
              ...(initDual.right.metricColumn ? { metricColumn: initDual.right.metricColumn } : {}),
            }
          : {};
      return {
        kind: "dual_join",
        joinKey: "day",
        left: { kind: "dataset", datasetId: leftDatasetId, ...preservedLeft },
        right: { kind: "dataset", datasetId: rightDatasetId, ...preservedRight },
        leftLabel: leftLabel.trim() || "Series A",
        rightLabel: rightLabel.trim() || "Series B",
      };
    }
    const initSingle = initial?.querySpec.kind === "dataset" ? initial.querySpec : null;
    const preservedMetric =
      initSingle && initSingle.datasetId === datasetId && initSingle.metricColumn
        ? { metricColumn: initSingle.metricColumn }
        : {};
    const funnelSteps = [funnelStep1, funnelStep2, funnelStep3].filter(Boolean);
    return {
      kind: "dataset",
      datasetId,
      ...preservedMetric,
      ...(selectedMeta?.supportsEventPicker ? { event: eventName } : {}),
      ...(selectedMeta?.supportsExperimentPicker ? { experimentKey } : {}),
      ...(selectedMeta?.supportsFunnelSteps && funnelSteps.length >= 2 ? { funnelSteps } : {}),
    };
  };

  const supportsFunnelViz = Boolean(selectedMeta?.supportsFunnelSteps || selectedMeta?.defaultViz === "funnel");
  const availableVizTypes = VIZ_TYPES.filter((v) => {
    if (v.id === "funnel") return mode === "single" && supportsFunnelViz;
    if (v.id === "dual_overlay") return mode === "dual" || isEditingRaw;
    return true;
  });

  const handleDatasetChange = (nextId: DatasetId) => {
    setDatasetId(nextId);
    clearPreview();
    const meta = getDatasetMeta(nextId);
    if (meta) {
      if (!meta.supportsFunnelSteps && meta.defaultViz !== "funnel" && vizType === "funnel") {
        setVizType(meta.defaultViz);
      }
      if (!initial) {
        setTitle(meta.label.replace(/\s*\([^)]*\)$/, ""));
        setVizType(meta.defaultViz);
        setSpan(meta.defaultViz === "kpi" ? 1 : 2);
      }
    }
  };

  const handlePreview = async () => {
    if (isEditingRaw) return;
    setPreviewing(true);
    setError(null);
    try {
      const res = await fetch("/api/widgets/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preview: {
            title: title.trim() || "Preview",
            vizType,
            querySpec: buildSpec(),
          },
          range,
          filters,
        }),
      });
      const json = (await res.json()) as { result?: WidgetExecutionResult; error?: string };
      if (!res.ok || !json.result) {
        setError(json.error ?? "Preview failed.");
      } else {
        setPreview(json.result);
      }
    } catch {
      setError("Network error while running preview.");
    } finally {
      setPreviewing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Please enter a widget title.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        id: initial?.id,
        title: title.trim(),
        subtitle: subtitle.trim(),
        vizType,
        span,
        querySpec: buildSpec(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save widget.");
    } finally {
      setSaving(false);
    }
  };

  const safeClose = () => {
    if (!saving) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={safeClose}
      title={initial ? "Edit Widget" : "Add Visual Widget"}
      size="lg"
      disableClose={saving}
      footer={
        <>
          <button type="button" onClick={safeClose} disabled={saving} className="btn btn-ghost text-xs">
            Cancel
          </button>
          <button type="submit" form={formId} disabled={saving} className="btn text-xs">
            {saving ? "Saving…" : initial ? "Save Changes" : "Add to Dashboard"}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div role="alert" className="border-2 border-signal bg-signal/10 p-3 text-xs text-title">
              {error}
            </div>
          )}

          {!isEditingRaw && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode("single");
                  clearPreview();
                  if (vizType === "dual_overlay") {
                    setVizType(selectedMeta?.defaultViz ?? "area");
                  }
                }}
                className={`btn text-xs ${mode === "single" ? "" : "btn-ghost"}`}
                aria-pressed={mode === "single"}
              >
                Single Dataset
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("dual");
                  clearPreview();
                  setVizType("dual_overlay");
                  setSpan(2);
                  if (!initial) setTitle("Combined Trend");
                }}
                className={`btn text-xs ${mode === "dual" ? "" : "btn-ghost"}`}
                aria-pressed={mode === "dual"}
              >
                Combine Two Sources (Join)
              </button>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="wb-title" className="block text-xs font-semibold text-title">
                Widget Title
              </label>
              <input
                id="wb-title"
                type="text"
                required
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="field mt-1"
                placeholder="e.g. Daily Solves vs. Active Users"
              />
            </div>

            <div>
              <label htmlFor="wb-subtitle" className="block text-xs font-semibold text-title">
                Subtitle (optional)
              </label>
              <input
                id="wb-subtitle"
                type="text"
                maxLength={140}
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="field mt-1"
                placeholder="Short context note shown under the title"
              />
            </div>
          </div>

          {!isEditingRaw && mode === "single" && (
            <div className="space-y-4 border border-line-soft bg-panel p-4">
              <div>
                <label htmlFor="wb-dataset" className="block text-xs font-semibold text-title">
                  Dataset
                </label>
                <select
                  id="wb-dataset"
                  value={datasetId}
                  onChange={(e) => handleDatasetChange(e.target.value as DatasetId)}
                  className="field mt-1"
                >
                  {DATASET_CATALOG.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      [{ds.sourceLabel}] {ds.label.replace(/\s*\([^)]*\)$/, "")}
                    </option>
                  ))}
                </select>
                {selectedMeta && (
                  <p className="mt-1.5 text-xs text-ink/70">{selectedMeta.description}</p>
                )}
              </div>

              {selectedMeta?.supportsEventPicker && (
                <div>
                  <label htmlFor="wb-event" className="block text-xs font-semibold text-title">
                    Tracked Event
                  </label>
                  <select
                    id="wb-event"
                    value={eventName}
                    onChange={(e) => {
                      setEventName(e.target.value);
                      clearPreview();
                    }}
                    className="field mt-1"
                  >
                    {PXL_EVENT_CATALOG.map((ev) => (
                      <option key={ev.event} value={ev.event}>
                        [{ev.app}] {ev.label} ({ev.event})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedMeta?.supportsExperimentPicker && (
                <div>
                  <label htmlFor="wb-exp" className="block text-xs font-semibold text-title">
                    Experiment
                  </label>
                  <select
                    id="wb-exp"
                    value={experimentKey}
                    onChange={(e) => {
                      setExperimentKey(e.target.value);
                      clearPreview();
                    }}
                    className="field mt-1"
                  >
                    {activeExperiments().length > 0 && retiredExperiments().length > 0 ? (
                      <>
                        <optgroup label="Active">
                          {activeExperiments().map((exp) => (
                            <option key={exp.key} value={exp.key}>
                              {exp.label} ({exp.key})
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label="Retired">
                          {retiredExperiments().map((exp) => (
                            <option key={exp.key} value={exp.key}>
                              {exp.label} ({exp.key}) · Retired
                            </option>
                          ))}
                        </optgroup>
                      </>
                    ) : (
                      EXPERIMENT_CATALOG.map((exp) => (
                        <option key={exp.key} value={exp.key}>
                          {exp.label} ({exp.key}){exp.retired ? " · Retired" : ""}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {selectedMeta?.supportsFunnelSteps && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="wb-f1" className="block text-xs font-semibold text-title">
                      Step 1
                    </label>
                    <select
                      id="wb-f1"
                      value={funnelStep1}
                      onChange={(e) => {
                        setFunnelStep1(e.target.value);
                        clearPreview();
                      }}
                      className="field mt-1"
                    >
                      {PXL_EVENT_CATALOG.map((ev) => (
                        <option key={ev.event} value={ev.event}>
                          {ev.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="wb-f2" className="block text-xs font-semibold text-title">
                      Step 2
                    </label>
                    <select
                      id="wb-f2"
                      value={funnelStep2}
                      onChange={(e) => {
                        setFunnelStep2(e.target.value);
                        clearPreview();
                      }}
                      className="field mt-1"
                    >
                      {PXL_EVENT_CATALOG.map((ev) => (
                        <option key={ev.event} value={ev.event}>
                          {ev.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="wb-f3" className="block text-xs font-semibold text-title">
                      Step 3 (optional)
                    </label>
                    <select
                      id="wb-f3"
                      value={funnelStep3}
                      onChange={(e) => {
                        setFunnelStep3(e.target.value);
                        clearPreview();
                      }}
                      className="field mt-1"
                    >
                      <option value="">None</option>
                      {PXL_EVENT_CATALOG.map((ev) => (
                        <option key={ev.event} value={ev.event}>
                          {ev.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {!isEditingRaw && mode === "dual" && (
            <div className="grid gap-4 border border-line-soft bg-panel p-4 sm:grid-cols-2">
              <div className="space-y-2.5">
                <label htmlFor="wb-left-ds" className="block text-xs font-bold text-title">
                  Left Axis (Bars)
                </label>
                <select
                  id="wb-left-ds"
                  value={leftDatasetId}
                  onChange={(e) => {
                    setLeftDatasetId(e.target.value as DatasetId);
                    clearPreview();
                  }}
                  className="field"
                >
                  {DAILY_DATASETS.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      [{ds.sourceLabel}] {ds.label.replace(/\s*\([^)]*\)$/, "")}
                    </option>
                  ))}
                </select>
                <label htmlFor="wb-left-label" className="block text-[11px] font-medium text-ink/75">
                  Left series label
                </label>
                <input
                  id="wb-left-label"
                  type="text"
                  maxLength={40}
                  value={leftLabel}
                  onChange={(e) => {
                    setLeftLabel(e.target.value);
                    clearPreview();
                  }}
                  className="field"
                  placeholder="Left series label"
                />
              </div>

              <div className="space-y-2.5">
                <label htmlFor="wb-right-ds" className="block text-xs font-bold text-title">
                  Right Axis (Line)
                </label>
                <select
                  id="wb-right-ds"
                  value={rightDatasetId}
                  onChange={(e) => {
                    setRightDatasetId(e.target.value as DatasetId);
                    clearPreview();
                  }}
                  className="field"
                >
                  {DAILY_DATASETS.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      [{ds.sourceLabel}] {ds.label.replace(/\s*\([^)]*\)$/, "")}
                    </option>
                  ))}
                </select>
                <label htmlFor="wb-right-label" className="block text-[11px] font-medium text-ink/75">
                  Right series label
                </label>
                <input
                  id="wb-right-label"
                  type="text"
                  maxLength={40}
                  value={rightLabel}
                  onChange={(e) => {
                    setRightLabel(e.target.value);
                    clearPreview();
                  }}
                  className="field"
                  placeholder="Right series label"
                />
              </div>
              <p className="text-xs text-ink/70 sm:col-span-2">
                Both sources are queried independently and joined automatically by calendar day (<code className="font-mono">YYYY-MM-DD</code>).
              </p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="wb-viz" className="block text-xs font-semibold text-title">
                Visualization
              </label>
              <select
                id="wb-viz"
                value={vizType}
                onChange={(e) => {
                  setVizType(e.target.value as VizType);
                  clearPreview();
                }}
                className="field mt-1"
              >
                {availableVizTypes.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} — {v.description}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="block text-xs font-semibold text-title">Card Width</span>
              <div className="mt-1 flex gap-2">
                <button
                  type="button"
                  onClick={() => setSpan(1)}
                  className={`btn flex-1 text-xs ${span === 1 ? "" : "btn-ghost"}`}
                  aria-pressed={span === 1}
                >
                  Half Width
                </button>
                <button
                  type="button"
                  onClick={() => setSpan(2)}
                  className={`btn flex-1 text-xs ${span === 2 ? "" : "btn-ghost"}`}
                  aria-pressed={span === 2}
                >
                  Full Width
                </button>
              </div>
            </div>
          </div>

          {!isEditingRaw && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-title">Live Preview</p>
                <button
                  type="button"
                  onClick={handlePreview}
                  disabled={previewing}
                  className="btn btn-ghost min-h-8 px-3 py-1 text-xs"
                >
                  {previewing ? "Running…" : "Run Preview"}
                </button>
              </div>
              {(preview || previewing) && (
                <WidgetCard
                  title={title.trim() || "Preview"}
                  subtitle={subtitle.trim() || undefined}
                  vizType={vizType}
                  span={2}
                  result={preview}
                  loading={previewing}
                />
              )}
            </div>
          )}
        </form>
      </Dialog>
    );
}
