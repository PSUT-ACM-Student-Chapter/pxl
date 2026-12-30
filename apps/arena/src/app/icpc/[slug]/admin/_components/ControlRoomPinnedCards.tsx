"use client";

import { Badge, Button, Card } from "@/components/ui";
import type { ContestDayModeConfig } from "@/lib/contest-day-mode-core";
import type { InfraSubTab } from "@/lib/icpc-studio-flow";
import type { WorkerFleetSummary } from "@/lib/icpc-worker-scheduler";
import type { NativeEngineSummaryData } from "../NativeEnginePanel";

/** Compact pinned Control Room card for Infra / Ops preset: Workers & Judge Engine summary. */
export function PinnedWorkersSummaryCard({
  backend,
  workerFleet,
  nativeEngine,
  onInspectInfra,
}: {
  backend: "native" | "domjudge" | "shadow";
  workerFleet: WorkerFleetSummary | null;
  nativeEngine: NativeEngineSummaryData | null;
  onInspectInfra: (sub: InfraSubTab, anchorId?: string) => void;
}) {
  const isDomjudge = backend === "domjudge";
  const online = workerFleet?.onlineCount ?? 0;
  const total = workerFleet?.workers.length ?? 0;
  const drainingCount = workerFleet
    ? workerFleet.workers.filter((w) => w.status === "draining").length
    : 0;

  const statusTone: "neutral" | "success" | "warning" | "danger" = isDomjudge
    ? "neutral"
    : workerFleet === null
      ? "neutral"
      : online === 0
        ? "danger"
        : online < total
          ? "warning"
          : "success";

  const statusLabel = isDomjudge
    ? "DOMjudge"
    : workerFleet === null
      ? "Unavailable"
      : `${online}/${total} online`;

  return (
    <Card padding="md" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="font-mono text-xs font-bold uppercase text-title">⚡ Workers &amp; Judge Engine</h3>
          <Badge tone={statusTone}>{statusLabel}</Badge>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onInspectInfra("engine", "studio-native-engine")}
        >
          Manage Workers →
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-ink/80 tabular-nums">
        <span>
          Backend: <strong className="text-title uppercase">{backend}</strong>
        </span>
        {!isDomjudge && (
          <span>
            Pending:{" "}
            <strong className="text-title">{nativeEngine ? nativeEngine.pendingJobs : "—"}</strong>{" "}
            jobs ·{" "}
            <strong className="text-title">
              {nativeEngine ? nativeEngine.totalWorkerSlots : "—"}
            </strong>{" "}
            slots
          </span>
        )}
        {!isDomjudge && workerFleet && workerFleet.workers.length > 0 && (
          <span>
            Draining: <strong className="text-title">{drainingCount}</strong>
          </span>
        )}
      </div>
    </Card>
  );
}

/** Compact pinned Control Room card for Infra / Ops preset: Contest Day Mode & Safeguards readout. */
export function PinnedSafeguardsCard({
  contestDayMode,
  lockdownOn,
  prodDeployPaused,
  protectionMode,
  onInspectInfra,
}: {
  contestDayMode: ContestDayModeConfig;
  lockdownOn: boolean;
  prodDeployPaused: boolean;
  protectionMode: boolean;
  onInspectInfra: (sub: InfraSubTab, anchorId?: string) => void;
}) {
  return (
    <Card padding="md" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="font-mono text-xs font-bold uppercase text-title">🛡 Safeguards &amp; Day Mode</h3>
          <Badge tone={contestDayMode.enabled ? "live" : "neutral"}>
            {contestDayMode.enabled ? "Day Mode ON" : "Standard"}
          </Badge>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onInspectInfra("safeguards", "studio-safeguards")}
        >
          Open Safeguards →
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
        <Badge tone={lockdownOn ? "warning" : "neutral"}>
          Lockdown: {lockdownOn ? "ON" : "OFF"}
        </Badge>
        <Badge tone={prodDeployPaused ? "warning" : "neutral"}>
          Prod Deploys: {prodDeployPaused ? "PAUSED" : "OPEN"}
        </Badge>
        <Badge tone={protectionMode ? "info" : "neutral"}>
          Protection Mode: {protectionMode ? "ON" : "OFF"}
        </Badge>
      </div>
    </Card>
  );
}
