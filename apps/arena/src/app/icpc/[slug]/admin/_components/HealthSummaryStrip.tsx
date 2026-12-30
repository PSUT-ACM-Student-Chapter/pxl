"use client";

import { Badge, Button } from "@/components/ui";
import type { ContestDayModeConfig } from "@/lib/contest-day-mode-core";
import type { InfraHealthSummary } from "@/lib/icpc-infra-health";
import type { InfraSubTab } from "@/lib/icpc-studio-flow";
import type { SmartPollStore } from "../_hooks/useSmartPoll";
import { LivePollPill } from "./LivePollPill";

export function HealthSummaryStrip({
  health,
  domjudgeConfigured,
  contestDayMode,
  lockdownOn,
  prodDeployPaused,
  livePollStore,
  onInspectInfra,
}: {
  health: InfraHealthSummary;
  domjudgeConfigured: boolean;
  contestDayMode: ContestDayModeConfig;
  lockdownOn: boolean;
  prodDeployPaused: boolean;
  livePollStore?: SmartPollStore | null;
  onInspectInfra: (sub: InfraSubTab, anchorId?: string) => void;
}) {
  const {
    backend,
    isPureNative,
    tone,
    alertText,
    inspectTarget,
    inspectAnchorId,
    onlineWorkers,
    totalWorkers,
    nativeQueue,
    djOk,
    djActiveHosts,
    djTotalHosts,
  } = health;

  const containerCls =
    tone === "danger"
      ? "border-signal bg-signal/10"
      : tone === "warn"
        ? "border-amber-600/80 bg-amber-500/10"
        : "border-line-soft bg-panel";

  const dotCls =
    tone === "danger"
      ? "bg-signal animate-pulse motion-reduce:animate-none"
      : tone === "warn"
        ? "bg-amber-500"
        : "bg-emerald-500";

  const engineLabel =
    backend === "native" ? "Native PXL" : backend === "shadow" ? "Shadow (Native + DJ)" : "DOMjudge";

  return (
    <section
      aria-label="Judging & infrastructure health summary"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 px-4 py-3 ${containerCls}`}
    >
      <div
        role={tone === "danger" ? "alert" : "status"}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-xs"
      >
        <span className="inline-flex items-center gap-2 font-bold text-title">
          <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${dotCls}`} />
          <span>{tone === "ok" ? "Infrastructure Healthy" : alertText}</span>
        </span>

        <span className="text-ink/35" aria-hidden="true">·</span>
        <span className="text-ink/80">
          Engine: <strong className="text-title">{engineLabel}</strong>
        </span>

        {backend !== "domjudge" && onlineWorkers !== null && totalWorkers !== null && (
          <>
            <span className="text-ink/35" aria-hidden="true">·</span>
            <span className="tabular-nums text-ink/80">
              Workers: <strong className="text-title">{onlineWorkers}/{totalWorkers}</strong>
              {nativeQueue > 0 ? ` (${nativeQueue} queued)` : ""}
            </span>
          </>
        )}

        {!isPureNative && domjudgeConfigured && (
          <>
            <span className="text-ink/35" aria-hidden="true">·</span>
            <span className="tabular-nums text-ink/80">
              DOMjudge: <strong className="text-title">{djOk ? `${djActiveHosts}/${djTotalHosts} hosts` : "Offline"}</strong>
            </span>
          </>
        )}

        {contestDayMode.enabled && <Badge tone="live">Contest Day Mode ON</Badge>}
        {!contestDayMode.enabled && lockdownOn && <Badge tone="warning">Lockdown ON</Badge>}
        {!contestDayMode.enabled && prodDeployPaused && <Badge tone="warning">Deploys Paused</Badge>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {livePollStore && <LivePollPill store={livePollStore} />}
        <Button
          type="button"
          variant={tone === "danger" ? "danger" : "secondary"}
          size="sm"
          onClick={() => onInspectInfra(inspectTarget, inspectAnchorId)}
        >
          Inspect Infrastructure →
        </Button>
      </div>
    </section>
  );
}
