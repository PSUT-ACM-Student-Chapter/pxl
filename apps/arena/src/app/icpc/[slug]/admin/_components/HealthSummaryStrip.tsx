"use client";

import { Badge, Button, StatusStrip, type StatusStripItem } from "@/components/ui";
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

  const engineLabel =
    backend === "native" ? "Native PXL" : backend === "shadow" ? "Shadow (Native + DJ)" : "DOMjudge";

  const items: StatusStripItem[] = [
    { id: "engine", label: "Engine", value: engineLabel },
  ];

  if (backend !== "domjudge" && onlineWorkers !== null && totalWorkers !== null) {
    items.push({
      id: "workers",
      label: "Workers",
      value: `${onlineWorkers}/${totalWorkers}${nativeQueue > 0 ? ` (${nativeQueue} queued)` : ""}`,
      tone: onlineWorkers === 0 ? "danger" : nativeQueue > 10 ? "warn" : "neutral",
    });
  }

  if (!isPureNative && domjudgeConfigured) {
    items.push({
      id: "domjudge",
      label: "DOMjudge",
      value: djOk ? `${djActiveHosts}/${djTotalHosts} hosts` : "Offline",
      tone: !djOk || djActiveHosts === 0 ? "danger" : "neutral",
    });
  }

  return (
    <StatusStrip
      tone={tone}
      ariaLabel="Judging & infrastructure health summary"
      label={
        <span role={tone === "danger" ? "alert" : "status"}>
          {tone === "ok" ? "Infrastructure Healthy" : alertText}
        </span>
      }
      items={items}
      actions={
        <>
          {livePollStore && <LivePollPill store={livePollStore} />}
          <Button
            type="button"
            variant={tone === "danger" ? "danger" : "secondary"}
            size="sm"
            onClick={() => onInspectInfra(inspectTarget, inspectAnchorId)}
          >
            Inspect Infrastructure →
          </Button>
        </>
      }
    >
      {contestDayMode.enabled && <Badge tone="live">Contest Day Mode ON</Badge>}
      {!contestDayMode.enabled && lockdownOn && <Badge tone="warning">Lockdown ON</Badge>}
      {!contestDayMode.enabled && prodDeployPaused && <Badge tone="warning">Deploys Paused</Badge>}
    </StatusStrip>
  );
}
