import { EXPERIMENT_CATALOG, isExperimentApp, type ExperimentApp } from "@pxl/experiments";
import { memberKindsWithUsage } from "@/lib/admin";
import {
  getExperimentPopulationSummaries,
  getExperimentsStore,
  getNavMenuUsageSummary,
  readStaffExperimentOverrides,
} from "@/lib/experiments";
import { getPolicySnapshot, getPolicyVersion } from "@/lib/policy";
import { readPostHogConfig } from "@/lib/posthog";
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
  const [{ configs, version }, policySnapshot, policyVersion, kinds, overrides, navMenuSummary] =
    await Promise.all([
      getExperimentsStore(),
      getPolicySnapshot(),
      getPolicyVersion(),
      memberKindsWithUsage(),
      readStaffExperimentOverrides(true),
      getNavMenuUsageSummary(),
    ]);

  const populations = await getExperimentPopulationSummaries(configs, policySnapshot, {
    experimentsVersion: version,
    policyVersion,
  });
  const posthog = readPostHogConfig();

  return (
    <ExperimentsClient
      definitions={EXPERIMENT_CATALOG}
      configs={configs}
      populations={populations}
      overrides={overrides}
      version={version}
      initialApp={initialApp}
      initialEditKey={editParam}
      roles={policySnapshot.roles.map((r) => ({ slug: r.slug, name: r.name }))}
      kinds={kinds.map((k) => ({ slug: k.slug, label: k.label }))}
      posthogActive={Boolean(posthog)}
      posthogLocalEvalReady={isPostHogLocalEvalConfigured()}
      posthogBaseUi={posthog?.hosts.uiHost ?? null}
      navMenuSummary={navMenuSummary}
    />
  );
}
