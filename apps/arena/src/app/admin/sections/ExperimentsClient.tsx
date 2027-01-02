"use client";

import Link from "next/link";
import { useId, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button } from "@/components/ui";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import { confirmExperimentToggle } from "@/lib/state-confirm";
import {
  EXPERIMENT_CONTROL_SOURCES,
  EXPERIMENT_STATUSES,
  effectiveTrafficSplit,
  isExperimentArchived,
  type ExperimentApp,
  type ExperimentConfig,
  type ExperimentDefinition,
  type ExperimentPopulationSummary,
  type ExperimentStatus,
} from "@pxl/experiments";
import {
  archiveExperimentAction,
  bumpExperimentSaltAction,
  cleanupExperimentConfigAction,
  quickSetExperimentStatusAction,
  resetExperimentAction,
  restoreExperimentAction,
  saveExperimentAction,
  setExperimentPreviewResultAction,
  type ExperimentActionResult,
} from "../experiment-actions";
import { ExperimentWeightEditor } from "./ExperimentWeightEditor";
import { PostHogSyncButton } from "./PostHogSyncButton";
import {
  EXPERIMENT_SEGMENT_COLORS as SEGMENT_COLORS,
  POLICY_APP_LABELS as APP_LABELS,
  PolicyDrawer,
  PolicyNotice,
  PolicySection,
  PolicyStatusDot,
  PolicySwitch,
  PolicyToolbar,
  type PolicyDotTone,
} from "./PolicyPrimitives";

const STATUS_LABELS: Record<ExperimentStatus, string> = {
  draft: "Draft (preview only)",
  running: "Running (live traffic)",
  paused: "Paused (kill switch)",
  concluded: "Concluded (winner locked)",
  archived: "Archived (inactive)",
};

function statusDotTone(status: ExperimentStatus): PolicyDotTone {
  if (status === "running") return "live";
  if (status === "concluded") return "accent";
  if (status === "paused") return "warning";
  return "muted";
}

function pctOf(part: number, total: number): string {
  if (total <= 0) return "0%";
  const val = Math.round((part / total) * 1000) / 10;
  return `${val}%`;
}

export type NavMenuSummaryData = {
  totalMembersWithPrefs: number;
  sidebarUsers: number;
  totalMembersWithOpenGroups: number;
  collapsedCount: number;
  groups: Array<{ key: string; openCount: number; openPct: number }>;
  topFavorites: Array<{ href: string; label: string; count: number }>;
};

