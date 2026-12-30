"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { ICPC_SCALING_BOUNDS } from "@/lib/icpc-scaling-settings-core";
import type {
  MaskedSecretStatus,
  RuntimeSettingSource,
  RuntimeSettingsEffective,
} from "@/lib/runtime-settings-core";
import type {
  HealthItemStatus,
  PingServiceId,
  SystemHealthSnapshot,
} from "@/lib/system-health-core";
import {
  pingIntegrationAction,
  saveIntegrationSecretsAction,
  saveRuntimeKnobsAction,
} from "../system-setup-actions";

type Props = {
  isSuper: boolean;
  health: SystemHealthSnapshot;
  runtimeSettings: RuntimeSettingsEffective;
  ideTeamRunsPerHour: number;
  ideGlobalRunsPerHour: number;
  secrets: {
    polygonKey: MaskedSecretStatus;
    polygonSecret: MaskedSecretStatus;
    discordAlertWebhook: MaskedSecretStatus;
  };
};

type TriChoice = "inherit" | "on" | "off";

function statusStyles(status: HealthItemStatus): {
  pill: string;
  dot: string;
  border: string;
} {
  if (status === "ready") {
    return {
      pill: "border-line bg-phosphor text-console",
      dot: "●",
      border: "border-line-soft",
    };
  }
  if (status === "warning") {
    return {
      pill: "border-line bg-amber text-console",
      dot: "▲",
      border: "border-amber",
    };
  }
  return {
    pill: "border-line bg-signal text-white",
    dot: "✕",
    border: "border-signal",
  };
}

function sourceBadge(source: RuntimeSettingSource): string {
  if (source === "admin") return "Admin override";
  if (source === "env") return "Env var";
  return "Default";
}

function triValue(override: boolean | null): TriChoice {
  if (override === true) return "on";
  if (override === false) return "off";
  return "inherit";
}

function secretStatusLabel(s: MaskedSecretStatus): { text: string; tone: string } {
  if (s.decryptError) {
    return {
      text: "Decrypt error — re-save",
      tone: "inline-block border border-line bg-signal px-1.5 py-0.5 font-semibold text-white",
    };
  }
  if (s.configured && s.source === "admin") {
    return {
      text: `Encrypted in DB (${s.maskedHint ?? "••••"})`,
      tone: "text-acm-dark font-semibold",
    };
  }
  if (s.configured && s.source === "env") {
    return {
      text: `From env var (${s.maskedHint ?? "••••"})`,
      tone: "text-ink/85 font-medium",
    };
  }
  return { text: "Not configured", tone: "text-ink/70" };
}

