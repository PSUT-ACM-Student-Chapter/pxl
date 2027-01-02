"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Badge, Button, Card } from "@/components/ui";
import { CollapsibleCard } from "@/components/ui/CollapsibleCard";
import { SubTabs } from "@/components/ui/SubTabs";
import type { ContestPrewarmStatus } from "@/lib/cas-packfile";
import type { ContestDayModeConfig } from "@/lib/contest-day-mode-core";
import type { ContestDayModeSchedule } from "@/lib/icpc-day-mode-schedule";
import type { ClusterTopologySummary } from "@/lib/icpc-cluster-sync";
import type { ShadowVerdictDiffSummary } from "@/lib/icpc-native-ops";
import type { IcpcScalingSettings } from "@/lib/icpc-scaling-settings-core";
import type { InfraSubTab, StudioTab } from "@/lib/icpc-studio-flow";
import type { TestcasePreviewSummary } from "@/lib/icpc-testcase-preview";
import type { WorkerFleetSummary } from "@/lib/icpc-worker-scheduler";
import { setJudgehostEnabledAction, updateIcpcContestSettingsAction } from "../../../actions";
import type { AdminLiveTelemetry } from "../AdminLiveBar";
import type { NativeEngineSummaryData } from "../NativeEnginePanel";
import type { DomjudgeStatus, StudioActionResult, StudioContest } from "../_types";

function PanelLoading({ label }: { label: string }) {
  return (
    <Card padding="md" className="animate-pulse motion-reduce:animate-none">
      <p className="font-mono text-xs text-ink/65">Loading {label}…</p>
    </Card>
  );
}

const NativeEnginePanel = dynamic(
  () => import("../NativeEnginePanel").then((m) => m.NativeEnginePanel),
  { ssr: false, loading: () => <PanelLoading label="Judge Engine" /> },
);
const WorkersPanel = dynamic(
  () => import("../WorkersPanel").then((m) => m.WorkersPanel),
  { ssr: false, loading: () => <PanelLoading label="Judge Workers" /> },
);
const TopologyCanvasPanel = dynamic(
  () => import("../TopologyCanvasPanel").then((m) => m.TopologyCanvasPanel),
  { ssr: false, loading: () => <PanelLoading label="Live Topology Canvas" /> },
);
const ClusterTopologyPanel = dynamic(
  () => import("../ClusterTopologyPanel").then((m) => m.ClusterTopologyPanel),
  { ssr: false, loading: () => <PanelLoading label="Cluster Topology" /> },
);
const NativeOpsPanel = dynamic(
  () => import("../NativeOpsPanel").then((m) => m.NativeOpsPanel),
  { ssr: false, loading: () => <PanelLoading label="Testcases & Rejudge" /> },
);
const ContestDayModePanel = dynamic(
  () => import("../ContestDayModePanel").then((m) => m.ContestDayModePanel),
  { ssr: false, loading: () => <PanelLoading label="Contest Day Mode & Safeguards" /> },
);
const ScalingLimitsPanel = dynamic(
  () => import("../ScalingLimitsPanel").then((m) => m.ScalingLimitsPanel),
  { ssr: false, loading: () => <PanelLoading label="Scaling & Limits" /> },
);

const SUB_TABS: Array<{ id: InfraSubTab; icon: string; label: string }> = [
  { id: "engine", icon: "⚡", label: "Engine & Workers" },
  { id: "topology", icon: "🗺", label: "Live Topology" },
  { id: "ops", icon: "🧪", label: "Testcases & Rejudge" },
  { id: "safeguards", icon: "🛡", label: "Safeguards & Limits" },
];

