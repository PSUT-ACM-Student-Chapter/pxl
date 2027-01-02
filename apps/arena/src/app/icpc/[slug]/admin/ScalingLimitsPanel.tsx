"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  applyIcpcScalingPresetAction,
  updateIcpcScalingSettingsAction,
} from "@/app/icpc/actions";
import { Badge, Button } from "@/components/ui";
import { ConfirmModal } from "@/components/ConfirmButton";
import { confirmIcpcCustomScaling, confirmIcpcScalingPreset } from "@/lib/state-confirm";
import {
  detectScalingPreset,
  ICPC_SCALING_BOUNDS,
  ICPC_SCALING_PRESETS,
  SCOREBOARD_TTL_OPTIONS_MS,
  type IcpcScalingPresetId,
  type IcpcScalingSettings,
  type ScoreboardTtlMs,
} from "@/lib/icpc-scaling-settings-core";

type NumericFieldKey = keyof Omit<IcpcScalingSettings, "scoreboardCacheTtlMs">;

type DraftForm = Record<NumericFieldKey, string> & {
  scoreboardCacheTtlMs: ScoreboardTtlMs;
};

const NUMERIC_FIELDS: ReadonlyArray<{
  key: NumericFieldKey;
  label: string;
  hint: string;
}> = [
  {
    key: "sseContestantCap",
    label: "Contestant SSE Cap",
    hint: `Recommended ${ICPC_SCALING_PRESETS.large.sseContestantCap.toLocaleString()} for 300 teams`,
  },
  {
    key: "natLoginIpCap",
    label: "NAT IP Login Cap (5 min)",
    hint: "Failed logins only per shared lab NAT IP",
  },
  {
    key: "teamLoginUserCap",
    label: "Per-Team Login Cap (5 min)",
    hint: "Failed attempts per (contest, username)",
  },
  {
    key: "ideGlobalRunsPerHour",
    label: "IDE Global Runs / Hour",
    hint: `Recommended ${ICPC_SCALING_PRESETS.large.ideGlobalRunsPerHour.toLocaleString()}/h for 300 teams`,
  },
  {
    key: "ideTeamRunsPerHour",
    label: "IDE Runs / Team / Hour",
    hint: `Recommended ${ICPC_SCALING_PRESETS.large.ideTeamRunsPerHour}/h per team`,
  },
  {
    key: "maxIdeWaiters",
    label: "Max IDE Waiters",
    hint: "Concurrent in-flight IDE custom-run requests",
  },
];

function toDraft(s: IcpcScalingSettings): DraftForm {
  return {
    sseContestantCap: String(s.sseContestantCap),
    natLoginIpCap: String(s.natLoginIpCap),
    teamLoginUserCap: String(s.teamLoginUserCap),
    ideGlobalRunsPerHour: String(s.ideGlobalRunsPerHour),
    ideTeamRunsPerHour: String(s.ideTeamRunsPerHour),
    maxIdeWaiters: String(s.maxIdeWaiters),
    scoreboardCacheTtlMs: s.scoreboardCacheTtlMs,
  };
}

function formatTtl(ms: number): string {
  return ms % 1_000 === 0 ? `${ms / 1_000}s` : `${(ms / 1_000).toFixed(1)}s`;
}

function validateNumericField(key: NumericFieldKey, raw: string): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  const bounds = ICPC_SCALING_BOUNDS[key];
  if (!trimmed) {
    return { value: null, error: `Enter ${bounds.min}–${bounds.max.toLocaleString()}` };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { value: null, error: "Whole number required" };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < bounds.min || parsed > bounds.max) {
    return { value: null, error: `Must be ${bounds.min.toLocaleString()}–${bounds.max.toLocaleString()}` };
  }
  return { value: parsed, error: null };
}

