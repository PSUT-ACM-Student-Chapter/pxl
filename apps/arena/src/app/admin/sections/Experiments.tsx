import Link from "next/link";
import {
  EXPERIMENT_CATALOG,
  EXPERIMENT_CONTROL_SOURCES,
  EXPERIMENT_STATUSES,
  effectiveTrafficSplit,
  isExperimentApp,
  type ExperimentApp,
  type ExperimentStatus,
} from "@pxl/experiments";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { Badge, buttonClasses, Card, Inset, LinkTabs } from "@/components/ui";
import { memberKindsWithUsage } from "@/lib/admin";
import { getExperimentsStore, getNavMenuUsageSummary, readStaffExperimentOverrides } from "@/lib/experiments";
import { getPolicySnapshot } from "@/lib/policy";
import { readPostHogConfig } from "@/lib/posthog";
import { getPostHogExperimentSyncConfig } from "@/lib/posthog-experiments";
import { isPostHogLocalEvalConfigured } from "@/lib/posthog-server";
import { ConfirmButton } from "../forms";
import {
  bumpExperimentSaltAction,
  quickSetExperimentStatusAction,
  resetExperimentAction,
  saveExperimentAction,
  setExperimentPreviewAction,
} from "../experiment-actions";
import { ExperimentWeightEditor } from "./ExperimentWeightEditor";
import { PostHogSyncButton } from "./PostHogSyncButton";

const APP_BADGE: Record<ExperimentApp, { label: string; tone: "neutral" | "info" | "accent" | "success" }> = {
  arena: { label: "ARENA", tone: "neutral" },
  ide: { label: "IDE", tone: "accent" },
  reviews: { label: "REVIEWS", tone: "info" },
  site: { label: "SITE", tone: "success" },
};

const STATUS_BADGE: Record<ExperimentStatus, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "info" }> = {
  draft: { label: "DRAFT", tone: "neutral" },
  running: { label: "RUNNING", tone: "success" },
  paused: { label: "PAUSED", tone: "warning" },
  concluded: { label: "CONCLUDED", tone: "info" },
};

const STATUS_SHORT: Record<ExperimentStatus, string> = {
  draft: "Draft (preview only)",
  running: "Running (live rollout)",
  paused: "Paused (kill switch)",
  concluded: "Concluded (lock winner)",
};

