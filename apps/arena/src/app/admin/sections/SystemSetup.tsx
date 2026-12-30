import { getIcpcScalingSettings, getIcpcScalingSettingsSync } from "@/lib/icpc-scaling-settings";
import {
  getMaskedIntegrationSecrets,
  getRuntimeSettings,
  getRuntimeSettingsSync,
} from "@/lib/runtime-settings";
import { collectSystemHealthSnapshot } from "@/lib/system-health";
import { SystemSetupClient } from "./SystemSetupClient";

const EMPTY_SECRETS = {
  polygonKey: { configured: false, source: "none" as const, maskedHint: null },
  polygonSecret: { configured: false, source: "none" as const, maskedHint: null },
  discordAlertWebhook: { configured: false, source: "none" as const, maskedHint: null },
};

/** Unified System Setup & Integrations Health checklist, live runtime knobs, and encrypted integration credentials. */
export async function SystemSetup({ isSuper }: { isSuper: boolean }) {
  const [health, runtimeSettings, scalingSettings, secrets] = await Promise.all([
    collectSystemHealthSnapshot(),
    getRuntimeSettings().catch(() => getRuntimeSettingsSync()),
    getIcpcScalingSettings().catch(() => getIcpcScalingSettingsSync()),
    getMaskedIntegrationSecrets().catch(() => EMPTY_SECRETS),
  ]);

  return (
    <SystemSetupClient
      isSuper={isSuper}
      health={health}
      runtimeSettings={runtimeSettings}
      ideTeamRunsPerHour={scalingSettings.ideTeamRunsPerHour}
      ideGlobalRunsPerHour={scalingSettings.ideGlobalRunsPerHour}
      secrets={secrets}
    />
  );
}
