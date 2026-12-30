import { EXPERIMENT_CATALOG, isExperimentApp, isExperimentArchived, type ExperimentApp } from "@pxl/experiments";
import { memberKindsWithUsage } from "@/lib/admin";
import {
  getExperimentPopulationSummaries,
  getExperimentsStore,
  getNavMenuUsageSummary,
  readStaffExperimentOverrides,
} from "@/lib/experiments";
import { getPolicySnapshot, getPolicyVersion } from "@/lib/policy";
import { readPostHogConfig } from "@/lib/posthog";
import { getPostHogExperimentSyncConfig } from "@/lib/posthog-experiments";
import { isPostHogLocalEvalConfigured } from "@/lib/posthog-server";
import { ExperimentsClient } from "./ExperimentsClient";

export async function ExperimentsSection({
  appParam = "",
  editParam = "",
}: {
  appParam?: string;
  editParam?: string;
}) {
  const initialApp: ExperimentApp | "all" = isExperimentApp(appParam) ? appParam : "all";
  const [store, policySnapshot, policyVersion, kinds, overrides, navMenuSummary] =
    await Promise.all([
      getExperimentsStore(),
      getPolicySnapshot(),
      getPolicyVersion(),
      memberKindsWithUsage(),
      readStaffExperimentOverrides(true),
      getNavMenuUsageSummary(),
    ]);
  const { configs, persistedKeys, orphanedKeys, version } = store;

  const hasActive = EXPERIMENT_CATALOG.some((d) => !isExperimentArchived(d, configs[d.key]));
  const populations = hasActive
    ? await getExperimentPopulationSummaries(configs, policySnapshot, {
        experimentsVersion: version,
        policyVersion,
      })
    : {};
  const posthog = readPostHogConfig();
  const posthogSyncConfig = getPostHogExperimentSyncConfig();
  const posthogBaseUi = posthog?.hosts.uiHost ?? posthogSyncConfig.uiHost ?? null;
  const posthogExperimentsUrl = posthogBaseUi
    ? posthogSyncConfig.configured
      ? `${posthogBaseUi}/project/${posthogSyncConfig.projectId}/experiments`
      : `${posthogBaseUi}/experiments`
    : null;

  return (
    <ExperimentsClient
      definitions={EXPERIMENT_CATALOG}
      configs={configs}
      persistedKeys={persistedKeys}
      orphanedKeys={orphanedKeys}
      populations={populations}
      overrides={overrides}
      version={version}
      initialApp={initialApp}
      initialEditKey={editParam}
      roles={policySnapshot.roles.map((r) => ({ slug: r.slug, name: r.name }))}
      kinds={kinds.map((k) => ({ slug: k.slug, label: k.label }))}
      posthogActive={Boolean(posthog)}
      posthogLocalEvalReady={isPostHogLocalEvalConfigured()}
      posthogSyncConfigured={posthogSyncConfig.configured}
      posthogBaseUi={posthogBaseUi}
      posthogExperimentsUrl={posthogExperimentsUrl}
      navMenuSummary={navMenuSummary}
    />
  );
}
