import type { InfraSubTab } from "./icpc-studio-flow";

export type InfraHealthInput = {
  contestStatus: "draft" | "scheduled" | "running" | "ended" | "archived";
  judgeBackend: "native" | "domjudge" | "shadow" | null;
  nativeEngineLoaded: boolean;
  workerFleet: {
    onlineCount: number;
    totalCount: number;
    queuedCount: number;
  } | null;
  domjudge: {
    configured: boolean;
    ok: boolean;
    activeJudgehosts: number;
    totalJudgehosts: number;
    pendingSubmissions: number;
    pressure: "ok" | "tight" | "critical";
  };
};

export type InfraHealthSummary = {
  backend: "native" | "domjudge" | "shadow";
  isPureNative: boolean;
  tone: "ok" | "warn" | "danger";
  alertText: string | null;
  inspectTarget: InfraSubTab;
  inspectAnchorId?: string;
  onlineWorkers: number | null;
  totalWorkers: number | null;
  nativeQueue: number;
  djOk: boolean;
  djActiveHosts: number;
  djTotalHosts: number;
  djPending: number;
};

/**
 * Single source of truth for Infrastructure & Judging health state shared by
 * StudioSidebar badges, StudioHeader status dot, and Control Room's HealthSummaryStrip.
 * Evaluates all `danger` outages before `warn` telemetry degradation so real outages
 * are never downgraded by a transient telemetry blip.
 */
export function computeInfraHealthSummary(input: InfraHealthInput): InfraHealthSummary {
  const { contestStatus, judgeBackend, nativeEngineLoaded, workerFleet, domjudge } = input;
  const backend = judgeBackend ?? "native";
  const isPureNative = backend === "native";
  const isLiveOrScheduled = contestStatus === "running" || contestStatus === "scheduled";

  const onlineWorkers = workerFleet ? workerFleet.onlineCount : null;
  const totalWorkers = workerFleet ? workerFleet.totalCount : null;
  const nativeQueue = workerFleet ? workerFleet.queuedCount : 0;

  let tone: "ok" | "warn" | "danger" = "ok";
  let alertText: string | null = null;
  let inspectTarget: InfraSubTab = "engine";
  let inspectAnchorId: string | undefined;

  // 1. Critical (danger) states first
  if (!isPureNative && !domjudge.configured) {
    tone = "danger";
    alertText = "DOMjudge is not configured for this contest backend";
    inspectTarget = "safeguards";
    inspectAnchorId = "studio-safeguards";
  } else if (!isPureNative && (!domjudge.ok || domjudge.pressure === "critical")) {
    tone = "danger";
    alertText = !domjudge.ok
      ? "DOMjudge unreachable"
      : `DOMjudge pressure critical (${domjudge.pendingSubmissions} queued)`;
    inspectTarget = "safeguards";
    inspectAnchorId = "studio-domjudge-ops";
  } else if (backend !== "domjudge" && isLiveOrScheduled && onlineWorkers === 0) {
    tone = "danger";
    alertText = "0 online judge workers — submissions will queue until a worker connects";
    inspectTarget = "engine";
    inspectAnchorId = "studio-workers-section";
  }
  // 2. Degraded / unavailable telemetry (warn) states
  else if (!nativeEngineLoaded) {
    tone = "warn";
    alertText = "Judging engine telemetry unavailable";
    inspectTarget = "engine";
    inspectAnchorId = "studio-native-engine";
  } else if (backend !== "domjudge" && !workerFleet) {
    tone = "warn";
    alertText = "Judge worker telemetry unavailable";
    inspectTarget = "engine";
    inspectAnchorId = "studio-workers-section";
  } else if (!isPureNative && domjudge.pressure === "tight") {
    tone = "warn";
    alertText = `Judging queue tight (${domjudge.pendingSubmissions} pending)`;
    inspectTarget = "safeguards";
    inspectAnchorId = "studio-domjudge-ops";
  } else if (backend !== "domjudge" && nativeQueue >= 15) {
    tone = "warn";
    alertText = `${nativeQueue} native submissions queued`;
    inspectTarget = "engine";
    inspectAnchorId = "studio-workers-section";
  } else if (
    backend !== "domjudge" &&
    totalWorkers !== null &&
    totalWorkers > 0 &&
    onlineWorkers !== null &&
    onlineWorkers < totalWorkers
  ) {
    tone = "warn";
    alertText = `${onlineWorkers}/${totalWorkers} workers online`;
    inspectTarget = "engine";
    inspectAnchorId = "studio-workers-section";
  }

  return {
    backend,
    isPureNative,
    tone,
    alertText,
    inspectTarget,
    inspectAnchorId,
    onlineWorkers,
    totalWorkers,
    nativeQueue,
    djOk: domjudge.ok,
    djActiveHosts: domjudge.activeJudgehosts,
    djTotalHosts: domjudge.totalJudgehosts,
    djPending: domjudge.pendingSubmissions,
  };
}