export function SystemSetupClient({
  isSuper,
  health,
  runtimeSettings,
  ideTeamRunsPerHour,
  ideGlobalRunsPerHour,
  secrets,
}: Props) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [knobsState, knobsAction] = useActionState(saveRuntimeKnobsAction, undefined);
  const [secretsState, secretsAction] = useActionState(saveIntegrationSecretsAction, undefined);

  // Controlled runtime knob inputs so saves never snap back to stale initial values or drop edits on errors.
  const [nativePoolChoice, setNativePoolChoice] = useState<TriChoice>(() =>
    triValue(runtimeSettings.ideNativeWorkerPoolOverride),
  );
  const [allowlistChoice, setAllowlistChoice] = useState<TriChoice>(() =>
    triValue(runtimeSettings.allowlistOnlyOverride),
  );
  const [reviewsSyncChoice, setReviewsSyncChoice] = useState<TriChoice>(() =>
    triValue(runtimeSettings.reviewsPolicySyncEnabledOverride),
  );
  const [teamRunsInput, setTeamRunsInput] = useState(() => String(ideTeamRunsPerHour));
  const [globalRunsInput, setGlobalRunsInput] = useState(() => String(ideGlobalRunsPerHour));

  useEffect(() => {
    const timer = setTimeout(() => {
      setNativePoolChoice(triValue(runtimeSettings.ideNativeWorkerPoolOverride));
      setAllowlistChoice(triValue(runtimeSettings.allowlistOnlyOverride));
      setReviewsSyncChoice(triValue(runtimeSettings.reviewsPolicySyncEnabledOverride));
      setTeamRunsInput(String(ideTeamRunsPerHour));
      setGlobalRunsInput(String(ideGlobalRunsPerHour));
    }, 0);
    return () => clearTimeout(timer);
  }, [
    runtimeSettings.ideNativeWorkerPoolOverride,
    runtimeSettings.allowlistOnlyOverride,
    runtimeSettings.reviewsPolicySyncEnabledOverride,
    ideTeamRunsPerHour,
    ideGlobalRunsPerHour,
  ]);

  // Controlled credential fields so validation errors preserve pasted values and successful saves clear them cleanly.
  const [polygonKeyInput, setPolygonKeyInput] = useState("");
  const [polygonSecretInput, setPolygonSecretInput] = useState("");
  const [discordWebhookInput, setDiscordWebhookInput] = useState("");
  const [clearPolygon, setClearPolygon] = useState(false);
  const [clearDiscordWebhook, setClearDiscordWebhook] = useState(false);

  useEffect(() => {
    if (!secretsState?.ok) return;
    const timer = setTimeout(() => {
      setPolygonKeyInput("");
      setPolygonSecretInput("");
      setDiscordWebhookInput("");
      setClearPolygon(false);
      setClearDiscordWebhook(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [secretsState]);

  const [pinging, setPinging] = useState<Partial<Record<PingServiceId, boolean>>>({});
  const [pingResults, setPingResults] = useState<
    Partial<Record<PingServiceId, { ok: boolean; message: string }>>
  >({});

  const runPing = async (service: PingServiceId) => {
    setPinging((prev) => ({ ...prev, [service]: true }));
    try {
      const res = await pingIntegrationAction(service);
      setPingResults((prev) => ({ ...prev, [service]: { ok: res.ok, message: res.message } }));
    } catch {
      setPingResults((prev) => ({
        ...prev,
        [service]: { ok: false, message: "Ping failed unexpectedly." },
      }));
    } finally {
      setPinging((prev) => ({ ...prev, [service]: false }));
    }
  };

  const polyKeyStatus = secretStatusLabel(secrets.polygonKey);
  const polySecretStatus = secretStatusLabel(secrets.polygonSecret);
  const webhookStatus = secretStatusLabel(secrets.discordAlertWebhook);

  const hasAdminPolygon =
    secrets.polygonKey.source === "admin" ||
    secrets.polygonSecret.source === "admin" ||
    Boolean(secrets.polygonKey.decryptError || secrets.polygonSecret.decryptError);
  const hasAdminWebhook =
    secrets.discordAlertWebhook.source === "admin" ||
    Boolean(secrets.discordAlertWebhook.decryptError);

  return (
    <div className="space-y-6">
      {/* 1. Unified System Setup & Integrations Health Checklist */}
      <Window title="SYSTEM SETUP & INTEGRATIONS HEALTH">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line-soft bg-panel px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="border-2 border-line bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-console">
                ● {health.counts.ready} READY
              </span>
              <span
                className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                  health.counts.warning > 0
                    ? "bg-amber text-console"
                    : "bg-surface text-ink/70"
                }`}
              >
                ▲ {health.counts.warning} OPTIONAL / DEGRADED
              </span>
              <span
                className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                  health.counts.error > 0
                    ? "bg-signal text-white"
                    : "bg-surface text-ink/70"
                }`}
              >
                ✕ {health.counts.error} MISCONFIGURED
              </span>
            </div>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => {
                setPingResults({});
                startRefresh(() => router.refresh());
              }}
              className="btn btn-ghost !px-3 !py-1.5 !text-[8px]"
            >
              {refreshing ? "REFRESHING…" : "↻ REFRESH CHECKLIST"}
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {health.items.map((item) => {
              const st = statusStyles(item.status);
              const ping = item.pingService ? pingResults[item.pingService] : undefined;
              const isPinging = item.pingService ? Boolean(pinging[item.pingService]) : false;
              return (
                <div
                  key={item.id}
                  className={`flex min-w-0 flex-col justify-between gap-2.5 border-2 ${st.border} bg-surface p-3.5`}
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="min-w-0 break-words font-pixel text-[9px] leading-snug tracking-wide text-title">
                        {item.title}
                      </h3>
                      <span
                        className={`shrink-0 border-2 px-1.5 py-0.5 font-pixel text-[7px] uppercase ${st.pill}`}
                      >
                        {st.dot} {item.badge}
                      </span>
                    </div>

                    <p className="break-words text-xs font-medium text-ink">{item.summary}</p>
                    <p className="break-words text-[11px] leading-relaxed text-ink/75">{item.detail}</p>

                    {item.fixAction && (
                      <div className="break-words border border-line-soft bg-panel px-2.5 py-1.5 text-[11px] leading-relaxed text-ink">
                        <strong className="font-pixel text-[7px] uppercase text-title">FIX: </strong>
                        {item.fixAction}
                      </div>
                    )}

                    {ping && (
                      <p
                        role={ping.ok ? "status" : "alert"}
                        className={`break-words border-2 px-2.5 py-1.5 text-[11px] font-medium ${
                          ping.ok
                            ? "border-line bg-phosphor text-console"
                            : "border-line bg-signal text-white"
                        }`}
                      >
                        {ping.ok ? "✓ " : "✕ "}
                        {ping.message}
                      </p>
                    )}
                  </div>

                  {(item.actionHref || (item.pingService && (item.pingService !== "discord_webhook" || isSuper))) && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-2">
                      {item.pingService && (item.pingService !== "discord_webhook" || isSuper) && (
                        <button
                          type="button"
                          disabled={isPinging}
                          onClick={() => runPing(item.pingService!)}
                          className="chip cursor-pointer font-mono text-[11px] font-bold text-title disabled:opacity-50"
                        >
                          {isPinging ? "Testing…" : "⚡ Test connection"}
                        </button>
                      )}
                      {item.actionHref && item.actionLabel && (
                        <Link
                          href={item.actionHref}
                          className="font-mono text-xs font-semibold text-acm-dark underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                        >
                          {item.actionLabel} →
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </Window>

      {/* 2. Live Runtime Knobs (Zero Restart) */}
      <Window title="LIVE RUNTIME KNOBS (NO RESTART NEEDED)">
        <form action={knobsAction} className="space-y-4">
          <p className="text-xs leading-relaxed text-ink/80">
            Change runtime behavior live in Postgres without restarting Coolify containers. Pick{" "}
            <strong>Inherit env / default</strong> to fall back to your Coolify environment variable at any time.
          </p>

          <fieldset disabled={!isSuper} className="space-y-4 disabled:opacity-75">
            <div className="grid gap-3 lg:grid-cols-3">
              <div className="min-w-0 space-y-1.5 border-2 border-line-soft bg-surface p-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label htmlFor="rk-native-ide" className="font-pixel text-[8px] uppercase text-title">
                    NATIVE WORKER IDE POOL
                  </label>
                  <span className="shrink-0 border border-line-soft bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink/80">
                    {sourceBadge(runtimeSettings.ideNativeWorkerPoolSource)}
                  </span>
                </div>
                <p className="text-[11px] text-ink/75">
                  Effective:{" "}
                  <strong className="text-title">
                    {runtimeSettings.ideNativeWorkerPool ? "ON (pxl-worker primary)" : "OFF (legacy fallback)"}
                  </strong>
                </p>
                <select
                  id="rk-native-ide"
                  name="ideNativeWorkerPool"
                  value={nativePoolChoice}
                  onChange={(e) => setNativePoolChoice(e.target.value as TriChoice)}
                  className="field !py-1.5 text-xs"
                >
                  <option value="inherit">Inherit IDE_NATIVE_WORKER_POOL (default: ON)</option>
                  <option value="on">Force ON — route IDE runs to native pxl-worker</option>
                  <option value="off">Force OFF — temporarily bypass native IDE pool</option>
                </select>
              </div>

              <div className="min-w-0 space-y-1.5 border-2 border-line-soft bg-surface p-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label htmlFor="rk-allowlist" className="font-pixel text-[8px] uppercase text-title">
                    ALLOWLIST-ONLY LOGIN
                  </label>
                  <span className="shrink-0 border border-line-soft bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink/80">
                    {sourceBadge(runtimeSettings.allowlistOnlySource)}
                  </span>
                </div>
                <p className="text-[11px] text-ink/75">
                  Effective:{" "}
                  <strong className="text-title">
                    {runtimeSettings.allowlistOnly ? "ON (allowlist + admins only)" : "OFF (all @std.psut.edu.jo)"}
                  </strong>
                </p>
                <select
                  id="rk-allowlist"
                  name="allowlistOnly"
                  value={allowlistChoice}
                  onChange={(e) => setAllowlistChoice(e.target.value as TriChoice)}
                  className="field !py-1.5 text-xs"
                >
                  <option value="inherit">Inherit ALLOWLIST_ONLY (default: OFF)</option>
                  <option value="on">Force ON — lock sign-in to allowlist &amp; admins</option>
                  <option value="off">Force OFF — allow all @std.psut.edu.jo students</option>
                </select>
              </div>

              <div className="min-w-0 space-y-1.5 border-2 border-line-soft bg-surface p-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label htmlFor="rk-reviews-sync" className="font-pixel text-[8px] uppercase text-title">
                    REVIEWS POLICY PUSH
                  </label>
                  <span className="shrink-0 border border-line-soft bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink/80">
                    {sourceBadge(runtimeSettings.reviewsPolicySyncEnabledSource)}
                  </span>
                </div>
                <p className="text-[11px] text-ink/75">
                  Effective:{" "}
                  <strong className="text-title">
                    {runtimeSettings.reviewsPolicySyncEnabled ? "ON (instant push)" : "PAUSED (TTL pull only)"}
                  </strong>
                </p>
                <select
                  id="rk-reviews-sync"
                  name="reviewsPolicySyncEnabled"
                  value={reviewsSyncChoice}
                  onChange={(e) => setReviewsSyncChoice(e.target.value as TriChoice)}
                  className="field !py-1.5 text-xs"
                >
                  <option value="inherit">Inherit REVIEWS_POLICY_SYNC_ENABLED (default: ON)</option>
                  <option value="on">Force ON — push policy changes to Reviews</option>
                  <option value="off">Force OFF — pause push calls to Reviews</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 border-t-2 border-line-soft pt-3 sm:grid-cols-2">
              <div>
                <label htmlFor="rk-ide-team" className="label block">
                  Contest IDE Runs / Team / Hour
                </label>
                <input
                  id="rk-ide-team"
                  name="ideTeamRunsPerHour"
                  type="number"
                  min={ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.min}
                  max={ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.max}
                  value={teamRunsInput}
                  onChange={(e) => setTeamRunsInput(e.target.value)}
                  className="field mt-1"
                />
                <p className="mt-1 text-[11px] text-ink/70">
                  Overrides <code>IDE_CONTEST_TEAM_RUNS_PER_HOUR</code> ({ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.min}–
                  {ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.max}; synced with ICPC Scaling Settings).
                </p>
              </div>

              <div>
                <label htmlFor="rk-ide-global" className="label block">
                  Contest IDE Global Runs / Hour
                </label>
                <input
                  id="rk-ide-global"
                  name="ideGlobalRunsPerHour"
                  type="number"
                  min={ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.min}
                  max={ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.max}
                  value={globalRunsInput}
                  onChange={(e) => setGlobalRunsInput(e.target.value)}
                  className="field mt-1"
                />
                <p className="mt-1 text-[11px] text-ink/70">
                  Overrides <code>IDE_CONTEST_GLOBAL_RUNS_PER_HOUR</code> (
                  {ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.min.toLocaleString()}–
                  {ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.max.toLocaleString()}).
                </p>
              </div>
            </div>
          </fieldset>

          {isSuper ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SubmitButton pendingText="SAVING…">SAVE RUNTIME KNOBS</SubmitButton>
              {runtimeSettings.updatedAt && (
                <span className="font-mono text-[11px] text-ink/65">
                  Last updated {runtimeSettings.updatedAt.slice(0, 16).replace("T", " ")} UTC
                  {runtimeSettings.updatedBy ? ` by ${runtimeSettings.updatedBy}` : ""}
                </span>
              )}
            </div>
          ) : (
            <p className="border-2 border-line-soft bg-panel px-3 py-2 text-xs text-ink/75">
              Only super-admins can modify global runtime knobs.
            </p>
          )}
          <FormResult state={knobsState} />
        </form>
      </Window>

      {/* 3. Encrypted Integration Credentials (APP_SECRET AES-256-GCM) */}
      <Window title="ENCRYPTED INTEGRATION CREDENTIALS (APP_SECRET)">
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-ink/80">
            Credentials saved here are encrypted at rest with <strong>AES-256-GCM</strong> derived from{" "}
            <code>APP_SECRET</code> and never returned in plaintext to the browser. Existing environment variables
            remain active as automatic fallbacks.
          </p>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="min-w-0 border-2 border-line-soft bg-panel px-3 py-2 text-xs">
              <div className="font-pixel text-[7px] uppercase text-ink/70">POLYGON API KEY</div>
              <div className={`mt-1 break-words font-mono text-[11px] ${polyKeyStatus.tone}`}>
                {polyKeyStatus.text}
              </div>
            </div>
            <div className="min-w-0 border-2 border-line-soft bg-panel px-3 py-2 text-xs">
              <div className="font-pixel text-[7px] uppercase text-ink/70">POLYGON API SECRET</div>
              <div className={`mt-1 break-words font-mono text-[11px] ${polySecretStatus.tone}`}>
                {polySecretStatus.text}
              </div>
            </div>
            <div className="min-w-0 border-2 border-line-soft bg-panel px-3 py-2 text-xs">
              <div className="font-pixel text-[7px] uppercase text-ink/70">DISCORD ALERT WEBHOOK</div>
              <div className={`mt-1 break-words font-mono text-[11px] ${webhookStatus.tone}`}>
                {webhookStatus.text}
              </div>
            </div>
          </div>

          {isSuper ? (
            <form action={secretsAction} className="space-y-4 border-t-2 border-line-soft pt-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sec-poly-key" className="label block">
                    New Polygon API Key (leave blank to keep current)
                  </label>
                  <input
                    id="sec-poly-key"
                    name="polygonApiKey"
                    type="password"
                    autoComplete="new-password"
                    disabled={clearPolygon}
                    value={polygonKeyInput}
                    onChange={(e) => setPolygonKeyInput(e.target.value)}
                    placeholder="Paste new Polygon API key…"
                    className="field mt-1 font-mono text-xs disabled:opacity-50"
                  />
                </div>
                <div>
                  <label htmlFor="sec-poly-secret" className="label block">
                    New Polygon API Secret (leave blank to keep current)
                  </label>
                  <input
                    id="sec-poly-secret"
                    name="polygonApiSecret"
                    type="password"
                    autoComplete="new-password"
                    disabled={clearPolygon}
                    value={polygonSecretInput}
                    onChange={(e) => setPolygonSecretInput(e.target.value)}
                    placeholder="Paste new Polygon API secret…"
                    className="field mt-1 font-mono text-xs disabled:opacity-50"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="sec-discord-webhook" className="label block">
                  Optional Arena Discord Alert Webhook URL (leave blank to keep current)
                </label>
                <input
                  id="sec-discord-webhook"
                  name="discordAlertWebhookUrl"
                  type="password"
                  autoComplete="new-password"
                  disabled={clearDiscordWebhook}
                  value={discordWebhookInput}
                  onChange={(e) => setDiscordWebhookInput(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="field mt-1 font-mono text-xs disabled:opacity-50"
                />
                <p className="mt-1 text-[11px] text-ink/70">
                  Restricted to <code>https://discord.com/api/webhooks/…</code> URLs for Arena-side alert pings (does
                  not replace GitHub Actions&apos; <code>DISCORD_ALERTS_WEBHOOK</code> secret).
                </p>
              </div>

              <div className="flex flex-wrap gap-4 text-xs">
                <label
                  className={`flex items-center gap-2 ${hasAdminPolygon ? "cursor-pointer" : "opacity-50"}`}
                >
                  <input
                    type="checkbox"
                    name="clearPolygon"
                    disabled={!hasAdminPolygon}
                    checked={clearPolygon}
                    onChange={(e) => setClearPolygon(e.target.checked)}
                    className="h-4 w-4 accent-signal"
                  />
                  <span>Clear DB-saved Polygon key &amp; secret</span>
                </label>
                <label
                  className={`flex items-center gap-2 ${hasAdminWebhook ? "cursor-pointer" : "opacity-50"}`}
                >
                  <input
                    type="checkbox"
                    name="clearDiscordWebhook"
                    disabled={!hasAdminWebhook}
                    checked={clearDiscordWebhook}
                    onChange={(e) => setClearDiscordWebhook(e.target.checked)}
                    className="h-4 w-4 accent-signal"
                  />
                  <span>Clear DB-saved Discord alert webhook</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <SubmitButton pendingText="ENCRYPTING & SAVING…">🔒 SAVE ENCRYPTED CREDENTIALS</SubmitButton>
                {secrets.discordAlertWebhook.configured && (
                  <button
                    type="button"
                    disabled={Boolean(pinging.discord_webhook)}
                    onClick={() => runPing("discord_webhook")}
                    className="btn btn-ghost !text-[8px]"
                  >
                    {pinging.discord_webhook ? "SENDING TEST…" : "⚡ SEND TEST DISCORD ALERT"}
                  </button>
                )}
              </div>

              {pingResults.discord_webhook && (
                <p
                  role={pingResults.discord_webhook.ok ? "status" : "alert"}
                  className={`break-words border-2 px-3 py-2 text-xs font-medium ${
                    pingResults.discord_webhook.ok
                      ? "border-line bg-phosphor text-console"
                      : "border-line bg-signal text-white"
                  }`}
                >
                  {pingResults.discord_webhook.ok ? "✓ " : "✕ "}
                  {pingResults.discord_webhook.message}
                </p>
              )}

              <FormResult state={secretsState} />
            </form>
          ) : (
            <p className="border-2 border-line-soft bg-panel px-3 py-2 text-xs text-ink/75">
              Only super-admins can update or clear encrypted integration credentials.
            </p>
          )}
        </div>
      </Window>
    </div>
  );
}