export async function ExperimentsSection({ appParam = "" }: { appParam?: string }) {
  const activeApp: ExperimentApp | "all" = isExperimentApp(appParam) ? appParam : "all";
  const showArenaMenuInsights = activeApp === "all" || activeApp === "arena";
  const [{ configs, version }, policySnapshot, kinds, overrides, navMenuSummary] = await Promise.all([
    getExperimentsStore(),
    getPolicySnapshot(),
    memberKindsWithUsage(),
    readStaffExperimentOverrides(true),
    showArenaMenuInsights ? getNavMenuUsageSummary() : Promise.resolve(null),
  ]);

  const posthog = readPostHogConfig();
  const posthogLocalEvalReady = isPostHogLocalEvalConfigured();
  const posthogSyncConfig = getPostHogExperimentSyncConfig();
  const posthogBaseUi = posthog?.hosts.uiHost ?? posthogSyncConfig.uiHost ?? null;

  const visibleDefs =
    activeApp === "all"
      ? EXPERIMENT_CATALOG
      : EXPERIMENT_CATALOG.filter((d) => d.app === activeApp);

  const counts = { running: 0, idle: 0, concluded: 0 };
  for (const def of visibleDefs) {
    const st = configs[def.key]?.status ?? "draft";
    if (st === "running") counts.running++;
    else if (st === "concluded") counts.concluded++;
    else counts.idle++;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <LinkTabs
            label="Experiment target app"
            tabs={[
              {
                href: "/admin?section=policy&tab=experiments",
                label: "All",
                count: EXPERIMENT_CATALOG.length,
                current: activeApp === "all",
              },
              {
                href: "/admin?section=policy&tab=experiments&app=arena",
                label: "Arena",
                count: EXPERIMENT_CATALOG.filter((e) => e.app === "arena").length,
                current: activeApp === "arena",
              },
              {
                href: "/admin?section=policy&tab=experiments&app=ide",
                label: "IDE",
                count: EXPERIMENT_CATALOG.filter((e) => e.app === "ide").length,
                current: activeApp === "ide",
              },
              {
                href: "/admin?section=policy&tab=experiments&app=reviews",
                label: "Reviews",
                count: EXPERIMENT_CATALOG.filter((e) => e.app === "reviews").length,
                current: activeApp === "reviews",
              },
              {
                href: "/admin?section=policy&tab=experiments&app=site",
                label: "Site",
                count: EXPERIMENT_CATALOG.filter((e) => e.app === "site").length,
                current: activeApp === "site",
              },
            ]}
          />
        </div>
        <span className="shrink-0 font-mono text-xs text-ink/70">Experiments v{version}</span>
      </div>

      <Inset className="flex flex-wrap items-start justify-between gap-3 text-xs text-ink/80">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-title">Dual Control Plane (Arena + PostHog)</p>
            <Badge tone={posthog ? "success" : "neutral"}>
              {posthog ? "PostHog Analytics Active" : "PostHog Unset"}
            </Badge>
            <Badge tone={posthogLocalEvalReady ? "success" : "neutral"}>
              {posthogLocalEvalReady ? "Local Flag Eval Ready" : "Arena-Driven Mode"}
            </Badge>
            <Badge tone={posthogSyncConfig.configured ? "success" : "neutral"}>
              {posthogSyncConfig.configured ? "Experiment Sync Ready" : "Sync Env Unset"}
            </Badge>
          </div>
          <p className="text-ink/75">
            Arena-driven experiments apply instantly and report <code className="font-mono">$feature/&lt;flag&gt;</code> +{" "}
            <code className="font-mono">$feature_flag_called</code> to PostHog with zero flicker.
            {posthogSyncConfig.configured ? (
              <> Click <strong>Sync All to PostHog</strong> to create or update these experiments in PostHog and link their Results pages automatically.</>
            ) : (
              <>
                {" "}
                To create experiments in PostHog in 1 click, set{" "}
                {posthogSyncConfig.missing.map((name, i) => (
                  <span key={name}>
                    {i > 0 && " + "}
                    <code className="font-mono">{name}</code>
                  </span>
                ))}{" "}
                in env (or run <code className="font-mono">node infra/posthog/setup-dashboards.mjs</code>).
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-start gap-2">
          {posthogSyncConfig.configured && visibleDefs.length > 0 && (
            <PostHogSyncButton
              appFilter={activeApp}
              label="Sync All to PostHog"
              pendingText="Syncing all…"
              variant="secondary"
            />
          )}
          {posthogBaseUi && (
            <a
              href={
                posthogSyncConfig.configured
                  ? `${posthogBaseUi}/project/${posthogSyncConfig.projectId}/experiments`
                  : `${posthogBaseUi}/experiments`
              }
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClasses({ variant: posthogSyncConfig.configured ? "ghost" : "secondary", size: "sm" })}
            >
              PostHog Experiments ↗
            </a>
          )}
        </div>
      </Inset>

      <div className="grid grid-cols-3 gap-2.5">
        <div className="border-2 border-line bg-surface p-2.5">
          <span className="block font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">Running</span>
          <span className="mt-1 block font-pixel text-lg text-title">{counts.running}</span>
        </div>
        <div className="border-2 border-line bg-surface p-2.5">
          <span className="block font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">Draft / Paused</span>
          <span className="mt-1 block font-pixel text-lg text-title">{counts.idle}</span>
        </div>
        <div className="border-2 border-line bg-surface p-2.5">
          <span className="block font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">Concluded</span>
          <span className="mt-1 block font-pixel text-lg text-title">{counts.concluded}</span>
        </div>
      </div>

      {visibleDefs.length === 0 ? (
        <Window title="EXPERIMENTS">
          <p className="text-sm text-ink/75">
            No experiments are registered for this app yet. Add one in{" "}
            <code className="font-mono text-xs">packages/pxl-experiments/src/catalog.ts</code> and it will appear here
            automatically.
          </p>
        </Window>
      ) : (
        <Window title={`EXPERIMENTS (${visibleDefs.length})`}>
          <div className="space-y-4">
            {visibleDefs.map((def) => {
              const cfg = configs[def.key];
              const split = effectiveTrafficSplit(def, cfg);
              const statusMeta = STATUS_BADGE[cfg.status];
              const appMeta = APP_BADGE[def.app];
              const previewedVariant = overrides[def.key] ?? null;
              const splitLabel =
                cfg.status === "draft" || cfg.status === "paused"
                  ? "Inactive"
                  : cfg.controlSource === "posthog"
                    ? "Fallback split"
                    : "Live split";
              const activeSplitSummary = def.variants
                .filter((v) => (split[v.key] ?? 0) > 0)
                .map((v) => `${v.key} ${split[v.key]}%`)
                .join(" · ");

              const audienceTags = [
                cfg.audience.staffOnly ? "Staff only" : null,
                cfg.audience.verifiedOnly ? "Verified handles" : null,
                cfg.audience.signedInOnly ? "Signed-in" : null,
                cfg.audience.roles?.length ? `Roles: ${cfg.audience.roles.join(", ")}` : null,
                cfg.audience.batches?.length ? `Batches: ${cfg.audience.batches.join(", ")}` : null,
                cfg.audience.memberKinds?.length ? `Types: ${cfg.audience.memberKinds.join(", ")}` : null,
              ].filter(Boolean);

              const formSyncKey = `${def.key}-${version}-${cfg.updatedAt ?? "init"}`;

              return (
                <Card key={def.key} className="space-y-3">
                  {/* Top calm summary row */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                        {activeApp === "all" && <Badge tone={appMeta.tone}>{appMeta.label}</Badge>}
                        <h3 className="font-semibold text-title">{def.label}</h3>
                        <code className="font-mono text-xs text-ink/65">{def.key}</code>
                        {previewedVariant && (
                          <Badge tone="warning">Previewing: {previewedVariant}</Badge>
                        )}
                      </div>
                      <p className="text-xs text-ink/80">{def.description}</p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-ink/75">
                        <span>
                          {splitLabel}: {activeSplitSummary}
                        </span>
                        <span>· Source: {cfg.controlSource === "posthog" ? "PostHog Flags" : "Arena"}</span>
                        <span>· Salt: {cfg.salt}</span>
                        {audienceTags.length > 0 && <span>· Audience: {audienceTags.join(", ")}</span>}
                        {cfg.prerequisite && (
                          <span>
                            · Requires: {cfg.prerequisite.experimentKey} ∈ [{cfg.prerequisite.variants.join(", ")}]
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Quick 1-click lifecycle control (max 1 primary CTA per card; concluded requires confirm) */}
                    <div className="flex shrink-0 flex-wrap items-start gap-2">
                      {cfg.status === "running" ? (
                        <form action={quickSetExperimentStatusAction}>
                          <input type="hidden" name="key" value={def.key} />
                          <input type="hidden" name="status" value="paused" />
                          <SubmitButton
                            pendingText="Pausing…"
                            className={buttonClasses({ variant: "danger", size: "sm" })}
                          >
                            Pause (Kill Switch)
                          </SubmitButton>
                        </form>
                      ) : cfg.status === "concluded" ? (
                        <form action={quickSetExperimentStatusAction}>
                          <input type="hidden" name="key" value={def.key} />
                          <input type="hidden" name="status" value="running" />
                          <ConfirmButton
                            message={`Re-open "${def.label}" from Concluded back into live test traffic?`}
                            className={buttonClasses({ variant: "secondary", size: "sm" })}
                          >
                            Re-open test
                          </ConfirmButton>
                        </form>
                      ) : (
                        <form action={quickSetExperimentStatusAction}>
                          <input type="hidden" name="key" value={def.key} />
                          <input type="hidden" name="status" value="running" />
                          <SubmitButton
                            pendingText="Starting…"
                            className={buttonClasses({ variant: "secondary", size: "sm" })}
                          >
                            {cfg.status === "paused" ? "Resume" : "Start Rollout"}
                          </SubmitButton>
                        </form>
                      )}
                      {posthogSyncConfig.configured && (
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
                          className={buttonClasses({ variant: "ghost", size: "sm" })}
                        >
                          Results ↗
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Quick staff preview bar (1 click to inspect any variant without affecting analytics) */}
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-line-soft pt-2.5 text-xs">
                    <span className="mr-1 font-mono text-xs text-ink/70">Preview as staff:</span>
                    {def.variants.map((v) => {
                      const active = previewedVariant === v.key;
                      return (
                        <form key={v.key} action={setExperimentPreviewAction} className="inline">
                          <input type="hidden" name="key" value={def.key} />
                          <input type="hidden" name="variant" value={active ? "" : v.key} />
                          <input type="hidden" name="mode" value={active ? "clear" : "set"} />
                          <SubmitButton
                            pendingText="…"
                            aria-pressed={active}
                            className={`inline-flex min-h-8 cursor-pointer items-center border px-2.5 py-1 font-mono text-xs transition-colors pointer-coarse:min-h-11 focus-visible:outline-3 focus-visible:outline-offset-2 ${
                              active
                                ? "border-control bg-amber font-bold text-console focus-visible:outline-console"
                                : "border-line-soft bg-panel text-ink/85 hover:border-control focus-visible:outline-amber"
                            }`}
                          >
                            {active ? `✓ ${v.key}` : v.key}
                          </SubmitButton>
                        </form>
                      );
                    })}
                    {previewedVariant && def.app === "arena" && (
                      <Link
                        href="/"
                        className="ml-auto inline-flex min-h-8 items-center px-1 font-mono text-xs font-semibold text-acm-dark hover:underline pointer-coarse:min-h-11 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                      >
                        View live on Arena →
                      </Link>
                    )}
                  </div>

                  {/* Collapsible detailed configuration so the main list stays calm & readable */}
                  <details className="group border-t border-line-soft pt-2.5">
                    <summary className="flex cursor-pointer list-none items-center gap-2 font-mono text-xs font-semibold text-acm-dark [&::-webkit-details-marker]:hidden focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber">
                      <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
                        ▸
                      </span>
                      <span>Configure rollout percentages, targeting &amp; PostHog source</span>
                    </summary>

                    <div className="mt-4 space-y-4">
                      <form key={formSyncKey} action={saveExperimentAction} className="space-y-4">
                        <input type="hidden" name="key" value={def.key} />

                        {/* Lifecycle & Control Source */}
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div className="min-w-0">
                            <label htmlFor={`exp-status-${def.key}`} className="label block">
                              Lifecycle state
                            </label>
                            <select
                              id={`exp-status-${def.key}`}
                              name="status"
                              defaultValue={cfg.status}
                              className="field mt-1 w-full !py-1.5 text-sm"
                            >
                              {EXPERIMENT_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {STATUS_SHORT[st]}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="min-w-0">
                            <label htmlFor={`exp-winner-${def.key}`} className="label block">
                              Winner (when Concluded)
                            </label>
                            <select
                              id={`exp-winner-${def.key}`}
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

                          <div className="min-w-0">
                            <label htmlFor={`exp-source-${def.key}`} className="label block">
                              Rollout control source
                            </label>
                            <select
                              id={`exp-source-${def.key}`}
                              name="controlSource"
                              defaultValue={cfg.controlSource}
                              className="field mt-1 w-full !py-1.5 text-sm"
                            >
                              {EXPERIMENT_CONTROL_SOURCES.map((src) => (
                                <option key={src} value={src}>
                                  {src === "arena" ? "Arena /admin (instant)" : "PostHog Flags (local eval)"}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Interactive Rollout & Variant Weight Sliders */}
                        <ExperimentWeightEditor
                          experimentKey={def.key}
                          defaultVariant={def.defaultVariant}
                          variants={def.variants}
                          initialRollout={cfg.rolloutPercent}
                          initialWeights={cfg.weights}
                        />

                        {/* Audience Targeting & Prerequisite */}
                        <div className="space-y-3 border-2 border-line-soft bg-panel/60 p-3">
                          <p className="font-mono text-xs font-semibold text-title">
                            3. Audience Targeting <span className="font-normal text-ink/70">(leave unchecked for all visitors)</span>
                          </p>
                          <div className="flex flex-wrap gap-4 text-xs">
                            <label className="flex cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                name="staffOnly"
                                defaultChecked={Boolean(cfg.audience.staffOnly)}
                                className="h-4 w-4 accent-acm"
                              />
                              <span>Staff / committee only (dogfooding)</span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                name="signedInOnly"
                                defaultChecked={Boolean(cfg.audience.signedInOnly)}
                                className="h-4 w-4 accent-acm"
                              />
                              <span>Signed-in accounts only</span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                name="verifiedOnly"
                                defaultChecked={Boolean(cfg.audience.verifiedOnly)}
                                className="h-4 w-4 accent-acm"
                              />
                              <span>Verified Codeforces handle only</span>
                            </label>
                          </div>

                          <div className="grid gap-3 sm:grid-cols-3">
                            <fieldset className="min-w-0">
                              <legend className="label block">Limit to roles (optional)</legend>
                              <div className="mt-1 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto border border-line-soft bg-surface p-2 text-xs">
                                {policySnapshot.roles.map((r) => (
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

                            <fieldset className="min-w-0">
                              <legend className="label block">Limit to member types (optional)</legend>
                              <div className="mt-1 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto border border-line-soft bg-surface p-2 text-xs">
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

                            <div className="min-w-0">
                              <label htmlFor={`exp-batches-${def.key}`} className="label block">
                                Limit to batches (optional)
                              </label>
                              <input
                                id={`exp-batches-${def.key}`}
                                name="batches"
                                defaultValue={cfg.audience.batches?.join(", ") ?? ""}
                                placeholder="e.g. 2023, 2024, 2025"
                                className="field mt-1 w-full !py-1.5 text-sm"
                              />
                            </div>
                          </div>

                          {def.defaultPrerequisite && (
                            <label className="flex cursor-pointer items-center gap-2 border-t border-line-soft pt-2 text-xs">
                              <input
                                type="checkbox"
                                name="enforcePrerequisite"
                                defaultChecked={Boolean(cfg.prerequisite)}
                                className="h-4 w-4 accent-acm"
                              />
                              <span>
                                Only enroll when{" "}
                                <code className="font-mono font-semibold">{def.defaultPrerequisite.experimentKey}</code> is{" "}
                                <code className="font-mono">{def.defaultPrerequisite.variants.join(" / ")}</code>
                              </span>
                            </label>
                          )}
                        </div>

                        {/* PostHog Flag Key & Results Link */}
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="min-w-0">
                            <label htmlFor={`exp-ph-key-${def.key}`} className="label block">
                              PostHog feature flag key
                            </label>
                            <input
                              id={`exp-ph-key-${def.key}`}
                              name="posthogFlagKey"
                              defaultValue={cfg.posthogFlagKey ?? def.posthogFlagKey ?? def.key}
                              className="field mt-1 w-full !py-1.5 font-mono text-sm"
                            />
                          </div>
                          <div className="min-w-0">
                            <label htmlFor={`exp-ph-url-${def.key}`} className="label block">
                              PostHog results URL (optional)
                            </label>
                            <input
                              id={`exp-ph-url-${def.key}`}
                              name="posthogDashboardUrl"
                              type="url"
                              defaultValue={cfg.posthogDashboardUrl ?? ""}
                              placeholder={posthogBaseUi ? `${posthogBaseUi}/experiments/...` : "https://eu.posthog.com/experiments/..."}
                              className="field mt-1 w-full !py-1.5 text-sm"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
                          <SubmitButton pendingText="Saving…" className={buttonClasses({ variant: "primary", size: "sm" })}>
                            Save experiment
                          </SubmitButton>
                          {cfg.updatedAt && (
                            <span className="font-mono text-xs text-ink/65">
                              Updated {cfg.updatedAt.slice(0, 16).replace("T", " ")} UTC
                            </span>
                          )}
                        </div>
                      </form>

                      {/* Quiet maintenance actions */}
                      <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-3 text-xs">
                        <form action={bumpExperimentSaltAction}>
                          <input type="hidden" name="key" value={def.key} />
                          <ConfirmButton
                            message={`Re-randomize ${def.label}? Users will be freshly bucketed under a new salt (${cfg.salt} → next).`}
                            className={buttonClasses({ variant: "secondary", size: "sm" })}
                          >
                            Re-randomize (bump salt)
                          </ConfirmButton>
                        </form>
                        <form action={resetExperimentAction}>
                          <input type="hidden" name="key" value={def.key} />
                          <ConfirmButton
                            message={`Reset ${def.label} back to Draft with default weights?`}
                            className={buttonClasses({ variant: "ghost", size: "sm" })}
                          >
                            Reset defaults
                          </ConfirmButton>
                        </form>
                      </div>
                    </div>
                  </details>
                </Card>
              );
            })}
          </div>
        </Window>
      )}

      {navMenuSummary && (
        <Window title="MENU TABS USUALLY OPEN">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/75">
              <span>
                Persisted menu state across{" "}
                <strong className="font-mono text-title">{navMenuSummary.totalMembersWithPrefs}</strong>{" "}
                {navMenuSummary.totalMembersWithPrefs === 1 ? "member" : "members"}
                {navMenuSummary.totalMembersWithPrefs > 0 && (
                  <>
                    {" "}
                    · Sidebar collapsed:{" "}
                    <strong className="font-mono text-title">
                      {Math.round((navMenuSummary.collapsedCount / navMenuSummary.totalMembersWithPrefs) * 100)}%
                    </strong>
                  </>
                )}
              </span>
              {posthogBaseUi && (
                <a
                  href={`${posthogBaseUi}/dashboard`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-8 items-center px-1 font-mono font-semibold text-acm-dark hover:underline pointer-coarse:min-h-11 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  Session trends in PostHog ↗
                </a>
              )}
            </div>

            {navMenuSummary.totalMembersWithPrefs === 0 ? (
              <p className="text-sm text-ink/75">
                No saved member menu states yet. As members open or close menu sections in any new navigation layout,
                the tabs they keep open across sessions will show up here.
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                <Card className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                      Open rate by menu tab
                    </h3>
                    <span className="font-mono text-xs text-ink/65">
                      {navMenuSummary.totalMembersWithOpenGroups} tracked
                    </span>
                  </div>
                  {navMenuSummary.totalMembersWithOpenGroups === 0 ? (
                    <p className="text-xs text-ink/75">No saved open-tab states yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {navMenuSummary.groups.map((g) => (
                        <div key={g.key} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono font-semibold capitalize text-title">{g.key}</span>
                            <span className="font-mono text-ink/75">
                              <strong className="text-ink">{g.openPct}%</strong> ({g.openCount})
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden border border-line-soft bg-panel">
                            <div
                              className="h-full bg-acm transition-all"
                              style={{ width: `${g.openPct}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card className="space-y-2.5">
                  <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                    Most pinned favorites (top 5)
                  </h3>
                  {navMenuSummary.topFavorites.length === 0 ? (
                    <p className="text-xs text-ink/75">No members have pinned favorites yet.</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs">
                      {navMenuSummary.topFavorites.map((fav) => (
                        <li
                          key={fav.href}
                          className="flex items-center justify-between gap-2 border border-line-soft bg-panel/60 px-2.5 py-1.5"
                        >
                          <span className="min-w-0 truncate">
                            <strong className="text-title">{fav.label}</strong>{" "}
                            <code className="font-mono text-[11px] text-ink/65">{fav.href}</code>
                          </span>
                          <Badge tone="neutral">{fav.count}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
            )}
          </div>
        </Window>
      )}
    </div>
  );
}
