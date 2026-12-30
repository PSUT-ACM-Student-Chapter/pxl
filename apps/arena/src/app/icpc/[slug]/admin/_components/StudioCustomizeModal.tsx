"use client";

import { useState } from "react";
import { Badge, Button } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { Switch } from "@/components/ui/Switch";
import {
  isStudioWidgetVisible,
  matchesStudioPreset,
  STUDIO_PRESETS,
  STUDIO_STATIONS,
  STUDIO_WIDGETS,
  type StudioPresetId,
  type StudioStationId,
  type StudioWidgetId,
  type StudioWorkspacePrefs,
} from "@/lib/icpc-studio-prefs";

const FOCUS_RING =
  "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

export function StudioCustomizeModal({
  open,
  onClose,
  prefs,
  isSoloOnlineDefault,
  showLabTools,
  canGlobalManage,
  availableStationIds,
  onApplyPreset,
  onResetToPreset,
  onToggleWidget,
  onToggleStation,
  onSetCompactDensity,
  onSetShowLabToolsOverride,
}: {
  open: boolean;
  onClose: () => void;
  prefs: StudioWorkspacePrefs;
  isSoloOnlineDefault: boolean;
  showLabTools: boolean;
  canGlobalManage: boolean;
  availableStationIds?: readonly StudioStationId[];
  onApplyPreset: (preset: StudioPresetId) => void;
  onResetToPreset: () => void;
  onToggleWidget: (id: StudioWidgetId) => void;
  onToggleStation: (id: StudioStationId) => void;
  onSetCompactDensity: (compact: boolean) => void;
  onSetShowLabToolsOverride: (override: boolean | null) => void;
}) {
  const [statusMessage, setStatusMessage] = useState<string>("");

  const availableWidgets = STUDIO_WIDGETS.filter(
    (w) => w.id !== "safeguards" || canGlobalManage,
  );
  const visibleWidgetCount = availableWidgets.filter((w) =>
    isStudioWidgetVisible(prefs, w.id),
  ).length;
  const availableStationSet = availableStationIds ? new Set(availableStationIds) : null;
  const stationsToRender = availableStationSet
    ? STUDIO_STATIONS.filter((s) => availableStationSet.has(s.id))
    : STUDIO_STATIONS;
  const exactPresetMatch = matchesStudioPreset(prefs);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Customize Studio Workspace"
      icon="⚙"
      size="md"
      description="Tailor Control Room cards, sidebar Live Stations, and density for your role. Changes save automatically to your browser."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onResetToPreset();
              setStatusMessage("Reset workspace to preset defaults.");
            }}
          >
            Reset to preset
          </Button>
          <div className="flex items-center gap-3">
            <span role="status" aria-live="polite" className="font-mono text-[11px] text-ink/65">
              {statusMessage}
            </span>
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {/* 1. Role Presets */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-xs font-bold uppercase text-ink/75">Role Presets</h3>
            <span className="font-mono text-[11px] text-ink/60">1-click defaults</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {STUDIO_PRESETS.map((preset) => {
              const isSelectedPreset = prefs.preset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={isSelectedPreset}
                  onClick={() => {
                    onApplyPreset(preset.id);
                    setStatusMessage(`Applied ${preset.shortLabel} preset.`);
                  }}
                  className={`flex cursor-pointer flex-col items-start gap-1 rounded-[2px] border-2 p-3 text-left transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                    isSelectedPreset
                      ? "border-acm bg-acm/15 text-title"
                      : "border-line-soft bg-panel/60 text-ink hover:border-line/60 hover:bg-panel"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="font-mono text-xs font-bold">{preset.shortLabel}</span>
                    {isSelectedPreset && (
                      <Badge tone={exactPresetMatch ? "info" : "neutral"}>
                        {exactPresetMatch ? "Active" : "Custom"}
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] leading-snug text-ink/75">{preset.description}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. Control Room Widgets */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-xs font-bold uppercase text-ink/75">Control Room Widgets</h3>
            <span className="font-mono text-[11px] tabular-nums text-ink/65">
              {visibleWidgetCount} / {availableWidgets.length} shown
            </span>
          </div>
          <ul className="divide-y divide-line-soft rounded-[2px] border-[1.5px] border-line-soft bg-panel">
            {STUDIO_WIDGETS.map((widget) => {
              const disabledGlobal = widget.id === "safeguards" && !canGlobalManage;
              const visible = !disabledGlobal && isStudioWidgetVisible(prefs, widget.id);
              return (
                <li
                  key={widget.id}
                  className={`flex items-start justify-between gap-3 px-3 py-2.5 transition-colors ${
                    visible ? "bg-surface" : "bg-panel/60"
                  }`}
                >
                  <label
                    className={`flex min-w-0 flex-1 items-start gap-2.5 pointer-coarse:min-h-11 ${
                      disabledGlobal ? "cursor-not-allowed opacity-65" : "cursor-pointer"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={visible}
                      disabled={disabledGlobal}
                      onChange={() => {
                        onToggleWidget(widget.id);
                        setStatusMessage(`${visible ? "Hidden" : "Shown"} ${widget.label}.`);
                      }}
                      className={`mt-0.5 h-4 w-4 shrink-0 accent-acm ${FOCUS_RING}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm font-semibold ${visible ? "text-title" : "text-ink/70"}`}>
                        {widget.label}
                      </span>
                      <span className="block text-xs text-ink/65">
                        {disabledGlobal ? "Requires global ICPC manage permissions." : widget.hint}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>

        {/* 3. Pinned Live Stations */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-xs font-bold uppercase text-ink/75">Sidebar Live Stations</h3>
            <span className="font-mono text-[11px] text-ink/60">Click to pin or hide</span>
          </div>
          <div className="flex flex-wrap gap-1.5 rounded-[2px] border-[1.5px] border-line-soft bg-panel/60 p-3">
            {stationsToRender.map((station) => {
              const hiddenByContext = station.labOnly && !showLabTools;
              const pinned = !prefs.hiddenStations.includes(station.id) && !hiddenByContext;
              return (
                <button
                  key={station.id}
                  type="button"
                  disabled={hiddenByContext}
                  aria-pressed={pinned}
                  title={
                    hiddenByContext
                      ? "Enable Onsite Lab Tools below to show this station"
                      : pinned
                        ? `Hide ${station.label} from sidebar`
                        : `Show ${station.label} in sidebar`
                  }
                  onClick={() => {
                    onToggleStation(station.id);
                    setStatusMessage(`${pinned ? "Unpinned" : "Pinned"} ${station.label}.`);
                  }}
                  className={`inline-flex min-h-8 items-center gap-1 rounded-[2px] border-[1.5px] px-2.5 py-1 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                    hiddenByContext
                      ? "cursor-not-allowed border-line-soft bg-subtle text-ink/40 opacity-60"
                      : pinned
                        ? "cursor-pointer border-control bg-acm-hover text-white"
                        : "cursor-pointer border-line-soft bg-surface text-ink/75 hover:border-line/60 hover:text-ink"
                  }`}
                >
                  <span aria-hidden>{pinned ? "★" : "☆"}</span>
                  <span>{station.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 4. Display & Context Overrides */}
        <section className="space-y-2">
          <h3 className="font-mono text-xs font-bold uppercase text-ink/75">Display &amp; Context</h3>
          <div className="space-y-3 rounded-[2px] border-[1.5px] border-line-soft bg-panel/60 p-3">
            <Switch
              checked={prefs.compactDensity}
              onChange={(checked) => {
                onSetCompactDensity(checked);
                setStatusMessage(checked ? "Enabled compact density." : "Switched to standard density.");
              }}
              label="Compact Contest-Day density"
              description="Tightens spacing between Control Room cards so live queues and announcements fit above the fold."
            />

            <div className="border-t border-line-soft pt-3">
              <div className="space-y-1">
                <Switch
                  checked={showLabTools}
                  onChange={(checked) => {
                    const defaultVal = !isSoloOnlineDefault;
                    onSetShowLabToolsOverride(checked === defaultVal ? null : checked);
                    setStatusMessage(checked ? "Showing onsite lab tools." : "Hidden onsite lab tools.");
                  }}
                  label="Show onsite lab tools"
                  description="Includes Lab Check-In, Balloon Runner, Print Queue, Print Packets, and Lab Seat Map."
                />
                {isSoloOnlineDefault && (
                  <div className="pl-12">
                    <Badge tone="neutral">Auto-hidden by default for Solo Online</Badge>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </Dialog>
  );
}