export function ExperimentsClient({
  definitions,
  configs,
  persistedKeys,
  orphanedKeys,
  populations,
  overrides,
  version,
  initialApp,
  initialEditKey,
  roles,
  kinds,
  posthogActive,
  posthogLocalEvalReady,
  posthogSyncConfigured,
  posthogBaseUi,
  posthogExperimentsUrl,
  navMenuSummary,
}: {
  definitions: readonly ExperimentDefinition[];
  configs: Record<string, ExperimentConfig>;
  persistedKeys: readonly string[];
  orphanedKeys: readonly string[];
  populations: Record<string, ExperimentPopulationSummary>;
  overrides: Record<string, string>;
  version: number;
  initialApp: ExperimentApp | "all";
  initialEditKey: string;
  roles: Array<{ slug: string; name: string }>;
  kinds: Array<{ slug: string; label: string }>;
  posthogActive: boolean;
  posthogLocalEvalReady: boolean;
  posthogSyncConfigured: boolean;
  posthogBaseUi: string | null;
  posthogExperimentsUrl: string | null;
  navMenuSummary: NavMenuSummaryData | null;
}) {
  const router = useRouter();
  const archivedPanelId = useId();
  const navStatsPanelId = useId();
  const [appFilter, setAppFilter] = useState<ExperimentApp | "all">(initialApp);
  const [prevInitialApp, setPrevInitialApp] = useState<ExperimentApp | "all">(initialApp);
  const [query, setQuery] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(() =>
    initialEditKey && definitions.some((d) => d.key === initialEditKey && !d.retired) ? initialEditKey : null,
  );
  const [prevInitialEditKey, setPrevInitialEditKey] = useState(initialEditKey);
  if (initialApp !== prevInitialApp) {
    setPrevInitialApp(initialApp);
    setAppFilter(initialApp);
  }
  if (initialEditKey !== prevInitialEditKey) {
    setPrevInitialEditKey(initialEditKey);
    setEditingKey(
      initialEditKey && definitions.some((d) => d.key === initialEditKey && !d.retired) ? initialEditKey : null,
    );
  }
  const hasAnyActive = useMemo(
    () => definitions.some((d) => !isExperimentArchived(d, configs[d.key])),
    [definitions, configs],
  );
  const [showArchived, setShowArchived] = useState(!hasAnyActive);
  const [confirmCleanupKey, setConfirmCleanupKey] = useState<string | null>(null);
  const [confirmOrphanCleanup, setConfirmOrphanCleanup] = useState(false);
  const [showNavStats, setShowNavStats] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const persistedSet = useMemo(() => new Set<string>(persistedKeys), [persistedKeys]);

  const filteredDefs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return definitions.filter((def) => {
      if (appFilter !== "all" && def.app !== appFilter) return false;
      if (!q) return true;
      return (
        def.label.toLowerCase().includes(q) ||
        def.key.toLowerCase().includes(q) ||
        def.description.toLowerCase().includes(q) ||
        (def.retired?.outcome.toLowerCase().includes(q) ?? false)
      );
    });
  }, [definitions, appFilter, query]);

  const visibleDefs = useMemo(
    () => filteredDefs.filter((def) => !isExperimentArchived(def, configs[def.key])),
    [filteredDefs, configs],
  );

  const archivedDefs = useMemo(
    () => filteredDefs.filter((def) => isExperimentArchived(def, configs[def.key])),
    [filteredDefs, configs],
  );

  const hasSearch = Boolean(query.trim());
  const effectiveShowArchived = showArchived || hasSearch;

  const editingDef = useMemo(
    () => (editingKey ? definitions.find((d) => d.key === editingKey && !d.retired) ?? null : null),
    [editingKey, definitions],
  );

  function report(res: ExperimentActionResult) {
    setNotice(res.ok ? { ok: true, text: res.message } : { ok: false, text: res.error });
  }

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);

  function executeToggleRunning(def: ExperimentDefinition, nextOn: boolean) {
    if (isPending || busyKey !== null) return;
    setBusyKey(def.key);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("key", def.key);
      fd.set("status", nextOn ? "running" : "paused");
      const res = await quickSetExperimentStatusAction(fd);
      setBusyKey((cur) => (cur === def.key ? null : cur));
      report(res);
      router.refresh();
    });
  }

  function handleToggleRunning(def: ExperimentDefinition, nextOn: boolean) {
    if (isPending || busyKey !== null) return;
    const copy = confirmExperimentToggle({ name: def.label, key: def.key, nextRunning: nextOn });
    setPendingConfirm({
      ...copy,
      onConfirm: () => executeToggleRunning(def, nextOn),
    });
  }

  function handlePreviewChange(def: ExperimentDefinition, variant: string) {
    const token = `preview:${def.key}`;
    setBusyKey(token);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("key", def.key);
      fd.set("variant", variant);
      fd.set("mode", variant ? "set" : "clear");
      const res = await setExperimentPreviewResultAction(fd);
      setBusyKey((cur) => (cur === token ? null : cur));
      report(res);
      router.refresh();
    });
  }

  function executeRestore(def: ExperimentDefinition) {
    if (isPending || busyKey !== null) return;
    const token = `restore:${def.key}`;
    setBusyKey(token);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("key", def.key);
      const res = await restoreExperimentAction(fd);
      setBusyKey((cur) => (cur === token ? null : cur));
      report(res);
      router.refresh();
    });
  }

  function handleRestore(def: ExperimentDefinition) {
    if (isPending || busyKey !== null) return;
    setPendingConfirm({
      title: `RESTORE EXPERIMENT "${def.label}"?`,
      message: `Restore "${def.label}" (${def.key}) from archived back to active experiments?`,
      confirmLabel: "RESTORE EXPERIMENT",
      danger: false,
      onConfirm: () => executeRestore(def),
    });
  }

  function handleCleanupConfig(key: string) {
    const token = `cleanup:${key}`;
    setBusyKey(token);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("mode", "single");
      fd.set("key", key);
      const res = await cleanupExperimentConfigAction(fd);
      setBusyKey((cur) => (cur === token ? null : cur));
      setConfirmCleanupKey((cur) => (cur === key ? null : cur));
      report(res);
      router.refresh();
    });
  }

  function handleCleanupOrphans() {
    setBusyKey("cleanup:orphans");
    startTransition(async () => {
      const fd = new FormData();
      fd.set("mode", "orphans");
      const res = await cleanupExperimentConfigAction(fd);
      setBusyKey((cur) => (cur === "cleanup:orphans" ? null : cur));
      setConfirmOrphanCleanup(false);
      report(res);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <PolicyNotice notice={notice} onDismiss={() => setNotice(null)} />

      {/* Stale orphaned KV config cleanup banner (for experiments removed from catalog) */}
      {orphanedKeys.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-amber bg-amber/15 px-3.5 py-2.5 text-xs">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-semibold text-title">
              {orphanedKeys.length} stale experiment {orphanedKeys.length === 1 ? "config" : "configs"} left in storage
            </p>
            <p className="font-mono text-[11px] text-ink/75">{orphanedKeys.join(", ")}</p>
          </div>
          {confirmOrphanCleanup ? (
            <span className="inline-flex items-center gap-2 rounded-[2px] border border-line-soft bg-panel px-2.5 py-1">
              <button
                type="button"
                disabled={isPending && busyKey === "cleanup:orphans"}
                onClick={handleCleanupOrphans}
                className="inline-flex min-h-8 cursor-pointer items-center px-1 font-semibold text-signal hover:underline pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber dark:text-rose-400"
              >
                {isPending && busyKey === "cleanup:orphans" ? "Cleaning…" : "Confirm clean up"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmOrphanCleanup(false)}
                className="inline-flex min-h-8 cursor-pointer items-center px-1 text-ink/70 hover:text-ink pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                Cancel
              </button>
            </span>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setConfirmOrphanCleanup(true)}
            >
              Clean up stale configs
            </Button>
          )}
        </div>
      )}

      {/* One calm unified toolbar */}
      <PolicyToolbar>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search experiments..."
          aria-label="Search experiments"
          className="field min-w-48 flex-1 !py-1.5 text-sm"
        />
        <select
          aria-label="Filter experiments by app"
          value={appFilter}
          onChange={(e) => setAppFilter(e.target.value as ExperimentApp | "all")}
          className="field w-auto !py-1.5 text-sm"
        >
          {(["all", "arena", "ide", "reviews", "site"] as const).map((app) => {
            const scoped = definitions.filter((d) => app === "all" || d.app === app);
            const activeCount = scoped.filter((d) => !isExperimentArchived(d, configs[d.key])).length;
            const archivedCount = scoped.length - activeCount;
            const countText =
              activeCount === 0 && archivedCount > 0
                ? `${archivedCount} archived`
                : archivedCount > 0
                  ? `${activeCount} active · ${archivedCount} archived`
                  : `${activeCount}`;
            return (
              <option key={app} value={app}>
                {APP_LABELS[app]} ({countText})
              </option>
            );
          })}
        </select>
        <div className="ml-auto flex flex-wrap items-center gap-2.5 text-xs text-ink/70">
          <span className="font-mono">
            v{version} · {posthogActive ? (posthogLocalEvalReady ? "PostHog ready" : "Arena-driven") : "Local"}
          </span>
          {posthogSyncConfigured && visibleDefs.length > 0 && (
            <PostHogSyncButton
              appFilter={appFilter}
              label="Sync PostHog"
              pendingText="Syncing…"
              variant="secondary"
            />
          )}
          {posthogExperimentsUrl && (
            <a
              href={posthogExperimentsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-acm-dark hover:underline"
            >
              PostHog ↗
            </a>
          )}
        </div>
      </PolicyToolbar>

      {/* Active Experiments Section */}
      {visibleDefs.length === 0 ? (
        <div className="rounded-[2px] border-2 border-line-soft bg-surface p-8 text-center text-sm text-ink/70">
          {query || appFilter !== "all" ? (
            <>
              No active experiments match this filter.
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setAppFilter("all");
                }}
                className="ml-2 cursor-pointer font-medium text-acm-dark underline"
              >
                Reset filter
              </button>
            </>
          ) : (
            "No active experiments right now. Archived and retired experiments are kept below for history and cleanup."
          )}
        </div>
      ) : (
        <PolicySection title={`Active Experiments (${visibleDefs.length})`}>
          <ul className="divide-y divide-line-soft">
            {visibleDefs.map((def) => {
              const cfg = configs[def.key];
              if (!cfg) return null;
              const pop = populations[def.key];
              const isRunning = cfg.status === "running";
              const isProjected = cfg.status === "draft" || cfg.status === "paused";
              const previewed = overrides[def.key] ?? "";

              // Align bar with enrolled/projected-enrolled variant split (or 100% winner when concluded).
              const barSplit =
                cfg.status === "concluded"
                  ? effectiveTrafficSplit(def, cfg)
                  : cfg.weights;

              const variantMeta = def.variants.map((v, idx) => {
                const vPop = pop?.variants.find((pv) => pv.key === v.key);
                const count = pop
                  ? pop.isProjected
                    ? (vPop?.projectedEnrolledCount ?? 0)
                    : (vPop?.enrolledCount ?? 0)
                  : 0;
                return {
                  ...v,
                  barPct: barSplit[v.key] ?? 0,
                  weight: cfg.weights[v.key] ?? 0,
                  count,
                  color: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
                };
              });

              const barVariants = variantMeta.filter((v) => v.barPct > 0);
              const shownVariantCounts = variantMeta.filter(
                (v) =>
                  v.count > 0 ||
                  v.weight > 0 ||
                  (cfg.status === "concluded" && v.key === (cfg.winnerVariant ?? def.defaultVariant)),
              );
              const denom = pop
                ? pop.isProjected
                  ? pop.projectedEnrolledCount
                  : pop.enrolledCount
                : 0;
              const activeHoldout = pop
                ? pop.isProjected
                  ? pop.projectedHoldoutCount
                  : pop.holdoutCount
                : 0;

              const populationHeadline = pop
                ? cfg.status === "running"
                  ? `${pop.enrolledCount} ${pop.enrolledCount === 1 ? "user" : "users"} enrolled (${pop.eligibleCount} eligible of ${pop.totalMembers}${pop.holdoutCount > 0 ? ` · ${pop.holdoutCount} holdout` : ""})`
                  : cfg.status === "concluded"
                    ? `${pop.enrolledCount} ${pop.enrolledCount === 1 ? "user" : "users"} locked on ${cfg.winnerVariant ?? def.defaultVariant}`
                    : `0 live (${cfg.status}) · projected ${pop.projectedEnrolledCount} ${pop.projectedEnrolledCount === 1 ? "user" : "users"} enrolled if started (${pop.projectedEligibleCount} eligible of ${pop.totalMembers})`
                : null;

              const statusBits = [
                cfg.status === "running"
                  ? `Live (${cfg.rolloutPercent}% rollout)`
                  : cfg.status === "concluded"
                    ? `Winner: ${cfg.winnerVariant ?? def.defaultVariant}`
                    : cfg.status === "paused"
                      ? "Paused"
                      : "Draft",
                cfg.audience.staffOnly ? "Staff only" : null,
                cfg.audience.verifiedOnly ? "Verified handles" : null,
                cfg.controlSource === "posthog" ? "PostHog Flags" : null,
              ].filter(Boolean);

              return (
                <li key={def.key} className="space-y-3 px-4 py-4 transition-colors hover:bg-panel/45">
                  <div className="flex items-start justify-between gap-4">
                    <button
                      type="button"
                      onClick={() => setEditingKey(def.key)}
                      className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <PolicyStatusDot tone={statusDotTone(cfg.status)} />
                        <span className="text-sm font-semibold text-title">{def.label}</span>
                        {appFilter === "all" && (
                          <span className="font-mono text-[11px] text-ink/55">{APP_LABELS[def.app]}</span>
                        )}
                        {previewed && (
                          <span className="rounded-[2px] bg-amber/30 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-title">
                            Preview: {previewed}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 pl-4.5 text-xs text-ink/70">{def.description}</p>
                      <p className="mt-1 pl-4.5 text-xs text-ink/85">{statusBits.join(" · ")}</p>
                    </button>

                    <div className="flex shrink-0 items-center pt-0.5">
                      {cfg.status !== "concluded" && (
                        <PolicySwitch
                          checked={isRunning}
                          disabled={isPending && busyKey === def.key}
                          label={`Toggle ${def.label}`}
                          onChange={(nextOn) => handleToggleRunning(def, nextOn)}
                        />
                      )}
                    </div>
                  </div>

                  {/* Live User & Per-Variant Breakdown */}
                  <div className="space-y-2 pl-4.5">
                    {populationHeadline && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-title">{populationHeadline}</span>
                        {pop?.posthogDelegated && (
                          <span className="font-mono text-[11px] text-ink/60">
                            Arena member estimate (live split via PostHog)
                          </span>
                        )}
                      </div>
                    )}

                    {/* Proportional traffic bar (aligned with enrolled/projected split) */}
                    <div
                      className={`flex h-2 w-full overflow-hidden rounded-[2px] border border-line-soft bg-panel ${
                        isProjected ? "opacity-65" : ""
                      }`}
                    >
                      {barVariants.map((v) => (
                        <div
                          key={v.key}
                          title={`${v.label}: ${v.barPct}% (${v.count} users)`}
                          className={`h-full ${v.color}`}
                          style={{ width: `${v.barPct}%` }}
                        />
                      ))}
                    </div>

                    {/* Exact per-variant user count chips */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {shownVariantCounts.map((v) => (
                        <span
                          key={v.key}
                          className="inline-flex items-center gap-1.5 rounded-[2px] border border-line-soft bg-panel px-2 py-0.5 text-[11px] text-ink"
                        >
                          <span
                            aria-hidden="true"
                            className={`inline-block h-2 w-2 shrink-0 rounded-full ${v.color}`}
                          />
                          <span className="font-medium text-title">{v.label}:</span>
                          <span className="font-mono font-semibold text-ink">
                            {v.count} {v.count === 1 ? "user" : "users"}
                          </span>
                          <span className="font-mono text-ink/60">
                            ({denom > 0 ? pctOf(v.count, denom) : `${v.barPct}%`})
                          </span>
                        </span>
                      ))}
                      {activeHoldout > 0 && (
                        <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-line-soft bg-surface px-2 py-0.5 font-mono text-[11px] text-ink/70">
                          Holdout (default): {activeHoldout} {activeHoldout === 1 ? "user" : "users"}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Single clean preview dropdown + optional links */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft/60 pl-4.5 pt-2.5 text-xs">
                    <label className="inline-flex items-center gap-2 text-ink/70">
                      <span>Preview for me:</span>
                      <select
                        aria-label={`Preview variant for ${def.label}`}
                        disabled={isPending && busyKey === `preview:${def.key}`}
                        value={previewed}
                        onChange={(e) => handlePreviewChange(def, e.target.value)}
                        className="rounded-[2px] border border-line-soft bg-panel px-2 py-1 text-xs text-ink"
                      >
                        <option value="">Normal traffic</option>
                        {def.variants.map((v) => (
                          <option key={v.key} value={v.key}>
                            {v.label} ({v.key})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                      {previewed && def.app === "arena" && (
                        <Link href="/" className="font-medium text-acm-dark hover:underline">
                          View on Arena →
                        </Link>
                      )}
                      {posthogSyncConfigured && (
                        <PostHogSyncButton
                          experimentKey={def.key}
                          label={cfg.posthogDashboardUrl ? "Sync PostHog" : "Create in PostHog"}
                          pendingText="Syncing…"
                          variant="ghost"
                        />
                      )}
                      {cfg.posthogDashboardUrl && (
                        <a
                          href={cfg.posthogDashboardUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-acm-dark hover:underline"
                        >
                          Results ↗
                        </a>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </PolicySection>
      )}

      {/* Collapsible Archived & Retired Experiments */}
      {archivedDefs.length > 0 && (
        <div className="space-y-2.5">
          {!hasSearch && (
            <button
              type="button"
              aria-expanded={showArchived}
              aria-controls={showArchived ? archivedPanelId : undefined}
              onClick={() => setShowArchived((v) => !v)}
              className="inline-flex min-h-8 cursor-pointer items-center rounded-[2px] px-1 text-xs font-medium text-ink/75 hover:text-title pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
            >
              {showArchived ? "▾ Hide" : "▸ Show"} archived &amp; retired experiments ({archivedDefs.length})
            </button>
          )}

          {effectiveShowArchived && (
            <div id={archivedPanelId}>
              <PolicySection title={`Archived & Retired (${archivedDefs.length})`}>
                <ul className="divide-y divide-line-soft">
                  {archivedDefs.map((def) => {
                    const cfg = configs[def.key];
                    if (!cfg) return null;
                    const isRetired = Boolean(def.retired);
                    const hasSavedConfig = persistedSet.has(def.key);
                    const winnerKey = def.retired?.winner ?? cfg.winnerVariant ?? def.defaultVariant;
                    const winnerLabel =
                      def.variants.find((v) => v.key === winnerKey)?.label ?? winnerKey;
                    const confirmingCleanup = confirmCleanupKey === def.key;

                    return (
                      <li key={def.key} className="space-y-2 px-4 py-3.5 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <PolicyStatusDot tone="muted" />
                              <span className="text-sm font-semibold text-title">{def.label}</span>
                              <Badge tone={isRetired ? "warning" : "neutral"} className="uppercase">
                                {isRetired ? `Retired · ${def.retired!.at}` : "Archived"}
                              </Badge>
                              {appFilter === "all" && (
                                <span className="font-mono text-[11px] text-ink/55">{APP_LABELS[def.app]}</span>
                              )}
                              <code className="font-mono text-[11px] text-ink/55">{def.key}</code>
                            </div>
                            {def.retired ? (
                              <p className="pl-4.5 text-xs text-ink/80">
                                <strong className="text-title">Outcome ({winnerLabel}):</strong>{" "}
                                {def.retired.outcome}
                              </p>
                            ) : (
                              <p className="pl-4.5 text-xs text-ink/70">
                                {def.description} · Winner: <strong className="text-title">{winnerLabel}</strong>
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            {cfg.posthogDashboardUrl && (
                              <a
                                href={cfg.posthogDashboardUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-8 items-center px-1.5 py-1 font-medium text-acm-dark hover:underline pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                              >
                                Results ↗
                              </a>
                            )}
                            {!isRetired && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={isPending && busyKey === `restore:${def.key}`}
                                onClick={() => handleRestore(def)}
                              >
                                {isPending && busyKey === `restore:${def.key}` ? "Restoring…" : "Restore"}
                              </Button>
                            )}
                            {isRetired &&
                              hasSavedConfig &&
                              (confirmingCleanup ? (
                                <span className="inline-flex items-center gap-2 rounded-[2px] border border-line-soft bg-panel px-2.5 py-1">
                                  <button
                                    type="button"
                                    disabled={isPending && busyKey === `cleanup:${def.key}`}
                                    onClick={() => handleCleanupConfig(def.key)}
                                    className="inline-flex min-h-8 cursor-pointer items-center px-1 font-semibold text-signal hover:underline pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber dark:text-rose-400"
                                  >
                                    {isPending && busyKey === `cleanup:${def.key}` ? "Cleaning…" : "Confirm clean up"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCleanupKey(null)}
                                    className="inline-flex min-h-8 cursor-pointer items-center px-1 text-ink/70 hover:text-ink pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setConfirmCleanupKey(def.key)}
                                >
                                  Clean up config
                                </Button>
                              ))}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </PolicySection>
            </div>
          )}
        </div>
      )}

      {/* Quiet collapsible nav menu telemetry */}
      {navMenuSummary && (
        <div>
          <button
            type="button"
            aria-expanded={showNavStats}
            aria-controls={showNavStats ? navStatsPanelId : undefined}
            onClick={() => setShowNavStats((v) => !v)}
            className="inline-flex min-h-8 cursor-pointer items-center rounded-[2px] px-1 text-xs font-medium text-ink/70 hover:text-title pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
          >
            {showNavStats ? "▾ Hide" : "▸ View"} navigation layout &amp; menu stats (
            {navMenuSummary.sidebarUsers} sidebar opt-in · {navMenuSummary.totalMembersWithPrefs}{" "}
            {navMenuSummary.totalMembersWithPrefs === 1 ? "member" : "members"})
          </button>

          {showNavStats && (
            <div id={navStatsPanelId} className="mt-2.5 rounded-[2px] border-2 border-line bg-surface p-4 text-xs">
              {navMenuSummary.totalMembersWithPrefs === 0 ? (
                <p className="text-ink/70">
                  No saved member navigation preferences yet. As members customize navigation in{" "}
                  <code className="font-mono">/me</code> or pin favorites, usage stats appear here.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-ink/75">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        Left sidebar enabled:{" "}
                        <strong className="font-mono text-title">
                          {navMenuSummary.sidebarUsers}
                        </strong>{" "}
                        {navMenuSummary.sidebarUsers === 1 ? "member" : "members"}
                      </span>
                      <span>
                        Sidebar collapsed:{" "}
                        <strong className="font-mono text-title">
                          {navMenuSummary.sidebarUsers > 0
                            ? `${Math.round(
                                (navMenuSummary.collapsedCount / navMenuSummary.sidebarUsers) * 100,
                              )}%`
                            : "0%"}
                        </strong>
                        {navMenuSummary.sidebarUsers > 0 && " of sidebar users"}
                      </span>
                    </div>
                    {posthogBaseUi && (
                      <a
                        href={`${posthogBaseUi}/dashboard`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-acm-dark hover:underline"
                      >
                        PostHog session trends ↗
                      </a>
                    )}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <p className="font-semibold text-title">Open rate by menu tab</p>
                      {navMenuSummary.groups.map((g) => (
                        <div key={g.key} className="flex items-center gap-3">
                          <span className="w-24 capitalize text-ink/80">{g.key}</span>
                          <div className="h-2 flex-1 overflow-hidden rounded-[2px] bg-panel">
                            <div className="h-full bg-acm" style={{ width: `${g.openPct}%` }} />
                          </div>
                          <span className="w-10 text-right font-mono text-title">{g.openPct}%</span>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-1.5">
                      <p className="font-semibold text-title">Most pinned favorites</p>
                      {navMenuSummary.topFavorites.length === 0 ? (
                        <p className="text-ink/65">No pinned favorites yet.</p>
                      ) : (
                        <ul className="space-y-1">
                          {navMenuSummary.topFavorites.map((fav) => (
                            <li
                              key={fav.href}
                              className="flex items-center justify-between rounded-[2px] bg-panel px-2.5 py-1.5"
                            >
                              <span className="truncate">
                                <strong className="text-title">{fav.label}</strong>{" "}
                                <code className="font-mono text-[11px] text-ink/60">{fav.href}</code>
                              </span>
                              <span className="font-mono font-semibold text-title">{fav.count}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Slide-Over Experiment Editor Drawer (keyed on editingDef.key so Re-randomize preserves edits) */}
      {editingDef && configs[editingDef.key] && (
        <ExperimentEditorDrawer
          key={editingDef.key}
          def={editingDef}
          cfg={configs[editingDef.key]}
          population={populations[editingDef.key]}
          roles={roles}
          kinds={kinds}
          posthogBaseUi={posthogBaseUi}
          onClose={() => setEditingKey(null)}
          onDone={(res) => {
            report(res);
            router.refresh();
          }}
        />
      )}
      <PendingConfirmModal
        pending={pendingConfirm}
        onClear={() => setPendingConfirm(null)}
        confirmDisabled={isPending || busyKey !== null}
      />
    </div>
  );
}

function ExperimentEditorDrawer({
  def,
  cfg,
  population,
  roles,
  kinds,
  posthogBaseUi,
  onClose,
  onDone,
}: {
  def: ExperimentDefinition;
  cfg: ExperimentConfig;
  population?: ExperimentPopulationSummary;
  roles: Array<{ slug: string; name: string }>;
  kinds: Array<{ slug: string; label: string }>;
  posthogBaseUi: string | null;
  onClose: () => void;
  onDone: (res: ExperimentActionResult) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [status, setStatus] = useState<ExperimentStatus>(cfg.status);
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(
      cfg.audience.staffOnly ||
        cfg.audience.signedInOnly ||
        cfg.audience.verifiedOnly ||
        cfg.audience.roles?.length ||
        cfg.audience.memberKinds?.length ||
        cfg.audience.batches?.length ||
        cfg.controlSource === "posthog",
    ),
  );
  const [confirmAction, setConfirmAction] = useState<"salt" | "reset" | "archive" | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const eligibleForPreview = population
    ? population.isProjected
      ? population.projectedEligibleCount
      : population.eligibleCount
    : undefined;

  function handleSave() {
    if (!formRef.current) return;
    setDrawerError(null);
    const fd = new FormData(formRef.current);
    startTransition(async () => {
      const res = await saveExperimentAction(fd);
      if (!res.ok) {
        setDrawerError(res.error);
        return;
      }
      onDone(res);
      onClose();
    });
  }

  function handleMaintenance(kind: "salt" | "reset" | "archive") {
    setDrawerError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("key", def.key);
      const res =
        kind === "salt"
          ? await bumpExperimentSaltAction(fd)
          : kind === "archive"
            ? await archiveExperimentAction(fd)
            : await resetExperimentAction(fd);
      if (!res.ok) {
        setDrawerError(res.error);
        return;
      }
      setConfirmAction(null);
      onDone(res);
      if (kind === "reset" || kind === "archive") onClose();
    });
  }

  return (
    <PolicyDrawer
      open
      wide
      onClose={onClose}
      title={def.label}
      subtitle={`${APP_LABELS[def.app]} · ${def.key} · salt ${cfg.salt}`}
      footer={
        <>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {confirmAction === "salt" ? (
              <span className="inline-flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleMaintenance("salt")}
                  className="cursor-pointer font-semibold text-title hover:underline"
                >
                  Confirm re-randomize
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="cursor-pointer text-ink/65"
                >
                  Cancel
                </button>
              </span>
            ) : confirmAction === "reset" ? (
              <span className="inline-flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleMaintenance("reset")}
                  className="cursor-pointer font-semibold text-signal hover:underline dark:text-rose-400"
                >
                  Confirm reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="cursor-pointer text-ink/65"
                >
                  Cancel
                </button>
              </span>
            ) : confirmAction === "archive" ? (
              <span className="inline-flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleMaintenance("archive")}
                  className="cursor-pointer font-semibold text-signal hover:underline dark:text-rose-400"
                >
                  Confirm archive
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="cursor-pointer text-ink/65"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmAction("salt")}
                  className="cursor-pointer text-ink/70 hover:text-title hover:underline"
                >
                  Re-randomize
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction("reset")}
                  className="cursor-pointer text-ink/70 hover:text-signal hover:underline dark:hover:text-rose-400"
                >
                  Reset defaults
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction("archive")}
                  className="cursor-pointer text-ink/70 hover:text-signal hover:underline dark:hover:text-rose-400"
                >
                  Archive
                </button>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={isPending}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={handleSave} disabled={isPending}>
              {isPending ? "Saving…" : "Save experiment"}
            </Button>
          </div>
        </>
      }
    >
      <form
        ref={formRef}
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          handleSave();
        }}
      >
        <input type="hidden" name="key" value={def.key} />

        {drawerError && (
          <p role="alert" className="rounded-[2px] border border-signal bg-signal/10 px-3 py-2 text-xs text-ink">
            {drawerError}
          </p>
        )}

        {/* Current Population Summary Strip (labels all 3 cells clearly when projected) */}
        {population && (
          <div className="space-y-1.5 rounded-[2px] border border-line-soft bg-panel p-3">
            {population.isProjected && (
              <p className="text-center font-mono text-[10px] uppercase tracking-wider text-ink/65">
                Projected if started ({population.totalMembers} total members)
              </p>
            )}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div>
                <span className="block font-mono text-[10px] uppercase text-ink/65">Enrolled</span>
                <span className="mt-0.5 block font-mono text-base font-bold text-title">
                  {population.isProjected ? population.projectedEnrolledCount : population.enrolledCount}
                </span>
              </div>
              <div className="border-x border-line-soft">
                <span className="block font-mono text-[10px] uppercase text-ink/65">Eligible</span>
                <span className="mt-0.5 block font-mono text-base font-bold text-title">
                  {population.isProjected ? population.projectedEligibleCount : population.eligibleCount}
                </span>
              </div>
              <div>
                <span className="block font-mono text-[10px] uppercase text-ink/65">Holdout</span>
                <span className="mt-0.5 block font-mono text-base font-bold text-title">
                  {population.isProjected ? population.projectedHoldoutCount : population.holdoutCount}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Lifecycle status + Winner when concluded/archived */}
        <div className={`grid gap-3 ${status === "concluded" || status === "archived" ? "sm:grid-cols-2" : ""}`}>
          <div>
            <label htmlFor="exp-status" className="block text-xs font-semibold text-title">
              Status
            </label>
            <select
              id="exp-status"
              name="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ExperimentStatus)}
              className="field mt-1 w-full !py-1.5 text-sm"
            >
              {EXPERIMENT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>

          {(status === "concluded" || status === "archived") && (
            <div>
              <label htmlFor="exp-winner" className="block text-xs font-semibold text-title">
                {status === "archived" ? "Archived outcome variant" : "Locked winner"}
              </label>
              <select
                id="exp-winner"
                name="winnerVariant"
                defaultValue={cfg.winnerVariant ?? def.defaultVariant}
                className="field mt-1 w-full !py-1.5 text-sm"
              >
                {def.variants.map((v) => (
                  <option key={v.key} value={v.key}>
                    {v.label} ({v.key})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Auto-balancing 100% Rollout & Split Editor with live ~user counts */}
        <ExperimentWeightEditor
          experimentKey={def.key}
          defaultVariant={def.defaultVariant}
          variants={def.variants}
          initialRollout={cfg.rolloutPercent}
          initialWeights={cfg.weights}
          eligibleMembersCount={eligibleForPreview}
        />

        {/* Progressive disclosure: Audience, Prerequisite & PostHog */}
        <div className="border-t border-line-soft pt-4">
          <button
            type="button"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-title hover:text-acm-dark"
          >
            <span>Audience targeting, prerequisites &amp; PostHog</span>
            <span className="font-mono text-ink/65">{showAdvanced ? "Hide ▴" : "Show ▾"}</span>
          </button>

          {/* Keep inputs mounted when hidden via CSS so form submission preserves existing values */}
          <div className={showAdvanced ? "mt-4 space-y-4" : "hidden"}>
            <div className="space-y-2.5 rounded-[2px] border border-line-soft bg-panel/60 p-3 text-xs">
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    name="staffOnly"
                    defaultChecked={Boolean(cfg.audience.staffOnly)}
                    className="h-4 w-4 accent-acm"
                  />
                  Staff only (dogfooding)
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    name="signedInOnly"
                    defaultChecked={Boolean(cfg.audience.signedInOnly)}
                    className="h-4 w-4 accent-acm"
                  />
                  Signed-in only
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    name="verifiedOnly"
                    defaultChecked={Boolean(cfg.audience.verifiedOnly)}
                    className="h-4 w-4 accent-acm"
                  />
                  Verified CF handle
                </label>
              </div>

              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <fieldset>
                  <legend className="text-[11px] font-semibold text-ink/75">Roles (optional)</legend>
                  <div className="mt-1 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto rounded-[2px] border border-line-soft bg-surface p-2">
                    {roles.map((r) => (
                      <label key={r.slug} className="inline-flex cursor-pointer items-center gap-1">
                        <input
                          type="checkbox"
                          name="roles"
                          value={r.slug}
                          defaultChecked={Boolean(cfg.audience.roles?.includes(r.slug))}
                          className="h-3.5 w-3.5 accent-acm"
                        />
                        <span>{r.name}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="text-[11px] font-semibold text-ink/75">Member types (optional)</legend>
                  <div className="mt-1 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto rounded-[2px] border border-line-soft bg-surface p-2">
                    {kinds.map((k) => (
                      <label key={k.slug} className="inline-flex cursor-pointer items-center gap-1">
                        <input
                          type="checkbox"
                          name="memberKinds"
                          value={k.slug}
                          defaultChecked={Boolean(cfg.audience.memberKinds?.includes(k.slug))}
                          className="h-3.5 w-3.5 accent-acm"
                        />
                        <span>{k.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>

              <div>
                <label htmlFor="exp-batches" className="block text-[11px] font-semibold text-ink/75">
                  Batches (optional, comma-separated)
                </label>
                <input
                  id="exp-batches"
                  name="batches"
                  defaultValue={cfg.audience.batches?.join(", ") ?? ""}
                  placeholder="e.g. 2023, 2024, 2025"
                  className="field mt-1 w-full !py-1 text-xs"
                />
              </div>

              {def.defaultPrerequisite && (
                <label className="flex cursor-pointer items-center gap-2 border-t border-line-soft pt-2">
                  <input
                    type="checkbox"
                    name="enforcePrerequisite"
                    defaultChecked={Boolean(cfg.prerequisite)}
                    className="h-4 w-4 accent-acm"
                  />
                  <span>
                    Only enroll when <code className="font-mono font-semibold">{def.defaultPrerequisite.experimentKey}</code> is{" "}
                    <code className="font-mono">{def.defaultPrerequisite.variants.join(" / ")}</code>
                  </span>
                </label>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="exp-source" className="block text-xs font-semibold text-title">
                  Control source
                </label>
                <select
                  id="exp-source"
                  name="controlSource"
                  defaultValue={cfg.controlSource}
                  className="field mt-1 w-full !py-1.5 text-xs"
                >
                  {EXPERIMENT_CONTROL_SOURCES.map((src) => (
                    <option key={src} value={src}>
                      {src === "arena" ? "Arena /admin (instant)" : "PostHog Flags (local eval)"}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="exp-ph-key" className="block text-xs font-semibold text-title">
                  PostHog flag key
                </label>
                <input
                  id="exp-ph-key"
                  name="posthogFlagKey"
                  defaultValue={cfg.posthogFlagKey ?? def.posthogFlagKey ?? def.key}
                  className="field mt-1 w-full !py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            <div>
              <label htmlFor="exp-ph-url" className="block text-xs font-semibold text-title">
                PostHog results URL (optional)
              </label>
              <input
                id="exp-ph-url"
                name="posthogDashboardUrl"
                type="url"
                defaultValue={cfg.posthogDashboardUrl ?? ""}
                placeholder={
                  posthogBaseUi ? `${posthogBaseUi}/experiments/...` : "https://eu.posthog.com/experiments/..."
                }
                className="field mt-1 w-full !py-1.5 text-xs"
              />
            </div>
          </div>
        </div>
      </form>
    </PolicyDrawer>
  );
}