export type InfraTabProps = {
  subTab: InfraSubTab;
  onSelectSubTab: (sub: InfraSubTab) => void;
  contest: StudioContest;
  baseUrl: string;
  effectiveNowMs: number;
  canGlobalManage: boolean;
  canManageJudgePolicy: boolean;
  canPauseProdDeploys: boolean;
  nativeEngine: NativeEngineSummaryData | null;
  workerFleet: WorkerFleetSummary | null;
  casPrewarmStatus: ContestPrewarmStatus | null;
  nativeOpsProblems: Array<{ id: string; letter: string; title: string }>;
  testcasePreviews: TestcasePreviewSummary[];
  shadowDiff: ShadowVerdictDiffSummary | null;
  clusterTopology: ClusterTopologySummary | null;
  contestDayMode: ContestDayModeConfig;
  initialDayModeSchedule?: ContestDayModeSchedule;
  initialScalingSettings: IcpcScalingSettings;
  prodDeployPaused: boolean;
  lockdownOn: boolean;
  protectionMode: boolean;
  onDayModeChange: (next: ContestDayModeConfig) => void;
  onLockdownChange: (next: boolean) => void;
  onProdDeployPausedChange: (next: boolean) => void;
  onProtectionModeChange: (next: boolean) => void;
  domjudge: DomjudgeStatus;
  domjudgeOpsOpen: boolean;
  onToggleDomjudgeOps: () => void;
  infraLoaded?: boolean;
  infraLoading?: boolean;
  infraError?: string | null;
  onRetryInfra?: () => void;
  domjudgeLoading?: boolean;
  domjudgeError?: string | null;
  onRetryDomjudge?: () => void;
  liveTelemetry: AdminLiveTelemetry | null;
  pending: boolean;
  confirmDangerAction: string | null;
  onSetConfirmDangerAction: (key: string | null) => void;
  onRunAction: (fn: () => Promise<StudioActionResult>) => void;
  onNotify: (res: StudioActionResult) => void;
  onJumpToStudioSection: (tab: StudioTab, anchorId?: string) => void;
};