export function ScalingLimitsPanel({
  slug,
  initialSettings,
  canManageGlobal,
  onNotify,
}: {
  slug: string;
  initialSettings: IcpcScalingSettings;
  canManageGlobal: boolean;
  onNotify?: (res: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [saved, setSaved] = useState<IcpcScalingSettings>(initialSettings);
  const [draft, setDraft] = useState<DraftForm>(() => toDraft(initialSettings));
  const [expanded, setExpanded] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const parsedFields = useMemo(() => {
    const out = {} as Record<NumericFieldKey, { value: number | null; error: string | null }>;
    for (const f of NUMERIC_FIELDS) {
      out[f.key] = validateNumericField(f.key, draft[f.key]);
    }
    return out;
  }, [draft]);

  const hasValidationErrors = NUMERIC_FIELDS.some((f) => parsedFields[f.key].error !== null);

  const isDirty =
    draft.sseContestantCap.trim() !== String(saved.sseContestantCap) ||
    draft.natLoginIpCap.trim() !== String(saved.natLoginIpCap) ||
    draft.teamLoginUserCap.trim() !== String(saved.teamLoginUserCap) ||
    draft.ideGlobalRunsPerHour.trim() !== String(saved.ideGlobalRunsPerHour) ||
    draft.ideTeamRunsPerHour.trim() !== String(saved.ideTeamRunsPerHour) ||
    draft.maxIdeWaiters.trim() !== String(saved.maxIdeWaiters) ||
    draft.scoreboardCacheTtlMs !== saved.scoreboardCacheTtlMs;

  const isDirtyRef = useRef(isDirty);
  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const serverSignature = JSON.stringify(initialSettings);
  const lastServerSigRef = useRef(serverSignature);
  useEffect(() => {
    if (serverSignature === lastServerSigRef.current) return;
    const t = setTimeout(() => {
      lastServerSigRef.current = serverSignature;
      setSaved(initialSettings);
      if (!isDirtyRef.current) {
        setDraft(toDraft(initialSettings));
      }
    }, 0);
    return () => clearTimeout(t);
  }, [serverSignature, initialSettings]);

  const activePreset = detectScalingPreset(saved);
  const busy = busyKey !== null;

  const report = (res: { ok: boolean; message?: string; error?: string }) => {
    setFeedback({
      ok: res.ok,
      text: res.ok ? (res.message ?? "Scaling limits updated.") : (res.error ?? "Update failed."),
    });
    onNotify?.(res);
  };

  const [pendingScalingConfirm, setPendingScalingConfirm] = useState<
    | { kind: "preset"; presetId: IcpcScalingPresetId }
    | { kind: "custom" }
    | null
  >(null);

  const executeApplyPreset = (presetId: IcpcScalingPresetId) => {
    if (!canManageGlobal || busy) return;
    setBusyKey(`preset:${presetId}`);
    startTransition(async () => {
      try {
        const res = await applyIcpcScalingPresetAction(slug, presetId);
        if (res.ok && res.settings) {
          setSaved(res.settings);
          setDraft(toDraft(res.settings));
          router.refresh();
        }
        report(res);
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleApplyPreset = (presetId: IcpcScalingPresetId) => {
    if (!canManageGlobal || busy) return;
    setPendingScalingConfirm({ kind: "preset", presetId });
  };

  const executeSaveCustom = () => {
    if (!canManageGlobal || busy || !isDirty || hasValidationErrors) return;
    const payload: IcpcScalingSettings = {
      sseContestantCap: parsedFields.sseContestantCap.value ?? saved.sseContestantCap,
      natLoginIpCap: parsedFields.natLoginIpCap.value ?? saved.natLoginIpCap,
      teamLoginUserCap: parsedFields.teamLoginUserCap.value ?? saved.teamLoginUserCap,
      ideGlobalRunsPerHour: parsedFields.ideGlobalRunsPerHour.value ?? saved.ideGlobalRunsPerHour,
      ideTeamRunsPerHour: parsedFields.ideTeamRunsPerHour.value ?? saved.ideTeamRunsPerHour,
      maxIdeWaiters: parsedFields.maxIdeWaiters.value ?? saved.maxIdeWaiters,
      scoreboardCacheTtlMs: draft.scoreboardCacheTtlMs,
    };
    setBusyKey("save");
    startTransition(async () => {
      try {
        const res = await updateIcpcScalingSettingsAction(slug, payload);
        if (res.ok && res.settings) {
          setSaved(res.settings);
          setDraft(toDraft(res.settings));
          router.refresh();
        }
        report(res);
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleSaveCustom = () => {
    if (!canManageGlobal || busy || !isDirty || hasValidationErrors) return;
    setPendingScalingConfirm({ kind: "custom" });
  };

  return (
    <section
      aria-label="Runtime scaling and capacity limits"
      className="border-2 border-line bg-panel p-5 shadow-pixel-sm space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-pixel text-xs sm:text-sm text-title">RUNTIME SCALING &amp; LIMITS</h2>
            <Badge
              tone={
                activePreset === "large"
                  ? "success"
                  : activePreset === "standard"
                    ? "info"
                    : "warning"
              }
            >
              {activePreset === "large"
                ? "200–300 Teams"
                : activePreset === "standard"
                  ? "Standard"
                  : "Custom"}
            </Badge>
          </div>
          <p className="font-mono text-xs text-ink/75">
            Live VPS capacity limits for SSE streams, campus-NAT logins, IDE runs, and scoreboard cache · zero restart.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageGlobal && (
            <>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={busy || activePreset === "large"}
                onClick={() => handleApplyPreset("large")}
              >
                {busyKey === "preset:large"
                  ? "Applying…"
                  : activePreset === "large"
                    ? "✓ 200–300 Team Preset"
                    : "Large Contest Preset (200–300 Teams)"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy || activePreset === "standard"}
                onClick={() => handleApplyPreset("standard")}
              >
                {busyKey === "preset:standard" ? "Applying…" : "Standard Preset"}
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "Hide Details" : canManageGlobal ? "Customize" : "View Limits"}
          </Button>
        </div>
      </div>

      {/* Compact at-a-glance live telemetry strip */}
      <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="border border-line/35 bg-surface px-3 py-2.5">
          <div className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/70">
            SSE Stream Cap
          </div>
          <div className="mt-0.5 font-mono text-sm font-black text-title tabular-nums">
            {saved.sseContestantCap.toLocaleString()} streams
          </div>
          <div className="font-mono text-[11px] text-ink/70">Per contest · O(1) routing</div>
        </div>

        <div className="border border-line/35 bg-surface px-3 py-2.5">
          <div className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/70">
            Campus-NAT Login
          </div>
          <div className="mt-0.5 font-mono text-sm font-black text-title tabular-nums">
            {saved.natLoginIpCap} IP · {saved.teamLoginUserCap} / team
          </div>
          <div className="font-mono text-[11px] text-ink/70">Failed logins / 5m only</div>
        </div>

        <div className="border border-line/35 bg-surface px-3 py-2.5">
          <div className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/70">
            IDE Run Quotas
          </div>
          <div className="mt-0.5 font-mono text-sm font-black text-title tabular-nums">
            {saved.ideGlobalRunsPerHour.toLocaleString()}/h · {saved.ideTeamRunsPerHour}/team
          </div>
          <div className="font-mono text-[11px] text-ink/70">
            Max {saved.maxIdeWaiters} concurrent waiters
          </div>
        </div>

        <div className="border border-line/35 bg-surface px-3 py-2.5">
          <div className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/70">
            Scoreboard Cache TTL
          </div>
          <div className="mt-0.5 font-mono text-sm font-black text-title tabular-nums">
            {formatTtl(saved.scoreboardCacheTtlMs)}
          </div>
          <div className="font-mono text-[11px] text-ink/70">Shared ETag + delta stream</div>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.ok ? "status" : "alert"}
          className={`border px-3 py-2 font-mono text-xs ${
            feedback.ok
              ? "border-emerald-600/50 bg-emerald-500/12 text-emerald-900 dark:text-emerald-200"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {expanded && (
        <div className="border-t border-line/25 pt-4 space-y-4">
          {!canManageGlobal && (
            <p className="font-mono text-xs text-ink/75">
              Read-only view: editing site-wide VPS scaling limits requires global{" "}
              <code className="font-bold">icpc.manage</code> permission.
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {NUMERIC_FIELDS.map((field) => {
              const bounds = ICPC_SCALING_BOUNDS[field.key];
              const fieldError = parsedFields[field.key].error;
              return (
                <label key={field.key} className="block space-y-1">
                  <span className="block font-mono text-[11px] font-bold uppercase text-title">
                    {field.label}
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    disabled={!canManageGlobal || busy}
                    value={draft[field.key]}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "" || /^\d+$/.test(val)) {
                        setDraft((prev) => ({ ...prev, [field.key]: val }));
                      }
                    }}
                    aria-invalid={fieldError ? "true" : undefined}
                    className={`w-full border bg-surface px-2.5 py-1.5 font-mono text-xs text-ink tabular-nums disabled:opacity-60 ${
                      fieldError ? "border-signal" : "border-control"
                    }`}
                  />
                  {fieldError ? (
                    <span className="block font-mono text-[11px] font-semibold text-signal">
                      {fieldError}
                    </span>
                  ) : (
                    <span className="block font-mono text-[11px] text-ink/70">
                      {bounds.min.toLocaleString()}–{bounds.max.toLocaleString()} · {field.hint}
                    </span>
                  )}
                </label>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] font-bold uppercase text-title">
                Scoreboard Cache TTL:
              </span>
              <div className="inline-flex border border-control bg-surface">
                {SCOREBOARD_TTL_OPTIONS_MS.map((ms: ScoreboardTtlMs) => {
                  const active = draft.scoreboardCacheTtlMs === ms;
                  return (
                    <button
                      key={ms}
                      type="button"
                      disabled={!canManageGlobal || busy}
                      onClick={() => setDraft((prev) => ({ ...prev, scoreboardCacheTtlMs: ms }))}
                      className={`px-3 py-1 font-mono text-xs font-bold transition-colors ${
                        active
                          ? "bg-acm text-white"
                          : "text-ink/75 hover:bg-panel hover:text-title"
                      } disabled:opacity-60`}
                    >
                      {formatTtl(ms)}
                    </button>
                  );
                })}
              </div>
            </div>

            {canManageGlobal && (
              <div className="flex items-center gap-2">
                {isDirty && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setDraft(toDraft(saved))}
                  >
                    Reset
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy || !isDirty || hasValidationErrors}
                  onClick={handleSaveCustom}
                >
                  {busyKey === "save" ? "Saving…" : "Save Custom Limits"}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      {pendingScalingConfirm && (() => {
        const copy =
          pendingScalingConfirm.kind === "preset"
            ? confirmIcpcScalingPreset(pendingScalingConfirm.presetId)
            : confirmIcpcCustomScaling();
        return (
          <ConfirmModal
            open
            title={copy.title}
            message={copy.message}
            confirmLabel={copy.confirmLabel}
            danger={copy.danger}
            confirmDisabled={busy}
            onCancel={() => setPendingScalingConfirm(null)}
            onConfirm={() => {
              const target = pendingScalingConfirm;
              setPendingScalingConfirm(null);
              if (target.kind === "preset") {
                executeApplyPreset(target.presetId);
              } else {
                executeSaveCustom();
              }
            }}
          />
        );
      })()}
    </section>
  );
}