export function InfraTab({
  subTab,
  onSelectSubTab,
  contest,
  baseUrl,
  effectiveNowMs,
  canGlobalManage,
  canManageJudgePolicy,
  canPauseProdDeploys,
  nativeEngine,
  workerFleet,
  casPrewarmStatus,
  nativeOpsProblems,
  testcasePreviews,
  shadowDiff,
  clusterTopology,
  contestDayMode,
  initialDayModeSchedule,
  initialScalingSettings,
  prodDeployPaused,
  lockdownOn,
  protectionMode,
  onDayModeChange,
  onLockdownChange,
  onProdDeployPausedChange,
  onProtectionModeChange,
  domjudge,
  domjudgeOpsOpen,
  onToggleDomjudgeOps,
  infraLoaded = true,
  infraLoading = false,
  infraError = null,
  onRetryInfra,
  domjudgeLoading = false,
  domjudgeError = null,
  onRetryDomjudge,
  liveTelemetry,
  pending,
  confirmDangerAction,
  onSetConfirmDangerAction,
  onRunAction,
  onNotify,
  onJumpToStudioSection,
}: InfraTabProps) {
  const backend = nativeEngine?.judgeBackend ?? contest.judgeBackend;
  const isPureNative = backend === "native";

  const liveDjOk = domjudge.skipped
    ? false
    : !isPureNative && liveTelemetry
      ? liveTelemetry.domjudge.ok
      : domjudge.ok;
  const liveActiveHosts = !isPureNative && liveTelemetry
    ? liveTelemetry.domjudge.activeJudgehosts
    : domjudge.activeJudgehosts;
  const liveTotalHosts = !isPureNative && liveTelemetry
    ? liveTelemetry.domjudge.totalJudgehosts
    : domjudge.totalJudgehosts;
  const onlineWorkers = workerFleet?.onlineCount ?? 0;
  const totalWorkers = workerFleet?.workers.length ?? 0;

  return (
    <div className="space-y-5">
      {/* Sub-tab Bar */}
      <SubTabs
        label="Infrastructure & Judging sections"
        activeId={subTab}
        onChange={onSelectSubTab}
        tabIdPrefix="infra-tab"
        panelIdPrefix="infra-panel"
        tabs={SUB_TABS.map((item) => ({
          id: item.id,
          icon: item.icon,
          label: item.label,
          badge:
            item.id === "engine" && workerFleet ? (
              <Badge tone={onlineWorkers === 0 ? "danger" : "neutral"}>
                {onlineWorkers}/{totalWorkers}
              </Badge>
            ) : item.id === "safeguards" && (contestDayMode.enabled || lockdownOn) ? (
              <Badge tone="live">ON</Badge>
            ) : undefined,
        }))}
        trailing={
          <Badge tone={isPureNative ? "success" : "info"}>
            {backend === "native" ? "Native PXL" : backend === "shadow" ? "Shadow Mode" : "DOMjudge"}
          </Badge>
        }
      />

      {(infraLoading || (!infraLoaded && !infraError)) && (
        <p
          role="status"
          aria-live="polite"
          className="rounded-[2px] border border-line-soft bg-panel/70 px-3 py-2 font-mono text-xs text-ink/70"
        >
          Loading cluster topology, testcase previews, and scaling limits…
        </p>
      )}
      {infraError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-signal/50 bg-signal/10 px-3 py-2 font-mono text-xs text-rose-800 dark:text-rose-200"
        >
          <span>{infraError}</span>
          {onRetryInfra && (
            <Button type="button" variant="ghost" size="sm" onClick={onRetryInfra}>
              Retry
            </Button>
          )}
        </div>
      )}

      {/* Sub-tab 1: Engine & Workers */}
      {subTab === "engine" && (
        <div
          id="infra-panel-engine"
          role="tabpanel"
          aria-labelledby="infra-tab-engine"
          className="space-y-6"
        >
          <div id="studio-native-engine" className="scroll-mt-24">
            {nativeEngine ? (
              <NativeEnginePanel slug={contest.slug} summary={nativeEngine} contestStatus={contest.status} onNotify={onNotify} />
            ) : (
              <div
                role="alert"
                className="border-2 border-signal bg-signal/10 px-4 py-3 font-mono text-xs text-rose-800 dark:text-rose-200"
              >
                Could not load Judging Engine &amp; Native Operations telemetry. Refresh the page to retry.
              </div>
            )}
          </div>

          <div id="studio-workers-section" className="scroll-mt-24">
            {workerFleet ? (
              <WorkersPanel
                slug={contest.slug}
                origin={baseUrl}
                fleet={workerFleet}
                prewarmStatus={casPrewarmStatus}
                serverNowMs={effectiveNowMs}
                canManageGlobal={canGlobalManage}
                onNotify={onNotify}
              />
            ) : (
              nativeEngine &&
              nativeEngine.judgeBackend !== "domjudge" && (
                <div
                  role="alert"
                  className="border-2 border-signal bg-signal/10 px-4 py-3 font-mono text-xs text-rose-800 dark:text-rose-200"
                >
                  Could not load Judge Workers &amp; Queue telemetry. Refresh the page to retry.
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 2: Live Topology & Cluster */}
      {subTab === "topology" && (
        <div
          id="infra-panel-topology"
          role="tabpanel"
          aria-labelledby="infra-tab-topology"
          className="space-y-6"
        >
          <div id="studio-topology" className="scroll-mt-24">
            <TopologyCanvasPanel
              slug={contest.slug}
              origin={baseUrl}
              contestStatus={contest.status}
              canManageGlobal={canGlobalManage}
              defaultExpanded={false}
              onNotify={onNotify}
              onJumpToWorkers={() => onSelectSubTab("engine")}
            />
          </div>

          <div id="studio-cluster-topology" className="scroll-mt-24">
            {(() => {
              const clusterContent =
                infraLoading || (!infraLoaded && !infraError) ? (
                  <PanelLoading label="Cluster Topology" />
                ) : clusterTopology ? (
                  <ClusterTopologyPanel
                    slug={contest.slug}
                    origin={baseUrl}
                    topology={clusterTopology}
                    serverNowMs={effectiveNowMs}
                    canManageGlobal={canGlobalManage}
                    initialProtectionMode={protectionMode}
                    onProtectionModeChange={onProtectionModeChange}
                    onNotify={onNotify}
                  />
                ) : (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/10 px-4 py-3 font-mono text-xs text-rose-800 dark:text-rose-200"
                  >
                    <span>Could not load Cluster Topology &amp; LAN Sync telemetry.</span>
                    {onRetryInfra && (
                      <Button type="button" variant="ghost" size="sm" onClick={onRetryInfra}>
                        Retry
                      </Button>
                    )}
                  </div>
                );
              if (!canGlobalManage) {
                return (
                  <CollapsibleCard
                    title="Global Cluster Topology (Read-Only)"
                    subtitle="Managed by global ICPC administrators — expand only if you need to inspect cluster sync status."
                    unmountWhenClosed
                  >
                    {clusterContent}
                  </CollapsibleCard>
                );
              }
              return clusterContent;
            })()}
          </div>
        </div>
      )}

      {/* Sub-tab 3: Testcases & Rejudge */}
      {subTab === "ops" && (
        <div
          id="infra-panel-ops"
          role="tabpanel"
          aria-labelledby="infra-tab-ops"
          className="space-y-6"
        >
          <div id="studio-native-ops" className="scroll-mt-24">
            {nativeEngine ? (
              <NativeOpsPanel
                slug={contest.slug}
                judgeBackend={nativeEngine.judgeBackend}
                problems={nativeOpsProblems}
                previews={testcasePreviews}
                shadowDiff={shadowDiff}
                initialReadiness={null}
                onNotify={onNotify}
              />
            ) : (
              <Card padding="md">
                <p className="font-mono text-xs text-ink/75">
                  Native operations telemetry is currently unavailable. Refresh to retry.
                </p>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 4: Safeguards, Limits & Optional Backup Engines */}
      {subTab === "safeguards" && (
        <div
          id="infra-panel-safeguards"
          role="tabpanel"
          aria-labelledby="infra-tab-safeguards"
          className="space-y-6"
        >
          <div id="studio-safeguards" className="scroll-mt-24 space-y-6">
            {(() => {
              const dayModePanel = (
                <ContestDayModePanel
                  slug={contest.slug}
                  canManageGlobal={canGlobalManage}
                  canPauseProdDeploys={canPauseProdDeploys}
                  initialDayMode={contestDayMode}
                  initialDayModeSchedule={initialDayModeSchedule}
                  initialProdDeployPaused={prodDeployPaused}
                  initialContestLockdown={lockdownOn}
                  initialProtectionMode={protectionMode}
                  onDayModeChange={onDayModeChange}
                  onLockdownChange={onLockdownChange}
                  onProdDeployPausedChange={onProdDeployPausedChange}
                  onProtectionModeChange={onProtectionModeChange}
                  onNotify={onNotify}
                />
              );
              const scalingPanel =
                infraLoading || (!infraLoaded && !infraError) ? (
                  <PanelLoading label="Scaling & Limits" />
                ) : !infraLoaded ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/10 px-4 py-3 font-mono text-xs text-rose-800 dark:text-rose-200"
                  >
                    <span>Could not load Scaling &amp; Limits settings.</span>
                    {onRetryInfra && (
                      <Button type="button" variant="ghost" size="sm" onClick={onRetryInfra}>
                        Retry
                      </Button>
                    )}
                  </div>
                ) : (
                  <ScalingLimitsPanel
                    slug={contest.slug}
                    initialSettings={initialScalingSettings}
                    canManageGlobal={canGlobalManage}
                    onNotify={onNotify}
                  />
                );

              if (!canGlobalManage) {
                return (
                  <div id="studio-contest-day-mode" className="scroll-mt-24">
                    <div id="studio-scaling-limits" className="scroll-mt-24">
                      <CollapsibleCard
                        title="Global Safeguards & Scaling Limits (Read-Only)"
                        subtitle={`Contest Day Mode: ${contestDayMode.enabled ? "ON" : "OFF"} · Lockdown: ${lockdownOn ? "ON" : "OFF"} · Managed by global ICPC administrators.`}
                        badge={
                          <Badge tone={contestDayMode.enabled ? "live" : "neutral"}>
                            {contestDayMode.enabled ? "Day Mode ON" : "Standard"}
                          </Badge>
                        }
                        unmountWhenClosed
                        bodyClassName="space-y-5"
                      >
                        {dayModePanel}
                        {scalingPanel}
                      </CollapsibleCard>
                    </div>
                  </div>
                );
              }
              return (
                <>
                  <div id="studio-contest-day-mode" className="scroll-mt-24">
                    {dayModePanel}
                  </div>
                  <div id="studio-scaling-limits" className="scroll-mt-24">
                    {scalingPanel}
                  </div>
                </>
              );
            })()}

            {/* Optional Backup Engine (DOMjudge) — collapsed disclosure on pure Native contests */}
            {domjudge.configured && (
              <section
                id="studio-domjudge-ops"
                className="scroll-mt-24 rounded-[2px] border-2 border-line-soft bg-panel p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-pixel text-sm text-title">
                      {isPureNative ? "Backup Engine: DOMjudge" : "DOMJUDGE LIVE OPERATIONS"}
                    </h2>
                    {isPureNative && <Badge tone="neutral">Optional Backup</Badge>}
                    <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-xs text-ink/75">
                      {domjudgeLoading
                        ? "CHECKING…"
                        : domjudgeError
                          ? "CHECK FAILED"
                          : domjudge.skipped
                            ? "STANDBY (ON-DEMAND)"
                            : liveDjOk
                              ? `${liveActiveHosts}/${liveTotalHosts} hosts · ${domjudge.languages.length} langs`
                              : "UNREACHABLE"}
                    </span>
                    {!domjudge.skipped && domjudge.version && (
                      <span className="font-mono text-xs text-ink/75">v{domjudge.version}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canManageJudgePolicy && (
                      <Link href="/icpc?tab=domjudge" className="btn btn-ghost text-xs">
                        ACCESS &amp; SYNC
                      </Link>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-expanded={domjudgeOpsOpen}
                      aria-controls="studio-domjudge-ops-body"
                      onClick={onToggleDomjudgeOps}
                    >
                      {domjudgeOpsOpen ? "Hide Details ▴" : "Show Details ▾"}
                    </Button>
                  </div>
                </div>

                {domjudgeOpsOpen && (
                  <div id="studio-domjudge-ops-body" className="space-y-4 border-t border-line/20 pt-4">
                    {domjudgeError ? (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 border border-signal/50 bg-signal/10 px-3 py-2 font-mono text-xs text-rose-800 dark:text-rose-200"
                      >
                        <span>{domjudgeError}</span>
                        {onRetryDomjudge && (
                          <Button type="button" variant="ghost" size="sm" onClick={onRetryDomjudge}>
                            Retry
                          </Button>
                        )}
                      </div>
                    ) : domjudgeLoading || domjudge.skipped ? (
                      <p role="status" aria-live="polite" className="font-mono text-xs text-ink/70">
                        Checking DOMjudge health on demand…
                      </p>
                    ) : (
                      <>
                    {(!contest.domjudgeContestId || domjudge.contestLinkStatus === "not_found") && liveDjOk && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber bg-amber/15 px-3.5 py-2.5 font-term text-sm text-ink">
                        <span>
                          {!contest.domjudgeContestId
                            ? "This contest is not linked to a DOMjudge contest yet."
                            : `Linked DOMjudge contest "${contest.domjudgeContestId}" was not found in DOMjudge.`}
                        </span>
                        <button
                          type="button"
                          onClick={() => onJumpToStudioSection("settings", "studio-domjudge-link")}
                          className="border-2 border-line bg-surface px-2.5 py-1 font-mono text-xs font-bold uppercase text-ink hover:bg-amber hover:text-console"
                        >
                          LINK IN SETTINGS →
                        </button>
                      </div>
                    )}

                    {!liveDjOk ? (
                      <p className="font-term text-base text-rose-800 dark:text-rose-200">
                        DOMjudge API is currently unreachable — retry shortly or contact the technical team.
                      </p>
                    ) : (
                      <div className="grid gap-5 lg:grid-cols-3">
                        {/* Judgehosts */}
                        <div className="space-y-2.5 lg:col-span-2">
                          <p className="font-mono text-xs font-bold uppercase text-ink/70">
                            Judgehosts ({liveActiveHosts}/{liveTotalHosts} active)
                          </p>
                          {domjudge.judgehosts.length === 0 ? (
                            <p className="border border-line/30 bg-surface px-3 py-2 font-term text-sm text-ink/60">
                              No judgehosts registered yet.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {domjudge.judgehosts.map((h) => {
                                const ageSec =
                                  h.polltime != null ? Math.max(0, Math.round(effectiveNowMs / 1000 - h.polltime)) : null;
                                return (
                                  <div
                                    key={h.hostname}
                                    className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-surface px-3 py-2"
                                  >
                                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                                      <span className="font-bold">{h.hostname}</span>
                                      <span
                                        className={`border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                          !h.enabled
                                            ? "border-signal/60 bg-signal/10 text-rose-800 dark:text-rose-200"
                                            : h.online
                                              ? "border-acm/60 bg-acm/10 text-acm-dark"
                                              : "border-amber bg-amber/15 text-ink"
                                        }`}
                                      >
                                        {!h.enabled ? "DISABLED" : h.online ? "ONLINE" : "OFFLINE"}
                                      </span>
                                      <span className="text-ink/60">
                                        {ageSec != null ? `polled ${ageSec}s ago` : "never polled"}
                                      </span>
                                    </div>
                                    {canGlobalManage &&
                                      (h.enabled && confirmDangerAction === `dj_disable:${h.hostname}` ? (
                                        <div className="inline-flex items-center gap-1 font-mono text-[11px]">
                                          <button
                                            type="button"
                                            disabled={pending}
                                            onClick={() => {
                                              onSetConfirmDangerAction(null);
                                              onRunAction(() => setJudgehostEnabledAction(contest.slug, h.hostname, false));
                                            }}
                                            className="border border-line bg-signal px-2 py-1 font-bold text-white hover:brightness-110"
                                          >
                                            CONFIRM DISABLE
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => onSetConfirmDangerAction(null)}
                                            className="border border-line/40 bg-surface px-2 py-1 text-ink"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={pending}
                                          onClick={() => {
                                            if (h.enabled) {
                                              onSetConfirmDangerAction(`dj_disable:${h.hostname}`);
                                            } else {
                                              onRunAction(() => setJudgehostEnabledAction(contest.slug, h.hostname, true));
                                            }
                                          }}
                                          className={`border px-2.5 py-1 font-mono text-[11px] font-bold ${
                                            h.enabled
                                              ? "border-signal/50 bg-signal/10 text-rose-800 dark:text-rose-200 hover:bg-signal hover:text-white"
                                              : "border-acm bg-acm/10 text-acm-dark hover:bg-acm hover:text-white"
                                          }`}
                                        >
                                          {h.enabled ? "DISABLE" : "ENABLE"}
                                        </button>
                                      ))}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Contest State & Languages */}
                        <div className="space-y-4">
                          <div className="space-y-1.5">
                            <p className="font-mono text-xs font-bold uppercase text-ink/70">DOMjudge Contest State</p>
                            {!contest.domjudgeContestId ? (
                              <p className="font-term text-sm text-ink/60">Not linked to a DOMjudge contest yet.</p>
                            ) : !domjudge.state ? (
                              <p className="font-term text-sm text-ink/60">State unavailable.</p>
                            ) : (
                              <div className="space-y-2">
                                <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                                  <span className="border border-line/40 bg-surface px-2 py-0.5">
                                    Started: {domjudge.state.started ? "YES" : "NO"}
                                  </span>
                                  <span className="border border-line/40 bg-surface px-2 py-0.5">
                                    Frozen: {domjudge.state.frozen ? "YES" : "NO"}
                                  </span>
                                  <span className="border border-line/40 bg-surface px-2 py-0.5">
                                    Thawed: {domjudge.state.thawed ? "YES" : "NO"}
                                  </span>
                                  <span className="border border-line/40 bg-surface px-2 py-0.5">
                                    Ended: {domjudge.state.ended ? "YES" : "NO"}
                                  </span>
                                </div>
                                {domjudge.state.frozen && !domjudge.state.thawed &&
                                  (confirmDangerAction === "dj_unfreeze" ? (
                                    <div className="inline-flex flex-wrap items-center gap-1.5 border-2 border-amber-500 bg-amber-500/20 px-2.5 py-1 font-mono text-xs">
                                      <span className="font-bold text-amber-950 dark:text-amber-100">
                                        Unfreeze in DOMjudge &amp; Arena?
                                      </span>
                                      <button
                                        type="button"
                                        disabled={pending}
                                        onClick={() => {
                                          onSetConfirmDangerAction(null);
                                          onRunAction(() => updateIcpcContestSettingsAction(contest.slug, { isFrozen: false }));
                                        }}
                                        className="border border-line bg-signal px-2 py-0.5 font-bold text-white hover:brightness-110"
                                      >
                                        CONFIRM UNFREEZE
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onSetConfirmDangerAction(null)}
                                        className="border border-line/40 bg-surface px-2 py-0.5 text-ink"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={pending}
                                      onClick={() => onSetConfirmDangerAction("dj_unfreeze")}
                                      className="btn btn-primary text-xs"
                                    >
                                      UNFREEZE IN DOMJUDGE
                                    </button>
                                  ))}
                              </div>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <p className="font-mono text-xs font-bold uppercase text-ink/70">
                              Enabled Languages ({domjudge.languages.length})
                            </p>
                            {domjudge.languages.length === 0 ? (
                              <p className="font-term text-sm text-ink/60">
                                {contest.domjudgeContestId ? "No languages returned." : "Link contest in Settings to inspect languages."}
                              </p>
                            ) : (
                              <>
                                <div className="flex flex-wrap gap-1.5">
                                  {domjudge.languages.map((l) => (
                                    <span
                                      key={l.id}
                                      className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-[11px]"
                                    >
                                      {l.id}
                                    </span>
                                  ))}
                                </div>
                                {(() => {
                                  const ids = new Set(domjudge.languages.map((l) => l.id));
                                  const missing = ["cpp", "java", "python3"].filter((id) => !ids.has(id));
                                  if (missing.length === 0) return null;
                                  return (
                                    <p className="font-term text-xs text-rose-800 dark:text-rose-200">
                                      Missing Arena submit language(s): <strong>{missing.join(", ")}</strong>
                                    </p>
                                  );
                                })()}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                      </>
                    )}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
